'use strict';
// Read-only browser regression. Only synthetic rows and an ephemeral in-memory
// Express/SQLite fixture are used; no running CRM or production data is touched.
// Run from the project root: node scripts/test-trading-monthly-drilldown-browser.js
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const express=require('express'),Database=require('better-sqlite3');
const root=path.resolve(__dirname,'..');
const quote=(no,date,amount=71,entity='lsb')=>({
  id:no,no,entity,status:'Won',createdDate:'2025-02-03',poDate:date,
  awardedAmount:amount,quotationAmount:1987,client:'Bintulu Procurement',
  customerPo:'PO-'+no,rfqSource:'monthly-drilldown-fixture.xlsx'
});
const november=Array.from({length:13},(_,i)=>quote('NOV-'+String(i+1).padStart(2,'0'),'2026-11-'+String(i+1).padStart(2,'0'),i===12?0:71+i));
const register=[
  ...november,
  quote('NO-AMOUNT','2026-11-09',null),
  quote('OTHER-ENTITY','2026-11-09',87,'lsk'),
  quote('PRIOR-YEAR','2025-11-09',93),
  quote('OTHER-MONTH','2026-01-09',69),
  quote('UNDATED','',83),
  {...quote('NOV-LOST','2026-01-01',null),status:'Lost',createdDate:'2026-11-08'},
  {...quote('DEC-LOST','2026-01-01',null),status:'Lost',createdDate:'2026-12-08'},
  {entity:'lsb',year:2026,month:'Oct',status:'Won',value:0.00027,client:'Historical monthly customer'}
];
const novIds=november.map(row=>row.no).sort();
(async()=>{
  const db=new Database(':memory:');
  db.exec(fs.readFileSync(path.join(root,'server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const app=express();app.use(express.json({limit:'25mb'}));
  let admin;const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';
  try{admin=require(path.join(root,'admin'))(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  const email='monthly-drilldown-reader@example.com';
  db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view:true,edit:false},admin:{view:false,edit:false}}),1,'before','before');
  require(path.join(root,'customer-po'))(app,db,admin);
  require(path.join(root,'supplier-po'))(app,db,admin);
  require(path.join(root,'trading-po-margin'))(app,db,admin);
  app.get('/api/trading-analytics',admin.requirePerm('trading_performance','view'),(req,res)=>res.json({records:register}));
  app.get('/api/store',(req,res)=>res.json({data:{}}));
  app.use(express.static(path.join(root,'public')));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    const assets=await Promise.all([
      'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.0/chart.umd.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'
    ].map(async url=>{const response=await fetch(url);assert.ok(response.ok,'Fixture browser asset available');return response.text();}));
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
    const context=await browser.newContext(),writes=[],errors=[];
    await context.addInitScript(value=>localStorage.setItem('lenog_session_email',value),email);
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const request=route.request(),url=request.url();
      if(url.includes('chart.umd.min.js'))return route.fulfill({contentType:'application/javascript',body:assets[0]});
      if(url.includes('xlsx.full.min.js'))return route.fulfill({contentType:'application/javascript',body:assets[1]});
      if(!url.startsWith(base))return route.abort();
      if(!['GET','HEAD'].includes(request.method())&&!url.includes('/api/auth/login')){
        writes.push({url,method:request.method()});
        return route.fulfill({contentType:'application/json',body:'{"ok":true}'});
      }
      return route.continue();
    });
    await page.goto(base);await page.locator('#nav-trading').click();
    await page.waitForFunction(()=>TDEALS.some(record=>record.no==='NOV-13'));
    await page.locator('.t-efp[data-te=lsb]').click();
    await page.locator('#t-year').selectOption('2026');
    const before=await page.evaluate(()=>JSON.stringify(TDEALS));
    const storedBefore=await page.evaluate(()=>localStorage.getItem(LS_TRADING)),baseline=writes.length;
    const won=month=>page.locator('[data-won-month="'+month+'"]');
    const ids=()=>page.locator('#t-quotes-body tr').evaluateAll(rows=>rows.filter(row=>row.cells.length===12).map(row=>row.cells[0].textContent.trim()).sort());
    const expectIds=async(expected,message)=>assert.deepEqual(await ids(),[...expected].sort(),message);
    const expectReset=async message=>{
      assert.equal(await page.evaluate(()=>tradingQuoteWonMonth),null,message);
      assert.equal(await page.locator('#t-quotes-drilldown').isVisible(),false,message);
    };
    const regularIds=await ids(),dashboardBefore=await page.locator('#t-kpis').innerText();
    assert.equal(await won('Nov').innerText(),'13','November LSB has 13 confirmed won quotations, including an explicit zero award');
    assert.equal(await won('Nov').getAttribute('aria-controls'),'t-quotes-table');
    assert.match(await won('Nov').getAttribute('aria-label'),/13 confirmed won.*Nov.*2026.*LSB.*All weeks/);

    // Original per-column filtering must still work before and during drilldown.
    await page.locator('#t-quote-filter-status').click();
    await page.locator('[data-select-all]').uncheck();
    await page.locator('.t-quote-filter-option').filter({hasText:/^Lost$/}).locator('input').check();
    await page.locator('[data-action=apply]').click();
    await expectIds(['NOV-LOST','DEC-LOST'],'Original status column filter');
    await page.locator('#t-quotes-search').fill('not a matching customer');
    await page.locator('#t-quotes-entity').selectOption('lsk');
    await expectIds([],'Table-only search and entity can hide all rows');
    await won('Nov').focus();await page.keyboard.press('Enter');
    await expectIds(novIds,'Drilldown clears every table-only filter and returns exactly the 13 November quotation IDs');
    assert.equal(await page.evaluate(()=>tradingQuoteFilters.size),0);
    assert.equal(await page.locator('#t-quotes-search').inputValue(),'');
    assert.equal(await page.locator('#t-quotes-entity').inputValue(),'all');
    assert.equal(await page.locator('#t-quotes-scroll').evaluate(node=>node===document.activeElement),true,'Focus moves to existing quote list');
    assert.equal(await won('Nov').getAttribute('aria-pressed'),'true');
    assert.match(await page.locator('#t-quotes-count').innerText(),/^13 imported quotes/);
    assert.match(await page.locator('#t-quotes-drilldown').innerText(),/Confirmed won · Nov · 2026 · LSB · All weeks · Customer PO Date/);
    assert.equal(await page.locator('#t-kpis').innerText(),dashboardBefore,'List click does not narrow dashboard KPIs');
    assert.equal(await page.evaluate(()=>tradingMonth),'all','List drilldown does not change global month');
    assert.equal((await ids()).includes('NO-AMOUNT'),false,'Won without awarded amount is excluded');
    await page.locator('#t-quote-filter-no').click();
    await page.locator('[data-select-all]').uncheck();
    await page.locator('[data-filter-search]').fill('NOV-03');
    await page.locator('[data-filter-list] input').check();
    await page.locator('[data-action=apply]').click();
    await expectIds(['NOV-03'],'Per-column filter still operates on the drilldown rows');
    await page.locator('#t-quotes-clear').click();
    await expectReset('Existing Clear filters exits drilldown');
    await expectIds(regularIds,'Clear restores full regular base scope, not the narrowed won subset');

    assert.equal(await won('Dec').innerText(),'0');
    assert.equal(await won('Dec').isEnabled(),true,'Zero is an actionable native button');
    await won('Dec').focus();await page.keyboard.press('Space');
    await expectIds([],'Zero-won month yields no quotation records');
    assert.match(await page.locator('#t-quotes-body').innerText(),/No confirmed won quotes/);
    assert.match(await page.locator('#t-quotes-drilldown').innerText(),/0 counted record\(s\); 0 imported quote/);
    await page.locator('#t-quotes-clear').click();await expectIds(regularIds,'Clear zero result restores base');

    await won('Oct').click();await expectIds([],'Historical summaries never masquerade as imported quotes');
    assert.match(await page.locator('#t-quotes-drilldown').innerText(),/1 counted record\(s\); 0 imported quote\(s\) available.*1 counted historical record\(s\) without Quote No/);
    await page.locator('#t-quotes-clear').click();

    await won('Nov').click();await page.locator('[data-tm=Nov]').click();
    await expectReset('Global month change resets drilldown');
    const novemberRegular=[...novIds,'NO-AMOUNT','NOV-LOST'];
    await expectIds(novemberRegular,'Month scope regular list still contains non-confirmed rows');
    await won('Nov').click();await page.locator('[data-tw="2"]').click();
    await expectReset('Global week change resets drilldown');
    const weekRegular=['NOV-08','NOV-09','NOV-10','NOV-11','NOV-12','NOV-13','NO-AMOUNT','NOV-LOST'];
    await expectIds(weekRegular,'Regular fixed-week scope');
    await won('Nov').click();
    await expectIds(novIds.filter(no=>Number(no.slice(4))>=8),'Won drilldown uses Customer PO Date and keeps active fixed week');
    assert.match(await page.locator('#t-quotes-drilldown').innerText(),/Nov · 2026 · LSB · Week 2/);
    await page.locator('#t-quotes-clear').click();await expectIds(weekRegular,'Clear preserves active dashboard week');
    await won('Nov').click();await page.locator('.t-efp[data-te=all]').click();
    await expectReset('Global entity change resets drilldown');
    await won('Nov').click();await expectIds([...novIds.filter(no=>Number(no.slice(4))>=8),'OTHER-ENTITY'],'All-entity weekly drilldown');
    await page.locator('#t-year').selectOption('all');
    await expectReset('Global year change resets drilldown');
    await won('Nov').click();
    await expectIds([...novIds,'OTHER-ENTITY','PRIOR-YEAR'],'All years and all entities include each November, not only 2026');
    assert.match(await page.locator('#t-quotes-drilldown').innerText(),/Nov · All years · All entities · All weeks/);
    assert.match(await won('Nov').getAttribute('aria-label'),/All years/);

    // A fresh import/refresh invokes the normal dashboard render and safely resets.
    await page.evaluate(()=>{TDEALS=[...TDEALS,{...TDEALS.find(row=>row.no==='NOV-01'),no:'FRESH-QUOTE',id:'FRESH-QUOTE'}];renderTradingView(tradingEntity);});
    await expectReset('Fresh data render resets stale drilldown');
    assert.equal(await won('Nov').innerText(),'16');
    await won('Nov').click();
    await expectIds([...novIds,'OTHER-ENTITY','PRIOR-YEAR','FRESH-QUOTE'],'Next click uses fresh rows');
    await page.evaluate(()=>{closeTradingView();openTradingView();});
    await expectReset('Reopen resets drilldown');
    await page.waitForFunction(()=>!TDEALS.some(row=>row.no==='FRESH-QUOTE'));
    assert.equal(await page.evaluate(()=>JSON.stringify(TDEALS)),before,'Interactions do not mutate source records; reopen loads fixture rows');
    assert.equal(await page.evaluate(()=>localStorage.getItem(LS_TRADING)),storedBefore,'Drilldown does not persist records');
    assert.equal(writes.length,baseline,'All drilldown, filter, scope and refresh interactions are read-only');
    assert.deepEqual(errors,[]);
    await context.close();
    console.log('Trading monthly won drilldown regression passed: exact 13 quotation IDs, zero, missing award, historical limitation, table filters, clear, all scopes, weekly dates, keyboard/focus, fresh rows, reopen and no writes.');
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

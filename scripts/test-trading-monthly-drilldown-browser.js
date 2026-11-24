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
const lostQuote=(no,date,entity='lsb')=>({
  ...quote(no,'2031-04-19',null,entity),status:'Lost',createdDate:date,
  customerPo:'STALE-PO-'+no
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
  lostQuote('LSK-NOV-W1','2026-11-07','lsk'),
  lostQuote('LSK-NOV-W2','2026-11-08','lsk'),
  lostQuote('SP-NOV-W3','2026-11-15','sp'),
  lostQuote('SP-NOV-W4','2026-11-22','sp'),
  lostQuote('SP-NOV-W5','2026-11-29','sp'),
  lostQuote('LSK-DEC','2026-12-08','lsk'),
  lostQuote('SP-JAN','2026-01-09','sp'),
  lostQuote('LSB-PRIOR-LOST','2025-11-09'),
  lostQuote('LSK-PRIOR-LOST','2025-12-09','lsk'),
  lostQuote('SP-PRIOR-LOST','2025-11-02','sp'),
  {entity:'lsk',year:2024,month:'Sep',status:'Lost',value:0,client:'Historical lost customer'},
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
    const lost=month=>page.locator('[data-lost-month="'+month+'"]');
    const ids=()=>page.locator('#t-quotes-body tr').evaluateAll(rows=>rows.filter(row=>row.cells.length===12).map(row=>row.cells[0].textContent.trim()).sort());
    const expectIds=async(expected,message)=>assert.deepEqual(await ids(),[...expected].sort(),message);
    const expectReset=async message=>{
      assert.equal(await page.evaluate(()=>tradingQuoteDrilldown),null,message);
      assert.equal(await page.locator('#t-quotes-drilldown').isVisible(),false,message);
      assert.equal(await page.locator('[data-won-month][aria-pressed=true], [data-lost-month][aria-pressed=true]').count(),0,message);
    };
    const expectPressed=async(type,month)=>{
      const active=page.locator('[data-won-month][aria-pressed=true], [data-lost-month][aria-pressed=true]');
      assert.equal(await active.count(),1,'Only one status/month drilldown is active');
      assert.equal(await active.getAttribute('data-'+type+'-month'),month);
    };
    const expectBlankPO=async()=>{
      assert.deepEqual(await page.locator('#t-quotes-body tr').evaluateAll(rows=>rows.filter(row=>row.cells.length===12).map(row=>[row.cells[7].textContent,row.cells[8].textContent])),(await ids()).map(()=>['','']),'Lost PO cells are truly empty, not dashes or stale imported values');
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

    // Lost details use Created Date, not stale PO dates, across every entity and
    // fixed calendar week. Keep all original won assertions above and below.
    await page.locator('.t-efp[data-te=lsb]').click();
    await page.locator('#t-year').selectOption('2026');
    const lostBase=await ids(),lostDashboard=await page.locator('#t-kpis').innerText();
    assert.equal(await lost('Nov').innerText(),'1');
    assert.equal(await lost('Nov').getAttribute('aria-controls'),'t-quotes-table');
    assert.match(await lost('Nov').getAttribute('aria-label'),/1 lost records.*Nov.*2026.*LSB.*All weeks/);
    await won('Nov').click();
    await page.locator('#t-quotes-search').fill('unmatched');
    await page.locator('#t-quotes-entity').selectOption('sp');
    await page.locator('#t-quote-filter-no').click();
    await page.locator('[data-select-all]').uncheck();
    await page.locator('[data-action=apply]').click();
    await lost('Nov').focus();await page.keyboard.press('Enter');
    await expectIds(['NOV-LOST'],'Lost replaces won and clears all table filters');
    await expectPressed('lost','Nov');await expectBlankPO();
    assert.equal(await page.evaluate(()=>tradingQuoteFilters.size),0);
    assert.equal(await page.locator('#t-quotes-search').inputValue(),'');
    assert.equal(await page.locator('#t-quotes-entity').inputValue(),'all');
    assert.equal(await page.locator('#t-quotes-scroll').evaluate(node=>node===document.activeElement),true);
    assert.match(await page.locator('#t-quotes-drilldown').innerText(),/Lost · Nov · 2026 · LSB · All weeks · Created Date reporting month/);
    assert.equal(await page.locator('#t-kpis').innerText(),lostDashboard);
    assert.equal(await page.evaluate(()=>tradingMonth),'all');
    for(const key of ['customerPo','poDate']){
      await page.locator('#t-quote-filter-'+key).click();
      assert.deepEqual(await page.locator('[data-filter-list] label span').allTextContents(),['(Blanks)'],'Lost-only column options contain no stale PO data');
      await page.locator('[data-action=cancel]').click();
    }
    await won('Nov').click();await expectIds(novIds,'Won replaces lost, rather than intersecting');
    await expectPressed('won','Nov');
    assert.deepEqual(await page.locator('#t-quotes-body tr').first().evaluate(row=>[row.cells[7].textContent,row.cells[8].textContent]),['PO-NOV-01','01/11/2026'],'Won PO values remain visible');
    await lost('Dec').click();await expectIds(['DEC-LOST'],'Different lost month replaces previous selection');
    await expectPressed('lost','Dec');await expectBlankPO();
    await page.locator('#t-quotes-clear').click();await expectIds(lostBase,'Clear lost restores unchanged dashboard base');
    await expectReset('Clear exits lost drilldown');
    // The same normalized blank values drive search, column filters and sorting
    // in the regular list, not just in a lost-only drilldown.
    await page.locator('#t-quotes-search').fill('PO-NOV-LOST');
    await expectIds([],'Stale Lost customer PO cannot match register search');
    await page.locator('#t-quotes-search').fill('');
    await page.locator('#t-quote-filter-customerPo').click();
    await page.locator('[data-select-all]').uncheck();
    await page.locator('.t-quote-filter-option').filter({hasText:/^\(Blanks\)$/}).locator('input').check();
    await page.locator('[data-action=apply]').click();
    await expectIds(['NOV-LOST','DEC-LOST'],'Blank PO filter finds Lost despite stored PO values');
    await expectBlankPO();
    await page.locator('#t-quotes-clear').click();
    await page.locator('#t-quote-filter-poDate').click();
    await page.locator('[data-select-all]').uncheck();
    await page.locator('.t-quote-filter-option').filter({hasText:/^\(Blanks\)$/}).locator('input').check();
    await page.locator('[data-action=apply]').click();
    await expectIds(['NOV-LOST','DEC-LOST'],'Blank PO Date filter includes Lost; undated Won is excluded by the selected year');
    await page.locator('#t-quotes-clear').click();
    for(const direction of ['asc','desc']){
      await page.locator('#t-quote-filter-poDate').click();
      await page.locator('[data-action='+direction+']').click();
      const dates=await page.locator('#t-quotes-body tr').evaluateAll(rows=>rows.filter(row=>row.cells.length===12).map(row=>row.cells[8].textContent));
      assert.deepEqual(dates.slice(-2),['',''],'Lost dates sort as blanks, not as stale January dates');
    }
    await lost('Jan').focus();await page.keyboard.press('Space');
    assert.equal(await lost('Jan').innerText(),'0');
    assert.equal(await lost('Jan').isEnabled(),true);
    await expectIds([],'Zero-lost month returns empty details, not all quotes');
    await expectPressed('lost','Jan');
    assert.match(await page.locator('#t-quotes-body').innerText(),/No lost quotes/);
    assert.match(await page.locator('#t-quotes-drilldown').innerText(),/0 counted record\(s\); 0 imported quote/);
    await page.locator('#t-quotes-clear').click();await expectIds(lostBase,'Clear zero lost restores base');

    const lostCases=[
      ['lsb','2026','Nov','all',['NOV-LOST']],
      ['lsb','2026','Nov','1',[]],
      ['lsb','2026','Nov','2',['NOV-LOST']],
      ['lsk','2026','Nov','1',['LSK-NOV-W1']],
      ['lsk','2026','Nov','2',['LSK-NOV-W2']],
      ['sp','2026','Nov','3',['SP-NOV-W3']],
      ['sp','2026','Nov','4',['SP-NOV-W4']],
      ['sp','2026','Nov','5',['SP-NOV-W5']],
      ['lsk','2026','Dec','2',['LSK-DEC']],
      ['sp','2026','Jan','2',['SP-JAN']],
      ['lsb','2025','Nov','2',['LSB-PRIOR-LOST']],
      ['lsk','2025','Dec','2',['LSK-PRIOR-LOST']],
      ['sp','2025','Nov','1',['SP-PRIOR-LOST']],
      ['all','2026','Nov','all',['NOV-LOST','LSK-NOV-W1','LSK-NOV-W2','SP-NOV-W3','SP-NOV-W4','SP-NOV-W5']],
      ['all','all','Nov','all',['NOV-LOST','LSK-NOV-W1','LSK-NOV-W2','SP-NOV-W3','SP-NOV-W4','SP-NOV-W5','LSB-PRIOR-LOST','SP-PRIOR-LOST']]
    ];
    for(const [entity,year,month,week,expected] of lostCases){
      await page.locator('.t-efp[data-te='+entity+']').click();
      await expectReset('Entity change resets lost drilldown');
      await page.locator('#t-year').selectOption(year);
      await page.locator('[data-tm='+month+']').click();
      await page.locator('[data-tw="'+week+'"]').click();
      const scopedBase=await ids();
      await lost(month).click();
      await expectIds(expected,'Exact lost IDs: '+[entity,year,month,week].join('/'));
      assert.equal(await lost(month).innerText(),String(expected.length));
      await expectPressed('lost',month);await expectBlankPO();
      assert.match(await page.locator('#t-quotes-drilldown').innerText(),/Created Date reporting month/);
      if(entity==='sp'&&year==='2026'&&month==='Jan'){
        await page.locator('#t-quotes-search').fill('2031-04-19');
        await expectIds([],'Stale Lost PO Date cannot match register search');
        await page.locator('#t-quotes-search').fill('19/04/2031');
        await expectIds([],'Formatted stale Lost PO Date cannot match search either');
        await page.locator('#t-quotes-search').fill('');
        await expectIds(expected,'Removing search restores exact lost scope');
      }
      await page.locator('#t-quotes-clear').click();
      await expectIds(scopedBase,'Clear lost preserves scoped base including active week');
      await lost(month).click();
    }
    await page.locator('#t-year').selectOption('2026');await expectReset('Year change resets lost');
    await lost('Nov').click();await page.locator('[data-tm=Nov]').click();await expectReset('Month change resets lost');
    await lost('Nov').click();await page.locator('[data-tw="2"]').click();await expectReset('Week change resets lost');
    await page.locator('.t-efp[data-te=lsk]').click();
    await page.locator('#t-year').selectOption('2024');
    await lost('Sep').click();await expectIds([],'Historical lost count is not an imported quote');
    assert.match(await page.locator('#t-quotes-drilldown').innerText(),/Lost · Sep · 2024 · LSK.*1 counted record\(s\); 0 imported quote\(s\) available.*1 counted historical record\(s\) without Quote No/);
    await page.locator('#t-quotes-clear').click();await expectReset('Clear historical lost');
    await page.locator('.t-efp[data-te=all]').click();
    await page.locator('#t-year').selectOption('all');
    await lost('Nov').click();
    await page.evaluate(()=>renderTradingView(tradingEntity));
    await expectReset('Refresh ends lost drilldown as well as won');
    await lost('Nov').click();
    const [reopened]=await Promise.all([
      page.waitForResponse(response=>response.url().includes('/api/trading-analytics')&&response.request().method()==='GET'),
      page.evaluate(()=>{closeTradingView();openTradingView();})
    ]);
    await reopened.finished();
    await expectReset('Reopen ends lost drilldown');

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
    console.log('Trading monthly won/lost drilldown regression passed: exact IDs, status switching, zero, missing award, historical limitations, blank Lost PO display/filter/search/sort, table filters, clear, all scopes, weekly dates, keyboard/focus, fresh rows, reopen and no writes.');
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

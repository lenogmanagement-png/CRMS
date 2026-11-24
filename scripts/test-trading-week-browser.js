'use strict';
// Isolated regression only: synthetic records and an ephemeral in-memory database.
// Running this file never connects to a running CRM or writes production data.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const express=require('express'),Database=require('better-sqlite3');
const root=path.resolve(__dirname,'..');
const quote=(no,date,amount=10,entity='lsb')=>({
  id:no,no,entity,status:'Won',createdDate:'2025-11-03',poDate:date,
  awardedAmount:amount,quotationAmount:999,client:'Bintulu Procurement',
  customerPo:'PO-'+no,rfqSource:'weekly-fixture.xlsx'
});
const days=Array.from({length:31},(_,i)=>i+1);
const january=days.map(day=>quote('JAN-'+day,'2026-01-'+String(day).padStart(2,'0'),day*10));
const lost=days.map(day=>({...quote('LOST-'+day,'2026-02-01'),status:'Lost',
  createdDate:'2026-01-'+String(day).padStart(2,'0'),awardedAmount:null}));
const previous=days.map(day=>quote('DEC-'+day,'2025-12-'+String(day).padStart(2,'0'),day));
const register=[...january,...lost,...previous,
  quote('UNDATED','','70'),quote('INVALID','not-a-date',80),
  {...quote('NO-CREATED','2026-01-05'),status:'Lost',createdDate:'',awardedAmount:null},
  quote('OTHER-ENTITY','2026-01-08',91,'lsk'),
  quote('FEB-END','2026-02-28',28),
  quote('LEAP-END','2024-02-29',29)
];
const sum=values=>values.reduce((total,value)=>total+value,0);
(async()=>{
  const db=new Database(':memory:');
  db.exec(fs.readFileSync(path.join(root,'server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const app=express();app.use(express.json({limit:'25mb'}));
  let admin;const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';
  try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  const email='weekly-reader@example.com';
  db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view:true,edit:false},admin:{view:false,edit:false}}),1,'before','before');
  require('../customer-po')(app,db,admin);require('../supplier-po')(app,db,admin);require('../trading-po-margin')(app,db,admin);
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
    ].map(async url=>{const response=await fetch(url);assert.ok(response.ok,'Browser fixture asset available');return response.text();}));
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
    await page.waitForFunction(()=>TDEALS.some(record=>record.no==='LEAP-END'));
    await page.locator('.t-efp[data-te=lsb]').click();
    const before=await page.evaluate(()=>JSON.stringify(TDEALS)),baseline=writes.length;
    const storedBefore=await page.evaluate(()=>localStorage.getItem(LS_TRADING));
    await page.evaluate(records=>{
      window.setTradingExcelComparison(records,{filename:'Weekly fixture.xlsx',entity:'lsb'});
      const original=window.loadTradingPOMargin;
      window.loadTradingPOMargin=function(entity,scope,rows){
        if(scope)window.__weekMarginCall={entity,scope,ids:rows.map(row=>row.no)};
        return original.apply(this,arguments);
      };
    },register);
    assert.equal(await page.locator('#t-week-row').evaluate(node=>node.previousElementSibling.id),'t-month-row');
    assert.equal(await page.locator('#t-week-pills button').count(),6);
    assert.equal(await page.locator('#t-week-pills [aria-pressed=true]').getAttribute('data-tw'),'all');
    assert.equal(await page.locator('#t-week-pills button:disabled').count(),5);
    assert.equal(await page.locator('#t-week-pills [data-tw=all]').isEnabled(),true);
    assert.match(await page.locator('#t-week-hint').innerText(),/choose a month first/i);
    await page.locator('#t-year').selectOption('2026');
    await page.locator('[data-tm=Jan]').click();
    assert.equal(await page.locator('#t-week-pills button:disabled').count(),0);
    for(let week=1;week<=5;week++){
      const bucket=days.filter(day=>Math.min(5,Math.ceil(day/7))===week);
      const expected=[...bucket.map(day=>'JAN-'+day),...bucket.map(day=>'LOST-'+day)].sort();
      const button=page.locator('#t-week-pills [data-tw="'+week+'"]');
      await button.focus();await page.keyboard.press('Enter');
      assert.equal(await button.getAttribute('aria-pressed'),'true');
      assert.equal(await page.locator('#t-week-pills [aria-pressed=true]').count(),1);
      const rendered=await page.locator('#t-quotes-body tr td:first-child').allTextContents();
      assert.deepEqual(rendered.sort(),expected,'Won uses PO Date, Lost uses Created Date; fixed bucket '+week);
      const margin=await page.evaluate(()=>window.__weekMarginCall);
      assert.equal(margin.scope.week,String(week),'PO margin receives active week');
      assert.deepEqual(margin.ids.sort(),expected,'All charts, registers and totals share filtered rows');
      assert.equal(await page.locator('#tex-crm-count').textContent(),String(bucket.length));
      const value=sum(bucket.map(day=>day*10));
      assert.equal(await page.locator('#tex-crm-value').textContent(),'RM '+value.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2}));
      assert.equal(await page.locator('#tex-delta-value').textContent(),'RM 0.00');
      assert.match(await page.locator('#tex-meta').innerText(),new RegExp('Week '+week+' \\('));
      assert.match(await page.locator('#t-section-label').innerText(),new RegExp('Week '+week));
      assert.match(await page.locator('#t-mom-wrap').innerText(),/same week comparison/);
      const mom=await page.evaluate(w=>getMoMData('lsb','Jan','2026',String(w)),week);
      assert.equal(mom.cur.won,bucket.length);assert.equal(mom.cur.lost,bucket.length);
      assert.ok(Math.abs(mom.cur.val-value)<0.001);assert.ok(Math.abs(mom.prev.val-sum(bucket))<0.001);
      assert.match(mom.prevLabel,/Dec 2025/,'January comparison crosses year boundary');
      assert.match(mom.prevLabel,new RegExp('Week '+week));
      const chartTotals=await page.evaluate(()=>({
        won:tradingChart.data.datasets[0].data.reduce((a,b)=>a+(b||0),0),
        value:tradingValChart.data.datasets[0].data.reduce((a,b)=>a+(b||0),0)
      }));
      assert.equal(chartTotals.won,bucket.length);
      assert.ok(Math.abs(chartTotals.value-value/1e6)<1e-9);
    }
    await page.locator('.t-efp[data-te=lsk]').click();
    assert.equal(await page.locator('#t-week-pills [aria-pressed=true]').getAttribute('data-tw'),'5','Entity changes retain week');
    await page.locator('.t-efp[data-te=lsb]').click();
    await page.locator('[data-tm=Feb]').click();
    assert.equal(await page.locator('#t-week-pills [aria-pressed=true]').getAttribute('data-tw'),'all','Month change resets week');
    await page.locator('[data-tw="5"]').click();
    assert.match(await page.locator('[data-tw="5"]').innerText(),/29–end/);
    assert.equal(await page.locator('#tex-crm-count').textContent(),'0','Non-leap February week 5 is empty');
    assert.match(await page.locator('#t-quotes-body').innerText(),/No quotes in this fixed week/);
    await page.locator('#t-year').selectOption('2024');
    assert.equal(await page.locator('#t-week-pills [aria-pressed=true]').getAttribute('data-tw'),'all','Year change resets week');
    assert.equal(await page.locator('#t-week-pills button:disabled').count(),5);
    await page.locator('[data-tm=Feb]').click();await page.locator('[data-tw="5"]').click();
    assert.equal(await page.locator('#tex-crm-count').textContent(),'1','Leap day belongs to week 5');
    assert.match(await page.locator('#t-quotes-body').innerText(),/LEAP-END/);
    await page.locator('[data-tm=all]').click();
    assert.equal(await page.locator('#t-week-pills [aria-pressed=true]').getAttribute('data-tw'),'all');
    assert.equal(await page.locator('#t-week-pills button:disabled').count(),5);
    await page.evaluate(()=>setTradingWeek('2'));
    assert.equal(await page.evaluate(()=>tradingWeek),'all','Programmatic selection cannot bypass month requirement');
    await page.locator('#t-year').selectOption('2026');
    await page.locator('[data-tm=Jan]').click();await page.locator('[data-tw="2"]').click();
    await page.locator('[data-tw=all]').click();
    assert.equal(await page.locator('#tex-crm-count').textContent(),'31','All weeks restores full-month reconciliation');
    const legacy=await page.evaluate(()=>getMoMData('lsb','Jan','2026'));
    assert.equal(legacy.cur.won,31,'Existing MoM callers default to all weeks');
    await page.locator('[data-tw="2"]').click();
    await page.evaluate(()=>{closeTradingView();openTradingView();});
    assert.equal(await page.locator('#t-week-pills [aria-pressed=true]').getAttribute('data-tw'),'all','Reopening resets week');
    assert.equal(await page.locator('#t-week-pills button:disabled').count(),5);
    assert.equal(await page.evaluate(()=>JSON.stringify(TDEALS)),before,'Filters preserve all register data');
    assert.equal(await page.evaluate(()=>localStorage.getItem(LS_TRADING)),storedBefore,'Filters do not persist data');
    assert.equal(writes.length,baseline,'Week selection and reconciliation issue no write requests');
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('#t-week-row').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true,'Week controls wrap on narrow screens');
    assert.deepEqual(errors,[]);
    await context.close();
    console.log('Trading fixed-week browser regression passed: placement, accessibility, boundaries, date basis, shared chart/register/margin scope, reconciliation refresh, same-week MoM, resets, leap day and no writes.');
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

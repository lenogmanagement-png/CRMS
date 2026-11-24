'use strict';
// Isolated synthetic financial fixture with the real application/auth UI.
// Only an ephemeral in-memory database and loopback server are used. No live
// account, CRM data, production authentication bypass or write endpoint is used.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const express=require('express'),Database=require('better-sqlite3');
const TradingPerformance=require('../public/trading-performance-model');
const root=path.resolve(__dirname,'..');
function customer(id,amount='10000.00',extra={}){
  return {id,type:'customer',entity:'lsb',customer:'Bintulu Procurement',customerPo:'CPO-'+id,
    quoteNo:'QUOTE-'+id,jobNo:'JOB-'+id,sourceAmount:amount,sourceAmountDecimal:amount,sourceCurrency:'MYR',
    revision:1,sourceTag:'source-'+id,referenceTag:'reference-'+id,poReferences:['CPO-'+id],
    reasons:[],financialChecks:[],eligible:false,review:null,
    data:{createdDate:'2025-10-01',poDate:'2026-01-12',sourceAwardedAmountMinor:amount?Math.round(Number(amount)*100):null},...extra};
}
const customers=[
  customer('MISSING'),customer('ESTIMATE','2400.00'),customer('VERIFIED','1800.00'),
  customer('LOSS','800.00'),customer('OTHER','',{reasons:['Final sales amount requires confirmation.']}),
  ...Array.from({length:21},(_,i)=>customer('PENDING-'+String(i+1).padStart(2,'0'),'175.35')),
  customer('LSK','910.00',{entity:'lsk',customer:'Sarawak Maintenance'}),
  customer('PRIOR','630.00',{data:{createdDate:'2024-10-01',poDate:'2025-01-12'}}),
  customer('FEB','211.00',{data:{createdDate:'2025-10-01',poDate:'2026-02-12'}}),
  customer('WEEK3','317.00',{data:{createdDate:'2025-10-01',poDate:'2026-01-19'}})
];
function supplier(id,customerId,amount){
  const c=customers.find(c=>c.id===customerId);
  return {id,type:'supplier',entity:c.entity,customer:c.customer,supplier:'Miri Components',
    supplierPo:'SPO-'+id,customerPo:c.customerPo,quoteNo:c.quoteNo,jobNo:c.jobNo,
    sourceAmount:String(amount/100),sourceAmountDecimal:String(amount/100),sourceCurrency:'MYR',
    revision:1,sourceTag:id,referenceTag:id,poReferences:[c.customerPo],
    candidates:[{id:c.id}],reasons:[],financialChecks:[],eligible:false,review:null,data:{createdDate:'2026-01-13'}};
}
const suppliers=[
  supplier('EST-A','ESTIMATE',50000),supplier('EST-B','ESTIMATE',70000),
  supplier('VER-A','VERIFIED',100000),supplier('LOSS-A','LOSS',100000),
  supplier('OTHER-A','OTHER',40000),supplier('CANDIDATE','MISSING',19000)
];
function group(id,sales,costIds,eligible=true){
  const c=customers.find(c=>c.id===id);
  const amounts={'EST-A':50000,'EST-B':70000,'VER-A':100000,'LOSS-A':100000,'OTHER-A':40000};
  const supplierCosts=costIds.map(id=>({supplierId:id,supplierPo:'SPO-'+id,amountMinor:amounts[id],basis:['po']}));
  const cost=supplierCosts.reduce((sum,c)=>sum+c.amountMinor,0);
  return {customerId:id,entity:c.entity,customer:c.customer,customerPo:c.customerPo,quoteNo:c.quoteNo,jobNo:c.jobNo,
    eligible,salesMinor:eligible?sales:null,costMinor:eligible?cost:null,marginMinor:eligible?sales-cost:null,
    marginPercent:eligible?(sales-cost)/sales*100:null,supplierCosts,reasons:eligible?[]:c.reasons,financialChecks:[]};
}
const estimatedGroups=[
  group('ESTIMATE',240000,['EST-A','EST-B']),group('VERIFIED',180000,['VER-A']),
  group('LOSS',80000,['LOSS-A']),group('OTHER',null,['OTHER-A'],false)
];
function view(groups){
  const comparison=groups.filter(g=>g.eligible),ids=new Set(comparison.map(g=>g.customerId));
  const costIds=new Set(comparison.flatMap(g=>g.supplierCosts.map(s=>s.supplierId)));
  const salesMinor=comparison.reduce((sum,g)=>sum+g.salesMinor,0),costMinor=comparison.reduce((sum,g)=>sum+g.costMinor,0);
  return {comparison,matchedGroups:groups,
    customerRecords:customers.map(c=>({...c,eligible:ids.has(c.id)})),
    supplierRecords:suppliers.map(s=>({...s,eligible:costIds.has(s.id)})),
    summary:{salesMinor,costMinor,marginMinor:salesMinor-costMinor,marginPercent:(salesMinor-costMinor)/salesMinor*100}};
}
const payload={...view([estimatedGroups[1]]),estimated:view(estimatedGroups),duplicateImports:[],importWarnings:[],periodYears:['2025','2026']};
const register=customers.map(c=>({entity:c.entity,status:'Won',client:c.customer,customerPo:c.customerPo,no:c.quoteNo,
  createdDate:c.data.createdDate,poDate:c.data.poDate,awardedAmount:Number(c.sourceAmountDecimal)||null}));
(async()=>{
  const db=new Database(':memory:');
  db.exec(fs.readFileSync(path.join(root,'server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const app=express();app.use(express.json());
  let admin;const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';
  try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [email,edit]of [['details-editor@example.com',true],['details-reader@example.com',false]]){
    db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view:true,edit},admin:{view:false,edit:false}}),1,'before','before');
  }
  require('../customer-po')(app,db,admin);require('../supplier-po')(app,db,admin);
  let failNext=false,holdNext=false,release;
  app.get('/api/trading-po-margin',admin.requirePerm('trading_performance','view'),async(req,res)=>{
    if(holdNext){holdNext=false;await new Promise(resolve=>{release=resolve;});}
    if(failNext){failNext=false;return res.status(503).json({error:'Synthetic PO service unavailable. Refresh to retry.'});}
    res.json(TradingPerformance.scopeMargin(payload,req.query));
  });
  app.get('/api/trading-po-margin/reviews/:type/:id',admin.requirePerm('trading_performance','view'),(req,res)=>res.json({reviews:[]}));
  app.get('/api/trading-analytics',admin.requirePerm('trading_performance','view'),(req,res)=>res.json({records:register}));
  app.get('/api/store',(req,res)=>res.json({data:{}}));
  app.use(express.static(path.join(root,'public')));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  let browser;
  const errors=[],writes=[];
  try{
    const assets=await Promise.all([
      'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.0/chart.umd.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'
    ].map(async url=>{const response=await fetch(url);assert.ok(response.ok);return response.text();}));
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
    async function open(email){
      const context=await browser.newContext();
      await context.addInitScript(email=>localStorage.setItem('lenog_session_email',email),email);
      const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>{
        const request=route.request(),url=request.url();
        if(url.includes('chart.umd.min.js'))return route.fulfill({contentType:'application/javascript',body:assets[0]});
        if(url.includes('xlsx.full.min.js'))return route.fulfill({contentType:'application/javascript',body:assets[1]});
        if(!url.startsWith(base))return route.abort();
        if(!['GET','HEAD'].includes(request.method())&&!url.includes('/api/auth/login')){
          writes.push({url,method:request.method()});
          return route.fulfill({status:405,contentType:'application/json',body:'{"error":"No fixture writes allowed"}'});
        }
        return route.continue();
      });
      await page.goto(base);await page.locator('#nav-trading').click();
      // Real scope handlers, not a mocked render/model.
      await page.evaluate(()=>{setTradingYear('all');setTradingMonth('all');setTradingWeek('all');setTradingEntity('all');});
      await ready(page,30);
      return {page,context};
    }
    async function ready(page,count){
      await page.waitForFunction(count=>document.getElementById('po-margin-detail-all').textContent===String(count),count);
    }
    const {page,context}=await open('details-editor@example.com');
    const row=id=>page.locator('[data-margin-detail-id="'+id+'"]');
    const totals=await page.locator('.po-margin-cards').innerText(),baseline=writes.length;
    assert.equal(await page.locator('#po-margin-matched tr').count(),20);
    assert.match(await page.locator('#po-margin-detail-page').innerText(),/Page 1 of 2/);
    await page.locator('#po-margin-detail-next').click();
    assert.match(await page.locator('#po-margin-detail-page').innerText(),/Page 2 of 2/);
    await page.locator('#po-margin-detail-prev').click();
    assert.equal(await row('MISSING').getAttribute('data-status'),'unresolved');
    assert.match(await row('MISSING').innerText(),/Source amount \(not confirmed\): RM 10,000.00/);
    assert.match(await row('MISSING').innerText(),/Missing \/ incomplete costs/);
    assert.equal(await row('MISSING').locator('td').nth(5).innerText(),'Unavailable');
    assert.equal(await row('MISSING').locator('td').nth(6).innerText(),'—');
    assert.doesNotMatch(await row('MISSING').innerText(),/RM 0\.00|100\.00%/);
    assert.match(await row('MISSING').innerText(),/Candidates only.*not confirmed allocations: SPO-CANDIDATE/);
    assert.equal(await row('ESTIMATE').getAttribute('data-status'),'estimated');
    assert.match(await row('ESTIMATE').innerText(),/SPO-EST-A.*RM 500.00/s);
    assert.match(await row('ESTIMATE').innerText(),/SPO-EST-B.*RM 700.00/s);
    assert.equal(await row('ESTIMATE').locator('td').nth(5).innerText(),'RM 1,200.00');
    assert.equal(await row('VERIFIED').getAttribute('data-status'),'verified');
    await page.locator('[data-margin-detail-filter=loss]').click();
    assert.equal(await page.locator('#po-margin-matched tr').count(),1);
    assert.equal(await row('LOSS').locator('td').nth(5).innerText(),'RM -200.00');
    assert.equal(await row('LOSS').locator('td').nth(6).innerText(),'-25.00%');
    assert.equal(await page.locator('.po-margin-cards').innerText(),totals,'List filters do not alter eligible totals');
    await page.locator('[data-margin-detail-filter=missing]').click();
    assert.equal(await row('MISSING').count(),1);
    assert.equal(await row('ESTIMATE').count(),0);
    await page.locator('[data-margin-detail-filter=unresolved]').click();
    assert.equal(await row('OTHER').count(),1);
    assert.equal(await row('MISSING').count(),0);
    await page.locator('#po-margin-detail-clear').click();
    await page.locator('#po-margin-detail-search').fill('spo-est-b');
    assert.equal(await row('ESTIMATE').count(),1);
    assert.equal(await page.locator('#po-margin-matched tr').count(),1);
    await page.locator('#po-margin-detail-search').fill('not-present-in-fixture');
    assert.match(await page.locator('#po-margin-matched').innerText(),/No Customer POs match/);
    await page.locator('#po-margin-detail-clear').click();
    assert.equal(await page.locator('#po-margin-detail-search').inputValue(),'');
    assert.equal(await page.locator('#po-margin-matched tr').count(),20);
    await page.locator('#po-margin-view').selectOption('verified');
    assert.equal(await row('ESTIMATE').getAttribute('data-status'),'unresolved');
    assert.equal(await row('ESTIMATE').locator('td').nth(5).innerText(),'Unavailable');
    assert.equal(await row('VERIFIED').getAttribute('data-status'),'verified');
    assert.equal(await page.locator('#po-margin-sales').innerText(),'RM 1,800.00');
    await page.locator('#po-margin-view').selectOption('provisional');
    await page.locator('#po-margin-customer').selectOption('Sarawak Maintenance');await ready(page,1);
    assert.match(await page.locator('#po-margin-matched').innerText(),/CPO-LSK/);
    await page.locator('#po-margin-customer').selectOption('Bintulu Procurement');await ready(page,29);
    await page.locator('#po-margin-po').selectOption(JSON.stringify(['lsb','CPO-MISSING']));await ready(page,1);
    assert.equal(await row('MISSING').count(),1);
    await page.locator('#po-margin-entity').selectOption('lsb');await ready(page,29);
    await page.locator('#t-year').selectOption('2026');await ready(page,28);
    await page.locator('.t-mfp[data-tm=Jan]').click();await ready(page,27);
    await page.locator('[data-tw="2"]').click();await ready(page,26);
    assert.match(await page.locator('#po-margin-details-scope').innerText(),/Year: 2026.*Month: Jan.*Week: 2/);
    assert.match(await page.locator('#po-margin-details-scope').innerText(),/Reporting date basis: Customer PO Date/);
    assert.match(await page.locator('#po-margin-details').innerText(),/additional freight, duties and transport/);
    // Hold the response to prove old numbers disappear before network completion.
    holdNext=true;failNext=true;
    await page.locator('#po-margin-refresh').click();
    await page.waitForFunction(()=>document.getElementById('po-margin-matched').textContent.includes('Loading PO records'));
    assert.equal(await page.locator('[data-margin-detail-id]').count(),0);
    assert.equal(await page.locator('#po-margin-detail-all').innerText(),'—');
    assert.equal(await page.locator('#po-margin-sales').innerText(),'—');
    while(!release)await new Promise(resolve=>setTimeout(resolve,10));
    release();release=null;
    await page.waitForFunction(()=>document.getElementById('po-margin-matched').textContent.includes('Synthetic PO service unavailable'));
    assert.equal(await page.locator('[data-margin-detail-id]').count(),0);
    assert.equal(await page.locator('#po-margin-detail-search').isDisabled(),true);
    await page.locator('#po-margin-refresh').click();await ready(page,26);
    assert.equal(writes.length,baseline,'Editor detail browsing sends no write requests');
    await context.close();
    const reader=await open('details-reader@example.com'),readerBaseline=writes.length;
    assert.equal(await reader.page.evaluate(()=>window.lenogCanEdit('trading_performance')),false);
    await reader.page.locator('[data-margin-detail-review="customer|MISSING"]').click();
    assert.equal(await reader.page.locator('#po-margin-review-dialog').evaluate(node=>node.open),true);
    assert.equal(await reader.page.locator('#po-margin-review-save').isDisabled(),true);
    assert.equal(await reader.page.locator('#po-margin-decision').isDisabled(),true);
    await reader.page.locator('#po-margin-review-close').click();
    await reader.page.locator('[data-margin-detail-filter=missing]').click();
    await reader.page.locator('#po-margin-detail-search').fill('MISSING');
    assert.equal(await reader.page.locator('[data-margin-detail-id=MISSING]').count(),1);
    await reader.page.locator('#po-margin-detail-clear').click();
    await reader.page.setViewportSize({width:390,height:844});
    assert.equal(await reader.page.locator('#po-margin-details').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
    assert.equal(writes.length,readerBaseline,'Read-only detail/review browsing sends no writes');
    await reader.context.close();
    assert.deepEqual(errors,[]);
    console.log('PO details browser regression passed: missing costs, mode eligibility, multi-supplier breakdown, loss, filters/search/clear, pagination, all scopes, loading/error clearing, existing read-only review and no browsing writes.');
  }finally{
    if(release)release();
    if(browser)await browser.close();
    await new Promise(resolve=>server.close(resolve));db.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});

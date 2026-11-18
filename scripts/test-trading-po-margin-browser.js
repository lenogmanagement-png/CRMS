'use strict';
// Exercise both supplied Excel files and the complete review-to-dashboard flow
// in an isolated database; simulated verification never touches live CRM data.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const root=path.resolve(__dirname,'..');
(async()=>{
  const db=new Database(':memory:');db.exec(fs.readFileSync(path.join(root,'server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const app=express();app.use(express.json({limit:'25mb'}));const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
  try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [email,edit]of [['editor@example.com',true],['viewer@example.com',false]])db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view:true,edit},admin:{view:false,edit:false}}),1,'before','before');
  require('../customer-po')(app,db,admin);require('../supplier-po')(app,db,admin);require('../trading-po-margin')(app,db,admin);
  const register=[
    {entity:'lsb',createdDate:'2026-01-12',status:'Won',client:'Estimate client',no:'Q1',customerPo:'SEARCH-PO-1',awardedAmount:1000},
    {entity:'lsk',createdDate:'2026-02-12',status:'Won',client:'LSK test client',no:'Q1',customerPo:'SEARCH-PO-1',awardedAmount:2100},
    {entity:'sp',createdDate:'2025-01-12',status:'Won',client:'Other client',no:'Q1',customerPo:'SEARCH-PO-1',awardedAmount:500}
  ];
  app.get('/api/trading-analytics',admin.requirePerm('trading_performance','view'),(req,res)=>res.json({records:register}));
  app.get('/api/store',(req,res)=>res.json({data:{}}));app.use(express.static(path.join(root,'public')));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const base='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
    const context=await browser.newContext();await context.addInitScript(()=>localStorage.setItem('lenog_session_email','editor@example.com'));
    const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
    const [chart,xlsx]=await Promise.all(['https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.0/chart.umd.min.js','https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'].map(async url=>{const r=await fetch(url);assert.ok(r.ok);return r.text();}));
    await page.route('**/*',route=>{
      const request=route.request(),url=request.url();if(url.includes('chart.umd.min.js'))return route.fulfill({contentType:'application/javascript',body:chart});
      if(url.includes('xlsx.full.min.js'))return route.fulfill({contentType:'application/javascript',body:xlsx});if(!url.startsWith(base))return route.abort();
      if(!['GET','HEAD'].includes(request.method())&&!['/api/customer-pos','/api/supplier-pos','/api/trading-po-margin','/api/auth/login'].some(p=>url.includes(p)))return route.fulfill({contentType:'application/json',body:'{"ok":true}'});
      return route.continue();
    });
    await page.goto(base);await page.locator('#nav-trading').click();
    const unrelated=()=>['kv_store','tenders','trading_deals','app_users'].map(name=>db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all());
    const before=unrelated();let refreshes=0;page.on('request',request=>{if(request.url()===base+'/api/trading-po-margin'&&request.method()==='GET')refreshes++;});
    const customerFile=fs.readFileSync(path.join(root,'trading-po-reference/Customer PO Listing_2026.xlsx'));
    const supplierFile=fs.readFileSync(path.join(root,'trading-po-reference/Supplier PO Listing_2026-10-09-00-37-20.xlsx'));
    async function upload(prefix,buffer,drag=false,name='Masterlist.xlsx'){
      if(drag){const transfer=await page.evaluateHandle(({bytes,name})=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],name,{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));return dt;},{bytes:[...buffer],name});await page.locator('#'+prefix+'-drop').dispatchEvent('drop',{dataTransfer:transfer});await transfer.dispose();}
      else await page.locator('#'+prefix+'-file').setInputFiles({name,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer});
      await page.waitForFunction(id=>!document.getElementById(id+'-mapping-wrap').hidden&&!document.getElementById(id+'-preview-btn').disabled,prefix);
      await page.locator('#'+prefix+'-preview-btn').click();await page.waitForFunction(id=>!document.getElementById(id+'-preview').hidden,prefix);
      await page.locator('#'+prefix+(prefix==='t-po'?'-amount-confirm':'-review-confirm')).check();await page.locator('#'+prefix+'-confirm').click();
      await page.waitForFunction(id=>document.getElementById(id+'-status').textContent.startsWith('Import saved:'),prefix);
    }
    await page.locator('#t-po-entity').selectOption('lsb');await upload('t-po',customerFile,false,'Customer PO Listing.xlsx');
    assert.equal(db.prepare('SELECT count(*) n FROM customer_po_records').get().n,278);assert.match(await page.locator('#t-po-status').innerText(),/2 invalid/);
    await page.waitForFunction(()=>document.getElementById('po-margin-review-count').textContent==='(278)');
    await page.locator('#t-spo-entity').selectOption('lsb');await upload('t-spo',supplierFile,true,'Supplier PO Listing.xlsx');
    assert.equal(db.prepare('SELECT count(*) n FROM supplier_po_records').get().n,588);
    await page.waitForFunction(()=>document.getElementById('po-margin-review-count').textContent==='(866)');assert.ok(refreshes>=2);
    assert.notEqual(await page.locator('#po-margin-sales').innerText(),'—');assert.notEqual(await page.locator('#po-margin-cost').innerText(),'—');
    assert.equal(await page.locator('#po-margin-view').inputValue(),'provisional');
    assert.match(await page.locator('#po-margin-status').innerText(),/278 Customer PO and 588 financial Supplier PO observations/);
    assert.ok(Number((await page.locator('#po-margin-matched-count').innerText()).replace(/[()]/g,''))>0);
    assert.match(await page.locator('#po-margin-doughnut').innerText(),/Estimated Margin/);
    assert.equal(await page.locator('.po-margin-doughnut-cost').count(),1);
    assert.match(await page.locator('#po-margin-financial-audit-summary').innerText(),/of 261/);
    await page.locator('#po-margin-financial-audit').evaluate(node=>node.open=true);
    assert.match(await page.locator('#po-margin-financial-checks').innerText(),/Active PO status/);
    assert.match(await page.locator('#po-margin-financial-checks').innerText(),/Foreign currency conversion/);
    assert.equal(await page.locator('#po-margin-doughnut').evaluate(node=>!!(node.compareDocumentPosition(document.querySelector('.po-margin-cards'))&Node.DOCUMENT_POSITION_FOLLOWING)),true);
    await page.locator('#po-margin-view').selectOption('verified');
    const state=await page.request.get(base+'/api/trading-po-margin',{headers:{'X-User-Email':'editor@example.com'}}).then(r=>r.json());
    const customer=state.customerRecords.find(r=>r.jobNo==='P114'),costs=state.supplierRecords.filter(r=>['PO-2601_0013-R1','PO-2601_0040'].includes(r.supplierPo));assert.ok(customer);assert.equal(costs.length,2);
    const originalRecords=()=>['customer_po_records','supplier_po_records'].map(name=>db.prepare('SELECT * FROM '+name+' ORDER BY id').all());const originalBefore=originalRecords();
    await page.locator('#po-margin-customer').selectOption(customer.customer);await page.locator('#po-margin-po').selectOption(JSON.stringify([customer.entity,customer.customerPo.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase()]));
    await page.locator('#po-margin-review-list summary').first().click();
    async function verify(type,id){
      await page.locator('[data-margin-review="'+type+'|'+id+'"]').click();await page.locator('#po-margin-decision').selectOption('verified');
      await page.locator('#po-margin-evidence').fill('Automated test: explicitly verified active value, currency, tax and references using test evidence.');
      await page.locator('#po-margin-currency').fill('MYR');await page.locator('#po-margin-tax').selectOption('excludes_sst');
      await page.locator('#po-margin-reference-basis').selectOption('po');await page.locator('#po-margin-scope').selectOption(type==='customer'?'po_total':'whole_po');
      if(type==='supplier'){await page.locator('[data-link-customer]').selectOption(customer.id);await page.locator('[data-link-basis]').selectOption('po_quote');}
      for(const id of ['active','amount','reference'])await page.locator('#po-margin-'+id+'-check').check();
      if(type==='customer')await page.locator('#po-margin-costs-check').check();
      await page.locator('#po-margin-review-preview-btn').click();await page.waitForFunction(()=>!document.getElementById('po-margin-review-output').hidden);
      assert.equal(await page.locator('#po-margin-review-save').isDisabled(),true);await page.locator('#po-margin-review-confirm-check').check();
      await page.locator('#po-margin-review-save').click();await page.waitForFunction(()=>!document.getElementById('po-margin-review-dialog').open);
    }
    await verify('customer',customer.id);assert.equal(await page.locator('#po-margin-sales').innerText(),'—');
    await verify('supplier',costs[0].id);assert.equal(await page.locator('#po-margin-sales').innerText(),'—');
    await verify('supplier',costs[1].id);
    assert.equal(await page.locator('#po-margin-sales').innerText(),'RM 500.00');assert.equal(await page.locator('#po-margin-cost').innerText(),'RM 179.90');assert.equal(await page.locator('#po-margin-rm').innerText(),'RM 320.10');assert.equal(await page.locator('#po-margin-percent').innerText(),'64.02%');assert.equal(await page.locator('.po-margin-bar').count(),2);
    await page.locator('#po-margin-view').selectOption('provisional');
    assert.equal(await page.locator('.po-margin-doughnut-cost').count(),1);
    assert.equal(await page.locator('.po-margin-doughnut-profit').count(),1);
    assert.match(await page.locator('#po-margin-doughnut').innerText(),/RM 179.90/);
    assert.match(await page.locator('#po-margin-doughnut').innerText(),/RM 320.10/);
    assert.match(await page.locator('#po-margin-financial-audit-summary').innerText(),/1 of 1/);
    const costShare=await page.locator('.po-margin-doughnut-cost').getAttribute('stroke-dasharray');
    assert.ok(Math.abs(Number(costShare.split(' ')[0])-35.98)<0.000001);
    await page.locator('#po-margin-view').selectOption('verified');
    assert.deepEqual(originalRecords(),originalBefore);
    await page.locator('#po-margin-entity').selectOption('sp');assert.equal(await page.locator('#po-margin-sales').innerText(),'—');await page.locator('#po-margin-entity').selectOption('lsb');await page.locator('#po-margin-customer').selectOption(customer.customer);await page.locator('#po-margin-po').selectOption(JSON.stringify([customer.entity,customer.customerPo.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase()]));assert.equal(await page.locator('#po-margin-rm').innerText(),'RM 320.10');
    await page.locator('#po-margin-po').selectOption(JSON.stringify([customer.entity,state.customerRecords.find(c=>c.jobNo==='P115').customerPo.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase()]));assert.equal(await page.locator('#po-margin-sales').innerText(),'—');await page.locator('#po-margin-po').selectOption(JSON.stringify([customer.entity,customer.customerPo.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase()]));
    const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('Supplier PO Masterlist');sheet.addRow(require('../public/supplier-po-model').headers);sheet.addRow([999,'Test additional supplier',customer.customer,customer.quoteNo,customer.customerPo,'PO-MARGIN-TEST-NEW','MYR 10.00','14/10/2026 01:00 PM']);
    await upload('t-spo',Buffer.from(await workbook.xlsx.writeBuffer()),false,'Additional supplier.xlsx');
    await page.waitForFunction(()=>document.getElementById('po-margin-sales').textContent==='—');
    await page.locator('#po-margin-excluded-wrap summary').first().click();assert.match(await page.locator('#po-margin-excluded').innerText(),/cost set|unresolved/);
    const afterNew=await page.request.get(base+'/api/trading-po-margin',{headers:{'X-User-Email':'editor@example.com'}}).then(r=>r.json());const extra=afterNew.supplierRecords.find(r=>r.supplierPo==='PO-MARGIN-TEST-NEW');
    await verify('supplier',extra.id);assert.equal(await page.locator('#po-margin-sales').innerText(),'—');await verify('customer',customer.id);
    assert.equal(await page.locator('#po-margin-cost').innerText(),'RM 189.90');assert.equal(await page.locator('#po-margin-rm').innerText(),'RM 310.10');assert.equal(await page.locator('#po-margin-percent').innerText(),'62.02%');
    await page.reload();await page.locator('#nav-trading').click();await page.locator('#po-margin-view').selectOption('verified');await page.waitForFunction(()=>document.getElementById('po-margin-sales').textContent==='RM 500.00');assert.equal(await page.locator('#po-margin-rm').innerText(),'RM 310.10');
    await page.locator('#trading-po-margin').scrollIntoViewIfNeeded();await page.screenshot({path:process.env.MARGIN_SCREENSHOT||'/tmp/po-margin-browser.png'});
    await page.setViewportSize({width:390,height:844});await page.locator('#trading-po-margin').scrollIntoViewIfNeeded();assert.equal(await page.locator('.po-margin-bars').count(),2);
    const viewer=await browser.newContext();await viewer.addInitScript(()=>localStorage.setItem('lenog_session_email','viewer@example.com'));const viewerPage=await viewer.newPage();await viewerPage.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());await viewerPage.goto(base);const response=await viewerPage.request.get(base+'/api/trading-po-margin',{headers:{'X-User-Email':'viewer@example.com'}});assert.equal(response.status(),200);assert.equal((await response.json()).summary.salesMinor,50000);
    const denied=await viewerPage.request.post(base+'/api/trading-po-margin/review/preview',{headers:{'X-User-Email':'viewer@example.com'},data:{type:'customer',id:customer.id}});assert.equal(denied.status(),403);
    const finalState=await page.request.get(base+'/api/trading-po-margin',{headers:{'X-User-Email':'editor@example.com'}}).then(r=>r.json());
    let chartState=structuredClone(finalState),holdLSK,requestHeld,failSP=false;
    const trading=require('../public/trading-performance-model');
    await page.route(url=>url.origin===base&&url.pathname==='/api/trading-po-margin',async route=>{
      const query=Object.fromEntries(new URL(route.request().url()).searchParams);
      if(query.entity==='sp'&&failSP)return route.fulfill({status:503,json:{error:'Synthetic margin request failed.'}});
      const response=trading.scopeMargin(chartState,query);
      if(query.entity==='lsk'&&holdLSK){requestHeld();await holdLSK;}
      return route.fulfill({json:response});
    });
    await page.locator('#po-margin-view').selectOption('provisional');
    await page.locator('#po-margin-customer').selectOption(customer.customer);
    await page.locator('#po-margin-po').selectOption(JSON.stringify([customer.entity,customer.customerPo.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase()]));
    const chartGroup=chartState.estimated.comparison.find(r=>r.customerId===customer.id);
    Object.assign(chartGroup,{salesMinor:10000,costMinor:18990,marginMinor:-8990,marginPercent:-89.9});
    await page.evaluate(()=>window.loadTradingPOMargin());
    assert.match(await page.locator('#po-margin-doughnut').innerText(),/Estimated loss: RM 89.90/);
    assert.equal(await page.locator('.po-margin-doughnut-profit').count(),0);
    Object.assign(chartGroup,{salesMinor:0,costMinor:0,marginMinor:0,marginPercent:null});
    await page.evaluate(()=>window.loadTradingPOMargin());
    assert.match(await page.locator('#po-margin-doughnut').innerText(),/Zero sales/);
    assert.equal(await page.locator('#po-margin-percent').innerText(),'—');
    // Deterministic filter and weighted-margin examples use the production evaluator.
    const model=require('../trading-po-margin-model');
    const cs=[{id:'c1',entity:'lsb',customer:'Estimate client',customerPo:'SEARCH-PO-1',quoteNo:'Q1',jobNo:'J1',sourceAmountDecimal:'1000'},
      {id:'c2',entity:'lsb',customer:'Estimate client',customerPo:'SEARCH-PO-2',quoteNo:'Q2',jobNo:'J2',sourceAmountDecimal:'100'},
      {id:'c3',entity:'lsb',customer:'Estimate client',customerPo:'SEARCH-UNMATCHED',quoteNo:'Q3',jobNo:'J3',sourceAmountDecimal:'900'},
      {id:'c4',entity:'sp',customer:'Other client',customerPo:'SEARCH-PO-1',quoteNo:'Q1',jobNo:'J1',sourceAmountDecimal:'500'},
      {id:'c5',entity:'lsk',customer:'LSK test client',customerPo:'SEARCH-PO-1',quoteNo:'Q1',jobNo:'J1',sourceAmountDecimal:'2000'}].map(r=>({
      ...r,type:'customer',sourceTag:r.id,data:{sourceAwardedAmountMinor:Number(r.sourceAmountDecimal)*100,
        createdDate:r.entity==='lsb'?'2026-01-12':r.entity==='lsk'?'2026-02-12':'2025-01-12'}
    }));
    const ss=[['s1','c1','200.25'],['s2','c1','99.75'],['s3','c2','100'],['s4','c4','100'],['s5','c5','750']].map(([id,cid,amount])=>{
      const c=cs.find(r=>r.id===cid);return {...c,id,type:'supplier',supplierPo:'SUPPLIER-'+id,sourceTag:id,sourceCurrency:'MYR',sourceAmountDecimal:amount};
    });
    ss.push({...ss.at(-1),id:'s6',supplierPo:'SUPPLIER-ORPHAN',customerPo:'ORPHAN',quoteNo:'ORPHAN',jobNo:'ORPHAN',sourceAmountDecimal:'999'});
    chartState={...finalState,estimated:model.evaluateEstimated(cs,ss)};
    await page.evaluate(()=>window.loadTradingPOMargin());
    await page.locator('#po-margin-entity').selectOption('lsb');
    await page.locator('#po-margin-customer').selectOption('Estimate client');
    await page.locator('#po-margin-po').selectOption('');
    assert.deepEqual(await page.locator('.po-margin-cards strong').allTextContents(),['RM 1,100.00','RM 400.00','RM 700.00','63.64%']);
    await page.locator('#po-margin-po-search').fill('po-1');
    assert.equal(await page.locator('#po-margin-po option').count(),2);
    await page.locator('#po-margin-po').selectOption(JSON.stringify(['lsb','SEARCH-PO-1']));
    assert.deepEqual(await page.locator('.po-margin-cards strong').allTextContents(),['RM 1,000.00','RM 300.00','RM 700.00','70.00%']);
    assert.ok(Math.abs(Number((await page.locator('.po-margin-doughnut-cost').getAttribute('stroke-dasharray')).split(' ')[0])-30)<0.000001);
    await page.evaluate(()=>window.dispatchEvent(new Event('crm-po-imported')));
    await page.waitForFunction(()=>document.getElementById('po-margin-sales').textContent==='RM 1,000.00');
    assert.equal(await page.locator('#po-margin-po').inputValue(),JSON.stringify(['lsb','SEARCH-PO-1']));
    await page.locator('#po-margin-po-search').fill('');
    await page.locator('#po-margin-po').selectOption(JSON.stringify(['lsb','SEARCH-UNMATCHED']));
    assert.deepEqual(await page.locator('.po-margin-cards strong').allTextContents(),['—','—','—','—']);
    await page.locator('#po-margin-excluded-wrap').evaluate(node=>node.open=true);
    assert.match(await page.locator('#po-margin-excluded').innerText(),/missing costs are unavailable/);
    await page.locator('#po-margin-entity').selectOption('sp');
    await page.locator('#po-margin-po').selectOption(JSON.stringify(['sp','SEARCH-PO-1']));
    assert.equal(await page.locator('#po-margin-sales').innerText(),'RM 500.00');
    await page.locator('#po-margin-entity').selectOption('all');
    await page.waitForFunction(()=>document.getElementById('po-margin-sales').textContent==='RM 3,600.00');
    assert.deepEqual(await page.locator('.po-margin-cards strong').allTextContents(),['RM 3,600.00','RM 1,250.00','RM 2,350.00','65.28%']);

    await page.locator('.t-efp[data-te=lsk]').click();
    await page.waitForFunction(()=>document.getElementById('po-margin-sales').textContent==='RM 2,000.00');
    assert.equal(await page.locator('#po-margin-entity').inputValue(),'lsk');
    assert.equal(await page.locator('#t-kpis .val .t-kv').innerText(),'RM 2,100.00');
    assert.equal(await page.locator('#po-margin-cost').innerText(),'RM 750.00');
    assert.match(await page.locator('#po-margin-reconciliation-rows').innerText(),/Register awards less eligible Customer PO sales\s+—\s+RM 100.00/);
    await page.locator('#t-year').selectOption('2026');
    await page.locator('.t-mfp[data-tm=Feb]').click();
    await page.waitForFunction(()=>document.getElementById('po-margin-cost').textContent==='RM 750.00');
    assert.match(await page.locator('#po-margin-excluded').textContent(),/SUPPLIER-ORPHAN/);
    assert.match(await page.locator('#po-margin-excluded').textContent(),/Unassigned to a reporting period/);
    assert.deepEqual(await page.evaluate(()=>Chart.getChart('t-chart-value').data.labels),['Feb']);
    await page.locator('.t-mfp[data-tm=Mar]').click();
    await page.waitForFunction(()=>document.getElementById('po-margin-status').textContent.includes('No financial Customer PO'));
    assert.deepEqual(await page.locator('#po-margin-po option').allTextContents(),['All Customer POs']);
    assert.equal(await page.locator('#t-kpis .val .t-kv').innerText(),'—');
    assert.equal(await page.locator('#t-donut-legend').textContent(),'');

    await page.locator('#t-year').selectOption('all');
    await page.locator('#po-margin-entity').selectOption('lsb');
    await page.waitForFunction(()=>document.getElementById('po-margin-sales').textContent==='RM 1,100.00');
    let release;
    holdLSK=new Promise(resolve=>{release=resolve;});
    const held=new Promise(resolve=>{requestHeld=resolve;});
    await page.locator('#po-margin-entity').selectOption('lsk');
    await held;
    assert.equal(await page.locator('#po-margin-sales').innerText(),'—');
    assert.equal(await page.locator('#po-margin-po').isDisabled(),true);
    assert.equal(await page.locator('#po-margin-review-count').textContent(),'');
    await page.locator('#po-margin-entity').selectOption('sp');
    await page.waitForFunction(()=>document.getElementById('po-margin-sales').textContent==='RM 500.00');
    const lateResponse=page.waitForResponse(r=>r.url().includes('/api/trading-po-margin?entity=lsk'));
    release();holdLSK=null;await (await lateResponse).finished();
    assert.equal(await page.locator('#po-margin-sales').innerText(),'RM 500.00');
    assert.equal(await page.locator('#po-margin-entity').inputValue(),'sp');
    failSP=true;
    await page.locator('#po-margin-refresh').click();
    await page.waitForFunction(()=>document.getElementById('po-margin-status').textContent==='Synthetic margin request failed.');
    assert.equal(await page.locator('#po-margin-sales').innerText(),'—');
    assert.equal(await page.locator('#po-margin-po').isDisabled(),true);
    assert.equal(await page.locator('#po-margin-excluded-count').textContent(),'');
    assert.equal(await page.locator('#po-margin-reconciliation').isHidden(),true);
    failSP=false;
    await page.locator('#po-margin-refresh').click();
    await page.waitForFunction(()=>document.getElementById('po-margin-sales').textContent==='RM 500.00');
    chartState=finalState;await page.evaluate(()=>window.loadTradingPOMargin());
    assert.deepEqual(unrelated(),before);assert.deepEqual(errors,[]);
    console.log('PO margin browser workflow passed: full Customer/Supplier Excel imports (278 valid Customer rows; 2 pre-existing precision validation failures; 588 Supplier rows), automatic refresh, explicit review and links, multiple costs, cards/chart, entity/customer/Customer PO filters, new-cost invalidation/reconfirmation, reload persistence, mobile layout and permissions. Verified test example: MYR 500 sales, 189.90 cost, 310.10 profit, 62.02% margin. Original observations and RFx/RFQ data preserved.');
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

'use strict';
// Dashboard fixtures live only in an isolated database.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3');
(async()=>{
  const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
  try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [name,view,edit]of [['viewer',true,false],['denied',false,false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@cpp.test',name,JSON.stringify({tenders:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
  require('../customer-po')(app,db,admin);require('../supplier-po-performance')(app,db,admin);require('../customer-po-performance')(app,db,admin);require('../sourcing-quotation')(app,db,admin);
  function add(id,entity='lsb',data={}){
    const record={customerPo:id,client:'Customer A',pic:'Alex',category:'Valves',poDate:'2026-01-10',sourceAwardedAmountMinor:10000,quoteNo:'Q-'+id,...data};
    db.prepare('INSERT INTO customer_po_records(id,entity,customer_po,data_json,fingerprint,proposed_value_minor,source_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id,entity,record.customerPo,JSON.stringify(record),id,record.sourceAwardedAmountMinor,'{}','before','before');
  }
  for(let n=0;n<55;n++)add('LSB-'+n);
  add('LSK-1','lsk',{client:'Customer B',pic:'Bea',poDate:'2025-02-01',sourceAwardedAmountMinor:100000});
  add('SP-1','sp',{client:'Customer C',pic:'Chris',category:'Seals',sourceAwardedAmountMinor:5000,quoteNo:'QUOTE-SP'});
  add('UNDATED','sp',{poDate:null,sourceAwardedAmountMinor:200});
  add('DUP-1','lsb',{customerPo:'DUP'});add('DUP-2','lsb',{customerPo:'dup'});add('COMBINED','lsk',{customerPo:'PO-A & PO-B'});add('PLACEHOLDER','lsb',{customerPo:'tbc'});
  db.prepare('INSERT INTO po_monitoring_records VALUES(?,?,?,?,?,?,?,?)').run('SUPPLIER','sp','SUPPLIER',JSON.stringify({supplierPo:'SUPPLIER',supplier:'Supplier Only',customer:'Different Customer',monitoring:{deliveryState:'Outstanding',poDate:'2026-01-01'}}),1,'{}','before','before');
  const snapshot=()=>['customer_po_records','po_monitoring_records','app_users','kv_store'].map(name=>[name,db.prepare('SELECT * FROM '+name).all()]);let baseline=snapshot();
  app.get('/api/store',(req,res)=>res.json({data:{}}));app.use(express.static(path.join(__dirname,'../public')));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;let browser;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
    async function contextFor(name){const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addInitScript(email=>localStorage.setItem('lenog_session_email',email),name+'@cpp.test');await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());return context;}
    const context=await contextFor('viewer'),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base);
    const labels=await page.locator('.sidebar .ni').allTextContents(),start=labels.indexOf('Trading Performance');
    assert.deepEqual(labels.slice(start,start+6),['Trading Performance','Tender Performance','Supplier PO Performance','Customer PO Performance','Sourcing vs Quotation Performance','Reports']);
    const sidebarWidth=await page.locator('.sidebar').evaluate(e=>e.getBoundingClientRect().width);
    await page.locator('[data-v="customer-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('cpp-count').textContent==='(60)');
    assert.deepEqual(await page.locator('#cpp-kpis strong').allTextContents(),['60','RM 6,552.00','RM 112.97','3','3']);
    assert.deepEqual(await page.locator('#cpp-legend b').allTextContents(),['56','2','2']);
    assert.equal(await page.locator('#cpp-records tr').count(),50);await page.locator('#cpp-next').click();assert.equal(await page.locator('#cpp-records tr').count(),10);await page.locator('#cpp-prev').click();
    for(const [entity,count]of [['lsb','56'],['lsk','2'],['sp','2']]){await page.locator('#cpp-entity').selectOption(entity);assert.equal(await page.locator('#cpp-kpis strong').first().innerText(),count);}
    await page.locator('#cpp-year').selectOption('2026');assert.equal(await page.locator('#cpp-count').innerText(),'(1)');assert.equal(await page.locator('#cpp-kpis strong').nth(1).innerText(),'RM 50.00');
    await page.locator('#cpp-pic').selectOption('Chris');await page.locator('#cpp-client').selectOption('Customer C');await page.locator('#cpp-category').selectOption('Seals');await page.locator('#cpp-state').selectOption('available');await page.locator('#cpp-from').fill('2026-01-01');await page.locator('#cpp-to').fill('2026-01-31');await page.locator('#cpp-search').fill('QUOTE-SP');assert.equal(await page.locator('#cpp-count').innerText(),'(1)');assert.equal(await page.locator('#cpp-month-chart .spp-pic-row').count(),1);
    await page.locator('#cpp-search').fill('not present');assert.equal(await page.locator('#cpp-count').innerText(),'(0)');assert.equal(await page.locator('#cpp-kpis strong').nth(1).innerText(),'RM 0.00');assert.match(await page.locator('#cpp-records').innerText(),/No Customer POs match/);
    await page.locator('#cpp-reset').click();assert.equal(await page.locator('#cpp-count').innerText(),'(60)');
    await page.locator('[data-cpp-kpi="review"]').click();assert.equal(await page.locator('#cpp-count').innerText(),'(3)');assert.equal(await page.locator('#cpp-drilldown').isVisible(),true);assert.match(await page.locator('#cpp-records').innerText(),/Combined references/);
    await page.locator('#cpp-clear-drilldown').click();assert.equal(await page.locator('#cpp-count').innerText(),'(60)');await page.locator('[data-cpp-kpi="totalMinor"]').click();assert.equal(await page.locator('#cpp-count').innerText(),'(58)');await page.locator('#cpp-reset').click();
    await page.locator('#cpp-entity').selectOption('lsk');await page.locator('#cpp-year').selectOption('2025');assert.equal(await page.locator('#cpp-kpis strong').nth(1).innerText(),'RM 1,000.00');
    const refresh=page.waitForResponse(r=>r.url().endsWith('/api/customer-po-performance'));await page.locator('#cpp-refresh').click();await refresh;assert.equal(await page.locator('#cpp-entity').inputValue(),'lsk');assert.equal(await page.locator('#cpp-year').inputValue(),'2025');
    await page.locator('#cpp-reset').click();await page.locator('#cpp-from').fill('2026-02-01');await page.locator('#cpp-to').fill('2026-01-01');assert.match(await page.locator('#cpp-quality').innerText(),/end on or after/);assert.equal(await page.locator('#cpp-count').innerText(),'(0)');await page.locator('#cpp-reset').click();
    let customerRequests=0;page.on('request',request=>{if(request.url().endsWith('/api/customer-po-performance'))customerRequests++;});
    const priorRequests=customerRequests;await page.locator('[data-v="sourcing-quotation-performance"]').click();assert.equal(await page.locator('#v-sourcing-quotation-performance').isVisible(),true);assert.match(await page.locator('#v-sourcing-quotation-performance').innerText(),/RFx submission monitoring/);assert.equal(await page.locator('#sq-kpis .sq-kpi').count(),8);assert.equal(customerRequests,priorRequests);assert.equal(await page.locator('.sidebar').evaluate(e=>e.getBoundingClientRect().width),sidebarWidth);
    await page.locator('[data-v="supplier-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('spp-count').textContent==='(1)');assert.match(await page.locator('#spp-records').innerText(),/SUPPLIER/);assert.equal(await page.locator('#spp-records').innerText().then(text=>text.includes('LSB-1')),false);
    assert.deepEqual(snapshot(),baseline);
    await page.locator('[data-v="customer-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('cpp-count').textContent==='(60)');
    // Existing masterlist changes appear directly; there is no analytics copy.
    add('LIVE-NEW','sp',{client:'Customer D'});baseline=snapshot();await page.evaluate(()=>window.dispatchEvent(new CustomEvent('crm-po-imported',{detail:{source:'customer'}})));await page.waitForFunction(()=>document.getElementById('cpp-count').textContent==='(61)');
    await page.locator('#v-customer-po-performance').screenshot({path:'/tmp/customer-po-performance-desktop.png'});
    await page.setViewportSize({width:390,height:844});assert.ok(await page.locator('#v-customer-po-performance').evaluate(e=>e.scrollWidth<=e.clientWidth+2));await page.screenshot({path:'/tmp/customer-po-performance-mobile.png',fullPage:true});
    await page.locator('#app-sb-toggle').click();await page.locator('[data-v="sourcing-quotation-performance"]').click();assert.ok(await page.locator('#v-sourcing-quotation-performance').evaluate(e=>e.scrollWidth<=e.clientWidth+2));
    await page.reload();await page.evaluate(()=>nav('customer-po-performance'));await page.waitForFunction(()=>document.getElementById('cpp-count').textContent==='(61)');
    await page.route('**/api/customer-po-performance',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"Unavailable for test"}'}));await page.locator('#cpp-refresh').click();await page.waitForFunction(()=>document.getElementById('cpp-quality').textContent==='Unavailable for test');assert.match(await page.locator('#cpp-records').innerText(),/Data unavailable/);assert.deepEqual(await page.locator('#cpp-kpis strong').allTextContents(),Array(5).fill('—'));
    const denied=await contextFor('denied'),noAccess=await denied.newPage();await noAccess.goto(base);for(const view of ['customer-po-performance','sourcing-quotation-performance']){assert.equal(await noAccess.locator('[data-v="'+view+'"]').isVisible(),false);await noAccess.evaluate(view=>nav(view),view);assert.equal(await noAccess.locator('#v-'+view).isVisible(),false);}
    assert.deepEqual(snapshot(),baseline);assert.deepEqual(errors,[]);
    console.log('PASS: exact Analytics order, independent Customer PO data, KPIs, all entity/year/date/PIC/client/category/search filters, charts, drill-down, pagination, reset/refresh, masterlist updates, independent Sourcing workspace without Customer PO data calls, unchanged Supplier page, read-only permissions, reload and mobile layout.');
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

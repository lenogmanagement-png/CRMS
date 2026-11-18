'use strict';
// Uses a temporary backup of the current real CRM. No production source rows are written.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),Database=require('better-sqlite3'),express=require('express');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
(async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'reports-real-parity-')),filename=path.join(folder,'crm.db');const source=new Database(path.join(__dirname,'../crm.db'),{readonly:true});try{await source.backup(filename);}finally{source.close();}
 const db=new Database(filename),app=express();app.use(express.json());const env=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(env===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=env;}
 require('../reports')(app,db,admin);require('../trading-po-margin')(app,db,admin);const service=require('../trading-analytics')(db),trading=require('../public/trading-performance-model');
 app.get('/api/trading-analytics',admin.requirePerm('tenders','view'),(req,res)=>res.json(req.query.mode==='records'?{records:service.records()}:service.analyze(req.query)));
 app.get('/api/store',(req,res)=>res.json({data:Object.fromEntries(db.prepare('SELECT key,value FROM kv_store').all().map(r=>[r.key,r.value]))}));app.use(express.static(path.join(__dirname,'../public')));
 const email=db.prepare('SELECT email,perms FROM app_users WHERE active=1').all().find(r=>JSON.parse(r.perms).admin?.edit)?.email;assert.ok(email,'An existing admin is needed in the temporary copy');
 const sourceNames=['kv_store','customer_po_records','supplier_po_records','trading_po_margin_reviews'],hash=()=>sourceNames.map(n=>crypto.createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM '+n+' ORDER BY rowid').all())).digest('hex'));const baseline=hash();
 const rows=service.records(),margin=service.margin();let browser;const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
 try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addInitScript(email=>localStorage.setItem('lenog_session_email',email),email);
 await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>process.env.REPORT_CHART_BUNDLE&&route.request().url().includes('/Chart.js/')?route.fulfill({path:process.env.REPORT_CHART_BUNDLE,contentType:'application/javascript'}):route.abort());
 const page=await context.newPage(),errors=[];page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));await page.goto(base);
 const money=n=>'RM '+n.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
 await page.evaluate(()=>openTradingView());
 for(const [entity,award,marginText,reason] of [
  ['lsb','RM 12,431,482.66','57.30%','PO-specific checks'],
  ['lsk','RM 3,588,857.72','—','No financial Supplier PO costs in scope'],
  ['sp','RM 33,000.00','—','No financial Customer or Supplier PO observations in scope']
 ]){
  await page.locator('#po-margin-entity').selectOption(entity);
  await page.waitForFunction(()=>!document.getElementById('po-margin-po').disabled);
  const reconciliation=page.locator('#po-margin-reconciliation-rows');
  assert.match(await reconciliation.innerText(),new RegExp(reason));
  assert.ok((await reconciliation.innerText()).includes(award));
  assert.equal(await page.locator('#po-margin-percent').innerText(),marginText);
  if(entity!=='lsb')assert.match(await page.locator('#po-margin-status').innerText(),/No financially eligible records/);
  const poOptions=await page.locator('#po-margin-po option').allTextContents();
  assert.equal(poOptions.length===1,entity==='sp');
  if(entity!=='sp'){
   const po=await page.locator('#po-margin-po option').nth(1).getAttribute('value');
   assert.equal(JSON.parse(po)[0],entity);
   await page.locator('#po-margin-po').selectOption(po);
   await page.locator('#po-margin-refresh').click();
   await page.waitForFunction(value=>document.getElementById('po-margin-po').value===value,po);
  }
 }
 const chartUrl='**/chart.umd.min.js';
 await page.route(chartUrl,route=>route.abort());
 await page.reload();
 await page.evaluate(()=>{openTradingView();setTradingEntity('lsb');});
 await page.waitForFunction(()=>document.getElementById('po-margin-percent').textContent==='57.30%');
 assert.equal(await page.evaluate(()=>typeof window.Chart),'undefined');
 await page.unroute(chartUrl);
 await page.reload();
 await page.evaluate(()=>{openTradingView();setTradingEntity('lsb');});
 await page.waitForFunction(()=>document.getElementById('po-margin-percent').textContent==='57.30%');
 assert.deepEqual(errors,[]);
 const checks=[];
 for(const month of [1,8])for(const entity of ['all','lsb','lsk','sp']){
  console.log('Comparing dashboard and report:',month,entity);const monthName=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug'][month-1];await page.evaluate(({entity,monthName})=>{openTradingView();setTradingYear('2026');setTradingEntity(entity);setTradingMonth(monthName);},{entity,monthName});
  const direct=service.analyze({entity,year:'2026',month:monthName});
  const hasAwards=direct.reconciliation.award.minor!=null;
  console.log('Expected value',direct.kpis.value);await page.waitForFunction(value=>document.querySelector('#t-kpis .t-kv')?.textContent===value,hasAwards?money(direct.kpis.value):'—');
  const expectedMargin=trading.scopeMargin(margin,{entity,year:'2026',month:monthName}).estimated.summary;
  console.log('Expected margin',expectedMargin.marginMinor);await page.waitForFunction(expected=>document.getElementById('po-margin-rm').textContent===expected,expectedMargin.marginMinor==null?'—':money(expectedMargin.marginMinor/100));
  const dashboard=await page.locator('#t-kpis .t-kv').allTextContents();const dashboardCustomers=await page.locator('#t-client-table-body tr').evaluateAll(rows=>rows.slice(0,5).map(r=>[...r.cells].slice(1).map(c=>c.textContent.trim())));
  const periodComparison=await page.evaluate(({entity,monthName})=>getMoMData(entity,monthName,'2026'),{entity,monthName});
  await page.evaluate(()=>closeTradingView());await page.locator('[data-v="reports"]').click();await page.locator('#rep-type').selectOption('monthly');await page.locator('#rep-month').fill(`2026-${String(month).padStart(2,'0')}`);await page.locator('#rep-entity').selectOption(entity);
  const response=page.waitForResponse(r=>r.url().endsWith('/api/reports/preview'));await page.locator('#rep-generate').click();const report=(await(await response).json()).snapshot.sections.trading;await page.waitForFunction(()=>document.getElementById('reports-app').getAttribute('aria-busy')!=='true');
  const tradingCard=metric=>page.locator('#rep-section-trading [data-metric="'+metric+'"] .t-kv').textContent();
  assert.deepEqual([await tradingCard('value'),await tradingCard('count'),await tradingCard('average')],[money(direct.kpis.value),direct.kpis.count.toLocaleString('en-MY'),money(direct.kpis.average)]);
  assert.deepEqual([dashboard[0],dashboard[1],dashboard[4]],[hasAwards?money(direct.kpis.value):'—',String(direct.kpis.count),hasAwards?money(direct.kpis.average):'—']);
  assert.equal(report.kpis.grossMargin,expectedMargin.marginMinor==null?null:expectedMargin.marginMinor/100);assert.equal(report.kpis.marginPct,expectedMargin.marginPercent);
  assert.equal(+report.comparison[0].previous.toFixed(2),+periodComparison.prev.val.toFixed(2));const previousMargin=trading.scopeMargin(margin,{entity,from:report.previousPeriod.start,to:report.previousPeriod.end}).estimated.summary;assert.equal(report.comparison.find(c=>c.metric==='grossMargin').previous,previousMargin.marginMinor==null?null:previousMargin.marginMinor/100);assert.equal(report.comparison.find(c=>c.metric==='marginPct').previous,previousMargin.marginPercent);for(const row of report.entities){const expected=trading.tradingTotals(direct.records.filter(r=>r.entity===row.entity));assert.equal(row.value,+(expected.value*1e6).toFixed(2));assert.equal(row.count,expected.won);assert.equal(row.contribution,report.kpis.value?row.value/report.kpis.value*100:0);}
  assert.deepEqual(report.customers.map(c=>[c.customer,money(c.value),String(c.count),c.contribution+'%']),direct.customers.slice(0,5).map(c=>[c.client,money(+(c.value*1e6).toFixed(2)),String(c.count),c.pct+'%']));
  const valuedClients=new Set(direct.records.filter(r=>r.status==='Won'&&trading.awardValue(r)!=null).map(r=>r.client));
  if(report.customers.length)assert.deepEqual(dashboardCustomers,report.customers.map(c=>[c.customer,valuedClients.has(c.customer)?money(c.value):'—',String(c.count),c.contribution+'%']));
  checks.push({period:report.period.label,entity,value:report.kpis.value,count:report.kpis.count,margin:report.kpis.grossMargin,marginPct:report.kpis.marginPct});
 }
 // Test both standardized halves and Malaysia final-day filtering on the real source.
 for(const month of [1,8,10])for(const half of [1,2])for(const entity of ['all','lsb','lsk','sp']){
  const response=await fetch(base+'/api/reports/preview',{method:'POST',headers:{'Content-Type':'application/json','X-User-Email':email,'Connection':'close'},body:JSON.stringify({type:'biweekly',year:2026,month,half,entity})});assert.equal(response.status,200);const report=(await response.json()).snapshot,scoped=service.analyze({entity,from:report.period.start,to:report.period.end});
  assert.deepEqual([report.kpis.value,report.kpis.count,report.kpis.average],Object.values(scoped.kpis));assert.equal(report.kpis.grossMargin,scoped.margin.estimated.summary.marginMinor==null?null:scoped.margin.estimated.summary.marginMinor/100);assert.equal(report.kpis.marginPct,scoped.margin.estimated.summary.marginPercent);
 }
 await page.locator('#rep-type').selectOption('biweekly');await page.locator('#rep-month').fill('2026-10');await page.locator('#rep-half').selectOption('1');const preview=page.waitForResponse(r=>r.url().endsWith('/api/reports/preview'));await page.locator('#rep-generate').click();await preview;await page.waitForFunction(()=>document.getElementById('reports-app').getAttribute('aria-busy')!=='true');assert.match(await page.locator('#rep-preview').innerText(),/No Trading Performance records were found/);
 await page.screenshot({path:'/tmp/reports-real-parity.png'});assert.deepEqual(hash(),baseline);assert.deepEqual(errors,[]);console.log(JSON.stringify(checks,null,2));console.log('PASS: actual database backup, rendered Dashboard/Reports KPI parity, all entities, customers and contributions, margin and weighted %, monthly comparisons, 24 real-source biweekly combinations, empty state, zero source changes.');
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));db.close();fs.rmSync(folder,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});

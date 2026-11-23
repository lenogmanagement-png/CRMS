'use strict';
// Uses a temporary backup of the current real CRM. No production source rows are written.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),Database=require('better-sqlite3'),express=require('express');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
(async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'reports-real-parity-')),filename=path.join(folder,'crm.db');const source=new Database(path.join(__dirname,'../crm.db'),{readonly:true});try{await source.backup(filename);}finally{source.close();}
 const db=new Database(filename),app=express();app.use(express.json());const env=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(env===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=env;}
 require('../reports')(app,db,admin);require('../trading-po-margin')(app,db,admin);const service=require('../trading-analytics')(db),trading=require('../public/trading-performance-model');
 app.get('/api/trading-analytics',admin.requirePerm('trading_performance','view'),(req,res)=>res.json(req.query.mode==='records'?{records:service.records()}:service.analyze(req.query)));
 app.get('/api/store',(req,res)=>res.json({data:Object.fromEntries(db.prepare('SELECT key,value FROM kv_store').all().map(r=>[r.key,r.value]))}));app.use(express.static(path.join(__dirname,'../public')));
 const email=db.prepare('SELECT email,perms FROM app_users WHERE active=1').all().find(r=>JSON.parse(r.perms).admin?.edit)?.email;assert.ok(email,'An existing admin is needed in the temporary copy');
 const sourceNames=['kv_store','customer_po_records','supplier_po_records','trading_po_margin_reviews'],hash=()=>sourceNames.map(n=>crypto.createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM '+n+' ORDER BY rowid').all())).digest('hex'));const baseline=hash();
 const rows=service.records();let browser;const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
 try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addInitScript(email=>localStorage.setItem('lenog_session_email',email),email);
 await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>process.env.REPORT_CHART_BUNDLE&&route.request().url().includes('/Chart.js/')?route.fulfill({path:process.env.REPORT_CHART_BUNDLE,contentType:'application/javascript'}):route.abort());
 const page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));await page.goto(base);console.log('Dashboard loaded');
 const money=n=>'RM '+n.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
 await page.evaluate(()=>{window.loadTradingPOMargin=()=>{};window.loadCustomerPORecords=()=>{};openTradingView();});
 for(const entity of ['all','lsb','lsk','sp'])for(const month of ['all','Jan','Aug','Nov']){
  console.log('Checking',entity,month);
  await page.evaluate(({entity,month})=>{setTradingYear('all');setTradingEntity(entity);setTradingMonth(month);},{entity,month});
  const active=trading.filterTradingRecords(rows,{entity,month}),expected=trading.tradingKpis(active);
  const value=active.some(d=>d.status==='Won'&&trading.awardValue(d)!=null)?money(expected.value):'—';
  await page.waitForFunction(value=>document.querySelector('#t-kpis .t-kv')?.textContent===value,value,{timeout:10000});
  const cards=await page.locator('#t-kpis .t-kv').allTextContents();
  assert.equal(cards[1],String(expected.count));
  const monthlyValue=await page.locator('#t-table-body tr').evaluateAll(rows=>rows.reduce((sum,row)=>sum+Number(row.cells[3].textContent.replace(/[^0-9.]/g,'')),0));
  assert.ok(Math.abs(monthlyValue-expected.value)<0.01);
  const report= require('../reports-model').build(rows,{type:'monthly',year:2026,month:month==='all'?1:trading.monthOrder.indexOf(month)+1,entity});
  assert.equal(report.kpis.value,trading.tradingKpis(trading.filterTradingRecords(rows,{entity,year:2026,month:month==='all'?'Jan':month})).value);
 }
 assert.match(await page.locator('#t-source-note').textContent(),/Created Date/);
 assert.deepEqual(hash(),baseline);assert.deepEqual(errors,[]);
 console.log('Passed: 16 real-data dashboard selections, monthly totals, reports, source note, and unchanged source data.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));db.close();fs.rmSync(folder,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});

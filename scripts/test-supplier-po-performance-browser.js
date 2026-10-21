'use strict';
// Isolated in-memory CRM. Never starts or modifies the live CRM database.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const root=path.resolve(__dirname,'..');
(async()=>{
 const db=new Database(':memory:');db.exec(fs.readFileSync(path.join(root,'server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
 const app=express();app.use(express.json({limit:'25mb'}));const prev=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(prev==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prev;}
 for(const [email,view,edit]of [['editor@e.com',true,true],['viewer@e.com',true,false],['denied@e.com',false,false]])db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
 require('../customer-po')(app,db,admin);require('../supplier-po')(app,db,admin);require('../trading-po-margin')(app,db,admin);require('../supplier-po-performance')(app,db,admin);
 app.get('/api/store',(req,res)=>res.json({data:{}}));app.use(express.static(path.join(root,'public')));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
 let browser;try{
  const s=require('../public/supplier-po-model'),headers=s.headers,values=[1,2,3,4].map(n=>headers.map(h=>({'#':n,Supplier:n===4?'Supplier B':'Supplier A',Customer:n===4?'Customer B':'Customer A','PO No.':'PO-'+n,'Customer PO No.':'CPO-'+n,'RFx No.':'QT-'+n,Amount:'MYR 100','Approval Date':'01/01/2026'})[h]));
  const post=async(route,body)=>{const r=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','X-User-Email':'editor@e.com'},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;};
  const p=await post('/api/supplier-pos/preview',{rows:values,mapping:s.defaultMapping(headers),entity:'lsb',firstRow:2});await post('/api/supplier-pos/import',{token:p.token,choices:[1,2,3,4].map(n=>({rowNumber:n+1,action:'new'})),confirmUnverifiedRecords:true});
  const protectedData=()=>['supplier_po_records','supplier_po_imports','supplier_po_revisions','customer_po_records','customer_po_imports','customer_po_revisions','trading_po_margin_reviews','trading_po_margin_review_history'].map(name=>[name,db.prepare('SELECT * FROM '+name).all()]);const baseline=protectedData();
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('PO Monitoring Report');sheet.addRow(['Supplier PO No.','Supplier','Customer','Procurement PIC','Supplier PO Date','Expected Date','Delivery State']);
  ['Done','Awaiting','Partial','Awaiting'].forEach((state,i)=>sheet.addRow(['PO-'+(i+1),i===3?'Supplier B':'Supplier A',i===3?'Customer B':'Customer A',i<2?'Alex':'Bea','2026-01-01','2026-01-20',state]));
  const buffer=Buffer.from(await book.xlsx.writeBuffer());
  // Represent an existing verified standard format in this isolated database.
  const formatHeaders=sheet.getRow(1).values.slice(1),formatSignature=require('node:crypto').createHash('sha256').update(JSON.stringify([formatHeaders.map(v=>require('../public/supplier-po-performance-model').norm(v))])).digest('hex');
  db.prepare('INSERT INTO po_monitoring_formats VALUES (?,?,?,?,?)').run('fixture-standard',formatSignature,JSON.stringify({entity:'lsb',entityColumn:null,entityMapping:null,headerRow:1,mapping:{supplierPo:0,supplier:1,customer:2,pic:3,poDate:4,expectedDate:5,deliveryState:6},dateFormat:'ISO',statusMapping:{Done:'Fully Delivered',Awaiting:'Outstanding',Partial:'Partially Delivered',Unknown:'Unknown'},expectedDatesVerified:false,evidence:'Previously verified browser fixture rules',headers:formatHeaders}),'editor@e.com','2026-01-01');
  const chart=await fetch('https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.0/chart.umd.min.js').then(r=>{assert.ok(r.ok);return r.text();});
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
  async function context(email){const ctx=await browser.newContext();await ctx.addInitScript(email=>localStorage.setItem('lenog_session_email',email),email);await ctx.route('**/*',route=>{const url=route.request().url();if(url.includes('chart.umd.min.js'))return route.fulfill({contentType:'application/javascript',body:chart});if(!url.startsWith(base))return route.abort();if(!['GET','HEAD'].includes(route.request().method())&&!url.includes('/api/supplier-po-performance')&&!url.includes('/api/auth/login'))return route.fulfill({contentType:'application/json',body:'{"ok":true}'});return route.continue();});return ctx;}
  const ctx=await context('editor@e.com'),page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base);await page.locator('[data-v="supplier-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('spp-count').textContent==='(0)'&&document.getElementById('spp-quality').textContent.startsWith('0 distinct POs'));
  assert.match(await page.locator('#spp-records').innerText(),/Upload a Supplier PO Monitoring workbook/);assert.deepEqual(await page.locator('.sidebar .ni').allTextContents().then(v=>v.filter(t=>/^(Trading Performance|Tender Performance|Supplier PO Performance)$/.test(t))),['Trading Performance','Tender Performance','Supplier PO Performance']);assert.equal(await page.locator('#spp-upload').isVisible(),true);
  async function monitoringFile(rows,sheetName='PO Monitoring Report',withEntity=false){
   const b=new ExcelJS.Workbook(),s=b.addWorksheet(sheetName);s.addRow([...sheet.getRow(1).values.slice(1),...(withEntity?['Entity']:[])]);rows.forEach(r=>s.addRow(r));return Buffer.from(await b.xlsx.writeBuffer());
  }
  async function choose(bytes,drop=false){
   if(!await page.locator('#spp-upload-entity').inputValue())await page.locator('#spp-upload-entity').selectOption('lsb');
   const response=page.waitForResponse(r=>r.url().endsWith('/api/supplier-po-performance/upload')&&r.request().method()==='POST');
   if(drop){const transfer=await page.evaluateHandle(bytes=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'Monitoring.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));return dt;},[...bytes]);await page.locator('#spp-drop').dispatchEvent('drop',{dataTransfer:transfer});await transfer.dispose();}
   else await page.locator('#spp-file').setInputFiles({name:'Monitoring.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:bytes});
   const result=await(await response).json();await page.waitForFunction(()=>!document.getElementById('spp-file').disabled);return result;
  }
  async function review(entity='lsb'){
   if(await page.locator('#spp-import-entity').isVisible())await page.locator('#spp-import-entity').selectOption(entity);
   for(const [source,state]of [['Done','Fully Delivered'],['Awaiting','Outstanding'],['Partial','Partially Delivered'],['Unknown','Unknown']]){
    const select=page.locator('#spp-status-mapping select[data-source="'+source+'"]');if(await select.isVisible())await select.selectOption(state);
   }
   const response=page.waitForResponse(r=>r.url().endsWith('/api/supplier-po-performance/review')&&r.request().method()==='POST');await page.locator('#spp-save-rules').click();const result=await(await response).json();await page.waitForFunction(()=>!document.getElementById('spp-file').disabled);return result;
  }
  assert.equal(await page.locator('#spp-upload-entity').isVisible(),true);
  // Dropping before choosing an entity waits locally rather than opening rules.
  const waiting=await page.evaluateHandle(bytes=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'Monitoring.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));return dt;},[...buffer]);await page.locator('#spp-drop').dispatchEvent('drop',{dataTransfer:waiting});await waiting.dispose();
  await page.waitForFunction(()=>document.getElementById('spp-upload-status').textContent.includes('Choose LSB, LSK or SP'));assert.equal(db.prepare('SELECT count(*) n FROM po_monitoring_records').get().n,0);assert.equal(await page.locator('#spp-review').isVisible(),false);
  const firstResponse=page.waitForResponse(r=>r.url().endsWith('/api/supplier-po-performance/upload')&&r.request().method()==='POST');await page.locator('#spp-upload-entity').selectOption('lsb');const first=await(await firstResponse).json();await page.waitForFunction(()=>!document.getElementById('spp-file').disabled);
  assert.equal(first.outcome,'imported');assert.equal(first.uploadEntity,'lsb');assert.equal(await page.locator('#spp-review').isVisible(),false);
  assert.deepEqual(protectedData(),baseline);assert.equal(db.prepare('SELECT count(*) n FROM po_monitoring_records').get().n,4);
  assert.match(await page.locator('#spp-upload-status').innerText(),/Imported 4 new POs/);
  assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['4','1','2','1','3']);
  await page.locator('#spp-pic').selectOption('Alex');assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['2','1','1','0','1']);assert.match(await page.locator('#spp-donut').getAttribute('aria-label'),/Outstanding 1/);assert.equal(await page.locator('#spp-pic-chart .spp-pic-row').count(),1);
  await page.locator('#spp-reset').click();await page.locator('#spp-supplier').selectOption('Supplier B');assert.equal(await page.locator('#spp-records tr').count(),1);await page.locator('#spp-reset').click();await page.locator('#spp-customer').selectOption('Customer B');assert.equal(await page.locator('#spp-donut-total').innerText(),'1');
  await page.locator('#spp-reset').click();await page.locator('#spp-state').selectOption('Overdue');assert.equal(await page.locator('#spp-donut-total').innerText(),'3');await page.locator('#spp-reset').click();await page.locator('#spp-from').fill('2026-02-01');assert.equal(await page.locator('#spp-donut-total').innerText(),'0');
  await page.locator('#spp-reset').click();await page.locator('#spp-search').fill('PO-3');assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['1','0','0','1','1']);await page.locator('#spp-reset').click();
  await page.reload();await page.locator('[data-v="supplier-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('spp-kpis').textContent.includes('Total Supplier POs')&&document.getElementById('spp-count').textContent==='(4)');assert.equal(await page.locator('#spp-kpis strong').last().innerText(),'3');
  await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('#spp-refresh').isVisible(),true);assert.ok(await page.locator('#v-supplier-po-performance').evaluate(e=>e.scrollWidth<=e.clientWidth+2));
  for(const id of ['entity','pic','supplier','customer','state','from','to','search','file','upload-entity']){
   assert.ok(await page.locator('#spp-'+id).evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.width>=100;}),'Mobile control must fit the viewport: '+id);
  }
  fs.mkdirSync('/tmp/spp-browser-artifacts',{recursive:true});await page.screenshot({path:'/tmp/spp-browser-artifacts/mobile.png',fullPage:true});
  for(const [name,id]of [['charts','donut'],['records','search'],['upload','file']]){
   await page.locator('#spp-'+id).scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/spp-browser-artifacts/mobile-'+name+'.png'});
  }
  await page.setViewportSize({width:1440,height:1000});await page.locator('#spp-refresh').scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/spp-browser-artifacts/desktop.png',fullPage:true});
  // Verified formats need only a drop: no mappings, preview or confirm form.
  const importCount=()=>db.prepare('SELECT count(*) n FROM po_monitoring_imports').get().n;
  assert.equal((await choose(buffer,true)).outcome,'duplicate');assert.equal(await page.locator('#spp-review').isVisible(),false);assert.match(await page.locator('#spp-upload-status').innerText(),/Already imported/);assert.equal(importCount(),1);
  const wrong=await choose(await monitoringFile([],'Wrong worksheet'));assert.match(wrong.error,/Required worksheet/);
  const invalid=await choose(await monitoringFile([['','Supplier A','Customer A','Cara','2026-01-01','2026-01-20','Awaiting']]));
  assert.equal(invalid.outcome,'review');assert.match(await page.locator('#spp-issues').innerText(),/Row 2.*valid Supplier PO/);assert.equal(db.prepare('SELECT count(*) n FROM po_monitoring_records').get().n,4);assert.equal(importCount(),1);
  await page.locator('#spp-cancel').click();await page.waitForFunction(()=>document.getElementById('spp-review').hidden&&!document.getElementById('spp-file').disabled);assert.match(await page.locator('#spp-upload-status').innerText(),/cancelled/);
  const update=await choose(await monitoringFile([['PO-2','Supplier A','Customer A','Cara','','','Done']]),true);assert.equal(update.outcome,'imported');assert.equal(await page.locator('#spp-review').isVisible(),false);
  assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['4','2','1','1','2']);
  await page.locator('#spp-pic').selectOption('Cara');assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['1','1','0','0','0']);
  assert.match(await page.locator('#spp-records').innerText(),/2026-01-01\s+2026-01-20/);assert.equal(db.prepare('SELECT count(*) n FROM po_monitoring_revisions').get().n,1);await page.locator('#spp-reset').click();
  assert.equal((await choose(buffer,true)).outcome,'duplicate');assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['4','2','1','1','2']);assert.equal(importCount(),2);
  const extra=[['PO-1','Supplier C','Customer C','Unassigned fixture','','','Unknown','SP'],...Array.from({length:51},(_,i)=>['PAGE-'+String(i+1).padStart(2,'0'),'Supplier C','Customer C','Dina','2026-01-01','2026-01-20','Awaiting','SP'])];
  const changedFormat=await choose(await monitoringFile(extra,'PO Monitoring Report',true));assert.equal(changedFormat.outcome,'imported');assert.equal(changedFormat.summary.added,52);
  assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['56','2','52','1','53']);assert.match(await page.locator('#spp-donut').getAttribute('aria-label'),/Unknown 1/);
  assert.equal(await page.locator('#spp-records tr').count(),50);await page.locator('#spp-next').click();assert.equal(await page.locator('#spp-records tr').count(),6);await page.locator('#spp-prev').click();assert.equal(await page.locator('#spp-records tr').count(),50);
  await page.locator('#spp-entity').selectOption('sp');assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['52','0','51','0','51']);
  await page.locator('#spp-state').selectOption('Unknown');assert.equal(await page.locator('#spp-donut-total').innerText(),'1');assert.match(await page.locator('#spp-records').innerText(),/PO-1/);
  await page.locator('#spp-from').fill('2026-01-01');assert.equal(await page.locator('#spp-donut-total').innerText(),'0');
  await page.locator('#spp-reset').click();await page.locator('#spp-search').fill('Dina');assert.equal(await page.locator('#spp-donut-total').innerText(),'51');assert.equal(await page.locator('#spp-pic-chart .spp-pic-row').count(),1);
  await page.locator('#spp-reset').click();await page.locator('#spp-from').fill('2026-02-01');await page.locator('#spp-to').fill('2026-01-01');assert.match(await page.locator('#spp-quality').innerText(),/Choose a PO Date end/);
  await page.locator('#spp-reset').click();await page.locator('#spp-from').fill('2026-01-01');await page.locator('#spp-to').fill('2026-01-01');assert.equal(await page.locator('#spp-donut-total').innerText(),'55');await page.locator('#spp-reset').click();
  await page.reload();await page.locator('[data-v="supplier-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('spp-count').textContent==='(56)');
  const autoExtra=await choose(await monitoringFile([['PAGE-01','Supplier C','Customer C','Eli','2026-01-01','2026-01-20','Awaiting','SP']],'PO Monitoring Report',true),true);assert.equal(autoExtra.outcome,'imported');assert.equal(autoExtra.summary.updated,1);assert.equal(await page.locator('#spp-review').isVisible(),false);
  await page.locator('#spp-pic').selectOption('Eli');assert.equal(await page.locator('#spp-donut-total').innerText(),'1');assert.match(await page.locator('#spp-pic-chart').innerText(),/Eli/);assert.match(await page.locator('#spp-records').innerText(),/PAGE-01/);await page.locator('#spp-reset').click();
  const newStatus=await choose(await monitoringFile([['PAGE-02','Supplier C','Customer C','Dina','2026-01-01','2026-01-20','Shipped','SP']],'PO Monitoring Report',true),true);assert.equal(newStatus.outcome,'imported');assert.equal(newStatus.summary.flagged,1);
  await page.locator('#spp-search').fill('PAGE-02');assert.match(await page.locator('#spp-records').innerText(),/Shipped.*no verified meaning/);await page.locator('#spp-reset').click();
  const combined=await choose(await monitoringFile([['PAGE-03','Supplier C','Customer C','Frank','2026-01-01','2026-01-20','Awaiting','SP'],['PAGE-04','Supplier C','Customer C','Frank','2026-01-01','2026-01-20','Fully Delivered','SP']],'PO Monitoring Report',true),true);
  assert.equal(combined.outcome,'imported');assert.equal(combined.summary.updated,2);assert.equal(await page.locator('#spp-review').isVisible(),false);await page.locator('#spp-pic').selectOption('Frank');
  assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['2','1','1','0','1']);assert.match(await page.locator('#spp-donut').getAttribute('aria-label'),/Fully Delivered 1, Outstanding 1/);await page.locator('#spp-reset').click();
  await ctx.route('**/api/supplier-po-performance',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"Temporary monitoring test failure"}'}));await page.locator('#spp-refresh').click();
  await page.waitForFunction(()=>document.getElementById('spp-quality').textContent.includes('Temporary monitoring test failure'));assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['—','—','—','—','—']);
  await ctx.unroute('**/api/supplier-po-performance');await page.locator('#spp-refresh').click();await page.waitForFunction(()=>document.getElementById('spp-count').textContent==='(56)');
  // A clear, previously unseen standard export imports on the first drop.
  const standard=new ExcelJS.Workbook(),standardSheet=standard.addWorksheet('PO Monitoring Report');standardSheet.addRow(['Standard monitoring export']);
  standardSheet.addRow(sheet.getRow(1).values.slice(1));standardSheet.addRow(['AUTO-FIRST','Auto Supplier','Auto Customer','Auto PIC','2026-01-01','','Outstanding']);
  await page.locator('#spp-upload-entity').selectOption('lsk');
  const standardBytes=Buffer.from(await standard.xlsx.writeBuffer()),beforeStandard=importCount();
  const automatic=await choose(standardBytes,true);assert.equal(automatic.outcome,'imported');assert.equal(automatic.summary.added,1);assert.equal(await page.locator('#spp-review').isVisible(),false);
  await page.locator('#spp-pic').selectOption('Auto PIC');assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['1','0','1','0','0']);
  assert.match(await page.locator('#spp-donut').getAttribute('aria-label'),/Outstanding 1/);assert.match(await page.locator('#spp-pic-chart').innerText(),/0 overdue/);assert.equal(await page.locator('#spp-records tr').first().locator('td').last().innerText(),'Unknown');assert.match(await page.locator('#spp-records').innerText(),/AUTO-FIRST/);
  assert.equal((await choose(standardBytes,true)).outcome,'duplicate');assert.equal(importCount(),beforeStandard+1);
  await page.locator('#spp-upload-entity').selectOption('sp');const otherEntity=await choose(standardBytes,true);assert.equal(otherEntity.outcome,'imported');assert.equal(otherEntity.summary.added,1);assert.equal(await page.locator('#spp-review').isVisible(),false);
  assert.equal(db.prepare("SELECT count(*) n FROM po_monitoring_records WHERE po_key='AUTO-FIRST'").get().n,2);
  await page.locator('#spp-upload-entity').selectOption('lsk');assert.equal((await choose(standardBytes,true)).outcome,'duplicate');assert.equal(importCount(),beforeStandard+2);await page.locator('#spp-reset').click();
  await page.reload();await page.locator('[data-v="supplier-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('spp-upload-entity').value==='lsk');
  assert.equal((await choose(standardBytes,true)).outcome,'duplicate');assert.equal(await page.locator('#spp-review').isVisible(),false);assert.equal(importCount(),beforeStandard+2);
  // Actual seven-column structure: partial batch, blank fields, unsafe identity, immediate refresh and duplicate replay.
  await page.locator('#spp-reset').click();await page.locator('#spp-upload-entity').selectOption('lsb');
  const mixedBytes=await monitoringFile([['INCOMPLETE','Supplier A','Customer A','','','','Outstanding'],['VALID-NEW','Supplier A','Customer A','New PIC','2026-01-01','2026-01-20','Fully Delivered'],['INVALID-DATE','Supplier A','Customer A','New PIC','2026-01-01','2026-02-30','Outstanding'],['','Supplier A','Customer A','Alex','','','Outstanding']]);
  const beforeMixed=importCount(),mixed=await choose(mixedBytes,true);assert.equal(mixed.outcome,'imported');assert.deepEqual(mixed.summary,{added:3,updated:0,unchanged:0,flagged:2,blocked:1});assert.equal(await page.locator('#spp-review').isVisible(),false);
  assert.match(await page.locator('#spp-import-issues').innerText(),/Row 5.*was not imported/);
  await page.locator('#spp-pic').selectOption('Unassigned');assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['1','0','1','0','0']);assert.match(await page.locator('#spp-pic-chart').innerText(),/Unassigned/);assert.match(await page.locator('#spp-records').innerText(),/Review required/);assert.equal(await page.locator('#spp-records tr td').nth(4).innerText(),'');
  assert.match(await page.locator('#spp-donut').getAttribute('aria-label'),/Outstanding 1/);
  assert.equal((await choose(mixedBytes,true)).outcome,'duplicate');assert.equal(importCount(),beforeMixed+1);assert.match(await page.locator('#spp-import-issues').innerText(),/was not imported/);
  await page.locator('#spp-reset').click();await page.locator('#spp-search').fill('invalid or its format');assert.equal(await page.locator('#spp-donut-total').innerText(),'1');assert.match(await page.locator('#spp-records').innerText(),/INVALID-DATE/);
  await page.reload();await page.locator('[data-v="supplier-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('spp-pic').textContent.includes('Unassigned'));await page.locator('#spp-pic').selectOption('Unassigned');assert.match(await page.locator('#spp-records').innerText(),/Review required/);
  const viewer=await context('viewer@e.com'),vp=await viewer.newPage();await vp.goto(base);await vp.locator('[data-v="supplier-po-performance"]').click();assert.equal(await vp.locator('#spp-upload').isVisible(),false);
  const denied=await context('denied@e.com'),dp=await denied.newPage();await dp.goto(base);assert.equal(await dp.locator('[data-v="supplier-po-performance"]').isVisible(),false);
  assert.deepEqual(protectedData(),baseline);assert.deepEqual(errors,[]);
  console.log('Supplier PO Performance browser checks passed: navigation, drag/drop and file chooser, entity dropdown beside upload, verified seven-column mappings, saved per-format entity choice, targeted clarification, first-drop automatic recognition, overdue from Expected Date with Unknown missing dates, automatic drag/drop-to-dashboard, critical-row review, mixed-batch imports, Unassigned PICs, blank PO dates, searchable review flags, rejected-row audit, duplicate replay, cancellation, duplicate uploads, updates and retained dates, all entities and delivery states, KPI and chart totals, filters, search, pagination, reload, error recovery, mobile control bounds, permissions and unchanged financial observations.');
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

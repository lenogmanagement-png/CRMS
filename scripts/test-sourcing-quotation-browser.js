'use strict';
// Runs only against an isolated in-memory CRM, never the workspace/live database.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const install=require('../sourcing-quotation'),m=require('../public/sourcing-quotation-model');
(async()=>{
 const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
 const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
 for(const [name,view,edit]of [['editor',true,true],['viewer',true,false],['denied',false,false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@sq.test',name,JSON.stringify({tenders:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
 install(app,db,admin);app.use(express.static(path.join(__dirname,'../public')));
 const ref=path.join(__dirname,'../reference_files/sourcing_quotation/Executive_Dashboard_Total_RFx_Submission_2026-11-11_153403.xlsx'),bytes=fs.readFileSync(ref),parsed=await install.parse(bytes),beforeUsers=db.prepare('SELECT * FROM app_users').all();
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
  async function contextFor(name){const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addInitScript(email=>localStorage.setItem('lenog_session_email',email),name+'@sq.test');await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());return context;}
  const context=await contextFor('editor'),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base);
  await page.locator('[data-v="sourcing-quotation-performance"]').click();await page.locator('#sq-view').selectOption('submission');await page.waitForFunction(()=>document.getElementById('sq-message').textContent.includes('No RFx records imported'));
  assert.equal(await page.locator('[data-v="sourcing-quotation-performance"]').count(),1);assert.equal(await page.locator('#sq-workspace').isVisible(),true);assert.equal(await page.locator('#v-dashboard').isVisible(),false);
  await page.locator('#sq-upload-submission').click();await page.locator('#sq-upload-entity').selectOption('lsb');await page.locator('#sq-file').setInputFiles(ref);await page.waitForFunction(()=>document.getElementById('sq-import-message').textContent.includes('Preview ready'));
  assert.equal(install.read(db).records.length,0);assert.deepEqual(await page.locator('#sq-preview .sq-summary b').allTextContents(),['123','123','0','0','0','11']);await page.locator('#sq-confirm').click();await page.waitForFunction(()=>document.querySelector('#sq-kpis strong').textContent==='123');
  assert.deepEqual(await page.locator('#sq-kpis strong').allTextContents(),['123','34','27.6%','36','52','77','46',String(m.summary(parsed.rows.map(r=>r.record)).overdue)]);
  await page.locator('#sq-more').click();
  for(const id of ['register','customer-chart','deadline-filter','history','pic-table'])await page.locator(`details:has(#sq-${id}) > summary`).click();
  assert.equal(await page.locator('#sq-register tr').count(),50);await page.locator('#sq-next').click();assert.equal(await page.locator('#sq-register tr').count(),50);await page.locator('#sq-next').click();assert.equal(await page.locator('#sq-register tr').count(),23);await page.locator('#sq-prev').click();
  for(const [field,value]of [['year','2026'],['month','11'],['rfx_type','RFQ'],['status','Submitted']])await page.locator('#sq-'+field).selectOption(value);
  assert.equal(await page.locator('#sq-kpis strong').first().innerText(),String(m.select(parsed.rows.map(r=>r.record),{rfx_type:'RFQ',status:'Submitted'}).length));
  const dl=page.waitForEvent('download');await page.locator('#sq-excel').click();const download=await dl;const exported=await new ExcelJS.Workbook().xlsx.readFile(await download.path());assert.equal(exported.worksheets[0].rowCount-1,m.select(parsed.rows.map(r=>r.record),{rfx_type:'RFQ',status:'Submitted'}).length);
  const pd=page.waitForEvent('download');await page.locator('#sq-pdf').click();const pdf=await pd;assert.equal(fs.readFileSync(await pdf.path()).subarray(0,5).toString(),'%PDF-');
  await page.locator('#sq-reset').click();await page.locator('#sq-search').fill('QT-2611_3274_R1');assert.equal(await page.locator('#sq-register tr').count(),1);await page.locator('#sq-register [data-sq-detail]').click();assert.equal(await page.locator('#sq-detail-title').innerText(),'LSB · QT-2611_3274_R1');assert.match(await page.locator('#sq-detail-content').innerText(),/Submitted/);await page.locator('#sq-detail-close').click();await page.locator('#sq-reset').click();
  for(const period of ['weekly','monthly','daily']){await page.locator('#sq-period').selectOption(period);assert.equal(await page.locator('#sq-trend .sq-column').count(),m.trend(parsed.rows.map(r=>r.record),period).length);}
  await page.locator('#sq-trend button').first().click();assert.equal(await page.locator('#sq-from').inputValue(),'2026-11-02');await page.locator('#sq-reset').click();
  await page.locator('#sq-status-chart [data-value="Submitted"]').click();assert.equal(await page.locator('#sq-status').inputValue(),'Submitted');assert.equal(await page.locator('#sq-kpis strong').first().innerText(),'34');await page.locator('#sq-reset').click();
  await page.locator('#sq-pic-chart [data-value="__blank__"]').click();assert.equal(await page.locator('#sq-kpis strong').first().innerText(),'9');await page.locator('#sq-reset').click();
  const customer=m.groups(parsed.rows.map(r=>r.record),'customer')[0];await page.locator('#sq-customer-chart button').first().click();assert.equal(await page.locator('#sq-kpis strong').first().innerText(),String(customer.total));await page.locator('#sq-reset').click();
  await page.locator('#sq-basis').selectOption('due_date');await page.locator('#sq-from').fill('2026-11-13');await page.locator('#sq-to').fill('2026-11-13');assert.equal(await page.locator('#sq-kpis strong').first().innerText(),'17');await page.locator('#sq-reset').click();
  await page.locator('#sq-categories').selectOption('Valve');assert.equal(await page.locator('#sq-kpis strong').first().innerText(),String(parsed.rows.filter(r=>r.record.categories==='Valve').length));await page.locator('#sq-reset').click();
  await page.locator('#sq-deadline-filter').selectOption('today');assert.match(await page.locator('#sq-deadlines').innerText(),m.summary(parsed.rows.map(r=>r.record)).today?/Due today/:/No open deadlines/);await page.locator('#sq-reset').click();await page.locator('[data-sq-sort="quotation_no"]').click();assert.equal(await page.locator('#sq-sort-quotation_no').getAttribute('aria-sort'),'ascending');
  await page.locator('#sq-upload-submission').click();await page.locator('#sq-upload-entity').selectOption('lsb');await page.locator('#sq-reference').click();await page.waitForFunction(()=>document.getElementById('sq-import-message').textContent.includes('Preview ready'));assert.deepEqual(await page.locator('#sq-preview .sq-summary b').allTextContents(),['123','0','0','123','0','11']);await page.locator('#sq-confirm').click();await page.waitForFunction(()=>document.querySelectorAll('#sq-history tbody tr').length===2);assert.equal(install.read(db).records.length,123);
  await page.locator('#sq-history [data-sq-history]').last().click();await page.waitForFunction(()=>document.querySelectorAll('#sq-detail-content details').length===123);await page.locator('#sq-detail-close').click();
  // Exercise the actual drag/drop handler with browser File/DataTransfer, not a synthetic input change.
  await page.locator('#sq-upload-submission').click();await page.locator('#sq-upload-entity').selectOption('lsb');const dt=await page.evaluateHandle(data=>{const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(data)],'Drop.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));return transfer;},[...bytes]);await page.locator('#sq-drop').dispatchEvent('drop',{dataTransfer:dt});await page.waitForFunction(()=>document.getElementById('sq-import-message').textContent.includes('Preview ready'));assert.equal(await page.locator('#sq-preview .sq-summary b').nth(3).innerText(),'123');await page.locator('#sq-cancel').click();
  await page.locator('#sq-upload-submission').click();await page.locator('#sq-upload-entity').selectOption('lsb');await page.locator('#sq-file').setInputFiles({name:'bad.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('not an excel file')});await page.waitForFunction(()=>document.getElementById('sq-import-message').textContent.includes('Invalid'));assert.equal(await page.locator('#sq-confirm').isDisabled(),true);await page.locator('#sq-cancel').click();
  // Screenshot and layout checks on desktop and narrow laptop/mobile widths.
  await page.screenshot({path:'/tmp/lenog-sourcing-desktop.png',fullPage:true});for(const width of [1024,600]){await page.setViewportSize({width,height:1000});assert.equal(await page.locator('#sq-workspace').evaluate(e=>e.scrollWidth<=e.clientWidth+2),true);assert.equal(await page.locator('#sq-upload-submission').isVisible(),true);}await page.screenshot({path:'/tmp/lenog-sourcing-mobile.png',fullPage:true});
  const viewer=await contextFor('viewer'),vp=await viewer.newPage();await vp.goto(base);await vp.locator('[data-v="sourcing-quotation-performance"]').click();await vp.locator('#sq-view').selectOption('submission');await vp.waitForFunction(()=>document.querySelector('#sq-kpis strong').textContent==='123');assert.equal(await vp.locator('#sq-upload-submission').isDisabled(),true);assert.equal(await vp.locator('#sq-excel').isEnabled(),true);
  const denied=await contextFor('denied'),dp=await denied.newPage();await dp.goto(base);assert.equal(await dp.locator('[data-v="sourcing-quotation-performance"]').isVisible(),false);
  await page.locator('#sq-view').selectOption('sourcing');
  assert.match(await page.locator('#sq-message').innerText(),/No sourcing RFx records imported/);
  assert.equal(await page.locator('#sq-kpis strong').first().innerText(),'—');
  const paired=parsed.rows.find(r=>r.record.status==='Not Submitted').record;
  const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('RFx Sourcing All');
  sheet.addRow(['Export title']);
  sheet.addRow(['Completed Date','Quotation Number','RFx Type','RFx Title','Client','Created Date','Due Date','Sourcing PIC','Sourcing Status']);
  sheet.addRow(['18/11/2026',paired.quotation_no,paired.rfx_type,paired.title,paired.customer,paired.created_date,paired.due_date,'Sourcing PIC','Completed']);
  sheet.addRow([null,'SOURCING-ONLY',paired.rfx_type,paired.title,paired.customer,paired.created_date,paired.due_date,'Sourcing PIC','In Progress']);
  await page.locator('#sq-upload-sourcing').click();await page.locator('#sq-upload-entity').selectOption('lsb');
  await page.locator('#sq-file').setInputFiles(ref);
  await page.waitForFunction(()=>document.getElementById('sq-import-message').textContent.includes('This is a quotation submission workbook'));
  assert.equal(await page.locator('#sq-confirm').isDisabled(),true);
  await page.locator('#sq-file').setInputFiles({name:'Sourcing.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await workbook.xlsx.writeBuffer())});
  await page.waitForFunction(()=>document.getElementById('sq-import-message').textContent.includes('Preview ready'));
  const dashboardUrl=base+'/api/sourcing-quotation';
  await page.route(dashboardUrl,route=>route.fulfill({status:503,json:{error:'Dashboard temporarily unavailable.'}}));
  await page.locator('#sq-confirm').click();
  await page.waitForFunction(()=>document.getElementById('sq-message').textContent.includes('Import saved. Use Refresh'));
  assert.equal(install.read(db).sourcingRecords.length,2);
  await page.unroute(dashboardUrl);
  await page.locator('#sq-refresh').click();
  await page.waitForFunction(()=>document.querySelector('#sq-kpis strong').textContent==='2');
  assert.deepEqual((await page.locator('#sq-kpis strong').allTextContents()).slice(0,5),['2','1','50.0%','1','0']);
  assert.match(await page.locator('#sq-pic-table').innerText(),/Sourcing PIC/);
  assert.match(await page.locator('#sq-trend').innerText(),/2026-11-18/);
  await page.locator('#sq-search').fill(paired.quotation_no);
  assert.equal(await page.locator('#sq-register tr').count(),1);
  assert.match(await page.locator('#sq-register').innerText(),/Completed[\s\S]*Not Submitted[\s\S]*Different stage/);
  await page.locator('#sq-reset').click();
  await page.locator('#sq-basis').selectOption('completed_date');
  await page.locator('#sq-from').fill('2026-11-18');
  await page.locator('#sq-to').fill('2026-11-18');
  assert.equal(await page.locator('#sq-kpis strong').first().innerText(),'1');
  await page.locator('#sq-status').selectOption('Completed');
  await page.locator('#sq-view').selectOption('submission');
  assert.equal(await page.locator('#sq-basis').inputValue(),'created_date');
  assert.equal(await page.locator('#sq-from').inputValue(),'');
  assert.equal(await page.locator('#sq-status').inputValue(),'');
  assert.deepEqual((await page.locator('#sq-kpis strong').allTextContents()).slice(0,5),['123','34','27.6%','36','52']);
  await page.locator('#sq-view').selectOption('sourcing');
  await page.setViewportSize({width:1440,height:1000});
  await page.reload();
  await page.locator('[data-v="sourcing-quotation-performance"]').click();
  await page.waitForFunction(()=>document.querySelector('#sq-kpis strong').textContent==='2');
  assert.equal(await page.locator('#sq-view').inputValue(),'sourcing');
  assert.equal(install.read(db).records.length,123);
  assert.deepEqual(db.prepare('SELECT * FROM app_users').all(),beforeUsers);assert.deepEqual(errors,[]);console.log('Sourcing browser checks passed: both performance views, independent statuses, filters, refresh, imports, audit, Excel/PDF downloads, responsive layout and role permissions.');
 }finally{await browser?.close();await new Promise(r=>server.close(r));db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

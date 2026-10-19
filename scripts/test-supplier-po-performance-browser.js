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
  const baseline=db.prepare('SELECT * FROM supplier_po_records').all();
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('PO Monitoring Report');sheet.addRow(['Supplier PO No.','Supplier','Customer','Procurement PIC','PO Date','Expected Delivery Date','Delivery State']);
  ['Done','Awaiting','Partial','Awaiting'].forEach((state,i)=>sheet.addRow(['PO-'+(i+1),i===3?'Supplier B':'Supplier A',i===3?'Customer B':'Customer A',i<2?'Alex':'Bea','2026-01-01','2026-01-20',state]));
  const buffer=Buffer.from(await book.xlsx.writeBuffer());
  const chart=await fetch('https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.0/chart.umd.min.js').then(r=>{assert.ok(r.ok);return r.text();});
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
  async function context(email){const ctx=await browser.newContext();await ctx.addInitScript(email=>localStorage.setItem('lenog_session_email',email),email);await ctx.route('**/*',route=>{const url=route.request().url();if(url.includes('chart.umd.min.js'))return route.fulfill({contentType:'application/javascript',body:chart});if(!url.startsWith(base))return route.abort();if(!['GET','HEAD'].includes(route.request().method())&&!url.includes('/api/supplier-po-performance')&&!url.includes('/api/auth/login'))return route.fulfill({contentType:'application/json',body:'{"ok":true}'});return route.continue();});return ctx;}
  const ctx=await context('editor@e.com'),page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base);await page.locator('[data-v="supplier-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('spp-count').textContent==='(4)');
  assert.match(await page.locator('#spp-quality').innerText(),/4 with unknown/);assert.equal(await page.locator('#spp-upload').isVisible(),true);
  const transfer=await page.evaluateHandle(bytes=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'Monitoring.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));return dt;},[...buffer]);await page.locator('#spp-drop').dispatchEvent('drop',{dataTransfer:transfer});await transfer.dispose();
  await page.waitForFunction(()=>!document.getElementById('spp-config').hidden&&!document.getElementById('spp-validate').disabled);
  assert.equal(await page.locator('#spp-mapping select').count(),7);await page.locator('#spp-import-entity').selectOption('lsb');
  for(const [source,state]of [['Done','Fully Delivered'],['Awaiting','Outstanding'],['Partial','Partially Delivered']])await page.locator('#spp-status-mapping select[data-source="'+source+'"]').selectOption(state);
  for(const id of ['map-check','scope-check','date-check'])await page.locator('#spp-'+id).check();await page.locator('#spp-evidence').fill('Supplier acknowledgement test reference');await page.locator('#spp-validate').click();await page.waitForFunction(()=>!document.getElementById('spp-preview').hidden);
  assert.match(await page.locator('#spp-summary').innerText(),/4 updates.*0 blocked/);assert.equal(await page.locator('#spp-save').isDisabled(),true);assert.deepEqual(db.prepare('SELECT * FROM supplier_po_records').all(),baseline);
  await page.locator('#spp-confirm-check').check();await page.locator('#spp-save').click();await page.waitForFunction(()=>document.getElementById('spp-upload-status').textContent.startsWith('Saved 4'));
  assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['4','1','2','1','3']);
  await page.locator('#spp-pic').selectOption('Alex');assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['2','1','1','0','1']);assert.match(await page.locator('#spp-donut').getAttribute('aria-label'),/Outstanding 1/);assert.equal(await page.locator('#spp-pic-chart .spp-pic-row').count(),1);
  await page.locator('#spp-reset').click();await page.locator('#spp-supplier').selectOption('Supplier B');assert.equal(await page.locator('#spp-records tr').count(),1);await page.locator('#spp-reset').click();await page.locator('#spp-customer').selectOption('Customer B');assert.equal(await page.locator('#spp-donut-total').innerText(),'1');
  await page.locator('#spp-reset').click();await page.locator('#spp-state').selectOption('Overdue');assert.equal(await page.locator('#spp-donut-total').innerText(),'3');await page.locator('#spp-reset').click();await page.locator('#spp-from').fill('2026-02-01');assert.equal(await page.locator('#spp-donut-total').innerText(),'0');
  await page.locator('#spp-reset').click();await page.locator('#spp-search').fill('PO-3');assert.deepEqual(await page.locator('#spp-kpis strong').allTextContents(),['1','0','0','1','1']);await page.locator('#spp-reset').click();
  await page.reload();await page.locator('[data-v="supplier-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('spp-kpis').textContent.includes('Total Supplier POs')&&document.getElementById('spp-count').textContent==='(4)');assert.equal(await page.locator('#spp-kpis strong').last().innerText(),'3');
  await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('#spp-refresh').isVisible(),true);assert.ok(await page.locator('#v-supplier-po-performance').evaluate(e=>e.scrollWidth<=e.clientWidth+2));
  fs.mkdirSync('/tmp/spp-browser-artifacts',{recursive:true});await page.screenshot({path:'/tmp/spp-browser-artifacts/mobile.png',fullPage:true});await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'/tmp/spp-browser-artifacts/desktop.png',fullPage:true});
  const viewer=await context('viewer@e.com'),vp=await viewer.newPage();await vp.goto(base);await vp.locator('[data-v="supplier-po-performance"]').click();assert.equal(await vp.locator('#spp-upload').isVisible(),false);
  const denied=await context('denied@e.com'),dp=await denied.newPage();await dp.goto(base);assert.equal(await dp.locator('[data-v="supplier-po-performance"]').isVisible(),false);
  assert.deepEqual(db.prepare('SELECT * FROM supplier_po_records').all(),baseline);assert.deepEqual(errors,[]);
  console.log('Supplier PO Performance browser checks passed: navigation, unknown state, drag/drop, mappings, preview, confirm, all filters and charts, search, reload, mobile layout, permissions and unchanged financial observations.');
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

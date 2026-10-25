'use strict';
// All writes and financial-basis confirmations in this script use an isolated in-memory database.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const root=path.resolve(__dirname,'..'),m=require('../public/bapteec-inquiry-model');
(async()=>{
 const db=new Database(':memory:');db.pragma('foreign_keys=ON');db.exec(fs.readFileSync(path.join(root,'server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);const app=express();app.use(express.json({limit:'25mb'}));
 const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
 for(const [name,view,edit]of [['editor',true,true],['viewer',true,false],['denied',false,false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@inq.test',name,JSON.stringify({equipment:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
 require('../equipment')(app,admin,db);require('../bapteec-bom')(app,db,admin);require('../bapteec-inquiry')(app,db,admin);
 const legacySnapshot=()=>db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'bapteec_inquiry_%' AND name NOT LIKE 'sqlite_%' AND name!='activity_log'").all().map(({name})=>[name,db.prepare('SELECT * FROM "'+name+'"').all()]);const baseline=legacySnapshot();
 app.get('/api/store',(req,res)=>res.json({data:{}}));app.put('/api/store/:key',(req,res)=>res.json({ok:true}));app.use(express.static(path.join(root,'public')));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
 let browser;try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
  async function context(user){const ctx=await browser.newContext({viewport:{width:1440,height:1000}});await ctx.addInitScript(name=>localStorage.setItem('lenog_session_email',name+'@inq.test'),user);await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());return ctx;}
  const ctx=await context('editor'),page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base);
  assert.deepEqual(await page.locator('.sidebar [data-v="bapteec-bom"],.sidebar [data-v="bapteec-inquiry"]').evaluateAll(nodes=>nodes.map(n=>n.dataset.v)),['bapteec-bom','bapteec-inquiry']);
  await page.locator('[data-v="bapteec-inquiry"]').click();await page.waitForFunction(()=>document.getElementById('inq-count').textContent.startsWith('0 of'));
  assert.deepEqual(await page.locator('#inq-stats strong').allTextContents(),['0','0','0','Awaiting basis']);assert.match(await page.locator('#inq-chart').innerText(),/Confirm currency/);
  assert.deepEqual(await page.locator('#inq-form-fields input').evaluateAll(nodes=>nodes.map(n=>n.id.replace('inq-input-',''))),m.fields);
  const original=fs.readFileSync(path.join(root,'bapteec-inquiry-reference/BAPTEEC Enquiry.xlsx'));
  async function upload(buffer,drag=false){
   const response=page.waitForResponse(r=>r.url().endsWith('/api/bapteec-inquiry/preview')&&r.request().method()==='POST');
   if(drag){const transfer=await page.evaluateHandle(bytes=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'BAPTEEC Enquiry.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));return dt;},[...buffer]);await page.locator('#inq-drop').dispatchEvent('drop',{dataTransfer:transfer});await transfer.dispose();}
   else await page.locator('#inq-file').setInputFiles({name:'BAPTEEC Enquiry.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer});
   const result=await(await response).json();await page.waitForFunction(()=>!document.getElementById('inq-file').disabled);return result;
  }
  async function importChoices(){const response=page.waitForResponse(r=>r.url().endsWith('/api/bapteec-inquiry/import')&&r.request().method()==='POST');await page.locator('#inq-confirm').click();const result=await(await response).json();await page.waitForFunction(()=>!document.getElementById('inq-file').disabled);return result;}
  let preview=await upload(original,true);assert.equal(preview.summary.items,169);assert.equal(preview.summary.duplicates,9);assert.equal(preview.summary.sourceConflicts,4);assert.equal(await page.locator('[data-inq-conflict]').count(),4);
  assert.equal(db.prepare('SELECT count(*) n FROM bapteec_inquiry_records').get().n,0);
  await page.locator('#inq-confirm').click();await page.waitForFunction(()=>document.getElementById('inq-status').textContent.includes('Choose an Excel row'));assert.equal(db.prepare('SELECT count(*) n FROM bapteec_inquiry_records').get().n,0);
  for(const select of await page.locator('[data-inq-conflict]').all())await select.selectOption({index:1});
  assert.equal((await importChoices()).summary.added,169);assert.equal(await page.locator('#inq-preview').isVisible(),false);
  const parsed=await require('../bapteec-inquiry').parse(original),expected=m.summarize(parsed.groups.map(g=>g.variants[0].record));
  assert.deepEqual((await page.locator('#inq-stats strong').allTextContents()).slice(0,3),[expected.total,expected.enquiries,expected.priced].map(String));assert.equal(await page.locator('#inq-rows tr').count(),50);assert.equal(await page.locator('#inq-page').innerText(),'Page 1 of 4');
  await page.locator('#inq-next').click();assert.equal(await page.locator('#inq-page').innerText(),'Page 2 of 4');
  const sample=parsed.groups[0].variants[0].record;
  for(const field of ['enquiry','material','itemName','model','part']){
   await page.locator('#inq-reset').click();await page.locator('#inq-filter-'+field).selectOption(JSON.stringify(sample[field]));assert.ok(Number((await page.locator('#inq-stats strong').first().innerText()))>0);assert.doesNotMatch(await page.locator('#inq-rows').innerText(),/No inquiry items/);
  }
  await page.locator('#inq-reset').click();await page.locator('#inq-search').fill('no-such-inquiry');assert.equal(await page.locator('#inq-stats strong').first().innerText(),'0');await page.locator('#inq-reset').click();
  // Replaying a source containing competing values remains explicit and never adds duplicates.
  preview=await upload(original);for(const select of await page.locator('[data-inq-conflict]').all())assert.equal(await select.inputValue(),'keep');
  const replay=await importChoices();assert.equal(replay.summary.added,0);assert.equal(replay.summary.unchanged,165);assert.equal(replay.summary.retained,4);assert.equal(db.prepare('SELECT count(*) n FROM bapteec_inquiry_records').get().n,169);
  async function fill(record){for(const [field,value]of Object.entries(record))await page.locator('#inq-input-'+field).fill(value??'');}
  async function save(){await page.locator('#inq-save').click();await page.waitForFunction(()=>!document.getElementById('inq-editor').open&&!document.getElementById('inq-save').disabled);}
  const manual={enquiry:'MANUAL-001',material:'000001',itemName:'Manual valve',itemPart:'Disc',model:'Manual model',part:'Manual part',cost:'100.10',price:'250.20'};
  await page.locator('#inq-add').click();await page.locator('#inq-save').click();assert.equal(await page.locator('#inq-editor').evaluate(e=>e.open),true);await fill(manual);await page.locator('#inq-editor-cancel').click();assert.equal(db.prepare('SELECT count(*) n FROM bapteec_inquiry_records').get().n,169);
  await page.locator('#inq-add').click();await fill({...manual,cost:'-1'});await page.locator('#inq-save').click();assert.match(await page.locator('#inq-editor-error').innerText(),/nonnegative/);await fill(manual);await save();
  assert.match(await page.locator('#inq-rows').innerText(),/MANUAL-001/);assert.equal(await page.locator('#inq-stats strong').first().innerText(),'170');
  await page.locator('#inq-add').click();await fill({...manual,enquiry:' manual-001 '});await page.locator('#inq-save').click();await page.waitForFunction(()=>document.getElementById('inq-editor-error').textContent.includes('already exists'));await page.locator('#inq-editor-cancel').click();
  // Multiple parts under a single enquiry share its unique enquiry count.
  await page.locator('#inq-add').click();await fill({...manual,itemPart:'Nozzle',part:'Other part',cost:'',price:''});await save();
  await page.locator('#inq-search').fill('MANUAL-001');assert.deepEqual((await page.locator('#inq-stats strong').allTextContents()).slice(0,3),['2','1','1']);
  await page.locator('[data-inq-edit]').first().click();await page.locator('#inq-input-price').fill('999');await page.locator('#inq-editor-cancel').click();assert.match(await page.locator('#inq-rows').innerText(),/250.20/);
  await page.locator('[data-inq-edit]').first().click();await page.locator('#inq-input-price').fill('300.20');await save();assert.match(await page.locator('#inq-rows').innerText(),/300.20/);
  await page.locator('[data-inq-history]').first().click();await page.waitForFunction(()=>document.getElementById('inq-history-content').textContent.includes('v2'));assert.match(await page.locator('#inq-history-content').innerText(),/250.20/);assert.match(await page.locator('#inq-history-content').innerText(),/editor@inq.test/);await page.locator('#inq-history-close').click();
  // Financial test confirmation is only for this isolated fixture, never the user's database.
  await page.locator('#inq-finance-details summary').click();await page.locator('#inq-currency').selectOption('MYR');await page.locator('#inq-basis').selectOption('line-total');await page.locator('#inq-tax').selectOption('net');await page.locator('#inq-finance-confirm').check();await page.locator('#inq-finance-save').click();await page.waitForFunction(()=>document.getElementById('inq-status').textContent.includes('Financial basis confirmed'));
  assert.equal(await page.locator('#inq-stats strong').last().innerText(),'200.10 MYR');assert.equal(await page.locator('#inq-chart .inq-chart-row').count(),1);assert.match(await page.locator('#inq-finance-note').innerText(),/1 incomplete items excluded/);
  async function smallBook(values){const w=new ExcelJS.Workbook(),s=w.addWorksheet('BAPTEEC Listing');s.getRow(9).values=m.labels;values.forEach(v=>s.addRow(m.fields.map(f=>v[f]??null)));return Buffer.from(await w.xlsx.writeBuffer());}
  const conflicting=await smallBook([{...manual,price:'500.20'}]);preview=await upload(conflicting,true);assert.equal(preview.summary.manualConflicts,1);assert.equal(await page.locator('[data-inq-conflict]').inputValue(),'keep');assert.match(await page.locator('#inq-conflicts').innerText(),/300.20/);assert.match(await page.locator('#inq-conflicts').innerText(),/500.20/);
  await page.locator('#inq-cancel').click();await page.waitForFunction(()=>document.getElementById('inq-preview').hidden);assert.match(await page.locator('#inq-rows').innerText(),/300.20/);
  await upload(conflicting);const keep=await importChoices();assert.equal(keep.summary.retained,1);assert.equal(await page.locator('#inq-stats strong').last().innerText(),'200.10 MYR');
  await upload(conflicting);await page.locator('[data-inq-conflict]').selectOption('10');const replace=await importChoices();assert.equal(replace.summary.updated,1);assert.match(await page.locator('#inq-rows').innerText(),/500.20/);assert.equal(await page.locator('#inq-stats strong').last().innerText(),'Awaiting basis');
  // Unprotected Excel-only items update directly and retain prior values in history.
  await page.locator('#inq-reset').click();const firstUpdate=await smallBook([{...sample,price:'50000.00'}]);preview=await upload(firstUpdate,true);assert.equal(preview.summary.manualConflicts,0);assert.match(await page.locator('#inq-status').innerText(),/1 updated/);
  await page.locator('#inq-search').fill(sample.part);await page.locator('[data-inq-history]').first().click();await page.waitForFunction(()=>document.getElementById('inq-history-content').textContent.includes('50000.00'));assert.match(await page.locator('#inq-history-content').innerText(),/40500.00/);await page.locator('#inq-history-close').click();
  await page.locator('#inq-reset').click();await page.reload();await page.locator('[data-v="bapteec-inquiry"]').click();await page.waitForFunction(()=>document.getElementById('inq-count').textContent.startsWith('171 of'));assert.equal(await page.locator('#inq-stats strong').last().innerText(),'Awaiting basis');
  // No third-party chart dependency; manual forms and tables stay usable on narrow screens.
  await page.setViewportSize({width:390,height:844});assert.ok(await page.locator('#v-bapteec-inquiry').evaluate(e=>e.scrollWidth<=e.clientWidth+2));for(const id of ['search','file','filter-enquiry','filter-material','filter-itemName','filter-model','filter-part'])assert.ok(await page.locator('#inq-'+id).evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;}),id+' fits phone width');await page.locator('#inq-add').click();assert.ok(await page.locator('#inq-form').evaluate(e=>e.scrollWidth<=e.clientWidth+2));await page.locator('#inq-editor-cancel').click();
  fs.mkdirSync('/tmp/bapteec-inquiry-browser',{recursive:true});await page.screenshot({path:'/tmp/bapteec-inquiry-browser/mobile.png',fullPage:true});await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'/tmp/bapteec-inquiry-browser/desktop.png',fullPage:true});
  await page.locator('[data-v="bapteec-bom"]').click();await page.waitForFunction(()=>document.getElementById('bom-count').textContent.startsWith('0 of'));assert.equal(await page.locator('#v-bapteec-bom').isVisible(),true);
  for(const user of ['viewer','denied']){const c=await context(user),p=await c.newPage();await p.goto(base);if(user==='viewer'){await p.locator('[data-v="bapteec-inquiry"]').click();await p.waitForFunction(()=>document.getElementById('inq-count').textContent.startsWith('171 of'));assert.equal(await p.locator('#inq-add').isVisible(),false);assert.equal(await p.locator('#inq-file').isVisible(),false);assert.equal(await p.locator('[data-inq-edit]').count(),0);await p.locator('#inq-search').fill('MANUAL-001');assert.equal(await p.locator('#inq-stats strong').first().innerText(),'2');}else{assert.equal(await p.locator('[data-v="bapteec-inquiry"]').isVisible(),false);await p.evaluate(()=>nav('bapteec-inquiry'));assert.equal(await p.locator('#v-bapteec-inquiry').isVisible(),false);}await c.close();}
  assert.deepEqual(legacySnapshot(),baseline);assert.deepEqual(errors,[]);
  console.log('PASS: BAPTEEC Inquiry browser: sidebar order, eight fields, reference drag/drop, 169 distinct items, 9 duplicates, 4 explicit pricing choices, automatic safe updates, manual Add/Edit/Cancel, amount validation, duplicate prevention, multiple items per enquiry, saved filters/search/pagination, history, protected manual Excel conflicts Cancel/Keep/Replace, financial confirmation and invalidation, Cost vs Price chart, immediate dashboard updates, reload, mobile form, viewer/denied permissions, unchanged legacy tables, no page errors.');
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

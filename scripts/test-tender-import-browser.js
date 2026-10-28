'use strict';
// Runs the complete CRM against a disposable database. Never writes crm.db in the workspace.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const Database=require('better-sqlite3'),express=require('express'),ExcelJS=require('exceljs');
const root=path.resolve(__dirname,'..'),install=require('../tender-import');
const seed=JSON.parse(fs.readFileSync(path.join(root,'public/index.html'),'utf8').match(/let TENDERS=(\[.*?\]);/s)[1]);
(async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'tender-browser-'));let child,browser;
 const stop=async()=>{if(child&&child.exitCode===null&&child.signalCode===null){const ended=once(child,'exit');child.kill('SIGTERM');await ended;}};
 try{
  for(const name of fs.readdirSync(root).filter(n=>n.endsWith('.js')))fs.copyFileSync(path.join(root,name),path.join(folder,name));
  for(const name of ['node_modules','public'])fs.symlinkSync(path.join(root,name),path.join(folder,name),'dir');
  const db=new Database(path.join(folder,'crm.db'));
  db.exec(fs.readFileSync(path.join(root,'server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';try{require('../admin')(express(),db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [user,view,edit]of [['editor',true,true],['viewer',true,false],['denied',false,false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(user+'@tender-browser.test',user,JSON.stringify({tenders:{view,edit},equipment:{view:true,edit:true},admin:{view:false,edit:false}}),1,'before','before');
  const put=(k,v)=>db.prepare('INSERT OR REPLACE INTO kv_store VALUES(?,?,?)').run(k,JSON.stringify(v),'before');
  const read=()=>JSON.parse(db.prepare('SELECT value FROM kv_store WHERE key=?').get('lenog_crm_tenders').value);
  put('lenog_crm_tenders',seed);put('lenog_crm_bb_counters',{lsb:42,lsk:6,sp:0});put('lenog_tenders_v20260824','1');
  const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;await new Promise(r=>listener.close(r));
  const base='http://127.0.0.1:'+port;
  const start=async()=>{
   child=spawn(process.execPath,[path.join(folder,'server.js')],{cwd:folder,env:{...process.env,PORT:String(port),ADMIN_EMAILS:''},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c);
   for(let n=0;n<120;n++){if(child.exitCode!==null)throw new Error(output);try{if((await fetch(base+'/api/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,25));}throw new Error('CRM startup timed out: '+output);
  };
  await start();
  // Use the same Chart.js asset as the CRM; the importer itself has no CDN dependency.
  const chart=await fetch('https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.0/chart.umd.min.js').then(r=>{assert.ok(r.ok);return r.text();});
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addInitScript(()=>localStorage.setItem('lenog_session_email','editor@tender-browser.test'));
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.request().url().includes('chart.umd.min.js')?r.fulfill({contentType:'text/javascript',body:chart}):r.abort());
  await page.goto(base);await page.locator('[data-v="tenders"]').click();
  assert.equal(await page.locator('#ten-tbody tr').count(),seed.length);
  assert.equal(await page.getByRole('heading',{name:'Upload Tender Masterlist',exact:true}).count(),1);
  assert.equal(await page.locator('#ten-import-input').count(),1);
  const legacyBefore=db.prepare('SELECT * FROM tenders ORDER BY id').all();
  const upload=async(buffer,eid,drag=false)=>{
   await page.locator('#ten-import-entity').selectOption(eid);
   await page.evaluate(()=>document.getElementById('ten-import-status').textContent='');
   if(drag){const transfer=await page.evaluateHandle(bytes=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'Tender.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));return dt;},Array.from(buffer));await page.locator('#ten-import-drop').dispatchEvent('drop',{dataTransfer:transfer});await transfer.dispose();}
   else await page.locator('#ten-import-input').setInputFiles({name:'Tender.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer});
   await page.waitForFunction(()=>document.getElementById('ten-import-status').textContent.startsWith('Preview ready.')&&!document.getElementById('ten-import-input').disabled);
  };
  const confirm=async()=>{await page.locator('#ten-import-confirm').click();await page.waitForFunction(()=>document.getElementById('ten-import-status').textContent.startsWith('Import saved:')&&!document.getElementById('ten-import-input').disabled);};
  const files=fs.readdirSync(path.join(root,'tender-masterlist-reference'));
  for(const eid of ['lsb','lsk']){
   const filename=files.find(f=>f.includes('(SK)')===(eid==='lsk')),buffer=fs.readFileSync(path.join(root,'tender-masterlist-reference',filename));
   const before=read();await upload(buffer,eid,eid==='lsb');assert.deepEqual(read(),before,'preview never mutates tenders');
   assert.equal(await page.locator('#ten-import-review-rows option[value="update"]').count(),0,'there is no import update control');
   assert.match(await page.locator('#ten-import-review-rows').innerText(),/Existing match — protected; review only/);
   assert.match(await page.locator('#ten-import-summary').innerText(),eid==='lsb'?/49 rows/:/7 rows/);
   if(eid==='lsb')assert.match(await page.locator('#ten-import-review-rows').innerText(),/26 May 206/);
   await page.locator('#ten-import-cancel').click();assert.deepEqual(read(),before);
   await upload(buffer,eid);await confirm();assert.deepEqual(read().slice(0,before.length),before,'defaults preserve all prior records');
   const added=read().length-before.length;
   if(eid==='lsk'){
    assert.equal(added,0,'ambiguous Not Submitted mapping defaults to Skip');
    await upload(buffer,eid);
    const newRows=page.locator('[data-tender-row]').filter({has:page.locator('option[value="add"]')});
    for(let i=0;i<await newRows.count();i++)await newRows.nth(i).selectOption('add');
    await confirm();assert.equal(read().length,before.length+1);assert.deepEqual(read().slice(0,before.length),before);
   }else assert.ok(added>0);
   assert.equal(await page.locator('#ten-tbody tr').count(),read().length);
   const firstCount=read().length;await upload(buffer,eid);
   assert.equal(await page.locator('#ten-import-confirm').isDisabled(),true,'all matching rows are read-only');
   assert.equal(await page.locator('[data-tender-row]').count(),0,'existing rows have no add or update selector');
   assert.equal(read().length,firstCount);assert.deepEqual(read().slice(0,before.length),before);
   await page.locator('#ten-import-cancel').click();
   const data=read(),expected=data.filter(r=>r.itbStatus==='Active').length;
   const activeCard=page.locator('#dash-kpis .kc').filter({has:page.locator('.kl',{hasText:'Active tenders'})});assert.equal(await activeCard.locator('.kv').innerText(),String(expected));
   const summary=await page.request.get(base+'/api/summary?eid='+eid,{headers:{'X-User-Email':'editor@tender-browser.test'}});assert.equal(summary.status(),200);assert.equal((await summary.json()).tenders.total,data.filter(r=>r.eid===eid).length);
   await page.evaluate(()=>openTenderWinView());assert.equal(await page.locator('#tw-tbody tr').count(),data.length);
   const chartCounts=await page.evaluate(()=>twChart.data.datasets[0].data);assert.deepEqual(chartCounts,['lsb','lsk','sp'].map(e=>data.filter(t=>t.eid===e&&t.submissionStatus==='Submitted').length));
   await page.evaluate(()=>closeTenderWinView());
  }
  // Manual entry and save still share the same collection and use the next free BB reference.
  const beforeManual=read(),maxRef=Math.max(...beforeManual.filter(t=>t.eid==='lsb').map(t=>Number(t.bbRef.split('-').pop())));
  await page.getByRole('button',{name:'Register tender',exact:true}).click();
  await page.locator('#reg-company').selectOption('lsb');await page.locator('#reg-ref').fill('MANUAL-AFTER-IMPORT');await page.locator('#reg-itbname').fill('Manual tender after Excel import');await page.locator('#reg-client').fill('Manual client');await page.locator('#reg-owner').selectOption('Jason Ng');await page.locator('#reg-deadline').fill('2026-12-01');
  const registered=page.waitForResponse(r=>r.url().endsWith('/api/store/lenog_crm_bb_counters')&&r.request().method()==='PUT');
  await page.locator('#reg-tender-modal').getByRole('button',{name:'Register tender',exact:true}).click();
  await page.waitForFunction(n=>TENDERS.length===n,beforeManual.length+1);
  await registered;
  assert.equal(read().at(-1).bbRef,'LSB-BB-'+String(maxRef+1).padStart(3,'0'));assert.deepEqual(read().slice(0,beforeManual.length),beforeManual);
  await page.locator('#ten-tbody tr').last().click();await page.locator('#td-notes-f').fill('Manual notes preserved');
  const savedManual=page.waitForResponse(r=>r.url().endsWith('/api/store/lenog_crm_tenders')&&r.request().method()==='PUT');await page.getByRole('button',{name:'Save changes',exact:true}).click();await savedManual;
  assert.equal(read().at(-1).notes,'Manual notes preserved');await page.evaluate(()=>closeTenderDetail());
  // Importing quoted text renders it as text in the table, reports and compliance letters.
  const w=new ExcelJS.Workbook(),s=w.addWorksheet('Tender Summary');s.addRow(install.HEADERS);
  s.addRow([1,'LSB-BB-999','REF-999','Lenog Sdn Bhd (LSB)','Quoted & client','Valve "test" <img src=x onerror="window.tenderInjected=true">','Jason Ng','1 December 2026','Submitted','Awarded','—','Not required','Proceed','Approved','','']);
  await upload(Buffer.from(await w.xlsx.writeBuffer()),'lsb');await confirm();
  assert.equal(await page.locator('#ten-tbody img').count(),0);assert.equal(await page.evaluate(()=>window.tenderInjected),undefined);
  assert.match(await page.locator('#ten-tbody').innerText(),/<img/);
  await page.evaluate(()=>openTenderWinView());assert.equal(await page.locator('#tw-tbody img').count(),0);await page.evaluate(()=>closeTenderWinView());
  await page.evaluate(()=>openTSR());assert.equal(await page.locator('#tsr-content img').count(),0);await page.evaluate(()=>closeTSR());
  assert.deepEqual(db.prepare('SELECT * FROM tenders ORDER BY id').all(),legacyBefore);
  const final=read(),historyCount=db.prepare('SELECT count(*) n FROM tender_masterlist_imports').get().n;
  await page.screenshot({path:'/tmp/tender-import-desktop.png',fullPage:true});await page.setViewportSize({width:390,height:844});await page.screenshot({path:'/tmp/tender-import-mobile.png',fullPage:true});
  await stop();await start();await page.reload();await page.locator('[data-v="tenders"]').click();assert.equal(await page.locator('#ten-tbody tr').count(),final.length);assert.deepEqual(read(),final);assert.equal(await page.locator('#ten-import-history tr').count(),historyCount);
  for(const user of ['viewer','denied']){
   const ctx=await browser.newContext();await ctx.addInitScript(name=>localStorage.setItem('lenog_session_email',name+'@tender-browser.test'),user);const p=await ctx.newPage();await p.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());await p.goto(base);
   if(user==='viewer'){await p.locator('[data-v="tenders"]').click();assert.equal(await p.locator('.tender-import-edit').isVisible(),false);assert.equal(await p.locator('#ten-import-history-title').isVisible(),true);assert.equal(await p.getByRole('button',{name:'Register tender',exact:true}).isVisible(),false);}else assert.equal(await p.locator('[data-v="tenders"]').isVisible(),false);
   const rejected=await p.request.post(base+'/api/tender-masterlist/import',{headers:{'X-User-Email':user+'@tender-browser.test'},data:{confirm:true,token:'forged'}});assert.equal(rejected.status(),403);await ctx.close();
  }
  // A frontend served before a backend reload must refuse the older update-capable API.
  await page.route('**/api/tender-masterlist/preview?entity=lsb',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({token:'legacy-token',rows:[],summary:{}})}));
  await page.locator('#ten-import-entity').selectOption('lsb');
  await page.locator('#ten-import-input').setInputFiles({name:'Tender.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await w.xlsx.writeBuffer())});
  await page.waitForFunction(()=>document.getElementById('ten-import-status').textContent.includes('not active on this server'));
  assert.equal(await page.locator('#ten-import-preview').isVisible(),false);assert.deepEqual(read(),final);
  await page.unroute('**/api/tender-masterlist/preview?entity=lsb');
  assert.deepEqual(errors,[]);assert.deepEqual(read(),final);assert.equal(db.pragma('integrity_check',{simple:true}),'ok');db.close();
  console.log('Browser PASS: LSB and LSK separately; drag/drop, file selection, validation, cancel, confirmation for new rows, existing-record protection, read-only repeat previews, table/filter refresh, dashboard and chart totals, summary API, manual registration/edit, safe text rendering, permissions, process restart and durable history. Disposable database only.');
 }finally{if(browser)await browser.close();await stop();fs.rmSync(folder,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});

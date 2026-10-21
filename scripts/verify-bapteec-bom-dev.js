'use strict';
// Explicit live development verification: imports only the real reference workbook
// twice through the CRM uploader; preserves all other database content.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const Database=require('better-sqlite3');
const root=path.resolve(__dirname,'..'),base=process.env.CRM_DEV_URL||'http://127.0.0.1:5000';
const db=new Database(path.join(root,'crm.db'),{readonly:true});
const snapshot=()=>db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'bapteec_bom_%' AND name NOT IN ('activity_log','sqlite_sequence') ORDER BY name").all().map(({name})=>[name,db.prepare('SELECT * FROM "'+name+'" ORDER BY rowid').all()]);
(async()=>{
 const baseline=snapshot(),logs=db.prepare('SELECT * FROM activity_log ORDER BY id').all();
 const users=db.prepare('SELECT email,perms FROM app_users WHERE active=1').all();
 const user=users.find(u=>{const p=JSON.parse(u.perms);return p.equipment?.edit||p.admin?.edit;});assert.ok(user,'An existing authorized editor is required.');
 const before=db.prepare('SELECT count(*) n FROM bapteec_bom_records').get().n;
 const importsBefore=db.prepare('SELECT count(*) n FROM bapteec_bom_imports').get().n;
 const versionsBefore=db.prepare('SELECT count(*) n FROM bapteec_bom_revisions').get().n;
 const file=path.join(root,'bapteec-bom-reference/BOM Summary 13.08.26.xlsx'),original=fs.readFileSync(file);
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1050}});
  await context.addInitScript(email=>localStorage.setItem('lenog_session_email',email),user.email);
  const page=await context.newPage(),errors=[],unexpectedWrites=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==new URL(base).origin&&['http:','https:'].includes(url.protocol))return route.abort();
   if(url.pathname.startsWith('/api/')&&!['GET','HEAD'].includes(req.method())&&!url.pathname.startsWith('/api/bapteec-bom/')&&url.pathname!=='/api/auth/login'){
    unexpectedWrites.push(req.method()+' '+url.pathname);return route.abort();
   }
   return route.continue();
  });
  await page.goto(base);await page.locator('[data-v="bapteec-bom"]').click();
  await page.waitForFunction(()=>document.getElementById('bom-count').textContent.includes('BOM items'));
  assert.equal(await page.locator('#bom-file').isEnabled(),true);
  const results=[];
  for(const drag of [true,false]){
   await page.evaluate(()=>document.getElementById('bom-status').textContent='');
   if(drag){const transfer=await page.evaluateHandle(bytes=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'BOM Summary 13.08.26.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));return dt;},Array.from(original));await page.locator('#bom-drop').dispatchEvent('drop',{dataTransfer:transfer});await transfer.dispose();}
   else await page.locator('#bom-file').setInputFiles(file);
   await page.waitForFunction(()=>document.getElementById('bom-status').textContent.startsWith('Import saved:')&&!document.getElementById('bom-file').disabled);
   results.push(await page.locator('#bom-status').innerText());
   assert.deepEqual(await page.locator('#bom-stats strong').allTextContents(),['936','55','9','18']);
   assert.equal(await page.locator('#bom-chart .bom-bar-row').count(),21);
   assert.equal(await page.locator('#bom-chart .bom-bar-row b').evaluateAll(nodes=>nodes.reduce((n,e)=>n+Number(e.textContent),0)),936);
   assert.equal(db.prepare('SELECT count(*) n FROM bapteec_bom_records').get().n,936);
  }
  assert.match(results[1],/0 added · 0 updated · 936 skipped.*0 rejected/);
  for(const [field,value,count] of [['serial','16-11660',18],['drawing','DaM0-16958A-2-O',null],['tag','__blank__',630],['model','1.5G3HTOLM0210B-C',null],['partName','Body',55],['materials','WCB SA-216',null]]){
   await page.locator('#bom-reset').click();await page.locator('#bom-filter-'+field).selectOption(value);
   assert.doesNotMatch(await page.locator('#bom-rows').innerText(),/No records match/);
   if(count!==null)assert.equal(await page.locator('#bom-stats strong').first().innerText(),String(count));
  }
  await page.locator('#bom-reset').click();await page.locator('#bom-search').fill('AG009-21101(C023)');assert.ok(Number(await page.locator('#bom-stats strong').first().innerText())>0);
  await page.locator('#bom-search').fill('no-matching-component');assert.match(await page.locator('#bom-rows').innerText(),/No records match/);await page.locator('#bom-reset').click();
  const download=page.waitForEvent('download');await page.locator('[data-bom-download]').first().click();assert.equal((await download).suggestedFilename(),'BOM Summary 13.08.26.xlsx');
  await page.locator('[data-bom-history]').first().click();await page.waitForFunction(()=>document.getElementById('bom-history-content').textContent.includes('v1'));await page.locator('#bom-history-close').click();
  await page.reload();await page.locator('[data-v="bapteec-bom"]').click();await page.waitForFunction(()=>document.getElementById('bom-count').textContent.startsWith('936 of'));
  assert.deepEqual(await page.locator('#bom-stats strong').allTextContents(),['936','55','9','18']);
  assert.equal(await page.locator('#bom-imports tr').count(),importsBefore+2);
  await page.screenshot({path:'/tmp/bom-dev-activated.png',fullPage:true});
  await page.locator('[data-v="equipment-rates"]').click();await page.waitForFunction(()=>document.getElementById('equipment-rates-count').textContent.includes('supplier records'));
  assert.deepEqual(snapshot(),baseline);assert.deepEqual(db.prepare('SELECT * FROM activity_log WHERE id<=? ORDER BY id').all(logs.at(-1)?.id||0),logs);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpectedWrites,[]);
  assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
  const finalVersions=db.prepare('SELECT count(*) n FROM bapteec_bom_revisions').get().n;
  assert.equal(finalVersions,versionsBefore+(before===0?936:0));
  console.log(JSON.stringify({devApp:base,results,kpis:{items:936,serials:55,drawings:9,materials:18},chartComponents:21,importsAdded:2,unrelatedTablesPreserved:baseline.length,existingActivityPreserved:true,duplicateRevisionsAdded:0,allSixFilters:true,search:true,reload:true,originalWorkbookDownload:true,integrity:'ok'},null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.close());

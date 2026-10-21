'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const root=path.resolve(__dirname,'..');
(async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'bom-browser-')),file=path.join(folder,'crm.db');
 const source=new Database(path.join(root,'crm.db'),{readonly:true});await source.backup(file);source.close();
 const db=new Database(file),app=express();app.use(express.json());const admin=require('../admin')(app,db);
 for(const [name,view,edit]of [['editor',true,true],['viewer',true,false],['denied',false,false]])db.prepare('INSERT OR REPLACE INTO app_users VALUES (?,?,?,?,?,?)').run(name+'@bom.test',name,JSON.stringify({equipment:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
 require('../equipment')(app,admin,db);require('../bapteec-bom')(app,db,admin);db.exec('DELETE FROM bapteec_bom_revisions; DELETE FROM bapteec_bom_records; DELETE FROM bapteec_bom_imports;');
 app.get('/api/store',(req,res)=>res.json({data:{}}));app.use(express.static(path.join(root,'public')));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addInitScript(()=>localStorage.setItem('lenog_session_email','editor@bom.test'));
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());
  await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('[data-v="bapteec-bom"]').click();
  await page.waitForFunction(()=>document.getElementById('bom-count').textContent.startsWith('0 of'));
  assert.equal(await page.locator('.nav-gl').filter({hasText:'Database Management'}).count(),1);
  const original=fs.readFileSync(path.join(root,'bapteec-bom-reference/BOM Summary 13.08.26.xlsx'));
  const upload=async(buffer,drag=false)=>{
   await page.evaluate(()=>document.getElementById('bom-status').textContent='');
   if(drag){const transfer=await page.evaluateHandle(bytes=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'BOM.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));return dt;},Array.from(buffer));await page.locator('#bom-drop').dispatchEvent('drop',{dataTransfer:transfer});await transfer.dispose();}
   else await page.locator('#bom-file').setInputFiles({name:'BOM.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer});
   await page.waitForFunction(()=>document.getElementById('bom-status').textContent.startsWith('Import saved:')&&!document.getElementById('bom-file').disabled);
  };
  await upload(original,true);assert.match(await page.locator('#bom-summary').innerText(),/936 added/);assert.equal(db.prepare('SELECT count(*) n FROM bapteec_bom_records').get().n,936);
  assert.deepEqual(await page.locator('#bom-stats strong').allTextContents(),['936','55','9','18']);assert.equal(await page.locator('#bom-chart .bom-bar-row').count(),21);
  assert.equal(await page.locator('#bom-rows tr').count(),50);assert.match(await page.locator('#bom-page').innerText(),/Page 1 of 19/);
  await page.locator('#bom-next').click();assert.match(await page.locator('#bom-page').innerText(),/Page 2/);
  for(const [f,value]of [['serial','16-11660'],['drawing','DaM0-16958A-2-O'],['tag','__blank__'],['model','1.5G3HTOLM0210B-C'],['partName','Body'],['materials','WCB SA-216']]){
   await page.locator('#bom-reset').click();await page.locator('#bom-filter-'+f).selectOption(value);const rows=await page.locator('#bom-rows').innerText();assert.ok(rows.length);assert.doesNotMatch(rows,/No records match/);assert.notEqual(await page.locator('#bom-stats strong').first().innerText(),'936');
  }
  await page.locator('#bom-reset').click();await page.locator('#bom-search').fill('no-such-component');assert.match(await page.locator('#bom-rows').innerText(),/No records match/);await page.locator('#bom-reset').click();
  await upload(original);assert.match(await page.locator('#bom-status').innerText(),/936 skipped.*936 unchanged.*0 rejected/);assert.equal(db.prepare('SELECT count(*) n FROM bapteec_bom_records').get().n,936);
  const w=new ExcelJS.Workbook();await w.xlsx.load(original);w.getWorksheet('BOM').getRow(4).getCell(8).value='Browser material';w.getWorksheet('BOM').getRow(4).getCell(4).value='';w.getWorksheet('BOM').getRow(4).getCell(9).value='Browser remark';
  await upload(Buffer.from(await w.xlsx.writeBuffer()));assert.match(await page.locator('#bom-summary').innerText(),/1 updated/);
  await page.locator('#bom-search').fill('Browser material');assert.equal(await page.locator('#bom-rows tr').count(),1);assert.match(await page.locator('#bom-rows').innerText(),/Browser remark/);
  await page.locator('[data-bom-history]').click();await page.waitForFunction(()=>document.getElementById('bom-history-content').textContent.includes('v2'));assert.match(await page.locator('#bom-history-content').innerText(),/WCB SA-216/);await page.locator('#bom-history-close').click();
  const dl=page.waitForEvent('download');await page.locator('[data-bom-download]').first().click();assert.match((await dl).suggestedFilename(),/\.xlsx$/);
  await page.reload();await page.locator('[data-v="bapteec-bom"]').click();await page.waitForFunction(()=>document.getElementById('bom-count').textContent.startsWith('936 of'));assert.match(await page.locator('#bom-imports').innerText(),/1 updated/);
  await page.screenshot({path:'/tmp/bom-dashboard-desktop.png',fullPage:true});await page.setViewportSize({width:390,height:844});await page.screenshot({path:'/tmp/bom-dashboard-mobile.png',fullPage:true});
  await page.setViewportSize({width:1440,height:1000});await page.locator('[data-v="equipment-rates"]').click();await page.waitForFunction(()=>document.getElementById('equipment-rates-count').textContent.includes('supplier records'));assert.equal(await page.locator('#v-equipment-rates').isVisible(),true);
  for(const user of ['viewer','denied']){const ctx=await browser.newContext();await ctx.addInitScript(name=>localStorage.setItem('lenog_session_email',name+'@bom.test'),user);const p=await ctx.newPage();await p.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());await p.goto('http://127.0.0.1:'+server.address().port);if(user==='viewer'){await p.locator('[data-v="bapteec-bom"]').click();await p.waitForFunction(()=>document.getElementById('bom-count').textContent.startsWith('936 of'));assert.equal(await p.locator('.bom-edit').isVisible(),false);}else assert.equal(await p.locator('[data-v="bapteec-bom"]').isVisible(),false);await ctx.close();}
  assert.deepEqual(errors,[]);console.log('Browser PASS: drag/drop → validation → automatic import → 936 items / 55 serials / 9 drawings / 18 materials; all six filters, chart, search, pagination, duplicate reimport, safe updates, history/download, reload, rental navigation, viewer/denied access; no page errors.');
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));db.close();fs.rmSync(folder,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
// Real app UI and API, isolated synthetic in-memory records.
const {chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const express=require('express'),Database=require('better-sqlite3');
const m=require('../public/supplier-po-performance-model');
(async()=>{
 const db=new Database(':memory:'),app=express();app.use(express.json());
 db.exec(fs.readFileSync('server.js','utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
 const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
 try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
 for(const [email,edit]of [['editor@example.invalid',true],['viewer@example.invalid',false]])
   db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view:true,edit},admin:{view:false,edit:false}}),1,'before','before');
 require('../supplier-po-performance')(app,db,admin);
 const today=new Date().toISOString().slice(0,10),offset=n=>new Date(Date.parse(today)+n*864e5).toISOString().slice(0,10);
 for(const [i,n]of [-1,-7,-8,-14,-15,-30,-31,0,7,8,14,15,20,null].entries()){
   for(const entity of ['lsb','lsk','sp']){
     const id=entity+'-'+i,data={supplierPo:'PO-'+i,supplier:'Supplier A',customer:'Client A',managementNotes:[],
       monitoring:{pic:i%2?'Alex':'Bea',poDate:offset(-60),expectedDate:n===null?null:offset(n),deliveryState:i===13?'Unknown':'Outstanding',verified:true}};
     db.prepare('INSERT INTO po_monitoring_records VALUES (?,?,?,?,?,?,?,?)').run(id,entity,m.key(entity,data.supplierPo),JSON.stringify(data),1,'{}',today,today);
   }
 }
 app.get('/api/store',(req,res)=>res.json({data:{}}));app.use(express.static(path.resolve('public')));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:'/repl/tools/bin/chromium',args:['--no-sandbox']});
 try{
   const ctx=await browser.newContext({viewport:{width:1440,height:1000}});
   await ctx.addInitScript(()=>localStorage.setItem('lenog_session_email','editor@example.invalid'));
   await ctx.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
   const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(base);await page.locator('[data-v="supplier-po-performance"]').click();
   await page.waitForFunction(()=>document.querySelectorAll('#spp-records [data-po-details]').length===10);
   if(process.env.SHOT)await page.locator('.spp-chart').first().screenshot({path:process.env.SHOT});
   const all=m.records(db.prepare('SELECT * FROM po_monitoring_records').all().map(r=>({...r,data:JSON.parse(r.data_json)})),today).records;
   for(const entity of ['all','lsb','lsk','sp']){
     await page.locator('#spp-entity').selectOption(entity);
     const rows=m.filter(all,{entity});
     for(const selection of ['age:1-7','age:8-14','age:15-30','age:31+','upcoming:7','upcoming:14','outstanding:within','outstanding:past','outstanding:critical']){
       const expected=rows.filter(r=>m.actionMatches(r,selection,today)).map(r=>r.id).sort();
       await page.locator('[data-action="'+selection+'"]').click();
       const actual=[];
       for(;;){
         actual.push(...await page.locator('#spp-records [data-po-details]').evaluateAll(nodes=>nodes.map(n=>n.dataset.poDetails)));
         if(await page.locator('#spp-next').isDisabled())break;
         await page.locator('#spp-next').click();
       }
       assert.deepEqual(actual.sort(),expected,entity+' '+selection);
     }
     await page.locator('#spp-clear-drilldown').click();
   }
   await page.locator('#spp-entity').selectOption('lsb');
   await page.locator('#spp-pic').selectOption('Bea');
   await page.locator('[data-action="age:1-7"]').click();
   assert.equal(await page.locator('#spp-records [data-po-details]').count(),1);
   await page.locator('#spp-reset').click();
   assert.equal(await page.locator('#spp-followup-records tr').count(),10);
   assert.deepEqual(await page.locator('#spp-followup-records td:first-child').allTextContents(),Array.from({length:10},(_,i)=>String(i+1)));
   await page.locator('#spp-followup-next').click();
   assert.match(await page.locator('#spp-followup-page-label').textContent(),/11–20 of 42/);
   assert.deepEqual(await page.locator('#spp-followup-records td:first-child').allTextContents(),Array.from({length:10},(_,i)=>String(i+11)));
   for(let i=0;i<3;i++)await page.locator('#spp-followup-next').click();
   assert.deepEqual(await page.locator('#spp-followup-records td:first-child').allTextContents(),['41','42']);
   assert.equal(await page.locator('#spp-followup-next').isDisabled(),true);
   await page.locator('#spp-entity').selectOption('lsb');
   assert.equal(await page.locator('#spp-followup-records td:first-child').first().textContent(),'1');
   const target=page.locator('#spp-followup-records [data-po-details="lsb-6"]');
   await target.click();
   await page.locator('#spp-followup-date').fill(offset(2));
   page.once('dialog',d=>d.accept());
   await page.locator('#spp-followup-save').click();
   await page.waitForFunction(()=>document.getElementById('spp-followup-status').textContent==='Follow-up date saved.');
   assert.equal(JSON.parse(db.prepare('SELECT data_json FROM po_monitoring_records WHERE id=?').get('lsb-6').data_json).followUp.nextFollowUpDate,offset(2));
   await page.locator('#spp-note-text').fill('Supplier confirmed shipment; follow up as scheduled.');
   await page.locator('#spp-note-save').click();
   await page.waitForFunction(()=>document.getElementById('spp-note-status').textContent==='Management note saved.');
   await page.locator('#spp-followup-date').fill('');
   page.once('dialog',d=>d.accept());
   await page.locator('#spp-followup-save').click();
   await page.waitForFunction(()=>document.getElementById('spp-followup-status').textContent==='Follow-up date cleared.');
   await page.locator('#spp-delivery-cancel').click();
   assert.match(await page.locator('#spp-followup-records').textContent(),/Supplier confirmed shipment/);
   await page.locator('#spp-search').fill('PO-6');
   for(const body of ['records','followup-records']){
     assert.match(await page.locator('#spp-'+body+' [data-po-remarks-cell="lsb-6"]').textContent(),/Supplier confirmed shipment/);
   }
   await page.locator('#spp-records [data-po-remarks="lsb-6"]').click();
   assert.equal(await page.locator('#spp-note-text').evaluate(e=>e===document.activeElement),true);
   const remark='Updated remark <script>window.remarksInjected=true</script>';
   await page.locator('#spp-note-text').fill(remark);
   await page.locator('#spp-note-save').click();
   await page.waitForFunction(()=>document.getElementById('spp-note-status').textContent==='Management note saved.');
   await page.locator('#spp-delivery-cancel').click();
   for(const body of ['records','followup-records']){
     assert.equal(await page.locator('#spp-'+body+' [data-po-remarks-cell="lsb-6"] .spp-remark-preview').textContent(),remark);
   }
   assert.equal(await page.evaluate(()=>window.remarksInjected),undefined);
   await page.reload();await page.locator('[data-v="supplier-po-performance"]').click();
   await page.locator('#spp-entity').selectOption('lsb');await page.locator('#spp-search').fill('PO-6');
   await page.locator('#spp-followup-records [data-po-remarks="lsb-6"]').click();
   assert.match(await page.locator('#spp-notes-history').textContent(),/Updated remark/);
   assert.match(await page.locator('#spp-notes-history').textContent(),/Supplier confirmed shipment/);
   await page.locator('#spp-delivery-cancel').click();
   await page.locator('#spp-search').fill('');
   await page.locator('#spp-age-1-7').scrollIntoViewIfNeeded();
   await page.screenshot({path:'/tmp/supplier-actions-desktop.png'});
   await page.setViewportSize({width:390,height:844});
   await page.locator('#spp-age-1-7').scrollIntoViewIfNeeded();
   assert.equal(await page.locator('#spp-upcoming-14').isVisible(),true);
   await page.screenshot({path:'/tmp/supplier-actions-mobile.png'});
   const reader=await browser.newContext();
   await reader.addInitScript(()=>localStorage.setItem('lenog_session_email','viewer@example.invalid'));
   await reader.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
   const view=await reader.newPage();await view.goto(base);await view.locator('[data-v="supplier-po-performance"]').click();
   await view.locator('#spp-followup-records [data-po-details]').first().click();
   assert.equal(await view.locator('#spp-followup-form').isVisible(),false);
   assert.equal(await view.locator('#spp-followup-readonly').isVisible(),true);
   await view.locator('#spp-delivery-cancel').click();
   await view.locator('#spp-entity').selectOption('lsb');await view.locator('#spp-search').fill('PO-6');
   await view.locator('#spp-records [data-po-remarks="lsb-6"]').click();
   assert.equal(await view.locator('#spp-note-form').isVisible(),false);
   assert.match(await view.locator('#spp-notes-history').textContent(),/Updated remark/);
   assert.deepEqual(errors,[]);
   console.log('Supplier actions browser passed: all entities, all count drilldowns, PIC filters, paging, save/clear, note coexistence, read-only, desktop/mobile.');
 }finally{await browser.close();server.close();db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

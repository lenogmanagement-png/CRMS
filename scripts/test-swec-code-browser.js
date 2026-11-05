'use strict';
// Browser verification uses an isolated database, never the working CRM database.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3'),path=require('node:path');
(async()=>{
  const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [name,view]of [['editor',true],['viewer',true],['denied',false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@swec.test',name,JSON.stringify({equipment:{view,edit:name==='editor'},admin:{view:false,edit:false}}),1,'before','before');
  require('../swec-code')(app,db,admin);app.get('/api/store',(req,res)=>res.json({data:{}}));app.use(express.static(path.join(__dirname,'../public')));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));let browser;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),errors=[];
    await context.addInitScript(()=>localStorage.setItem('lenog_session_email','viewer@swec.test'));await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);
    await page.locator('[data-v="swec-code"]').click();await page.waitForFunction(()=>document.getElementById('swec-count').textContent.startsWith('228 of'));
    assert.deepEqual(await page.locator('#swec-chart strong').allTextContents(),['206','0','0','0','22']);
    assert.deepEqual(await page.locator('#swec-rows').locator('..').locator('thead th').allTextContents(),['Supplier Code','Entity','Service','MOO','Application Status','Valid Until','Action (SWEC Code Status)']);
    const row=page.locator('[data-swec-row]').first(),toggle=row.locator('button');await row.locator('td').nth(1).click();assert.equal(await toggle.getAttribute('aria-expanded'),'true');assert.match(await page.locator('.swec-details:visible').innerText(),/JASIC TECHNOLOGY/);
    await toggle.focus();await page.keyboard.press('Enter');assert.equal(await toggle.getAttribute('aria-expanded'),'false');await page.keyboard.press('Space');assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    await page.locator('[data-swec-filter="undated"]').click();assert.match(await page.locator('#swec-count').innerText(),/^22 of/);assert.equal(await page.locator('[data-swec-row]').count(),22);
    await page.locator('[data-swec-filter="expired"]').click();assert.match(await page.locator('#swec-count').innerText(),/^0 of/);assert.match(await page.locator('#swec-rows').innerText(),/No SWEC entries/);
    await page.locator('#swec-reset').click();await page.locator('#swec-next').click();
    await page.locator('#swec-moo').selectOption(JSON.stringify('Agent'));assert.match(await page.locator('#swec-page').innerText(),/^Page 1 of/);assert.ok((await page.locator('[data-swec-row] td:nth-child(4)').allTextContents()).every(value=>value==='Agent'));
    await page.locator('#swec-search').fill('Welding Equipment');assert.equal(await page.locator('[data-swec-row]').count(),1);await page.locator('[data-swec-filter="undated"]').click();assert.equal(await page.locator('[data-swec-row]').count(),0);
    await page.locator('#swec-reset').click();assert.equal(await page.locator('#swec-moo').inputValue(),'');await page.locator('#swec-moo').selectOption(JSON.stringify(''));assert.ok((await page.locator('[data-swec-row] td:nth-child(4)').allTextContents()).every(value=>value==='—'));
    const refreshed=page.waitForResponse(response=>response.url().endsWith('/api/swec-code'));await page.locator('#swec-refresh').click();await refreshed;assert.equal(await page.locator('#swec-moo').inputValue(),JSON.stringify(''));
    await page.locator('#swec-reset').click();await page.locator('#swec-search').fill('Double Pipe/Fintube');assert.equal(await page.locator('[data-swec-row]').count(),1);assert.match(await page.locator('#swec-rows').innerText(),/Not provided/);
    await page.locator('#swec-reset').click();await page.locator('#swec-next').click();assert.equal(await page.locator('#swec-page').innerText(),'Page 2 of 5');await page.locator('#swec-prev').click();
    await page.reload();await page.locator('[data-v="swec-code"]').click();await page.waitForFunction(()=>document.getElementById('swec-count').textContent.startsWith('228 of'));
    await page.setViewportSize({width:390,height:844});assert.ok(await page.locator('#v-swec-code').evaluate(e=>e.scrollWidth<=e.clientWidth+2));
    await page.screenshot({path:'/tmp/swec-code-mobile.png',fullPage:true});await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'/tmp/swec-code-desktop.png',fullPage:true});
    assert.equal(await page.locator('#swec-create').isVisible(),false);assert.equal(await page.locator('[data-swec-update]').count(),0);
    const editor=await browser.newContext({viewport:{width:1440,height:1000}});await editor.addInitScript(()=>localStorage.setItem('lenog_session_email','editor@swec.test'));await editor.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());const editPage=await editor.newPage();editPage.on('pageerror',e=>errors.push(e.message));await editPage.goto('http://127.0.0.1:'+server.address().port);await editPage.locator('[data-v="swec-code"]').click();await editPage.waitForFunction(()=>document.getElementById('swec-count').textContent.startsWith('228 of'));
    await editPage.locator('#swec-create').click();await editPage.locator('#swec-input-supplierCode').fill('TEST-NEW');await editPage.locator('#swec-input-entity').selectOption('lsb');await editPage.locator('#swec-input-service').fill('New browser service');await editPage.locator('#swec-input-validUntil').fill('2030-01-01');await editPage.locator('#swec-cancel').click();assert.equal(db.prepare('SELECT count(*) n FROM swec_code_records').get().n,228);
    await editPage.locator('#swec-create').click();await editPage.locator('#swec-input-supplierCode').fill('TEST-NEW');await editPage.locator('#swec-input-entity').selectOption('lsb');await editPage.locator('#swec-input-service').fill('New browser service');await editPage.locator('#swec-input-validUntil').fill('2030-01-01');await editPage.locator('#swec-save').click();await editPage.waitForFunction(()=>!document.getElementById('swec-editor').open&&!document.getElementById('swec-save').disabled);assert.match(await editPage.locator('#swec-count').innerText(),/^229 of/);assert.match(await editPage.locator('.swec-details:visible').innerText(),/Latest Renewal Date\s+—/);
    await editPage.locator('#swec-search').fill('TEST-NEW');await editPage.locator('[data-swec-update]').click();await editPage.locator('#swec-input-validUntil').fill('2031-01-01');await editPage.locator('#swec-save').click();await editPage.waitForFunction(()=>!document.getElementById('swec-editor').open&&!document.getElementById('swec-save').disabled);const today=require('../public/swec-code-model').today(),formatted=today.slice(8,10)+'/'+today.slice(5,7)+'/'+today.slice(0,4);assert.ok((await editPage.locator('.swec-details:visible').innerText()).includes('Latest Renewal Date\n'+formatted));
    await editPage.reload();await editPage.locator('[data-v="swec-code"]').click();await editPage.waitForFunction(()=>document.getElementById('swec-count').textContent.startsWith('229 of'));await editPage.locator('#swec-search').fill('TEST-NEW');await editPage.locator('.swec-toggle').click();assert.ok((await editPage.locator('.swec-details:visible').innerText()).includes(formatted));
    await editPage.locator('[data-swec-update]').click();await editPage.locator('#swec-input-service').fill('Renamed browser service');await editPage.locator('#swec-input-entity').selectOption('lsk');await editPage.locator('#swec-save').click();await editPage.waitForFunction(()=>!document.getElementById('swec-editor').open&&!document.getElementById('swec-save').disabled);const saved=JSON.parse(db.prepare("SELECT data_json FROM swec_code_records WHERE json_extract(data_json,'$.supplierCode')='TEST-NEW'").get().data_json);assert.equal(saved.renewals.length,1);assert.equal(db.prepare("SELECT entity FROM swec_code_records WHERE json_extract(data_json,'$.supplierCode')='TEST-NEW'").get().entity,'lsk');
    await editPage.setViewportSize({width:390,height:844});await editPage.locator('#swec-search').fill('TEST-NEW');await editPage.locator('[data-swec-update]').click();assert.ok(await editPage.locator('#swec-form').evaluate(e=>e.scrollWidth<=e.clientWidth+2));await editPage.locator('#swec-cancel').click();await editor.close();
    const denied=await browser.newContext();await denied.addInitScript(()=>localStorage.setItem('lenog_session_email','denied@swec.test'));await denied.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());const p=await denied.newPage();await p.goto('http://127.0.0.1:'+server.address().port);await p.waitForFunction(()=>!!window.__LENOG_USER__);assert.equal(await p.locator('[data-v="swec-code"]').isVisible(),false);await p.evaluate(()=>nav('swec-code'));assert.equal(await p.locator('#v-swec-code').isVisible(),false);
    // Assignments below are fixtures in this isolated test database only.
    const model=require('../public/swec-code-model'),asOf=model.today(),date=days=>new Date(Date.parse(asOf+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
    const fixtures=[['lsb','Agent',100],['lsb','Agent',-1],['lsb','Dealer',100],['lsk','Agent',10],['lsk','Dealer',null],['sp','Agent',2],['sp','Dealer',100]];
    fixtures.forEach(([entity,moo,days],i)=>{const r={id:'entity-test-'+i,supplierCode:'ENTITY-TEST-'+i,service:'Entity filter verification',moo,applicationStatus:'APPROVED',validUntil:days===null?'':date(days)};db.prepare('INSERT INTO swec_code_records(id,data_json,entity) VALUES(?,?,?)').run(r.id,JSON.stringify(r),entity);});
    await page.reload();await page.locator('[data-v="swec-code"]').click();await page.waitForFunction(()=>document.getElementById('swec-count').textContent.startsWith('236 of'));
    const all=db.prepare('SELECT data_json,entity FROM swec_code_records').all().map(r=>({...JSON.parse(r.data_json),entity:r.entity}));
    assert.equal(await page.locator('#swec-entity').inputValue(),'');
    assert.deepEqual(await page.locator('#swec-entity option').allTextContents(),['All Entities','LSB','LSK','SP']);
    const chart=async entity=>assert.deepEqual(await page.locator('#swec-chart strong').allTextContents(),model.summarize(all.filter(r=>!entity||r.entity===entity)).map(s=>String(s.count)));
    await chart('');
    assert.ok((await page.locator('[data-swec-row] td:nth-child(2)').allTextContents()).includes('Unassigned'));
    for(const entity of ['lsb','lsk','sp']){
      await page.locator('#swec-entity').selectOption(entity);await chart(entity);
      assert.equal(await page.locator('[data-swec-row]').count(),all.filter(r=>r.entity===entity).length);
      assert.ok((await page.locator('[data-swec-row] td:nth-child(2) .ep').allTextContents()).every(text=>text.trim()===entity.toUpperCase()));
    }
    await page.locator('#swec-entity').selectOption('lsb');await page.locator('#swec-moo').selectOption(JSON.stringify('Agent'));
    assert.equal(await page.locator('[data-swec-row]').count(),2);
    await page.locator('#swec-filter').selectOption('valid');assert.equal(await page.locator('[data-swec-row]').count(),1);
    await page.locator('#swec-search').fill('ENTITY-TEST-0');assert.equal(await page.locator('[data-swec-row]').count(),1);
    await page.locator('#swec-search').fill('ENTITY-TEST-1');assert.equal(await page.locator('[data-swec-row]').count(),0);
    await chart('lsb');
    await page.locator('#swec-search').fill('');await page.locator('#swec-filter').selectOption('');await page.locator('#swec-moo').selectOption('');
    await page.locator('#swec-search').fill('ENTITY-TEST-2');assert.equal(await page.locator('[data-swec-row]').count(),1);
    await page.locator('#swec-search').fill('');await page.locator('#swec-filter').selectOption('expired');assert.equal(await page.locator('[data-swec-row]').count(),1);
    const refreshedEntity=page.waitForResponse(r=>r.url().endsWith('/api/swec-code'));await page.locator('#swec-refresh').click();await refreshedEntity;assert.equal(await page.locator('#swec-entity').inputValue(),'lsb');await chart('lsb');
    await page.locator('#swec-reset').click();
    for(const id of ['search','entity','moo','filter'])assert.equal(await page.locator('#swec-'+id).inputValue(),'');
    await chart('');assert.match(await page.locator('#swec-count').innerText(),/^236 of 236/);
    await page.setViewportSize({width:390,height:844});assert.ok(await page.locator('#v-swec-code').evaluate(e=>e.scrollWidth<=e.clientWidth+2));
    assert.deepEqual(errors,[]);console.log('PASS: All Entities, LSB, LSK, SP, combined Entity/MOO/status/search filters, reset, refresh, entity summary cards, database entity persistence, SWEC chart, seven columns, row and keyboard expansion, combined MOO/search/status filters, blank MOO, refresh/reset, missing codes, pagination, reload, mobile layout, Create/Update/Cancel, renewal dates after reload, view-only controls and denied access.');
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

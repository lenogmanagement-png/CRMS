'use strict';
// All browser writes go to an isolated in-memory store, never the CRM database.
const assert=require('node:assert/strict');
const path=require('node:path');
const express=require('express');
const Database=require('better-sqlite3');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');

(async()=>{
  const source=new Database(path.join(__dirname,'../crm.db'),{readonly:true});
  const data=Object.fromEntries(source.prepare('SELECT key,value FROM kv_store').all().map(r=>[r.key,r.value]));
  source.close();
  data.lenog_crm_opps='[]';
  const writes=[];
  const app=express();app.use(express.json({limit:'25mb'}));
  const perms=Object.fromEntries(['clients','contacts','opportunities','proposals','tenders','visits','equipment','admin'].map(k=>[k,{view:true,edit:true}]));
  app.post('/api/auth/login',(req,res)=>res.json({user:{email:'opportunities@example.test',name:'Test editor',perms}}));
  app.get('/api/store',(req,res)=>res.json({data}));
  app.put('/api/store/:key',(req,res)=>{writes.push(req.params.key);data[req.params.key]=req.body.value;res.json({ok:true});});
  app.use('/api',(req,res)=>res.json({}));
  app.use(express.static(path.join(__dirname,'../public')));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  let browser;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
    const context=await browser.newContext();
    await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());
    await context.addInitScript(()=>{
      localStorage.setItem('lenog_session_email','opportunities@example.test');
      localStorage.setItem('lenog_crm_opps',JSON.stringify([{id:'STALE',name:'Stale demo record',eid:'lsb',st:'Proposal',v:99}]));
    });
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.address().port);
    async function checkEmpty(){
      await page.evaluate(()=>nav('opportunities'));
      assert.equal(await page.locator('#opp-tbody').innerText(),'No opportunities recorded.');
      assert.equal(await page.locator('#opp-summary').innerText(),'0 open · RM 0.0M pipeline');
      assert.deepEqual(await page.locator('#opp-stages > div > div:nth-child(2)').allTextContents(),['0','0','0','0','0','0']);
      assert.deepEqual(await page.locator('#opp-stages > div > div:nth-child(3)').allTextContents(),Array(6).fill('RM 0.0M'));
      assert.equal(await page.locator('#v-opportunities .btn-add').isVisible(),true);
      assert.equal(await page.evaluate(()=>OPPS.length),0);
      await page.evaluate(()=>nav('dashboard'));
      assert.equal(await page.locator('#dash-kpis .kc').nth(0).locator('.kv').innerText(),'RM 0.0M');
      assert.equal(await page.locator('#dash-kpis .kc').nth(1).locator('.kv').innerText(),'0');
      assert.doesNotMatch(await page.locator('#dash-entity-bars').innerHTML(),/NaN|Infinity/);
    }
    await checkEmpty();
    await page.reload();await checkEmpty();
    assert.equal(writes.includes('lenog_crm_opps'),false,'empty opportunities must not be seeded');
    delete data.lenog_crm_opps;
    await page.reload();await checkEmpty();
    assert.equal(await page.evaluate(()=>localStorage.getItem('lenog_crm_opps')),null,'missing server collection clears stale browser cache');
    assert.equal(writes.includes('lenog_crm_opps'),false);
    await page.evaluate(()=>nav('opportunities'));
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/store/lenog_crm_opps')&&r.request().method()==='PUT'),page.locator('#v-opportunities .btn-add').click()]);
    assert.equal(await page.locator('#od-edit-mode').isVisible(),true);
    await page.waitForFunction(()=>OPPS.length===1);
    // Use the existing edit form and save workflow on the isolated record.
    await page.locator('#oe-name').fill('Isolated verification opportunity');
    await page.locator('#oe-nxt').fill('Follow up');
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/store/lenog_crm_opps')&&r.request().method()==='PUT'),page.evaluate(()=>saveOppEdit())]);
    await page.waitForFunction(()=>OPPS[0].name==='Isolated verification opportunity');
    await page.reload();
    assert.equal(await page.evaluate(()=>OPPS[0].name),'Isolated verification opportunity');
    page.on('dialog',dialog=>dialog.accept());
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/store/lenog_crm_opps')&&r.request().method()==='PUT'),page.evaluate(()=>{nav('opportunities');openOppDetail(OPPS[0].id);deleteOpp();})]);
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('lenog_crm_opps')).length===0);
    await page.reload();await checkEmpty();
    assert.deepEqual(errors,[]);
    console.log('PASS: empty state, six zero stages, zero pipelines, stale cache replacement, missing collection, no reseeding, reload, New Opportunity, save and delete. All writes isolated.');
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});

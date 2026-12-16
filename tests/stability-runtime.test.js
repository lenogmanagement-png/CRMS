'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const Database = require('better-sqlite3');
const root = path.resolve(__dirname, '..');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function contents(db) {
  return Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name}) => [name,createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM "'+name.replaceAll('"','""')+'" ORDER BY rowid').all())).digest('hex')]));
}

test('isolated CRM access, concurrency, SQLite lock handling, crash and restart regression', {timeout:120000}, async t => {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'lenog-stability-'));
  const source=new Database(path.join(root,'crm.db'),{readonly:true,fileMustExist:true});
  const baseline=contents(source);
  let child, lock, logs='', browser;
  const stop=async(signal='SIGTERM')=>{
    if(!child||child.exitCode!==null||child.signalCode!==null)return;
    const exited=once(child,'exit');child.kill(signal);return exited;
  };
  t.after(async()=>{
    if(lock){try{lock.exec('ROLLBACK');}catch{}lock.close();}
    if(browser)await browser.close();await stop();
    try { assert.equal(source.pragma('integrity_check',{simple:true}),'ok');assert.deepEqual(contents(source),baseline,'every live CRM table remains unchanged'); }
    finally {source.close();fs.rmSync(folder,{recursive:true,force:true});}
  });
  await source.backup(path.join(folder,'crm.db'));
  for(const name of fs.readdirSync(root).filter(n=>n.endsWith('.js')))fs.copyFileSync(path.join(root,name),path.join(folder,name));
  for(const name of ['public','node_modules','swec-reference'])fs.symlinkSync(path.join(root,name),path.join(folder,name),'dir');
  const listener=net.createServer().listen(0,'127.0.0.1');await once(listener,'listening');
  const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  const base='http://127.0.0.1:'+port;
  const users=source.prepare('SELECT * FROM app_users WHERE active=1').all();
  const admin=users.find(u=>JSON.parse(u.perms).admin?.edit);assert.ok(admin);
  const request=(url,options={})=>fetch(base+url,{...options,signal:AbortSignal.timeout(15000)});
  const authed=(url,options={})=>request(url,{...options,headers:{'X-User-Email':admin.email,...options.headers}});
  const login=(email,silent=true)=>request('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,silent})});
  const boot=async()=>{
    logs='';child=spawn(process.execPath,[path.join(folder,'start.js')],{cwd:folder,env:{...process.env,PORT:String(port),CRM_PERSIST:'0',REPLIT_DEPLOYMENT:'',DATABASE_URL:'',CRM_SNAPSHOT_DATABASE_URL:'',CRM_RECOVERY_APPROVED_SHA256:'',CRM_ALLOW_INITIAL_SETUP:'',ADMIN_EMAILS:''},stdio:['ignore','pipe','pipe']});
    child.stdout.on('data',data=>logs+=data);child.stderr.on('data',data=>logs+=data);
    for(let i=0;i<200;i++){
      if(child.exitCode!==null)throw Error('Isolated startup failed: '+logs);
      try{if((await request('/api/ready')).status===200)return;}catch{}
      await delay(25);
    }
    throw Error('Isolated startup timed out: '+logs);
  };
  await boot();
  await t.test('homepage, readiness, static assets, accounts and access guards',async()=>{
    assert.equal((await request('/')).status,200);
    const ready=await(await request('/api/ready')).json();assert.equal(ready.ready,true);assert.equal(ready.database.healthy,true);
    const homepage=await request('/');
    assert.equal(homepage.headers.get('cache-control'),'no-cache');assert.ok(homepage.headers.get('etag'));
    assert.equal((await request('/',{headers:{'If-None-Match':homepage.headers.get('etag')}})).status,304);
    const html=await homepage.text();
    const assets=[...new Set([...html.matchAll(/(?:src|href)="(\/[^"?]+\.(?:js|css)(?:\?[^"]*)?)"/g)].map(m=>m[1]))];
    for(const asset of assets)assert.equal((await request(asset)).status,200,asset);
    for(const filename of ['trading-performance-model.js','trading-po-margin-ui.js','trading-po-margin.css']){
      const asset=assets.find(url=>url.startsWith('/'+filename+'?v='));
      assert.ok(asset,'The homepage must reference a versioned '+filename);
      const response=await request(asset);
      assert.equal(response.headers.get('cache-control'),'no-cache');
      assert.equal(await response.text(),fs.readFileSync(path.join(root,'public',filename),'utf8'));
      const etag=response.headers.get('etag');
      assert.ok(etag,asset);
      assert.equal((await request(asset,{headers:{'If-None-Match':etag,'Cache-Control':'max-age=0'}})).status,304);
    }
    assert.equal((await request('/api/store')).status,401);
    assert.equal((await login('not-authorized@example.invalid')).status,401);
    for(const user of users){const res=await login(user.email);assert.equal(res.status,200);assert.equal((await res.json()).user.active,true);}
    assert.equal((await request('/api/auth/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,409);
    const stored=await(await authed('/api/store')).json();
    for(const row of source.prepare('SELECT key,value FROM kv_store').all()){
      if(row.key===require('../sourcing-quotation').KEY){assert.equal(Object.hasOwn(stored.data,row.key),false,'RFx collection uses its permission-checked API');continue;}
      assert.equal(stored.data[row.key],require('../demo-record-policy').visibleValue(row.key,row.value));
    }
  });
  await t.test('80 rate-limited requests across four user lanes and repeated login/logout',async()=>{
    const times=[];
    // /api/summary needs Tender view access; users without it correctly get 403.
    const lanes=users.filter(u=>JSON.parse(u.perms).tenders?.view);assert.ok(lanes.length);
    for(let round=0;round<20;round++){
      await Promise.all(lanes.map(async user=>{
        const start=performance.now();const r=await request(round%2?'/api/store':'/api/summary',{headers:{'X-User-Email':user.email}});
        assert.equal(r.status,200);await r.json();times.push(performance.now()-start);
      }));await delay(50);
    }
    times.sort((a,b)=>a-b);t.diagnostic(`80 requests, maximum concurrency ${lanes.length}; p95 ${Math.round(times[Math.floor(times.length*.95)])}ms; max ${Math.round(times.at(-1))}ms`);
    for(let round=0;round<3;round++)for(const user of users){
      assert.equal((await login(user.email,false)).status,200);
      assert.equal((await request('/api/auth/logout',{method:'POST',headers:{'X-User-Email':user.email}})).status,200);
    }
    assert.equal((await request('/api/ready')).status,200);
  });
  await t.test('locked SQLite write returns safe 503 then recovers after lock release',async()=>{
    lock=new Database(path.join(folder,'crm.db'),{fileMustExist:true});lock.exec('BEGIN IMMEDIATE');
    const r=await authed('/api/store/lenog_crm_visit_counter',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({value:'901'})});
    assert.equal(r.status,503);assert.equal(r.headers.get('retry-after'),'2');
    const body=await r.json();assert.equal(body.code,'SQLITE_BUSY');assert.equal(JSON.stringify(body).includes('INSERT'),false);
    lock.exec('ROLLBACK');lock.close();lock=null;
    const retry=await authed('/api/store/lenog_crm_visit_counter',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({value:'901'})});assert.equal(retry.status,200);
    assert.equal((await(await authed('/api/store')).json()).data.lenog_crm_visit_counter,'901');
    assert.equal((await request('/api/ready')).status,200);
  });
  await t.test('committed write survives SIGKILL; graceful restart preserves users and records',async()=>{
    await stop('SIGKILL');await boot();
    assert.equal((await(await authed('/api/store')).json()).data.lenog_crm_visit_counter,'901');
    assert.equal((await stop())[0],0);await boot();
    const copy=new Database(path.join(folder,'crm.db'),{readonly:true,fileMustExist:true});
    try{
      assert.equal(copy.pragma('integrity_check',{simple:true}),'ok');
      const after=contents(copy);
      for(const name of Object.keys(baseline).filter(n=>!['kv_store','activity_log','sqlite_sequence'].includes(n)))assert.equal(after[name],baseline[name],name);
    }finally{copy.close();}
    for(const user of users)assert.equal((await login(user.email)).status,200);
  });
  await t.test('clean browser login, navigation, reload, logout, outages and reauthentication',async st=>{
    if(!process.env.PLAYWRIGHT_MODULE)return st.skip('Set PLAYWRIGHT_MODULE to an installed playwright-core module');
    const {chromium}=require(process.env.PLAYWRIGHT_MODULE);
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',headless:true,args:['--no-sandbox']});
    const contexts=await Promise.all(users.map(()=>browser.newContext()));
    try{
      await Promise.all(contexts.map(async(context,i)=>{
        const page=await context.newPage();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
        await page.goto(base,{waitUntil:'networkidle'});await page.locator('#adm-g-email').fill(users[i].email);
        await Promise.all([page.waitForNavigation({waitUntil:'networkidle'}),page.locator('#adm-gate-form button').click()]);
        assert.equal(await page.locator('.adm-gate').count(),0);assert.equal(await page.evaluate(()=>window.__LENOG_SYNC__.ok),true);
        if(i===0){
          const views=await page.locator('.ni[data-v]').evaluateAll(ns=>ns.filter(n=>getComputedStyle(n).display!=='none').map(n=>n.dataset.v));
          for(const view of views){await page.locator('.ni[data-v="'+view+'"]').click();await page.waitForTimeout(100);assert.equal(await page.locator('#v-'+view).isVisible(),true,view);}
          // An authoritative empty store replaces every cached business collection.
          let automaticWrites=0;
          page.on('request',req=>{if(req.url().includes('/api/store/')&&req.method()!=='GET')automaticWrites++;});
          await page.route('**/api/store',route=>route.fulfill({status:200,contentType:'application/json',body:'{"data":{}}'}));
          for(let refresh=0;refresh<2;refresh++){
            await page.reload({waitUntil:'networkidle'});
            assert.deepEqual(await page.evaluate(()=>[CLIENTS.length,CONTACTS.length,OPPS.length,PROPOSALS.length,TENDERS.length,VISITS.length,TDEALS.length]),Array(7).fill(0));
            for(const [view,selector,message] of [['clients','#cli-tbody','No client records available.'],['contacts','#con-tbody','No contact records available.'],['opportunities','#opp-tbody','No opportunities recorded.'],['proposals','#pro-tbody','No proposals available. Create a new proposal to get started.'],['tenders','#ten-tbody','No tenders available.'],['activities','#act-summary','No activities recorded.']]){
              await page.evaluate(v=>nav(v),view);assert.ok((await page.locator(selector).innerText()).includes(message),view);
            }
            await page.evaluate(()=>nav('dashboard'));
            const values=await page.locator('#dash-kpis .kv').allTextContents();
            assert.ok(values.every(v=>/^(RM 0\.0M|0|0%)$/.test(v)),JSON.stringify(values));
          }
          assert.equal(automaticWrites,0,'refreshing empty data never seeds business records');
          await page.unroute('**/api/store');
          await page.route('**/api/store',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"Unavailable"}'}));
          await page.reload({waitUntil:'networkidle'});
          assert.match(await page.locator('#crm-data-error').innerText(),/Unable to load CRM data/);
          assert.equal(await page.evaluate(()=>PROPOSALS.length),0);
          await page.unroute('**/api/store');await page.reload({waitUntil:'networkidle'});
          await page.route('**/api/auth/login',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"Temporary outage"}'}));
          await page.reload({waitUntil:'networkidle'});await page.locator('#adm-g-email').waitFor();
          assert.equal(await page.evaluate(()=>localStorage.getItem('lenog_session_email')),users[i].email);
          assert.match(await page.locator('#adm-g-err').innerText(),/temporarily unavailable/);
          await page.unroute('**/api/auth/login');await page.reload({waitUntil:'networkidle'});
          assert.equal(await page.locator('.adm-gate').count(),0);
          await context.setOffline(true);
          const network=await page.evaluate(async()=>{try{await fetch('/api/store');return false;}catch{return true;}});assert.equal(network,true);
          await context.setOffline(false);await page.reload({waitUntil:'networkidle'});assert.equal(await page.locator('.adm-gate').count(),0);
          // Simulate the server rejecting a saved session. No live account is modified.
          await page.route('**/api/auth/login',route=>route.fulfill({status:401,contentType:'application/json',body:'{"error":"Sign in required"}'}));
          await page.reload({waitUntil:'networkidle'});await page.locator('#adm-g-email').waitFor();
          assert.equal(await page.evaluate(()=>localStorage.getItem('lenog_session_email')),null);await page.unroute('**/api/auth/login');
          await page.locator('#adm-g-email').fill(users[i].email);await Promise.all([page.waitForNavigation({waitUntil:'networkidle'}),page.locator('#adm-gate-form button').click()]);
        }
        await page.reload({waitUntil:'networkidle'});assert.equal(await page.locator('.adm-gate').count(),0);
        await Promise.all([page.waitForNavigation({waitUntil:'networkidle'}),page.evaluate(()=>window.admSignOut())]);
        await page.locator('#adm-g-email').waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('lenog_session_email')),null);
        await page.locator('#adm-g-email').fill(users[i].email);await Promise.all([page.waitForNavigation({waitUntil:'networkidle'}),page.locator('#adm-gate-form button').click()]);
        assert.equal(await page.locator('.adm-gate').count(),0);assert.deepEqual(errors,[]);
      }));
    }finally{await Promise.all(contexts.map(context=>context.close()));}
  });
  assert.equal((await request('/api/ready')).status,200);
  assert.equal(child.exitCode,null);
});

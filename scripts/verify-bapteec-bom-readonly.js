'use strict';
// Verify saved BOM data without uploading, editing, or deleting any records.
// Restart checks use the full server and a disposable SQLite backup.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const net = require('node:net');
const Database = require('better-sqlite3');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const model = require('../public/bapteec-bom-model');
const root = path.resolve(__dirname, '..');
const source = new Database(path.join(root, 'crm.db'), {readonly:true});
const digest = db => Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name}) => [name, createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM "'+name.replace(/"/g,'""')+'" ORDER BY rowid').all())).digest('hex')]));

(async () => {
  const baseline = digest(source);
  const expected = source.prepare('SELECT * FROM bapteec_bom_records ORDER BY rowid').all().map(r => ({id:r.id,...JSON.parse(r.data_json),version:r.version}));
  assert.equal(expected.length, 936);
  const imports = source.prepare('SELECT count(*) n FROM bapteec_bom_imports WHERE length(workbook)>0').get().n;
  const user = source.prepare('SELECT email,perms FROM app_users WHERE active=1').all().find(u => JSON.parse(u.perms).equipment?.view);
  assert.ok(user, 'An existing user with BOM view permission is required');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bom-readonly-'));
  let child, browser;
  const stop = async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited;
    }
  };
  try {
    await source.backup(path.join(folder, 'crm.db'));
    for (const name of fs.readdirSync(root).filter(n => n.endsWith('.js'))) fs.copyFileSync(path.join(root,name),path.join(folder,name));
    for (const name of ['public','node_modules']) fs.symlinkSync(path.join(root,name),path.join(folder,name),'dir');
    const listener = net.createServer().listen(0,'127.0.0.1'); await once(listener,'listening');
    const port = listener.address().port; await new Promise(r => listener.close(r));
    const local = 'http://127.0.0.1:'+port;
    const start = async () => {
      child = spawn(process.execPath,[path.join(folder,'server.js')],{cwd:folder,env:{...process.env,PORT:String(port),ADMIN_EMAILS:''},stdio:['ignore','pipe','pipe']});
      let logs=''; child.stdout.on('data',d=>logs+=d); child.stderr.on('data',d=>logs+=d);
      for(let i=0;i<160;i++) {
        if(child.exitCode!==null) throw new Error(logs);
        try {if((await fetch(local+'/api/health')).ok)return;} catch {}
        await new Promise(r=>setTimeout(r,25));
      }
      throw new Error('Server startup timed out: '+logs);
    };
    browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
    const check = async (base, detailed) => {
      const headers={'X-User-Email':user.email};
      const response=await fetch(base+'/api/bapteec-bom',{headers}); assert.equal(response.status,200);
      assert.deepEqual((await response.json()).records,expected);
      const context=await browser.newContext({viewport:{width:1440,height:1000}});
      await context.addInitScript(email=>localStorage.setItem('lenog_session_email',email),user.email);
      const page=await context.newPage(),errors=[],blocked=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',route=>{
        const req=route.request(),url=new URL(req.url());
        if(url.origin!==new URL(base).origin)return route.abort();
        // Existing silent sign-in reads user permissions and does not log activity.
        if(!['GET','HEAD'].includes(req.method()) && !(url.pathname==='/api/auth/login' && req.postDataJSON()?.silent===true)) {
          blocked.push(req.method()+' '+url.pathname); return route.abort();
        }
        return route.continue();
      });
      const loaded=()=>page.waitForFunction(()=>document.getElementById('bom-count').textContent.startsWith('936 of 936'));
      await page.goto(base); await page.locator('[data-v="bapteec-bom"]').click(); await loaded();
      assert.equal(await page.locator('#bom-explorer').isVisible(),true);
      assert.equal(await page.locator('#bom-records-view').isVisible(),false);
      assert.equal(await page.locator('#bom-explorer details').count(),55);
      if(detailed) {
        for(const field of ['serial','tag','drawing','model','partName','partNo','materials']) {
          const query=expected.find(r=>r[field]) [field];
          await page.locator('#bom-search').fill(query.toLowerCase());
          const matching=model.select(expected,query),groups=model.equipment(expected,matching);
          assert.deepEqual(await page.locator('#bom-explorer details').evaluateAll(nodes=>nodes.map(n=>n.dataset.bomEquipment)),groups.map(g=>g.key));
          for(let i=0;i<groups.length;i++) {
            const card=page.locator('#bom-explorer details').nth(i);
            await card.locator('summary').click();
            await page.waitForFunction(id=>document.getElementById(id).children.length>0,'bom-equipment-components-'+i);
            assert.deepEqual(await card.locator('[data-bom-component-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.bomComponentId)),groups[i].records.map(r=>r.id));
            assert.equal(await card.locator('.bom-match').count(),groups[i].matching);
            await card.locator('summary').click();
          }
        }
        await page.locator('#bom-reset').click();
        const button=page.locator('[data-bom-component="Body"]');await button.focus();await page.keyboard.press('Enter');
        assert.equal(await page.locator('#bom-filter-partName').inputValue(),'Body');
        assert.equal(await page.locator('#bom-explorer details').count(),55);
        assert.equal(await page.locator('#bom-stats strong').first().innerText(),'55');
        const card=page.locator('#bom-explorer details').first();await card.locator('summary').focus();await page.keyboard.press('Enter');
        await page.waitForFunction(()=>document.querySelector('#bom-explorer details tbody'));
        assert.equal(await card.locator('tbody tr').count(),expected.filter(r=>model.normalize(r.serial)===model.normalize(expected[0].serial)).length);
        const refresh=page.waitForResponse(r=>r.url().endsWith('/api/bapteec-bom/imports'));
        await page.locator('#bom-refresh').click();await refresh;
        await page.waitForFunction(()=>document.querySelector('#bom-explorer details').open);
        await page.locator('#bom-explorer [data-bom-history]').first().click();
        await page.waitForFunction(()=>document.getElementById('bom-history-content').textContent.includes('v1'));await page.locator('#bom-history-close').click();
        await page.locator('#bom-explorer [data-bom-edit]').first().click();assert.equal(await page.locator('#bom-editor').evaluate(e=>e.open),true);await page.locator('#bom-editor-cancel').click();
        await page.locator('#bom-view-records').click();assert.equal(await page.locator('#bom-rows tr').count(),50);
        assert.match(await page.locator('#bom-count').innerText(),/^55 of 936/);
        await page.locator('#bom-view-explorer').click();await page.locator('#bom-component-clear').click();
        await page.locator('#bom-search').fill('no-such-bom-component');assert.equal(await page.locator('#bom-explorer details').count(),0);assert.match(await page.locator('#bom-explorer').innerText(),/No equipment matches/);
        await page.locator('#bom-reset').click();
        for(const width of [1440,390]) {
          await page.setViewportSize({width,height:1000});
          const first=page.locator('#bom-explorer details').first();if(!await first.evaluate(e=>e.open))await first.locator('summary').click();
          assert.equal(await first.isVisible(),true);
          assert.equal(await page.locator('#bom-explorer').evaluate(e=>e.getBoundingClientRect().right<=window.innerWidth),true);
          for(const selector of ['#bom-stats','#bom-chart','#bom-explorer'])assert.equal(await page.locator(selector).evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,selector+' fits viewport');
          await first.scrollIntoViewIfNeeded();
          await page.screenshot({path:'/tmp/bom-explorer-'+width+'.png',fullPage:true});
        }
        await page.setViewportSize({width:1440,height:1000});
        console.log('PASS Explorer: all seven search fields; every matching equipment has its full BOM; chart and keyboard selection; shared view filters; expansion survives Refresh; history/Edit dialogs; desktop/mobile.');
      }
      await page.locator('#bom-view-records').click();
      assert.deepEqual(await page.locator('#bom-stats strong').allTextContents(),['936','55','9','18']);
      for(const selector of ['#bom-stats','#bom-chart','#bom-rows','#bom-filters'])assert.equal(await page.locator(selector).isVisible(),true);
      assert.equal(await page.locator('#bom-chart .bom-bar-row').count(),21);
      assert.equal(await page.locator('#bom-chart b').evaluateAll(nodes=>nodes.reduce((n,e)=>n+Number(e.textContent),0)),936);
      assert.equal(await page.locator('#bom-imports tr').count(),imports);
      if(detailed) {
        const seen=[];
        for(let i=0;i<19;i++) {
          seen.push(...await page.locator('[data-bom-history]').evaluateAll(nodes=>nodes.map(e=>e.dataset.bomHistory)));
          if(i<18)await page.locator('#bom-next').click();
        }
        assert.deepEqual(seen,expected.map(r=>r.id));
        for(const field of ['serial','drawing','tag','model','partName','materials']) {
          const values=[...new Set(expected.map(r=>r[field]))].sort();
          assert.deepEqual(await page.locator('#bom-filter-'+field+' option').evaluateAll(nodes=>nodes.slice(1).map(n=>n.value)),values.map(v=>v||'__blank__'));
          for(const value of values) {
            await page.locator('#bom-filter-'+field).selectOption(value||'__blank__');
            assert.equal(await page.locator('#bom-stats strong').first().innerText(),String(expected.filter(r=>r[field]===value).length));
          }
          await page.locator('#bom-reset').click();
        }
        await page.locator('#bom-filter-serial').selectOption(expected[0].serial);
        await page.locator('#bom-filter-partName').selectOption(expected[0].partName);
        await page.locator('#bom-search').fill(expected[0].partNo);
        const matching=expected.filter(r=>r.serial===expected[0].serial&&r.partName===expected[0].partName&&Object.values(r).some(v=>String(v).toLowerCase().includes(expected[0].partNo.toLowerCase())));
        assert.equal(await page.locator('#bom-stats strong').first().innerText(),String(matching.length));
        await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/bapteec-bom/imports')),page.locator('#bom-refresh').click()]);
        assert.equal(await page.locator('#bom-filter-serial').inputValue(),expected[0].serial);
        assert.equal(await page.locator('#bom-stats strong').first().innerText(),String(matching.length));
        await page.locator('#bom-reset').click();
        await page.locator('#bom-search').fill('no-such-bom-component'); assert.match(await page.locator('#bom-rows').innerText(),/No records match/);
        await page.locator('#bom-reset').click();
        await page.locator('[data-bom-history]').first().click();
        await page.waitForFunction(()=>document.getElementById('bom-history-content').textContent.includes('v1'));
        await page.locator('#bom-history-close').click();
        const refresh=page.waitForResponse(r=>r.url().endsWith('/api/bapteec-bom'));
        await page.evaluate(()=>window.dispatchEvent(new Event('focus'))); await refresh;
      }
      await page.reload(); await page.locator('[data-v="bapteec-bom"]').click(); await loaded(); await page.locator('#bom-view-records').click();
      assert.deepEqual(await page.locator('#bom-stats strong').allTextContents(),['936','55','9','18']);
      assert.deepEqual(errors,[]); assert.deepEqual(blocked,[]);
      await context.close();
      console.log('PASS '+base+': saved records, visible KPIs/chart/table/filters, history, reload'+(detailed?', all 19 pages, every filter value, combined search, Refresh, focus refresh':''));
    };
    await check(process.env.CRM_DEV_URL||'http://127.0.0.1:5000',true);
    if(process.env.REPLIT_DEV_DOMAIN)await check('https://'+process.env.REPLIT_DEV_DOMAIN,false);
    await start(); await check(local,false); await stop();
    await start(); await check(local,false); await stop();
    const restarted=new Database(path.join(folder,'crm.db'),{readonly:true});
    try {assert.deepEqual(digest(restarted),baseline);} finally {restarted.close();}
    assert.equal(source.pragma('integrity_check',{simple:true}),'ok');
    assert.deepEqual(digest(source),baseline);
    console.log('PASS: full application restart on unchanged snapshot; every source and snapshot table hash unchanged; SQLite integrity ok. No uploads or record writes.');
  } finally {
    await stop(); if(browser)await browser.close();
    fs.rmSync(folder,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>source.close());

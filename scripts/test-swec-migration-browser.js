'use strict';
// Browser check of the SWEC migration review panel on an isolated in-memory database.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3'),path=require('node:path');
const source=require('../swec-reference/records.json');
(async()=>{
  const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
  try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run('editor@mig.test','editor',JSON.stringify({equipment:{view:true,edit:true},admin:{view:false,edit:false}}),1,'x','x');
  require('../swec-code')(app,db,admin);for(const r of source.records)db.prepare('INSERT INTO swec_code_records(id,data_json) VALUES(?,?)').run(r.id,JSON.stringify(r));
  app.get('/api/store',(req,res)=>res.json({data:{}}));app.use(express.static(path.join(__dirname,'../public')));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));let browser;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:1440,height:1000}});
    await context.addInitScript(email=>localStorage.setItem('lenog_session_email',email),'editor@mig.test');
    await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('[data-v="swec-code"]').click();
    await page.waitForFunction(()=>document.getElementById('swec-migration-cards').children.length>0,null,{timeout:20000});
    assert.match(await page.locator('#swec-migration-intro').textContent(),/nothing has been saved/);
    assert.match(await page.locator('#swec-migration-lists').textContent(),/Not Active \(22\)/);
    assert.ok(await page.locator('#swec-migration-apply').isDisabled());
    if(process.env.SHOT)await page.locator('#swec-migration').screenshot({path:process.env.SHOT});
    await page.locator('#swec-migration-approve').check();await page.locator('#swec-migration-apply').click();
    await page.waitForFunction(()=>/Loaded/.test(document.getElementById('swec-migration-intro').textContent),null,{timeout:20000});
    await page.waitForFunction(()=>document.getElementById('swec-count').textContent.includes('of 473'),null,{timeout:20000});
    if(process.env.SHOT2)await page.screenshot({path:process.env.SHOT2,fullPage:false});
    assert.deepEqual(errors,[]);console.log('SWEC migration browser check passed');
  }finally{if(browser)await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});

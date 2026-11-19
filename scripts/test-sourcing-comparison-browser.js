'use strict';
// Uses only an in-memory database and a random local port.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const assert=require('node:assert/strict'),path=require('node:path'),express=require('express'),Database=require('better-sqlite3');
const install=require('../sourcing-quotation');
(async()=>{
 const db=new Database(':memory:'),app=express();app.use(express.json());
 db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
 const previous=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';
 let admin;try{admin=require('../admin')(app,db);}finally{if(previous===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=previous;}
 for(const [name,edit]of [['editor',true],['viewer',false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@comparison.test',name,JSON.stringify({sourcing_quotation_performance:{view:true,edit}}),1,'before','before');
 install(app,db,admin);app.use(express.static(path.join(__dirname,'../public')));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:'/repl/tools/bin/chromium',args:['--no-sandbox']});
  const context=await browser.newContext();await context.addInitScript(()=>{localStorage.setItem('lenog_session_email','editor@comparison.test');sessionStorage.setItem('lenog_sq_view','submission');});
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const base='http://127.0.0.1:'+server.address().port;
  await page.goto(base);await page.locator('[data-v="sourcing-quotation-performance"]').click();
  await page.waitForFunction(()=>document.getElementById('sq-coverage').textContent.includes('missing or empty'));
  async function upload(dataset,file){
   await page.locator('#sq-upload-'+dataset).click();
   await page.locator('#sq-file').setInputFiles(path.join(__dirname,'../attached_assets',file));
   await page.waitForFunction(()=>document.getElementById('sq-import-message').textContent.includes('Preview ready'));
   await page.locator('#sq-confirm').click();await page.waitForFunction(()=>!document.getElementById('sq-import-dialog').open);
   await page.waitForFunction(()=>document.getElementById('sq-message').textContent.includes('Import completed'));
  }
  const sourcing='Executive_Dashboard_RFx_Sourcing_All_2026-11-18_152158_1795073808088.xlsx',submission='Executive_Dashboard_Total_RFx_Submission_2026-11-18_152205_1795073899666.xlsx';
  await upload('sourcing',sourcing);
  assert.deepEqual(await page.locator('#sq-completion-kpis strong').allTextContents(),['70','0','0','0.0%','70']);
  await upload('submission',submission);
  assert.deepEqual(await page.locator('#sq-completion-kpis strong').allTextContents(),['70','68','2','97.1%','0']);
  assert.equal(await page.locator('#sq-pic-chart').isVisible(),true);
  assert.equal(await page.locator('#sq-pic-table').isVisible(),true);
  assert.match(await page.locator('#sq-pic-note').innerText(),/Sourcing Completion Rate/);
  for(const [category,total] of [['not_completed',81],['in_progress',56],['not_submitted',2]]){
   const buttons=page.locator('[data-sq-outstanding-category="'+category+'"]');
   assert.equal((await buttons.allTextContents()).reduce((sum,v)=>sum+Number(v),0),total);
   for(let n=0;n<await buttons.count();n++){
    const button=buttons.nth(n),count=Number(await button.innerText());
    if(!count)continue;
    await button.click();
    assert.equal(await page.locator('#sq-outstanding-table tbody tr').count(),Math.min(count,50));
    assert.match(await page.locator('#sq-outstanding-selection').innerText(),new RegExp(count+' records'));
    break;
   }
  }
  assert.match(await page.locator('#sq-monthly-table').innerText(),/2026/);
  assert.equal(await page.locator('#sq-monthly-table tfoot td').first().innerText(),'70');
  assert.equal(await page.locator('#sq-pic-comparison').isVisible(),true);
  await page.locator('#sq-asof').fill('2026-11-18');
  await page.locator('#sq-asof').dispatchEvent('change');
  assert.equal(await page.locator('#sq-ageing-table tbody tr').count(),2);
  assert.equal(await page.locator('#sq-ageing-counts dd').first().innerText(),'2');
  assert.equal(await page.locator('#sq-ytd-summary b').first().innerText(),'70');
  await page.locator('#sq-asof').fill('2026-12-18');
  await page.locator('#sq-asof').dispatchEvent('change');
  assert.equal(await page.locator('#sq-ageing-counts dd').nth(3).innerText(),'2');
  assert.equal(await page.locator('#sq-completion-table tbody tr').count(),2);
  assert.match(await page.locator('#sq-completion-table').innerText(),/QT-2611_3280/);
  assert.match(await page.locator('#sq-completion-table').innerText(),/QT-2611_3266/);
  await page.locator('[data-sq-completion="submitted"]').click();
  assert.equal(await page.locator('#sq-completion-table tbody tr').count(),50);
  await page.locator('#sq-completion-next').click();assert.equal(await page.locator('#sq-completion-table tbody tr').count(),18);
  await page.locator('#sq-status').selectOption('Not Completed');assert.equal(await page.locator('#sq-completion-kpis strong').first().innerText(),'0');
  await page.locator('#sq-reset').click();
  await upload('submission',submission);assert.equal(install.read(db).records.length,207);
  await page.reload();await page.locator('[data-v="sourcing-quotation-performance"]').click();
  await page.waitForFunction(()=>document.querySelector('#sq-completion-kpis strong').textContent==='70');
  await page.setViewportSize({width:600,height:900});assert.equal(await page.locator('#sq-workspace').evaluate(e=>e.scrollWidth<=e.clientWidth+2),true);
  const viewer=await browser.newContext();await viewer.addInitScript(()=>localStorage.setItem('lenog_session_email','viewer@comparison.test'));await viewer.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());
  const p=await viewer.newPage();await p.goto(base);await p.locator('[data-v="sourcing-quotation-performance"]').click();await p.waitForFunction(()=>document.querySelector('#sq-completion-kpis strong').textContent==='70');
  assert.equal(await p.locator('#sq-upload-sourcing').isDisabled(),true);assert.equal(await p.locator('#sq-upload-submission').isDisabled(),true);
  assert.deepEqual(errors,[]);console.log('Comparison browser checks passed: imports, missing matches, 70/68/2, cards, pagination, status filters, reimport, reload, mobile, view-only permissions.');
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
// Uses only an in-memory database and a random local port.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const assert=require('node:assert/strict'),path=require('node:path'),express=require('express'),Database=require('better-sqlite3');
const install=require('../sourcing-quotation');
const model=require('../public/sourcing-quotation-model');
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
   await page.locator('#sq-upload-'+dataset).click();await page.locator('#sq-upload-entity').selectOption('lsb');
   await page.locator('#sq-file').setInputFiles(path.join(__dirname,'../attached_assets',file));
   await page.waitForFunction(()=>document.getElementById('sq-import-message').textContent.includes('Preview ready'));
   await page.locator('#sq-confirm').click();await page.waitForFunction(()=>!document.getElementById('sq-import-dialog').open);
   await page.waitForFunction(()=>document.getElementById('sq-message').textContent.includes('Import completed'));
  }
  const sourcing='Executive_Dashboard_RFx_Sourcing_All_2026-11-18_152158_1795073808088.xlsx',submission='Executive_Dashboard_Total_RFx_Submission_2026-11-18_152205_1795073899666.xlsx';
  await upload('sourcing',sourcing);
  assert.deepEqual(await page.locator('#sq-completion-kpis strong').allTextContents(),['70','0','0.0%','0','70','0']);
  await upload('submission',submission);
  assert.deepEqual(await page.locator('#sq-completion-kpis strong').allTextContents(),['70','68','97.1%','2','0','0']);
  assert.equal(await page.locator('#sq-pic-chart').isVisible(),true);
  await page.locator('#sq-pic-fold > summary').click();
  await page.locator('#sq-more').click();
  assert.equal(await page.locator('#sq-pic-table').isVisible(),true);
  assert.match(await page.locator('#sq-pic-note').innerText(),/Sourcing Completion Rate/);
   assert.equal(await page.locator('#sq-outstanding-panel').count(),0);
   let checkedZero=false,checkedPagination=false;
   async function checkPicCounts(view,metric,filter={}){
    const state=install.read(db),records=view==='submission'?state.records:state.sourcingRecords;
    const filtered=model.select(records,{view,...filter}),today=model.today();
    const buttons=page.locator('#sq-pic-table [data-sq-pic-count="'+metric+'"]');
    let total=0;
    for(let n=0;n<await buttons.count();n++){
     const button=buttons.nth(n),pic=await button.getAttribute('data-sq-pic'),count=Number(await button.innerText());
     const expected=filtered.filter(row=>(row.pic||'')===pic).filter(row=>metric==='total'||(metric==='open'?model.isOpen(row,view):metric==='overdue'?model.isOpen(row,view)&&row.due_date&&model.days(row.due_date,today)<0:row.status===metric.slice(7)));
     assert.equal(count,expected.length);total+=count;
     await button.click();
     assert.equal(await page.locator('#sq-pic-details').isVisible(),true);
     assert.match(await page.locator('#sq-pic-selection').innerText(),new RegExp(' · '+count+' records under'));
     const actual=[];
     do{
      const visible=await page.locator('#sq-pic-detail-table [data-sq-detail]').allTextContents();
      actual.push(...visible);
      if(await page.locator('#sq-pic-detail-next').isDisabled())break;
      checkedPagination=true;
      await page.locator('#sq-pic-detail-next').click();
     }while(true);
     assert.deepEqual(actual,expected.map(row=>row.quotation_no));
     assert.equal(await page.locator('#sq-pic-detail-next').isDisabled(),true);
     if(count>50){
      await page.locator('#sq-pic-detail-prev').click();
      assert.deepEqual(await page.locator('#sq-pic-detail-table [data-sq-detail]').allTextContents(),expected.slice(Math.max(0,(Math.ceil(count/50)-2)*50),Math.max(0,(Math.ceil(count/50)-2)*50)+50).map(row=>row.quotation_no));
     }
     if(!count){
      checkedZero=true;
      assert.match(await page.locator('#sq-pic-detail-table').innerText(),/No quotations for this PIC/);
      assert.equal(await page.locator('#sq-pic-detail-prev').isDisabled(),true);
      assert.equal(await page.locator('#sq-pic-detail-pages').innerText(),'0 records');
     }
    }
    return total;
   }
   for(const [metric,total] of [['status:Not Completed',81],['status:In Progress',56],['total',207]]){
    assert.equal(await checkPicCounts('sourcing',metric),total);
   }
   for(const metric of ['status:Completed','open','overdue'])await checkPicCounts('sourcing',metric);
   await page.locator('#sq-view').selectOption('submission');
   assert.equal(await page.locator('#sq-pic-details').isVisible(),false);
   assert.match(await page.locator('#sq-pic-note').innerText(),/Submission Rate/);
   for(const metric of ['status:Not Submitted','total','status:Submitted','status:In Progress','status:Pending','open','overdue'])await checkPicCounts('submission',metric);
   await page.locator('#sq-status').selectOption('Not Submitted');
   assert.equal(await page.locator('#sq-pic-details').isVisible(),false);
   await checkPicCounts('submission','status:Not Submitted',{status:'Not Submitted'});
   await page.locator('#sq-reset').click();
   assert.equal(await page.locator('#sq-pic-details').isVisible(),false);
   await page.locator('#sq-view').selectOption('sourcing');
   assert.equal(await page.locator('#sq-pic-details').isVisible(),false);
   await checkPicCounts('sourcing','status:Not Completed');
   await page.locator('#sq-search').fill('QT-2611_3280');
   assert.equal(await page.locator('#sq-pic-details').isVisible(),false);
   await checkPicCounts('sourcing','total',{search:'QT-2611_3280'});
   await page.locator('#sq-reset').click();
   await page.locator('#sq-view').selectOption('comparison');
   assert.equal(await page.locator('#sq-pic-details').isVisible(),false);
   assert.equal(checkedPagination,true);
   assert.equal(checkedZero,true);
  await page.locator('details:has(#sq-monthly-table) > summary').click();
  await page.locator('details:has(#sq-asof) > summary').click();
  await page.locator('[data-sq-completion=not_submitted]').click();
  assert.match(await page.locator('#sq-monthly-table').innerText(),/2026/);
  assert.equal(await page.locator('#sq-monthly-table tfoot td').first().innerText(),'70');
  assert.equal(await page.locator('#sq-pic-comparison').count(),0);
  assert.equal(await page.getByRole('heading',{name:'PIC sourcing & submission comparison',exact:true}).count(),0);
  assert.equal(await page.getByRole('heading',{name:'Outstanding ageing',exact:true}).count(),0);
  assert.equal(await page.locator('#sq-ageing-counts, #sq-ageing-table, #sq-ageing-pages, #sq-ageing-prev, #sq-ageing-next').count(),0);
  assert.match(await page.locator('#sq-asof-note').innerText(),/Changes ageing and YTD cutoff only/);
  await page.locator('#sq-asof').fill('2026-11-18');
  await page.locator('#sq-asof').dispatchEvent('change');
  assert.equal(await page.locator('#sq-ytd-summary b').first().innerText(),'70');
  await page.locator('#sq-asof').fill('2026-12-18');
  await page.locator('#sq-asof').dispatchEvent('change');
  assert.equal(await page.locator('#sq-ytd-summary b').first().innerText(),'70');
  assert.match(await page.locator('#sq-ytd-note').innerText(),new RegExp(model.displayDate('2026-12-18').replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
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
   assert.deepEqual(errors,[]);console.log('Comparison browser checks passed: imports, missing matches, 70/68/2, cards, exact PIC count drilldowns in all three views, zero counts, pagination, status filters, reimport, reload, mobile, view-only permissions.');
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

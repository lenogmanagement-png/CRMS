'use strict';
// All imports use an isolated database. No working CRM records are changed.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3'),path=require('node:path'),fs=require('node:fs'),ExcelJS=require('exceljs');
const headers=['Supplier Code','Entity','Service','MOO','Application Status','Valid Until','Remarks'];
(async()=>{
  const db=new Database(':memory:'),app=express();app.use(express.json({limit:'25mb'}));db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
  try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [name,edit]of [['editor',true],['viewer',false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@import-browser.test',name,JSON.stringify({equipment:{view:true,edit},admin:{view:false,edit:false}}),1,'before','before');
  require('../swec-code')(app,db,admin);app.get('/api/store',(req,res)=>res.json({data:{}}));app.use(express.static(path.join(__dirname,'../public')));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));let browser;
  const records=()=>db.prepare('SELECT * FROM swec_code_records ORDER BY rowid').all(),originals=records(),original=JSON.parse(originals[0].data_json);
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
    async function contextFor(name){
      const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
      await context.addInitScript(email=>localStorage.setItem('lenog_session_email',email),name+'@import-browser.test');
      await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>{
        if(route.request().url().includes('/xlsx/')&&process.env.XLSX_BROWSER_SCRIPT)return route.fulfill({path:process.env.XLSX_BROWSER_SCRIPT,contentType:'application/javascript'});
        if(route.request().url().includes('/xlsx/'))return route.continue();
        return route.abort();
      });return context;
    }
    const context=await contextFor('editor'),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('[data-v="swec-code"]').click();await page.waitForFunction(()=>document.getElementById('swec-count').textContent.startsWith('228 of'));
    assert.deepEqual(await page.locator('#v-swec-code > section > h3').allTextContents(),['SWEC Masterlist migration – review','SWEC Code Status','SWEC Code Register','Import SWEC Code Data']);
    assert.equal(await page.locator('#v-swec-code > .ph button').count(),1);
    assert.ok(await page.evaluate(()=>document.getElementById('swec-import-card').getBoundingClientRect().top>document.getElementById('swec-next').getBoundingClientRect().bottom));
    const templateDownload=page.waitForEvent('download');await page.locator('#swec-import-template').click();const template=await templateDownload;
    const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(fs.readFileSync(await template.path()));assert.deepEqual(workbook.getWorksheet('SWEC Code Data').getRow(1).values.slice(1),headers);
    const sheet=workbook.getWorksheet('SWEC Code Data');
    sheet.addRows([[original.supplierCode,'LSB','Do not overwrite','Agent','APPROVED','2032-01-01','Keep old record'],['BROWSER-IMPORT','LSB','Imported service','Agent','APPROVED','2032-01-01','Imported remarks'],['browser-import','SP','Repeated','','','',''],['=BAD','OTHER','<img src=x onerror=alert(1)>','','','',''],['BAD-DATE','SP','Service','','','2030-02-30','']]);
    const buffer=Buffer.from(await workbook.xlsx.writeBuffer());
    async function upload(name,buffer,mimeType='application/octet-stream'){
      await page.locator('#swec-import-file').setInputFiles({name,mimeType,buffer});
      await page.waitForFunction(()=>document.getElementById('swec-import-status').textContent.startsWith('Validation complete.'));
    }
    await upload('SWEC.xlsx',buffer);
    assert.deepEqual(records(),originals);assert.equal(await page.locator('#swec-import-policy').inputValue(),'skip');assert.equal(await page.locator('#swec-import-confirm').isDisabled(),true);
    assert.equal(await page.locator('[data-swec-import-kind="invalid"]').count(),2);assert.equal(await page.locator('#swec-import-rows img').count(),0);
    const reportEvent=page.waitForEvent('download');await page.locator('#swec-import-errors').click();const report=fs.readFileSync(await (await reportEvent).path(),'utf8');assert.match(report,/Validation Message/);assert.match(report,/'=BAD/);
    async function confirm(){await page.locator('#swec-import-approved').check();await page.locator('#swec-import-confirm').click();await page.waitForFunction(()=>!document.getElementById('swec-import-result').hidden);}
    await confirm();assert.match(await page.locator('#swec-import-result').innerText(),/Created: 1 · Updated: 0 · Skipped: 2 · Failed: 2/);assert.deepEqual(records().slice(0,228),originals);
    await page.waitForFunction(()=>document.getElementById('swec-count').textContent.startsWith('229 of'));
    await page.locator('#swec-entity').selectOption('lsb');await page.locator('#swec-moo').selectOption(JSON.stringify('Agent'));await page.locator('#swec-filter').selectOption('valid');await page.locator('#swec-search').fill('Imported service');assert.equal(await page.locator('[data-swec-row]').count(),1);assert.deepEqual(await page.locator('#swec-chart strong').allTextContents(),['1','0','0','0','0']);
    await page.locator('#swec-reset').click();
    // Exercise a real legacy .xls file through the same reader and preview.
    const xls=Buffer.from(await page.evaluate(headers=>{const w=XLSX.utils.book_new();XLSX.utils.book_append_sheet(w,XLSX.utils.aoa_to_sheet([headers,['BROWSER-XLS','LSK','Legacy Excel service','Dealer','APPROVED','2032-01-01','Legacy format']]),'SWEC Code Data');return Array.from(new Uint8Array(XLSX.write(w,{type:'array',bookType:'biff8'})));},headers));
    await upload('SWEC.xls',xls);const beforeCancel=records();await page.locator('#swec-import-cancel').click();await page.waitForFunction(()=>document.getElementById('swec-import-status').textContent.includes('Import cancelled'));assert.deepEqual(records(),beforeCancel);assert.equal(await page.locator('#swec-import-preview').isVisible(),false);
    await upload('SWEC.xls',xls);await confirm();assert.match(await page.locator('#swec-import-result').innerText(),/Created: 1/);assert.equal(records().at(-1).entity,'lsk');
    const csv=Buffer.from(headers.join(',')+'\r\n'+[original.supplierCode,'SP','Updated from CSV','Dealer','PENDING','2033-01-01','CSV note'].join(','));
    await upload('SWEC.csv',csv,'text/csv');assert.equal(await page.locator('#swec-import-policy').inputValue(),'skip');assert.equal(records()[0].data_json,originals[0].data_json);
    await page.locator('#swec-import-policy').selectOption('update');assert.equal(await page.locator('#swec-import-confirm').isDisabled(),true);assert.match(await page.locator('#swec-import-rows').innerText(),/Will update existing/);
    await confirm();assert.match(await page.locator('#swec-import-result').innerText(),/Created: 0 · Updated: 1/);const updated=records()[0],document=JSON.parse(updated.data_json);assert.equal(updated.entity,'sp');assert.equal(document.service,'Updated from CSV');assert.equal(document.manufacturer,original.manufacturer);assert.equal(document.renewals.length,1);
    // A lost response can be retried with the same token without creating twice.
    const retryCSV=Buffer.from(headers.join(',')+'\nRETRY-ONE,SP,Retry service,Agent,APPROVED,2032-01-01,Retry');
    await upload('retry.csv',retryCSV,'text/csv');
    await page.route('**/api/swec-code/import/confirm',async route=>{await route.fetch();await route.abort();});
    await page.locator('#swec-import-approved').check();await page.locator('#swec-import-confirm').click();await page.waitForFunction(()=>document.getElementById('swec-import-status').textContent.includes('retry safely'));
    assert.equal(records().filter(r=>JSON.parse(r.data_json).supplierCode==='RETRY-ONE').length,1);await page.unroute('**/api/swec-code/import/confirm');await confirm();assert.equal(records().filter(r=>JSON.parse(r.data_json).supplierCode==='RETRY-ONE').length,1);
    // Drag-and-drop shares validation and still requires confirmation.
    await page.evaluate(()=>{const transfer=new DataTransfer();transfer.items.add(new File(['Supplier Code,Entity,Service\nDROP-CANCEL,LSB,Drop service'],'drop.csv',{type:'text/csv'}));document.getElementById('swec-import-drop').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:transfer}));});
    await page.waitForFunction(()=>!document.getElementById('swec-import-preview').hidden);const beforeDropCancel=records();
    await page.setViewportSize({width:390,height:844});assert.ok(await page.locator('#v-swec-code').evaluate(e=>e.scrollWidth<=e.clientWidth+2));await page.locator('#swec-import-card').screenshot({path:'/tmp/swec-import-mobile.png'});
    await page.locator('#swec-import-cancel').click();await page.waitForFunction(()=>document.getElementById('swec-import-preview').hidden);assert.deepEqual(records(),beforeDropCancel);
    await page.setViewportSize({width:1440,height:1000});await page.locator('#swec-import-card').screenshot({path:'/tmp/swec-import-desktop.png'});
    await page.reload();await page.locator('[data-v="swec-code"]').click();await page.waitForFunction(()=>document.getElementById('swec-count').textContent.startsWith('231 of'));
    const viewer=await contextFor('viewer'),viewPage=await viewer.newPage();await viewPage.goto('http://127.0.0.1:'+server.address().port);await viewPage.locator('[data-v="swec-code"]').click();assert.equal(await viewPage.locator('#swec-import-browse').isDisabled(),true);assert.match(await viewPage.locator('#swec-import-access').innerText(),/Edit access/);
    assert.deepEqual(errors,[]);
    console.log('PASS: bottom placement, template, XLSX/XLS/CSV, drag/drop, preview without writes, invalid rows, error report, default Skip, explicit Update, Cancel, retry safety, shared register filters/cards, reload, permissions and mobile layout. All imports isolated.');
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

'use strict';
// Optional browser verification; imports use an isolated database.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const root=path.resolve(__dirname,'..');
(async()=>{
  const db=new Database(':memory:');db.exec(fs.readFileSync(path.join(root,'server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const app=express();app.use(express.json({limit:'25mb'}));const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
  try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [email,edit]of [['editor@example.com',true],['viewer@example.com',false]])db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view:true,edit},admin:{view:false,edit:false}}),1,'before','before');
  require('../customer-po')(app,db,admin);require('../supplier-po')(app,db,admin);require('../trading-po-margin')(app,db,admin);
  app.get('/api/store',(req,res)=>res.json({data:{}}));app.use(express.static(path.join(root,'public')));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const base='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
    const context=await browser.newContext({acceptDownloads:true});await context.addInitScript(()=>localStorage.setItem('lenog_session_email','editor@example.com'));
    const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
    const chart=await fetch('https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.0/chart.umd.min.js').then(response=>{assert.ok(response.ok);return response.text();});
    const xlsx=await fetch('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js').then(response=>{assert.ok(response.ok);return response.text();});
    await page.route('**/*',route=>{
      const url=route.request().url();if(url.includes('chart.umd.min.js'))return route.fulfill({contentType:'application/javascript',body:chart});
      if(url.includes('xlsx.full.min.js'))return route.fulfill({contentType:'application/javascript',body:xlsx});
      if(!url.startsWith(base))return route.abort();
      // No other module may receive writes during this browser check.
      if(!['GET','HEAD'].includes(route.request().method())&&!url.includes('/api/supplier-pos')&&!url.includes('/api/auth/login'))return route.fulfill({contentType:'application/json',body:'{"ok":true}'});
      return route.continue();
    });
    await page.goto(base);await page.locator('#nav-trading').click();
    assert.equal(await page.evaluate(()=>document.getElementById('t-po-upload').nextElementSibling.id),'t-spo-upload');
    const protectedBefore=['kv_store','tenders','trading_deals','customer_po_records','customer_po_imports','customer_po_revisions','app_users'].map(name=>db.prepare('SELECT * FROM '+name).all());
    const original=fs.readFileSync(path.join(root,'trading-po-reference/Supplier PO Listing_2026-10-09-00-37-20.xlsx'));
    await page.locator('#t-spo-entity').selectOption('sp');
    const transfer=await page.evaluateHandle(bytes=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'Supplier PO Listing.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));return dt;},[...original]);
    await page.locator('#t-spo-drop').dispatchEvent('drop',{dataTransfer:transfer});await transfer.dispose();
    await page.waitForFunction(()=>!document.getElementById('t-spo-mapping-wrap').hidden&&!document.getElementById('t-spo-preview-btn').disabled);
    assert.equal(await page.locator('#t-spo-header-row').inputValue(),'2');assert.equal(await page.locator('#t-spo-mapping select').count(),8);
    await page.locator('#t-spo-preview-btn').click();await page.waitForFunction(()=>!document.getElementById('t-spo-preview').hidden);
    assert.equal(await page.locator('#t-spo-preview-body tr').count(),588);assert.equal(await page.locator('#t-spo-confirm').isDisabled(),true);
    assert.equal(db.prepare('SELECT count(*) n FROM supplier_po_records').get().n,0);
    assert.match(await page.locator('#t-spo-preview-body').innerText(),/USD 1,416.00/);
    await page.locator('#t-spo-review-confirm').check();await page.locator('#t-spo-confirm').click();
    await page.waitForFunction(()=>document.getElementById('t-spo-status').textContent.startsWith('Import saved:'));
    assert.equal(db.prepare('SELECT count(*) n FROM supplier_po_records').get().n,588);
    assert.equal(await page.locator('#t-spo-records tr').count(),588);
    assert.ok(db.prepare('SELECT entity,status FROM supplier_po_records').all().every(row=>row.entity==='sp'&&row.status==='unverified'));
    await page.locator('#t-spo-list-entity').selectOption('lsb');assert.match(await page.locator('#t-spo-records').innerText(),/No Supplier PO records/);
    await page.locator('#t-spo-list-entity').selectOption('sp');await page.locator('#t-spo-search').fill('PO-2601_0007');assert.equal(await page.locator('#t-spo-records tr').count(),1);assert.match(await page.locator('#t-spo-records').innerText(),/USD 1,416.00/);
    await page.locator('#t-spo-records [data-spo-history]').click();await page.waitForFunction(()=>document.getElementById('t-spo-history-content').textContent.includes('v1'));await page.locator('#t-spo-history-close').click();
    await page.locator('#t-spo-file').setInputFiles({name:'Supplier PO Listing.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:original});
    await page.waitForFunction(()=>!document.getElementById('t-spo-mapping-wrap').hidden&&!document.getElementById('t-spo-preview-btn').disabled);
    await page.locator('#t-spo-preview-btn').click();await page.waitForFunction(()=>!document.getElementById('t-spo-preview').hidden);
    assert.match(await page.locator('#t-spo-summary').innerText(),/588 exact duplicates/);await page.locator('#t-spo-review-confirm').check();assert.equal(await page.locator('#t-spo-confirm').isDisabled(),true);await page.locator('#t-spo-cancel').click();
    const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(original);workbook.worksheets[0].getCell('G5').value='USD 1,500.00';
    await page.locator('#t-spo-file').setInputFiles({name:'Supplier PO Updated.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await workbook.xlsx.writeBuffer())});
    await page.waitForFunction(()=>!document.getElementById('t-spo-mapping-wrap').hidden&&!document.getElementById('t-spo-preview-btn').disabled);
    await page.locator('#t-spo-preview-btn').click();await page.waitForFunction(()=>!document.getElementById('t-spo-preview').hidden);
    const action=page.locator('[data-spo-choice="5"]');assert.equal(await action.inputValue(),'skip');
    const existing=db.prepare("SELECT id FROM supplier_po_records WHERE supplier_po='PO-2601_0007'").get();await action.selectOption(existing.id);
    await page.locator('#t-spo-review-confirm').check();await page.locator('#t-spo-confirm').click();await page.waitForFunction(()=>document.getElementById('t-spo-status').textContent.startsWith('Import saved:'));
    assert.equal(db.prepare('SELECT count(*) n FROM supplier_po_records').get().n,588);assert.equal(db.prepare('SELECT count(*) n FROM supplier_po_revisions').get().n,1);
    assert.match(await page.locator('#t-spo-records').innerText(),/USD 1,500.00/);await page.locator('#t-spo-records [data-spo-history]').click();await page.waitForFunction(()=>document.getElementById('t-spo-history-content').textContent.includes('v2'));assert.match(await page.locator('#t-spo-history-content').innerText(),/v1/);await page.locator('#t-spo-history-close').click();
    await page.reload();await page.locator('#nav-trading').click();await page.waitForFunction(()=>document.getElementById('t-spo-count').textContent.startsWith('588 of 588'));
    for(const selector of ['#t-spo-template','#t-po-template','button[onclick="downloadTradingTemplate(\'rfx\')"]','button[onclick="downloadTradingTemplate(\'rfq\')"]']){
      const pending=page.waitForEvent('download');await page.locator(selector).click();const download=await pending;assert.ok(download.suggestedFilename().endsWith('.xlsx'));await download.delete();
    }
    assert.equal(await page.locator('#po-margin-sales').innerText(),'—');assert.equal(await page.locator('#po-margin-cost').innerText(),'—');
    await page.setViewportSize({width:390,height:844});await page.locator('#t-spo-upload').scrollIntoViewIfNeeded();assert.equal(await page.locator('#t-spo-upload').isVisible(),true);assert.equal(await page.evaluate(()=>document.getElementById('t-po-upload').nextElementSibling.id),'t-spo-upload');
    const viewer=await browser.newContext();await viewer.addInitScript(()=>localStorage.setItem('lenog_session_email','viewer@example.com'));
    const viewerPage=await viewer.newPage();await viewerPage.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());await viewerPage.goto(base);
    assert.equal(await viewerPage.locator('#t-spo-file').isDisabled(),true);assert.equal(await viewerPage.locator('#t-spo-upload').isVisible(),false);
    const response=await viewerPage.request.get(base+'/api/supplier-pos',{headers:{'X-User-Email':'viewer@example.com'}});assert.equal((await response.json()).records.length,588);
    assert.deepEqual(['kv_store','tenders','trading_deals','customer_po_records','customer_po_imports','customer_po_revisions','app_users'].map(name=>db.prepare('SELECT * FROM '+name).all()),protectedBefore);
    assert.deepEqual(errors,[]);
    console.log('Supplier PO browser verification passed: section placement, drag/drop, mapping/header detection, 588-row preview/import, original foreign amounts, selected entity, search/filter, duplicate prevention, explicit update/history, reload retrieval, four template downloads, mobile layout, viewer access, unchanged Customer/RFx/RFQ data and margin cards.');
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

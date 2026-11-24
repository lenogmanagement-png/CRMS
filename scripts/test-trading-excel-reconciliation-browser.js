'use strict';
// Isolated browser regression: synthetic workbooks, ephemeral Express and SQLite.
// No connection to a running CRM and no production data or database is used.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const root=path.resolve(__dirname,'..');
const headers=['Job No.','Quote No.','Type','Categories','Brands','Customer PO','RFQ Title','Client','Created Date','Due Date','Quotation Amount','Customer PO Date','Awarded Amount','PIC'];
const quote=(no,amount,date='2026-01-14',entity='lsb')=>({id:no,no,entity,status:'Won',createdDate:'2025-12-03',poDate:date,awardedAmount:amount,quotationAmount:500,client:'Bintulu Procurement',pic:'Mira',customerPo:'PO-'+no,rfqSource:'fixture.xlsx'});
const matches=Array.from({length:27},(_,i)=>quote('MATCH-'+String(i+1).padStart(2,'0'),10));
const register=[...matches,quote('VALUE-CHANGED',100),quote('DATE-CHANGED',200,'2026-02-16'),quote('RETAINED-ONLY',75),quote('UNDATED',40,''),quote('OTHER-ENTITY',91,'2026-01-14','lsk'),quote('PRIOR-YEAR',63,'2025-10-13','sp'),{...quote('UNCONFIRMED',0),awardedAmount:null}];
const excel=[...matches,quote('VALUE-CHANGED',150),quote('DATE-CHANGED',200),quote('EXCEL-ONLY',25),quote('UNDATED',40,'')];
async function workbook(records,invalid=false){
  const wb=new ExcelJS.Workbook(),sheet=wb.addWorksheet('RFQ Awarded');sheet.addRow(headers);
  for(const r of records)sheet.addRow(['J-'+r.no,r.no,'Supply','Valve','Fixture',r.customerPo,'Synthetic procurement fixture',r.client,r.createdDate,'2026-01-30',r.quotationAmount,r.poDate,r.awardedAmount,'Mira']);
  if(invalid)sheet.addRow(['','BAD-ROW','','','','','','','not a date','','invalid','','invalid','']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
(async()=>{
  const db=new Database(':memory:');
  db.exec(fs.readFileSync(path.join(root,'server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const app=express();app.use(express.json({limit:'25mb'}));
  let admin;const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';
  try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [email,edit]of [['reconcile-editor@example.com',true],['reconcile-reader@example.com',false]]){
    db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view:true,edit},admin:{view:false,edit:false}}),1,'before','before');
  }
  require('../customer-po')(app,db,admin);require('../supplier-po')(app,db,admin);require('../trading-po-margin')(app,db,admin);
  app.get('/api/trading-analytics',admin.requirePerm('trading_performance','view'),(req,res)=>res.json({records:register}));
  app.get('/api/store',(req,res)=>res.json({data:{}}));
  app.use(express.static(path.join(root,'public')));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    const assets=await Promise.all([
      'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.0/chart.umd.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'
    ].map(async url=>{const response=await fetch(url);assert.ok(response.ok,'Test asset available: '+url);return response.text();}));
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
    const valid=await workbook(excel),invalid=await workbook(excel,true),writes=[],errors=[];
    async function open(email){
      const context=await browser.newContext();
      await context.addInitScript(email=>localStorage.setItem('lenog_session_email',email),email);
      const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>{
        const request=route.request(),url=request.url();
        if(url.includes('chart.umd.min.js'))return route.fulfill({contentType:'application/javascript',body:assets[0]});
        if(url.includes('xlsx.full.min.js'))return route.fulfill({contentType:'application/javascript',body:assets[1]});
        if(!url.startsWith(base))return route.abort();
        if(!['GET','HEAD'].includes(request.method())&&!url.includes('/api/auth/login')){
          writes.push({url,method:request.method()});
          // Never permit any unexpected store writes, even to the isolated DB.
          return route.fulfill({contentType:'application/json',body:'{"ok":true}'});
        }
        return route.continue();
      });
      await page.goto(base);await page.locator('#nav-trading').click();
      await page.waitForFunction(()=>TDEALS.some(r=>r.no==='RETAINED-ONLY'));
      await page.locator('.t-efp[data-te=lsb]').click();
      return {page,context};
    }
    async function pick(page,buffer=valid,name='Awarded-fixture.xlsx'){
      await page.locator('#tex-file').setInputFiles({name,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer});
      await page.waitForFunction(()=>!document.getElementById('tex-message').textContent.includes('Reading workbook'));
    }
    const {page,context}=await open('reconcile-editor@example.com');
    const before=await page.evaluate(()=>JSON.stringify(TDEALS)),writeBaseline=writes.length;
    await pick(page);
    assert.equal(await page.locator('#tex-excel-count').textContent(),'31');
    assert.equal(await page.locator('#tex-excel-value').textContent(),'RM 685.00');
    assert.equal(await page.locator('#tex-crm-value').textContent(),'RM 685.00');
    assert.equal(await page.locator('#tex-delta-value').textContent(),'RM 0.00');
    assert.match(await page.locator('#tex-totals').innerText(),/Delta · CRM minus Excel/);
    assert.match(await page.locator('#tex-undated').innerText(),/1 Excel record\(s\), 1 CRM/);
    assert.match(await page.locator('#tex-meta').innerText(),/Awarded-fixture.xlsx.*LSB/);
    assert.match(await page.locator('#tex-page').innerText(),/Page 1 of 2/);
    await page.locator('#tex-next').click();
    assert.match(await page.locator('#tex-page').innerText(),/Page 2 of 2/);
    await page.locator('#tex-prev').click();
    await page.locator('#tex-status').selectOption('difference');
    await page.locator('#tex-search').fill('VALUE-CHANGED');
    assert.match(await page.locator('#tex-rows').innerText(),/RM 150.00/);
    assert.match(await page.locator('#tex-rows').innerText(),/RM 100.00/);
    await page.locator('#tex-search').fill('DATE-CHANGED');
    assert.match(await page.locator('#tex-rows').innerText(),/2026-01-14/);
    assert.match(await page.locator('#tex-rows').innerText(),/2026-02-16/);
    await page.locator('#tex-search').fill('RETAINED-ONLY');
    assert.match(await page.locator('#tex-rows').innerText(),/Not present in this source/);
    assert.match(await page.locator('#tex-rows').innerText(),/RM 75.00/);
    await page.locator('#tex-search').fill('');
    await page.locator('#tex-status').selectOption('matched');
    assert.ok(await page.locator('#tex-rows tr[data-status=matched]').count()>0,'Matching fixture quotations must render as matched');
    assert.equal(await page.locator('#tex-rows tr[data-status=difference]').count(),0);
    await page.locator('#tex-status').selectOption('excluded');
    assert.match(await page.locator('#tex-rows').innerText(),/UNCONFIRMED/);
    await page.locator('#tex-status').selectOption('all');
    await page.locator('#t-year').selectOption('2026');
    await page.locator('.t-mfp[data-tm=Jan]').click();
    assert.equal(await page.locator('#tex-excel-value').textContent(),'RM 645.00');
    assert.equal(await page.locator('#tex-crm-value').textContent(),'RM 445.00');
    assert.equal(await page.locator('#tex-delta-value').textContent(),'RM -200.00');
    await page.locator('.t-mfp[data-tm=Feb]').click();
    assert.equal(await page.locator('#tex-excel-value').textContent(),'RM 0.00');
    assert.equal(await page.locator('#tex-crm-value').textContent(),'RM 200.00');
    assert.equal(await page.locator('#tex-delta-value').textContent(),'RM 200.00');
    await page.locator('#t-year').selectOption('2025');
    assert.equal(await page.locator('#tex-excel-value').textContent(),'RM 0.00','Created Date must not substitute for Customer PO Date');
    await page.locator('#t-year').selectOption('all');
    await page.locator('#tex-entity').selectOption('lsk');
    assert.equal(await page.locator('#tex-excel-value').textContent(),'RM 0.00','Assumed entity applies without mutating CRM');
    await page.locator('.t-efp[data-te=lsk]').click();
    assert.equal(await page.locator('#tex-excel-value').textContent(),'RM 685.00');
    assert.equal(await page.locator('#tex-crm-value').textContent(),'RM 91.00');
    await page.locator('#tex-entity').selectOption('lsb');
    await page.locator('.t-efp[data-te=lsb]').click();
    const totals=await page.locator('#tex-totals').textContent();
    await pick(page);await pick(page);
    assert.equal(await page.locator('#tex-totals').textContent(),totals,'Repeated comparisons are idempotent');
    assert.equal(await page.evaluate(()=>JSON.stringify(TDEALS)),before,'Comparison preserves every retained quotation');
    assert.equal(writes.length,writeBaseline,'Comparison sends no write requests');
    await pick(page,invalid,'Invalid-partial.xlsx');
    assert.match(await page.locator('#tex-message').innerText(),/blocked.*invalid row/i);
    assert.equal(await page.locator('#tex-results').isHidden(),true,'Do not display partial workbook totals');
    await pick(page,await workbook([]),'Empty.xlsx');
    assert.match(await page.locator('#tex-message').innerText(),/No valid RFQ Awarded/);
    await pick(page,Buffer.from('not an Excel workbook'),'Not-a-workbook.xlsx');
    assert.equal(await page.locator('#tex-results').isHidden(),true);
    await pick(page);
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('#trading-excel-reconciliation').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
    await page.locator('#tex-clear').click();assert.equal(await page.locator('#tex-results').isHidden(),true);
    assert.match(await page.locator('#tex-message').innerText(),/No workbook selected/);
    // Exercise automatic capture from the existing successful RFQ import. Stub
    // only persistence/dashboard side effects: comparison itself stays production.
    await page.evaluate(()=>{saveTrading=()=>{};renderDashboard=()=>{};refreshTradingKpi=()=>{};});
    await page.locator('#t-rfq-file').setInputFiles({name:'Imported-awards.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:valid});
    await page.waitForFunction(()=>document.getElementById('tex-meta').textContent.includes('Imported-awards.xlsx'));
    assert.equal(await page.locator('#tex-results').isVisible(),true);
    assert.equal(await page.evaluate(()=>TDEALS.some(r=>r.no==='RETAINED-ONLY')),true);
    await page.locator('#t-rfq-file').setInputFiles({name:'Partial-import.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:invalid});
    await page.waitForFunction(()=>document.getElementById('tex-message').textContent.includes('Comparison blocked'));
    assert.equal(await page.locator('#tex-results').isHidden(),true);
    await context.close();
    const reader=await open('reconcile-reader@example.com'),readerBaseline=writes.length;
    assert.equal(await reader.page.evaluate(()=>window.lenogCanEdit('trading_performance')),false);
    assert.equal(await reader.page.locator('#tex-file').isEnabled(),true);
    assert.equal(await reader.page.locator('#t-rfq-file').isVisible(),false);
    await pick(reader.page);
    assert.equal(await reader.page.locator('#tex-excel-value').textContent(),'RM 685.00');
    assert.equal(writes.length,readerBaseline);
    await reader.page.reload();await reader.page.locator('#nav-trading').click();
    assert.match(await reader.page.locator('#tex-message').innerText(),/No workbook selected/);
    await reader.context.close();
    assert.deepEqual(errors,[]);
    console.log('Excel awarded reconciliation browser regression passed: scoped totals, dates, retained CRM-only quotations, undated and excluded records, search, status filters, pagination, assumed entity, invalid/partial/empty workbooks, idempotence, automatic import capture, read-only access, responsive layout and no comparison writes.');
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

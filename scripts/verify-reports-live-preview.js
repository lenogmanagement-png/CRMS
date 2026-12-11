'use strict';
// Read-only browser acceptance check against the running CRM preview, not a
// fixture app. Never saves drafts, changes source data, or visits production.
// LENOG_BROWSER_USER_EMAIL=<existing authorized user> PLAYWRIGHT_MODULE=<path>
//   node scripts/verify-reports-live-preview.js
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const base=process.env.LENOG_REPORTS_PREVIEW_URL||(process.env.REPLIT_DEV_DOMAIN?'https://'+process.env.REPLIT_DEV_DOMAIN:'http://127.0.0.1:5000');
const url=new URL(base),email=process.env.LENOG_BROWSER_USER_EMAIL;
if(!['127.0.0.1','localhost'].includes(url.hostname)&&!url.hostname.endsWith('.replit.dev'))throw Error('Only a development preview URL is accepted.');
if(!email)throw Error('Set LENOG_BROWSER_USER_EMAIL to an existing authorized preview user.');
const sections={trading:'Trading Performance',tender:'Tender Performance',supplierPO:'Supplier PO Performance',customerPO:'Customer PO Performance',sourcingQuotation:'Sourcing & Quotation Performance'};
const subtitle='Generate consolidated weekly, biweekly and monthly management performance reports across all five analytics modules.';
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:1600,height:1100},acceptDownloads:true});
  await context.addInitScript(value=>localStorage.setItem('lenog_session_email',value),email);
  const blocked=[];
  await context.route('**/api/**',route=>{const r=route.request(),p=new URL(r.url()).pathname;
   const login=p==='/api/auth/login'&&r.method()==='POST'&&r.postDataJSON()?.email===email&&r.postDataJSON()?.silent===true;
   if(!['GET','HEAD','OPTIONS'].includes(r.method())&&!login&&!/^\/api\/reports\/preview(?:\/export\/(?:pdf|xlsx))?$/.test(p)){blocked.push({method:r.method(),path:p});return route.fulfill({status:403,contentType:'application/json',body:'{"error":"Live verification is read-only."}'});}return route.continue();});
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('[data-v="reports"]').click();await page.waitForSelector('#rep-form');
  // Reload the real preview with a cleared browser cache, then inspect the DOM.
  const cdp=await context.newCDPSession(page);await cdp.send('Network.clearBrowserCache');await page.reload({waitUntil:'domcontentloaded'});
  if(!await page.locator('#v-reports').isVisible())await page.locator('[data-v="reports"]').click();
  await page.waitForSelector('#rep-form');assert.equal(await page.locator('#v-reports .ph p').innerText(),subtitle);
  assert.deepEqual((await page.locator('.rep-choice-title').allTextContents()).map(t=>t.trim()),Object.values(sections));
  const script=await page.locator('script[src*="reports-ui.js"]').getAttribute('src');assert.match(script,/\?v=[a-f0-9]{12}$/);
  const actual=await context.request.get(new URL(script,base).href),body=await actual.body();assert.equal(actual.status(),200);assert.equal(crypto.createHash('sha256').update(body).digest('hex'),crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../public/reports-ui.js'))).digest('hex'),'public preview serves this workspace Reports implementation');
  for(const id of ['type','entity','month','half','tab-history'])assert.equal(await page.locator('#rep-'+id).count(),1);
  await page.screenshot({path:'/tmp/lenog-reports-live-generator.png'});
  const historyBefore=await context.request.get(new URL('/api/reports',base).href,{headers:{'X-User-Email':email}});assert.equal(historyBefore.status(),200);const history=(await historyBefore.json()).reports;
  await page.locator('#rep-type').selectOption('monthly');if(process.env.LENOG_REPORTS_MONTH)await page.locator('#rep-month').fill(process.env.LENOG_REPORTS_MONTH);
  const results=[];
  async function generate(keys){
   for(const [key]of Object.entries(sections))await page.locator('[name="report-section"][value="'+key+'"]').setChecked(keys.includes(key));
   const received=page.waitForResponse(r=>{if(!r.url().endsWith('/api/reports/preview')||r.request().method()!=='POST')return false;const input=r.request().postDataJSON();return JSON.stringify(input.sections)===JSON.stringify(keys);});
   await page.locator('#rep-generate').click();const response=await received;assert.equal(response.status(),200);const data=await response.json();assert.deepEqual(data.snapshot.selectedSections,keys);
   await page.waitForFunction(wanted=>{const nodes=[...document.querySelectorAll('[data-report-section]')].map(e=>e.dataset.reportSection);return JSON.stringify(nodes)===JSON.stringify(wanted)&&document.getElementById('reports-app').getAttribute('aria-busy')!=='true';},keys);
   for(const key of keys){const section=page.locator('[data-report-section="'+key+'"]');assert.equal(await section.isVisible(),true);if(!data.snapshot.sections[key].empty){assert.ok(await section.locator('.rep-kpis .t-kv').count()>0);assert.ok(await section.locator('.rep-chart').count()>0);}}
   results.push({selected:keys,records:Object.fromEntries(keys.map(key=>[key,data.snapshot.sections[key].recordCount]))});return data;
  }
  for(const key of Object.keys(sections))await generate([key]);
  await generate(Object.keys(sections));assert.ok(await page.locator('.rep-overview .t-kc').count()>0);assert.equal(await page.locator('.rep-section-nav [data-rep-section]').count(),5);
  await page.locator('[data-report-section="customerPO"] > summary').click();await page.locator('[data-rep-section="customerPO"]').click();assert.notEqual(await page.locator('[data-report-section="customerPO"]').getAttribute('open'),null);
  const downloads=[];
  for(const [id,ext]of [['rep-download-pdf','pdf'],['rep-download-xlsx','xlsx']]){const pending=page.waitForEvent('download');await page.locator('#'+id).click();const d=await pending;assert.equal(await d.failure(),null);const file=await d.path(),bytes=fs.readFileSync(file);if(ext==='pdf')assert.equal(bytes.subarray(0,5).toString(),'%PDF-');else{const book=await new(require('exceljs').Workbook)().xlsx.load(bytes);assert.equal(book.worksheets.length,7);}downloads.push({format:ext,bytes:bytes.length});}
  await page.locator('#rep-preview').scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/lenog-reports-live-preview.png'});
  await page.locator('#rep-tab-history').click();await page.locator('#rep-history-table table').waitFor({state:'visible'});assert.equal(await page.locator('#rep-history-table').isVisible(),true);
  const historyAfter=(await(await context.request.get(new URL('/api/reports',base).href,{headers:{'X-User-Email':email}})).json()).reports;assert.deepEqual(historyAfter,history,'no report history was changed by this verification');
  await page.locator('#rep-tab-generator').click(); // Retain the initial screenshot, which includes the heading and subtitle.
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
  console.log(JSON.stringify({verifiedAt:new Date().toISOString(),previewUrl:base,renderedSections:Object.values(sections),subtitle,loadedScript:script,individualAndCombinedGeneration:results,downloads,historyUnchanged:true,javascriptErrors:errors,screenshots:['/tmp/lenog-reports-live-generator.png','/tmp/lenog-reports-live-preview.png']},null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
// Read-only verification of existing monitoring records in the running Dev App.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),path=require('node:path'),Database=require('better-sqlite3');
const root=path.resolve(__dirname,'..'),base=process.env.CRM_DEV_URL||'http://127.0.0.1:5000';
const db=new Database(path.join(root,'crm.db'),{readonly:true});
const snapshot=()=>db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name})=>[name,db.prepare('SELECT * FROM "'+name+'" ORDER BY rowid').all()]);
(async()=>{
 const baseline=snapshot(),user=db.prepare('SELECT email,perms FROM app_users WHERE active=1').all().find(u=>{const p=JSON.parse(u.perms);return p.tenders?.view||p.admin?.edit;});assert.ok(user);
 const raw=db.prepare('SELECT * FROM po_monitoring_records').all().map(r=>({...r,data:JSON.parse(r.data_json)}));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/repl/tools/bin/chromium',args:['--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1440,height:1050}});await ctx.addInitScript(email=>localStorage.setItem('lenog_session_email',email),user.email);
  const page=await ctx.newPage(),errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{const req=route.request(),url=new URL(req.url());if(url.origin!==new URL(base).origin&&['http:','https:'].includes(url.protocol))return route.abort();if(url.pathname.startsWith('/api/')&&!['GET','HEAD'].includes(req.method())&&!(url.pathname==='/api/auth/login'&&req.postDataJSON()?.silent===true)){writes.push(req.method()+' '+url.pathname);return route.abort();}return route.continue();});
  await page.goto(base);await page.locator('[data-v="supplier-po-performance"]').click();await page.waitForFunction(()=>document.getElementById('spp-count').textContent!==''&&document.getElementById('spp-quality').textContent.includes('distinct POs'));
  const response=await page.request.get(base+'/api/supplier-po-performance',{headers:{'X-User-Email':user.email}});assert.equal(response.status(),200);const data=await response.json(),today=new Date().toISOString().slice(0,10);assert.equal(data.asOf,today);
  const key=(entity,po)=>JSON.stringify([entity,String(po).normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase()]);
  // Compute an oracle directly from original stored values, without the dashboard model.
  const original=new Map(raw.map(r=>{const p=r.data.monitoring||{},expected=p.expectedDate;const valid=typeof expected==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(expected)&&Number.isFinite(Date.parse(expected))&&new Date(expected).toISOString().slice(0,10)===expected;const state=p.deliveryState;const overdue=!valid||!['Outstanding','Partially Delivered','Fully Delivered'].includes(state)?'Unknown':(['Outstanding','Partially Delivered'].includes(state)&&expected<today?'Yes':'No');return [key(r.entity,r.data.supplierPo),{overdue,p,data:r.data,entity:r.entity}];}));
  const sample=data.records.find(r=>r.overdue===true)||data.records[0];
  const scenarios=[{},...['entity','pic','supplier','customer'].map(field=>({[field]:sample[field]})),{from:'2026-01-01',to:today},{entity:sample.entity,pic:sample.pic,supplier:sample.supplier,customer:sample.customer,from:'1900-01-01',to:today},{state:'Overdue'}];
  const results=[];
  for(const filters of scenarios){
   await page.locator('#spp-reset').click();for(const [field,value]of Object.entries(filters)){const control=page.locator('#spp-'+field);if(['from','to'].includes(field))await control.fill(value);else await control.selectOption(value);}
   const displayed=[];
   while(true){displayed.push(...await page.locator('#spp-records tr').evaluateAll(rows=>rows.filter(r=>r.cells.length===8).map(r=>({po:r.cells[0].querySelector('b').textContent,entity:r.cells[0].querySelector('span').textContent.split(' ')[0].toLowerCase(),overdue:r.cells[7].textContent.trim()}))));if(await page.locator('#spp-next').isDisabled())break;await page.locator('#spp-next').click();}
   for(const row of displayed)assert.equal(row.overdue,original.get(key(row.entity,row.po))?.overdue,'PO status must match original Expected Date/Delivery State');
   const yes=new Set(displayed.filter(r=>r.overdue==='Yes').map(r=>key(r.entity,r.po))),kpi=Number((await page.locator('#spp-kpis strong').last().innerText()).replace(/,/g,''));
   assert.equal(kpi,yes.size,JSON.stringify(filters));assert.equal(new Set(displayed.map(r=>key(r.entity,r.po))).size,displayed.length);
   const independent=[...original.values()].filter(r=>(!filters.entity||r.entity===filters.entity)&&(!filters.pic||r.p.pic===filters.pic)&&(!filters.supplier||(r.data.supplier||r.p.supplier||'Unspecified')===filters.supplier)&&(!filters.customer||(r.data.customer||r.p.customer||'Unspecified')===filters.customer)&&(!filters.from||r.p.poDate&&r.p.poDate>=filters.from)&&(!filters.to||r.p.poDate&&r.p.poDate<=filters.to)&&(!filters.state||r.overdue==='Yes'));
   assert.equal(displayed.length,independent.length,JSON.stringify(filters));assert.equal(kpi,independent.filter(r=>r.overdue==='Yes').length,JSON.stringify(filters));results.push({filters,tableRows:displayed.length,distinctYes:yes.size,kpi});
  }
  await page.locator('#spp-reset').click();await page.screenshot({path:'/tmp/spp-overdue-dev.png',fullPage:true});
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.deepEqual(snapshot(),baseline);
  console.log(JSON.stringify({asOf:today,importedRecords:raw.length,results,databaseTablesUnchanged:baseline.length,pageErrors:0},null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.close());

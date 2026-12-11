'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Database=require('better-sqlite3'),express=require('express');
async function fixture(t){const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');const admin=require('../admin')(app,db);
 for(const module of ['bapteec-bom','bapteec-inquiry','swec-code'])require('../'+module)(app,db,admin);
 const set=(name,perms,active=1)=>db.prepare('INSERT OR REPLACE INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@uam.test',name,JSON.stringify(perms),active,'before','before');set('admin',{admin:true});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
 const request=async(path,name='admin',body,method=body?'PUT':'GET')=>{const r=await fetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{'X-User-Email':name+'@uam.test','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};};return {db,set,request};}
test('group catalog and safe split mapping preserve stored users and verified parent entitlements',async t=>{
 const f=await fixture(t);f.set('reader',{equipment:{view:true,edit:false},tenders:{view:false,edit:false},admin:{view:true,edit:false},custom:{unchanged:true}});f.set('denied',{equipment:{view:false,edit:false},admin:false,tenders:{view:false,edit:false}});
 const before=f.db.prepare('SELECT * FROM app_users ORDER BY email').all();const response=await f.request('/api/admin/users');assert.equal(response.status,200);assert.deepEqual(f.db.prepare('SELECT * FROM app_users ORDER BY email').all(),before);
 assert.deepEqual([...new Set(response.data.modules.map(m=>m.group))],['Shared Resources & Pipeline','Database Management','Analytics','Reports','Administration']);
 assert.deepEqual(response.data.modules.filter(m=>m.group==='Analytics').map(m=>m.id),['trading_performance','tender_performance','supplier_po_performance','customer_po_performance','sourcing_quotation_performance','customer_surveys']);
 const reader=response.data.users.find(u=>u.name==='reader'),denied=response.data.users.find(u=>u.name==='denied');for(const id of ['bapteec_bom','bapteec_inquiry','swec_code']){assert.deepEqual(reader.perms[id],{view:true,edit:false});assert.deepEqual(denied.perms[id],{view:false,edit:false});}
 assert.deepEqual(reader.perms.activities,{view:false,edit:false});assert.deepEqual(reader.perms.admin_log,{view:true,edit:false});
 const saved=await f.request('/api/admin/users/reader@uam.test','admin',{perms:{bapteec_bom:{view:false,edit:false}},updatedAt:'before'});assert.equal(saved.status,200);assert.deepEqual(saved.data.user.perms.swec_code,{view:true,edit:false});assert.deepEqual(JSON.parse(f.db.prepare('SELECT perms FROM app_users WHERE email=?').get(reader.email).perms).custom,{unchanged:true});
 assert.equal((await f.request('/api/admin/users/reader@uam.test','admin',{name:'Stale overwrite',updatedAt:'before'})).status,409);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM app_users').get().n,3);
});
test('database tools, activity projection and log have independent backend boundaries; deactivation and last administrator protection work',async t=>{
 const f=await fixture(t);f.set('split',{admin:{view:false,edit:false},admin_log:{view:true,edit:false},equipment:{view:true,edit:true},bapteec_bom:{view:false,edit:false},bapteec_inquiry:{view:true,edit:false},swec_code:{view:false,edit:false},tenders:{view:false,edit:false},activities:{view:true,edit:false}});
 f.db.prepare('INSERT INTO kv_store VALUES(?,?,?)').run('lenog_crm_tenders',JSON.stringify([{bbRef:'BB-1',client:'Client',eid:'lsb',secret:'not an activity',checklist:{commercial:[{label:'Follow up',dueDate:'2026-11-17',status:'pending',private:'not an activity'}]}}]),'before');
 assert.equal((await f.request('/api/admin/users','split')).status,403);assert.equal((await f.request('/api/admin/log','split')).status,200);
 assert.equal((await f.request('/api/bapteec-bom','split')).status,403);assert.equal((await f.request('/api/swec-code','split')).status,403);assert.equal((await f.request('/api/bapteec-inquiry','split')).status,200);
 assert.equal((await f.request('/api/bapteec-inquiry/records','split',{},'POST')).status,403);
 const activity=await f.request('/api/activities','split');assert.equal(activity.status,200);assert.ok(!JSON.stringify(activity.data).includes('not an activity'));assert.equal(activity.data.records[0].checklist.commercial[0].label,'Follow up');
 const store=await f.request('/api/store','split');assert.equal(store.data.data.lenog_crm_tenders,undefined);
 const changed=await f.request('/api/admin/users/split@uam.test','admin',{active:false});assert.equal(changed.status,200);assert.equal((await f.request('/api/admin/log','split')).status,401);
 assert.equal((await f.request('/api/admin/users/admin@uam.test','admin',{active:false})).status,400);
});

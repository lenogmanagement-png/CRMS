'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3');
const keys=['trading_performance','tender_performance','supplier_po_performance','customer_po_performance','sourcing_quotation_performance'];
const period={type:'monthly',year:2026,month:11,entity:'all'};
async function fixture(t){
 const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
 const admin=require('../admin')(app,db);
 require('../customer-po')(app,db,admin);require('../customer-po-performance')(app,db,admin);require('../supplier-po')(app,db,admin);require('../supplier-po-performance')(app,db,admin);require('../sourcing-quotation')(app,db,admin);require('../trading-po-margin')(app,db,admin);require('../reports')(app,db,admin);
 app.get('/api/trading-analytics',admin.requirePerm('trading_performance','view'),(req,res)=>res.json({records:require('../trading-analytics')(db).records()}));
 app.get('/api/tender-performance',admin.requirePerm('tender_performance','view'),(req,res)=>res.json({records:require('../tender-import').readState(db).records}));
 for(const key of ['lenog_crm_trading','lenog_crm_tenders'])db.prepare('INSERT INTO kv_store VALUES(?,?,?)').run(key,'[]','before');
 const set=(name,p,active=1)=>db.prepare('INSERT OR REPLACE INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@test.local',name,JSON.stringify(p),active,'before','before');
 const all=Object.fromEntries(keys.map(k=>[k,{view:true,edit:true}]));
 set('admin',{...all,admin:{view:true,edit:true},reports:{view:true,edit:true},reports_generate:true,reports_manage:true,reports_finalize:true});
 set('mixed',{...Object.fromEntries(keys.map(k=>[k,{view:false,edit:false}])),trading_performance:{view:true,edit:false},tenders:{view:false,edit:false},reports:{view:true,edit:true},reports_generate:true,reports_manage:true,reports_finalize:true,clients:{view:true,edit:true},future_permission:{value:'preserve'}});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
 async function request(path,body,name='mixed',method=body?'POST':'GET'){
  const r=await fetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{'X-User-Email':name+'@test.local','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():Buffer.from(await r.arrayBuffer())};
 }
 return {db,set,request};
}
test('legacy permissions map without database writes; explicit denials and unrelated permissions survive updates',async t=>{
 const f=await fixture(t);f.set('legacy',{tenders:{view:true,edit:false},reports:{view:true},reports_generate:{edit:true}});f.set('blocked',{tenders:{view:false,edit:false}});
 const before=f.db.prepare('SELECT * FROM app_users ORDER BY email').all();
 let users=(await f.request('/api/admin/users',null,'admin')).data.users;
 assert.deepEqual(f.db.prepare('SELECT * FROM app_users ORDER BY email').all(),before);
 for(const k of keys){assert.deepEqual(users.find(u=>u.name==='legacy').perms[k],{view:true,edit:false});assert.deepEqual(users.find(u=>u.name==='blocked').perms[k],{view:false,edit:false});}
 assert.equal(users.find(u=>u.name==='legacy').perms.reports.edit,true);
 const changed=await f.request('/api/admin/users/mixed@test.local',{perms:{customer_po_performance:{edit:true,view:false}}},'admin','PUT');
 assert.equal(changed.status,200);assert.deepEqual(changed.data.user.perms.customer_po_performance,{view:true,edit:true});
 assert.deepEqual(changed.data.user.perms.clients,{view:true,edit:true});assert.equal(changed.data.user.perms.supplier_po_performance.view,false);
 assert.deepEqual(JSON.parse(f.db.prepare('SELECT perms FROM app_users WHERE email=?').get('mixed@test.local').perms).future_permission,{value:'preserve'});
 const added=await f.request('/api/admin/users',{email:'new@test.local',name:'New',perms:{}},'admin');assert.equal(added.status,201);for(const k of keys)assert.deepEqual(added.data.user.perms[k],{view:false,edit:false});
 assert.equal(f.db.prepare('SELECT count(*) n FROM app_users').get().n,before.length+1);
});
test('independent Analytics reads and writes are guarded even when legacy Tenders grants Edit',async t=>{
 const f=await fixture(t);
 assert.equal((await f.request('/api/trading-analytics')).status,200);
 assert.equal((await f.request('/api/trading-po-margin')).status,200);
 assert.equal((await f.request('/api/customer-pos')).status,200);
 for(const path of ['/api/tender-performance','/api/supplier-po-performance','/api/customer-po-performance','/api/sourcing-quotation','/api/sourcing-quotation/export.xlsx','/api/supplier-po-performance/imports'])assert.equal((await f.request(path)).status,403,path);
 for(const path of ['/api/trading-po-margin/review','/api/customer-pos/import','/api/supplier-pos/import','/api/sourcing-quotation/import','/api/supplier-po-performance/review'])assert.equal((await f.request(path,{})).status,403,path);
 assert.equal((await f.request('/api/store/lenog_crm_trading',{value:'[]'},'mixed','PUT')).status,403);
 const p=JSON.parse(f.db.prepare('SELECT perms FROM app_users WHERE email=?').get('mixed@test.local').perms);p.tenders={view:true,edit:true};p.trading_performance=false;f.set('mixed',p);
 assert.equal((await f.request('/api/trading-analytics')).status,403);assert.equal((await f.request('/api/customer-pos/import',{})).status,403);
 assert.equal((await f.request('/api/store')).data.data.lenog_crm_trading,undefined);
 p.customer_po_performance={view:true,edit:false};f.set('mixed',p);assert.equal((await f.request('/api/customer-po-performance')).status,200);
});
test('reports authorize all sections on generation, saved history, export, writes and receipt reuse after revocation',async t=>{
 const f=await fixture(t);
 const preview=await f.request('/api/reports/preview',period);assert.equal(preview.status,200);assert.deepEqual(preview.data.snapshot.selectedSections,['trading']);
 assert.equal((await f.request('/api/reports/preview',{...period,sections:['trading','supplierPO']})).status,403);
 const full=await f.request('/api/reports/preview',period,'admin');assert.equal(full.status,200);
 const saved=await f.request('/api/reports',{previewId:full.data.previewId},'admin');assert.equal(saved.status,201);
 const id=saved.data.id;
 assert.deepEqual((await f.request('/api/reports')).data.reports,[]);
 for(const suffix of ['','/export/pdf','/export/xlsx'])assert.equal((await f.request('/api/reports/'+id+suffix)).status,403);
 for(const suffix of ['/refresh','/finalize'])assert.equal((await f.request('/api/reports/'+id+suffix,{version:1,confirm:true})).status,403);
 assert.equal((await f.request('/api/reports/'+id+'/remarks',{version:1},'mixed','PUT')).status,403);
 assert.equal((await f.request('/api/reports/preview/export/xlsx',{previewId:preview.data.previewId})).status,200);
 const p=JSON.parse(f.db.prepare('SELECT perms FROM app_users WHERE email=?').get('mixed@test.local').perms);p.trading_performance={view:false,edit:false};f.set('mixed',p);
 assert.equal((await f.request('/api/reports/availability')).status,403);
 for(const path of ['/api/reports','/api/reports/preview/export/pdf','/api/reports/preview/export/xlsx'])assert.equal((await f.request(path,{previewId:preview.data.previewId})).status,403);
 p.trading_performance={view:true,edit:false};p.reports.edit=false;f.set('mixed',p);
 assert.equal((await f.request('/api/reports/preview',period)).status,403);
 assert.equal((await f.request('/api/reports')).status,200);
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const express=require('express'),Database=require('better-sqlite3');
const policy=require('../demo-record-policy');
const {records}=require('../cleanup-review/proposals-pending-approval.json');
const html=fs.readFileSync(require('node:path').join(__dirname,'../public/index.html'),'utf8');
const bootstrap=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(m=>m[1]).find(s=>s.includes("var SESSION_KEY='lenog_session_email'"));
for(const state of ['empty','missing','failure'])test('server '+state+' replaces stale browser business cache without seeding',()=>{
 const keys=['lenog_crm_contacts','lenog_crm_clients','lenog_crm_opps','lenog_crm_proposals','lenog_crm_tenders','lenog_crm_visits_v3','lenog_crm_trading'];
 const data=new Map([['lenog_session_email','editor@example.test'],...keys.map(k=>[k,'[{"name":"Stale prototype"}]'])]);
 const localStorage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 const perms=Object.fromEntries(['clients','contacts','opportunities','proposals','tenders','visits','trading_performance'].map(k=>[k,{view:true,edit:true}]));
 let writes=0;
 class XMLHttpRequest{open(method,url){this.url=url;}setRequestHeader(){}send(){this.status=this.url.includes('/login')?200:state==='failure'?503:200;this.responseText=JSON.stringify(this.url.includes('/login')?{user:{email:'editor@example.test',perms}}:{data:state==='empty'?Object.fromEntries(keys.map(k=>[k,'[]'])):{}});}}
 const window={};vm.runInNewContext(bootstrap,{window,localStorage,XMLHttpRequest,fetch:()=>{writes++;return Promise.resolve({ok:true});},setTimeout:()=>{}});
 for(const key of keys)assert.equal(data.get(key),state==='empty'?'[]':undefined,key);
 assert.equal(writes,0);assert.equal(window.__LENOG_SYNC__.ok,state!=='failure');
 if(state==='failure'){localStorage.setItem(keys[0],'[]');assert.equal(writes,0);assert.equal(data.has(keys[0]),false);}
});
test('only exact confirmed prototypes are excluded; edited and genuine proposals remain visible',()=>{
 const genuine={ref:'PRO-REAL',name:'Genuine project'};
 const changed={...records[0],commNotes:'Legitimate revised business record'};
 const visible=JSON.parse(policy.visibleValue('lenog_crm_proposals',JSON.stringify([...records,genuine,changed])));
 assert.deepEqual(visible,[genuine,changed]);
 assert.equal(policy.visibleValue('lenog_crm_clients','[]'),'[]');
 assert.deepEqual(JSON.parse(policy.preservePending('lenog_crm_proposals',JSON.stringify(records),JSON.stringify([genuine]))),[genuine,...records]);
 assert.throws(()=>policy.preservePending('lenog_crm_proposals',JSON.stringify(records),null),{status:409});
});
test('authenticated API hides prototypes and preserves pending records during unrelated saves and restart',async t=>{
 const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
 const previous=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';try{require('../admin')(app,db);}finally{if(previous===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=previous;}
 const permissions={proposals:{view:true,edit:true},admin:{view:true,edit:true}};
 db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run('editor@example.test','Editor',JSON.stringify(permissions),1,'before','before');
 db.prepare('INSERT INTO kv_store VALUES(?,?,?)').run('lenog_crm_proposals',JSON.stringify(records),'before');
 app.put('/api/store/:key',(req,res)=>{db.prepare('UPDATE kv_store SET value=? WHERE key=?').run(req.body.value,req.params.key);res.json({ok:true});});
 app.delete('/api/store/:key',(req,res)=>{db.prepare('DELETE FROM kv_store WHERE key=?').run(req.params.key);res.status(204).end();});
 const users=db.prepare('SELECT * FROM app_users').all();let server;
 async function boot(){server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));}
 await boot();t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
 const request=(method='GET',value,user='editor@example.test')=>fetch('http://127.0.0.1:'+server.address().port+'/api/store'+(method==='GET'?'':'/lenog_crm_proposals'),{method,headers:{'X-User-Email':user,'Content-Type':'application/json'},body:value===undefined?undefined:JSON.stringify({value:JSON.stringify(value)})});
 assert.equal((await request('GET',undefined,'denied@example.test')).status,401);
 assert.equal(JSON.parse((await(await request()).json()).data.lenog_crm_proposals).length,0);
 const genuine={ref:'PRO-REAL',name:'Genuine project'};
 assert.equal((await request('PUT',[genuine])).status,200);
 assert.deepEqual(JSON.parse(db.prepare('SELECT value FROM kv_store').get().value),[genuine,...records]);
 assert.equal((await request('DELETE')).status,409);
 await new Promise(r=>server.close(r));await boot();
 assert.deepEqual(JSON.parse((await(await request()).json()).data.lenog_crm_proposals),[genuine]);
 assert.deepEqual(db.prepare('SELECT * FROM app_users').all(),users);
 assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
});

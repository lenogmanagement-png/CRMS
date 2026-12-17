'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3');
const Excel=require('exceljs'),jobs=require('../customer-jobs'),{randomUUID}=require('node:crypto');
const row=(job,status='In Progress',pic='A')=>[job,'RFQ','Valves','','123','01/12/2026','Title','Client','Ref',pic,'17/12/2026',0,1,2,3,status];
async function workbook(rows){const w=new Excel.Workbook(),s=w.addWorksheet('Total PO Receive');s.addRow(jobs.headers);rows.forEach(r=>s.addRow(r));return Buffer.from(await w.xlsx.writeBuffer());}
test('job consolidation and strict validation',async()=>{
 const book=await workbook([row('A'),row('a','Completed'),row('B','Completed')]);
 const result=await jobs.parse(book,'lsb');assert.equal(result.rows,3);assert.equal(result.jobs.length,2);
 const [a,b]=result.jobs;assert.equal(a.done,false);assert.equal(a.mixed,true);assert.equal(a.do,6);assert.equal(b.done,true);assert.equal(b.due,'2026-12-17');
 await assert.rejects(jobs.parse(book,''),/entity/);
 for(const invalid of [[row('A','Unknown')],[row('A'),row('A','Completed','B')],[row('')],[],[row('A').map((x,i)=>i===5?'31/02/2026':x)]])await assert.rejects(jobs.parse(await workbook(invalid),'lsb'));
});
test('financial matches are restricted to entity, job and PO and take latest revision only',async()=>{
 const {jobs:list}=await jobs.parse(await workbook([row('A'),row('B')]),'lsb');
 const award={jobNo:'A',entity:'lsb',customerPo:'123',status:'Won',no:'Q_R1',awardedAmount:456};
 const [a,b]=jobs.reconcile(list,[award,{...award,no:'Q_R2',awardedAmount:100},{...award,no:'Q2'},{...award,entity:'lsk',no:'Q3'}]);
 assert.equal(a.amount,55600);assert.equal(b.amount,null);assert.equal(jobs.reconcile(list,[{...award,customerPo:'456'}])[0].amount,null);
});
test('isolated job import, access, missing jobs, notes, stale previews and completion',async t=>{
 const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
 const admin=require('../admin')(app,db);jobs(app,db,admin);
 for(const name of ['editor','viewer','denied']){const p={view:name!=='denied',edit:name==='editor'};db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@jobs.test',name,JSON.stringify({customer_po_performance:p,trading_performance:p}),1,'before','before');}
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>{server.close();server.closeAllConnections();db.close();});
 async function request(path='',body,user='editor'){
  const binary=Buffer.isBuffer(body);const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/customer-jobs'+path,{method:body?'POST':'GET',headers:{'X-User-Email':user+'@jobs.test','Content-Type':binary?'application/octet-stream':'application/json'},body:binary?body:JSON.stringify(body)});
  return {status:res.status,data:await res.json()};
 }
 const book=await workbook([row('A'),row('B')]),url='/import?entity=lsb';
 assert.equal((await request('',undefined,'denied')).status,403);assert.equal((await request(url,book,'viewer')).status,403);
 const preview=await request(url,book);assert.equal(preview.data.added,2);assert.equal((await request()).data.jobs.length,0);
 const commit=url+'&confirm='+preview.data.token;
 assert.equal((await request(commit,book)).data.saved,true);assert.equal((await request(commit,book)).status,409);
 const body={id:'lsb:A',text:' Waiting ',requestId:randomUUID()};
 assert.equal((await request('/remarks',body,'viewer')).status,403);
 const update=await workbook([row('A','Completed','New')]),token=(await request(url,update)).data.token;
 for(let i=0;i<2;i++)assert.equal((await request('/remarks',body)).data.length,1);
 assert.equal((await request(url+'&confirm='+token,update)).data.missing,1);
 assert.equal((await request('/remarks',{...body,requestId:randomUUID()})).status,409);
 for(const org of ['lsk','lsk']){const path='/import?entity='+org,token=(await request(path,book)).data.token;assert.equal((await request(path+'&confirm='+token,book)).status,200);}
 const {data}=await request('',undefined,'viewer');assert.equal(data.jobs.length,4);assert.equal(data.jobs.find(j=>j.id==='lsb:B').missing,true);assert.equal(data.jobs.find(j=>j.id==='lsb:A').pic,'New');assert.equal(data.notes[0].text,'Waiting');assert.equal(data.notes[0].email,'editor@jobs.test');
});

test('prefer order, allow verified RFQ, exclude unverified and conflicting lines',()=>{
 const job={id:'lsb:P434',order:'3401141032',rfq:'PCT_0948'};
 const award={entity:'lsb',jobNo:'p434',no:'QT-3068',status:'Won',customerPo:' pct_0948 ',awardedAmount:69654};
 const check=(j,...lines)=>jobs.reconcile([j],lines)[0];
 const result=check(job,award,{...award,no:'QT-3068_R3'},{...award,no:'QT-3068_R2'},{...award,no:'QT-2',entity:'lsk'});
 assert.equal(result.match,'rfq');assert.equal(result.amount,6965400);assert.deepEqual(result.quotes,['QT-3068_R3']);assert.equal(result.order,job.order);
 assert.equal(check({...job,order:job.rfq},award).match,'order');
 assert.equal(check(job,{...award,entity:'lsk'}).match,'unmatched');
 assert.equal(check(job,{...award,jobNo:'P435'}).match,'unmatched');
 for(const rfq of ['','TBC','In Progress','TBD']){
  const r=check({...job,rfq},{...award,customerPo:rfq});assert.equal(r.match,'review');assert.equal(r.amount,null);
 }
 const conflict=check(job,award,{...award,no:'QT-3',customerPo:'OTHER'});
 assert.equal(conflict.match,'conflict');assert.equal(conflict.amount,null);
});

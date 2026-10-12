const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const express=require('express');
const Database=require('better-sqlite3');
const model=require('../public/customer-po-model');
const install=require('../customer-po');

const mapping=model.defaultMapping(model.headers);
const values=(extra={})=>({'Customer PO':'PO-1','Client':'Client A','Job No.':'JOB-1','Quote No.':'Q-1',
  'Created Date':'12/10/2026','Customer PO Date':'13/10/2026','Awarded Amount':'RM 1,234.56',...extra});
const cells=v=>model.headers.map(h=>v[h]??'');
const payload=(list,entity='lsb')=>({rows:list.map(v=>cells(values(v))),mapping,entity,firstRow:2,filename:'masterlist.xlsx',sheetName:'Customer PO Masterlist'});

async function fixture(t){
  const db=new Database(':memory:');
  const source=fs.readFileSync(require.resolve('../server'),'utf8');
  db.exec(source.match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const app=express();app.use(express.json());
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';
  let admin;try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  const modules=['clients','contacts','opportunities','proposals','tenders','visits','admin'];
  for(const [email,view,edit]of [['editor@example.com',true,true],['second-editor@example.com',true,true],['viewer@example.com',true,false],['other@example.com',false,false]]){
    const perms=Object.fromEntries(modules.map(m=>[m,{view:m==='tenders'&&view,edit:m==='tenders'&&edit}]));
    db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify(perms),1,'before','before');
  }
  const trading=[{id:'trade-1',no:'Q-1',jobNo:'JOB-1',entity:'lsb',client:'Client A',awardedAmount:999,value:0.000999}];
  db.prepare('INSERT INTO kv_store VALUES (?,?,?)').run('lenog_crm_trading',JSON.stringify(trading),'before');
  db.prepare('INSERT INTO trading_deals (month,client,entity,status,value) VALUES (?,?,?,?,?)').run('Oct','Client A','lsb','Won',1);
  install(app,db,admin);
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();});
  async function request(path,body,email='editor@example.com'){
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/customer-pos'+path,
      {method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-User-Email':email},body:body?JSON.stringify(body):undefined});
    return {status:response.status,data:await response.json()};
  }
  async function preview(list,entity='lsb'){
    const r=await request('/preview',payload(list,entity));assert.equal(r.status,200,JSON.stringify(r.data));return r.data;
  }
  async function commit(p,choices=p.rows.filter(r=>r.kind==='new').map(r=>({rowNumber:r.rowNumber,action:'new'}))){
    return request('/import',{token:p.token,choices,confirmUnverifiedAmounts:true});
  }
  return {db,request,preview,commit,trading};
}

test('PO parser maps reordered headers, keeps zero cents, validates dates and duplicate mappings',()=>{
  const columns=[...model.headers].reverse();const map=model.defaultMapping(columns);
  const row=values({'Awarded Amount':0,'Created Date':'31/02/2026'});
  const parsed=model.parse([columns.map(h=>row[h]??'')],map,'sp');
  assert.equal(parsed[0].data.sourceAwardedAmountMinor,0);
  assert.ok(parsed[0].errors.some(e=>e.startsWith('Created Date')));
  assert.equal(model.money('RM 1,234.56'),123456);assert.equal(model.money('1,23.45'),null);
  assert.equal(model.money('-1'),null);assert.equal(model.money('1.234'),null);
  assert.equal(model.date('31/02/2026'),null);assert.equal(model.date('2026-10-12'), '2026-10-12');
  assert.throws(()=>model.parse([], {...mapping,quoteNo:mapping.jobNo},'lsb'),/only one field/);
  assert.throws(()=>model.parse([], {...mapping,customerPo:-1},'lsb'),/Map Customer PO/);
  assert.equal(model.parse([cells(values({'Created Date':44845}))],mapping,'lsb')[0].data.createdDate,'2022-10-11');
  assert.equal(model.parse([cells(values({'Created Date':0}))],mapping,'lsb',2,true)[0].data.createdDate,'1904-01-01');
});

test('preview writes nothing, shows trading candidates and classifies duplicate and invalid rows',async t=>{
  const f=await fixture(t);const p=await f.preview([{}, {}, {'Customer PO':'','Awarded Amount':'bad'}]);
  assert.deepEqual(p.summary,{new:1,review:0,duplicates:1,invalid:1});
  assert.equal(p.rows[0].tradingCandidates.length,1);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM customer_po_records').get().n,0);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM customer_po_imports').get().n,0);
  const result=await f.commit(p);assert.equal(result.status,200);
  assert.deepEqual(result.data.summary,{added:1,updated:0,duplicates:1,invalid:1,skipped:0});
  const stored=result.data.records[0];assert.equal(stored.proposedValueMinor,123456);
  assert.equal(stored.currency,'MYR');assert.equal(stored.amountStatus,'unconfirmed');assert.equal(stored.amountScope,'unconfirmed');
  assert.deepEqual(JSON.parse(f.db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_trading'").get().value),f.trading);
  assert.equal(f.db.prepare('SELECT value FROM trading_deals').get().value,1);
  assert.equal(f.db.prepare("SELECT count(*) n FROM activity_log WHERE action='import'").get().n,1);
});

test('repeated uploads skip exact duplicates and support multiple POs per quote and quotes per PO',async t=>{
  const f=await fixture(t);let p=await f.preview([{}, {'Customer PO':'PO-2'}, {'Quote No.':'Q-2'}]);
  const first=await f.commit(p);assert.equal(first.data.summary.added,3);
  p=await f.preview([{}, {'Customer PO':'PO-2'}, {'Quote No.':'Q-2'}]);
  assert.equal(p.summary.duplicates,3);const repeated=await f.commit(p);
  assert.equal(repeated.data.records.length,3);
  p=await f.preview([{'Quote No.':'Q-3'}]);assert.equal(p.rows[0].kind,'review');assert.equal(p.rows[0].action,'skip');
  const add=await f.commit(p,[{rowNumber:2,action:'new'}]);assert.equal(add.data.records.length,4);
  p=await f.preview([{}],'lsk');const entity=await f.commit(p);assert.equal(entity.data.summary.added,1);
});

test('matching PO numbers never automatically update; manual updates retain blanks and history',async t=>{
  const f=await fixture(t);const initial=await f.commit(await f.preview([{'PIC':'Original owner'}]));
  const old=initial.data.records[0];
  let p=await f.preview([{'PIC':'','RFQ Title':'Updated title','Awarded Amount':''}]);
  assert.equal(p.summary.review,1);const skip=await f.commit(p,[]);assert.equal(skip.data.summary.skipped,1);
  assert.equal(skip.data.records[0].revision,1);
  p=await f.preview([{'PIC':'','RFQ Title':'Updated title','Awarded Amount':''}]);
  const result=await f.commit(p,[{rowNumber:2,action:old.id}]);assert.equal(result.status,200);
  const after=result.data.records[0];assert.equal(after.id,old.id);assert.equal(after.data.pic,'Original owner');
  assert.equal(after.data.title,'Updated title');assert.equal(after.proposedValueMinor,123456);assert.equal(after.revision,2);
  const history=f.db.prepare('SELECT * FROM customer_po_revisions').get();assert.equal(JSON.parse(history.data_json).pic,'Original owner');
  assert.equal(JSON.parse(history.source_json).filename,'masterlist.xlsx');
  p=await f.preview([{'Awarded Amount':0}]);const zero=await f.commit(p,[{rowNumber:2,action:old.id}]);
  assert.equal(zero.data.records[0].proposedValueMinor,0);
});

test('permissions, explicit amount acknowledgement, preview ownership and single-use tokens are enforced',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('',null,'viewer@example.com')).status,200);
  assert.equal((await f.request('',null,'other@example.com')).status,403);
  assert.equal((await f.request('/preview',payload([{}]),'viewer@example.com')).status,403);
  const p=await f.preview([{}]);
  assert.equal((await f.request('/import',{token:p.token,choices:[]})).status,400);
  assert.equal((await f.request('/import',{token:p.token,choices:[],confirmUnverifiedAmounts:true},'viewer@example.com')).status,403);
  assert.equal((await f.request('/import',{token:p.token,choices:[],confirmUnverifiedAmounts:true},'second-editor@example.com')).status,409);
  assert.equal((await f.commit(p)).status,200);assert.equal((await f.commit(p)).status,409);
});

test('stale preview conflicts and invalid update targets roll back the entire batch',async t=>{
  const f=await fixture(t);const p=await f.preview([{}]);
  await f.commit(await f.preview([{'Customer PO':'OTHER'}]));
  assert.equal((await f.commit(p)).status,409);
  const next=await f.preview([{}, {'Customer PO':'PO-2'}]);
  const failed=await f.commit(next,[{rowNumber:2,action:'new'},{rowNumber:3,action:'not-a-record'}]);
  assert.equal(failed.status,400);assert.equal(f.db.prepare('SELECT count(*) n FROM customer_po_records').get().n,1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM customer_po_imports').get().n,1);
});

test('multiple rows cannot overwrite one target and duplicate merged records are not created',async t=>{
  const f=await fixture(t);const initial=await f.commit(await f.preview([{'PIC':'Owner'}]));const id=initial.data.records[0].id;
  let p=await f.preview([{'RFQ Title':'First'},{'RFQ Title':'Second'}]);
  const failed=await f.commit(p,[{rowNumber:2,action:id},{rowNumber:3,action:id}]);
  assert.equal(failed.status,400);assert.equal(f.db.prepare('SELECT revision FROM customer_po_records').get().revision,1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM customer_po_revisions').get().n,0);
  p=await f.preview([{'PIC':'','Awarded Amount':''}]);
  const unchanged=await f.commit(p,[{rowNumber:2,action:id}]);assert.equal(unchanged.data.summary.duplicates,1);
  assert.equal(unchanged.data.records[0].revision,1);
});

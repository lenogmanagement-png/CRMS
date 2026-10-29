'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const m=require('../public/swec-code-model'),source=require('../swec-reference/records.json');
test('SWEC status handles every threshold, missing dates and Malaysia midnight',()=>{
  const asOf='2026-10-29',date=days=>new Date(Date.parse(asOf+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
  for(const [days,key]of [[100,'valid'],[31,'valid'],[30,'expiring'],[6,'expiring'],[5,'expiring'],[4,'risk'],[1,'risk'],[0,'expired'],[-1,'expired']]){
    assert.equal(m.classify(date(days),asOf).key,key);assert.equal(m.classify(date(days),asOf).days,days);
  }
  for(const value of ['',null,'not a date','2026-02-30'])assert.equal(m.classify(value,asOf).key,'undated');
  assert.equal(m.today(new Date('2026-10-28T15:59:59Z')),'2026-10-28');assert.equal(m.today(new Date('2026-10-28T16:00:00Z')),'2026-10-29');
});
test('reference extraction preserves every service, MOO, cached formula date and extra notes without duplicating worksheets',async()=>{
  const w=await new ExcelJS.Workbook().xlsx.readFile(require('node:path').join(__dirname,'../sample',source.filename)),s=w.getWorksheet(source.worksheet);
  assert.equal(source.records.length,228);assert.equal(source.records.filter(r=>!r.supplierCode).length,5);
  assert.equal(new Set(source.records.filter(r=>r.supplierCode).map(r=>r.supplierCode)).size,223);
  const value=v=>{if(v&&typeof v==='object'&&('formula'in v||'sharedFormula'in v))v=v.result??'';return v instanceof Date?v.toISOString().slice(0,10):String(v??'').trim();};
  for(const r of source.records){const row=s.getRow(r.sourceRow);for(const [field,col]of [['supplierCode',3],['service',4],['moo',5],['manufacturer',6],['manufacturerRemarks',7],['additionalRequirements',8],['detailsNeeded',9],['appliedDate',10],['applicationStatus',11],['applicationRemarks',12],['validUntil',13],['sourceAction',14],['additionalNotes',15]])assert.equal(r[field],value(row.getCell(col).value),field+' row '+r.sourceRow);}
  assert.deepEqual(m.summarize(source.records,'2026-10-29').map(s=>s.count),[206,0,0,0,22]);
});
test('SWEC API enforces Database Management access and seeds only once without changing legacy records',async t=>{
  const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
  try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [name,view,active]of [['viewer',true,1],['denied',false,1],['inactive',true,0]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@swec.test',name,JSON.stringify({equipment:{view,edit:false},admin:{view:false,edit:false}}),active,'before','before');
  const before=db.prepare('SELECT * FROM app_users').all();require('../swec-code')(app,db,admin);
  db.prepare('UPDATE swec_code_records SET data_json=? WHERE id=?').run(JSON.stringify({...source.records[0],service:'Retained saved service'}),source.records[0].id);
  require('../swec-code')(app,db,admin);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
  const request=email=>fetch('http://127.0.0.1:'+server.address().port+'/api/swec-code',{headers:email?{'X-User-Email':email+'@swec.test'}:{}});
  const response=await request('viewer'),body=await response.json();assert.equal(response.status,200);assert.equal(body.records.length,228);assert.equal(body.records[0].service,'Retained saved service');assert.equal(body.source.filename,source.filename);
  assert.equal((await request('denied')).status,403);assert.equal((await request('inactive')).status,401);assert.equal((await request()).status,401);assert.deepEqual(db.prepare('SELECT * FROM app_users').all(),before);
});

test('create and update persist renewal dates, reject duplicates and stale edits, and enforce edit permission',async t=>{
  const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [name,edit]of [['editor',true],['viewer',false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@swec.test',name,JSON.stringify({equipment:{view:true,edit},admin:{view:false,edit:false}}),1,'before','before');
  require('../swec-code')(app,db,admin);const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
  const request=async(path,body,method='POST',user='editor')=>{const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/swec-code'+path,{method,headers:{'X-User-Email':user+'@swec.test','Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
  let r=await request('/records',{supplierCode:' test-001 ',service:'New service',validUntil:'2030-01-01',latestRenewalDate:'2000-01-01'});assert.equal(r.status,201);let record=r.body.record;assert.equal(record.supplierCode,'TEST-001');assert.equal(record.latestRenewalDate,undefined);assert.equal(record.version,1);
  assert.equal((await request('/records',{supplierCode:'test-001',service:'Duplicate'})).status,409);
  assert.equal((await request('/records',{supplierCode:'TEST-002',service:''})).status,400);
  assert.equal((await request('/records',{supplierCode:'TEST-002',service:'Invalid',validUntil:'2030-02-30'})).status,400);
  assert.equal((await request('/records',{supplierCode:'TEST-002',service:'Denied'},'POST','viewer')).status,403);
  const path='/records/'+record.id;
  assert.equal((await request(path,{...record,service:'Denied'},'PUT','viewer')).status,403);
  r=await request(path,{...record,validUntil:'2031-01-01',latestRenewalDate:'2000-01-01'},'PUT');assert.equal(r.status,200);record=r.body.record;assert.equal(record.latestRenewalDate,m.today());assert.equal(record.renewals.length,1);assert.equal(record.renewals[0].previousValidUntil,'2030-01-01');assert.equal(record.renewals[0].changedBy,'editor@swec.test');
  assert.equal((await request(path,{...record,version:1,validUntil:'2032-01-01'},'PUT')).status,409);
  r=await request(path,{...record,service:'Renamed'},'PUT');record=r.body.record;assert.equal(record.renewals.length,1);assert.equal(record.latestRenewalDate,m.today());
  r=await request(path,record,'PUT');assert.equal(r.body.changed,false);assert.equal(r.body.record.version,record.version);
  r=await request(path,{...record,validUntil:''},'PUT');record=r.body.record;assert.equal(record.renewals.length,2);assert.equal(record.renewals[1].validUntil,'');
  assert.equal((await request('/records/missing',{...record},'PUT')).status,404);
  const seeded=JSON.parse(db.prepare('SELECT data_json FROM swec_code_records WHERE id=?').get(source.records[0].id).data_json);
  r=await request('/records/'+seeded.id,{...seeded,version:1,validUntil:'2032-04-16'},'PUT');assert.equal(r.status,200);assert.equal(r.body.record.sourceRow,seeded.sourceRow);assert.equal(r.body.record.sourceAction,seeded.sourceAction);assert.equal(r.body.record.latestRenewalDate,m.today());
  require('../swec-code')(app,db,admin);assert.equal(JSON.parse(db.prepare('SELECT data_json FROM swec_code_records WHERE id=?').get(record.id).data_json).renewals.length,2);
});

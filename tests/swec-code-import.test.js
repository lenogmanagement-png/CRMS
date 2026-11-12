'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const importer=require('../swec-code-import'),source=require('../swec-reference/records.json');
const headers=['Supplier Code','Entity','Service','MOO','Application Status','Valid Until','Remarks'];
async function fixture(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'swec-import-test-')),filename=path.join(directory,'crm.db');
  const state={db:null,server:null};
  async function start(){
    state.db=new Database(filename);const app=express();app.use(express.json());
    state.db.exec('CREATE TABLE IF NOT EXISTS kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
    const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
    try{admin=require('../admin')(app,state.db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
    for(const [name,edit]of [['editor',true],['other',true],['viewer',false]])state.db.prepare('INSERT OR IGNORE INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@import.test',name,JSON.stringify({equipment:{view:true,edit},admin:{view:false,edit:false}}),1,'before','before');
    require('../swec-code')(app,state.db,admin);state.server=app.listen(0,'127.0.0.1');await new Promise(r=>state.server.once('listening',r));
  }
  await start();
  // Reference rows are explicit isolated test fixtures; startup stays empty.
  for(const record of source.records)state.db.prepare('INSERT INTO swec_code_records(id,data_json) VALUES(?,?)').run(record.id,JSON.stringify(record));
  state.db.prepare('INSERT INTO swec_code_sources VALUES(?,?,?)').run('initial-reference',source.filename,source.worksheet);
  state.restart=async()=>{await new Promise(r=>state.server.close(r));state.db.close();await start();};
  t.after(async()=>{await new Promise(r=>state.server.close(r));state.db.close();fs.rmSync(directory,{recursive:true});});
  state.request=async(route,body,method='POST',user='editor')=>{
    const response=await fetch('http://127.0.0.1:'+state.server.address().port+'/api/swec-code/import'+route,{method,headers:{'Content-Type':'application/json','X-User-Email':user+'@import.test'},body:body?JSON.stringify(body):undefined});
    return {status:response.status,body:await response.json()};
  };
  state.upload=rows=>state.request('/preview',{filename:'SWEC.xlsx',rows:[headers,...rows]});
  state.records=()=>state.db.prepare('SELECT * FROM swec_code_records ORDER BY rowid').all();
  return state;
}
test('import planning validates required fields, dates, headers and within-file duplicates',()=>{
  const old={...source.records[0],entity:null};
  const plan=importer.plan({filename:'records.csv',rows:[headers,
    ['new','LSB','Service','Agent','APPROVED','16/04/2030','Notes'],
    [' new ','LSK','Repeated','Agent','','',''],
    ['bad','Other','','','',''],
    ['bad-date','SP','Service','','','2030-02-30',''],
    [old.supplierCode.toLowerCase(),'SP','Existing','','',48000,''],
    ['','','','','','','']
  ]},[old]);
  assert.deepEqual(plan.map(r=>r.kind),['new','duplicate','invalid','invalid','existing']);
  assert.equal(plan[0].rowNumber,2);assert.equal(plan[0].input.entity,'lsb');assert.equal(plan[0].input.validUntil,'2030-04-16');assert.equal(plan[0].input.applicationRemarks,'Notes');
  assert.match(plan[2].message,/Entity must/);assert.match(plan[2].message,/Service is required/);assert.equal(plan[4].targetId,old.id);
  assert.equal(importer.importDate(1,false),'1900-01-01');assert.equal(importer.importDate(61,false),'1900-03-01');assert.equal(importer.importDate(0,true),'1904-01-01');assert.throws(()=>importer.importDate(60,false));
  assert.throws(()=>importer.plan({filename:'x.csv',rows:[['Service']]},[]),/Missing headers/);
  assert.throws(()=>importer.plan({filename:'x.csv',rows:[['Supplier Code','Entity','Service','Entity'],['1','LSB','Test','LSK']]},[]),/Duplicate column/);
  assert.throws(()=>importer.plan({filename:'x.exe',rows:[headers,['1','LSB','Test']]},[]),/Choose an/);
  assert.throws(()=>importer.plan({filename:'x.csv',rows:[headers,['1','LSB',{bad:true}]]},[]),/unsupported/);
  assert.throws(()=>importer.plan({filename:'x.csv',rows:[headers,...Array(5001).fill(['1','LSB','Test'])]},[]),/5,000/);
});
test('preview writes no SWEC records; default skip, invalid rows and safe retries preserve existing records',async t=>{
  const f=await fixture(t),before=f.records(),code=source.records[0].supplierCode;
  assert.equal((await f.request('/preview',{filename:'x.xlsx',rows:[headers]},'POST','viewer')).status,403);
  const uploaded=await f.upload([[code,'LSB','Do not overwrite','Agent','APPROVED','2030-01-01','Overwrite'],['IMPORT-1','LSK','New service','Agent','APPROVED','2030-01-01','Imported note'],['import-1','SP','Repeated','','','',''],['INVALID','UNKNOWN','Service','','','',''],['INVALID-DATE','SP','Service','','','2030-02-30','']]);
  assert.equal(uploaded.status,200);const p=uploaded.body;
  assert.deepEqual(f.records(),before);assert.deepEqual(p.summary,{total:5,new:1,existing:1,duplicates:1,invalid:2});assert.equal(p.policy,'skip');
  assert.equal((await f.request('/confirm',{token:p.token})).status,400);
  assert.equal((await f.request('/confirm',{token:p.token,confirm:true},'POST','viewer')).status,403);
  let response=await f.request('/confirm',{token:p.token,confirm:true});assert.equal(response.status,200);assert.deepEqual(response.body.totals,{created:1,updated:0,skipped:2,failed:2});assert.equal(response.body.errors.length,2);
  assert.deepEqual(f.records().slice(0,before.length),before);
  const added=f.records().at(-1);assert.equal(added.entity,'lsk');assert.equal(JSON.parse(added.data_json).applicationRemarks,'Imported note');
  const after=f.records();response=await f.request('/confirm',{token:p.token,confirm:true});assert.deepEqual(f.records(),after);assert.equal(response.body.totals.created,1);
  assert.equal((await f.request('/confirm',{token:p.token,confirm:true,policy:'update'})).status,409);
});
test('explicit update uses shared save, preserves omitted fields, and records validity renewals',async t=>{
  const f=await fixture(t),old=source.records[0],before=f.records();
  let p=(await f.upload([[old.supplierCode,'SP','Explicit update','Dealer','PENDING','2032-01-01','Changed remarks']])).body;
  let response=await f.request('/confirm',{token:p.token,confirm:true,policy:'update'});assert.equal(response.status,200);assert.deepEqual(response.body.totals,{created:0,updated:1,skipped:0,failed:0});
  let updated=f.records().find(r=>r.id===old.id),document=JSON.parse(updated.data_json);assert.equal(updated.entity,'sp');assert.equal(document.manufacturer,old.manufacturer);assert.equal(document.sourceRow,old.sourceRow);assert.equal(document.applicationRemarks,'Changed remarks');assert.equal(document.renewals.length,1);assert.equal(document.renewals[0].previousValidUntil,old.validUntil);
  assert.deepEqual(f.records().filter(r=>r.id!==old.id),before.filter(r=>r.id!==old.id));
  p=(await f.request('/preview',{filename:'partial.xls',rows:[['Supplier Code','Entity','Service'],[old.supplierCode,'LSK','Another service']]})).body;
  response=await f.request('/confirm',{token:p.token,confirm:true,policy:'update'});assert.equal(response.status,200);
  document=JSON.parse(f.records().find(r=>r.id===old.id).data_json);assert.equal(document.validUntil,'2032-01-01');assert.equal(document.applicationRemarks,'Changed remarks');assert.equal(document.moo,'Dealer');assert.equal(document.renewals.length,1);
  p=(await f.request('/preview',{filename:'noop.csv',rows:[['Supplier Code','Entity','Service'],[old.supplierCode,'LSK','Another service']]})).body;
  response=await f.request('/confirm',{token:p.token,confirm:true,policy:'update'});assert.deepEqual(response.body.totals,{created:0,updated:0,skipped:1,failed:0});
});
test('cancelled, expired, foreign and stale previews cannot change SWEC registrations',async t=>{
  const f=await fixture(t),before=f.records();
  let p=(await f.upload([['CANCELLED','LSB','Service']])).body;
  assert.equal((await f.request('/confirm',{token:p.token,confirm:true},'POST','other')).status,409);
  assert.equal((await f.request('/preview/'+p.token,undefined,'DELETE')).body.cancelled,true);
  assert.equal((await f.request('/confirm',{token:p.token,confirm:true})).status,409);assert.deepEqual(f.records(),before);
  p=(await f.upload([['EXPIRED','LSB','Service']])).body;f.db.prepare('UPDATE swec_code_imports SET expires_at=0 WHERE id=?').run(p.token);
  assert.equal((await f.request('/confirm',{token:p.token,confirm:true})).status,409);assert.deepEqual(f.records(),before);
  p=(await f.upload([['STALE','LSB','Service']])).body;
  const changed={...source.records[0],service:'Concurrent manual change'};f.db.prepare('UPDATE swec_code_records SET data_json=? WHERE id=?').run(JSON.stringify(changed),changed.id);
  const concurrent=f.records();assert.equal((await f.request('/confirm',{token:p.token,confirm:true})).status,409);assert.deepEqual(f.records(),concurrent);
});
test('preview, confirmation and idempotent receipt survive application restart',async t=>{
  const f=await fixture(t),before=f.records();const p=(await f.upload([['RESTARTED','SP','Durable import']])).body;
  await f.restart();assert.deepEqual(f.records(),before);
  let r=await f.request('/confirm',{token:p.token,confirm:true});assert.equal(r.status,200);assert.equal(r.body.totals.created,1);
  const saved=f.records();await f.restart();r=await f.request('/confirm',{token:p.token,confirm:true});assert.equal(r.status,200);assert.deepEqual(f.records(),saved);assert.equal(r.body.totals.created,1);
});
test('downloaded Excel template has the expected columns and entity validation',async t=>{
  const f=await fixture(t),response=await fetch('http://127.0.0.1:'+f.server.address().port+'/api/swec-code/import/template',{headers:{'X-User-Email':'viewer@import.test'}});
  assert.equal(response.status,200);assert.match(response.headers.get('content-disposition'),/SWEC-Code-Import-Template.xlsx/);
  const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));const sheet=workbook.getWorksheet('SWEC Code Data');
  assert.deepEqual(sheet.getRow(1).values.slice(1),headers);assert.equal(sheet.getCell('B2').dataValidation.formulae[0],'"LSB,LSK,SP"');
  const before=f.records();assert.equal(sheet.getCell('A2').value,null);assert.equal(f.records().length,before.length);
});

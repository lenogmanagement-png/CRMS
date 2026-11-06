'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs'),install=require('../bapteec-inquiry'),m=require('../public/bapteec-inquiry-model');
const reference=fs.readFileSync(path.join(__dirname,'../bapteec-inquiry-reference/BAPTEEC Enquiry.xlsx'));
const item=(extra={})=>({enquiry:'ENQ-001',material:'000123',itemName:'Relief valve',itemPart:'Nozzle',model:'MODEL-A',part:'PART-A',cost:'100.25',price:'150.50',...extra});
async function workbook(items,modify){const w=new ExcelJS.Workbook(),s=w.addWorksheet('BAPTEEC Listing');m.labels.forEach((h,i)=>s.getCell(9,i+1).value=h);items.forEach((r,n)=>m.fields.forEach((f,i)=>s.getCell(n+10,i+1).value=r[f]??null));if(modify)modify(s,w);return Buffer.from(await w.xlsx.writeBuffer());}
async function fixture(t){
 const db=new Database(':memory:');db.pragma('foreign_keys=ON');db.exec(fs.readFileSync(path.join(__dirname,'../server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);const app=express();app.use(express.json());
 const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
 for(const [email,view,edit]of [['editor@inq.test',true,true],['second@inq.test',true,true],['viewer@inq.test',true,false],['denied@inq.test',false,false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(email,email,JSON.stringify({equipment:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
 require('../bapteec-bom')(app,db,admin);require('../equipment-rates')(app,db,admin);install(app,db,admin);
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
 async function req(route='',body,method=body?'POST':'GET',email='editor@inq.test'){
  const binary=Buffer.isBuffer(body),r=await fetch('http://127.0.0.1:'+server.address().port+'/api/bapteec-inquiry'+route,{method,headers:{'X-User-Email':email,'Content-Type':binary?'application/octet-stream':'application/json','X-Filename':'Enquiry.xlsx'},body:binary?body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};
 }
 const preview=async rows=>{const r=await req('/preview',Buffer.isBuffer(rows)?rows:await workbook(rows));assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
 const commit=(p,extra={})=>req('/import',{token:p.token,confirm:true,...extra});
 const snapshot=()=>db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'bapteec_inquiry_%' AND name NOT LIKE 'sqlite_%' AND name!='activity_log'").all().map(({name})=>[name,db.prepare('SELECT * FROM "'+name+'"').all()]);
 return {db,admin,req,preview,commit,snapshot};
}

test('reference: recognize exactly eight highlighted headers, ignore formula-only rows and expose competing prices',async()=>{
 const p=await install.parse(reference);assert.equal(p.sourceRows,182);assert.equal(p.groups.length,169);assert.equal(p.duplicates,9);assert.equal(p.groups.filter(g=>g.variants.length>1).length,4);assert.deepEqual(p.errors,[]);assert.equal(new Set(p.groups.map(g=>g.variants[0].record.enquiry)).size,30);
 const r=p.groups[0].variants[0].record;assert.deepEqual(Object.keys(r),m.fields);assert.equal(r.enquiry,'6100066343');assert.equal(r.cost,'20290.76');assert.equal(r.price,'40500.00');assert.equal(r.part,'16-22558');
});
test('text identity, amounts, zero, blanks and exact decimal spread retain their meaning',()=>{
 assert.equal(m.amount('1,234.50'),'1234.50');assert.equal(m.amount('000.00'),'0.00');assert.equal(m.amount(''),null);assert.equal(m.amount(0), '0.00');assert.equal(m.amount(9628),'9628.00');
 for(const value of [-1,NaN,Infinity,'MYR 100','1,00','1.001','1e3','-0.01','1000000000000','9'.repeat(40)])assert.throws(()=>m.amount(value));
 assert.equal(m.key(item()),m.key(item({enquiry:' enq-001 ',model:'model-a'})));assert.notEqual(m.key(item()),m.key(item({part:'B'})));assert.notEqual(m.key(item()),m.key(item({enquiry:'ENQ-002'})));
 const rows=[item({cost:'0.00',price:'0.30'}),item({part:'B',cost:'0.20',price:'0.10'}),item({enquiry:'ENQ-002',cost:null,price:'100.00'})];
 assert.deepEqual(m.summarize(rows),{total:3,enquiries:2,priced:2,spread:null,cost:null,price:null});assert.equal(m.summarize(rows,{confirmed:true,basis:'line-total'}).spread,'0.20');assert.equal(m.summarize(rows,{confirmed:true,basis:'per-unit'}).spread,null);
 assert.equal(m.format('1234567.89'),'1,234,567.89');assert.throws(()=>m.record(item({enquiry:' '})));assert.throws(()=>m.record(item({itemName:' '})));assert.throws(()=>m.record(item({cost:-2})));
 assert.equal(m.filter(rows,{enquiry:'enq-001',material:'000123',itemName:'RELIEF VALVE',model:'model-a',part:'PART-A',search:'nozzle'}).length,1);
});
test('preview writes nothing; conflicts require a choice; reference import is distinct, replayable and preserves legacy tables',async t=>{
 const f=await fixture(t),before=f.snapshot(),p=await f.preview(reference);assert.equal(f.db.prepare('SELECT count(*) n FROM bapteec_inquiry_records').get().n,0);
 assert.equal((await f.commit(p)).status,409);assert.equal(f.db.prepare('SELECT count(*) n FROM bapteec_inquiry_records').get().n,0);
 const choices=p.rows.filter(r=>r.variants.length>1).map(r=>({key:r.key,action:'overwrite',rowNumber:r.variants[0].rowNumber}));
 const saved=await f.commit(p,{choices});assert.equal(saved.status,200);assert.deepEqual(saved.data.summary,{added:169,updated:0,unchanged:0,retained:0,duplicates:9});assert.deepEqual((await f.commit(p,{choices})).data,saved.data);
 const data=(await f.req()).data;assert.equal(data.records.length,169);assert.equal(data.finance.confirmed,false);assert.equal(m.summarize(data.records).enquiries,30);
 const again=await f.preview(reference),rerun=await f.commit(again,{choices});assert.equal(rerun.status,200);assert.equal(rerun.data.summary.unchanged,169);assert.equal(f.db.prepare('SELECT count(*) n FROM bapteec_inquiry_revisions').get().n,169);assert.deepEqual(f.snapshot(),before);
 const source=JSON.parse(f.db.prepare('SELECT source_json FROM bapteec_inquiry_imports LIMIT 1').get().source_json);assert.equal(source.groups.length,169);assert.deepEqual(Object.keys(source.groups[0].variants[0].record),m.fields);
});
test('manual Add/Edit has versioned author history, normalized duplicate prevention, multiple items per enquiry and no-change saves',async t=>{
 const f=await fixture(t);const created=await f.req('/records',item());assert.equal(created.status,200);const id=created.data.id;
 assert.equal((await f.req('/records',item({enquiry:' enq-001 ',part:'part-a'}))).status,409);
 assert.equal((await f.req('/records',item({part:'B',itemPart:'Disc'}))).status,200);assert.equal((await f.req('/records',item({enquiry:'ENQ-002'}))).status,200);
 assert.equal((await f.req('/records/'+id,{...item(),price:'160',version:1},'PUT')).status,200);
 assert.equal((await f.req('/records/'+id,{...item(),price:'170',version:1},'PUT')).status,409);
 assert.equal((await f.req('/records/'+id,{...item(),price:'160',version:2},'PUT')).data.changed,false);
 const history=(await f.req('/records/'+id+'/history')).data.history;assert.deepEqual(history.map(h=>h.version),[2,1]);assert.equal(history[1].data.price,'150.50');assert.equal(history[0].data.price,'160.00');assert.equal(history[0].source_type,'manual');assert.equal(history[0].user_email,'editor@inq.test');
 const metadata=(await f.req()).data.records.find(r=>r.id===id);assert.equal(metadata.updatedAt,history[0].created_at);assert.equal(metadata.createdAt,history[1].created_at);
 assert.equal((await f.req('/records/no-such-item',{...item(),version:1},'PUT')).status,404);assert.equal((await f.req('/records',item({enquiry:''}))).status,400);
});
test('Excel updates imported items, protects manual edits, preserves omitted items and supports explicit Keep/Replace choices',async t=>{
 const f=await fixture(t);let p=await f.preview([item(),item({part:'B',itemPart:'Disc'})]);assert.equal((await f.commit(p)).status,200);
 p=await f.preview([item({cost:'110.25'})]);assert.equal((await f.commit(p)).data.summary.updated,1);
 let row=(await f.req()).data.records.find(r=>r.part==='PART-A');assert.equal(row.version,2);
 await f.req('/records/'+row.id,{...row,price:'175.00'},'PUT');
 p=await f.preview([item({cost:'120.25'})]);assert.equal(p.summary.manualConflicts,1);assert.equal((await f.commit(p)).status,409);
 const kept=await f.commit(p,{choices:[{key:p.rows[0].key,action:'keep'}]});assert.equal(kept.data.summary.retained,1);
 row=(await f.req()).data.records.find(r=>r.id===row.id);assert.equal(row.price,'175.00');assert.equal(row.cost,'110.25');
 p=await f.preview([item({cost:'120.25'})]);const replaced=await f.commit(p,{choices:[{key:p.rows[0].key,action:'overwrite',rowNumber:10}]});assert.equal(replaced.status,200);assert.equal(replaced.data.summary.updated,1);
 const data=(await f.req()).data.records;assert.equal(data.length,2);row=data.find(r=>r.id===row.id);assert.equal(row.cost,'120.25');assert.equal(row.price,'150.50');assert.equal(row.manualProtected,true);
 const history=(await f.req('/records/'+row.id+'/history')).data.history;assert.equal(history.length,4);assert.equal(history[0].source_type,'excel');assert.equal(history[1].source_type,'manual');
});
test('editing an identity keeps its old Excel alias protected and cannot create duplicate aliases',async t=>{
 const f=await fixture(t);await f.commit(await f.preview([item()]));let old=(await f.req()).data.records[0];
 await f.req('/records/'+old.id,{...old,model:'Corrected model'},'PUT');
 let p=await f.preview([item()]);assert.equal(p.rows[0].id,old.id);assert.equal(p.summary.manualConflicts,1);assert.equal((await f.commit(p)).status,409);await f.commit(p,{choices:[{key:p.rows[0].key,action:'keep'}]});
 assert.equal((await f.req()).data.records.length,1);assert.equal((await f.req('/records',item())).status,409);
 p=await f.preview([item(),item({model:'Corrected model'})]);assert.equal(p.token,null);assert.match(p.errors[0].message,/same edited item/);
});
test('validation rejects malformed selected cells atomically and allows reordered fields and optional blanks',async t=>{
 const f=await fixture(t);for(const [name,modify]of [
  ['missing header',s=>s.getCell('A9').value='Wrong'],['negative',s=>s.getCell('G10').value=-1],['formula',s=>s.getCell('G10').value={formula:'1+1',result:2}],['precision',s=>s.getCell('H10').value='1.001'],['unsafe identifier',s=>s.getCell('A10').value=9007199254740992],['missing enquiry',s=>s.getCell('A10').value=''],['oversized',s=>s.getCell('C10').value='x'.repeat(2001)]]){
   const response=await f.req('/preview',await workbook([item()],modify));assert.ok(response.status===400||response.data.token===null,name);assert.equal(f.db.prepare('SELECT count(*) n FROM bapteec_inquiry_records').get().n,0);
 }
 const blank=item({material:'',itemPart:'',model:'',part:'',cost:null,price:'0'});let p=await f.preview([blank,blank]);assert.equal(p.summary.duplicates,1);assert.equal((await f.commit(p)).status,200);assert.equal((await f.req()).data.records[0].cost,null);
 const reordered=await workbook([item({enquiry:'REORDER'})],s=>{for(const r of [9,10]){const a=s.getCell(r,1).value;s.getCell(r,1).value=s.getCell(r,8).value;s.getCell(r,8).value=a;}s.getCell('I9').value='Ignore';s.getCell('I10').value={formula:'1+1',result:2};});p=await f.preview(reordered);assert.equal((await f.commit(p)).status,200);
 assert.equal((await f.req()).data.records.find(r=>r.enquiry==='REORDER').price,'150.50');
});
test('permissions, preview ownership, cancellation and stale preview protect every write',async t=>{
 const f=await fixture(t);for(const email of ['viewer@inq.test','denied@inq.test']){
  assert.equal((await f.req('/records',item(),'POST',email)).status,403);assert.equal((await f.req('/preview',await workbook([item()]),'POST',email)).status,403);assert.equal((await f.req('/finance',{},'PUT',email)).status,403);
 }
 assert.equal((await f.req('',undefined,'GET','viewer@inq.test')).status,200);assert.equal((await f.req('',undefined,'GET','denied@inq.test')).status,403);
 let p=await f.preview([item()]);assert.equal((await f.req('/import',{token:p.token,confirm:true},'POST','second@inq.test')).status,409);assert.equal((await f.req('/import',{token:p.token})).status,400);
 await f.req('/preview/'+p.token,undefined,'DELETE');assert.equal((await f.commit(p)).status,409);
 p=await f.preview([item()]);await f.req('/records',item({enquiry:'CONCURRENT'}));assert.equal((await f.commit(p)).status,409);assert.equal((await f.req()).data.records.length,1);
});
test('financial comparisons require explicit current currency/basis confirmation; data changes invalidate it',async t=>{
 const f=await fixture(t);await f.req('/records',item());let data=(await f.req()).data;assert.equal(data.finance.confirmed,false);assert.equal(m.summarize(data.records,data.finance).spread,null);
 const body={confirmed:true,currency:'MYR',basis:'line-total',taxBasis:'net',version:0,recordRevision:data.finance.recordRevision};
 assert.equal((await f.req('/finance',{...body,confirmed:false},'PUT')).status,400);assert.equal((await f.req('/finance',{...body,recordRevision:'stale'},'PUT')).status,409);
 assert.equal((await f.req('/finance',body,'PUT')).status,200);data=(await f.req()).data;assert.equal(data.finance.confirmed,true);assert.equal(m.summarize(data.records,data.finance).spread,'50.25');
 await f.req('/records',item({part:'B',cost:'10',price:'20'}));data=(await f.req()).data;assert.equal(data.finance.confirmed,false);assert.equal(m.summarize(data.records,data.finance).spread,null);
 assert.equal((await f.req('/finance',{...body,version:data.finance.version,recordRevision:data.finance.recordRevision,basis:'per-unit'},'PUT')).status,200);data=(await f.req()).data;assert.equal(data.finance.confirmed,true);assert.equal(m.summarize(data.records,data.finance).spread,null);
});
test('audit failures roll back imports and manual revisions with all associated records',async t=>{
 const f=await fixture(t);f.db.exec("CREATE TRIGGER inq_audit_failure BEFORE INSERT ON activity_log BEGIN SELECT RAISE(ABORT,'audit unavailable'); END;");
 assert.equal((await f.req('/records',item())).status,400);assert.equal((await f.req()).data.records.length,0);
 const p=await f.preview([item()]);assert.equal((await f.commit(p)).status,400);assert.equal((await f.req()).data.records.length,0);assert.equal(f.db.prepare('SELECT count(*) n FROM bapteec_inquiry_imports').get().n,0);
 f.db.exec('DROP TRIGGER inq_audit_failure');assert.equal((await f.commit(p)).status,200);
});

test('saved inquiry items, aliases, revisions, source snapshots and financial confirmation survive reopening SQLite',async t=>{
 const f=await fixture(t);await f.commit(await f.preview([item()]));const row=(await f.req()).data.records[0];await f.req('/records/'+row.id,{...row,model:'Corrected',price:'175.50'},'PUT');
 const finance=(await f.req()).data.finance;await f.req('/finance',{confirmed:true,currency:'MYR',basis:'line-total',taxBasis:'net',version:finance.version,recordRevision:finance.recordRevision},'PUT');
 const tables=['bapteec_inquiry_records','bapteec_inquiry_keys','bapteec_inquiry_revisions','bapteec_inquiry_imports','bapteec_inquiry_settings'],before=tables.map(name=>[name,f.db.prepare('SELECT * FROM '+name).all()]);
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'inquiry-reopen-'));t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));const file=path.join(folder,'crm.db');await f.db.backup(file);
 const copy=new Database(file);try{const app=express();install(app,copy,f.admin);assert.deepEqual(tables.map(name=>[name,copy.prepare('SELECT * FROM '+name).all()]),before);assert.equal(copy.pragma('integrity_check',{simple:true}),'ok');}finally{copy.close();}
});

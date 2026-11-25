'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs'),m=require('../public/supplier-po-performance-model'),sModel=require('../public/supplier-po-model');
const headers=['Supplier PO No.','Supplier','Customer','Procurement PIC','PO Date','Expected Delivery Date','Delivery State'];
const mapping={supplierPo:0,supplier:1,customer:2,pic:3,poDate:4,expectedDate:5,deliveryState:6};
const row=(po='PO-1',state='Awaiting',expected='2026-01-20',pic='Alex')=>[po,'Supplier A','Customer A',pic,'2026-01-01',expected,state];
async function workbook(rows,sheetName='PO Monitoring Report',modify){const b=new ExcelJS.Workbook(),s=b.addWorksheet(sheetName);s.addRow(headers);rows.forEach(r=>s.addRow(r));if(modify)modify(s,b);return Buffer.from(await b.xlsx.writeBuffer());}
async function fixture(t,existingDb,monitoringOnly=false){
 const db=existingDb||new Database(':memory:'),app=express();app.use(express.json({limit:'25mb'}));
 if(!existingDb)db.exec(fs.readFileSync(require.resolve('../server'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
 const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
 if(!existingDb)for(const [email,view,edit]of [['editor@e.com',true,true],['second@e.com',true,true],['viewer@e.com',true,false],['denied@e.com',false,false]])db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
 if(!monitoringOnly){require('../customer-po')(app,db,admin);require('../supplier-po')(app,db,admin);require('../trading-po-margin')(app,db,admin);}require('../supplier-po-performance')(app,db,admin);
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));if(!existingDb)db.close();});const base='http://127.0.0.1:'+server.address().port;
 async function req(suffix='',body,email='editor@e.com',method=body?'POST':'GET',prefix='/api/supplier-po-performance',extraHeaders={}){
  const binary=Buffer.isBuffer(body),r=await fetch(base+prefix+suffix,{method,headers:{'X-User-Email':email,'Content-Type':binary?'application/octet-stream':'application/json','X-Filename':'Monitoring.xlsx',...extraHeaders},body:binary?body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};
 }
 async function seed(po='PO-1',entity='lsb',amount='MYR 100'){
  const values={'#':1,Supplier:'Supplier A',Customer:'Customer A','RFx No.':'QT-1','Customer PO No.':'CPO-1','PO No.':po,Amount:amount,'Approval Date':'01/01/2026'};
  const p=await req('/preview',{rows:[sModel.headers.map(h=>values[h])],mapping:sModel.defaultMapping(sModel.headers),entity,firstRow:2,filename:'Masterlist.xlsx',sheetName:'Sheet1'},undefined,undefined,'/api/supplier-pos');assert.equal(p.status,200);
  return req('/import',{token:p.data.token,choices:[{rowNumber:2,action:'new'}],confirmUnverifiedRecords:true},undefined,undefined,'/api/supplier-pos');
 }
 const inspect=async(rows,modify)=>{const r=await req('/inspect',await workbook(rows,'PO Monitoring Report',modify));assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
 const config=(token,extra={})=>({token,entity:'lsb',headerRow:1,mapping,dateFormat:'ISO',statusMapping:{Awaiting:'Outstanding',Partial:'Partially Delivered',Done:'Fully Delivered',Unknown:'Unknown'},confirmMappings:true,confirmWholePo:true,confirmDates:true,evidence:'Supplier acknowledgement verified 19 October 2026',...extra});
 const preview=async(rows,extra={})=>{const i=await inspect(rows);const p=await req('/preview',config(i.token,extra));assert.equal(p.status,200,JSON.stringify(p.data));return p.data;};
 const save=p=>req('/import',{token:p.token,confirm:true});
 const upload=async(rows,modify)=>req('/upload',await workbook(rows,'PO Monitoring Report',modify));
 const uploadFor=async(rows,entity,modify,email)=>req('/upload',await workbook(rows,'PO Monitoring Report',modify),email,'POST','/api/supplier-po-performance',{'X-Monitoring-Entity':entity});
 const review=(p,extra={},email)=>req('/review',{token:p.token,confirmFormat:true,config:config(p.token,extra)},email);
 return {db,req,seed,inspect,config,preview,save,upload,uploadFor,review};
}
test('follow-up dates persist through imports, clear explicitly, and enforce revision and permissions',async t=>{
 const f=await fixture(t);
 const first=await f.save(await f.preview([row()]));
 assert.equal(first.status,200);
 let current=(await f.req()).data.records[0];
 const patch=(body,email)=>f.req('/records/'+current.id+'/follow-up',body,email,'PATCH');
 assert.equal((await patch({revision:current.revision,nextFollowUpDate:'2026-12-01'},'viewer@e.com')).status,403);
 assert.equal((await patch({revision:current.revision,nextFollowUpDate:'2026-02-30'})).status,400);
 const saved=await patch({revision:current.revision,nextFollowUpDate:'2026-12-01'});
 assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.records[0].nextFollowUpDate,'2026-12-01');
 assert.equal((await patch({revision:current.revision,nextFollowUpDate:'2026-12-02'})).status,409);
 const reimport=await f.save(await f.preview([row('PO-1','Partial','2026-02-01')]));
 assert.equal(reimport.status,200);
 current=(await f.req()).data.records[0];
 assert.equal(current.nextFollowUpDate,'2026-12-01');
 assert.equal(current.deliveryState,'Partially Delivered');
 assert.equal(current.expectedDate,'2026-01-20','Existing confirmed delivery promise stays protected by importer');
 const cleared=await patch({revision:current.revision,nextFollowUpDate:null});
 assert.equal(cleared.status,200);assert.equal(cleared.data.records[0].nextFollowUpDate,null);
 const history=await f.req('/records/'+current.id+'/history');
 assert.ok(history.data.versions.some(v=>v.data.followUp?.nextFollowUpDate==='2026-12-01'));
 assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_records').get().n,0,'Financial records stay untouched');
});
test('counts distinct POs and computes overdue from Expected Date and open delivery status',()=>{
 const obs=[['1','Outstanding','2026-10-18'],['2','Partially Delivered','2026-10-18'],['3','Fully Delivered','2026-10-18'],['4','Outstanding','2026-10-19'],['5','Unknown','2026-10-18'],['6','Outstanding','bad']].map(([po,state,date])=>({id:po,entity:'lsb',data:{supplierPo:po,monitoring:{verified:true,deliveryState:state,expectedDate:date,poDate:'2026-01-01',pic:'A'}}}));
 obs.push({id:'dup',entity:'lsb',data:{supplierPo:'1'}},{id:'missing',entity:'lsb',data:{}});
 const result=m.records(obs,'2026-10-19');assert.equal(result.missing,1);assert.equal(result.records.length,6);assert.equal(result.records[0].deliveryState,'Unknown');assert.equal(result.records[0].ambiguous,true);assert.equal(result.records.filter(r=>r.overdue).length,1);
 assert.deepEqual(m.summarize(m.filter(result.records,{state:'Overdue'})),{total:1,fully:0,outstanding:0,partial:1,overdue:1,unknown:0,cancelled:0,late:0});
 assert.equal(m.filter(result.records,{from:'2026-01-01',to:'2026-01-01',pic:'A',search:'partially'}).length,1);
 assert.equal(m.date('31/02/2026','DMY'),null);assert.equal(m.date('10/11/2026','ISO'),null);assert.equal(m.date('10/11/2026','DMY'),'2026-11-10');assert.equal(m.date('10/11/2026','MDY'),'2026-10-11');assert.equal(m.date(60),null);assert.equal(m.date(1),'1900-01-01');assert.equal(m.date(1,'ISO',true),'1904-01-02');
});
test('preview writes nothing; audited updates persist without changing financial observations, reviews or margin output',async t=>{
 const f=await fixture(t);await f.seed();await f.seed('PO-2');
 const protectedData=()=>['supplier_po_records','supplier_po_imports','supplier_po_revisions','customer_po_records','customer_po_imports','customer_po_revisions','trading_po_margin_reviews','trading_po_margin_review_history','tenders','trading_deals','kv_store','app_users'].map(n=>[n,f.db.prepare('SELECT * FROM '+n).all()]);
 const baseline=protectedData(),margin=await f.req('',undefined,undefined,undefined,'/api/trading-po-margin'),imports=f.db.prepare('SELECT count(*) n FROM supplier_po_imports').get().n;
 assert.equal((await f.req()).data.records.length,0);const p=await f.preview([row(),row('PO-2','Done')]);assert.deepEqual(p.summary,{adds:2,updates:0,unchanged:0,blocked:0});assert.deepEqual(protectedData(),baseline);assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_imports').get().n,imports);
 const saved=await f.save(p);assert.equal(saved.status,200);assert.equal(saved.data.records[0].deliveryState,'Outstanding');assert.equal(saved.data.records[0].overdue,true);assert.equal(saved.data.records[1].overdue,false);assert.deepEqual(protectedData(),baseline);
 assert.deepEqual((await f.req('',undefined,undefined,undefined,'/api/trading-po-margin')).data,margin.data);
 assert.equal((await f.save(p)).data.importId,saved.data.importId);assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_imports').get().n,imports);
 const duplicate=await f.preview([row(),row('PO-2','Done')]);assert.deepEqual(duplicate.summary,{adds:0,updates:0,unchanged:2,blocked:0});assert.equal((await f.save(duplicate)).status,400);
 const changed=await f.preview([row('PO-1','Partial','','Bea')]);assert.equal(changed.rows[0].monitoring.expectedDate,'2026-01-20');await f.save(changed);assert.equal((await f.req()).data.records[0].pic,'Bea');
 const record=(await f.req()).data.records.find(r=>r.supplierPo==='PO-1'),history=await f.req('/records/'+record.id+'/history');assert.equal(history.data.versions.length,2);assert.equal(history.data.versions[1].data.monitoring.pic,'Alex');assert.equal((await f.req('/imports')).data.imports.length,2);assert.equal((await f.req('/imports/'+saved.data.importId+'/source')).data.source.rows.length,3);assert.deepEqual(protectedData(),baseline);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'spp-')),file=path.join(dir,'crm.db');await f.db.backup(file);const copy=new Database(file);const g=await fixture(t,copy);assert.deepEqual((await g.req()).data,(await f.req()).data);t.after(()=>{copy.close();fs.rmSync(dir,{recursive:true,force:true});});
});
test('duplicate and conflicting identities block affected rows; mapping confirmations remain enforced',async t=>{
 const f=await fixture(t);await f.seed('AMB','lsb','MYR 1');await f.seed('AMB','lsb','MYR 2');await f.save(await f.preview([row()]));await f.save(await f.preview([row()],{entity:'lsk'}));
 for(const rows of [[row(),[...row().slice(0,1),'Other supplier',...row().slice(2)]],[[...row().slice(0,1),'Other supplier',...row().slice(2)]]]){
  const p=await f.preview(rows);assert.ok(p.summary.blocked>0);assert.equal((await f.save(p)).status,400);
 }
 let i=await f.inspect([row()]);assert.equal((await f.req('/preview',f.config(i.token,{confirmDates:false}))).status,400);assert.equal((await f.req('/preview',f.config(i.token,{confirmWholePo:false}))).status,400);assert.equal((await f.req('/preview',f.config(i.token,{mapping:{...mapping,poDate:0}}))).status,400);
 const p=await f.preview([row('AMB'),row('MISSING')]);assert.equal(p.summary.adds,2);assert.equal((await f.save(p)).status,200);const records=(await f.req()).data.records;assert.equal(records.find(r=>r.entity==='lsk').deliveryState,'Outstanding');assert.equal(records.find(r=>r.supplierPo==='AMB').ambiguous,false);
});
test('permissions, upload ownership, cancellation, stale previews and wrong worksheets are enforced',async t=>{
 const f=await fixture(t);await f.seed();assert.equal((await f.req('',undefined,'')).status,401);assert.equal((await f.req('',undefined,'denied@e.com')).status,403);assert.equal((await f.req('',undefined,'viewer@e.com')).status,200);
 assert.equal((await f.req('/inspect',await workbook([row()]),'viewer@e.com')).status,403);
 assert.equal((await f.req('/inspect',await workbook([row()],'Other sheet'))).status,400);
 assert.equal((await f.req('/inspect',await workbook([row()],'PO Monitoring Report',s=>{s.getCell('F2').value={formula:'TODAY()',result:46000};}))).status,400);
 const p=await f.preview([row()]);assert.equal((await f.req('/import',{token:p.token,confirm:true},'second@e.com')).status,409);assert.equal((await f.req('/import',{token:p.token,confirm:false})).status,400);
 const other=await f.preview([row('PO-1','Done')]);await f.save(other);assert.equal((await f.save(p)).status,409);
 const q=await f.preview([row('PO-1','Partial')]);await f.req('/preview/'+q.token,undefined,undefined,'DELETE');assert.equal((await f.save(q)).status,409);
 const independent=await f.preview([row()]);await f.seed('PO-NEW');assert.equal((await f.save(independent)).status,200);
});
test('monitoring works without financial tables and keeps its own revision and entity boundaries',async t=>{
 const f=await fixture(t,undefined,true);assert.equal((await f.req()).data.records.length,0);
 assert.equal(f.db.prepare("SELECT count(*) n FROM sqlite_master WHERE name IN ('supplier_po_records','customer_po_records')").get().n,0);
 const initial=await f.save(await f.preview([row()]));assert.equal(initial.status,200);assert.equal(initial.data.summary.added,1);
 await f.save(await f.preview([row('PO-1','Done')],{entity:'lsk'}));
 const records=(await f.req()).data.records;assert.equal(records.length,2);assert.equal(records.find(r=>r.entity==='lsb').deliveryState,'Outstanding');assert.equal(records.find(r=>r.entity==='lsk').deliveryState,'Fully Delivered');
 await f.save(await f.preview([row('PO-1','Partial')]));const original=records.find(r=>r.entity==='lsb');
 const history=await f.req('/records/'+original.id+'/history');assert.deepEqual(history.data.versions.map(v=>v.revision),[2,1]);assert.equal(history.data.versions[1].data.monitoring.deliveryState,'Outstanding');
 assert.equal((await f.req('/records/'+original.id+'/history',undefined,'denied@e.com')).status,403);assert.equal((await f.req('/imports',undefined,'denied@e.com')).status,403);
 assert.equal(f.db.prepare("SELECT count(*) n FROM sqlite_master WHERE name IN ('supplier_po_records','customer_po_records')").get().n,0);
});
test('financial changes do not change monitoring output or invalidate its previews',async t=>{
 const f=await fixture(t);await f.seed();await f.save(await f.preview([row()]));const before=(await f.req()).data;
 const financial=f.db.prepare('SELECT * FROM supplier_po_records').get(),data=JSON.parse(financial.data_json);
 const pending=await f.preview([row('PO-1','Partial')]);
 f.db.prepare('UPDATE supplier_po_records SET data_json=?,revision=revision+1 WHERE id=?').run(JSON.stringify({...data,supplier:'Different financial supplier',sourceAmount:'MYR 200'}),financial.id);
 assert.deepEqual((await f.req()).data,before);assert.equal((await f.save(pending)).status,200);
 assert.equal((await f.req()).data.records[0].supplier,'Supplier A');
});
test('Excel date cells, date systems and explicit text formats keep verified calendar dates',async t=>{
 const f=await fixture(t,undefined,true);
 for(const date1904 of [false,true]){
  const i=await f.inspect([row()],(sheet,book)=>{book.properties.date1904=date1904;sheet.getCell('E2').value=new Date('2026-01-01T00:00:00Z');sheet.getCell('F2').value=new Date('2026-01-20T00:00:00Z');});
  const p=await f.req('/preview',f.config(i.token));assert.equal(p.status,200);assert.equal(p.data.summary.blocked,0);
  assert.equal(p.data.rows[0].monitoring.poDate,'2026-01-01');assert.equal(p.data.rows[0].monitoring.expectedDate,'2026-01-20');
 }
 for(const [format,po,expected,want]of [['DMY','01/02/2026','03/04/2026','2026-04-03'],['MDY','01/02/2026','03/04/2026','2026-03-04']]){
  const cells=row();cells[4]=po;cells[5]=expected;const p=await f.preview([cells],{dateFormat:format});assert.equal(p.summary.blocked,0);assert.equal(p.rows[0].monitoring.expectedDate,want);
 }
 const cells=row();cells[4]='01/02/2026';const p=await f.preview([cells]);assert.equal(p.summary.blocked,0);assert.equal((await f.save(p)).status,200);assert.ok((await f.req()).data.records[0].needsReview);
});
test('mixed rows import safe records, retain incomplete data and audit critical rejections using the seven-column workbook',async t=>{
 const f=await fixture(t,undefined,true),incomplete=row('INCOMPLETE','Outstanding','','');incomplete[4]='';
 const invalid=row('INVALID-DATE','Outstanding','2026-02-30');
 const rows=[row('VALID','Fully Delivered'),incomplete,invalid,row(''),row(1.5)];
 const result=await f.uploadFor(rows,'lsb',standardHeaders);
 assert.equal(result.data.outcome,'imported');assert.deepEqual(result.data.summary,{added:3,updated:0,unchanged:0,flagged:2,blocked:1,awaitingSupplierPo:1});
 assert.equal(result.data.rejectedRows.length,1);assert.equal(result.data.records.length,3);
 const r=result.data.records.find(r=>r.supplierPo==='INCOMPLETE');assert.equal(r.pic,'Unassigned');assert.equal(r.poDate,null);assert.equal(r.overdue,null);assert.ok(r.reviewFlags.some(f=>f.code==='missing_pic'));
 assert.equal(m.filter(result.data.records,{pic:'Unassigned'}).length,1);assert.equal(m.filter(result.data.records,{search:'missing'}).length,2);
 const source=(await f.req('/imports/'+result.data.importId+'/source')).data.source;assert.equal(source.rows.length,6);assert.equal(source.rejectedRows.length,1);
 const replay=await f.uploadFor(rows,'lsb',standardHeaders);assert.equal(replay.data.outcome,'duplicate');assert.equal(replay.data.rejectedRows.length,1);assert.equal((await f.req('/imports')).data.imports.length,1);
 for(const entity of ['lsk','sp'])assert.equal((await f.uploadFor([incomplete],entity,standardHeaders)).data.summary.added,1);
 assert.equal((await f.uploadFor([row('')],'lsb',standardHeaders)).data.outcome,'review');
});
test('date retention detects conflicts and a failed audit rolls back monitoring records and history',async t=>{
 const f=await fixture(t,undefined,true);await f.save(await f.preview([row()]));
 const bad=row('PO-1','Partial','');bad[4]='2026-02-01';const blocked=await f.preview([bad]);assert.equal(blocked.summary.blocked,0);assert.equal(blocked.rows[0].monitoring.poDate,'2026-01-01');assert.ok(blocked.rows[0].monitoring.reviewFlags.some(f=>f.code==='conflicting_poDate'));assert.equal((await f.save(blocked)).status,200);
 const before=(await f.req()).data,imports=(await f.req('/imports')).data;
 f.db.exec("CREATE TRIGGER monitoring_test_audit_failure BEFORE INSERT ON activity_log BEGIN SELECT RAISE(ABORT,'test audit failure'); END");
 const p=await f.preview([row('PO-1','Done'),row('PO-2')]);assert.equal((await f.save(p)).status,400);
 assert.deepEqual((await f.req()).data,before);assert.deepEqual((await f.req('/imports')).data,imports);assert.equal(f.db.prepare('SELECT count(*) n FROM po_monitoring_revisions').get().n,1);
 f.db.exec('DROP TRIGGER monitoring_test_audit_failure');assert.equal((await f.save(p)).status,200);
});
test('one-time format review enables automatic imports, updates, duplicate detection and original evidence',async t=>{
 const f=await fixture(t);await f.seed();
 const protectedData=()=>['supplier_po_records','supplier_po_imports','supplier_po_revisions','customer_po_records','customer_po_imports','customer_po_revisions','trading_po_margin_reviews','trading_po_margin_review_history','tenders','trading_deals','kv_store','app_users'].map(n=>[n,f.db.prepare('SELECT * FROM '+n).all()]);
 const baseline=protectedData(),margin=(await f.req('',undefined,undefined,undefined,'/api/trading-po-margin')).data;
 const first=await f.upload([row()]);assert.equal(first.data.outcome,'review');assert.equal(first.data.config.entity,'');assert.deepEqual(first.data.config.mapping,mapping);
 assert.equal(f.db.prepare('SELECT count(*) n FROM po_monitoring_formats').get().n,0);assert.equal((await f.req()).data.records.length,0);
 const saved=await f.review(first.data);assert.equal(saved.status,200);assert.equal(saved.data.outcome,'imported');assert.equal(saved.data.summary.added,1);
 const update=await f.upload([row('PO-1','Done','','Bea'),row('PO-2')]);assert.equal(update.data.outcome,'imported');assert.deepEqual(update.data.summary,{added:1,updated:1,unchanged:0});
 const oldAgain=await f.upload([row()]);assert.equal(oldAgain.data.outcome,'duplicate');assert.equal(oldAgain.data.records.find(r=>r.supplierPo==='PO-1').deliveryState,'Fully Delivered');
 assert.equal(oldAgain.data.records.find(r=>r.supplierPo==='PO-1').pic,'Bea');assert.equal(oldAgain.data.records.find(r=>r.supplierPo==='PO-1').expectedDate,'2026-01-20');
 for(let i=0;i<12;i++)assert.equal((await f.upload([row('PO-1','Done','','Bea'),row('PO-2')])).data.outcome,'duplicate');
 assert.equal((await f.upload([row('PO-2'),row(' po-1 ','Done','','Bea')])).data.outcome,'duplicate');
 assert.equal((await f.req('/imports')).data.imports.length,2);assert.equal(f.db.prepare('SELECT count(*) n FROM po_monitoring_revisions').get().n,1);
 const source=(await f.req('/imports/'+update.data.importId+'/source')).data.source;assert.equal(source.automatic,true);assert.ok(source.contentHash);assert.ok(source.formatId);assert.equal(source.rows.length,3);
 assert.deepEqual(protectedData(),baseline);assert.deepEqual((await f.req('',undefined,undefined,undefined,'/api/trading-po-margin')).data,margin);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'spp-formats-')),file=path.join(dir,'crm.db');await f.db.backup(file);const copy=new Database(file);const g=await fixture(t,copy);t.after(()=>{copy.close();fs.rmSync(dir,{recursive:true,force:true});});
 assert.equal((await g.upload([row('PO-3')])).data.outcome,'imported');assert.equal(copy.prepare('SELECT count(*) n FROM po_monitoring_formats').get().n,1);
});
test('changed columns and critical identities request review; unknown statuses and ambiguous dates import flagged without guessing',async t=>{
 const f=await fixture(t,undefined,true);await f.review((await f.upload([row()])).data);
 for(const [rows,modify]of [[[row('NEW')],s=>{s.getCell('B1').value='Unrecognized party';}],[[row('DUP'),[...row('DUP').slice(0,1),'Other supplier',...row().slice(2)]]],[[['PO-1','Different supplier',...row().slice(2)]]]]){
  const before=(await f.req()).data;const result=await f.upload(rows,modify);assert.equal(result.data.outcome,'review');assert.deepEqual((await f.req()).data,before);await f.req('/preview/'+result.data.token,undefined,undefined,'DELETE');
 }
 const unknown=await f.upload([row('NEW','New status')]);assert.equal(unknown.data.outcome,'imported');assert.equal(unknown.data.records.find(r=>r.supplierPo==='NEW').deliveryState,'Unknown');
 const ambiguous=row('DATE','Outstanding');ambiguous[4]='01/02/2026';ambiguous[5]='03/04/2026';
 const dates=await f.uploadFor([ambiguous],'sp',standardHeaders);assert.equal(dates.data.outcome,'imported');const r=dates.data.records.find(r=>r.supplierPo==='DATE');assert.equal(r.poDate,null);assert.equal(r.expectedDate,null);assert.equal(r.overdue,null);assert.ok(r.needsReview);
});
test('verified entity columns separate PO identities and block only unknown entity rows',async t=>{
 const f=await fixture(t,undefined,true),rows=[row(),row()],append=s=>{s.getCell('H1').value='Entity';s.getCell('H2').value='LSB';s.getCell('H3').value='SP';};
 const inspected=await f.inspect(rows,append);const config={entityColumn:7,entityMapping:{LSB:'lsb',SP:'sp'}};assert.equal((await f.review(inspected,config)).data.summary.added,2);
 const updated=await f.upload([row('PO-1','Done'),row('PO-1','Partial')],append);assert.equal(updated.data.outcome,'imported');assert.deepEqual(updated.data.records.map(r=>[r.entity,r.deliveryState]),[['lsb','Fully Delivered'],['sp','Partially Delivered']]);
 const unknown=await f.upload([row('NEW'),row('OTHER')],s=>{append(s);s.getCell('H3').value='Unverified company';});assert.equal(unknown.data.outcome,'imported');assert.equal(unknown.data.summary.blocked,1);assert.equal((await f.req()).data.records.length,3);
 const correction=await f.inspect([row('NEW'),row('OTHER')],s=>{append(s);s.getCell('H3').value='Unverified company';});const accepted=await f.review(correction,{...config,entityMapping:{...config.entityMapping,'Unverified company':'lsk'}});assert.equal(accepted.data.summary.added,1);
});
test('conflicting saved entity rules prompt review and format verification is atomic and permission protected',async t=>{
 const f=await fixture(t,undefined,true),initial=(await f.upload([row()])).data;
 assert.equal((await f.review(initial,{},'second@e.com')).status,409);assert.equal((await f.review(initial,{},'viewer@e.com')).status,403);
 assert.equal((await f.req('/upload',await workbook([row()]),'viewer@e.com')).status,403);
 assert.equal((await f.req('/review',{token:initial.token,confirmFormat:false,config:f.config(initial.token)})).status,400);
 f.db.exec("CREATE TRIGGER monitoring_format_audit_failure BEFORE INSERT ON activity_log BEGIN SELECT RAISE(ABORT,'test format audit failure'); END");
 assert.equal((await f.review(initial)).status,400);assert.equal(f.db.prepare('SELECT count(*) n FROM po_monitoring_formats').get().n,0);assert.equal((await f.req()).data.records.length,0);
 f.db.exec('DROP TRIGGER monitoring_format_audit_failure');assert.equal((await f.review(initial)).status,200);
 const second=(await f.req('/inspect',await workbook([row('OTHER')]))).data;assert.equal((await f.review(second,{entity:'lsk'})).status,200);
 const ambiguous=await f.req('/upload',await workbook([row('NEW')]),'second@e.com');assert.equal(ambiguous.data.outcome,'review');assert.equal(ambiguous.data.clarifications.entity,true);assert.deepEqual(ambiguous.data.clarifications.statuses,[]);assert.equal((await f.req()).data.records.length,2);
});
test('previous manual imports are recognized without rewriting history or undoing subsequent deliveries',async t=>{
 const f=await fixture(t,undefined,true);const old=await f.save(await f.preview([row()]));await f.save(await f.preview([row('PO-1','Done')]));
 const original=(await f.req('/imports/'+old.data.importId+'/source')).data;
 const result=await f.upload([row()]);assert.equal(result.data.outcome,'duplicate');assert.equal(result.data.records[0].deliveryState,'Fully Delivered');
 assert.equal((await f.req('/imports')).data.imports.length,2);assert.deepEqual((await f.req('/imports/'+old.data.importId+'/source')).data,original);
 assert.equal((await f.upload([row()])).data.outcome,'duplicate');
 assert.equal((await f.upload([row('NEW')])).data.outcome,'imported');assert.equal(f.db.prepare('SELECT count(*) n FROM po_monitoring_formats').get().n,1);
 assert.equal(f.db.prepare('SELECT verified_by FROM po_monitoring_formats').get().verified_by,'editor@e.com');
});
test('new rule reviews retain previously verified meanings even when a workbook contains only the new status',async t=>{
 const f=await fixture(t,undefined,true);await f.review((await f.upload([row()])).data,{statusMapping:{Awaiting:'Outstanding'}});
 await f.review(await f.inspect([row('PO-2','In transit')]),{statusMapping:{'In transit':'Partially Delivered'}});
 const mixed=await f.upload([row('PO-3'),row('PO-4','In transit')]);assert.equal(mixed.data.outcome,'imported');assert.equal(mixed.data.summary.added,2);
 assert.equal((await f.upload([row()])).data.outcome,'duplicate');
});
test('a standard monitoring workbook imports unchanged and calculates overdue from its Expected Date',async t=>{
 const f=await fixture(t,undefined,true),append=s=>{s.getCell('H1').value='Entity';s.getCell('H2').value='LSB';};
 const initial=await f.upload([row('AUTO','Outstanding')],append);assert.equal(initial.status,200);assert.equal(initial.data.outcome,'imported');assert.equal(initial.data.summary.added,1);
 const record=initial.data.records[0];assert.equal(record.expectedDate,'2026-01-20');assert.equal(record.expectedDateVerified,false);assert.equal(record.overdue,true);assert.equal(m.summarize(initial.data.records).overdue,1);
 const format=JSON.parse(f.db.prepare('SELECT config_json FROM po_monitoring_formats').get().config_json);assert.equal(format.recognition,'standard_headers');assert.equal(format.expectedDatesVerified,false);
 assert.equal((await f.upload([row('AUTO','Outstanding')],append)).data.outcome,'duplicate');
 const changed=await f.upload([row('AUTO','Fully Delivered')],append);assert.equal(changed.data.outcome,'imported');assert.equal(changed.data.summary.updated,1);assert.equal(changed.data.records[0].overdue,false);
 assert.equal((await f.req('/imports')).data.imports.length,2);
});
test('clarifications ask only for the unresolved entity, status or date format and remember the answer',async t=>{
 const f=await fixture(t,undefined,true);const missingEntity=(await f.upload([row('NO-ENTITY','Outstanding')])).data;
 assert.deepEqual(missingEntity.clarifications,{columns:[],entity:true,entityValues:[],statuses:[],dateFormat:false});
 await f.review(missingEntity,{statusMapping:missingEntity.config.statusMapping});assert.equal((await f.upload([row('NEXT','Outstanding')])).data.outcome,'imported');
 const newStatus=(await f.upload([row('NEXT','In transit')])).data;assert.equal(newStatus.outcome,'imported');assert.equal(newStatus.records.find(r=>r.supplierPo==='NEXT').deliveryState,'Unknown');
 const ambiguous=row('DATE','Outstanding');ambiguous[4]='01/02/2026';ambiguous[5]='03/04/2026';const dates=(await f.uploadFor([ambiguous],'sp',standardHeaders)).data;
 assert.equal(dates.outcome,'imported');assert.equal(dates.records.find(r=>r.supplierPo==='DATE').poDate,null);
});
test('missing date columns preserve Unknown row status and contribute no Yes rows to the KPI',async t=>{
 const f=await fixture(t,undefined,true);const uploaded=await f.upload([row('UNDATED','Outstanding')],s=>{s.getCell('E1').value='Other reference';s.getCell('F1').value='Other note';s.getCell('E2').value='REF';s.getCell('F2').value='Pending';s.getCell('H1').value='Entity';s.getCell('H2').value='LSK';});
 assert.equal(uploaded.data.outcome,'imported');assert.equal(uploaded.data.records[0].poDate,null);assert.equal(uploaded.data.records[0].expectedDate,null);assert.equal(uploaded.data.records[0].overdue,null);
});
test('overdue counts use valid Expected Dates regardless of verification flags',()=>{
 const obs=[{id:'verified',entity:'lsb',data:{supplierPo:'VERIFIED',monitoring:{verified:true,expectedDate:'2026-01-20',deliveryState:'Outstanding'}}},{id:'unverified',entity:'lsb',data:{supplierPo:'UNVERIFIED',monitoring:{verified:true,expectedDate:'2026-01-20',expectedDateVerified:false,deliveryState:'Outstanding'}}}];
 const rows=m.records(obs,'2026-10-19').records;assert.equal(rows[0].overdue,true);assert.equal(rows[1].overdue,true);assert.equal(m.summarize(rows).overdue,2);assert.equal(m.summarize(m.filter(rows,{search:'VERIFIED',state:'Overdue'})).overdue,2);
});
test('automatic uploads retain their existing date handling while overdue uses valid stored Expected Dates',async t=>{
 const f=await fixture(t,undefined,true);await f.save(await f.preview([row()]));const entity=s=>{s.getCell('H1').value='Entity';s.getCell('H2').value='LSB';};
 const same=await f.upload([row('PO-1','Outstanding')],entity);assert.equal(same.data.outcome,'duplicate');assert.equal(same.data.records[0].expectedDateVerified,true);assert.equal(same.data.records[0].overdue,true);
 const changed=await f.upload([row('PO-1','Outstanding','2026-01-21')],entity);assert.equal(changed.data.outcome,'imported');assert.equal(changed.data.records[0].expectedDateVerified,false);assert.equal(changed.data.records[0].overdue,true);
 const history=(await f.req('/records/'+changed.data.records[0].id+'/history')).data.versions;assert.equal(history[1].data.monitoring.expectedDate,'2026-01-20');assert.equal(history[1].data.monitoring.expectedDateVerified,true);
});
const standardHeaders=sheet=>{sheet.getCell('E1').value='Supplier PO Date';sheet.getCell('F1').value='Expected Date';};
test('the seven-column masterlist reuses verified statuses and the selected entity without a rules form',async t=>{
 const f=await fixture(t,undefined,true);await f.review((await f.upload([row('BASE')])).data);
 const rows=[row('NEW','Awaiting'),row('DONE','Done')],first=await f.uploadFor(rows,'lsb',standardHeaders);assert.equal(first.status,200);assert.equal(first.data.outcome,'imported');assert.equal(first.data.uploadEntity,'lsb');assert.equal(first.data.summary.added,2);
 assert.equal(first.data.records.find(r=>r.supplierPo==='NEW').poDate,'2026-01-01');assert.equal(first.data.records.find(r=>r.supplierPo==='DONE').deliveryState,'Fully Delivered');
 assert.equal((await f.uploadFor(rows,'lsb',standardHeaders)).data.outcome,'duplicate');
 const sp=await f.uploadFor(rows,'sp',standardHeaders);assert.equal(sp.data.outcome,'imported');assert.equal(sp.data.summary.added,2);assert.equal(sp.data.records.filter(r=>r.entity==='sp').length,2);
 assert.equal((await f.uploadFor(rows,'lsb',standardHeaders)).data.outcome,'duplicate');const remembered=await f.upload(rows,standardHeaders);assert.equal(remembered.data.outcome,'duplicate');assert.equal(remembered.data.uploadEntity,'lsb');
 assert.equal((await f.req()).data.uploadEntity,'lsb');assert.equal((await f.req('/imports')).data.imports.length,3);
 const differentFormat=await workbook([row('OTHER-FORMAT','Outstanding')],'PO Monitoring Report',s=>{standardHeaders(s);s.spliceRows(1,0,['A different monitoring export']);});
 assert.equal((await f.req('/upload',differentFormat,undefined,'POST','/api/supplier-po-performance',{'X-Monitoring-Entity':'sp'})).data.outcome,'imported');
 const ownRemembered=await f.req('/upload',await workbook(rows,'PO Monitoring Report',standardHeaders),undefined,'POST','/api/supplier-po-performance',{'X-Monitoring-Entity':'sp','X-Monitoring-Entity-Explicit':'false'});assert.equal(ownRemembered.data.outcome,'duplicate');assert.equal(ownRemembered.data.uploadEntity,'lsb');
 const other=await f.req('/upload',await workbook(rows,'PO Monitoring Report',standardHeaders),'second@e.com');assert.equal(other.data.outcome,'review');assert.equal(other.data.clarifications.entity,true);
 assert.equal((await f.uploadFor(rows,'lsk',standardHeaders,'second@e.com')).data.outcome,'imported');assert.equal((await f.req('',undefined,'second@e.com')).data.uploadEntity,'lsk');assert.equal((await f.req()).data.uploadEntity,'lsb');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'spp-entity-pref-')),file=path.join(dir,'crm.db');await f.db.backup(file);const copy=new Database(file),g=await fixture(t,copy);t.after(()=>{copy.close();fs.rmSync(dir,{recursive:true,force:true});});
 assert.equal((await g.req()).data.uploadEntity,'lsb');assert.equal((await g.upload(rows,standardHeaders)).data.outcome,'duplicate');
});
test('a selected entity imports a clear standard masterlist immediately and invalid selections or rows write nothing',async t=>{
 const f=await fixture(t,undefined,true);const rows=[row('AUTO','Outstanding')];const first=await f.uploadFor(rows,'lsk',standardHeaders);assert.equal(first.data.outcome,'imported');assert.equal(first.data.records[0].entity,'lsk');assert.equal(first.data.records[0].poDate,'2026-01-01');
 const bad=row('','Outstanding');const invalid=await f.uploadFor([bad],'sp',standardHeaders);assert.equal(invalid.data.outcome,'review');assert.equal((await f.req()).data.uploadEntity,'lsk');assert.equal((await f.req()).data.records.length,1);
 assert.equal((await f.uploadFor(rows,'all',standardHeaders)).status,400);assert.equal((await f.uploadFor(rows,'sp',standardHeaders,'viewer@e.com')).status,403);assert.equal((await f.req('/imports')).data.imports.length,1);
});
test('previously unmapped Supplier PO Date columns are recognized without dropping saved monitoring history',async t=>{
 const f=await fixture(t,undefined,true),inspected=await f.inspect([row('EXISTING','Outstanding')],standardHeaders);
 const p=await f.req('/preview',f.config(inspected.token,{mapping:{...mapping,poDate:-1},statusMapping:{Outstanding:'Outstanding'}}));await f.save(p.data);assert.equal((await f.req()).data.records[0].poDate,null);
 const fixed=await f.uploadFor([row('EXISTING','Fully Delivered')],'lsb',standardHeaders);assert.equal(fixed.data.outcome,'imported');assert.equal(fixed.data.records[0].poDate,'2026-01-01');
 const history=(await f.req('/records/'+fixed.data.records[0].id+'/history')).data.versions;assert.equal(history.length,2);assert.equal(history[1].data.monitoring.poDate,null);
});
test('conflicting source dates remain auditable while overdue uses the preserved masterlist Expected Date',async t=>{
 const f=await fixture(t,undefined,true);await f.save(await f.preview([row('VERIFIED')]));
 const conflict=row('VERIFIED','Partially Delivered','2026-02-20');conflict[4]='2026-02-01';
 const result=await f.uploadFor([conflict],'lsb',standardHeaders),r=result.data.records[0];
 assert.equal(result.data.outcome,'imported');assert.equal(result.data.summary.flagged,1);
 assert.equal(r.poDate,'2026-01-01');assert.equal(r.expectedDate,'2026-01-20');assert.equal(r.overdue,true);
 assert.deepEqual(r.reviewFlags.map(f=>f.code),['conflicting_poDate','conflicting_expectedDate']);
 const history=(await f.req('/records/'+r.id+'/history')).data.versions;
 assert.equal(history.length,2);assert.equal(history[0].data.monitoring.expectedDateVerified,true);assert.equal(history[0].source.cells[5],'2026-02-20');assert.equal(history[1].data.monitoring.expectedDate,'2026-01-20');
 assert.equal((await f.uploadFor([conflict],'lsb',standardHeaders)).data.outcome,'duplicate');assert.equal((await f.req('/imports')).data.imports.length,2);
});
test('corrected incomplete rows update in place and different unverified source values are not collapsed as duplicate uploads',async t=>{
 const f=await fixture(t,undefined,true),cells=row('FIX','Outstanding','','');cells[4]='';
 const first=await f.uploadFor([cells],'lsb',standardHeaders),id=first.data.records[0].id;
 const fixed=await f.uploadFor([row('FIX','Outstanding')],'lsb',standardHeaders);assert.equal(fixed.data.summary.updated,1);assert.equal(fixed.data.records[0].id,id);assert.equal(fixed.data.records[0].needsReview,false);
 assert.equal((await f.uploadFor([cells],'lsb',standardHeaders)).data.outcome,'duplicate');assert.equal((await f.req()).data.records[0].pic,'Alex');
 for(const raw of ['bad date one','bad date two'])assert.equal((await f.uploadFor([row('INVALID','Outstanding',raw)],'lsb',standardHeaders)).data.outcome,'imported');
 for(const raw of ['Status one','Status two'])assert.equal((await f.uploadFor([row('STATE',raw)],'lsb',standardHeaders)).data.outcome,'imported');
 assert.equal((await f.req()).data.records.length,3);assert.equal((await f.req('/imports')).data.imports.length,6);
});

test('an unsafe numeric identifier corrected to explicit text is revalidated rather than skipped as a duplicate',async t=>{
 const f=await fixture(t,undefined,true);const first=await f.uploadFor([row('GOOD','Outstanding'),row(1.5,'Outstanding')],'lsb',standardHeaders);assert.equal(first.data.summary.blocked,1);
 const corrected=await f.uploadFor([row('GOOD','Outstanding'),row('1.5','Outstanding')],'lsb',standardHeaders);assert.equal(corrected.data.outcome,'imported');assert.equal(corrected.data.summary.added,1);assert.equal(corrected.data.records.length,2);
});

test('overdue Yes/No/Unknown boundaries are independent of verification and Outstanding totals',()=>{
 const cases=[['past-open','Outstanding','2026-10-20',true],['past-partial','Partially Delivered','2026-10-20',true],['past-complete','Fully Delivered','2026-10-20',false],['today-open','Outstanding','2026-10-21',false],['future-open','Outstanding','2026-10-22',false],['unknown-state','Unknown','2026-10-20',null],['missing-date','Outstanding','',null],['invalid-date','Partially Delivered','2026-02-30',null],['complete-no-date','Fully Delivered','',false],['complete-bad-date','Fully Delivered','bad',false]];
 const observations=cases.map(([id,deliveryState,expectedDate])=>({id,entity:'lsb',data:{supplierPo:id,monitoring:{verified:false,expectedDateVerified:false,dateReviewRequired:true,deliveryState,expectedDate}}}));
 const rows=m.records(observations,'2026-10-21').records;
 cases.forEach(([id,,,expected])=>assert.equal(rows.find(r=>r.id===id).overdue,expected,id));
 assert.equal(m.summarize(rows).overdue,2);assert.equal(m.summarize(rows).outstanding,4);assert.equal(m.summarize(m.filter(rows,{state:'Overdue'})).overdue,2);assert.equal(m.summarize([]).overdue,0);
 assert.equal(m.records(observations,'2026-10-20').records[0].overdue,false);assert.equal(m.records(observations,'2026-10-22').records[3].overdue,true);
});

test('existing imported monitoring records: filtered overdue KPI equals independently evaluated distinct Yes POs',()=>{
 const db=new Database(require('node:path').join(__dirname,'../crm.db'),{readonly:true});
 try{
  const observations=db.prepare('SELECT * FROM po_monitoring_records ORDER BY entity,po_key').all().map(r=>({...r,data:JSON.parse(r.data_json)}));
  const today=new Date().toISOString().slice(0,10),rows=m.records(observations,today).records;
  assert.ok(rows.length>0,'exercise existing imported masterlist');
  const sample=rows.find(r=>r.overdue===true)||rows[0];
  const selections=[{},...['entity','pic','supplier','customer'].map(k=>({[k]:sample[k]})),{from:'2026-01-01',to:today},{entity:sample.entity,pic:sample.pic,supplier:sample.supplier,customer:sample.customer,from:'1900-01-01',to:today},{state:'Overdue'},{entity:'not-an-entity'}];
  for(const selection of selections){
   const filtered=m.filter(rows,selection),actual=new Set(filtered.filter(r=>r.overdue===true).map(r=>JSON.stringify([r.entity,m.norm(r.supplierPo)])));
   // SQL evaluates the original stored ISO date and Delivery State independently of the JS overdue model.
   const sqlYes=new Set(db.prepare(`SELECT entity,po_key FROM po_monitoring_records WHERE json_extract(data_json,'$.monitoring.deliveryState') IN ('Outstanding','Partially Delivered') AND json_extract(data_json,'$.monitoring.expectedDate') < ? AND length(json_extract(data_json,'$.monitoring.expectedDate'))=10`).all(today).map(r=>JSON.stringify([r.entity,r.po_key])));
   const expected=new Set(filtered.filter(r=>sqlYes.has(JSON.stringify([r.entity,m.norm(r.supplierPo)]))).map(r=>JSON.stringify([r.entity,m.norm(r.supplierPo)])));
   assert.deepEqual(actual,expected,JSON.stringify(selection));assert.equal(m.summarize(filtered).overdue,actual.size,JSON.stringify(selection));
  }
 }finally{db.close();}
});

test('PO years use valid dates and combine with every existing dashboard filter',()=>{
 const observations=[
  ['old','2024-12-31','lsb','Alex','Supplier A','Customer A','Outstanding'],
  ['leap','2024-02-29','lsk','Bea','Supplier B','Customer B','Fully Delivered'],
  ['new','2025-01-01','lsb','Alex','Supplier A','Customer A','Partially Delivered'],
  ['missing',null,'lsb','Alex','Supplier A','Customer A','Outstanding'],
  ['invalid','2024-02-30','lsb','Alex','Supplier A','Customer A','Outstanding'],
 ].map(([id,poDate,entity,pic,supplier,customer,deliveryState])=>({id,entity,data:{supplierPo:id,supplier,customer,monitoring:{poDate,pic,deliveryState,expectedDate:'2025-01-02'}}}));
 const rows=m.records(observations,'2026-01-01').records,before=JSON.stringify(rows);
 assert.deepEqual(m.years(rows),['2025','2024']);assert.deepEqual(m.years([]),[]);
 assert.equal(m.filter(rows).length,5);assert.equal(m.filter(rows,{year:'all'}).length,5);
 assert.deepEqual(m.filter(rows,{year:'2024'}).map(r=>r.supplierPo),['old','leap']);
 assert.deepEqual(m.summarize(m.filter(rows,{year:'2024'})),{total:2,fully:1,outstanding:1,partial:0,overdue:1,unknown:0,cancelled:0,late:0});
 const combined={year:'2024',entity:'lsb',pic:'Alex',supplier:'Supplier A',customer:'Customer A',state:'Overdue',from:'2024-12-31',to:'2024-12-31',search:'old'};
 assert.deepEqual(m.filter(rows,combined).map(r=>r.supplierPo),['old']);
 for(const [field,value]of Object.entries({year:'2025',entity:'sp',pic:'Bea',supplier:'Supplier B',customer:'Customer B',state:'Fully Delivered',from:'2025-01-01',to:'2024-12-30',search:'absent'}))assert.equal(m.filter(rows,{...combined,[field]:value}).length,0,field);
 assert.equal(m.filter(rows,{year:'2023'}).length,0);
 assert.deepEqual(m.years([{poDate:'2023-12-31'},{poDate:'2023-02-30'},{poDate:'bad'},{poDate:null}]),['2023']);
 assert.equal(JSON.stringify(rows),before);
});

test('delivery edits enforce permissions, validation, audit, concurrency and persistence without financial changes',async t=>{
 const f=await fixture(t);await f.seed();await f.save(await f.preview([row()]));
 const protectedData=()=>['supplier_po_records','supplier_po_imports','supplier_po_revisions','customer_po_records','customer_po_imports','customer_po_revisions','trading_po_margin_reviews','app_users'].map(n=>[n,f.db.prepare('SELECT * FROM '+n).all()]);
 const baseline=protectedData(),initial=(await f.req()).data.records[0],url='/records/'+initial.id+'/delivery';
 const read=async()=>(await f.req()).data.records[0];
 const patch=(body,email)=>f.req(url,body,email,'PATCH');
 const initialDb=f.db.prepare('SELECT * FROM po_monitoring_records WHERE id=?').get(initial.id);
 for(const email of ['viewer@e.com','denied@e.com','missing@e.com'])assert.ok([401,403].includes((await patch({revision:1,deliveryState:'Delivered',actualDeliveryDate:'2026-01-25'},email)).status));
 for(const body of [{deliveryState:'Invalid'},{deliveryState:'Delivered'},{deliveryState:'Delivered',actualDeliveryDate:'2026-02-30'},{deliveryState:'Delivered',actualDeliveryDate:'9999-01-01'},{deliveryState:'Delivered',actualDeliveryDate:'2025-12-31'},{deliveryState:'Partially Delivered',deliveredQuantity:-1},{deliveryState:'Partially Delivered',deliveredQuantity:'1'},{deliveryState:'Outstanding',amount:1},{deliveryState:'Outstanding',deliveryRemarks:4}])assert.equal((await patch({revision:1,...body})).status,400,JSON.stringify(body));
 assert.deepEqual(f.db.prepare('SELECT * FROM po_monitoring_records WHERE id=?').get(initial.id),initialDb);
 assert.equal((await patch({revision:1,deliveryState:'Partially Delivered',deliveryRemarks:'First shipment',deliveredQuantity:4,receivedItems:'4 valves'})).status,200);
 let r=await read();assert.equal(r.overdue,true);assert.equal(r.deliveryState,'Partially Delivered');assert.equal(r.deliveredQuantity,4);assert.equal(r.deliveryRemarks,'First shipment');
 assert.equal((await patch({revision:1,deliveryState:'Cancelled'})).status,409);
 assert.equal((await patch({revision:r.revision,deliveryState:'Delivered',actualDeliveryDate:'2026-01-25',deliveredQuantity:10})).status,200);
 r=await read();assert.equal(r.overdue,false);assert.equal(r.lateDelivery,true);assert.equal(r.lateDays,5);assert.equal(m.summarize([r]).fully,1);assert.equal(m.summarize([r]).outstanding,0);assert.equal(m.filter([r],{state:'Late Delivery'}).length,1);
 assert.deepEqual(r.deliveryAudit.map(a=>[a.previousStatus,a.newStatus]),[['Outstanding','Partially Delivered'],['Partially Delivered','Delivered']]);
 const audit=r.deliveryAudit[1];assert.equal(audit.supplierPo,'PO-1');assert.equal(audit.actualDeliveryDate,'2026-01-25');assert.equal(audit.updatedBy,'editor@e.com');assert.ok(!Number.isNaN(Date.parse(audit.updatedTimestamp)));
 const history=(await f.req('/records/'+r.id+'/history')).data.versions;assert.equal(history.length,3);assert.equal(history[1].data.monitoring.deliveryState,'Partially Delivered');
 const logs=f.db.prepare("SELECT * FROM activity_log WHERE module='supplier_po_performance'").all();assert.equal(logs.length,2);
 // A stale workbook cannot erase a manual delivery confirmation; unrelated PIC updates still work.
 await f.save(await f.preview([row('PO-1','Awaiting','','New PIC')]));r=await read();assert.equal(r.deliveryState,'Delivered');assert.equal(r.actualDeliveryDate,'2026-01-25');assert.equal(r.deliveryAudit.length,2);assert.equal(r.pic,'New PIC');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'delivery-')),file=path.join(dir,'crm.db');await f.db.backup(file);const copy=new Database(file),g=await fixture(t,copy);assert.deepEqual((await g.req()).data.records,(await f.req()).data.records);t.after(()=>{copy.close();fs.rmSync(dir,{recursive:true,force:true});});
 assert.equal((await patch({revision:r.revision,deliveryState:'Cancelled'})).status,200);r=await read();assert.equal(r.overdue,false);assert.equal(m.summarize([r]).cancelled,1);
 assert.equal((await patch({revision:r.revision,deliveryState:'Outstanding'})).status,200);r=await read();assert.equal(r.overdue,true);assert.equal(r.deliveryAudit[1].actualDeliveryDate,'2026-01-25');
 assert.equal((await patch({revision:r.revision,deliveryState:'Delivered',actualDeliveryDate:'2026-01-20'})).status,200);r=await read();assert.equal(r.lateDelivery,false);assert.equal(r.overdue,false);
 assert.deepEqual(protectedData(),baseline);assert.equal(f.db.prepare('SELECT source_json FROM po_monitoring_revisions WHERE record_id=? AND revision=1').get(r.id).source_json,initialDb.source_json);
});

test('delivery assessment handles due dates, cancellations, missing dates, completed legacy records and late history',()=>{
 const cases=[['Outstanding','2026-01-20',null,true,null],['Partially Delivered','2026-01-20',null,true,null],['Outstanding','2026-01-21',null,false,null],['Outstanding',null,null,null,null],['Delivered','2026-01-20','2026-01-25',false,true],['Delivered','2026-01-20','2026-01-20',false,false],['Delivered',null,'2026-01-20',false,null],['Fully Delivered','2026-01-20',null,false,null],['Cancelled','2026-01-20',null,false,null],['Cancelled',null,null,false,null]];
 for(const [state,expected,actual,overdue,late] of cases){const r=m.records([{id:'1',revision:1,entity:'lsb',data:{supplierPo:'PO',monitoring:{deliveryState:state,expectedDate:expected,actualDeliveryDate:actual}}}],'2026-01-21').records[0];assert.equal(r.overdue,overdue);assert.equal(r.lateDelivery,late);}
});

test('management notes append independently, enforce existing permissions, survive imports and database reopening',async t=>{
 const {randomUUID}=require('node:crypto'),f=await fixture(t);await f.seed();await f.save(await f.preview([row()]));
 const initial=(await f.req()).data.records[0],url='/records/'+initial.id+'/notes';
 const protectedData=()=>['supplier_po_records','supplier_po_imports','supplier_po_revisions','customer_po_records','customer_po_imports','customer_po_revisions','trading_po_margin_reviews','app_users'].map(n=>[n,f.db.prepare('SELECT * FROM '+n).all()]);
 const baseline=protectedData(),original=f.db.prepare('SELECT * FROM po_monitoring_records WHERE id=?').get(initial.id);
 const read=async()=>(await f.req()).data.records[0];
 const add=(note,email='editor@e.com',requestId=randomUUID())=>f.req(url,{note,requestId},email);
 for(const email of ['viewer@e.com','denied@e.com','missing@e.com'])assert.ok([401,403].includes((await add('Not permitted',email)).status));
 for(const note of ['', '  \n ', 5, {}, 'x'.repeat(4001)])assert.equal((await add(note)).status,400);
 assert.equal((await f.req(url,{note:'No request ID'})).status,400);
 assert.equal((await f.req(url,{note:'Attempt to set status',requestId:randomUUID(),deliveryState:'Delivered'})).status,400);
 assert.deepEqual(f.db.prepare('SELECT * FROM po_monitoring_records WHERE id=?').get(initial.id),original);
 const requestId=randomUUID(),first=await add('  Supplier advises material delay\nFollow up Friday.  ','editor@e.com',requestId);assert.equal(first.status,200);
 let r=await read();assert.equal(r.revision,2);assert.equal(r.managementNotes.length,1);assert.equal(r.managementNotes[0].supplierPo,'PO-1');assert.equal(r.managementNotes[0].note,'Supplier advises material delay\nFollow up Friday.');assert.equal(r.managementNotes[0].updatedBy,'editor@e.com');assert.ok(!Number.isNaN(Date.parse(r.managementNotes[0].updatedAt)));
 assert.deepEqual(JSON.parse(f.db.prepare('SELECT data_json FROM po_monitoring_records WHERE id=?').get(initial.id).data_json).monitoring,JSON.parse(original.data_json).monitoring);
 assert.equal((await add('Supplier advises material delay\nFollow up Friday.','editor@e.com',requestId)).status,200);assert.equal((await read()).revision,2);
 assert.equal((await add('Different note','editor@e.com',requestId)).status,409);assert.equal((await add('Supplier advises material delay\nFollow up Friday.','second@e.com',requestId)).status,409);
 const concurrent=await Promise.all([add('Follow-up: shipment booked'),add('<script>Management instructions</script>','second@e.com')]);assert.ok(concurrent.every(result=>result.status===200));r=await read();assert.equal(r.managementNotes.length,3);assert.equal(new Set(r.managementNotes.map(n=>n.id)).size,3);assert.ok(r.managementNotes[2].updatedAt>=r.managementNotes[0].updatedAt);
 const savedNotes=r.managementNotes;
 assert.equal((await f.req('/records/'+r.id+'/delivery',{revision:r.revision,deliveryState:'Delivered',actualDeliveryDate:'2026-01-25'},undefined,'PATCH')).status,200);
 r=await read();assert.deepEqual(r.managementNotes,savedNotes);const deliveryAudit=r.deliveryAudit;
 await add('Management: confirm receipt');r=await read();assert.equal(r.deliveryState,'Delivered');assert.deepEqual(r.deliveryAudit,deliveryAudit);assert.equal(r.managementNotes.length,4);
 await f.save(await f.preview([row('PO-1','Awaiting','','Updated PIC')]));r=await read();assert.equal(r.managementNotes.length,4);assert.equal(r.managementNotes[0].id,requestId);assert.equal(r.deliveryState,'Delivered');
 assert.deepEqual((await f.req('',undefined,'viewer@e.com')).data.records[0].managementNotes,r.managementNotes);assert.equal((await f.req('',undefined,'denied@e.com')).status,403);
 assert.equal(f.db.prepare("SELECT count(*) n FROM activity_log WHERE summary='Supplier PO management note added'").get().n,4);
 const versions=(await f.req('/records/'+r.id+'/history')).data.versions;assert.equal(versions.at(-1).data.managementNotes,undefined);assert.equal(versions.at(-2).data.managementNotes.length,1);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'spp-notes-')),file=path.join(dir,'crm.db');await f.db.backup(file);const copy=new Database(file),g=await fixture(t,copy);assert.deepEqual((await g.req()).data.records,(await f.req()).data.records);t.after(()=>{copy.close();fs.rmSync(dir,{recursive:true,force:true});});
 assert.deepEqual(protectedData(),baseline);
});

test('line-item exports combine repeated POs, archive POs missing from a full upload, and keep LSK numbers out of LSB',async t=>{
 const f=await fixture(t,undefined,true);
 const many=n=>Array.from({length:n},(_,i)=>row('PO-2601_'+String(i+1).padStart(4,'0'),'Awaiting'));
 const first=await f.save(await f.preview(many(10)));assert.equal(first.status,200);assert.equal(first.data.summary.added,10);
 const lines=[...many(9),row('PO-2601_0011','Done','2026-01-25','Bea'),row('PO-2601_0011','Awaiting','2026-01-30','Alex'),row('PO-2601_0011','Done','2026-01-28','Bea'),['', 'Supplier A','Customer A','Alex','2026-01-01','2026-01-20','Awaiting']];
 const p=await f.preview(lines);assert.equal(p.summary.blocked,0);assert.equal(p.summary.archives,1);assert.equal(p.summary.awaitingSupplierPo,1);
 const combined=p.rows.find(r=>r.supplierPo==='PO-2601_0011');assert.equal(combined.monitoring.deliveryState,'Partially Delivered');assert.equal(combined.monitoring.expectedDate,'2026-01-30');assert.equal(combined.monitoring.pic,'Bea');assert.equal(combined.monitoring.combinedLines,3);
 const saved=await f.save(p);assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.summary.archived,1);
 let records=(await f.req()).data.records;assert.equal(records.length,10);assert.ok(!records.some(r=>r.supplierPo==='PO-2601_0010'));
 const back=await f.save(await f.preview([...many(10),row('PO-2601_0011','Done')]));assert.equal(back.status,200);records=(await f.req()).data.records;assert.equal(records.length,11,'Archived PO returns when it reappears');
 const partial=await f.preview(many(2));assert.equal(partial.summary.archives,undefined);assert.equal(partial.archiveSkipped[0].count,9);
 const wrong=await f.preview([row('SKPO-2601_0001','Awaiting')]);assert.equal(wrong.summary.blocked,1);assert.match(wrong.rows[0].errors.join(' '),/belongs to LSK/);
 const auto=await f.uploadFor([row('SKPO-2601_0002','Awaiting')],'lsb',standardHeaders);assert.equal(auto.data.outcome,'imported',JSON.stringify(auto.data));assert.equal(auto.data.uploadEntity,'lsk');
});

test('PO revisions replace earlier versions and carry remarks and follow-ups forward',async t=>{
 const f=await fixture(t,undefined,true);
 const base=Array.from({length:8},(_,i)=>row('PO-2602_'+String(i+1).padStart(4,'0'),'Awaiting'));
 assert.equal((await f.save(await f.preview([...base,row('PO-2601_0100','Awaiting','2026-01-20','Bea'),row('PO-2601_0200','Awaiting')]))).status,200);
 let original=(await f.req()).data.records.find(r=>r.supplierPo==='PO-2601_0100');
 const note=await f.req('/records/'+original.id+'/notes',{note:'Chased supplier',requestId:'11111111-1111-4111-8111-111111111111'});assert.equal(note.status,200,JSON.stringify(note.data));
 original=note.data.records.find(r=>r.id===original.id);
 assert.equal((await f.req('/records/'+original.id+'/follow-up',{revision:original.revision,nextFollowUpDate:'2026-12-01'},undefined,'PATCH')).status,200);
 const p=await f.preview([...base,row('PO-2601_0100-R1','Awaiting','2026-03-01','Bea'),row('PO-2601_0200','Awaiting'),row('PO-2601_0200-R1','Awaiting'),row('PO-2601_0200-R2','Done')]);
 assert.equal(p.summary.blocked,0);assert.equal(p.summary.revised,2);assert.equal(p.summary.olderRevisionsInFile,2);assert.equal(p.summary.archives,undefined);
 const r1=p.rows.find(r=>r.supplierPo==='PO-2601_0100-R1');assert.equal(r1.id,original.id);assert.equal(r1.monitoring.expectedDate,'2026-03-01');
 const saved=await f.save(p);assert.equal(saved.status,200,JSON.stringify(saved.data));
 const records=(await f.req()).data.records;assert.equal(records.length,10);
 const revised=records.find(r=>r.supplierPo==='PO-2601_0100-R1');assert.equal(revised.id,original.id);assert.equal(revised.nextFollowUpDate,'2026-12-01');
 assert.ok(!records.some(r=>r.supplierPo==='PO-2601_0100'||r.supplierPo==='PO-2601_0200'));assert.equal(records.find(r=>r.supplierPo==='PO-2601_0200-R2').deliveryState,'Fully Delivered');
 const notes=JSON.parse(f.db.prepare('SELECT data_json FROM po_monitoring_records WHERE id=?').get(original.id).data_json).managementNotes;assert.equal(notes[0].note,'Chased supplier');
 const stale=await f.preview([...base,row('PO-2601_0100','Awaiting'),row('PO-2601_0200-R2','Done')]);assert.match(stale.rows.find(r=>r.supplierPo==='PO-2601_0100').errors.join(' '),/later revision/);
});

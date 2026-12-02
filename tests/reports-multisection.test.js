'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Database=require('better-sqlite3'),express=require('express'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const model=require('../reports-model'),tender=require('../public/tender-performance-model'),supplier=require('../public/supplier-po-performance-model');
const p={type:'monthly',year:2026,month:10,entity:'all'};
const tenders=['lsb','lsk','sp'].flatMap((eid,i)=>[{eid,client:'Client '+i,closeDate:'2026-10-15',submissionStatus:'Submitted',itbStatus:'Awarded'},{eid,client:'Client '+i,closeDate:'2026-10-16',submissionStatus:'In preparation',itbStatus:'Active'},{eid,closeDate:'2026-09-30',submissionStatus:'Submitted',itbStatus:'Evaluation'},{eid,closeDate:'invalid',submissionStatus:'Submitted',itbStatus:'Closed'}]);
const observations=['lsb','lsk','sp'].flatMap((entity,i)=>[1,2].map(n=>({id:entity+n,entity,data:{supplierPo:entity+n,supplier:'Supplier '+i,monitoring:{poDate:n===1?'2026-10-15':'2026-10-16',expectedDate:'2026-10-20',deliveryState:n===1?'Fully Delivered':'Outstanding',verified:true}}})));
const records=supplier.records(observations,'2026-11-06').records;
const trading=[{entity:'lsb',status:'Won',createdDate:'2026-10-15',poDate:'2026-10-15',awardedAmount:1000,client:'Client'}];
const loaders={trading:()=>({records:trading}),tender:()=>({records:tenders}),supplierPO:()=>({records,asOf:'2026-11-06'})};
test('section combinations, both report types, both halves and every entity match shared analytics calculations',()=>{
 for(const sections of [['trading'],['tender'],['supplierPO'],['trading','tender','supplierPO']])for(const entity of ['all','lsb','lsk','sp'])for(const type of ['monthly','biweekly'])for(const half of [1,2]){
  const s=model.buildMulti({...p,sections,entity,type,half},loaders);assert.deepEqual(s.selectedSections,sections);assert.deepEqual(Object.keys(s.sections),sections);
  const filters={entity,from:s.period.start,to:s.period.end};
  if(sections.includes('trading'))assert.deepEqual(s.sections.trading.kpis,model.build(trading,s.period).kpis);
  if(sections.includes('tender'))assert.deepEqual(s.sections.tender.kpis,tender.summarize(tender.filter(tenders,filters)));
  if(sections.includes('supplierPO'))assert.deepEqual(s.sections.supplierPO.kpis,supplier.summarize(supplier.filter(records,filters)));
 }
 assert.throws(()=>model.buildMulti({...p,sections:[]},loaders),/at least one/);assert.throws(()=>model.buildMulti({...p,sections:['unsupported']},loaders),/supported/);
 assert.deepEqual(model.buildMulti(p,loaders).selectedSections,['trading','tender','supplierPO','customerPO','sourcingQuotation']);
});
test('missing source and empty sections are independent, undated records excluded, unsupported values omitted',()=>{
 const missing=model.buildMulti(p,{...loaders,tender:()=>{throw Error('unavailable');}});assert.equal(missing.sections.tender.unavailable,true);assert.equal(missing.sections.supplierPO.kpis.total,6);assert.equal(missing.empty,false);
 const empty=model.buildMulti({...p,year:2020},loaders);assert.equal(empty.empty,true);assert.match(empty.summary,/No Tender Performance/);assert.doesNotMatch(empty.summary,/Win rate was|Trading activity recorded/);
 const partial=model.buildMulti(p,{...loaders,tender:()=>({records:[]})});assert.equal(partial.sections.tender.empty,true);assert.equal(partial.sections.trading.kpis.value,1000);assert.equal(partial.sections.supplierPO.empty,false);
 assert.equal(partial.sections.supplierPO.kpiCards.some(c=>/value|on.time/i.test(c.label)),false);
 const full=model.buildMulti(p,loaders);assert.match(full.sections.tender.notes.join(' '),/3 source records/);assert.equal(full.sections.tender.kpis.total,6);assert.equal(full.sections.supplierPO.kpis.overdue,3);
 assert.deepEqual(tender.summarize([{submissionStatus:'Submitted',itbStatus:'Closed'}]).winrate,0);assert.equal(tender.date({close:'15 Oct 2026'}),'2026-10-15');assert.equal(tender.date({closeDate:'2026-02-30'}),null);
});
test('multi-section draft/final snapshots and exports survive source changes and actual database reopening',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'multi-report-')),file=path.join(dir,'test.db');let db,server,base;
 async function start(){db=new Database(file);const app=express();app.use(express.json({limit:'2mb'}));db.exec('CREATE TABLE IF NOT EXISTS kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');const old=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';const admin=require('../admin')(app,db);if(old===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=old;
  require('../supplier-po-performance')(app,db,admin);require('../reports')(app,db,admin);server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base='http://127.0.0.1:'+server.address().port;}
 async function stop(){await new Promise(r=>server.close(r));db.close();}
 async function request(url='',body,method=body?'POST':'GET'){const response=await fetch(base+'/api/reports'+url,{method,headers:{'X-User-Email':'multi@test','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=response.headers.get('content-type').includes('json')?await response.json():Buffer.from(await response.arrayBuffer());return {status:response.status,data};}
 try{await start();db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run('multi@test','Multi',JSON.stringify({reports:{view:true},reports_generate:{edit:true},reports_manage:{edit:true},reports_finalize:{edit:true}}),1,'before','before');
  const put=db.prepare('INSERT INTO kv_store VALUES(?,?,?)');put.run('lenog_crm_trading',JSON.stringify(trading),'before');put.run('lenog_crm_tenders',JSON.stringify(tenders),'before');
  for(const o of observations)db.prepare('INSERT INTO po_monitoring_records(id,entity,po_key,data_json,source_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(o.id,o.entity,o.id,JSON.stringify(o.data),'{}','before','before');
  const sourceSnapshot=()=>JSON.stringify([db.prepare('SELECT * FROM kv_store').all(),db.prepare('SELECT * FROM po_monitoring_records').all()]);const before=sourceSnapshot();
  assert.equal((await request('/preview',{...p,sections:[]})).status,400);
  for(const sections of [['trading'],['tender'],['supplierPO'],['trading','tender','supplierPO']]){
   let r=await request('/preview',{...p,sections});assert.equal(r.status,200);const preview=r.data;
   for(const format of ['pdf','xlsx'])assert.equal((await request('/preview/export/'+format,{previewId:preview.previewId})).status,200);
  }
  const preview=(await request('/preview',p)).data;let draft=(await request('',{previewId:preview.previewId,remarks:{highlights:'Multi-section snapshot'}})).data;
  assert.deepEqual(draft.snapshot.selectedSections,['trading','tender','supplierPO','customerPO','sourcingQuotation']);assert.equal(draft.snapshot.sections.tender.kpis.total,6);assert.equal(draft.snapshot.sections.supplierPO.kpis.total,6);
  assert.equal(sourceSnapshot(),before);
  // Simulate source edits only in this isolated test database.
  db.prepare("UPDATE kv_store SET value='[]' WHERE key='lenog_crm_tenders'").run();
  draft=(await request('/'+draft.id+'/refresh',{version:draft.version})).data;assert.equal(draft.snapshot.sections.tender.empty,true);assert.equal(draft.remarks.highlights,'Multi-section snapshot');assert.deepEqual(draft.snapshot.selectedSections,preview.snapshot.selectedSections);
  const final=(await request('/'+draft.id+'/finalize',{version:draft.version,confirm:true})).data;const finalBytes=db.prepare('SELECT snapshot_json FROM commercial_reports WHERE id=?').get(final.id).snapshot_json;
  db.prepare("UPDATE kv_store SET value='[]'").run();db.prepare("UPDATE po_monitoring_records SET data_json='{}'").run();
  assert.deepEqual((await request('/'+final.id)).data,final);assert.equal((await request('/'+final.id+'/refresh',{version:final.version})).status,409);
  const excel=await request('/'+final.id+'/export/xlsx'),wb=new(require('exceljs').Workbook)();await wb.xlsx.load(excel.data);assert.deepEqual(wb.worksheets.map(w=>w.name),['Report Summary','Trading Performance','Tender Performance','Supplier PO Performance','Customer PO Performance','Sourcing & Quotation Performance'.slice(0,31),'Management Remarks']);assert.equal(wb.getWorksheet('Supplier PO Performance').getCell('B'+wb.getWorksheet('Supplier PO Performance').getColumn(1).values.indexOf('Distinct Supplier POs')).value,6);assert.equal(wb.getWorksheet('Management Remarks').getCell('B2').value,'Multi-section snapshot');
  const pdf=await request('/'+final.id+'/export/pdf');assert.equal(pdf.data.subarray(0,5).toString(),'%PDF-');assert.ok(pdf.data.length>5000);fs.writeFileSync('/tmp/lenog-multi-report.pdf',pdf.data);
  assert.deepEqual((await request()).data.reports[0].snapshot.selectedSections,preview.snapshot.selectedSections);
  await stop();await start();assert.deepEqual((await request('/'+final.id)).data,final);assert.equal(db.prepare('SELECT snapshot_json FROM commercial_reports WHERE id=?').get(final.id).snapshot_json,finalBytes);
  assert.equal((await request('/preview/export/pdf',{previewId:preview.previewId})).status,200);
  // A historical v2 snapshot is never migrated or overwritten on read/export.
  const legacy=model.build(trading,p);db.prepare("UPDATE commercial_reports SET snapshot_json=? WHERE id=?").run(JSON.stringify(legacy),final.id);assert.deepEqual((await request('/'+final.id)).data.snapshot,legacy);assert.equal((await request('/'+final.id+'/export/xlsx')).status,200);assert.equal((await request('/'+final.id+'/export/pdf')).status,200);assert.equal(db.prepare('SELECT snapshot_json FROM commercial_reports WHERE id=?').get(final.id).snapshot_json,JSON.stringify(legacy));
 }finally{if(db?.open)await stop();fs.rmSync(dir,{recursive:true,force:true});}
});

test('delivery confirmations match dashboard counts and preserve actual late dates in report exports',async()=>{
 const obs=['Outstanding','Partially Delivered','Delivered','Delivered','Cancelled','Fully Delivered'].map((state,i)=>({id:String(i),entity:'lsb',data:{supplierPo:'DEL-'+i,supplier:'Supplier',monitoring:{poDate:'2026-10-01',expectedDate:'2026-10-10',deliveryState:state,actualDeliveryDate:i===2?'2026-10-15':i===3?'2026-10-09':null}}}));
 const rows=supplier.records(obs,'2026-11-06').records,snapshot=model.buildMulti({...p,sections:['supplierPO']},{supplierPO:()=>({records:rows,asOf:'2026-11-06'})}),section=snapshot.sections.supplierPO;
 assert.deepEqual(section.kpis,supplier.summarize(rows));assert.equal(section.kpis.overdue,2);assert.equal(section.kpis.fully,3);assert.equal(section.kpis.cancelled,1);assert.equal(section.kpis.late,1);
 const late=section.tables.find(t=>t.title==='Recorded Late Deliveries');assert.deepEqual(late.rows,[['DEL-2','Supplier','2026-10-10','2026-10-15',5]]);
 assert.equal(section.charts[0].datasets[0].values.reduce((a,b)=>a+b,0),6);
 const record={snapshot,status:'Draft',remarks:{},createdAt:'2026-11-06'},exporter=require('../reports-export');
 const tables=exporter.tables(record),report=tables.find(([title])=>title==='Supplier PO Performance')[1];assert.ok(report.some(row=>row[0]==='Cancelled'&&row[1]===1));assert.ok(report.some(row=>row[0]==='DEL-2'&&row.includes('2026-10-15')));
 for(const format of ['xlsx','pdf']){
  let output;await exporter(record,format,{setHeader(){},type(){return this;},send(b){output=b;}});assert.ok(output.length>1000);
  if(format==='xlsx'){const wb=new(require('exceljs').Workbook)();await wb.xlsx.load(output);assert.ok(wb.getWorksheet('Supplier PO Performance').getColumn(1).values.includes('Recorded Late Deliveries'));}
  else assert.equal(output.subarray(0,5).toString(),'%PDF-');
 }
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3');
const m=require('../public/customer-po-performance-model');
function row(id,entity='lsb',po=id,data={},currency='MYR'){
  const doc={client:'Customer A',pic:'Alex',category:'Valves',poDate:'2026-01-01',sourceAwardedAmountMinor:10000,quoteNo:'Q-'+id,...data};
  return {id,entity,customer_po:po,data_json:JSON.stringify(doc),proposed_value_minor:doc.sourceAwardedAmountMinor,currency};
}
test('Customer PO values add line items, count combined POs once, keep TBC / In Progress awards and drop superseded revisions',()=>{
  const rows=[row('A'),row('B','lsk','A'),row('D1','lsb','D'),row('D2','lsb','d'),row('R2','lsb','R',{quoteNo:'QT-9_R2'}),row('R4','lsb','R',{quoteNo:'QT-9_R4'}),row('C','sp','PO1 & PO2'),row('N1','lsb','tbc'),row('N2','lsb','In Progress'),row('X','lsb',''),row('U','sp','U',{},'USD')];
  const original=JSON.stringify(rows),result=m.records(rows),summary=m.summarize(result.records);
  assert.equal(result.observationCount,11);assert.equal(result.missing,1);assert.equal(summary.total,8);assert.equal(summary.valueCount,7);assert.equal(summary.totalMinor,80000);assert.equal(summary.review,1);
  assert.equal(result.records.find(r=>r.customerPo==='D').amountMinor,20000);assert.equal(result.records.find(r=>r.customerPo==='R').amountMinor,10000);assert.equal(result.records.find(r=>r.customerPo==='PO1 & PO2').amountMinor,10000);
  assert.equal(result.records.filter(r=>r.pendingPo).length,2);assert.equal(result.records.find(r=>r.customerPo==='tbc').valueStatus,'PO number pending');
  assert.equal(JSON.stringify(rows),original);
});
test('entity, year, PIC, client, category, value, date and search filters compose with PO Date semantics',()=>{
  const rows=m.records([row('A'),row('B','lsk','B',{poDate:'2025-02-01',client:'Customer B',pic:'Bea'}),row('C','sp','C',{poDate:'2026-03-01',category:'Seals',quoteNo:'QUOTE-SP'}),row('UNDATED','sp','UNDATED',{poDate:null}),row('CONFLICT1','lsb','CONFLICT',{poDate:'2026-01-01'}),row('CONFLICT2','lsb','CONFLICT',{poDate:'2025-01-01',client:'Other client'})]).records;
  assert.deepEqual(m.years(rows),['2026','2025']);
  assert.equal(m.filter(rows,{entity:'lsk',year:'2025',client:'Customer B',pic:'Bea',category:'Valves',state:'available',from:'2025-01-01',to:'2025-12-31',search:'Q-B'}).length,1);
  assert.equal(m.filter(rows,{entity:'sp',year:'2026',search:'QUOTE-SP'}).length,1);
  assert.equal(m.filter(rows,{entity:'sp'}).length,2);assert.equal(m.filter(rows,{from:'2026-01-01'}).length,2);
  const conflict=rows.find(r=>r.customerPo==='CONFLICT');assert.equal(conflict.poDate,null);assert.equal(conflict.client,'Multiple customers');assert.equal(m.filter(rows,{state:'review'}).length,2);
  assert.equal(m.filter(rows,{year:'2026',entity:'lsk'}).length,0);
});
test('monetary coverage uses safe MYR source amounts and never substitutes quotation totals',()=>{
  const rows=m.records([row('ZERO','lsb','ZERO',{sourceAwardedAmountMinor:0}),row('MISSING','lsb','MISSING',{sourceAwardedAmountMinor:null,quotationAmountMinor:999999}),row('BAD','lsb','BAD',{sourceAwardedAmountMinor:-1}),{...row('CONFLICT'),proposed_value_minor:111},row('BIG','lsb','BIG',{sourceAwardedAmountMinor:Number.MAX_SAFE_INTEGER})]).records;
  const s=m.summarize(rows);assert.equal(s.valueCount,2);assert.equal(s.totalMinor,Number.MAX_SAFE_INTEGER);assert.equal(rows.find(r=>r.customerPo==='MISSING').amountMinor,null);
  const more=m.records([row('BIG2','lsk','BIG2',{sourceAwardedAmountMinor:1})]).records;
  assert.equal(m.summarize([...rows,...more]).totalMinor,null);assert.equal(m.summarize([]).totalMinor,0);assert.equal(m.summarize([]).averageMinor,null);
});
test('Customer PO analytics API is read-only, separate from Supplier data and guarded by its independent Analytics permission',async t=>{
  const db=new Database(':memory:'),app=express();
  db.exec('CREATE TABLE customer_po_records(id TEXT,entity TEXT,customer_po TEXT,data_json TEXT,proposed_value_minor INTEGER,currency TEXT); CREATE TABLE supplier_po_records(id TEXT,amount INTEGER);');
  db.prepare('INSERT INTO supplier_po_records VALUES(?,?)').run('SUPPLIER-ONLY',999999999);
  const rows=[row('A'),row('B','sp')];for(const r of rows)db.prepare('INSERT INTO customer_po_records VALUES(@id,@entity,@customer_po,@data_json,@proposed_value_minor,@currency)').run(r);
  const schema=db.prepare('SELECT * FROM sqlite_master').all();
  const admin={requirePerm:(module,permission)=>{assert.equal(module,'customer_po_performance');assert.equal(permission,'view');return (req,res,next)=>req.get('X-User-Email')==='viewer@test'?next():res.status(403).json({error:'Denied'});}};
  require('../customer-po-performance')(app,db,admin);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
  const url='http://127.0.0.1:'+server.address().port+'/api/customer-po-performance';
  assert.equal((await fetch(url)).status,403);const response=await fetch(url,{headers:{'X-User-Email':'viewer@test'}});assert.equal(response.status,200);const data=await response.json();assert.equal(data.sourceAvailable,true);assert.equal(m.summarize(data.records).totalMinor,20000);assert.equal(data.records.length,2);
  assert.equal((await fetch(url,{method:'POST',headers:{'X-User-Email':'viewer@test'}})).status,404);
  assert.deepEqual(db.prepare('SELECT * FROM sqlite_master').all(),schema);assert.deepEqual(db.prepare('SELECT * FROM customer_po_records ORDER BY id').all(),rows);assert.deepEqual(db.prepare('SELECT * FROM supplier_po_records').all(),[{id:'SUPPLIER-ONLY',amount:999999999}]);
  db.exec('DROP TABLE customer_po_records');const unavailable=await (await fetch(url,{headers:{'X-User-Email':'viewer@test'}})).json();assert.equal(unavailable.sourceAvailable,false);assert.deepEqual(unavailable.records,[]);
});
test('delivery status links Customer POs to supplier POs and their delivery tracking',()=>{
  const recs=m.records([row('A'),row('B'),row('C'),row('D'),row('E'),row('F','lsb','F1 & F2'),row('G')]).records;
  const links=[['A','S1'],['B','S2'],['B','S3'],['C','S4'],['D','S5'],['E','S6'],['F2','S7'],['G','S8']].map(([customerPo,supplierPo])=>({entity:'lsb',customerPo,supplierPo}));
  links.push({entity:'lsk',customerPo:'A',supplierPo:'S9'});
  const t=(supplierPo,deliveryState,expectedDate,extra={})=>({entity:'lsb',supplierPo,supplier:'Sup',deliveryState,expectedDate,actualDeliveryDate:null,overdue:false,...extra});
  const tracked=[t('S1','Fully Delivered','2026-01-10',{actualDeliveryDate:'2026-01-09'}),t('S2','Fully Delivered','2026-01-10'),t('S3','Outstanding','2026-03-01'),
    t('S4','Outstanding','2026-01-01',{overdue:true}),t('S5','Outstanding','2026-12-01'),t('S6-R1','Fully Delivered','2026-01-01',{lateDelivery:true}),t('S7','Outstanding','2026-12-01'),t('S9','Outstanding','2026-01-01',{overdue:true})];
  const out=Object.fromEntries(m.delivery(recs,links,tracked,'2026-02-01').map(r=>[r.customerPo,r]));
  assert.equal(out.A.deliveryStatus,'Delivered');assert.equal(out.A.lastDeliveryDate,'2026-01-09');
  assert.equal(out.B.deliveryStatus,'Partially Delivered');assert.equal(out.B.nextDueDate,'2026-03-01');
  assert.equal(out.C.deliveryStatus,'Late');assert.equal(out.C.overdueDays,31);
  assert.equal(out.D.deliveryStatus,'Pending Delivery');
  assert.equal(out.E.deliveryStatus,'Delivered');assert.equal(out.E.deliveredLate,true);
  assert.equal(out['F1 & F2'].deliveryStatus,'Pending Delivery');
  assert.equal(out.G.deliveryStatus,'Not Linked');assert.match(out.G.deliveryNote,/not yet in delivery tracking/);
  const s=m.deliverySummary(Object.values(out));assert.equal(s.Delivered,2);assert.equal(s['Delivered Late'],1);assert.equal(s.Late,1);
  assert.equal(m.filter(Object.values(out),{delivery:'Late'}).length,1);assert.equal(m.filter(Object.values(out),{search:'S7'}).length,1);
});
test('delivery tracking rows link through their Customer PO No column when no Supplier PO listing exists',async t=>{
  const db=new Database(':memory:'),app=express();
  db.exec('CREATE TABLE customer_po_records(id TEXT,entity TEXT,customer_po TEXT,data_json TEXT,proposed_value_minor INTEGER,currency TEXT); CREATE TABLE supplier_po_records(entity TEXT,data_json TEXT); CREATE TABLE po_monitoring_records(id TEXT,entity TEXT,po_key TEXT,data_json TEXT,revision INTEGER,source_json TEXT); CREATE TABLE po_monitoring_formats(id TEXT,config_json TEXT);');
  const r=row('K1','lsk','3400865117');db.prepare('INSERT INTO customer_po_records VALUES(@id,@entity,@customer_po,@data_json,@proposed_value_minor,@currency)').run(r);
  db.prepare('INSERT INTO po_monitoring_formats VALUES(?,?)').run('F',JSON.stringify({headers:['No','Customer PO No','Supplier PO No']}));
  db.prepare('INSERT INTO po_monitoring_records VALUES(?,?,?,?,?,?)').run('M','lsk','k',JSON.stringify({supplierPo:'SKPO-1',monitoring:{deliveryState:'Fully Delivered',expectedDate:'2026-01-01'}}),1,JSON.stringify({formatId:'F',cells:[1,3400865117,'SKPO-1']}));
  require('../customer-po-performance')(app,db,{requirePerm:()=>(req,res,next)=>next()});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
  const data=await (await fetch('http://127.0.0.1:'+server.address().port+'/api/customer-po-performance')).json();
  assert.equal(data.records[0].deliveryStatus,'Delivered');assert.equal(data.records[0].supplierPos[0].supplierPo,'SKPO-1');
});

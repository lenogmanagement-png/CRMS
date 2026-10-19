'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs'),m=require('../public/supplier-po-performance-model'),sModel=require('../public/supplier-po-model');
const headers=['Supplier PO No.','Supplier','Customer','Procurement PIC','PO Date','Expected Delivery Date','Delivery State'];
const mapping={supplierPo:0,supplier:1,customer:2,pic:3,poDate:4,expectedDate:5,deliveryState:6};
const row=(po='PO-1',state='Awaiting',expected='2026-01-20',pic='Alex')=>[po,'Supplier A','Customer A',pic,'2026-01-01',expected,state];
async function workbook(rows,sheetName='PO Monitoring Report',modify){const b=new ExcelJS.Workbook(),s=b.addWorksheet(sheetName);s.addRow(headers);rows.forEach(r=>s.addRow(r));if(modify)modify(s,b);return Buffer.from(await b.xlsx.writeBuffer());}
async function fixture(t,existingDb){
 const db=existingDb||new Database(':memory:'),app=express();app.use(express.json({limit:'25mb'}));
 if(!existingDb)db.exec(fs.readFileSync(require.resolve('../server'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
 const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
 if(!existingDb)for(const [email,view,edit]of [['editor@e.com',true,true],['second@e.com',true,true],['viewer@e.com',true,false],['denied@e.com',false,false]])db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
 require('../customer-po')(app,db,admin);require('../supplier-po')(app,db,admin);require('../trading-po-margin')(app,db,admin);require('../supplier-po-performance')(app,db,admin);
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));if(!existingDb)db.close();});const base='http://127.0.0.1:'+server.address().port;
 async function req(suffix='',body,email='editor@e.com',method=body?'POST':'GET',prefix='/api/supplier-po-performance'){
  const binary=Buffer.isBuffer(body),r=await fetch(base+prefix+suffix,{method,headers:{'X-User-Email':email,'Content-Type':binary?'application/octet-stream':'application/json','X-Filename':'Monitoring.xlsx'},body:binary?body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};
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
 return {db,req,seed,inspect,config,preview,save};
}
test('counts distinct POs and computes overdue only from verified dates and open delivery status',()=>{
 const obs=[['1','Outstanding','2026-10-18'],['2','Partially Delivered','2026-10-18'],['3','Fully Delivered','2026-10-18'],['4','Outstanding','2026-10-19'],['5','Unknown','2026-10-18'],['6','Outstanding','bad']].map(([po,state,date])=>({id:po,entity:'lsb',data:{supplierPo:po,monitoring:{verified:true,deliveryState:state,expectedDate:date,poDate:'2026-01-01',pic:'A'}}}));
 obs.push({id:'dup',entity:'lsb',data:{supplierPo:'1'}},{id:'missing',entity:'lsb',data:{}});
 const result=m.records(obs,'2026-10-19');assert.equal(result.missing,1);assert.equal(result.records.length,6);assert.equal(result.records[0].deliveryState,'Unknown');assert.equal(result.records[0].ambiguous,true);assert.equal(result.records.filter(r=>r.overdue).length,1);
 assert.deepEqual(m.summarize(m.filter(result.records,{state:'Overdue'})),{total:1,fully:0,outstanding:0,partial:1,overdue:1,unknown:0});
 assert.equal(m.filter(result.records,{from:'2026-01-01',to:'2026-01-01',pic:'A',search:'partially'}).length,1);
 assert.equal(m.date('31/02/2026','DMY'),null);assert.equal(m.date('10/11/2026','ISO'),null);assert.equal(m.date('10/11/2026','DMY'),'2026-11-10');assert.equal(m.date('10/11/2026','MDY'),'2026-10-11');assert.equal(m.date(60),null);assert.equal(m.date(1),'1900-01-01');assert.equal(m.date(1,'ISO',true),'1904-01-02');
});
test('preview writes nothing; audited updates persist without changing financial observations, reviews or margin output',async t=>{
 const f=await fixture(t);await f.seed();await f.seed('PO-2');
 const protectedData=()=>['supplier_po_records','supplier_po_revisions','customer_po_records','trading_po_margin_reviews','trading_po_margin_review_history','tenders','trading_deals','kv_store','app_users'].map(n=>[n,f.db.prepare('SELECT * FROM '+n).all()]);
 const baseline=protectedData(),margin=await f.req('',undefined,undefined,undefined,'/api/trading-po-margin'),imports=f.db.prepare('SELECT count(*) n FROM supplier_po_imports').get().n;
 const p=await f.preview([row(),row('PO-2','Done')]);assert.deepEqual(p.summary,{updates:2,unchanged:0,blocked:0});assert.deepEqual(protectedData(),baseline);assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_imports').get().n,imports);
 const saved=await f.save(p);assert.equal(saved.status,200);assert.equal(saved.data.records[0].deliveryState,'Outstanding');assert.equal(saved.data.records[0].overdue,true);assert.equal(saved.data.records[1].overdue,false);assert.deepEqual(protectedData(),baseline);
 assert.deepEqual((await f.req('',undefined,undefined,undefined,'/api/trading-po-margin')).data,margin.data);
 assert.equal((await f.save(p)).data.importId,saved.data.importId);assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_imports').get().n,imports+1);
 const duplicate=await f.preview([row(),row('PO-2','Done')]);assert.deepEqual(duplicate.summary,{updates:0,unchanged:2,blocked:0});assert.equal((await f.save(duplicate)).status,400);
 const changed=await f.preview([row('PO-1','Partial','','Bea')]);assert.equal(changed.rows[0].monitoring.expectedDate,'2026-01-20');await f.save(changed);assert.equal((await f.req()).data.records[0].pic,'Bea');
 const audit=f.db.prepare('SELECT source_json FROM supplier_po_imports ORDER BY rowid DESC LIMIT 1').get();assert.equal(JSON.parse(audit.source_json).deliveryUpdates[0].previous.pic,'Alex');assert.deepEqual(protectedData(),baseline);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'spp-')),file=path.join(dir,'crm.db');await f.db.backup(file);const copy=new Database(file);const g=await fixture(t,copy);assert.deepEqual((await g.req()).data,(await f.req()).data);t.after(()=>{copy.close();fs.rmSync(dir,{recursive:true,force:true});});
});
test('duplicate and conflicting identities, invalid dates, mappings and line-item rows block atomic import',async t=>{
 const f=await fixture(t);await f.seed();await f.seed('AMB','lsb','MYR 1');await f.seed('AMB','lsb','MYR 2');await f.seed('PO-1','lsk');
 for(const rows of [[row(),row()],[row('AMB')],[row('MISSING')],[[...row().slice(0,1),'Other supplier',...row().slice(2)]],[row('PO-1','Awaiting','31/02/2026')],[row('PO-1','Awaiting','2025-12-01')],[row('PO-1','Unmapped')]]){
  const p=await f.preview(rows);assert.ok(p.summary.blocked>0);assert.equal((await f.save(p)).status,400);
 }
 let i=await f.inspect([row()]);assert.equal((await f.req('/preview',f.config(i.token,{confirmDates:false}))).status,400);assert.equal((await f.req('/preview',f.config(i.token,{confirmWholePo:false}))).status,400);assert.equal((await f.req('/preview',f.config(i.token,{mapping:{...mapping,poDate:0}}))).status,400);
 const p=await f.preview([row()]);await f.save(p);const records=(await f.req()).data.records;assert.equal(records.find(r=>r.entity==='lsk').deliveryState,'Unknown');assert.equal(records.find(r=>r.supplierPo==='AMB').ambiguous,true);
});
test('permissions, upload ownership, cancellation, stale previews and wrong worksheets are enforced',async t=>{
 const f=await fixture(t);await f.seed();assert.equal((await f.req('',undefined,'')).status,401);assert.equal((await f.req('',undefined,'denied@e.com')).status,403);assert.equal((await f.req('',undefined,'viewer@e.com')).status,200);
 assert.equal((await f.req('/inspect',await workbook([row()]),'viewer@e.com')).status,403);
 assert.equal((await f.req('/inspect',await workbook([row()],'Other sheet'))).status,400);
 assert.equal((await f.req('/inspect',await workbook([row()],'PO Monitoring Report',s=>{s.getCell('F2').value={formula:'TODAY()',result:46000};}))).status,400);
 const p=await f.preview([row()]);assert.equal((await f.req('/import',{token:p.token,confirm:true},'second@e.com')).status,409);assert.equal((await f.req('/import',{token:p.token,confirm:false})).status,400);
 const other=await f.preview([row('PO-1','Done')]);await f.save(other);assert.equal((await f.save(p)).status,409);
 const q=await f.preview([row('PO-1','Partial')]);await f.req('/preview/'+q.token,undefined,undefined,'DELETE');assert.equal((await f.save(q)).status,409);
 const stale=await f.preview([row()]);await f.seed('PO-NEW');assert.equal((await f.save(stale)).status,409);
});
test('metadata detaches when a masterlist identity changes and current PO updates keep delivery metadata',async t=>{
 const f=await fixture(t);await f.seed();await f.save(await f.preview([row()]));const record=f.db.prepare('SELECT * FROM supplier_po_records').get(),data=JSON.parse(record.data_json);
 f.db.prepare('UPDATE supplier_po_records SET data_json=?,revision=revision+1 WHERE id=?').run(JSON.stringify({...data,sourceAmount:'MYR 200'}),record.id);assert.equal((await f.req()).data.records[0].deliveryState,'Outstanding');
 f.db.prepare('UPDATE supplier_po_records SET data_json=?,revision=revision+1 WHERE id=?').run(JSON.stringify({...data,supplier:'Different'}),record.id);assert.equal((await f.req()).data.records[0].deliveryState,'Unknown');
});

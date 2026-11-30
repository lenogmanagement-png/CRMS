'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const model=require('../public/supplier-po-model');
const mapping=model.defaultMapping(model.headers);
const row=extra=>model.headers.map(label=>({'#':1,Supplier:'Supplier A',Customer:'Customer A','RFx No.':'QT-1','Customer PO No.':'CPO-1','PO No.':'SPO-1',Amount:'MYR 1,234.56','Approval Date':'09/10/2026 12:05 PM',...extra})[label]);
const payload=(rows,entity='lsb')=>({rows,mapping,columns:model.headers,entity,firstRow:3,filename:'supplier.xlsx',sheetName:'Sheet1'});
async function workbookRows(){const book=new ExcelJS.Workbook();await book.xlsx.readFile('trading-po-reference/Supplier PO Listing_2026-10-09-00-37-20.xlsx');return Array.from({length:588},(_,i)=>Array.from({length:8},(_,j)=>book.worksheets[0].getCell(i+3,j+1).value??''));}
async function fixture(t,savedDb){
  const db=savedDb||new Database(':memory:');const app=express();app.use(express.json({limit:'25mb'}));
  if(!savedDb)db.exec(fs.readFileSync(require.resolve('../server'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
  try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  if(!savedDb){
    for(const [email,view,edit]of [['editor@example.com',true,true],['second@example.com',true,true],['viewer@example.com',true,false],['denied@example.com',false,false]])db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
    db.prepare('INSERT INTO kv_store VALUES (?,?,?)').run('lenog_crm_trading','[{"id":"existing","no":"QT-1","awardedAmount":42}]','before');
    db.prepare('INSERT INTO tenders (bbRef,eid,itbName) VALUES (?,?,?)').run('Existing','lsb','Existing tender');
  }
  require('../trading-po-margin')(app,db,admin);require('../supplier-po')(app,db,admin);
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));if(!savedDb)db.close();});
  const base='http://127.0.0.1:'+server.address().port;
  async function request(suffix='',body,email='editor@example.com',method=body?'POST':'GET'){
    const response=await fetch(base+'/api/supplier-pos'+suffix,{method,headers:{'Content-Type':'application/json',...(email?{'X-User-Email':email}:{})},body:body?JSON.stringify(body):undefined});
    return {status:response.status,data:await response.json()};
  }
  const preview=async(rows,entity='lsb')=>{const result=await request('/preview',payload(rows,entity));assert.equal(result.status,200,JSON.stringify(result.data));return result.data;};
  const commit=(p,choices=p.rows.filter(r=>r.kind==='new').map(r=>({rowNumber:r.rowNumber,action:'new'})))=>request('/import',{token:p.token,choices,confirmUnverifiedRecords:true});
  const protectedData=()=>['kv_store','tenders','trading_deals','app_users'].map(name=>[name,db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()]);
  return {db,request,preview,commit,protectedData,base};
}

test('supplier parser preserves original amount/reference values, seven currencies and uncertain source rows',async()=>{
  const source=await workbookRows(),parsed=model.parse(source,mapping,'lsk');
  assert.equal(parsed.length,588);assert.ok(parsed.every(r=>r.errors.length===0));
  assert.deepEqual(Object.fromEntries([...new Set(parsed.map(r=>r.data.currency))].map(currency=>[currency,parsed.filter(r=>r.data.currency===currency).length])),{MYR:521,USD:36,CNY:13,IDR:5,SGD:7,EUR:5,AUD:1});
  assert.equal(parsed[0].data.customerPo,3400944032);assert.equal(parsed[0].data.sourceAmount,'MYR 795.00');assert.equal(parsed[0].data.amountDecimal,'795');
  assert.deepEqual(parsed[0].sourceCells,source[0]);assert.equal(parsed[0].data.approvalDate,'2026-01-05T10:43:00');
  assert.ok(parsed.find(r=>r.rowNumber===578).warnings.some(w=>w.includes('number is missing')));
  assert.ok(parsed[0].warnings.some(w=>w.includes('Supplier name is missing')));
  const plan=model.plan(parsed,[]);assert.ok(plan.find(r=>r.rowNumber===233).warnings.some(w=>w.includes('differing observations')));
  assert.equal(plan.filter(r=>r.kind==='new').length,588);
});

test('mapping and validation reject corrupt rows while precision, zero, unknown currency and original values remain intact',()=>{
  const columns=[...model.headers].reverse(),map=model.defaultMapping(columns),data={'#':5,Supplier:' Supplier A ',Customer:'Customer A','RFx No.':'QT-1','Customer PO No.':123,'PO No.':'SPO-1',Amount:'USD 1,234.5678','Approval Date':'09/10/2026 12:05 AM'};
  const p=model.parse([columns.map(label=>data[label])],map,'sp')[0];assert.equal(p.data.sourceAmount,data.Amount);assert.equal(p.data.amountDecimal,'1234.5678');assert.equal(p.data.supplier,' Supplier A ');assert.equal(p.data.approvalDate,'2026-10-09T00:05:00');assert.ok(p.warnings.some(w=>w.includes('extra precision')));
  assert.deepEqual(model.amount('0'),{currency:null,amountDecimal:'0'});assert.deepEqual(model.amount('-MYR 10'),null);assert.deepEqual(model.amount('MYR -10'),{currency:'MYR',amountDecimal:'-10'});
  assert.equal(model.amount('MYR 1,23.45'),null);assert.equal(model.approvalDate('31/02/2026 01:00 PM'),null);assert.equal(model.approvalDate('09/10/2026 13:00 PM'),null);
  assert.equal(model.approvalDate(0,true),'1904-01-01T00:00:00');
  assert.throws(()=>model.parse([],{...mapping,supplierPo:-1},'lsb'),/Map PO No/);
  assert.throws(()=>model.parse([],{...mapping,supplier:mapping.customer},'lsb'),/only one field/);
  assert.throws(()=>model.parse([],mapping,'bad'),/valid entity/);
  assert.ok(model.parse([row({Amount:'bad','Approval Date':'31/02/2026'})],mapping,'lsb')[0].errors.length===2);
});

test('reference workbook preview writes nothing; confirm stores all 588 originals for selected entity without financial changes',async t=>{
  const f=await fixture(t),source=await workbookRows(),before=f.protectedData();
  const p=await f.preview(source,'sp');assert.equal(p.summary.new,588);assert.equal(p.summary.invalid,0);assert.equal(p.summary.flagged,588);
  assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_records').get().n,0);
  const saved=await f.commit(p);assert.equal(saved.status,200);assert.equal(saved.data.summary.added,588);
  assert.ok(saved.data.records.every(r=>r.entity==='sp'&&r.status==='unverified'&&r.needsReview));
  const sources=await f.request('/imports/'+saved.data.importId+'/source',null,'viewer@example.com');assert.deepEqual(sources.data.source.rows,source);
  for(const record of saved.data.records){const h=await f.request('/'+record.id+'/history');assert.deepEqual(h.data.versions[0].source.cells,source[h.data.versions[0].source.rowNumber-3]);}
  assert.equal((await f.request('?entity=lsb')).data.records.length,0);assert.equal((await f.request('?entity=sp','', 'viewer@example.com')).data.records.length,588);
  assert.deepEqual(f.protectedData(),before);
  const margin=await fetch(f.base+'/api/trading-po-margin',{headers:{'X-User-Email':'viewer@example.com'}}).then(r=>r.json());
  assert.equal(margin.calculationReady,false);assert.deepEqual(margin.summary,{salesMinor:null,costMinor:null,marginMinor:null,marginPercent:null});
});

test('duplicate prevention ignores display index and formatting; retries are idempotent and separate observations stay preserved',async t=>{
  const f=await fixture(t);let p=await f.preview([row(),row({'#':99,Amount:'myr 1234.560'})]);assert.equal(p.summary.duplicates,1);
  const first=await f.commit(p),retry=await f.commit(p);assert.equal(first.data.importId,retry.data.importId);assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_imports').get().n,1);
  p=await f.preview([row({'#':42})]);assert.equal(p.summary.duplicates,1);await f.commit(p);assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_records').get().n,1);
  p=await f.preview([row({Amount:'MYR 999'})]);assert.equal(p.summary.review,1);assert.equal(p.rows[0].action,'skip');
  await f.commit(p,[{rowNumber:3,action:'new'}]);assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_records').get().n,2);
  await f.commit(await f.preview([row()],'lsk'));assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_records').get().n,3);
});

test('reviewed updates preserve blank values and archive source history without mixing amount currencies',async t=>{
  const f=await fixture(t),first=await f.commit(await f.preview([row()])),id=first.data.records[0].id;
  const p=await f.preview([row({Supplier:'','Customer PO No.':'',Amount:'USD 50.1234'})]);
  const update=await f.commit(p,[{rowNumber:3,action:id}]);assert.equal(update.status,200);const record=update.data.records[0];
  assert.equal(record.revision,2);assert.equal(record.data.supplier,'Supplier A');assert.equal(record.data.customerPo,'CPO-1');assert.equal(record.currency,'USD');assert.equal(record.amountDecimal,'50.1234');assert.equal(record.status,'unverified');
  const history=(await f.request('/'+id+'/history')).data.versions;assert.equal(history.length,2);assert.equal(history[1].data.sourceAmount,'MYR 1,234.56');assert.equal(history[0].source.cells[6],'USD 50.1234');
  const unknown=await f.commit(await f.preview([row({Amount:'25'})]),[{rowNumber:3,action:id}]);assert.equal(unknown.data.records[0].currency,null);assert.equal(unknown.data.records[0].amountDecimal,'25');
});

test('ownership, permissions, cancellation and stale previews prevent unauthorized or partial writes',async t=>{
  const f=await fixture(t);assert.equal((await f.request('',null,'')).status,401);assert.equal((await f.request('',null,'denied@example.com')).status,403);
  assert.equal((await f.request('/preview',payload([row()]),'viewer@example.com')).status,403);
  const p=await f.preview([row()]),stale=await f.preview([row({'PO No.':'SPO-2'})]);
  assert.equal((await f.request('/import',{token:p.token,choices:[]})).status,400);
  assert.equal((await f.request('/import',{token:p.token,choices:[],confirmUnverifiedRecords:true},'second@example.com')).status,409);
  await f.commit(p);assert.equal((await f.commit(stale)).status,409);
  const cancelled=await f.preview([row({'PO No.':'SPO-3'})]);await f.request('/preview/'+cancelled.token,null,'editor@example.com','DELETE');assert.equal((await f.commit(cancelled)).status,409);
  const current=(await f.request()).data.records[0],before=f.db.prepare('SELECT * FROM supplier_po_records').all();
  const conflict=await f.preview([row({Amount:'MYR 5'}),row({Amount:'MYR 6'})]);assert.equal((await f.commit(conflict,[{rowNumber:3,action:current.id},{rowNumber:4,action:current.id}])).status,400);
  assert.deepEqual(f.db.prepare('SELECT * FROM supplier_po_records').all(),before);assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_revisions').get().n,0);
  const rollback=await f.preview([row({'PO No.':'SPO-4'}),row({'PO No.':'SPO-5'})]);assert.equal((await f.commit(rollback,[{rowNumber:3,action:'new'},{rowNumber:4,action:'unknown'}])).status,400);assert.deepEqual(f.db.prepare('SELECT * FROM supplier_po_records').all(),before);
  assert.equal((await f.request('?entity=bad')).status,400);assert.equal((await f.request('/'+current.id+'/history',null,'denied@example.com')).status,403);
});

test('invalid rows are not saved; incomplete references remain preserved with review flags',async t=>{
  const f=await fixture(t),p=await f.preview([row({'PO No.':'',Supplier:'','Customer PO No.':''}),row({Amount:'not an amount'})]);
  assert.equal(p.summary.new,1);assert.equal(p.summary.invalid,1);const saved=await f.commit(p);assert.equal(saved.data.records.length,1);assert.ok(saved.data.records[0].reviewReasons.some(reason=>reason.includes('number is missing')));
  const source=(await f.request('/imports/'+saved.data.importId+'/source')).data.source;assert.equal(source.rows[1][6],'not an amount');
});

test('retrieval and original source values survive closing and reopening a physical database',async t=>{
  const f=await fixture(t);const initial=await f.commit(await f.preview(await workbookRows()));
  const folder=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'supplier-po-persistence-')),file=require('node:path').join(folder,'crm.db');
  await f.db.backup(file);let copy=new Database(file);assert.equal(copy.prepare('SELECT count(*) n FROM supplier_po_records').get().n,588);copy.close();copy=new Database(file);
  const next=await fixture(t,copy);assert.deepEqual((await next.request()).data.records,initial.data.records);assert.equal((await next.request('/imports')).data.imports.length,1);
  t.after(()=>{copy.close();fs.rmSync(folder,{recursive:true,force:true});});
});

test('editors can remove a stored Supplier PO; viewers cannot; removal is logged with the full record',async t=>{
  const f=await fixture(t);
  const p=await f.preview([row(),row({'PO No.':'SPO-2',Amount:'USD 187.00'})]);assert.equal((await f.commit(p)).status,200);
  const target=(await f.request('')).data.records.find(r=>r.data.supplierPo==='SPO-2');
  assert.equal((await f.request('/'+target.id,undefined,'viewer@example.com','DELETE')).status,403);
  const removed=await f.request('/'+target.id,undefined,'editor@example.com','DELETE');
  assert.equal(removed.status,200);assert.deepEqual(removed.data.records.map(r=>r.data.supplierPo),['SPO-1']);
  assert.equal((await f.request('/'+target.id,undefined,'editor@example.com','DELETE')).status,404);
  const log=f.db.prepare("SELECT * FROM activity_log WHERE action='delete' ORDER BY rowid DESC").get();
  assert.match(log.summary,/SPO-2/);assert.equal(JSON.parse(log.details).data.sourceAmount,'USD 187.00');
  // A re-upload containing the PO adds it back as new.
  const again=await f.preview([row({'PO No.':'SPO-2',Amount:'USD 187.00'})]);assert.equal(again.rows[0].kind,'new');
});

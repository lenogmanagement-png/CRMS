'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const express=require('express'),Database=require('better-sqlite3');
const sModel=require('../public/supplier-po-model'),marginModel=require('../trading-po-margin-model');
async function fixture(t,savedDb){
  const db=savedDb||new Database(':memory:'),app=express();app.use(express.json({limit:'25mb'}));
  if(!savedDb)db.exec(fs.readFileSync(require.resolve('../server'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(prior==null)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  if(!savedDb){
    for(const [email,view,edit]of [['editor@example.com',true,true],['second@example.com',true,true],['viewer@example.com',true,false],['denied@example.com',false,false]])db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email,email,JSON.stringify({tenders:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
    db.prepare('INSERT INTO kv_store VALUES (?,?,?)').run('lenog_crm_trading','[{"no":"ORIGINAL","awardedAmount":999}]','before');
    db.prepare('INSERT INTO tenders (bbRef,eid,itbName) VALUES (?,?,?)').run('Original','lsb','Original tender');
    db.prepare('INSERT INTO trading_deals (month,client,entity,status,value) VALUES (?,?,?,?,?)').run('Oct','Original','lsb','Won',12);
  }
  require('../supplier-po')(app,db,admin);require('../trading-po-margin')(app,db,admin);
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));if(!savedDb)db.close();});
  async function request(path,body,email='editor@example.com'){
    const response=await fetch('http://127.0.0.1:'+server.address().port+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(email?{'X-User-Email':email}:{})},body:body?JSON.stringify(body):undefined});return {status:response.status,data:await response.json()};
  }
  const read=async()=>{const r=await request('/api/trading-po-margin');assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
  // Sales now come from Trading Performance won quotations (RFQ Awarded uploads).
  let tradingSeq=0;
  const importCustomer=async(list,entity='lsb')=>{
    const row=db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_trading'").get(),deals=row?JSON.parse(row.value):[];
    const added=list.map(extra=>{
      const v={'Customer PO':'CPO-1',Client:'Customer A','Job No.':'JOB-1','Quote No.':'Q-1','Awarded Amount':'1000',...extra};
      return {id:'trading-'+(++tradingSeq),entity,status:'Won',no:v['Quote No.'],jobNo:v['Job No.'],customerPo:v['Customer PO'],client:v.Client,
        awardedAmount:Number(v['Awarded Amount']),poDate:v['Customer PO Date']||v['Created Date']||'2026-10-14',createdDate:v['Created Date']||'2026-10-01'};
    });
    db.prepare("INSERT INTO kv_store VALUES ('lenog_crm_trading',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify([...deals,...added]),'test');
    return {records:added.map(d=>({id:d.id,entity:d.entity}))};
  };
  const importSupplier=async(list,entity='lsb',actions)=>{
    const rows=list.map((extra,i)=>sModel.headers.map(h=>({'#':i+1,Supplier:'Supplier A',Customer:'Customer A','RFx No.':'Q-1','Customer PO No.':'CPO-1','PO No.':'SPO-'+(i+1),Amount:'MYR 100.00','Approval Date':'14/10/2026 01:00 PM',...extra})[h]??''));
    const p=await request('/api/supplier-pos/preview',{rows,mapping:sModel.defaultMapping(sModel.headers),entity,firstRow:3,filename:'supplier.xlsx',sheetName:'Supplier PO Masterlist'});assert.equal(p.status,200,JSON.stringify(p.data));
    const r=await request('/api/supplier-pos/import',{token:p.data.token,confirmUnverifiedRecords:true,choices:actions||p.data.rows.filter(row=>row.kind==='new').map(row=>({rowNumber:row.rowNumber,action:'new'}))});assert.equal(r.status,200,JSON.stringify(r.data));return r.data;
  };
  const bodyFor=async(type,id,overrides={})=>{
    const state=await read(),r=(type==='customer'?state.customerRecords:state.supplierRecords).find(row=>row.id===id);
    const details={evidence:'Verified against source PO documents for this test',amountDecimal:r.sourceAmountDecimal,currency:r.sourceCurrency||'MYR',taxBasis:'excludes_sst',
      activeConfirmed:true,amountConfirmed:true,referencesConfirmed:true,referenceBasis:'po',verifiedPoReferences:r.poReferences,
      verifiedJobNo:type==='customer'?r.jobNo:'',scope:type==='customer'?'po_total':'whole_po',costsCompleteConfirmed:true,...overrides};
    if(details.links)details.links=details.links.map(link=>({...link,customerReferenceTag:link.customerReferenceTag??state.customerRecords.find(c=>c.id===link.customerId)?.referenceTag}));
    return {type,id,sourceTag:r.sourceTag,decision:'verified',details};
  };
  const previewReview=body=>request('/api/trading-po-margin/review/preview',body);
  const saveBody=async body=>{const p=await previewReview(body);assert.equal(p.status,200,JSON.stringify(p.data));const saved=await request('/api/trading-po-margin/review',{token:p.data.token,confirm:true});assert.equal(saved.status,200,JSON.stringify(saved.data));return saved.data;};
  const verifyCustomer=async(id,extra={})=>saveBody(await bodyFor('customer',id,extra));
  const verifySupplier=async(id,customerId,extra={})=>{
    const state=await read(),c=state.customerRecords.find(row=>row.id===customerId);
    return saveBody(await bodyFor('supplier',id,{links:[{customerId,customerSourceTag:c.sourceTag,basis:'po_quote'}],...extra}));
  };
  const exclude=async(type,id,decision)=>{const state=await read(),r=(type==='customer'?state.customerRecords:state.supplierRecords).find(row=>row.id===id);return saveBody({type,id,sourceTag:r.sourceTag,decision,details:{evidence:'Verified '+decision+' using supporting documents'}});};
  const snapshot=()=>['kv_store','tenders','trading_deals','app_users','supplier_po_records','supplier_po_imports','supplier_po_revisions'].map(name=>[name,db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()]);
  return {db,request,read,importCustomer,importSupplier,bodyFor,previewReview,saveBody,verifyCustomer,verifySupplier,exclude,snapshot};
}
async function basic(f,suppliers=[{Amount:'MYR 100.00'},{Amount:'MYR 200.00'}]){
  const c=await f.importCustomer([{}]),s=await f.importSupplier(suppliers);return {c:c.records[0].id,s:s.records.map(row=>row.id)};
}

test('entity and period scope agree with trading reconciliation and retain unmatched supplier observations',async t=>{
  const f=await fixture(t),analytics=require('../trading-analytics')(f.db);
  const entries=[
    {entity:'lsb',date:'2026-01-10',sales:1000,cost:300},
    {entity:'lsk',date:'2026-02-10',sales:2000,cost:750},
    {entity:'sp',date:'2025-01-10',sales:500,cost:125}
  ];
  const register=entries.map(({entity,date,sales})=>({id:'reg-'+entity,entity,createdDate:date,poDate:date,status:'Won',client:'Customer A',no:'Q-1',jobNo:'JOB-1',customerPo:'CPO-1',awardedAmount:sales}));
  register.push(
    {entity:'lsk',month:'Feb',status:'Won',client:'Legacy',value:.0001},
    {entity:'lsk',createdDate:'2026-02-11',poDate:'2026-02-11',status:'Won',client:'Missing award',no:'RFx-MISSING',quotationAmount:400},
    {id:'reg-conflict',entity:'lsk',createdDate:'2026-02-12',poDate:'2026-02-12',status:'Won',client:'Conflicting reference',no:'Q-2',customerPo:'CPO-CONFLICT',awardedAmount:25}
  );
  f.db.prepare("UPDATE kv_store SET value=? WHERE key='lenog_crm_trading'").run(JSON.stringify(register));
  const reviews=[];
  for(const {entity,date,sales,cost} of entries){
    const s=await f.importSupplier([{Amount:'MYR '+cost}],entity);
    reviews.push(['reg-'+entity,s.records.find(r=>r.entity===entity).id]);
  }
  await f.importCustomer([
    {'Customer PO':'CPO-3','Quote No.':'Q-3','Job No.':'J-3','Created Date':'2026-03-13','Awarded Amount':'50'}
  ],'lsk');
  await f.importSupplier([
    {'PO No.':'ORPHAN','RFx No.':'OTHER','Customer PO No.':'OTHER',Amount:'MYR 999'},
    {'PO No.':'MARCH','RFx No.':'Q-3','Customer PO No.':'CPO-3',Amount:'MYR 10'}
  ],'lsk');
  const baseline=f.snapshot();
  for(const [index,{entity,date,sales,cost}] of entries.entries()){
    const query={entity,year:date.slice(0,4),month:date.slice(5,7)};
    const path='/api/trading-po-margin?'+new URLSearchParams(query);
    const response=await f.request(path);
    assert.equal(response.status,200);
    const view=response.data;
    const report=analytics.analyze(query);
    assert.deepEqual([...view.periodYears].sort(),['2025','2026']);
    assert.deepEqual(view.estimated.summary,report.margin.estimated.summary);
    assert.deepEqual(view.estimated.summary,{salesMinor:sales*100,costMinor:cost*100,marginMinor:(sales-cost)*100,marginPercent:(sales-cost)*100/sales});
    assert.ok(view.estimated.customerRecords.every(r=>r.entity===entity));
    assert.ok(view.estimated.supplierRecords.every(r=>r.entity===entity));
    assert.equal(view.calculationReady,false);
    if(entity==='lsk'){
      assert.deepEqual(view.estimated.supplierRecords.map(r=>r.supplierPo).sort(),['ORPHAN','SPO-1']);
      assert.equal(view.estimated.excludedSupplierRecords.find(r=>r.supplierPo==='ORPHAN').periodUnassigned,true);
      const entityOnly=(await f.request('/api/trading-po-margin?entity=lsk')).data;
      assert.deepEqual(entityOnly.estimated.supplierRecords.map(r=>r.supplierPo).sort(),['MARCH','ORPHAN','SPO-1']);
      assert.equal(report.kpis.value,2025);
      assert.deepEqual(report.reconciliation.award,{count:3,minor:202500});
      // Won register records are the sales observations, so only the record
      // without an award lacks a link; the unmatched one has no supplier cost.
      assert.deepEqual(report.reconciliation.withoutUniqueLink,{count:1,minor:null});
      assert.deepEqual(report.reconciliation.customerStored,{count:2,missing:0,minor:202500});
      assert.deepEqual(report.reconciliation.unmatched,{count:1,minor:2500,missing:0});
      assert.equal(report.reconciliation.missingAwards,1);
      assert.equal(report.reconciliation.differenceMinor,2500);
    }else{
      assert.equal(report.kpis.value,sales);
      assert.deepEqual(report.reconciliation.customerStored,{count:1,minor:sales*100,missing:0});
    }
    const [customerId,supplierId]=reviews[index];
    await f.verifyCustomer(customerId);
    await f.verifySupplier(supplierId,customerId);
    const verified=(await f.request(path)).data;
    assert.equal(verified.calculationReady,true);
    assert.deepEqual(verified.summary,view.estimated.summary);
  }
  const empty=(await f.request('/api/trading-po-margin?entity=sp&year=2026&month=Jan')).data;
  assert.deepEqual(empty.customerRecords,[]);
  assert.deepEqual(empty.supplierRecords,[]);
  assert.equal(empty.calculationReady,false);
  assert.equal(empty.summary.salesMinor,null);
  assert.equal(empty.estimated.summary.costMinor,null);
  assert.deepEqual(f.snapshot(),baseline);
});

test('imported records stay unverified; multiple confirmed supplier costs update sales/profit/margin without mutating originals',async t=>{
  const f=await fixture(t),ids=await basic(f),before=f.snapshot();let state=await f.read();assert.equal(state.calculationReady,false);assert.equal(state.summary.salesMinor,null);assert.equal(state.supplierRecords[0].candidates.length,1);
  await f.verifyCustomer(ids.c);state=await f.verifySupplier(ids.s[0],ids.c);assert.equal(state.summary.salesMinor,null);
  state=await f.verifySupplier(ids.s[1],ids.c);assert.deepEqual(state.summary,{salesMinor:100000,costMinor:30000,marginMinor:70000,marginPercent:70});assert.equal(state.comparison.length,1);assert.equal(state.comparison[0].supplierCosts.length,2);
  assert.deepEqual(f.snapshot(),before);assert.equal(f.db.prepare('SELECT count(*) n FROM trading_po_margin_review_history').get().n,3);
});

test('a new related supplier source or changed value invalidates inclusion until verification and cost coverage are renewed',async t=>{
  const f=await fixture(t),ids=await basic(f,[{}]);await f.verifyCustomer(ids.c);await f.verifySupplier(ids.s[0],ids.c);
  const added=await f.importSupplier([{'PO No.':'SPO-NEW',Amount:'MYR 50'}]);const id=added.records.find(r=>r.data.supplierPo==='SPO-NEW').id;
  let state=await f.read();assert.equal(state.summary.salesMinor,null);assert.ok(state.excludedCustomerRecords[0].reasons.some(r=>r.includes('cost set')));
  await f.verifySupplier(id,ids.c);state=await f.verifyCustomer(ids.c);assert.equal(state.summary.costMinor,15000);
  await f.importSupplier([{'PO No.':'SPO-NEW',Amount:'MYR 75'}],'lsb',[{rowNumber:3,action:id}]);state=await f.read();assert.equal(state.summary.salesMinor,null);assert.ok(state.supplierRecords.find(r=>r.id===id).reasons.some(r=>r.includes('Source changed')));
  await f.verifySupplier(id,ids.c);state=await f.verifyCustomer(ids.c);assert.equal(state.summary.costMinor,17500);
});

test('currencies and tax are never assumed; documented FX and identified SST produce exact net MYR values',async t=>{
  const f=await fixture(t);const customer=await f.importCustomer([{'Awarded Amount':'1100'}]),supplier=await f.importSupplier([{Amount:'USD 110'}]);const c=customer.records[0].id,s=supplier.records[0].id;
  const missingCurrency=await f.bodyFor('customer',c,{currency:''});assert.equal((await f.previewReview(missingCurrency)).status,400);
  assert.equal((await f.previewReview(await f.bodyFor('customer',c,{taxBasis:''}))).status,400);
  await f.verifyCustomer(c,{taxBasis:'includes_sst',sstDecimal:'100'});
  let body=await f.bodyFor('supplier',s,{currency:'MYR'});assert.equal((await f.previewReview(body)).status,400);
  body=await f.bodyFor('supplier',s,{currency:'USD'});assert.equal((await f.previewReview(body)).status,400);
  const state=await f.verifySupplier(s,c,{taxBasis:'includes_sst',sstDecimal:'10',fxRate:'4.2',fxDate:'2026-10-14',fxEvidence:'Approved treasury rate reference'});
  assert.deepEqual(state.summary,{salesMinor:100000,costMinor:42000,marginMinor:58000,marginPercent:58});
  assert.equal(f.db.prepare('SELECT amount_decimal,currency FROM supplier_po_records').get().amount_decimal,'110');
  assert.equal(marginModel.verifiedMoney({amountDecimal:'12.345',currency:'USD',taxBasis:'excludes_sst',fxRate:'4.2',fxDate:'2026-10-14',fxEvidence:'Verified'},'USD').netMinor,5185);
});

test('duplicate/superseded customer revisions and supplier observations require explicit resolution',async t=>{
  const f=await fixture(t);const c=await f.importCustomer([{}, {'Quote No.':'Q-9'}]);const customers=(await f.read()).customerRecords;const active=customers.find(r=>r.quoteNo==='Q-1'),old=customers.find(r=>r.quoteNo==='Q-9');
  const s=await f.importSupplier([{}, {Amount:'MYR 120','PO No.':'SPO-1'}]);const costs=(await f.read()).supplierRecords;const cost=costs.find(r=>r.sourceAmountDecimal==='100'),other=costs.find(r=>r.sourceAmountDecimal==='120');
  await f.verifyCustomer(active.id);await f.verifySupplier(cost.id,active.id);assert.equal((await f.read()).summary.salesMinor,null);
  await f.exclude('customer',old.id,'superseded');assert.equal((await f.read()).summary.salesMinor,null);
  const state=await f.exclude('supplier',other.id,'duplicate');assert.equal(state.summary.costMinor,10000);assert.equal(state.summary.salesMinor,100000);
  assert.ok(state.excludedCustomerRecords.some(r=>r.reasons.some(reason=>reason.includes('superseded'))));assert.ok(state.excludedSupplierRecords.some(r=>r.reasons.some(reason=>reason.includes('duplicate'))));
  assert.equal(JSON.parse(f.db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_trading'").get().value).length,3);assert.equal(f.db.prepare('SELECT count(*) n FROM supplier_po_records').get().n,2);
});

test('whole sales totals are counted once and distinct verified allocations can share a PO without double-counting',async t=>{
  const f=await fixture(t);await f.importCustomer([{'Awarded Amount':'1000'}, {'Awarded Amount':'100','Quote No.':'Q-2','Job No.':'JOB-2'}]);await f.importSupplier([{'PO No.':'SPO-1',Amount:'MYR 100'}, {'PO No.':'SPO-2','RFx No.':'Q-2',Amount:'MYR 50'}]);
  const initial=await f.read(),c1=initial.customerRecords.find(r=>r.jobNo==='JOB-1'),c2=initial.customerRecords.find(r=>r.jobNo==='JOB-2'),s1=initial.supplierRecords.find(r=>r.supplierPo==='SPO-1'),s2=initial.supplierRecords.find(r=>r.supplierPo==='SPO-2');
  await f.verifyCustomer(c1.id,{scope:'allocation',allocationReference:'Allocation Q-1'});await f.verifyCustomer(c2.id,{scope:'allocation',allocationReference:'Allocation Q-2'});await f.verifySupplier(s1.id,c1.id);const state=await f.verifySupplier(s2.id,c2.id);
  assert.equal(state.summary.salesMinor,110000);assert.equal(state.summary.costMinor,15000);assert.equal(state.summary.marginMinor,95000);assert.ok(Math.abs(state.summary.marginPercent-86.363636)<.00001);
});

test('combined bundles need exact source allocations and shared supplier costs need complete MYR allocations',async t=>{
  const f=await fixture(t);const customer=await f.importCustomer([{'Customer PO':'CPO-1 & CPO-2'}]),supplier=await f.importSupplier([{'Customer PO No.':'CPO-1 & CPO-2'}]);const c=customer.records[0].id,s=supplier.records[0].id;
  assert.equal((await f.previewReview(await f.bodyFor('customer',c))).status,400);
  await f.verifyCustomer(c,{poAllocations:[{poReference:'CPO-1',amountDecimal:'400'},{poReference:'CPO-2',amountDecimal:'600'}]});
  assert.equal((await f.previewReview(await f.bodyFor('supplier',s))).status,400);
  const state=await f.verifySupplier(s,c,{scope:'allocated'});assert.equal(state.summary.salesMinor,100000);assert.equal(state.summary.costMinor,10000);assert.equal(state.comparison.length,1);
});

test('one supplier PO allocated across two customer groups is counted once; overall margin uses eligible aggregate totals',async t=>{
  const f=await fixture(t);await f.importCustomer([{}, {'Customer PO':'CPO-2','Quote No.':'Q-2','Job No.':'JOB-2','Awarded Amount':'100'}]);const supplier=await f.importSupplier([{'Customer PO No.':'CPO-1 & CPO-2',Amount:'MYR 150'}]);
  const state0=await f.read(),c1=state0.customerRecords.find(r=>r.customerPo==='CPO-1'),c2=state0.customerRecords.find(r=>r.customerPo==='CPO-2'),s=supplier.records[0].id;
  await f.verifyCustomer(c1.id);await f.verifyCustomer(c2.id);
  const body=await f.bodyFor('supplier',s,{scope:'allocated',links:[{customerId:c1.id,customerSourceTag:c1.sourceTag,basis:'po',amountMYR:'100'},{customerId:c2.id,customerSourceTag:c2.sourceTag,basis:'po',amountMYR:'50'}]});
  const bad=JSON.parse(JSON.stringify(body));bad.details.links[1].amountMYR='100';assert.equal((await f.previewReview(bad)).status,400);
  const result=await f.saveBody(body);assert.equal(result.comparison.length,2);assert.equal(result.summary.costMinor,15000);assert.equal(result.summary.salesMinor,110000);
  const partial=await f.exclude('customer',c2.id,'hold');assert.equal(partial.summary.salesMinor,100000);assert.equal(partial.summary.costMinor,10000);assert.ok(partial.excludedSupplierRecords[0].reasons.some(r=>r.includes('Some explicitly allocated')));
});

test('unmatched or conflicting references and cross-entity mappings stay excluded until reliable manual evidence is provided',async t=>{
  const f=await fixture(t);const customer=await f.importCustomer([{}]),other=await f.importCustomer([{}],'lsk'),supplier=await f.importSupplier([{'Customer PO No.':'OTHER','RFx No.':'OTHER'}]);
  const c=customer.records[0].id,s=supplier.records[0].id;let state=await f.read();assert.ok(state.excludedSupplierRecords[0].reasons.some(r=>r.includes('No matching')));
  await f.verifyCustomer(c);const target=(await f.read()).customerRecords.find(r=>r.id===c);
  const otherId=other.records.find(r=>r.entity==='lsk').id;
  const wrong=await f.bodyFor('supplier',s,{links:[{customerId:otherId,customerSourceTag:(await f.read()).customerRecords.find(r=>r.id===otherId).sourceTag,basis:'manual',reference:'External reference'}]});assert.equal((await f.previewReview(wrong)).status,400);
  assert.equal((await f.previewReview(await f.bodyFor('supplier',s,{links:[{customerId:c,customerSourceTag:target.sourceTag,basis:'po'}]}))).status,400);
  await f.verifySupplier(s,c,{links:[{customerId:c,customerSourceTag:target.sourceTag,basis:'manual',reference:'Verified corrected PO/job in purchase document'}]});
  assert.equal((await f.read()).summary.salesMinor,null);state=await f.verifyCustomer(c);assert.equal(state.summary.costMinor,10000);
});

test('zero verified sales and real losses remain valid without dividing by zero',async t=>{
  const f=await fixture(t);const c=await f.importCustomer([{'Awarded Amount':0}]),s=await f.importSupplier([{}]);await f.verifyCustomer(c.records[0].id);const state=await f.verifySupplier(s.records[0].id,c.records[0].id);
  assert.equal(state.calculationReady,true);assert.deepEqual(state.summary,{salesMinor:0,costMinor:10000,marginMinor:-10000,marginPercent:null});
});

test('review preview writes nothing; ownership, edit permissions, source revisions and concurrent changes are enforced',async t=>{
  const f=await fixture(t),ids=await basic(f,[{}]),body=await f.bodyFor('customer',ids.c);
  assert.equal((await f.request('/api/trading-po-margin',null,'viewer@example.com')).status,200);assert.equal((await f.request('/api/trading-po-margin',null,'denied@example.com')).status,403);
  assert.equal((await f.request('/api/trading-po-margin/review/preview',body,'viewer@example.com')).status,403);
  assert.equal((await f.previewReview({...body,sourceTag:'stale'})).status,409);
  const p=await f.previewReview(body);assert.equal(p.status,200);assert.equal(f.db.prepare('SELECT count(*) n FROM trading_po_margin_reviews').get().n,0);
  assert.equal((await f.request('/api/trading-po-margin/review',{token:p.data.token})).status,400);
  assert.equal((await f.request('/api/trading-po-margin/review',{token:p.data.token,confirm:true},'second@example.com')).status,409);
  await f.exclude('supplier',ids.s[0],'hold');assert.equal((await f.request('/api/trading-po-margin/review',{token:p.data.token,confirm:true})).status,409);
  const next=await f.previewReview(await f.bodyFor('customer',ids.c));const saved=await f.request('/api/trading-po-margin/review',{token:next.data.token,confirm:true});assert.equal(saved.status,200);
  assert.equal((await f.request('/api/trading-po-margin/review',{token:next.data.token,confirm:true})).status,200);assert.equal(f.db.prepare("SELECT count(*) n FROM trading_po_margin_review_history WHERE record_type='customer'").get().n,1);
});

test('audit failure rolls back review metadata and leaves imported records unchanged',async t=>{
  const f=await fixture(t),ids=await basic(f,[{}]),before=f.snapshot(),p=await f.previewReview(await f.bodyFor('customer',ids.c));
  f.db.exec("CREATE TRIGGER fail_margin_log BEFORE INSERT ON activity_log WHEN NEW.action='update' BEGIN SELECT RAISE(ABORT,'Test rollback'); END;");
  assert.equal((await f.request('/api/trading-po-margin/review',{token:p.data.token,confirm:true})).status,400);
  assert.equal(f.db.prepare('SELECT count(*) n FROM trading_po_margin_reviews').get().n,0);assert.equal(f.db.prepare('SELECT count(*) n FROM trading_po_margin_review_history').get().n,0);assert.deepEqual(f.snapshot(),before);
});

test('confirmed margins, links, evidence and review history persist after closing and reopening SQLite',async t=>{
  const f=await fixture(t),ids=await basic(f,[{}]);await f.verifyCustomer(ids.c);const state=await f.verifySupplier(ids.s[0],ids.c);
  const folder=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'po-margin-persistence-')),file=require('node:path').join(folder,'crm.db');
  await f.db.backup(file);let db=new Database(file);assert.equal(db.prepare('SELECT count(*) n FROM trading_po_margin_reviews').get().n,2);db.close();db=new Database(file);
  const next=await fixture(t,db);assert.deepEqual((await next.read()).summary,state.summary);assert.deepEqual((await next.read()).comparison,state.comparison);
  const history=await next.request('/api/trading-po-margin/reviews/supplier/'+ids.s[0]);assert.equal(history.data.reviews.length,1);assert.equal(history.data.reviews[0].details.links[0].customerId,ids.c);
  t.after(()=>{db.close();fs.rmSync(folder,{recursive:true,force:true});});
});

test('net-value previews are read-only and placeholder/contradictory job references cannot be verified',async t=>{
  const f=await fixture(t),ids=await basic(f,[{}]),body=await f.bodyFor('customer',ids.c,{taxBasis:'includes_sst',sstDecimal:'100'}),before=f.snapshot();
  const estimate=await f.request('/api/trading-po-margin/review/value-preview',body);assert.equal(estimate.status,200);assert.equal(estimate.data.value.netMinor,90000);
  assert.equal(f.db.prepare('SELECT count(*) n FROM trading_po_margin_reviews').get().n,0);assert.deepEqual(f.snapshot(),before);
  assert.equal((await f.previewReview(await f.bodyFor('customer',ids.c,{referenceBasis:'job',verifiedJobNo:'TBC'}))).status,400);
  const state=await f.read(),c=state.customerRecords.find(r=>r.id===ids.c);
  const bad=await f.bodyFor('supplier',ids.s[0],{referenceBasis:'job',verifiedJobNo:'WRONG-JOB',links:[{customerId:c.id,customerSourceTag:c.sourceTag,basis:'quote'}]});
  assert.equal((await f.previewReview(bad)).status,400);
  assert.equal((await f.request('/api/trading-po-margin/review/value-preview',body,'viewer@example.com')).status,403);
});

test('oversized aggregate totals are excluded without unsafe arithmetic or breaking retrieval',async t=>{
  const f=await fixture(t);await f.importCustomer([{'Awarded Amount':'50000000000000'}, {'Awarded Amount':'50000000000000','Customer PO':'CPO-2','Job No.':'JOB-2','Quote No.':'Q-2'}]);
  await f.importSupplier([{}, {'PO No.':'SPO-2','Customer PO No.':'CPO-2','RFx No.':'Q-2'}]);
  const state=await f.read();for(const c of state.customerRecords)await f.verifyCustomer(c.id);
  for(const s of state.supplierRecords){const target=state.customerRecords.find(c=>c.customerPo===s.customerPo);await f.verifySupplier(s.id,target.id);}
  const final=await f.read();assert.equal(final.calculationReady,false);assert.equal(final.summary.salesMinor,null);assert.ok(final.excludedCustomerRecords.every(c=>c.reasons.some(reason=>reason.includes('safe reporting limit'))));
});

test('potential customer-name aliases or conflicting PO names cannot silently duplicate sales or omit related costs',async t=>{
  const f=await fixture(t);await f.importCustomer([{}, {Client:'Customer A alternate name','Quote No.':'Q-ALIAS'}]);const supplier=await f.importSupplier([{}]);
  const state=await f.read(),primary=state.customerRecords.find(c=>c.customer==='Customer A'),alias=state.customerRecords.find(c=>c.customer==='Customer A alternate name');
  await f.verifyCustomer(primary.id);await f.verifySupplier(supplier.records[0].id,primary.id);assert.equal((await f.read()).summary.salesMinor,null);
  await f.exclude('customer',alias.id,'duplicate');assert.equal((await f.read()).summary.salesMinor,100000);
  await f.importSupplier([{'PO No.':'SPO-NAME-CONFLICT',Customer:'Different customer name',Amount:'MYR 50'}]);const next=await f.read();assert.equal(next.summary.salesMinor,null);assert.ok(next.supplierRecords.find(s=>s.supplierPo==='SPO-NAME-CONFLICT').candidates.some(c=>c.id===primary.id));
});

test('changed confirmed matching references invalidate manual cost bindings without changing original records',async t=>{
  const f=await fixture(t),ids=await basic(f,[{}]);await f.verifyCustomer(ids.c);const before=await f.read(),customer=before.customerRecords.find(c=>c.id===ids.c);
  await f.verifySupplier(ids.s[0],ids.c,{links:[{customerId:customer.id,customerSourceTag:customer.sourceTag,basis:'manual',reference:'Verified PO/job documents'}]});assert.equal((await f.read()).summary.salesMinor,100000);
  await f.verifyCustomer(ids.c,{verifiedPoReferences:['CORRECTED-CPO']});const state=await f.read();assert.equal(state.summary.salesMinor,null);assert.ok(state.supplierRecords[0].reasons.some(r=>r.includes('references or allocation scope changed')));
  assert.equal(JSON.parse(f.db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_trading'").get().value).find(d=>d.id===ids.c).customerPo,'CPO-1');
});

test('costs bound to an excluded duplicate sales observation are not silently omitted from the active comparison',async t=>{
  const f=await fixture(t);await f.importCustomer([{}, {'Quote No.':'Q-9'}]);await f.importSupplier([{}, {'PO No.':'SPO-2','RFx No.':'Q-9',Amount:'MYR 200'}]);const state=await f.read(),active=state.customerRecords.find(c=>c.quoteNo==='Q-1'),old=state.customerRecords.find(c=>c.quoteNo==='Q-9'),a=state.supplierRecords.find(s=>s.supplierPo==='SPO-1'),b=state.supplierRecords.find(s=>s.supplierPo==='SPO-2');
  await f.verifyCustomer(active.id);await f.verifyCustomer(old.id);await f.verifySupplier(a.id,active.id);await f.verifySupplier(b.id,old.id);
  await f.exclude('customer',old.id,'duplicate');assert.equal((await f.read()).summary.salesMinor,null);assert.ok((await f.read()).supplierRecords.find(s=>s.id===b.id).reasons.some(r=>r.includes('excluded overlapping')));
  const current=(await f.read()).customerRecords.find(c=>c.id===active.id);const result=await f.verifySupplier(b.id,active.id,{links:[{customerId:active.id,customerSourceTag:current.sourceTag,basis:'po'}]});assert.equal(result.summary.costMinor,30000);assert.equal(result.summary.marginMinor,70000);
});


test('CRM imports immediately feed estimates; repeated imports do not count twice and source records stay unchanged',async t=>{
 const f=await fixture(t);await basic(f);
 await f.importCustomer([{'Customer PO':'CPO-2','Job No.':'JOB-2','Quote No.':'Q-2','Awarded Amount':'100'}]);
 await f.importSupplier([{'Customer PO No.':'CPO-2','RFx No.':'Q-2','PO No.':'SPO-3',Amount:'MYR 100'}]);
 const before=f.snapshot(),state=await f.read();
 assert.deepEqual(state.estimated.summary,{salesMinor:110000,costMinor:40000,marginMinor:70000,marginPercent:63.636364});
 assert.equal(state.summary.salesMinor,null);assert.ok(state.estimated.matchedGroups.every(g=>g.verification==='Provisional'));
 assert.deepEqual(f.snapshot(),before);
 await f.importCustomer([{}]);await f.importSupplier([{Amount:'MYR 100.00'},{Amount:'MYR 200.00'}]);
 assert.deepEqual((await f.read()).estimated.summary,state.estimated.summary);
});

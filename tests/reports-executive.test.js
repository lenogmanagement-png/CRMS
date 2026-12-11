'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const model=require('../reports-model'),exec=require('../reports-executive-model'),renderer=require('../reports-executive-pdf');
const won=(client,poDate,amount,entity='lsb')=>({no:'Q-'+client+poDate,entity,client,status:'Won',createdDate:poDate,poDate,awardedAmount:amount});
const lost=(client,date)=>({no:'L-'+client+date,entity:'lsb',client,status:'Lost',createdDate:date});
const rfx=(customer,created_date,pic,status='Submitted',due_date=created_date)=>({customer,created_date,pic,status,due_date,rfx_type:'RFQ',quotation_no:customer+created_date});
function build(records,rfxRecords,input={}){
 return model.buildMulti({type:'monthly',year:2026,month:11,entity:'all',sections:['trading','tender','sourcingQuotation'],...input},{
  trading:()=>({records}),tender:()=>({records:[]}),sourcingQuotation:()=>({records:rfxRecords,asOf:'2026-12-02'})});
}
test('customer names match regardless of dots, commas, spacing and currency tags',()=>{
 assert.equal(exec.customerKey('Alpha Sdn. Bhd.'),exec.customerKey('ALPHA  SDN BHD'));
 assert.equal(exec.customerKey('Beta (L) Ltd (USD)'),exec.customerKey('BETA (L) LTD'));
});
test('executive answers: sales trend, first-ever customers and workload flags',()=>{
 const records=[won('Old Co Sdn. Bhd.','2026-10-05',1000000),won('OLD CO SDN BHD','2026-11-03',200000),won('New Co','2026-11-20',50000),lost('Lost Co','2026-11-04')];
 const rfxRecords=[rfx('Old Co','2026-10-02','Ana'),...Array.from({length:6},(_,i)=>rfx('Old Co','2026-11-0'+(i+1),'Ana','Not Submitted','2026-11-10')),rfx('Brand New','2026-11-12','Ben')];
 const s=build(records,rfxRecords),e=s.executive;
 assert.equal(s.schemaVersion,5);
 assert.equal(e.sales.value,250000);assert.equal(e.sales.previous,1000000);assert.equal(e.sales.tone,'amber');assert.ok(e.sales.vsAverage>0);assert.equal(e.sales.spark.length,7);
 assert.deepEqual(e.newCustomers.customers.map(c=>c.name),['New Co']);assert.equal(e.newCustomers.tone,'green');
 assert.deepEqual(e.newCustomers.rfxCustomers.map(c=>c.name),['Brand New']);
 assert.equal(e.workload.total,7);assert.equal(e.workload.people,2);assert.equal(e.workload.overdue,6);assert.equal(e.workload.tone,'red');
 assert.ok(e.workload.persons.find(p=>p.name==='Ana').flags.includes('Handles more than half of all RFx'));
 assert.ok(e.followUps.length>=2&&e.followUps.length<=4);
 assert.match(e.sections.trading.vsLast,/^Down 75\.0%/);
});
test('first-time quote requests are not claimed when RFx history starts in the period',()=>{
 const e=build([won('A','2026-11-03',1000)],[rfx('X','2026-11-02','Ana')]).executive;
 assert.deepEqual(e.newCustomers.rfxCustomers,[]);assert.equal(e.workload.hasHistory,false);
});
test('PDF uses the executive layout for new snapshots and the previous layout for older ones',async()=>{
 const s=build([won('A','2026-11-03',1000)],[rfx('X','2026-11-02','Ana')]);
 const render=async snapshot=>{let bytes,layout;await renderer({status:'Draft',snapshot,remarks:{highlights:'Note'},createdAt:'2026-12-01T00:00:00Z'},{type(){return this;},send(b){bytes=b;}},{onLayout:l=>layout=l});return {bytes,layout};};
 const now=await render(s);assert.ok(now.bytes.length>1000);assert.equal(now.layout.pages,5);
 const old={...s,executive:undefined,schemaVersion:4};const before=await render(old);assert.notEqual(before.layout.pages,now.layout.pages);
});
test('weekly reports run Monday to Sunday and compare with the previous week',()=>{
 const p=model.period({type:'weekly',weekStart:'2026-12-03',entity:'all'});
 assert.equal(p.start,'2026-11-30');assert.equal(p.end,'2026-12-06');assert.equal(p.label,'30 Nov – 6 Dec 2026');
 assert.equal(model.previous(p).start,'2026-11-23');
 assert.equal(model.period({type:'weekly',weekStart:'2026-12-31'}).label,'28 Dec 2026 – 3 Jan 2027');
 assert.throws(()=>model.period({type:'weekly',weekStart:'not a date'}),/valid week/);
 const s=build([won('A','2026-11-24',1000),won('A','2026-12-01',3000),won('B','2026-12-06',500),won('C','2026-12-07',900)],[],{type:'weekly',weekStart:'2026-12-01'});
 assert.equal(s.title,'LENOG Weekly Management Report — 30 Nov – 6 Dec 2026');
 assert.equal(s.executive.sales.value,3500);assert.equal(s.executive.sales.previous,1000);
 assert.deepEqual(s.executive.newCustomers.customers.map(c=>c.name),['B']);
 assert.match(s.executive.sales.detail,/6-week average/);
});

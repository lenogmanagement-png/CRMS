'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const model=require('../trading-po-margin-model');
const customer=(id='c',extra={})=>({id,type:'customer',entity:'lsb',customer:'Acme',customerPo:'CPO-1',quoteNo:'Q1',jobNo:'J1',sourceTag:id,...extra});
const supplier=(id='s',extra={})=>({id,type:'supplier',entity:'lsb',customer:'Acme',customerPo:'CPO-1',quoteNo:'Q1',jobNo:'',supplierPo:'SPO-'+id,sourceTag:id,sourceCurrency:'MYR',...extra});
function reviewed(r,amount,target=customer()){return {...r,review:{valid:true,decision:'verified',details:{activeConfirmed:true,amountConfirmed:true,amountDecimal:amount,currency:'MYR',taxBasis:'excludes_sst',scope:r.type==='customer'?'po_total':'whole_po',verifiedPoReferences:model.poRefs(r.customerPo),links:r.type==='supplier'?[{customerId:target.id,customerSourceTag:target.sourceTag,customerReferenceTag:model.referenceTag(target.review?target:reviewed(target,'1000'))}]:undefined}}};}
const evaluate=(cs,ss)=>model.evaluateProvisional(cs,ss);
test('one sales total and multiple supplier costs; aggregate percentage and explicit zero cost',()=>{
 const c=reviewed(customer(),'1000'),s1=reviewed(supplier('s1'),'200.25'),s2=reviewed(supplier('s2'),'99.75');
 const r=evaluate([c],[s1,s2]);assert.deepEqual(r.summary,{salesMinor:100000,costMinor:30000,marginMinor:70000,marginPercent:70});
 assert.equal(r.comparison[0].supplierCosts.length,2);assert.deepEqual(r.comparison[0].supplierCosts[0].basis,['Customer PO','Quotation']);
 assert.equal(evaluate([c],[reviewed(supplier(),'0')]).summary.marginPercent,100);
 assert.equal(evaluate([reviewed(customer(),'0')],[s1]).summary.marginPercent,null);
 assert.equal(evaluate([reviewed(customer(),'100')],[s1]).summary.marginMinor,-10025);
});
test('missing costs and unresolved money never become zero; unresolved potential costs block entire group',()=>{
 const c=reviewed(customer(),'1000');assert.equal(evaluate([c],[]).summary.costMinor,null);
 const r=evaluate([c],[reviewed(supplier('known'),'200'),supplier('unknown')]);assert.equal(r.summary.salesMinor,null);assert.equal(r.matchedGroups.length,1);
 assert.match(r.customerRecords[0].reasons.join(' '),/tax treatment/);
 const raw=evaluate([customer()],[supplier()]);assert.equal(raw.matchedGroups.length,1);assert.equal(raw.summary.marginMinor,null);
});
test('ambiguous matches, overlapping totals, revisions, allocations and conflicting references are excluded',()=>{
 const c=reviewed(customer(),'1000'),s=reviewed(supplier(),'200');
 for(const cs of [[c,customer('other')],[c,customer('other',{customerPo:'CPO-2'})]])assert.equal(evaluate(cs,[s]).comparison.length,0);
 assert.equal(evaluate([c],[s,supplier('revision',{supplierPo:s.supplierPo+'-R1'})]).comparison.length,0);
 for(const extra of [{customerPo:'CPO-2'},{quoteNo:'Q2'},{customer:'Other'},{customerPo:'CPO-1 & CPO-2'}])assert.equal(evaluate([c],[reviewed(supplier('s',extra),'200')]).comparison.length,0);
 const allocated=reviewed(customer(),'1000');allocated.review.details.scope='allocation';assert.equal(evaluate([allocated],[s]).comparison.length,0);
});
test('exact job/quote fallback stays within entity and excludes placeholder-only identifiers',()=>{
 for(const extra of [{customerPo:'',quoteNo:''},{customerPo:'',jobNo:''}]){
  const r=evaluate([customer()],[supplier('s',{jobNo:'J1',...extra})]);assert.equal(r.matchedGroups.length,1);
 }
 assert.equal(evaluate([customer()],[supplier('s',{entity:'lsk'})]).matchedGroups.length,0);
 assert.equal(evaluate([customer('c',{customerPo:'PENDING',quoteNo:'-',jobNo:'TBC'})],[supplier('s',{customerPo:'PENDING',quoteNo:'-',jobNo:'TBC'})]).matchedGroups.length,0);
});
test('stale reviews, unknown tax, foreign currencies without FX and obsolete allocation bindings remain excluded',()=>{
 const c=reviewed(customer(),'1000');
 for(const change of [s=>s.review.valid=false,s=>s.review.details.taxBasis='',s=>{s.sourceCurrency='USD';s.review.details.currency='USD';},s=>s.review.details.links[0].customerSourceTag='old']){
  const s=reviewed(supplier(),'200');change(s);assert.equal(evaluate([c],[s]).comparison.length,0);
 }
});
test('provisional evaluation preserves source objects and Verified Margin calculation',()=>{
 const cs=[customer()],ss=[supplier()],before=JSON.stringify([cs,ss]);const verified=model.evaluate(cs,ss,{});
 evaluate(cs,ss);assert.equal(JSON.stringify([cs,ss]),before);assert.deepEqual(model.evaluate(cs,ss,{}),verified);
});

test('aggregate percentages use total sales and costs; unsafe totals stay unavailable',()=>{
 const c1=reviewed(customer(),'1000'),c2=reviewed(customer('c2',{customerPo:'CPO-2',quoteNo:'Q2',jobNo:'J2'}),'100');
 const s1=reviewed(supplier('s1'),'200',c1),s2=reviewed(supplier('s2',{customerPo:'CPO-2',quoteNo:'Q2'}),'100',c2);
 assert.deepEqual(evaluate([c1,c2],[s1,s2]).summary,{salesMinor:110000,costMinor:30000,marginMinor:80000,marginPercent:72.727273});
 c1.review.details.amountDecimal='50000000000000';c2.review.details.amountDecimal='50000000000000';
 const r=evaluate([c1,c2],[s1,s2]);assert.equal(r.summary.salesMinor,null);assert.ok(r.customerRecords.every(c=>c.reasons.some(v=>v.includes('safe reporting limit'))));
});

test('financial review lists each outstanding confirmation without treating stored values as confirmation',()=>{
 const c=customer('c',{sourceAmountDecimal:'1000'}),s=supplier('s',{sourceAmountDecimal:'200',sourceCurrency:'USD'});
 const before=JSON.stringify([c,s]),r=evaluate([c],[s]);
 assert.equal(r.comparison.length,0);assert.equal(JSON.stringify([c,s]),before);
 const checks=r.matchedGroups[0].financialChecks;
 assert.deepEqual(checks.filter(c=>!c.resolved).map(c=>c.key),['amount','currency','tax','status','scope','fx']);
 assert.equal(checks.find(c=>c.key==='status').customerRecords,1);assert.equal(checks.find(c=>c.key==='status').supplierRecords,1);
 assert.equal(checks.find(c=>c.key==='fx').supplierRecords,1);
 assert.ok(r.supplierRecords[0].reasons.some(v=>v.includes('USD')));
 assert.ok(checks.every(c=>c.required.length>0));
});
test('a review label without explicit final amount or active status confirmation is insufficient',()=>{
 for(const key of ['activeConfirmed','amountConfirmed']){
  const c=reviewed(customer(),'1000'),s=reviewed(supplier(),'200');delete s.review.details[key];
  assert.equal(evaluate([c],[s]).comparison.length,0);
 }
});
test('confirmed tax and FX produce comparable net MYR values without modifying source amounts',()=>{
 const c=reviewed(customer(),'100'),s=reviewed(supplier('s',{sourceCurrency:'USD'}),'22',c);
 Object.assign(s.review.details,{currency:'USD',taxBasis:'includes_sst',sstDecimal:'2',fxRate:'4',fxDate:'2026-10-15',fxEvidence:'Confirmed accounting rate'});
 const before=JSON.stringify(s),r=evaluate([c],[s]);
 assert.deepEqual(r.summary,{salesMinor:10000,costMinor:8000,marginMinor:2000,marginPercent:20});
 assert.ok(r.matchedGroups[0].financialChecks.every(c=>c.resolved));assert.equal(JSON.stringify(s),before);
});


test('stored MYR amounts support individual and weighted estimates without granting verification',()=>{
 const c1=customer('c1',{sourceAmountDecimal:'1000.00'}),c2=customer('c2',{customerPo:'CPO-2',quoteNo:'Q2',jobNo:'J2',sourceAmountDecimal:'100.00'});
 const ss=[supplier('s1',{sourceAmountDecimal:'200.25'}),supplier('s2',{sourceAmountDecimal:'99.75'}),supplier('s3',{customerPo:'CPO-2',quoteNo:'Q2',sourceAmountDecimal:'100'})];
 const before=JSON.stringify([c1,c2,ss]);
 assert.deepEqual(model.evaluateEstimated([c1],ss.slice(0,2)).summary,{salesMinor:100000,costMinor:30000,marginMinor:70000,marginPercent:70});
 assert.deepEqual(model.evaluateEstimated([c1,c2],ss).summary,{salesMinor:110000,costMinor:40000,marginMinor:70000,marginPercent:63.636364});
 assert.equal(model.evaluateEstimated([c1,c2],ss).comparison[0].supplierCosts.length,2);
 assert.equal(model.evaluate([c1,c2],ss,{}).summary.salesMinor,null);
 assert.equal(JSON.stringify([c1,c2,ss]),before);
});
test('estimates exclude ambiguous, duplicate, missing and noncomparable costs rather than inflating profit',()=>{
 const c=customer('c',{sourceAmountDecimal:'1000'}),known=supplier('s',{sourceAmountDecimal:'200'});
 for(const extra of [supplier('missing'),supplier('foreign',{sourceAmountDecimal:'10',sourceCurrency:'USD'}),supplier('unknown',{sourceAmountDecimal:'10',sourceCurrency:null}),supplier('revision',{supplierPo:'SPO-s-R1',sourceAmountDecimal:'10'}),supplier('conflict',{quoteNo:'Q2',sourceAmountDecimal:'10'})]){
  assert.equal(model.evaluateEstimated([c],[known,extra]).summary.salesMinor,null);
 }
 assert.equal(model.evaluateEstimated([c],[]).summary.costMinor,null);
 assert.equal(model.evaluateEstimated([c,customer('overlap',{sourceAmountDecimal:'1000'})],[known]).comparison.length,0);
 assert.equal(model.evaluateEstimated([c],[supplier('s',{entity:'lsk',sourceAmountDecimal:'200'})]).comparison.length,0);
 assert.equal(model.evaluateEstimated([c],[supplier('s',{sourceAmountDecimal:'0'})]).summary.marginPercent,100);
 assert.equal(model.evaluateEstimated([customer('c',{sourceAmountDecimal:'0'})],[known]).summary.marginPercent,null);
 assert.equal(model.evaluateEstimated([customer('c',{sourceAmountDecimal:'100'})],[known]).summary.marginMinor,-10000);
});

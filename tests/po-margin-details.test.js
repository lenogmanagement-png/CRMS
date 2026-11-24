const test=require('node:test'),assert=require('node:assert/strict');
const {build}=require('../public/po-margin-details-model');
const customer={id:'c1',entity:'lsb',customer:'Client',customerPo:'PO1',quoteNo:'Q1',sourceAmountDecimal:'10000',reasons:[]};
const group={customerId:'c1',salesMinor:1000000,costMinor:700000,marginMinor:300000,marginPercent:30,supplierCosts:[{supplierId:'s1',supplierPo:'SUP1',amountMinor:300000},{supplierId:'s2',supplierPo:'SUP2',amountMinor:400000}]};
const view=(comparison=[],extra={})=>({customerRecords:[customer],supplierRecords:[],comparison,matchedGroups:comparison,...extra});
test('missing supplier costs never produce zero cost or 100 percent profit',()=>{
 const data={...view(),estimated:view()},before=JSON.stringify(data);
 const r=build(data)[0];
 assert.equal(r.status,'unresolved');assert.equal(r.sourceSalesMinor,1000000);
 assert.equal(r.costMinor,null);assert.equal(r.marginMinor,null);assert.equal(r.marginPercent,null);
 assert.equal(r.missingCosts,true);assert.equal(r.lossMaking,false);
 assert.equal(JSON.stringify(data),before);
});
test('estimates retain supplier allocation detail and verified status follows verification',()=>{
 const data={...view(),estimated:view([group])};
 assert.equal(build(data)[0].status,'estimated');
 assert.equal(build(data)[0].supplierCosts.length,2);
 assert.equal(build(data)[0].marginMinor,300000);
 assert.equal(build(data,{mode:'verified'})[0].marginMinor,null);
 data.comparison=[group];
 assert.equal(build(data,{mode:'verified'})[0].status,'verified');
});
test('backend excluded groups with numeric costs stay unavailable',()=>{
 const data={...view(),estimated:view([],{matchedGroups:[{...group,reasons:['Conflicting references.']} ]})};
 const r=build(data)[0];
 assert.equal(r.marginMinor,null);assert.equal(r.status,'unresolved');
 assert.ok(r.reasons.includes('Conflicting references.'));
});
test('unknown and candidate costs are not allocated or summed',()=>{
 const data={...view(),estimated:view([],{matchedGroups:[{...group,supplierCosts:[{supplierId:'s1',amountMinor:null}]}],supplierRecords:[{id:'s2',supplierPo:'SUP2',candidates:[{id:'c1'}]}]})};
 const r=build(data)[0];assert.equal(r.missingCosts,true);
 assert.deepEqual(r.candidateSuppliers,[{id:'s2',supplierPo:'SUP2'}]);assert.equal(r.costMinor,null);
});
test('loss-making and zero amounts are valid only for eligible groups',()=>{
 for(const [sales,cost,loss] of [[100,200,true],[0,0,false]]){
  const g={...group,salesMinor:sales,costMinor:cost,marginMinor:sales-cost,marginPercent:sales?(sales-cost)/sales*100:null};
  const r=build({...view(),estimated:view([g])})[0];
  assert.equal(r.lossMaking,loss);assert.equal(r.marginMinor,sales-cost);
 }
});
test('selected customer IDs constrain details and invalid source values remain unavailable',()=>{
 assert.equal(build({...view(),estimated:view([group])},{customerIds:[]}).length,0);
 for(const amount of ['bad','-1','1.001','999999999999999999',null]){
  const data={...view(),estimated:view([],{customerRecords:[{...customer,sourceAmountDecimal:amount}]})};
  assert.equal(build(data)[0].sourceSalesMinor,null);
 }
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const model=require('../public/bapteec-bom-model');
const records=[
  {id:'1',serial:' S-1 ',tag:'TAG-A',drawing:'D-1',model:'M-1',partName:'Body',partNo:'P-1',materials:'Steel',remark:'Original'},
  {id:'2',serial:'s-1',tag:'',drawing:'D-2',model:'M-1',partName:'Nozzle',partNo:'P-2',materials:'Alloy',remark:''},
  {id:'3',serial:'S-2',tag:'TAG-B',drawing:'D-3',model:'M-2',partName:'Body',partNo:'P-1',materials:'Steel',remark:''}
];
test('universal lookup finds equipment through every supported field',()=>{
  for(const [query,ids]of [['s-1',['1','2']],['tag-a',['1']],['d-1',['1']],['m-1',['1','2']],['body',['1','3']],['p-1',['1','3']],['steel',['1','3']],['original',['1']]])assert.deepEqual(model.select(records,query).map(r=>r.id),ids);
});
test('component matches retain complete equipment BOM and distinct metadata',()=>{
  const groups=model.equipment(records,model.select(records,'p-1'));
  assert.equal(groups.length,2);assert.equal(groups[0].matching,1);
  assert.deepEqual(groups[0].records.map(r=>r.id),['1','2']);
  assert.deepEqual(groups[0].metadata.tag,['TAG-A','']);
  assert.deepEqual(groups[0].metadata.drawing,['D-1','D-2']);
  assert.equal(model.equipment(records,[]).length,0);
});
test('search and filters intersect on the same record without dropping equipment context',()=>{
  assert.deepEqual(model.select(records,'steel',{tag:'__blank__'}),[]);
  const selected=model.select(records,'alloy',{tag:'__blank__',partName:'Nozzle'});
  assert.deepEqual(selected.map(r=>r.id),['2']);
  assert.equal(model.equipment(records,selected)[0].records.length,2);
  assert.equal(model.select(records,'missing').length,0);
  const before=JSON.stringify(records);model.equipment(records,model.select(records));assert.equal(JSON.stringify(records),before);
});

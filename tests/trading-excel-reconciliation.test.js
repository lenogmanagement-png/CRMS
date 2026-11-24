'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compare}=require('../public/trading-excel-reconciliation');
const row=(extra={})=>({entity:'lsb',no:'Q1',client:'Client',pic:'Owner',status:'Won',createdDate:'2026-10-01',poDate:'2026-11-10',awardedAmount:100,...extra});
const scope={entity:'lsb',year:2026,month:'Nov'};
test('matched totals and comparisons never mutate source data',()=>{
  const excel=[row()],crm=[row()],before=JSON.stringify([excel,crm]);
  const r=compare(excel,crm,scope);
  assert.deepEqual(r.excel,{count:1,value:100});
  assert.deepEqual(r.difference,{count:0,value:0});
  assert.equal(r.rows[0].status,'matched');
  assert.deepEqual(compare(excel,crm,scope),r);
  assert.equal(JSON.stringify([excel,crm]),before);
});
test('revision numbers match their original with an explanation',()=>{
 const r=compare([row({no:'Q1_R1',awardedAmount:125})],[row()],scope);
 assert.equal(r.rows.length,1);
 assert.ok(r.rows[0].reasons.includes('Quotation revision differs (same original quotation)'));
 assert.equal(r.difference.value,-25);
});
test('retained, missing and changed quotations explain all monetary differences',()=>{
 const r=compare([row(),row({no:'Q2',awardedAmount:10})],[row({awardedAmount:120}),row({no:'Q3',awardedAmount:50})],scope);
 assert.equal(r.difference.value,60);
 assert.ok(r.rows.find(r=>r.no==='Q1').reasons.includes('Awarded amount differs'));
 assert.match(r.rows.find(r=>r.no==='Q2').reasons[0],/not found/);
 assert.match(r.rows.find(r=>r.no==='Q3').reasons[0],/absent/);
 assert.equal(r.rows.reduce((s,r)=>s+r.crmValue-r.excelValue,0),60);
});
test('changed PO dates explain both sides of month boundary',()=>{
 const e=[row()],c=[row({poDate:'2026-12-01'})];
 const nov=compare(e,c,scope),dec=compare(e,c,{...scope,month:'Dec'});
 assert.equal(nov.difference.value,-100);assert.equal(dec.difference.value,100);
 assert.equal(nov.rows[0].crm.length,1);
 assert.ok(nov.rows[0].reasons.includes('Customer PO Date differs'));
});
test('entity keys cannot cross-match identical quote numbers',()=>{
 const r=compare([row()],[row({entity:'lsk'})],{year:2026,month:'Nov',entity:'all'});
 assert.equal(r.rows.length,2);assert.ok(r.rows.every(r=>r.status==='difference'));
 assert.equal(compare([row()],[row({entity:'lsk'})],scope).crm.count,0);
});
test('missing amounts remain excluded, explicit zero awards are counted',()=>{
 const r=compare([row({awardedAmount:0})],[row({awardedAmount:0}),row({no:'Q2',awardedAmount:undefined})],scope);
 assert.equal(r.crm.count,1);assert.equal(r.rows.find(r=>r.no==='Q2').status,'excluded');
});
test('duplicates are reported rather than silently changing workbook totals',()=>{
 const r=compare([row(),row({no:' q1 '})],[row()],scope);
 assert.equal(r.excel.count,2);assert.equal(r.difference.value,-100);
 assert.match(r.rows[0].reasons[0],/Duplicate/);
});
test('undated awards are disclosed outside dated totals',()=>{
 const e=[row({poDate:''})],c=[row({poDate:''})];
 const r=compare(e,c,scope);
 assert.equal(r.excel.count,0);assert.equal(r.undated.excel,1);
 assert.equal(compare(e,c,{entity:'lsb',year:'all',month:'all'}).excel.count,1);
});
test('legacy contributions and cents are reconciled exactly',()=>{
 const e=[row({awardedAmount:0.1}),row({no:'Q2',awardedAmount:0.2})];
 const c=[...e,{entity:'lsk',month:'Nov',year:2026,status:'Won',client:'Old',value:0.000001}];
 const r=compare(e,c,{...scope,entity:'all'});
 assert.equal(r.excel.value,0.3);assert.equal(r.crm.value,1.3);assert.equal(r.difference.value,1);
 assert.ok(r.rows.some(r=>r.no==='Historical monthly record'));
});

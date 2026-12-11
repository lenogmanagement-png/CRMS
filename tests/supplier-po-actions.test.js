'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const m=require('../public/supplier-po-performance-model');
const asOf='2026-11-24';
const offset=n=>new Date(Date.parse(asOf)+n*864e5).toISOString().slice(0,10);
const row=(n,extra={})=>({id:String(n),supplierPo:'PO-'+n,pic:'Alex',entity:'lsb',expectedDate:offset(n),deliveryState:'Outstanding',...extra});
test('ageing boundaries are exclusive and cumulative upcoming windows include today',()=>{
  const rows=[-1,-7,-8,-14,-15,-30,-31,0,7,8,14,15].map(n=>row(n));
  const s=m.actionSummary(rows,asOf);
  assert.deepEqual(s.ageing,{'1-7':2,'8-14':2,'15-30':2,'31+':1});
  assert.equal(s.upcoming7,2);assert.equal(s.upcoming14,4);
  for(const key of Object.keys(s.ageing))assert.equal(rows.filter(r=>m.actionMatches(r,'age:'+key,asOf)).length,s.ageing[key]);
  assert.equal(rows.filter(r=>m.actionMatches(r,'upcoming:7',asOf)).length,2);
  assert.equal(rows.filter(r=>m.actionMatches(r,'upcoming:14',asOf)).length,4);
});
test('closed records never count, missing dates and unknown delivery states remain unknown',()=>{
  const rows=[row(-3,{deliveryState:'Delivered'}),row(-3,{deliveryState:'Fully Delivered'}),row(-3,{deliveryState:'Cancelled'}),
    row(-3,{deliveryState:'Unknown'}),row(-3,{expectedDate:null}),row(-3,{expectedDate:'2026-02-30'}),
    row(-3,{ambiguous:true}),row(-3,{deliveryState:'Partially Delivered'})];
  const s=m.actionSummary(rows,asOf);
  assert.equal(s.ageing['1-7'],1);assert.equal(s.unknownDates,4);assert.equal(s.upcoming14,0);
  assert.equal(m.followUpRows(rows,asOf).length,5);
  assert.equal(m.actionInfo(row(-3),'invalid').ageBucket,null);
});
test('follow-up priority and date arithmetic remain stable across month, year and leap boundaries',()=>{
  const rows=[row(30),row(10),row(2),row(-20),row(5,{nextFollowUpDate:offset(-1)}),row(3,{expectedDate:null})];
  assert.deepEqual(m.followUpRows(rows,asOf).map(r=>r.id),['5','-20','2','10','3','30']);
  assert.equal(m.actionInfo(row(1,{expectedDate:'2027-01-01'}),'2026-12-31').dueInDays,1);
  assert.equal(m.actionInfo(row(1,{expectedDate:'2024-02-29'}),'2024-03-01').overdueDays,1);
  assert.equal(m.actionInfo(row(1,{expectedDate:'2026-11-23',nextFollowUpDate:'2026-11-24'}),asOf).followUpDays,0);
});
test('entity/PIC filters precede action calculations and monitoring data exposes saved follow-ups',()=>{
  const rows=[row(-1),row(-9,{entity:'lsk'}),row(2,{entity:'sp'}),row(-2,{pic:'Bea'})];
  const subset=m.filter(rows,{entity:'lsb',pic:'Alex'});
  assert.equal(m.actionSummary(subset,asOf).ageing['1-7'],1);
  const data=m.records([{id:'id',entity:'lsb',revision:3,data:{supplierPo:'PO',followUp:{nextFollowUpDate:'2026-12-01',updatedAt:'2026-11-24T00:00:00Z'},monitoring:{deliveryState:'Outstanding'}}}],asOf);
  assert.equal(data.records[0].nextFollowUpDate,'2026-12-01');
});
test('outstanding POs split into within time frame, past time frame and Critical (>30 days late)',()=>{
  const rows=[0,5,-1,-30,-31,-200].map(n=>row(n)).concat([row(-3,{expectedDate:null}),row(-40,{deliveryState:'Partially Delivered'}),row(-40,{deliveryState:'Delivered'})]);
  assert.deepEqual(m.outstandingSummary(rows,asOf),{within:2,past:2,critical:2,undated:1});
  for(const band of ['within','past','critical','undated'])assert.equal(rows.filter(r=>m.actionMatches(r,'outstanding:'+band,asOf)).length,m.outstandingSummary(rows,asOf)[band]);
  const s=m.summarize(rows),b=m.outstandingSummary(rows,asOf);assert.equal(b.within+b.past+b.critical+b.undated,s.outstanding);
});

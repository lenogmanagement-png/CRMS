'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),m=require('../public/sourcing-quotation-model');
const row=(id,date,status='not_submitted')=>({quotation_no:id,status:'Completed',completed_date:date,created_date:'2026-01-01',pic:'A',comparison_status:status});
test('monthly groups distinguish years and reconcile missing and other statuses',()=>{
 const rows=[row('a','2025-11-01','submitted'),row('b','2026-11-01'),row('c','2026-11-02','unmatched'),row('d','2026-11-03','other'),row('e','')];
 const result=m.comparisonBreakdown(rows,'2026-11-18');
 assert.deepEqual(result.monthly.map(r=>r.month),['2025-11','2026-11']);
 assert.equal(result.undated,1);
 for(const r of result.monthly)assert.equal(r.completed,r.submitted+r.notSubmitted+r.unmatched+r.other);
 assert.equal(result.outstanding.length,2);
});
test('age bands handle boundaries, missing dates, future dates and due today',()=>{
 const dates=['2026-11-18','2026-11-11','2026-11-10','2026-11-04','2026-11-03','2026-10-19','2026-10-18','','2026-11-19'];
 const rows=dates.map((d,n)=>({...row(String(n),d),due_date:n===0?'2026-11-18':'2026-11-17'}));
 const result=m.comparisonBreakdown(rows,'2026-11-18');
 assert.deepEqual(result.ageing.map(b=>b.count),[2,2,2,1,1,1]);
 assert.equal(result.outstanding.find(r=>r.quotation_no==='0').pastDue,false);
 assert.equal(result.outstanding.find(r=>r.quotation_no==='1').pastDue,true);
 assert.equal(m.comparisonBreakdown([]).outstanding.length,0);
});
test('YTD uses completion dates and reporting date, preserves PIC and ignores month/range',()=>{
 const source=[row('a','2026-01-02'),row('b','2026-11-17'),row('c','2026-11-19'),row('d','2025-11-01'),{...row('e','2026-01-02'),pic:'B'},row('f','')];
 const submission=source.map(r=>({...r,status:'Submitted'}));
 const r=m.yearToDateComparison(source,submission,{pic:'A',month:'11',from:'2026-11-01',basis:'created_date'},'2026-11-18');
 assert.equal(r.completed,2);assert.equal(r.year,'2026');assert.equal(r.through,'2026-11-18');
 assert.equal(m.yearToDateComparison(source,submission,{year:'2025'},'2026-11-18').completed,1);
 assert.equal(m.yearToDateComparison(source,submission,{year:'2027'},'2026-11-18').completed,0);
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),m=require('../public/sourcing-quotation-model');
const r=(id,status,pic='Source',extra={})=>({quotation_no:id,status,pic,created_date:'2026-11-01',due_date:'2026-11-10',...extra});
test('PIC responsibilities, missing matches and blank submission PIC stay distinct',()=>{
 const source=[r('1','Not Completed'),r('2','In Progress'),r('3','Completed'),r('4','Completed'),r('5','Completed'),r('6','Completed')];
 const submission=[r('3','Not Submitted','Submit',{due_date:'2026-11-20'}),r('4','Not Submitted',''),r('6','Submitted')];
 const result=m.picOutstanding(source,submission,{},'2026-11-18');
 assert.equal(result.items.length,5);
 assert.equal(result.items.find(i=>i.quotation_no==='3').owner,'Submit');
 assert.equal(result.items.find(i=>i.quotation_no==='3').pastDue,false);
 assert.equal(result.items.find(i=>i.quotation_no==='4').owner,'');
 assert.equal(result.items.find(i=>i.quotation_no==='5').category,'unmatched');
 assert.equal(result.groups.find(g=>g.pic==='Source').not_submitted,0);
 assert.equal(m.picOutstanding(source,submission,{pic:'Submit'}).items.length,1);
 assert.equal(m.picOutstanding(source,submission,{pic:'__blank__'}).items.length,1);
 for(const g of result.groups)for(const c of ['not_completed','in_progress','not_submitted','unmatched'])assert.equal(g[c],result.items.filter(i=>i.owner===g.pic&&i.category===c).length);
});
test('PIC filtering respects source dates and excludes other completed submission statuses',()=>{
 const source=[r('1','Completed'),r('2','Completed'),r('2','Completed'),r('3','Not Completed','',{created_date:'2025-01-01'})];
 assert.equal(m.picOutstanding(source,[r('1','In Progress'),r('2','Pending')],{year:'2026'}).items.length,0);
 assert.equal(m.picOutstanding(source,[],{year:'2025'}).items.length,1);
 assert.deepEqual(m.picOutstanding([],[]),{groups:[],items:[]});
});

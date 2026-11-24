const test=require('node:test'),assert=require('node:assert/strict');
const m=require('../public/trading-performance-model'),reconcile=require('../public/trading-excel-reconciliation');
const won=(day,extra={})=>({no:'Q'+day,entity:'lsb',client:'A',status:'Won',createdDate:'2026-10-01',poDate:'2026-11-'+String(day).padStart(2,'0'),awardedAmount:10,...extra});
test('all fixed week boundaries use Customer PO Date',()=>{
 const rows=[1,7,8,14,15,21,22,28,29,30].map(d=>won(d));
 for(let week=1;week<=5;week++){
  const filtered=m.filterTradingRecords(rows,{entity:'lsb',year:2026,month:'Nov',week:String(week)});
  assert.equal(filtered.length,2);
  assert.equal(m.tradingKpis(filtered).value,20);
  assert.equal(filtered[0].no,'Q'+((week-1)*7+1));
 }
 assert.equal(m.filterTradingRecords(rows,{month:'Nov',week:'all'}).length,10);
});
test('non-won rows use creation date; missing dates and monthly legacy are excluded',()=>{
 const lost=won(1,{status:'Lost',createdDate:'2026-11-18'}),undated=won(1,{poDate:''}),legacy={status:'Won',month:'Nov',year:2026,entity:'lsb',value:1};
 assert.deepEqual(m.filterTradingRecords([lost,undated,legacy],{month:'Nov',year:2026,week:3}),[lost]);
 assert.equal(m.filterTradingRecords([undated],{week:1}).length,0);
 assert.equal(m.filterTradingRecords([legacy],{week:1}).length,0);
});
test('leap February and short months respect real dates',()=>{
 const rows=[won(1,{poDate:'2024-02-29'}),won(2,{poDate:'2025-02-29'}),won(3,{poDate:'2025-02-28'})];
 assert.equal(m.filterTradingRecords(rows,{year:2024,month:'Feb',week:5}).length,1);
 assert.equal(m.filterTradingRecords(rows,{year:2025,month:'Feb',week:5}).length,0);
 assert.equal(m.filterTradingRecords(rows,{year:2025,month:'Feb',week:4}).length,1);
});
test('week filtering combines with entity year range and reconciliation',()=>{
 const rows=[won(7),won(8),won(9,{entity:'lsk'}),won(10,{poDate:'2025-11-10'})];
 const filters={entity:'lsb',year:2026,month:'Nov',week:2,from:'2026-11-08',to:'2026-11-09'};
 assert.deepEqual(m.filterTradingRecords(rows,filters),[rows[1]]);
 const result=reconcile.compare(rows,rows,filters);
 assert.deepEqual(result.excel,{count:1,value:10});
 assert.deepEqual(result.difference,{count:0,value:0});
});
test('invalid week values fail closed',()=>{
 for(const week of ['6','-1','1.5','wrong'])assert.equal(m.filterTradingRecords([won(1)],{week}).length,0);
});
test('PO margin follows its source date basis and applies the week',()=>{
 const customers=[{id:'a',entity:'lsb',data:{createdDate:'2025-10-01',poDate:'2026-11-07'}},{id:'b',entity:'lsb',data:{createdDate:'2025-10-01',poDate:'2026-11-08'}}];
 const state={customerRecords:customers,supplierRecords:[],comparison:customers.map(r=>({customerId:r.id,supplierCosts:[],salesMinor:1000,costMinor:500}))};
 const result=m.scopeMargin(state,{entity:'lsb',year:2026,month:'Nov',week:2});
 assert.deepEqual(result.customerRecords,[customers[1]]);
 assert.equal(result.summary.salesMinor,1000);
 assert.equal(result.comparison.length,1);
});
test('margin PO-date scopes exclude missing dates without hiding all-period records',()=>{
 const customers=[{id:'a',entity:'lsb',data:{createdDate:'2026-11-08'}},{id:'b',entity:'lsb',data:{createdDate:'2025-01-01',poDate:'2026-11-08'}}];
 const supplier={id:'s',entity:'lsb',candidates:[{id:'a'}]};
 const state={customerRecords:customers,supplierRecords:[supplier],comparison:[]};
 const result=m.scopeMargin(state,{year:2026,month:'Nov'});
 assert.deepEqual(result.customerRecords,[customers[1]]);
 assert.equal(result.supplierRecords[0].periodUnassigned,true);
 assert.equal(m.scopeMargin(state,{}).customerRecords.length,2);
 assert.equal(m.scopeMargin(state,{from:'2026-11-09'}).customerRecords.length,0);
});

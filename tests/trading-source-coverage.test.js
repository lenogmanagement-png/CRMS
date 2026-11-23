'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const trading=require('../public/trading-performance-model'),reports=require('../reports-model');
const legacy=(extra={})=>({entity:'lsb',month:'Jan',client:'Original',status:'Won',value:1,...extra});
const quote=(extra={})=>({entity:'lsb',no:'Q1',createdDate:'2026-01-20',poDate:'2026-01-20',month:'Jan',client:'Excel',status:'Won',awardedAmount:123.45,...extra});
test('Excel coverage replaces overlapping summaries without deleting input or other periods and entities',()=>{
 const rows=[legacy(),legacy({status:'Lost',value:0}),legacy({entity:'sp'}),legacy({month:'Feb'}),legacy({year:2025}),quote()];
 const before=JSON.stringify(rows),resolved=trading.reportingRecords(rows);
 assert.deepEqual(resolved,[rows[2],rows[3],rows[4],rows[5]]);
 assert.equal(JSON.stringify(rows),before);
 assert.deepEqual(trading.reportingRecords(resolved),resolved);
 assert.deepEqual(trading.tradingKpis(rows),{value:3000123.45,count:4,average:750030.86});
 assert.deepEqual(trading.tradingTotals(rows),trading.tradingTotals(resolved));
 assert.deepEqual(trading.computeMonthly(rows),trading.computeMonthly(resolved));
 assert.deepEqual(trading.computeClients(rows),trading.computeClients(resolved));
});
test('coverage resolves before date filtering so a summary cannot return in an empty half-month',()=>{
 const rows=[legacy(),quote()];
 assert.deepEqual(trading.filterTradingRecords(rows,{entity:'lsb',from:'2026-01-01',to:'2026-01-15',includeMonthOnly:true}),[]);
 const p=reports.period({type:'monthly',entity:'lsb',year:2026,month:1});
 assert.deepEqual(reports.selected(rows,p),[rows[1]]);
 assert.equal(reports.build(rows,p).kpis.value,123.45);
 assert.equal(reports.build(rows,p).kpis.count,1);
});
test('lost and missing-amount Excel quotations supersede summaries without inventing awards',()=>{
 const lost=quote({status:'Lost',awardedAmount:undefined});
 assert.deepEqual(trading.tradingKpis([legacy(),lost]),{value:0,count:0,average:0});
 assert.deepEqual(trading.tradingKpis([legacy(),quote({awardedAmount:undefined})]),{value:0,count:1,average:0});
});
test('uncovered historical data remains available and dated rows use their actual business month',()=>{
 const history=[legacy(),legacy({entity:'lsk'})];
 assert.deepEqual(trading.reportingRecords(history),history);
 const jan=quote({createdDate:'2025-12-31T16:30:00Z',poDate:'2025-12-31T16:30:00Z',month:'Dec',year:2025});
 assert.deepEqual(trading.reportingRecords([...history,jan]),[history[1],jan]);
});

test('invalid or unidentified detail rows cannot hide a historical monthly summary',()=>{
 const old=legacy();
 for(const row of [quote({poDate:'invalid'}),quote({no:''}),{createdDate:'2026-01-20',entity:'lsb',month:'Jan'}]){
  assert.ok(trading.reportingRecords([old,row]).includes(old));
 }
});

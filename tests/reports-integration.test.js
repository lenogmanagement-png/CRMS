'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),trading=require('../public/trading-performance-model'),reports=require('../reports-model');
test('original monthly register values remain readable but covered summaries are replaced by detailed quotations',()=>{
 const legacy={month:'Aug',entity:'lsb',client:'Original register',status:'Won',value:.01234567};
 const quote={...legacy,no:'Q-1',createdDate:'2026-08-15',poDate:'2026-08-15',quotationAmount:999999,value:1};
 const awarded={...quote,awardedAmount:432.1};
 assert.equal(trading.tradingAwardValue(legacy),.01234567);assert.equal(trading.tradingAwardValue(quote),0);assert.ok(Math.abs(trading.tradingAwardValue(awarded)-.0004321)<1e-12);
 const rows=[legacy,quote,awarded],snapshot=reports.build(rows,{type:'monthly',year:2026,month:8,entity:'all'});
 assert.equal(snapshot.kpis.value,432.1);assert.equal(snapshot.kpis.count,1);assert.equal(snapshot.customers[0].value,432.1);
 assert.equal(trading.computeMonthly(rows).value[0],.0004321);assert.equal(trading.computeClients(rows)[0].value,.0004321);
 const half=reports.build(rows,{type:'biweekly',year:2026,month:8,half:1,entity:'all'});assert.equal(half.kpis.value,432.1);assert.equal(half.monthOnlyCount,0);
});
test('Malaysia business dates include the final second of each half and consistently exclude the following day',()=>{
 const values=['2026-10-01T00:00:00+08:00','2026-10-15T23:59:59.999+08:00','2026-10-15T16:00:00Z','2026-10-31T23:59:59+08:00','2026-10-31T16:00:00Z'];
 const records=values.map((createdDate,i)=>({createdDate,poDate:createdDate,entity:'lsb',status:'Won',awardedAmount:i+1,month:'Oct',client:'A'}));
 const first=reports.build(records,{type:'biweekly',year:2026,month:10,half:1,entity:'all'}),second=reports.build(records,{type:'biweekly',year:2026,month:10,half:2,entity:'all'});
 assert.equal(first.kpis.count,2);assert.equal(first.kpis.value,3);assert.equal(second.kpis.count,2);assert.equal(second.kpis.value,7);
 assert.equal(trading.businessDate('2026-10-15T16:00:00Z'),'2026-10-16');assert.equal(trading.businessDate('2026-02-30'),null);
 assert.equal(trading.tradingDealYear({createdDate:'2025-12-31T16:00:00Z'}),2026);
});
test('report margin uses the existing eligible groups and their weighted sales denominator, including previous-period comparisons',()=>{
 const customerRecords=[{id:'oct',entity:'lsb',data:{poDate:'2026-10-15'},eligible:true},{id:'prev',entity:'lsb',data:{poDate:'2026-09-30'},eligible:true},{id:'other',entity:'sp',data:{poDate:'2026-10-31'},eligible:true}];
 const comparison=[{customerId:'oct',salesMinor:10000,costMinor:6000,supplierCosts:[]},{customerId:'prev',salesMinor:5000,costMinor:4000,supplierCosts:[]},{customerId:'other',salesMinor:90000,costMinor:89000,supplierCosts:[]}];
 const view={customerRecords,supplierRecords:[],comparison,matchedGroups:comparison,counts:{},summary:{}};const state={...view,estimated:view};
 const report=reports.build([{entity:'lsb',createdDate:'2026-10-15',poDate:'2026-10-15',month:'Oct',status:'Won',awardedAmount:1000,client:'A'}],{type:'monthly',year:2026,month:10,entity:'lsb'},state);
 assert.equal(report.kpis.grossMargin,40);assert.equal(report.kpis.marginPct,40);assert.equal(report.kpis.marginCoverage.sales,100);assert.equal(report.kpis.marginCoverage.groups,1);
 assert.equal(report.comparison.find(c=>c.metric==='grossMargin').previous,10);
 assert.equal(report.comparison.find(c=>c.metric==='marginPct').previous,20);
 const all=reports.build([],{type:'monthly',year:2026,month:10,entity:'all'},state);assert.equal(all.kpis.grossMargin,50);assert.equal(all.kpis.marginPct,5);
 assert.match(all.summary,/Provisional/);assert.equal(trading.scopeMargin(state,{year:'all',month:'all'}),state);
});

test('availability respects Malaysia day boundaries and excludes unreliable dates without guessing a historical half',()=>{
 const records=[
  {entity:'lsb',month:'Aug',client:'History',status:'Won',value:1},
  {entity:'lsb',month:'Aug',createdDate:'2026-08-15T16:00:00Z',status:'Lost'},
  {entity:'lsb',month:'Aug',createdDate:'invalid',poDate:'invalid',status:'Won'},
  {entity:'sp',month:'Oct',createdDate:'2026-10-31T16:00:00Z',poDate:'2026-10-31T16:00:00Z',status:'Won'},
 ];
 const result=reports.availability(records,'all');assert.deepEqual(result.months.map(m=>m.label),['November 2026','August 2026']);
 const august=result.months[1];assert.equal(august.recordCount,2);assert.equal(august.monthOnlyCount,1);assert.deepEqual(august.periods.map(p=>p.recordCount),[0,1]);
 const first=reports.build(records,{type:'biweekly',year:2026,month:8,half:1,entity:'all'});assert.equal(first.empty,true);assert.equal(first.monthOnlyCount,1);assert.equal(first.monthAvailability.periods[1].recordCount,1);
 const second=reports.build(records,{type:'biweekly',year:2026,month:8,half:2,entity:'all'});assert.equal(second.empty,false);assert.equal(second.kpis.count,0);assert.equal(second.monthOnlyCount,1);
 assert.deepEqual(reports.availability(records,'lsk').months,[]);
});

const test=require('node:test');
const assert=require('node:assert/strict');
const m=require('../public/trading-performance-model');
test('won quotations follow PO month and year, non-won quotations follow creation',()=>{
 const won={no:'Q1',entity:'lsb',status:'Won',createdDate:'2025-12-05',poDate:'2026-01-10',awardedAmount:123.45};
 const lost={...won,no:'Q2',status:'Lost'};
 assert.equal(m.tradingDealYear(won),2026);
 assert.equal(m.tradingMonthOf(won),'Jan');
 assert.deepEqual(m.filterTradingRecords([won,lost],{year:2026,month:'Jan'}),[won]);
 assert.deepEqual(m.filterTradingRecords([won,lost],{from:'2026-01-01',to:'2026-01-31'}),[won]);
 assert.equal(m.tradingDealYear(lost),2025);
 assert.equal(m.tradingMonthOf(lost),'Dec');
 assert.equal(m.tradingKpis([won]).value,123.45);
});
test('missing PO dates remain undated, never use created date as fallback',()=>{
 const row={no:'Q1',status:'Won',createdDate:'2026-01-02',month:'Jan',year:2026,awardedAmount:100};
 assert.equal(m.tradingDealYear(row),'Undated');
 assert.equal(m.tradingMonthOf(row),'Undated');
 assert.equal(m.filterTradingRecords([row],{month:'Jan'}).length,0);
 assert.equal(m.filterTradingRecords([row],{year:2026}).length,0);
 assert.equal(m.filterTradingRecords([row],{from:'2026-01-01',includeMonthOnly:true}).length,0);
 assert.equal(m.filterTradingRecords([row],{}).length,1);
});
test('legacy monthly records retain their recorded month and year',()=>{
 const row={entity:'lsb',status:'Won',month:'Jan',year:2026,value:0.1};
 assert.equal(m.tradingMonthOf(row),'Jan');
 assert.equal(m.tradingDealYear(row),2026);
 assert.equal(m.tradingKpis(m.filterTradingRecords([row],{year:2026,month:'Jan'})).value,100000);
});
test('unconfirmed Won quotes remain in register but not won metrics; explicit zero awards count',()=>{
 const base={entity:'lsb',status:'Won',client:'A',createdDate:'2026-10-01',poDate:'2026-11-10'};
 const records=[{...base,no:'confirmed',awardedAmount:100},{...base,no:'zero',awardedAmount:0},{...base,no:'missing'},{...base,no:'blank',awardedAmount:''},{...base,no:'invalid',awardedAmount:'bad'}];
 const before=JSON.stringify(records),selected=m.filterTradingRecords(records,{year:2026,month:'Nov'});
 assert.equal(selected.length,5);
 assert.deepEqual(m.tradingKpis(selected),{count:2,value:100,average:50});
 assert.deepEqual(m.computeMonthly(selected).won,[2]);
 assert.equal(m.computeClients(selected)[0].count,2);
 assert.equal(m.isConfirmedWon({...base,no:'lost',status:'Lost',awardedAmount:10}),false);
 assert.equal(JSON.stringify(records),before);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const context = vm.createContext({ Date, TradingPerformance: require('../public/trading-performance-model') });
vm.runInContext(html.slice(html.indexOf('const TRADING_HEADERS='), html.indexOf('let TDEALS=')) + '\nthis.imports={parseTradingRows,mergeTradingRecords,TRADING_HEADERS,RFQ_HEADERS,tradingAmount,tradingQuoteRecords,tradingQuoteFilterOptions};', context);
vm.runInContext(html.slice(html.indexOf('function tradingDealYear('), html.indexOf('function setTradingMonth(')) + '\nthis.metrics={computeMonthly,computeClients,tradingTotals,tradingAwardValue,tradingDealYear,tradingDealsForYear};', context);
vm.runInContext('let TDEALS=[];'+html.slice(html.indexOf('function filteredDeals('),html.indexOf('// Embedded historical deals'))+html.slice(html.indexOf('const MONTH_ORDER='),html.indexOf('function renderMoMPanel('))+'\nthis.monthComparison=getMoMData;',context);
const { parseTradingRows, mergeTradingRecords, TRADING_HEADERS, RFQ_HEADERS, tradingAmount } = context.imports;
const json = value => JSON.parse(JSON.stringify(value));
function rows(kind, values) {
  const headers = kind === 'rfq' ? RFQ_HEADERS : TRADING_HEADERS;
  return [headers, ...values.map(value => headers.map(h => value[h] ?? ''))];
}
function quote(extra={}) {
  return { 'Quote No.':'QT-1', 'Created Date':'24/09/2026', 'Client':'Client A', ...extra };
}
function parse(kind, values) {
  return parseTradingRows(rows(kind, values), kind, 'lsb', kind+'.xlsx', '2026-10-07T00:00:00Z');
}
test('RFx template imports submitted quotes and dates', () => {
  const result = parse('rfx', [quote(), quote({'Quote No.':'QT-2','Customer PO Date':'28/09/2026'})]);
  assert.equal(result.records[0].status,'Lost');
  assert.equal(result.records[1].status,'Won');
  assert.equal(result.records[0].createdDate,'2026-09-24');
  assert.equal(result.records[0].month,'Sep');
  assert.equal(result.records[0].year,2026);
});
test('RFQ reads awarded amount rather than quoted amount and preserves cents', () => {
  const result=parse('rfq',[quote({'Job No.':'P375','PIC':'Owner','Quotation Amount':150000,'Awarded Amount':130475.4})]);
  const rec=result.records[0];
  assert.equal(rec.awardedAmount,130475.4);
  assert.equal(rec.quotationAmount,150000);
  assert.equal(rec.value,130475.4/1e6);
  assert.equal(rec.jobNo,'P375');assert.equal(rec.pic,'Owner');assert.equal(rec.status,'Won');
});
test('both upload orders retain awards and do not add duplicate quotes', () => {
  const rfx=parse('rfx',[quote()]).records;
  const rfq=parse('rfq',[quote({'Quotation Amount':150000,'Awarded Amount':130475.4,'Customer PO Date':'28/09/2026','Job No.':'P375','PIC':'Owner'})]).records;
  for(const inputs of [[rfx,rfq],[rfq,rfx]]) {
    let data=[];
    for(const input of inputs)data=mergeTradingRecords(data,input).next;
    const firstId=data[0].id;
    data=mergeTradingRecords(data,rfx).next;
    data=mergeTradingRecords(data,rfq).next;
    assert.equal(data.length,1);assert.equal(data[0].id,firstId);
    assert.equal(data[0].status,'Won');assert.equal(data[0].awardedAmount,130475.4);
    assert.equal(data[0].value,130475.4/1e6);assert.equal(data[0].pic,'Owner');
    assert.equal(data[0].jobNo,'P375');assert.equal(data[0].poDate,'2026-09-28');
    assert.equal(data[0].rfxSource,'rfx.xlsx');assert.equal(data[0].rfqSource,'rfq.xlsx');
  }
});
test('revisions replace originals, retain stable identity and cannot be downgraded',()=>{
 const award=(no,value)=>parse('rfq',[quote({'Quote No.':no,'Quotation Amount':value,'Awarded Amount':value,'Customer PO Date':'28/09/2026'})]).records;
 const original=mergeTradingRecords([],award('QT-1',100)).next;
 const revised=mergeTradingRecords(original,award('QT-1_R1',150));
 assert.equal(revised.added,0);assert.equal(revised.updated,1);
 assert.equal(revised.next.length,1);assert.equal(revised.next[0].awardedAmount,150);
 assert.equal(revised.next[0].no,'QT-1_R1');assert.equal(revised.next[0].id,original[0].id);
 const r10=mergeTradingRecords(revised.next,award('QT-1_R10',200));
 const old=mergeTradingRecords(r10.next,[...award('QT-1',100),...award('QT-1_R2',175)]);
 assert.equal(old.skippedOlder,2);assert.equal(old.next.length,1);
 assert.equal(old.next[0].awardedAmount,200);assert.equal(old.next[0].no,'QT-1_R10');
 assert.equal(mergeTradingRecords(old.next,award('QT-1_R10',210)).next[0].awardedAmount,210);
});
test('revision order in one workbook is irrelevant and touched old families consolidate',()=>{
 const award=(no,value)=>parse('rfq',[quote({'Quote No.':no,'Quotation Amount':value,'Awarded Amount':value})]).records[0];
 for(const incoming of [[award('QT-1',100),award('QT-1_R1',150)],[award('QT-1_R1',150),award('QT-1',100)]]){
  const result=mergeTradingRecords([],incoming);
  assert.equal(result.next.length,1);assert.equal(result.next[0].awardedAmount,150);
 }
 const previous=[award('QT-1_R1',150),award('OTHER',20),award('QT-1',100)],before=JSON.stringify(previous);
 const result=mergeTradingRecords(previous,[award('QT-1_R2',175)]);
 assert.equal(result.superseded,1);assert.equal(result.next.length,2);
 assert.equal(result.next[0].awardedAmount,175);assert.equal(result.next[1].no,'OTHER');
 assert.equal(JSON.stringify(previous),before);
});
test('revision suffix variants match without stripping quote prefixes',()=>{
 for(const no of [' qt-1_r1 ','QT-1-R1','QT-1 R1']){
  const r=mergeTradingRecords([{no:'QT-1',id:'stable',entity:'lsb'}],[{no,entity:'lsb'}]);
  assert.equal(r.next.length,1);assert.equal(r.next[0].id,'stable');
 }
 assert.equal(mergeTradingRecords([{no:'QT-1'}],[{no:'VO-QT-1_R1'}]).next.length,2);
});
test('amount-less RFx refresh preserves an existing optional value', () => {
  const old={id:'stable',no:'QT-1',entity:'lsk',value:0.01234567};
  const result=mergeTradingRecords([old],parse('rfx',[quote()]).records);
  assert.equal(result.next[0].value,old.value);assert.equal(result.next[0].entity,'lsk');
  assert.deepEqual(old,{id:'stable',no:'QT-1',entity:'lsk',value:0.01234567});
});
test('explicit entity overrides and unmatched quotes retain selected entity', () => {
  const headers=[...RFQ_HEADERS,'Entity'];
  const values=quote({'Quotation Amount':1,'Awarded Amount':0,'Entity':'SP'});
  const parsed=parseTradingRows([headers,headers.map(h=>values[h]??'')],'rfq','lsb','file.xlsx','now');
  const result=mergeTradingRecords([{id:'old',no:'QT-1',entity:'lsk',awardedAmount:100}],parsed.records);
  assert.equal(result.next[0].entity,'sp');assert.equal(result.next[0].value,0);
  assert.equal(result.next[0].entityExplicit,undefined);
  const fresh=mergeTradingRecords([],parse('rfx',[quote()]).records);
  assert.equal(fresh.next[0].entity,'lsb');
});
test('repeated quote within a file updates once and leaves unrelated records', () => {
  const records=parse('rfx',[quote(),quote({'Quote No.':' qt-1 ','Customer PO Date':'28/09/2026'})]).records;
  const result=mergeTradingRecords([{no:'legacy-other',value:2}],records);
  assert.equal(result.next.length,2);assert.equal(result.added,1);assert.equal(result.updated,1);
  assert.equal(result.next[1].status,'Won');assert.equal(result.next[0].value,2);
});
test('invalid rows are skipped and wrong templates reject before merging', () => {
  const values=[quote({'Created Date':'31/02/2026'}),quote({'Quote No.':'','Quotation Amount':1,'Awarded Amount':1}),quote({'Quotation Amount':1,'Awarded Amount':'invalid'}),quote({'Quotation Amount':1,'Awarded Amount':0})];
  const parsed=parse('rfq',values);
  assert.deepEqual(json(parsed.bad),[2,3,4]);assert.equal(parsed.records.length,1);
  assert.throws(()=>parseTradingRows(rows('rfx',[quote()]),'rfq','lsb','file','now'),/Awarded Amount/);
  assert.equal(tradingAmount('RM 1,234.56'),1234.56);
  assert.equal(tradingAmount('bad'),null);assert.equal(tradingAmount(''),null);
});
test('trading metrics retain cents for awarded totals', () => {
  const data=[{status:'Won',month:'Sep',client:'A',awardedAmount:130475.4,value:130475.4/1e6},{status:'Won',month:'Sep',client:'A',awardedAmount:57561.35,value:57561.35/1e6}];
  for(const amount of [context.metrics.tradingTotals(data).value,context.metrics.computeMonthly(data).value[0],context.metrics.computeClients(data)[0].value])assert.ok(Math.abs(amount*1e6-188036.75)<0.001);
});
test('awarded PO amounts drive all trading value metrics instead of quote values', () => {
  const data=[
    {no:'Q1',status:'Won',month:'Sep',client:'A',value:9,quotationAmount:9000000,awardedAmount:130475.4},
    {no:'Q2',status:'Won',month:'Sep',client:'A',value:8,quotationAmount:8000000,awardedAmount:57561.35},
    {no:'Q3',status:'Won',month:'Sep',client:'A',value:7,quotationAmount:7000000},
    {no:'Q4',status:'Won',month:'Sep',client:'A',value:6,awardedAmount:0},
    {no:'Q5',status:'Lost',month:'Sep',client:'A',value:5,awardedAmount:5000000}
  ];
  for(const amount of [context.metrics.tradingTotals(data).value,context.metrics.computeMonthly(data).value[0],context.metrics.computeClients(data)[0].value])assert.ok(Math.abs(amount*1e6-188036.75)<0.001);
  assert.equal(context.metrics.tradingTotals(data).won,3);
  assert.equal(context.metrics.tradingAwardValue({status:'Won',value:0.25}),0);
});
test('year selection follows Created Date and includes historical 2026 deals', () => {
  const deals=[{no:'old',createdDate:'2025-09-24',year:2026},{no:'new',createdDate:'2027-01-02',year:2027},{no:'explicit',year:2025},{client:'legacy',value:1}];
  assert.deepEqual(json(context.metrics.tradingDealsForYear(deals,'2025')).map(d=>d.no),['old','explicit']);
  assert.equal(context.metrics.tradingDealsForYear(deals,'2026')[0].client,'legacy');
  assert.equal(context.metrics.tradingDealsForYear(deals,'2027')[0].no,'new');
  assert.equal(context.metrics.tradingDealsForYear(deals,'all').length,4);
});
test('quote checkbox filters intersect and offer values under the other filters', () => {
  const data=[{no:'Q1',entity:'lsb',pic:'A',status:'Won'},{no:'Q2',entity:'lsk',pic:'B',status:'Won'},{no:'Q3',entity:'lsb',pic:'',status:'Lost'},{client:'legacy',status:'Won'}];
  const filters=new Map([['entity',new Set(['LSB'])],['status',new Set(['Won'])]]);
  assert.deepEqual(json(context.imports.tradingQuoteRecords(data,filters)).map(d=>d.no),['Q1']);
  assert.deepEqual(json(context.imports.tradingQuoteFilterOptions(data,'status',filters)),['Lost','Won']);
  assert.deepEqual(json(context.imports.tradingQuoteRecords(data,new Map([['pic',new Set([''])]]))).map(d=>d.no),['Q3']);
  assert.equal(context.imports.tradingQuoteRecords(data,new Map([['status',new Set()]])).length,0);
  assert.equal(context.imports.tradingQuoteRecords(data,new Map()).length,3);
});
test('only date columns sort chronologically, with blank dates last and no data mutation', () => {
  const data=[{no:'Q1',createdDate:'2026-02-01',dueDate:'2026-05-01',poDate:''},{no:'Q2',createdDate:'2025-12-31',dueDate:'2026-01-01',poDate:'2026-03-02'},{no:'Q3',createdDate:'',dueDate:'',poDate:'2026-03-01'}];
  const snapshot=JSON.stringify(data);
  const sorted=(key,direction)=>json(context.imports.tradingQuoteRecords(data,new Map(),{key,direction})).map(d=>d.no);
  assert.deepEqual(sorted('createdDate','asc'),['Q2','Q1','Q3']);
  assert.deepEqual(sorted('createdDate','desc'),['Q1','Q2','Q3']);
  assert.deepEqual(sorted('dueDate','asc'),['Q2','Q1','Q3']);
  assert.deepEqual(sorted('poDate','desc'),['Q2','Q3','Q1']);
  assert.deepEqual(sorted('no','desc'),['Q1','Q2','Q3']);
  assert.equal(JSON.stringify(data),snapshot);
});
test('amount checkbox filters distinguish blanks, zero, and numeric values', () => {
  const data=[{no:'Q1',awardedAmount:0},{no:'Q2',awardedAmount:1234.56},{no:'Q3'}];
  assert.deepEqual(json(context.imports.tradingQuoteFilterOptions(data,'awardedAmount')),['','0','1234.56']);
  const filters=new Map([['awardedAmount',new Set(['0'])]]);
  assert.deepEqual(json(context.imports.tradingQuoteRecords(data,filters)).map(d=>d.no),['Q1']);
});
test('January month comparison uses December from the previous year and awarded values', () => {
  context.comparisonDeals=[
    {month:'Jan',year:2027,entity:'lsb',client:'A',status:'Won',awardedAmount:250,value:99},
    {month:'Jan',year:2026,entity:'lsb',client:'A',status:'Won',awardedAmount:1000},
    {month:'Dec',year:2026,entity:'lsb',client:'A',status:'Won',awardedAmount:100.25},
    {month:'Dec',year:2027,entity:'lsb',client:'A',status:'Won',awardedAmount:2000},
    {month:'Dec',year:2026,entity:'lsk',client:'B',status:'Won',awardedAmount:3000}
  ];
  vm.runInContext('TDEALS=comparisonDeals;',context);
  const comparison=context.monthComparison('lsb','Jan','2027');
  assert.equal(comparison.cur.val,250);
  assert.equal(comparison.prev.val,100.25);
  assert.equal(comparison.curLabel,'Jan 2027');
  assert.equal(comparison.prevLabel,'Dec 2026');
  assert.equal(comparison.prev.hasAwards,true);
  assert.equal(context.monthComparison('lsk','Jan','2027').cur.hasAwards,false);
});
test('table search matches quote details, displayed dates, and formatted amounts', () => {
  const data=[
    {no:'Q1',entity:'lsb',client:'Alpha',title:'Cooling pump',pic:'Ada',brand:'BAPTEEC',createdDate:'2026-09-24',awardedAmount:1234.56},
    {no:'Q2',entity:'lsk',client:'Beta',title:'Valve',pic:'Ben',createdDate:'2026-10-02',customerPo:'PO-99'}
  ];
  const matches=search=>json(context.imports.tradingQuoteRecords(data,new Map(),{key:null},null,search)).map(d=>d.no);
  for(const search of ['  ALPHA pump  ','ada lsb','bapteec','24/09/2026','2026-09-24','1,234.56','1234.56'])assert.deepEqual(matches(search),['Q1']);
  assert.deepEqual(matches('PO-99'),['Q2']);
  assert.deepEqual(matches('  '),['Q1','Q2']);
  assert.deepEqual(matches('unknown'),[]);
});
test('table search combines with checkbox filters, date sorting, and filter options', () => {
  const data=[{no:'Q1',entity:'lsb',title:'Pump',status:'Won',createdDate:'2026-09-01'},{no:'Q2',entity:'lsk',title:'Pump',status:'Lost',createdDate:'2026-10-01'},{no:'Q3',entity:'lsb',title:'Valve',status:'Won',createdDate:'2026-11-01'}];
  const filters=new Map([['status',new Set(['Won'])]]);
  assert.deepEqual(json(context.imports.tradingQuoteRecords(data,filters,{key:'createdDate',direction:'desc'},null,'pump')).map(d=>d.no),['Q1']);
  assert.deepEqual(json(context.imports.tradingQuoteRecords(data,new Map(),{key:'createdDate',direction:'desc'},null,'pump')).map(d=>d.no),['Q2','Q1']);
  assert.deepEqual(json(context.imports.tradingQuoteFilterOptions(data,'entity',filters,'pump')),['LSB']);
  assert.deepEqual(json(context.imports.tradingQuoteFilterOptions(data,'status',filters,'pump')),['Lost','Won']);
});

test('quote entity narrows the complete dashboard selection before search, column filters, and sorting', () => {
  const data=[
    ...Array.from({length:12},(_,i)=>({no:'LSB-'+i,entity:'lsb',title:'Pump',status:'Lost'})),
    {no:'LSK-1',entity:'lsk',title:'Pump',status:'Won',createdDate:'2026-09-01'},
    {no:'SP-1',entity:'sp',title:'Pump',status:'Won'},
    {no:'LSK-2',entity:'lsk',title:'Pump',status:'Lost',createdDate:'2026-09-03'},
    {no:'LSK-3',entity:'lsk',title:'Valve',status:'Won'},
    {entity:'sp',title:'Legacy award'}
  ];
  const {tradingQuoteRecords,tradingQuoteFilterOptions}=context.imports;
  const filtered=(entity,search='',filters=new Map(),deals=data)=>
    tradingQuoteRecords(deals,filters,{key:'createdDate',direction:'desc'},null,search,entity);
  assert.equal(filtered('all').length,16);
  assert.equal(filtered('lsb').length,12);
  assert.deepEqual(json(filtered('lsk')).map(d=>d.no),['LSK-2','LSK-1','LSK-3']);
  assert.deepEqual(json(filtered('sp')).map(d=>d.no),['SP-1']);
  assert.deepEqual(json(filtered('lsk','pump')).map(d=>d.no),['LSK-2','LSK-1']);
  assert.deepEqual(json(filtered('lsk','pump',new Map([['status',new Set(['Won'])]]))).map(d=>d.no),['LSK-1']);
  assert.equal(filtered('sp','valve').length,0);
  assert.equal(filtered('sp','',new Map(),data.filter(d=>d.entity==='lsb')).length,0);
  assert.deepEqual(json(tradingQuoteFilterOptions(data,'entity',new Map(),'pump','lsk')),['LSK']);
});

test('RFx submissions cannot replace a confirmed customer PO with an RFQ reference',()=>{
 const awards=parse('rfq',[quote({'Customer PO':'3401141032','Quotation Amount':70000,'Awarded Amount':69654})]).records;
 const submissions=parse('rfx',[quote({'Customer PO':'PCT_0948'})]).records;
 const refreshed=mergeTradingRecords(awards,submissions).next;
 assert.equal(refreshed[0].customerPo,'3401141032');assert.equal(refreshed[0].awardedAmount,69654);
 assert.equal(mergeTradingRecords(refreshed,[{...awards[0],customerPo:'CORRECTED'}]).next[0].customerPo,'CORRECTED');
});

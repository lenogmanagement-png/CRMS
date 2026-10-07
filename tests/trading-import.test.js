const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const context = vm.createContext({ Date });
vm.runInContext(html.slice(html.indexOf('const TRADING_HEADERS='), html.indexOf('// ── TDEALS:')) + '\nthis.imports={parseTradingRows,mergeTradingRecords,TRADING_HEADERS,RFQ_HEADERS,tradingAmount};', context);
vm.runInContext(html.slice(html.indexOf('function computeMonthly('), html.indexOf('function setTradingMonth(')) + '\nthis.metrics={computeMonthly,computeClients,tradingTotals};', context);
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
  const data=[{status:'Won',month:'Sep',client:'A',value:130475.4/1e6},{status:'Won',month:'Sep',client:'A',value:57561.35/1e6}];
  for(const amount of [context.metrics.tradingTotals(data).value,context.metrics.computeMonthly(data).value[0],context.metrics.computeClients(data)[0].value])assert.ok(Math.abs(amount*1e6-188036.75)<0.001);
});

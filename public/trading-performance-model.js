(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.TradingPerformance=factory();})(typeof window==='undefined'?globalThis:window,function(){
'use strict';
function tradingDealYear(d){const year=Number(d.createdDate?String(businessDate(d.createdDate)||d.createdDate).slice(0,4):d.year);return Number.isInteger(year)&&year>=1000&&year<=9999?year:2026;}
function tradingDealsForYear(deals,year){return year==='all'?deals:deals.filter(d=>String(tradingDealYear(d))===String(year));}
function tradingAwardValue(d){
  if(d.awardedAmount==null||d.awardedAmount===''){
    // The original monthly trading register stores awarded value in RM millions.
    // Only its month/client/entity/status/value shape qualifies. Imported quotes
    // with missing awards must never fall back to quotation/proposed values.
    const legacy=!['no','quoteNo','createdDate','poDate','quotationAmount','rfxSource','rfqSource'].some(key=>Object.prototype.hasOwnProperty.call(d,key));
    const value=Number(d.value);return legacy&&d.month&&Number.isFinite(value)&&value>=0?value:0;
  }
  const amount=Number(d.awardedAmount);return Number.isFinite(amount)&&amount>=0?amount/1e6:0;
}
function computeMonthly(deals){
  const order=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const months=[...new Set(deals.map(tradingMonthOf))].sort((a,b)=>{const ai=order.findIndex(m=>a.startsWith(m));const bi=order.findIndex(m=>b.startsWith(m));return ai-bi;});
  return{months,won:months.map(m=>deals.filter(d=>tradingMonthOf(d)===m&&d.status==='Won').length),lost:months.map(m=>deals.filter(d=>tradingMonthOf(d)===m&&d.status==='Lost').length),value:months.map(m=>+deals.filter(d=>tradingMonthOf(d)===m&&d.status==='Won').reduce((s,d)=>s+tradingAwardValue(d),0).toFixed(8))};
}
function computeClients(deals){
  const wonDeals=deals.filter(d=>d.status==='Won');const totalValue=wonDeals.reduce((s,d)=>s+tradingAwardValue(d),0);
  const clientMap={};wonDeals.forEach(d=>{if(!clientMap[d.client])clientMap[d.client]={value:0,count:0};clientMap[d.client].value+=tradingAwardValue(d);clientMap[d.client].count++;});
  return Object.entries(clientMap).map(([client,{value,count}])=>({client,value:+value.toFixed(8),count,pct:totalValue>0?+((value/totalValue)*100).toFixed(1):0})).sort((a,b)=>b.value-a.value);
}
function tradingTotals(deals){const won=deals.filter(d=>d.status==='Won').length;const lost=deals.filter(d=>d.status==='Lost').length;const value=+deals.filter(d=>d.status==='Won').reduce((s,d)=>s+tradingAwardValue(d),0).toFixed(8);const winrate=won+lost>0?Math.round((won/(won+lost))*100):0;return{won,lost,value,winrate};}

function tradingKpis(records){const t=tradingTotals(records);return {value:+(t.value*1e6).toFixed(2),count:t.won,average:t.won?+(t.value*1e6/t.won).toFixed(2):0};}

const monthOrder=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function businessDate(value){
  if(value==null||value==='')return null;const text=String(value).trim();
  if(/^\d{4}-\d{2}-\d{2}$/.test(text)){const d=new Date(text+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===text?text:null;}
  // Calendar timestamps with no offset are CRM local business dates. Explicit
  // offsets are instants and must first be converted to the Malaysia calendar.
  if(/^\d{4}-\d{2}-\d{2}T/.test(text)){
    if(!/(Z|[+-]\d{2}:?\d{2})$/i.test(text))return businessDate(text.slice(0,10));
    const d=new Date(text);if(!Number.isFinite(+d))return null;
    return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
  }return null;
}
function tradingMonthOf(d){const date=businessDate(d.createdDate);return date?monthOrder[Number(date.slice(5,7))-1]:d.month;}
function filterTradingRecords(records,filters={}){
  return records.filter(d=>{
    if(filters.entity&&filters.entity!=='all'&&d.entity!==filters.entity)return false;
    if(filters.year&&filters.year!=='all'&&String(tradingDealYear(d))!==String(filters.year))return false;
    const month=filters.month&&filters.month!=='all'?(Number(filters.month)?monthOrder[Number(filters.month)-1]:filters.month):null;
    if(month&&tradingMonthOf(d)!==month)return false;
    if(!filters.from&&!filters.to)return true;
    const date=businessDate(d.createdDate);
    if(date)return (!filters.from||date>=filters.from)&&(!filters.to||date<=filters.to);
    // Undated monthly records are eligible only for a complete calendar month.
    if(d.createdDate||!filters.includeMonthOnly)return false;
    const y=tradingDealYear(d),m=monthOrder.indexOf(d.month)+1;
    if(!m)return false;const start=y+'-'+String(m).padStart(2,'0')+'-01',end=y+'-'+String(m).padStart(2,'0')+'-'+new Date(Date.UTC(y,m,0)).getUTCDate();
    return (!filters.from||start>=filters.from)&&(!filters.to||end<=filters.to);
  });
}
function scopeMargin(state,filters={}){
  if(!filters.from&&!filters.to&&(!filters.entity||filters.entity==='all')&&(!filters.year||filters.year==='all')&&(!filters.month||filters.month==='all'))return state;
  function scope(view){
    if(!view)return view;
    const customers=view.customerRecords.filter(r=>{
      if(filters.entity&&filters.entity!=='all'&&r.entity!==filters.entity)return false;
      const date=businessDate(r.data?.createdDate);
      if(!date)return !filters.from&&!filters.to&&(!filters.year||filters.year==='all')&&(!filters.month||filters.month==='all');
      return (!filters.from||date>=filters.from)&&(!filters.to||date<=filters.to)&&(!filters.year||filters.year==='all'||date.slice(0,4)===String(filters.year))&&(!filters.month||filters.month==='all'||date.slice(5,7)===String(Number(filters.month)||monthOrder.indexOf(filters.month)+1).padStart(2,'0'));
    }),ids=new Set(customers.map(r=>r.id)),comparison=view.comparison.filter(r=>ids.has(r.customerId)),matchedGroups=view.matchedGroups?.filter(r=>ids.has(r.customerId));
    const supplierIds=new Set((matchedGroups||comparison).flatMap(g=>g.supplierCosts.map(c=>c.supplierId))),suppliers=view.supplierRecords.filter(r=>supplierIds.has(r.id)||r.candidates?.some(c=>ids.has(c.id)));
    const salesMinor=comparison.length?comparison.reduce((n,r)=>n+r.salesMinor,0):null,costMinor=comparison.length?comparison.reduce((n,r)=>n+r.costMinor,0):null;
    return {...view,comparison,...(matchedGroups?{matchedGroups}:{}),customerRecords:customers,supplierRecords:suppliers,summary:{salesMinor,costMinor,marginMinor:salesMinor==null?null:salesMinor-costMinor,marginPercent:salesMinor>0?Number(((salesMinor-costMinor)/salesMinor*100).toFixed(6)):null},...(view.counts?{counts:{...view.counts,customers:customers.length,suppliers:suppliers.length,reliablyMatchedGroups:matchedGroups.length,eligibleGroups:comparison.length}}:{}),excludedCustomerRecords:customers.filter(r=>!r.eligible),excludedSupplierRecords:suppliers.filter(r=>r.reasons?.length)};
  }
  return {...scope(state),...(state.estimated?{estimated:scope(state.estimated)}:{}),...(state.provisional?{provisional:scope(state.provisional)}:{})};
}

return {tradingKpis,tradingMonthOf,businessDate,filterTradingRecords,scopeMargin,tradingDealYear,tradingDealsForYear,tradingAwardValue,computeMonthly,computeClients,tradingTotals};
});

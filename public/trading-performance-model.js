(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.TradingPerformance=factory();})(typeof window==='undefined'?globalThis:window,function(){
'use strict';
function tradingDealYear(d){const year=Number(d.createdDate?String(d.createdDate).slice(0,4):d.year);return Number.isInteger(year)&&year>=1000&&year<=9999?year:2026;}
function tradingDealsForYear(deals,year){return year==='all'?deals:deals.filter(d=>String(tradingDealYear(d))===String(year));}
function tradingAwardValue(d){
  if(d.awardedAmount==null||d.awardedAmount==='')return 0;
  const amount=Number(d.awardedAmount);return Number.isFinite(amount)&&amount>=0?amount/1e6:0;
}
function computeMonthly(deals){
  const order=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const months=[...new Set(deals.map(d=>d.month))].sort((a,b)=>{const ai=order.findIndex(m=>a.startsWith(m));const bi=order.findIndex(m=>b.startsWith(m));return ai-bi;});
  return{months,won:months.map(m=>deals.filter(d=>d.month===m&&d.status==='Won').length),lost:months.map(m=>deals.filter(d=>d.month===m&&d.status==='Lost').length),value:months.map(m=>+deals.filter(d=>d.month===m&&d.status==='Won').reduce((s,d)=>s+tradingAwardValue(d),0).toFixed(8))};
}
function computeClients(deals){
  const wonDeals=deals.filter(d=>d.status==='Won');const totalValue=wonDeals.reduce((s,d)=>s+tradingAwardValue(d),0);
  const clientMap={};wonDeals.forEach(d=>{if(!clientMap[d.client])clientMap[d.client]={value:0,count:0};clientMap[d.client].value+=tradingAwardValue(d);clientMap[d.client].count++;});
  return Object.entries(clientMap).map(([client,{value,count}])=>({client,value:+value.toFixed(8),count,pct:totalValue>0?+((value/totalValue)*100).toFixed(1):0})).sort((a,b)=>b.value-a.value);
}
function tradingTotals(deals){const won=deals.filter(d=>d.status==='Won').length;const lost=deals.filter(d=>d.status==='Lost').length;const value=+deals.filter(d=>d.status==='Won').reduce((s,d)=>s+tradingAwardValue(d),0).toFixed(8);const winrate=won+lost>0?Math.round((won/(won+lost))*100):0;return{won,lost,value,winrate};}

return {tradingDealYear,tradingDealsForYear,tradingAwardValue,computeMonthly,computeClients,tradingTotals};
});

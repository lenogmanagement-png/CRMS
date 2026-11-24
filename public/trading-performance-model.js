(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.TradingPerformance=factory();})(typeof window==='undefined'?globalThis:window,function(){
'use strict';
function reportingDate(d){return businessDate(d.status==='Won'&&!isLegacyRecord(d)?d.poDate:d.createdDate);}
function tradingDealYear(d){const date=reportingDate(d);if(!date&&d.status==='Won'&&!isLegacyRecord(d))return 'Undated';const year=Number(date?date.slice(0,4):d.year);return Number.isInteger(year)&&year>=1000&&year<=9999?year:2026;}
function tradingDealsForYear(deals,year){return year==='all'?deals:deals.filter(d=>String(tradingDealYear(d))===String(year));}
function quoteIdentity(value){
  const normalized=String(value||'').normalize('NFKC').trim().toUpperCase();
  const match=normalized.match(/(?:[_\-\s]+R)(\d+)$/);
  return {base:match?normalized.slice(0,match.index):normalized,revision:match?Number(match[1]):0};
}
const entityMatches=(row,entity)=>!entity||entity==='all'||row.entity===entity;
const norm=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
const placeholder=value=>['','TBC','IN PROGRESS','PENDING','N/A','NA','NONE','-'].includes(norm(value));
const poRefs=value=>[...new Set(String(value??'').split(/\s*(?:[&,;]|\bAND\b)\s*/i).map(v=>norm(v).replace(/^PO\s+/, '')).filter(v=>!placeholder(v)))];
function isLegacyRecord(d){return !['no','quoteNo','createdDate','poDate','quotationAmount','rfxSource','rfqSource'].some(key=>Object.prototype.hasOwnProperty.call(d,key));}
function reportingRecords(records){
  // Detailed Excel quotations supersede the old monthly register only within
  // the same entity, year and month. Resolve coverage before applying filters.
  const key=d=>JSON.stringify([d.entity,tradingDealYear(d),tradingMonthOf(d)]);
  const covered=new Set(records.filter(d=>String(d.no||d.quoteNo||'').trim()&&reportingDate(d)).map(key));
  return records.filter(d=>!isLegacyRecord(d)||d.awardedAmount!=null||d.value==null||!covered.has(key(d)));
}
function awardValue(d){
  if(d.awardedAmount==null||d.awardedAmount===''){
    // The original monthly trading register stores awarded value in RM millions.
    // Only its month/client/entity/status/value shape qualifies. Imported quotes
    // with missing awards must never fall back to quotation/proposed values.
    const legacy=isLegacyRecord(d);
    const value=Number(d.value);return legacy&&d.month&&d.value!=null&&d.value!==''&&Number.isFinite(value)&&value>=0?value:null;
  }
  const amount=Number(d.awardedAmount);return Number.isFinite(amount)&&amount>=0?amount/1e6:null;
}
function tradingAwardValue(d){return awardValue(d)??0;}
function isConfirmedWon(d){return d.status==='Won'&&awardValue(d)!==null;}
function computeMonthly(deals){
  deals=reportingRecords(deals);
  const order=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const months=[...new Set(deals.map(tradingMonthOf))].sort((a,b)=>{const ai=order.findIndex(m=>a.startsWith(m));const bi=order.findIndex(m=>b.startsWith(m));return ai-bi;});
  return{months,won:months.map(m=>deals.filter(d=>tradingMonthOf(d)===m&&isConfirmedWon(d)).length),lost:months.map(m=>deals.filter(d=>tradingMonthOf(d)===m&&d.status==='Lost').length),value:months.map(m=>+deals.filter(d=>tradingMonthOf(d)===m&&isConfirmedWon(d)).reduce((s,d)=>s+tradingAwardValue(d),0).toFixed(8))};
}
function computeClients(deals){
  deals=reportingRecords(deals);
  const wonDeals=deals.filter(isConfirmedWon);const totalValue=wonDeals.reduce((s,d)=>s+tradingAwardValue(d),0);
  const clientMap={};wonDeals.forEach(d=>{if(!clientMap[d.client])clientMap[d.client]={value:0,count:0};clientMap[d.client].value+=tradingAwardValue(d);clientMap[d.client].count++;});
  return Object.entries(clientMap).map(([client,{value,count}])=>({client,value:+value.toFixed(8),count,pct:totalValue>0?+((value/totalValue)*100).toFixed(1):0})).sort((a,b)=>b.value-a.value);
}
function tradingTotals(deals){deals=reportingRecords(deals);const confirmed=deals.filter(isConfirmedWon);const won=confirmed.length;const lost=deals.filter(d=>d.status==='Lost').length;const value=+confirmed.reduce((s,d)=>s+tradingAwardValue(d),0).toFixed(8);const winrate=won+lost>0?Math.round((won/(won+lost))*100):0;return{won,lost,value,winrate};}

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
function tradingMonthOf(d){const date=reportingDate(d);return date?monthOrder[Number(date.slice(5,7))-1]:d.status==='Won'&&!isLegacyRecord(d)?'Undated':d.month;}
function inWeek(date,week){
  if(!week||week==='all')return true;
  const n=Number(week);
  return !!date&&Number.isInteger(n)&&n>=1&&n<=5&&Math.ceil(Number(date.slice(8,10))/7)===n;
}
function filterTradingRecords(records,filters={}){
  return reportingRecords(records).filter(d=>{
    if(!entityMatches(d,filters.entity))return false;
    if(filters.year&&filters.year!=='all'&&String(tradingDealYear(d))!==String(filters.year))return false;
    const month=filters.month&&filters.month!=='all'?(Number(filters.month)?monthOrder[Number(filters.month)-1]:filters.month):null;
    if(month&&tradingMonthOf(d)!==month)return false;
    if(!inWeek(reportingDate(d),filters.week))return false;
    if(!filters.from&&!filters.to)return true;
    const date=reportingDate(d);
    if(date)return (!filters.from||date>=filters.from)&&(!filters.to||date<=filters.to);
    // Undated monthly records are eligible only for a complete calendar month.
    if(!isLegacyRecord(d)||!filters.includeMonthOnly)return false;
    const y=tradingDealYear(d),m=monthOrder.indexOf(d.month)+1;
    if(!m)return false;const start=y+'-'+String(m).padStart(2,'0')+'-01',end=y+'-'+String(m).padStart(2,'0')+'-'+new Date(Date.UTC(y,m,0)).getUTCDate();
    return (!filters.from||start>=filters.from)&&(!filters.to||end<=filters.to);
  });
}
function scopeMargin(state,filters={}){
  const period=!!(filters.from||filters.to||filters.year&&filters.year!=='all'||filters.month&&filters.month!=='all'||filters.week&&filters.week!=='all');
  if(!period&&entityMatches({},filters.entity))return state;
  function scope(view){
    if(!view)return view;
    const scopeCustomers=view.customerRecords.filter(r=>entityMatches(r,filters.entity));
    const customers=scopeCustomers.filter(r=>{
      if(!period)return true;
      const date=businessDate(r.data?.createdDate);
      if(!date||!inWeek(date,filters.week))return false;
      return (!filters.from||date>=filters.from)&&(!filters.to||date<=filters.to)&&(!filters.year||filters.year==='all'||date.slice(0,4)===String(filters.year))&&(!filters.month||filters.month==='all'||date.slice(5,7)===String(Number(filters.month)||monthOrder.indexOf(filters.month)+1).padStart(2,'0'));
    }),ids=new Set(customers.map(r=>r.id)),comparison=view.comparison.filter(r=>ids.has(r.customerId)),matchedGroups=view.matchedGroups?.filter(r=>ids.has(r.customerId));
    const eligibleSuppliers=new Set(comparison.flatMap(g=>g.supplierCosts.map(c=>c.supplierId)));
    const datedCustomerIds=new Set(period?scopeCustomers.filter(r=>businessDate(r.data?.createdDate)).map(r=>r.id):[]);
    const supplierCustomerIds=new Map();
    for(const group of view.matchedGroups||view.comparison){
      for(const cost of group.supplierCosts){
        if(!supplierCustomerIds.has(cost.supplierId))supplierCustomerIds.set(cost.supplierId,[]);
        supplierCustomerIds.get(cost.supplierId).push(group.customerId);
      }
    }
    const suppliers=[];
    for(const supplier of view.supplierRecords){
      if(!entityMatches(supplier,filters.entity))continue;
      const relatedIds=[...(supplierCustomerIds.get(supplier.id)||[]),...(supplier.candidates||[]).map(c=>c.id)];
      const periodUnassigned=period&&!relatedIds.some(id=>datedCustomerIds.has(id));
      if(period&&!periodUnassigned&&!relatedIds.some(id=>ids.has(id)))continue;
      suppliers.push({...supplier,eligible:eligibleSuppliers.has(supplier.id),...(periodUnassigned?{periodUnassigned}: {})});
    }
    const salesMinor=comparison.length?comparison.reduce((n,r)=>n+r.salesMinor,0):null,costMinor=comparison.length?comparison.reduce((n,r)=>n+r.costMinor,0):null;
    return {...view,comparison,...('calculationReady' in view?{calculationReady:comparison.length>0}:{}),...(matchedGroups?{matchedGroups}:{}),customerRecords:customers,supplierRecords:suppliers,summary:{salesMinor,costMinor,marginMinor:salesMinor==null?null:salesMinor-costMinor,marginPercent:salesMinor>0?Number(((salesMinor-costMinor)/salesMinor*100).toFixed(6)):null},...(view.counts?{counts:{...view.counts,customers:customers.length,suppliers:suppliers.length,reliablyMatchedGroups:matchedGroups.length,eligibleGroups:comparison.length}}:{}),excludedCustomerRecords:customers.filter(r=>!r.eligible),excludedSupplierRecords:suppliers.filter(r=>r.reasons?.length||r.periodUnassigned)};
  }
  return {...scope(state),...(state.estimated?{estimated:scope(state.estimated)}:{}),...(state.provisional?{provisional:scope(state.provisional)}:{})};
}

function reconcileTrading(records,margin,estimated=true){
  records=reportingRecords(records);
  const view=estimated?margin.estimated:margin;
  const won=records.filter(r=>r.status==='Won'), withAmounts=won.filter(r=>awardValue(r)!=null);
  const registerSummary=rows=>{
    const minor=rows.some(r=>awardValue(r)!=null)?Math.round(tradingKpis(rows).value*100):null;
    return {count:rows.length,minor:Number.isSafeInteger(minor)?minor:null};
  };
  const reference=value=>placeholder(value)?[]:[norm(value)];
  const references=(row,register=false)=>[
    poRefs(row.customerPo),reference(row.jobNo),reference(register?row.no||row.quoteNo:row.quoteNo)
  ];
  // A reference match here explains source coverage only. Margin continues
  // to use its own Customer/Supplier PO matching and review rules.
  const customerRefs=view.customerRecords.map(r=>({id:r.id,entity:r.entity,refs:references(r)}));
  const candidates=won.map(row=>{
    const refs=references(row,true);
    return customerRefs.filter(c=>{
      if(c.entity!==row.entity)return false;
      const shared=refs.map((values,i)=>values.some(v=>c.refs[i].includes(v)));
      return shared.some(Boolean)&&refs.every((values,i)=>!values.length||!c.refs[i].length||shared[i]);
    });
  });
  const registerUse=new Map();
  for(const list of candidates)for(const c of list)registerUse.set(c.id,(registerUse.get(c.id)||0)+1);
  const linked=(list)=>list.length===1&&registerUse.get(list[0].id)===1;
  const eligibleIds=new Set(view.comparison.map(r=>r.customerId));
  const matchedIds=new Set([...eligibleIds,...(margin.estimated?.matchedGroups||[]).map(r=>r.customerId)]);
  const stored=rows=>{
    const amounts=rows.map(r=>r.data?.sourceAwardedAmountMinor??r.proposedValueMinor);
    const known=amounts.filter(Number.isSafeInteger),minor=known.reduce((sum,v)=>sum+v,0);
    return {count:rows.length,missing:rows.length-known.length,minor:known.length&&Number.isSafeInteger(minor)?minor:null};
  };
  const customers=view.customerRecords;
  const eligibleStored=stored(customers.filter(r=>eligibleIds.has(r.id)));
  const eligibleMinor=view.summary.salesMinor;
  const award=registerSummary(won);
  const linkedCustomerIds=new Set(candidates.filter(linked).map(list=>list[0].id));
  return {
    award, missingAwards:won.length-withAmounts.length,
    withoutReferences:registerSummary(won.filter(r=>references(r,true).every(values=>!values.length))),
    withoutUniqueLink:registerSummary(won.filter((_,i)=>!linked(candidates[i]))),
    customerStored:stored(customers), eligibleStored,
    withoutRegisterLink:stored(customers.filter(r=>!linkedCustomerIds.has(r.id))),
    matchedExcluded:stored(customers.filter(r=>!eligibleIds.has(r.id)&&matchedIds.has(r.id))),
    unmatched:stored(customers.filter(r=>!matchedIds.has(r.id))),
    eligibleMinor,
    adjustmentMinor:eligibleMinor!=null&&eligibleStored.minor!=null&&!eligibleStored.missing?eligibleMinor-eligibleStored.minor:null,
    differenceMinor:award.minor!=null&&eligibleMinor!=null?award.minor-eligibleMinor:null
  };
}

return {quoteIdentity,isConfirmedWon,reportingRecords,isLegacyRecord,tradingKpis,tradingMonthOf,businessDate,entityMatches,norm,placeholder,poRefs,awardValue,filterTradingRecords,scopeMargin,reconcileTrading,tradingDealYear,tradingDealsForYear,tradingAwardValue,computeMonthly,computeClients,tradingTotals,monthOrder};
});

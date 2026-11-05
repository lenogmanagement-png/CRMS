'use strict';
const trading=require('./public/trading-performance-model');
const entities=['lsb','lsk','sp'];
const money=v=>'RM '+v.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
const iso=(y,m,d)=>`${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
function period(input){
  const {type,entity='all'}=input,year=Number(input.year),month=Number(input.month),half=Number(input.half||1);
  if(!['biweekly','monthly'].includes(type)||!['all',...entities].includes(entity)||!Number.isInteger(year)||year<1900||year>9998||!Number.isInteger(month)||month<1||month>12||(type==='biweekly'&&![1,2].includes(half)))throw Error('Select a valid report type, entity and reporting period.');
  const last=new Date(Date.UTC(year,month,0)).getUTCDate(),start=iso(year,month,type==='biweekly'&&half===2?16:1),end=iso(year,month,type==='biweekly'&&half===1?15:last);
  const monthName=new Date(Date.UTC(year,month-1,1)).toLocaleDateString('en-GB',{month:'long',timeZone:'UTC'});
  return {type,entity,year,month,half:type==='monthly'?null:half,start,end,label:type==='monthly'?`${monthName} ${year}`:`${half===1?'1–15':`16–${last}`} ${monthName} ${year}`};
}
function previous(p){if(p.type==='biweekly'&&p.half===2)return period({...p,half:1});return period({...p,month:p.month===1?12:p.month-1,year:p.month===1?p.year-1:p.year,half:2});}
function selected(records,p){return trading.filterTradingRecords(records,{entity:p.entity,from:p.start,to:p.end,includeMonthOnly:p.type==='monthly'});}
// Availability describes source records only; it does not calculate financials
// or assign dates to monthly historical rows. Reuse the report's period filter.
function availability(records,entity='all'){
  if(!['all',...entities].includes(entity))throw Error('Select a valid entity.');
  const groups=new Map(),monthNames=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  for(const record of trading.filterTradingRecords(records,{entity})){
    const year=trading.tradingDealYear(record),month=monthNames.indexOf(trading.tradingMonthOf(record))+1;
    if(!month||year<1900||year>9998)continue;
    const key=year+'-'+month;if(!groups.has(key))groups.set(key,{year,month,records:[]});groups.get(key).records.push(record);
  }
  const months=[];
  for(const group of groups.values()){
    const p=period({type:'monthly',entity,year:group.year,month:group.month}),rows=selected(group.records,p);
    if(!rows.length)continue;
    const periods=[1,2].map(half=>{const halfPeriod=period({...p,type:'biweekly',half});return {half,label:halfPeriod.label,recordCount:selected(rows,halfPeriod).length};});
    const datedCount=periods.reduce((sum,half)=>sum+half.recordCount,0);
    months.push({year:p.year,month:p.month,label:p.label,recordCount:rows.length,datedCount,monthOnlyCount:rows.length-datedCount,periods});
  }
  months.sort((a,b)=>b.year-a.year||b.month-a.month);
  return {entity,months};
}
function totals(rows,marginState,p){const kpis=trading.tradingKpis(rows);const margin=marginState&&p?trading.scopeMargin(marginState,{entity:p.entity,from:p.start,to:p.end}).estimated:null;return {...kpis,grossMargin:margin?.summary.marginMinor==null?null:margin.summary.marginMinor/100,marginPct:margin?.summary.marginPercent??null,marginCoverage:{basis:'Estimated Margin (Provisional)',groups:margin?.comparison.length||0,sales:margin?.summary.salesMinor==null?null:margin.summary.salesMinor/100}};}
function build(records,input,marginState){
  const p=period(input),prev=previous(p),rows=selected(records,p),kpis=totals(rows,marginState,p),prior=totals(selected(records,prev),marginState,prev);
  const monthAvailability=availability(records,p.entity).months.find(m=>m.year===p.year&&m.month===p.month)||null;
  const entityRows=(p.entity==='all'?entities:[p.entity]).map(entity=>{const k=totals(rows.filter(r=>r.entity===entity),marginState,{...p,entity});return {entity,...k,contribution:kpis.value?k.value/kpis.value*100:0};});
  const customers=trading.computeClients(rows).slice(0,5).map((c,i)=>({rank:i+1,customer:c.client||'Unspecified customer',value:+(c.value*1e6).toFixed(2),count:c.count,contribution:c.pct}));
  let cursor=p;const trend=[];for(let i=0;i<6;i++){trend.unshift({period:cursor,...totals(selected(records,cursor),marginState,cursor)});cursor=previous(cursor);}
  const comparison=['value','count','grossMargin','marginPct'].map(metric=>{const current=kpis[metric],previous=prior[metric],variance=current==null||previous==null?null:current-previous;return {metric,current,previous,variance,variancePct:variance==null||previous===0?null:variance/Math.abs(previous)*100};});
  const active=entityRows.filter(r=>r.value>0).sort((a,b)=>b.value-a.value);
  const summary=`During ${p.label}, total trading value was ${money(kpis.value)} across ${kpis.count} won quote record${kpis.count===1?'':'s'}.`+(active.length?' '+active.map(r=>`${r.entity.toUpperCase()} contributed ${r.contribution.toFixed(1)}% of total awarded PO value`).join('; ')+'.':' No awarded PO value was recorded for this selection.')+(kpis.grossMargin==null?' No eligible Estimated Margin (Provisional) groups were found for this period and entity.':` The Trading Performance Estimated Margin (Provisional) panel reports ${money(kpis.grossMargin)} estimated gross margin (${kpis.marginPct==null?'percentage unavailable':kpis.marginPct.toFixed(2)+'%'}) across ${kpis.marginCoverage.groups} eligible PO groups on ${money(kpis.marginCoverage.sales)} eligible sales.`);
  return {schemaVersion:2,empty:rows.length===0,recordCount:rows.length,monthAvailability,monthOnlyCount:p.type==='biweekly'?(monthAvailability?.monthOnlyCount||0):0,source:'trading',sourceLabel:'Trading Performance',period:p,previousPeriod:prev,kpis,entities:entityRows,comparison,trend,customers,summary,notes:['Reporting uses Created Date, awarded PO amounts (including the original register’s RM-million values) and won-deal counts, matching Trading Performance. Counts represent won quote records, not deduplicated Customer PO references.','Gross margin and margin % reuse Trading Performance’s Estimated Margin (Provisional) calculation on eligible PO groups, dated by the Customer PO Created Date. Margin % is weighted against eligible margin sales, not total quote-register value. These provisional figures are not verified profit.',p.type==='biweekly'?'Month-only legacy records are excluded because their half-month cannot be established.':'Month-only legacy records follow the Trading Performance year and month.']};
}
module.exports={period,previous,selected,availability,totals,build};

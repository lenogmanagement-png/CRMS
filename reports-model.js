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

// Section adapters reuse Analytics calculations. Presentation descriptors are
// snapshotted too, so history and exports never need a live analytics lookup.
const sectionLabels={trading:'Trading Performance',tender:'Tender Performance',supplierPO:'Supplier PO Performance'};
const tender=require('./public/tender-performance-model'),supplier=require('./public/supplier-po-performance-model');
function sectionSelection(value){
 if(value===undefined)return Object.keys(sectionLabels);
 if(!Array.isArray(value)||!value.length||value.some(k=>!Object.hasOwn(sectionLabels,k)))throw Error('Select at least one supported report section.');
 return Object.keys(sectionLabels).filter(k=>value.includes(k));
}
const card=(key,label,value,format='number')=>({key,label,value,format});
const chart=(title,labels,series)=>({title,labels,datasets:series.map(([label,values])=>({label,values}))});
const reportTable=(title,headers,rows)=>({title,headers,rows});
function tradingSection(records,p,margin){
 const s=build(records,p,margin),k=s.kpis;
 s.subtitle='Created Date · Won quote records and awarded PO value';
 s.kpiCards=[card('value','Total Trading Value',k.value,'money'),card('count','Won Quote Records',k.count),card('average','Average PO Value',k.average,'money'),card('grossMargin','Estimated Gross Margin (Provisional)',k.grossMargin,'money'),card('marginPct','Estimated Margin % (Provisional)',k.marginPct,'percent')];
 s.charts=[chart('Trading Trend',s.trend.map(t=>t.period.label),[['Trading Value (RM)',s.trend.map(t=>t.value)]]),chart('Entity Contribution',s.entities.map(e=>e.entity.toUpperCase()),[['Trading Value (RM)',s.entities.map(e=>e.value)]])];
 s.tables=[reportTable('Entity Performance',['Entity','PO Value (RM)','Won Records','Gross Margin (RM)','Margin %','Contribution %'],s.entities.map(e=>[e.entity.toUpperCase(),e.value,e.count,e.grossMargin,e.marginPct,e.contribution])),reportTable('Period Comparison',['Metric','Current','Previous','Variance','Variance %'],s.comparison.map(c=>[s.kpiCards.find(k=>k.key===c.metric)?.label||c.metric,c.current,c.previous,c.variance,c.variancePct])),reportTable('Trading Trend',['Period','PO Value (RM)','Won Records'],s.trend.map(t=>[t.period.label,t.value,t.count])),reportTable('Top Customers by PO Value',['Rank','Customer','PO Value (RM)','Won Records','Contribution %'],s.customers.map(c=>[c.rank,c.customer,c.value,c.count,c.contribution]))];
 return s;
}
function operationalSection(key,records,p,asOf){
 const isTender=key==='tender',m=isTender?tender:supplier,scope=q=>m.filter(records,{entity:q.entity,from:q.start,to:q.end}),rows=scope(p),k=m.summarize(rows),prev=previous(p),prior=m.summarize(scope(prev));
 const specs=isTender?[['total','Total Registered'],['submitted','Submitted Tenders'],['awarded','Awarded Tenders'],['winrate','Win Rate %','percent'],['evaluation','In Evaluation'],['inPrep','In Preparation'],['noBid','No Bid / Withdrawn']]:[['total','Distinct Supplier POs'],['fully','Fully Delivered'],['outstanding','Outstanding'],['partial','Partially Delivered'],['overdue','Overdue POs'],['unknown','Unknown Delivery State']];
 const kpiCards=specs.map(([id,label,format])=>card(id,label,k[id],format));
 const states=isTender?['Active','Evaluation','Awarded','Closed','Cancelled']:supplier.states,counts=isTender?['active','evaluation','awarded','closed','cancelled']:['fully','outstanding','partial','unknown'];
 const entityRows=(p.entity==='all'?entities:[p.entity]).map(e=>[e.toUpperCase(),...specs.map(([id])=>m.summarize(rows.filter(r=>(isTender?r.eid:r.entity)===e))[id])]);
 const groupField=isTender?'client':'supplier',groups=[...new Set(rows.map(r=>r[groupField]||'Unspecified'))].map(name=>{const group=rows.filter(r=>(r[groupField]||'Unspecified')===name);return [name,...specs.map(([id])=>m.summarize(group)[id])];}).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
 let cursor=p;const trend=[];for(let i=0;i<6;i++){trend.unshift({period:cursor,...m.summarize(scope(cursor))});cursor=previous(cursor);}
 const comparison=specs.map(([metric])=>{const current=k[metric],previous=prior[metric],variance=current-previous;return {metric,current,previous,variance,variancePct:previous===0?null:variance/Math.abs(previous)*100};});
 const notes=isTender?['Period is based on tender Closing Date, not submission or award date. Statuses reflect the register at generation time; historical status transitions are not available.','Win rate matches Tender Performance: awarded ÷ submitted, rounded to a whole percent; zero when none submitted. Closed and cancelled are not classified as lost. Tender values are not supported.']:['Period uses PO Date and distinct (entity, Supplier PO number) records, matching Supplier PO Performance. Undated POs are excluded.','Delivery states reflect generation time. Overdue is evaluated as of '+asOf+' (UTC), matching Analytics; this is not historical delivery performance. PO values and on-time delivery rates are not supported.'];
 const undated=m.filter(records,{entity:p.entity}).filter(r=>!(isTender?tender.date(r):r.poDate)).length;
 if(undated)notes.push(undated+' source records have no valid '+(isTender?'Closing Date':'PO Date')+' and cannot be assigned to a reporting period.');
 const summary=isTender?`Tender activity included ${k.total} registered tenders closing in ${p.label}, with ${k.submitted} submitted, ${k.awarded} awarded and ${k.evaluation} in evaluation. Win rate was ${k.winrate}% (awarded ÷ submitted).`:`Supplier PO activity included ${k.total} distinct POs dated in ${p.label}: ${k.fully} fully delivered, ${k.outstanding} outstanding and ${k.partial} partially delivered. ${k.overdue} were overdue as of ${asOf} (UTC).`;
 return {source:key,sourceLabel:sectionLabels[key],subtitle:isTender?'Grouped by Closing Date · Current tender register statuses':'Grouped by PO Date · Delivery status as of '+asOf+' (UTC)',period:p,previousPeriod:prev,asOf,empty:!rows.length,recordCount:rows.length,kpis:k,kpiCards,summary,notes,comparison,trend,
 charts:[chart(isTender?'Tender Status Distribution':'Delivery Status Distribution',states,[['Records',counts.map(id=>k[id])]]),chart(isTender?'Tender Activity Trend':'Supplier PO Trend',trend.map(t=>t.period.label),[['Records',trend.map(t=>t.total)]])],
 tables:[reportTable(isTender?'Tender Performance by Entity':'Supplier PO by Entity',['Entity',...specs.map(s=>s[1])],entityRows),reportTable('Period Comparison',['Metric','Current','Previous','Variance','Variance %'],comparison.map((c,i)=>[specs[i][1],c.current,c.previous,c.variance,c.variancePct])),reportTable(isTender?'Top Clients by Tender Count':'Supplier Performance Summary',['Name',...specs.map(s=>s[1])],isTender?groups.slice(0,10):groups),reportTable(isTender?'Tender Status Summary':'Delivery Status Summary',['Status','Count'],states.map((state,i)=>[state,k[counts[i]]]))]};
}
const sectionBuilders={
 trading:(source,p)=>tradingSection(source.records,p,source.margin),
 tender:(source,p,asOf)=>operationalSection('tender',source.records,p,source.asOf||asOf),
 supplierPO:(source,p,asOf)=>operationalSection('supplierPO',source.records,p,source.asOf||asOf)
};
function buildMulti(input,loaders){
 const p=period(input),selectedSections=sectionSelection(input.sections),sections={},asOf=new Date().toISOString().slice(0,10);
 for(const key of selectedSections){
  try{const source=loaders[key]();sections[key]=sectionBuilders[key](source,p,asOf);}
  catch(error){sections[key]={source:key,sourceLabel:sectionLabels[key],period:p,unavailable:true,empty:true,recordCount:0,message:sectionLabels[key]+' is currently unavailable. Refresh the draft or generate again when its source is available.',notes:[],kpiCards:[],tables:[],charts:[]};}
 }
 for(const s of Object.values(sections))if(s.empty&&!s.message)s.message=`No ${s.sourceLabel} records were found for ${p.label} for ${p.entity==='all'?'All Entities':p.entity.toUpperCase()}.`;
 const summary=selectedSections.map(key=>{const s=sections[key];if(s.empty)return s.message;if(key==='trading')return `Trading activity recorded ${money(s.kpis.value)} across ${s.kpis.count} won quote record${s.kpis.count===1?'':'s'}.`;return s.summary;}).join(' ');
 // Trading aliases preserve existing API consumers; only selected sections are stored.
 const tradingData=sections.trading||{};
 return {...tradingData,schemaVersion:3,source:'multi',period:p,selectedSections,sections,summary,empty:Object.values(sections).every(s=>s.empty)};
}
Object.assign(module.exports,{sectionLabels,sectionSelection,buildMulti});

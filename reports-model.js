'use strict';
const trading=require('./public/trading-performance-model');
const entities=['lsb','lsk','sp'];
const money=v=>'RM '+v.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
const iso=(y,m,d)=>`${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
const addDays=(date,n)=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
const shortDate=(date,withYear)=>new Date(date+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',...(withYear?{year:'numeric'}:{}),timeZone:'UTC'});
// Weekly reports run Monday to Sunday; any date picks the week that contains it.
function weekPeriod(input,entity){
  const raw=String(input.weekStart||input.start||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(raw)||!Number.isFinite(+new Date(raw+'T00:00:00Z')))throw Error('Select a valid week for the weekly report.');
  const day=new Date(raw+'T00:00:00Z').getUTCDay(),start=addDays(raw,-((day+6)%7)),end=addDays(start,6),year=Number(start.slice(0,4));
  if(year<1900||year>9998)throw Error('Select a valid week for the weekly report.');
  const sameYear=start.slice(0,4)===end.slice(0,4);
  return {type:'weekly',entity,year,month:Number(start.slice(5,7)),half:null,weekStart:start,start,end,label:`${shortDate(start,!sameYear)} – ${shortDate(end,true)}`};
}
function period(input){
  const {type,entity='all'}=input,year=Number(input.year),month=Number(input.month),half=Number(input.half||1);
  if(type==='weekly'&&['all',...entities].includes(entity))return weekPeriod(input,entity);
  if(!['biweekly','monthly'].includes(type)||!['all',...entities].includes(entity)||!Number.isInteger(year)||year<1900||year>9998||!Number.isInteger(month)||month<1||month>12||(type==='biweekly'&&![1,2].includes(half)))throw Error('Select a valid report type, entity and reporting period.');
  const last=new Date(Date.UTC(year,month,0)).getUTCDate(),start=iso(year,month,type==='biweekly'&&half===2?16:1),end=iso(year,month,type==='biweekly'&&half===1?15:last);
  const monthName=new Date(Date.UTC(year,month-1,1)).toLocaleDateString('en-GB',{month:'long',timeZone:'UTC'});
  return {type,entity,year,month,half:type==='monthly'?null:half,start,end,label:type==='monthly'?`${monthName} ${year}`:`${half===1?'1–15':`16–${last}`} ${monthName} ${year}`};
}
function previous(p){if(p.type==='weekly')return period({...p,weekStart:addDays(p.start,-7)});if(p.type==='biweekly'&&p.half===2)return period({...p,half:1});return period({...p,month:p.month===1?12:p.month-1,year:p.month===1?p.year-1:p.year,half:2});}
const typeName=t=>t==='monthly'?'Monthly':t==='weekly'?'Weekly':'Biweekly';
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
  return {schemaVersion:2,empty:rows.length===0,recordCount:rows.length,monthAvailability,monthOnlyCount:p.type!=='monthly'?(monthAvailability?.monthOnlyCount||0):0,source:'trading',sourceLabel:'Trading Performance',period:p,previousPeriod:prev,kpis,entities:entityRows,comparison,trend,customers,summary,notes:['Won deals and awarded value are dated by Customer PO Date (lost quotations by Created Date), using awarded PO amounts (including the original register’s RM-million values) and won-deal counts, matching Trading Performance. Counts represent won quote records, not deduplicated Customer PO references.','Gross margin and margin % reuse Trading Performance’s Estimated Margin (Provisional) calculation on eligible PO groups, dated by the Customer PO Date. Margin % is weighted against eligible margin sales, not total quote-register value. These provisional figures are not verified profit.',p.type==='biweekly'?'Month-only legacy records are excluded because their half-month cannot be established.':'Month-only legacy records follow the Trading Performance year and month.']};
}
module.exports={typeName,period,previous,selected,availability,totals,build};

// Section adapters reuse Analytics calculations. Presentation descriptors are
// snapshotted too, so history and exports never need a live analytics lookup.
const sectionLabels={trading:'Trading Performance',tender:'Tender Performance',supplierPO:'Supplier PO Performance',customerPO:'Customer PO Performance',sourcingQuotation:'Sourcing & Quotation Performance'};
const tender=require('./public/tender-performance-model'),supplier=require('./public/supplier-po-performance-model'),customer=require('./public/customer-po-performance-model'),sourcing=require('./public/sourcing-quotation-model');
function sectionSelection(value){
 if(value===undefined)return Object.keys(sectionLabels);
 if(!Array.isArray(value)||!value.length||value.some(k=>!Object.hasOwn(sectionLabels,k)))throw Error('Select at least one supported report section.');
 return Object.keys(sectionLabels).filter(k=>value.includes(k));
}
const card=(key,label,value,format='number')=>({key,label,value,format});
const chart=(title,labels,series)=>({title,labels,datasets:series.map(([label,values])=>({label,values}))});
const reportTable=(title,headers,rows)=>({title,headers,rows});
function tradingSection(records,p,margin){
 const s=build(records,p,margin),k=s.kpis,status=trading.tradingTotals(selected(records,p));
 s.subtitle='Customer PO Date · Won quote records and awarded PO value';
 s.statusSummary=status;
 s.kpiCards=[card('value','Total Trading Value',k.value,'money'),card('count','Deals Won (Quote Records)',k.count),card('lost','Deals Lost',status.lost),card('winrate','Trading Win Rate',status.winrate,'percent'),card('average','Average Won Deal Value',k.average,'money'),card('topClient','Top Client',s.customers[0]?.customer||null,'text'),card('grossMargin','Estimated Gross Margin (Provisional)',k.grossMargin,'money'),card('marginPct','Estimated Margin % (Provisional)',k.marginPct,'percent')];
 s.charts=[chart('Trading Trend',s.trend.map(t=>t.period.label),[['Trading Value (RM)',s.trend.map(t=>t.value)]]),{...chart('Won vs Lost',['Won','Lost'],[['Quote Records',[status.won,status.lost]]]),kind:'doughnut',colors:['#20834b','#cc5050']}];
 s.tables=[reportTable('Entity Performance',['Entity','PO Value (RM)','Won Records','Gross Margin (RM)','Margin %','Contribution %'],s.entities.map(e=>[e.entity.toUpperCase(),e.value,e.count,e.grossMargin,e.marginPct,e.contribution])),reportTable('Period Comparison',['Metric','Current','Previous','Variance','Variance %'],s.comparison.map(c=>[s.kpiCards.find(k=>k.key===c.metric)?.label||c.metric,c.current,c.previous,c.variance,c.variancePct])),reportTable('Trading Trend',['Period','PO Value (RM)','Won Records'],s.trend.map(t=>[t.period.label,t.value,t.count])),reportTable('Top Customers by PO Value',['Rank','Customer','PO Value (RM)','Won Records','Contribution %'],s.customers.map(c=>[c.rank,c.customer,c.value,c.count,c.contribution]))];
 s.tables.push(reportTable('Won vs Lost Summary',['Status','Quote Records','Win Rate %'],[['Won',status.won,status.winrate],['Lost',status.lost,null]]));
 return s;
}
function operationalSection(key,records,p,asOf){
 const isTender=key==='tender',m=isTender?tender:supplier,scope=q=>m.filter(records,{entity:q.entity,from:q.start,to:q.end}),rows=scope(p),k=m.summarize(rows),prev=previous(p),prior=m.summarize(scope(prev));
 const specs=isTender?[['total','Total Registered'],['submitted','Submitted Tenders'],['awarded','Awarded Tenders'],['winrate','Win Rate %','percent'],['evaluation','In Evaluation'],['inPrep','In Preparation'],['noBid','No Bid / Withdrawn']]:[['total','Distinct Supplier POs'],['fully','Fully Delivered'],['outstanding','Outstanding'],['partial','Partially Delivered'],['overdue','Overdue POs'],['unknown','Unknown Delivery State'],['cancelled','Cancelled'],['late','Delivered Late']];
 const kpiCards=specs.map(([id,label,format])=>card(id,label,k[id],format));
 const states=isTender?['Active','Evaluation','Awarded','Closed','Cancelled']:supplier.chartStates,counts=isTender?['active','evaluation','awarded','closed','cancelled']:['fully','outstanding','partial','unknown','cancelled'];
 const entityRows=(p.entity==='all'?entities:[p.entity]).map(e=>[e.toUpperCase(),...specs.map(([id])=>m.summarize(rows.filter(r=>(isTender?r.eid:r.entity)===e))[id])]);
 const groupField=isTender?'client':'supplier',groups=[...new Set(rows.map(r=>r[groupField]||'Unspecified'))].map(name=>{const group=rows.filter(r=>(r[groupField]||'Unspecified')===name);return [name,...specs.map(([id])=>m.summarize(group)[id])];}).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
 let cursor=p;const trend=[];for(let i=0;i<6;i++){trend.unshift({period:cursor,...m.summarize(scope(cursor))});cursor=previous(cursor);}
 const comparison=specs.map(([metric])=>{const current=k[metric],previous=prior[metric],variance=current-previous;return {metric,current,previous,variance,variancePct:previous===0?null:variance/Math.abs(previous)*100};});
 const notes=isTender?['Period is based on tender Closing Date, not submission or award date. Statuses reflect the register at generation time; historical status transitions are not available.','Win rate matches Tender Performance: awarded ÷ submitted, rounded to a whole percent; zero when none submitted. Closed and cancelled are not classified as lost. Tender values are not supported.']:['Period uses PO Date and distinct (entity, Supplier PO number) records, matching Supplier PO Performance. Undated POs are excluded.','Delivery states reflect generation time. Overdue is evaluated as of '+asOf+' (UTC), matching Analytics; completed and cancelled POs are excluded from open overdue counts. Recorded actual delivery dates retain late-delivery history. PO values and on-time delivery rates are not supported.'];
 const undated=m.filter(records,{entity:p.entity}).filter(r=>!(isTender?tender.date(r):r.poDate)).length;
 if(undated)notes.push(undated+' source records have no valid '+(isTender?'Closing Date':'PO Date')+' and cannot be assigned to a reporting period.');
 const summary=isTender?`Tender activity included ${k.total} registered tenders closing in ${p.label}, with ${k.submitted} submitted, ${k.awarded} awarded and ${k.evaluation} in evaluation. Win rate was ${k.winrate}% (awarded ÷ submitted).`:`Supplier PO activity included ${k.total} distinct POs dated in ${p.label}: ${k.fully} fully delivered, ${k.outstanding} outstanding and ${k.partial} partially delivered. ${k.overdue} were overdue as of ${asOf} (UTC).`;
 const pics=isTender?[]:[...new Set(rows.map(r=>r.pic))].map(pic=>{const items=rows.filter(r=>r.pic===pic);return {pic,...supplier.summarize(items)};}).sort((a,b)=>b.total-a.total||a.pic.localeCompare(b.pic));
 const charts=isTender?[chart('ITB Status Distribution',states,[['Tenders',counts.map(id=>k[id])]]),chart('Submission Status by Entity',entityRows.map(r=>r[0]),[...new Set(rows.map(r=>r.submissionStatus||'Unspecified'))].sort().map(status=>[status,(p.entity==='all'?entities:[p.entity]).map(e=>rows.filter(r=>r.eid===e&&(r.submissionStatus||'Unspecified')===status).length)]))]:[{...chart('Delivery Status Distribution',states,[['Supplier POs',counts.map(id=>k[id])]]),kind:'doughnut',colors:['#20834b','#cc5050','#d99b21','#84948e','#746784']},chart('Procurement PIC Workload',pics.slice(0,10).map(g=>g.pic),[['Fully Delivered',pics.slice(0,10).map(g=>g.fully)],['Outstanding',pics.slice(0,10).map(g=>g.outstanding)],['Partially Delivered',pics.slice(0,10).map(g=>g.partial)],['Unknown',pics.slice(0,10).map(g=>g.unknown)],['Cancelled',pics.slice(0,10).map(g=>g.cancelled)]])];
 const tables=[reportTable(isTender?'Tender Performance by Entity':'Supplier PO by Entity',['Entity',...specs.map(s=>s[1])],entityRows),reportTable('Period Comparison',['Metric','Current','Previous','Variance','Variance %'],comparison.map((c,i)=>[specs[i][1],c.current,c.previous,c.variance,c.variancePct])),reportTable(isTender?'Top Clients by Tender Count':'Supplier Performance Summary',['Name',...specs.map(s=>s[1])],isTender?groups.slice(0,10):groups),reportTable(isTender?'Tender Status Summary':'Delivery Status Summary',['Status','Count'],states.map((state,i)=>[state,k[counts[i]]]))];
 if(!isTender)tables.push(reportTable('Procurement PIC Performance',['PIC',...specs.map(s=>s[1])],pics.map(g=>[g.pic,...specs.map(([id])=>g[id])])),reportTable('Overdue Supplier PO Priorities (First 20)',['Supplier PO','Supplier','PIC','PO Date','Expected Date','Delivery State'],rows.filter(r=>r.overdue===true).sort((a,b)=>a.expectedDate.localeCompare(b.expectedDate)).slice(0,20).map(r=>[r.supplierPo,r.supplier,r.pic,r.poDate,r.expectedDate,r.deliveryState])));
 if(!isTender)tables.push(reportTable('Recorded Late Deliveries',['Supplier PO','Supplier','Expected Date','Actual Delivery Date','Days Late'],rows.filter(r=>r.lateDelivery===true).map(r=>[r.supplierPo,r.supplier,r.expectedDate,r.actualDeliveryDate,r.lateDays])));
 return {source:key,sourceLabel:sectionLabels[key],subtitle:isTender?'Grouped by Closing Date · Current tender register statuses':'Grouped by PO Date · Delivery status as of '+asOf+' (UTC)',period:p,previousPeriod:prev,asOf,empty:!rows.length,recordCount:rows.length,kpis:k,kpiCards,summary,notes,comparison,trend,charts,tables};
}
function customerSection(source,p){
 const all=source.records,rows=customer.filter(all,{entity:p.entity,from:p.start,to:p.end}),k=customer.summarize(rows),prev=previous(p);
 const kpiCards=[card('total','Customer PO References',k.total),card('totalMinor','Recorded PO Value',k.totalMinor==null?null:k.totalMinor/100,'money'),card('averageMinor','Average Recorded PO Value',k.averageMinor==null?null:k.averageMinor/100,'money'),card('customers','Customers',k.customers),card('review','POs Requiring Review',k.review)];
 const byEntity=(p.entity==='all'?entities:[p.entity]).map(entity=>({entity,...customer.summarize(rows.filter(r=>r.entity===entity))}));
 const clients=customer.buckets(rows,'client').map(g=>({label:g.label,...customer.summarize(g.rows)})).sort((a,b)=>(b.totalMinor??-1)-(a.totalMinor??-1)||a.label.localeCompare(b.label)).slice(0,10);
 const review=rows.filter(r=>r.needsReview),undated=customer.filter(all,{entity:p.entity}).filter(r=>!r.poDate).length;
 return {source:'customerPO',sourceLabel:sectionLabels.customerPO,period:p,previousPeriod:prev,empty:!rows.length,recordCount:rows.length,kpis:k,kpiCards,
  subtitle:'PO Date · Distinct reference groups per entity · Recorded MYR values are provisional',
  summary:`Customer PO activity included ${k.total} distinct reference groups dated in ${p.label}, with ${k.totalMinor==null?'unavailable recorded value':money(k.totalMinor/100)+' recorded MYR value'} across ${k.valueCount} usable values. ${k.review} PO groups require review.`,
  notes:['Reuses Customer PO Performance reference grouping, currency validation and value exclusions. Recorded PO values are provisional, not verified revenue.','Year and reporting period use PO Date. Missing or conflicting dates cannot be assigned to a period.',`${undated} source PO groups in this entity scope have no usable PO Date. Repeated/combined references and unavailable or non-MYR amounts are excluded from value totals.`,...(k.overflow?['Recorded value exceeds the safe supported amount range; financial totals are unavailable.']:[])],
  charts:[{...chart('Customer PO by Entity',byEntity.map(g=>g.entity.toUpperCase()),[['PO References',byEntity.map(g=>g.total)]]),kind:'doughnut'},chart('Top Customers by Recorded PO Value',clients.map(g=>g.label),[['Recorded MYR Value',clients.map(g=>g.totalMinor==null?null:g.totalMinor/100)]])],
  tables:[reportTable('Customer PO by Entity',['Entity','PO References','Recorded MYR Value','Usable Values','Review Required'],byEntity.map(g=>[g.entity.toUpperCase(),g.total,g.totalMinor==null?null:g.totalMinor/100,g.valueCount,g.review])),reportTable('Top Customers by Recorded PO Value',['Customer','PO References','Recorded MYR Value','Review Required'],clients.map(g=>[g.label,g.total,g.totalMinor==null?null:g.totalMinor/100,g.review])),reportTable('Review-required Customer POs (First 20)',['Customer PO','Entity','Customer','PO Date','Review Reasons'],review.slice(0,20).map(r=>[r.customerPo,r.entity.toUpperCase(),r.client,r.poDate,r.flags.join(' ')]))]};
}
function sourcingSection(source,p){
 if(p.entity!=='all')return {source:'sourcingQuotation',sourceLabel:sectionLabels.sourcingQuotation,period:p,unsupportedEntity:true,unavailable:true,empty:true,recordCount:0,kpiCards:[],charts:[],tables:[],notes:['RFx records have no entity field. No entity ownership is inferred.'],message:'Sourcing & Quotation Performance is a shared dataset without verified entity assignments. Select All Entities to include RFx totals.'};
 const asOf=source.asOf||sourcing.today(),rows=sourcing.select(source.records,{from:p.start,to:p.end}),k=sourcing.summary(rows,asOf),pics=sourcing.groups(rows,'pic',asOf),trend=sourcing.trend(rows,'weekly');
 const specs=[['total','Total RFx Received'],['submitted','Total Submitted'],['progress','Total In Progress'],['notSubmitted','Total Not Submitted'],['rate','Submission Rate','percent'],['rfq','RFQ Count'],['punchout','Punchout Count'],['overdue','Past-Due Open RFx']];
 const open=rows.filter(r=>r.status!=='Submitted'&&r.due_date).sort((a,b)=>a.due_date.localeCompare(b.due_date)),undated=source.records.filter(r=>!r.created_date).length;
 return {source:'sourcingQuotation',sourceLabel:sectionLabels.sourcingQuotation,period:p,asOf,asOfTimezone:'Asia/Kuala_Lumpur',empty:!rows.length,recordCount:rows.length,kpis:k,kpiCards:specs.map(([key,label,format])=>card(key,label,k[key],format)),
  subtitle:'Created Date · Shared RFx dataset · Deadline status as of '+asOf+' (Malaysia)',
  summary:`Sourcing received ${k.total} RFx in ${p.label}: ${k.submitted} submitted (${k.rate.toFixed(1)}%), ${k.progress} in progress, ${k.notSubmitted} not submitted and ${k.pending} pending. ${k.overdue} open RFx were past due as of ${asOf} (Malaysia).`,
  notes:['Period and RFx volume use Created Date, not actual submission dates. Statuses reflect generation time; on-time submission cannot be established.','Deadline calculations reuse Sourcing & Quotation Performance and the current Malaysia calendar date, not the report period end. Past due means Due Date is earlier than the assessment date and Status is not Submitted.',`${undated} source RFx have no Created Date and are excluded from period-based reports. Customer names, quotation revisions and unassigned PICs remain distinct.`, 'RFx records have no verified entity assignment; this section is supported only for All Entities.'],
  charts:[chart('RFx Created Volume (Week Starting Monday)',trend.map(t=>t.label),[['RFQ',trend.map(t=>t.RFQ)],['Punchout',trend.map(t=>t.Punchout)]]),{...chart('Quotation Status Breakdown',sourcing.statuses,[['RFx',sourcing.statuses.map(s=>rows.filter(r=>r.status===s).length)]]),kind:'doughnut',colors:sourcing.colors}],
  tables:[reportTable('PIC Workload Summary',['PIC','Total RFx','Submitted','In Progress','Not Submitted','Pending','Submission Rate %','Past-Due Open'],pics.map(g=>[g.label,g.total,g.submitted,g.progress,g.notSubmitted,g.pending,g.rate,g.overdue])),reportTable('Deadline Summary',['Priority','RFx'],[['Past Due — Submission Unconfirmed',k.overdue],['Due Today',k.today],['Due Within 3 Days (Excludes Today)',k.three],['Due Within 7 Days (Includes 3-day Count)',k.seven],['Open Without Due Date',k.undated]]),reportTable('Upcoming / Past-Due Open Deadlines (First 20)',['Quotation No','Customer','PIC','Due Date','Status','Days Remaining'],open.slice(0,20).map(r=>[r.quotation_no,r.customer,r.pic||'Unassigned',r.due_date,r.status,sourcing.days(r.due_date,asOf)]))]};
}
const sectionBuilders={
 trading:(source,p)=>tradingSection(source.records,p,source.margin),
 tender:(source,p,asOf)=>operationalSection('tender',source.records,p,source.asOf||asOf),
 supplierPO:(source,p,asOf)=>operationalSection('supplierPO',source.records,p,source.asOf||asOf),
 customerPO:customerSection,
 sourcingQuotation:sourcingSection
};
function buildMulti(input,loaders){
 const p=period(input),selectedSections=sectionSelection(input.sections),sections={},sources={},asOf=new Date().toISOString().slice(0,10);
 for(const key of selectedSections){
  try{const source=key==='sourcingQuotation'&&p.entity!=='all'?{}:loaders[key]();sources[key]=source;sections[key]=sectionBuilders[key](source,p,asOf);}
  catch(error){sections[key]={source:key,sourceLabel:sectionLabels[key],period:p,unavailable:true,empty:true,recordCount:0,message:sectionLabels[key]+' is currently unavailable. Refresh the draft or generate again when its source is available.',notes:[],kpiCards:[],tables:[],charts:[]};}
 }
 for(const s of Object.values(sections))if(s.empty&&!s.message)s.message=`No ${s.sourceLabel} records were found for ${p.label} for ${p.entity==='all'?'All Entities':p.entity.toUpperCase()}.`;
 const summary=selectedSections.map(key=>{const s=sections[key];if(s.empty)return s.message;if(key==='trading')return `Trading activity recorded ${money(s.kpis.value)} across ${s.kpis.count} won quote record${s.kpis.count===1?'':'s'}.`;return s.summary;}).join(' ');
 // Trading aliases preserve existing API consumers; only selected sections are stored.
 const tradingData=sections.trading||{};
 const highlights=[];
 for(const key of selectedSections){const s=sections[key];if(s.empty){highlights.push(s.message);continue;}
  if(key==='trading'){highlights.push(`Trading won ${s.statusSummary.won} quote records and lost ${s.statusSummary.lost}; win rate ${s.statusSummary.winrate}%.`);const c=s.comparison.find(c=>c.metric==='value');if(c?.previous>0&&c.variance!==0)highlights.push(`Trading value ${c.variance>0?'increased':'decreased'} ${Math.abs(c.variancePct).toFixed(1)}% compared with ${s.previousPeriod.label}.`);if(s.customers[0])highlights.push(`Top trading client: ${s.customers[0].customer}, contributing ${s.customers[0].contribution.toFixed(1)}% of awarded PO value.`);}
  if(key==='tender')highlights.push(`Tender win rate: ${s.kpis.winrate}% (awarded ÷ submitted); ${s.kpis.evaluation} tenders are in evaluation.`);
  if(key==='supplierPO')highlights.push(`${s.kpis.overdue} overdue supplier POs require follow-up as of ${s.asOf} (UTC).`);
  if(key==='customerPO')highlights.push(`${s.kpis.totalMinor==null?'Recorded Customer PO value is unavailable':money(s.kpis.totalMinor/100)+' provisional Customer PO value recorded'}; ${s.kpis.review} PO groups require review.`);
  if(key==='sourcingQuotation'){highlights.push(`RFx: ${s.kpis.submitted} submitted (${s.kpis.rate.toFixed(1)}%); ${s.kpis.total-s.kpis.submitted} open, including ${s.kpis.overdue} past due as of ${s.asOf} (Malaysia).`);const pic=s.tables[0].rows[0];if(pic&&pic[1]/s.kpis.total>.5)highlights.push(`${pic[0]} carries ${(pic[1]/s.kpis.total*100).toFixed(1)}% of RFx workload in this selection.`);}
 }
 const headlines={trading:['value','count','winrate'],tender:['total','submitted','winrate'],supplierPO:['total','fully','overdue'],customerPO:['total','totalMinor','review'],sourcingQuotation:['total','rate','overdue']};
 const executiveCards=selectedSections.flatMap(key=>sections[key].empty?[]:sections[key].kpiCards.filter(c=>headlines[key].includes(c.key)).map(c=>({...c,source:key,sourceLabel:sectionLabels[key]})));
 let executive=null;try{executive=require('./reports-executive-model')(p,sections,sources,{previous,selected});}catch(error){console.error('Executive summary could not be built:',error.message);}
 return {...tradingData,schemaVersion:5,executive,source:'multi',title:`LENOG ${typeName(p.type)} Management Report — ${p.label}`,period:p,selectedSections,sections,summary,highlights,executiveCards,empty:Object.values(sections).every(s=>s.empty)};
}
Object.assign(module.exports,{sectionLabels,sectionSelection,buildMulti});

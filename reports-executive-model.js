'use strict';
// Executive answers for the CEO/CCO report: is sales improving, are there new
// customers, and is the team keeping up with the workload. Everything here is
// derived from the same section data the analytics screens use and is stored
// in the report snapshot, so saved reports never change after generation.
const trading=require('./public/trading-performance-model');
const sourcing=require('./public/sourcing-quotation-model');

const money=v=>'RM '+Number(v||0).toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
const pct=v=>Math.abs(v).toFixed(1)+'%';
// "ABC SDN. BHD." and "abc sdn bhd" are the same customer.
function customerKey(name){
 return String(name??'').normalize('NFKC').toUpperCase().replace(/[.,]/g,' ').replace(/\bS\s*\/\s*B\b/g,'SDN BHD').replace(/\bSDN\s*BHD\b/g,'SDN BHD').replace(/\(\s*(?:USD|MYR|RM|SGD|EUR|GBP)\s*\)\s*$/,'').replace(/\s+/g,' ').trim();
}
function wonDate(d){
 if(!trading.isConfirmedWon(d))return null;
 const date=trading.businessDate(trading.isLegacyRecord(d)?d.createdDate:d.poDate);if(date)return date;
 if(!trading.isLegacyRecord(d))return null;
 const m=trading.monthOrder.indexOf(d.month)+1,y=trading.tradingDealYear(d);
 return m&&Number.isInteger(y)?y+'-'+String(m).padStart(2,'0')+'-01':null;
}
function verdict(tone,label){return {tone,label};}

function sales(section,records,p,ctx){
 if(!section||section.empty&&!records)return null;
 const current=section.kpis.value,prevValue=section.comparison.find(c=>c.metric==='value')?.previous??0;
 // Average of the six periods before this one (same period length).
 let cursor=ctx.previous(p);const history=[];
 for(let i=0;i<6;i++){history.unshift({label:cursor.label,value:trading.tradingKpis(ctx.selected(records,cursor)).value});cursor=ctx.previous(cursor);}
 const average=history.reduce((s,h)=>s+h.value,0)/history.length;
 const vsPrev=prevValue>0?(current-prevValue)/prevValue*100:null,vsAvg=average>0?(current-average)/average*100:null;
 const up=x=>x!=null&&x>5,down=x=>x!=null&&x<-5;
 const v=up(vsPrev)&&!down(vsAvg)||up(vsAvg)&&!down(vsPrev)?verdict('green','Improving'):down(vsPrev)&&!up(vsAvg)||down(vsAvg)&&!up(vsPrev)?verdict('red','Declining'):verdict('amber','Flat / mixed');
 const parts=[];
 parts.push(vsPrev==null?'no sales last period to compare':`${vsPrev>=0?'up':'down'} ${pct(vsPrev)} on ${section.previousPeriod.label} (${money(prevValue)})`);
 const unit=p.type==='weekly'?'week':'period';
 parts.push(vsAvg==null?`no 6-${unit} average available`:`${vsAvg>=0?'above':'below'} the 6-${unit} average of ${money(average)} by ${pct(vsAvg)}`);
 return {...v,value:current,previous:prevValue,average,vsPrevious:vsPrev,vsAverage:vsAvg,won:section.statusSummary?.won??section.kpis.count,lost:section.statusSummary?.lost??0,
  headline:`${money(current)} from ${section.kpis.count} won quote${section.kpis.count===1?'':'s'}`,
  detail:parts.join('; ')+'.',
  spark:[...history,{label:p.label,value:current}]};
}

function newCustomers(records,p,rfx){
 const result={tone:'amber',label:'None this period',customers:[],rfxCustomers:[],total:0};
 if(records){
  const scope=trading.filterTradingRecords(records,{entity:p.entity}),first=new Map();
  for(const d of scope){const date=wonDate(d),key=customerKey(d.client);if(!date||!key)continue;if(!first.has(key)||date<first.get(key))first.set(key,date);}
  const inPeriod=new Map();
  for(const d of trading.filterTradingRecords(records,{entity:p.entity,from:p.start,to:p.end,includeMonthOnly:p.type==='monthly'})){
   if(!trading.isConfirmedWon(d))continue;const key=customerKey(d.client),f=first.get(key);if(!key||!f||f<p.start||f>p.end)continue;
   if(!inPeriod.has(key))inPeriod.set(key,{name:String(d.client).trim(),value:0,count:0,firstWon:f,entities:new Set()});
   const c=inPeriod.get(key);c.value+=trading.tradingAwardValue(d)*1e6;c.count++;c.entities.add(String(d.entity||'').toUpperCase());
  }
  result.customers=[...inPeriod.values()].map(c=>({name:c.name,value:+c.value.toFixed(2),count:c.count,firstWon:c.firstWon,entities:[...c.entities].filter(Boolean).sort().join(', ')})).sort((a,b)=>b.value-a.value||a.name.localeCompare(b.name));
  result.total=+result.customers.reduce((s,c)=>s+c.value,0).toFixed(2);
 }
 if(rfx&&p.entity==='all'){
  const first=new Map();for(const r of rfx){const key=customerKey(r.customer);if(!key||!r.created_date)continue;if(!first.has(key)||r.created_date<first.get(key).date)first.set(key,{date:r.created_date,name:String(r.customer).trim()});}
  const counts=new Map();for(const r of rfx){const key=customerKey(r.customer),f=first.get(key);if(!f||f.date<p.start||f.date>p.end||!r.created_date||r.created_date<p.start||r.created_date>p.end)continue;counts.set(key,{name:f.name,count:(counts.get(key)?.count||0)+1});}
  result.rfxCustomers=[...counts.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name));
  // With no earlier RFx history every customer would look new; say so instead.
  const earliest=rfx.reduce((m,r)=>r.created_date&&(!m||r.created_date<m)?r.created_date:m,null);
  if(!earliest||earliest>=p.start){result.rfxHistoryStarts=earliest;result.rfxCustomers=[];}
 }
 const n=result.customers.length,m=result.rfxCustomers.length;
 if(n){result.tone='green';result.label=n+' new customer'+(n===1?'':'s');}else if(m){result.tone='amber';result.label='No new wins yet';}
 result.headline=n?`${n} first-time customer${n===1?'':'s'} won, worth ${money(result.total)}`:'No first-time customers won this period';
 result.detail=(n?'Largest: '+result.customers.slice(0,3).map(c=>c.name).join(', ')+'. ':'')+(rfx&&p.entity==='all'?(result.rfxHistoryStarts!==undefined?'Quote-request records start in this period, so first-time requests can be compared from the next period.':`${m} customer${m===1?'':'s'} asked us to quote for the first time.`):'First-time quote requests are only available for All Entities.');
 return result;
}

function workload(section,rfx,p,ctx){
 if(!section||section.unavailable||!rfx)return null;
 const asOf=section.asOf,rows=sourcing.select(rfx,{from:p.start,to:p.end}),prevP=ctx.previous(p),prevRows=sourcing.select(rfx,{from:prevP.start,to:prevP.end});
 const now=sourcing.groups(rows,'pic',asOf),before=new Map(sourcing.groups(prevRows,'pic',asOf).map(g=>[g.label,g]));
 const total=rows.length,people=now.filter(g=>g.value).length||now.length;
 const persons=now.map(g=>{const prev=before.get(g.label),share=total?g.total/total*100:0,flags=[];
  if(share>50)flags.push('Handles more than half of all RFx');
  if(prev&&g.overdue>prev.overdue)flags.push('Past due rising');
  if(!g.value&&g.total>g.submitted)flags.push('No person assigned');
  return {name:g.label,total:g.total,share:+share.toFixed(1),submitted:g.submitted,open:g.total-g.submitted,overdue:g.overdue,previousTotal:prev?.total||0,previousOverdue:prev?.overdue||0,flags};});
 const overdue=section.kpis?.overdue||0,prevOverdue=sourcing.summary(prevRows,asOf).overdue,top=persons[0];
 const perPerson=people?total/people:0,prevPeople=[...before.values()].filter(g=>g.value).length||before.size,prevPerPerson=prevPeople?prevRows.length/prevPeople:0;
 const red=persons.some(x=>x.share>50)||total&&overdue/total>.5,amber=overdue>0||persons.some(x=>x.flags.length);
 const v=!total?verdict('amber','No RFx this period'):red?verdict('red','Team is stretched'):amber?verdict('amber','Watch'):verdict('green','Keeping up');
 return {...v,total,people,perPerson:+perPerson.toFixed(1),previousTotal:prevRows.length,previousPerPerson:+prevPerPerson.toFixed(1),overdue,previousOverdue:prevOverdue,asOf,persons,
  topShare:top?top.share:0,
  headline:total?`${total} RFx shared by ${people} ${people===1?'person':'people'} (about ${Math.round(perPerson)} each)`:'No RFx received this period',
  hasHistory:rfx.some(r=>r.created_date&&r.created_date<p.start),
  detail:total?`${overdue} past due (${(overdue/total*100).toFixed(0)}%). `+(rfx.some(r=>r.created_date&&r.created_date<p.start)?`Last period: ${prevRows.length} RFx, about ${Math.round(prevPerPerson)} each.`:'No earlier RFx records to compare with.')+(top?` Busiest: ${top.name} with ${top.share.toFixed(0)}% of the work.`:''):'',
  note:'The CRM has no headcount data; workload counts RFx per person in charge.'};
}

function tenderLine(section){
 if(!section||section.empty)return section?{text:'No tenders closed in this period.',submitted:0,awarded:0,evaluation:0}:null;
 const k=section.kpis,result=k.awarded?`${k.awarded} awarded (win rate ${k.winrate}%)`:k.submitted?'no awards yet':'none submitted';
 return {submitted:k.submitted,awarded:k.awarded,evaluation:k.evaluation,total:k.total,text:`${k.total} tender${k.total===1?'':'s'} closed: ${k.submitted} submitted, ${result}, ${k.evaluation} still in evaluation.`};
}

function followUps(e){
 const out=[];
 if(e.sales?.tone==='red')out.push(`Sales are below last period and the recent average — review the open quotation pipeline with the sales team.`);
 if(e.workload?.overdue>0){const busiest=[...e.workload.persons].sort((a,b)=>b.overdue-a.overdue)[0];out.push(`Clear the ${e.workload.overdue} past-due RFx${busiest?.overdue?` — ${busiest.name} has the most (${busiest.overdue})`:''}, or confirm which were already submitted.`);}
 const heavy=e.workload?.persons.find(x=>x.share>50);if(heavy)out.push(`Rebalance RFx: ${heavy.name} handles ${heavy.share.toFixed(0)}% of the work.`);
 if(e.newCustomers?.customers.length)out.push(`Confirm an account owner for the new customer${e.newCustomers.customers.length===1?'':'s'}: ${e.newCustomers.customers.slice(0,3).map(c=>c.name).join(', ')}.`);
 else if(e.newCustomers?.rfxCustomers.length)out.push(`Follow up the ${e.newCustomers.rfxCustomers.length} first-time quote request${e.newCustomers.rfxCustomers.length===1?'':'s'} to turn them into customers.`);
 if(e.tender?.evaluation>0)out.push(`Chase results for the ${e.tender.evaluation} tender${e.tender.evaluation===1?'':'s'} in evaluation.`);
 if(e.sales?.tone==='green'&&out.length<2)out.push('Sales improved — note what drove the increase so it can be repeated.');
 return out.slice(0,4);
}

function sectionStories(sections,e){
 const stories={};
 const t=sections.trading;if(t&&!t.empty)stories.trading={did:`${money(t.kpis.value)} won from ${t.statusSummary.won} quote${t.statusSummary.won===1?'':'s'}; ${t.statusSummary.lost} lost (win rate ${t.statusSummary.winrate}%).`,vsLast:e.sales?.detail?e.sales.detail[0].toUpperCase()+e.sales.detail.slice(1):'',attention:[...(e.sales?.tone==='red'?['Sales are declining against both comparisons.']:[]),...(e.newCustomers?.customers.length?[]:['No first-time customers were won.']),'Margin figures are provisional estimates, not verified profit.']};
 const d=sections.tender;if(d&&!d.empty){const c=d.comparison.find(c=>c.metric==='total');stories.tender={did:e.tender.text,vsLast:`${c.previous} tender${c.previous===1?'':'s'} closed last period (${d.previousPeriod.label}).`,attention:[...(d.kpis.evaluation?[`${d.kpis.evaluation} awaiting results.`]:[]),...(d.kpis.inPrep?[`${d.kpis.inPrep} still in preparation.`]:[]),...(!d.kpis.awarded&&d.kpis.submitted?['No awards yet — win rate cannot be judged until results come in.']:[])]};}
 const s=sections.sourcingQuotation,w=e.workload;if(s&&!s.empty&&w)stories.sourcingQuotation={did:`${s.kpis.total} RFx received; ${s.kpis.submitted} submitted (${s.kpis.rate.toFixed(0)}%).`,vsLast:w.hasHistory?`Last period: ${w.previousTotal} RFx (about ${Math.round(w.previousPerPerson)} per person) vs about ${Math.round(w.perPerson)} per person now.`:'RFx records start in this period, so there is no earlier period to compare with yet.',attention:[...(w.overdue?[`${w.overdue} RFx past their due date and not marked submitted.`]:[]),...w.persons.flatMap(x=>x.flags.map(f=>`${x.name}: ${f.toLowerCase()}.`))]};
 return stories;
}

module.exports=function executive(p,sections,sources,ctx){
 const tradingRecords=sources.trading?.records,rfx=sources.sourcingQuotation?.records;
 const e={sales:sections.trading&&!sections.trading.unavailable?sales(sections.trading,tradingRecords||[],p,ctx):null,
  newCustomers:sections.trading&&!sections.trading.unavailable?newCustomers(tradingRecords||[],p,sections.sourcingQuotation?rfx:null):null,
  workload:sections.sourcingQuotation?workload(sections.sourcingQuotation,rfx,p,ctx):null,
  tender:tenderLine(sections.tender)};
 e.followUps=followUps(e);e.sections=sectionStories(sections,e);
 e.notes=['Sales = awarded value of won quotes dated by Customer PO Date, the same figure as the Trading Performance screen.','New customer = a customer whose first-ever won quote in the CRM falls in this period (names are matched ignoring dots, commas and spacing).','Workload = RFx received in the period per person in charge. Past due = due date passed and not marked submitted, checked on the report date.','Full methodology and all supporting tables are in the Excel download.'];
 return e;
};
module.exports.customerKey=customerKey;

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
function selected(records,p){return records.filter(d=>{
  if(p.entity!=='all'&&d.entity!==p.entity)return false;
  if(d.createdDate){const date=String(d.createdDate).slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(date)&&date>=p.start&&date<=p.end;}
  // Trading Performance includes legacy month-only records in 2026. Never guess a half-month.
  return p.type==='monthly'&&trading.tradingDealYear(d)===p.year&&String(d.month).slice(0,3).toLowerCase()===new Date(Date.UTC(p.year,p.month-1,1)).toLocaleDateString('en-US',{month:'short',timeZone:'UTC'}).toLowerCase();
});}
function totals(rows){const t=trading.tradingTotals(rows);return {value:+(t.value*1e6).toFixed(2),count:t.won,average:t.won?+(t.value*1e6/t.won).toFixed(2):0,grossMargin:null,marginPct:null};}
function build(records,input){
  const p=period(input),prev=previous(p),rows=selected(records,p),kpis=totals(rows),prior=totals(selected(records,prev));
  const entityRows=(p.entity==='all'?entities:[p.entity]).map(entity=>{const k=totals(rows.filter(r=>r.entity===entity));return {entity,...k,contribution:kpis.value?k.value/kpis.value*100:0};});
  const customers=trading.computeClients(rows).slice(0,5).map((c,i)=>({rank:i+1,customer:c.client||'Unspecified customer',value:+(c.value*1e6).toFixed(2),count:c.count,contribution:c.pct}));
  let cursor=p;const trend=[];for(let i=0;i<6;i++){trend.unshift({period:cursor,...totals(selected(records,cursor))});cursor=previous(cursor);}
  const comparison=['value','count','grossMargin','marginPct'].map(metric=>{const current=kpis[metric],previous=prior[metric],variance=current==null||previous==null?null:current-previous;return {metric,current,previous,variance,variancePct:variance==null||previous===0?null:variance/Math.abs(previous)*100};});
  const active=entityRows.filter(r=>r.value>0).sort((a,b)=>b.value-a.value);
  const summary=`During ${p.label}, total trading value was ${money(kpis.value)} across ${kpis.count} won deal${kpis.count===1?'':'s'}.`+(active.length?' '+active.map(r=>`${r.entity.toUpperCase()} contributed ${r.contribution.toFixed(1)}% of total awarded PO value`).join('; ')+'.':' No awarded PO value was recorded for this selection.')+' Gross margin and margin % are unavailable in the Trading Performance source.';
  return {schemaVersion:1,source:'trading',sourceLabel:'Trading Performance',period:p,previousPeriod:prev,kpis,entities:entityRows,comparison,trend,customers,summary,notes:['Reporting uses Created Date, awarded PO amounts and won-deal counts, matching Trading Performance. Counts represent won quote records, not deduplicated Customer PO references.','Gross margin and margin % are unavailable; no other analytics source is connected.',p.type==='biweekly'?'Month-only legacy records are excluded because their half-month cannot be established.':'Month-only legacy records follow the Trading Performance year and month.']};
}
module.exports={period,previous,selected,totals,build};

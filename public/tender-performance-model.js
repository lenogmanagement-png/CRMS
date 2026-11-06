(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.TenderPerformance=factory();})(globalThis,function(){
 'use strict';
 function date(row){
  let value=String(row.closeDate||row.close||'').trim(),m=value.match(/^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/);
  if(m){const month=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2].toLowerCase())+1;value=`${m[3]}-${String(month).padStart(2,'0')}-${m[1].padStart(2,'0')}`;}
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const d=new Date(value+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===value?value:null;
 }
 function filter(rows,f={}){return rows.filter(t=>(!f.entity||f.entity==='all'||t.eid===f.entity)&&(!f.from||date(t)&&date(t)>=f.from)&&(!f.to||date(t)&&date(t)<=f.to));}
 function summarize(tens){
  const total=tens.length,submitted=tens.filter(t=>t.submissionStatus==='Submitted').length,awarded=tens.filter(t=>t.itbStatus==='Awarded').length;
  return {total,submitted,awarded,evaluation:tens.filter(t=>t.itbStatus==='Evaluation').length,active:tens.filter(t=>t.itbStatus==='Active').length,closed:tens.filter(t=>t.itbStatus==='Closed').length,cancelled:tens.filter(t=>t.itbStatus==='Cancelled').length,inPrep:tens.filter(t=>t.submissionStatus==='In preparation').length,withdrawn:tens.filter(t=>t.submissionStatus==='Withdrawn').length,noBid:tens.filter(t=>t.bid==='No bid'||t.submissionStatus==='Withdrawn').length,winrate:submitted>0?Math.round(awarded/submitted*100):0};
 }
 return {date,filter,summarize};
});

(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.SourcingQuotation=factory();})(typeof window==='undefined'?globalThis:window,function(){
'use strict';
const fields=['quotation_no','rfx_type','categories','brands','reference_no','title','customer','created_date','due_date','pic','status'];
const labels=['Quotation No','Type','Categories','Brands','Reference No','Title','Customer','Created Date','Due Date','PIC','Status'];
const statuses=['Submitted','In Progress','Not Submitted','Pending'];
const views={
 submission:{label:'Quotation Submission Performance',statuses,fields,labels,done:'submitted',incomplete:'notSubmitted',rate:'Submission Rate',statusLabel:'Quotation Status',trendBasis:'created_date'},
 sourcing:{label:'Sourcing Performance',statuses:['Completed','In Progress','Not Completed'],fields:[...fields,'completed_date'],labels:[...labels,'Completed Date'],done:'completed',incomplete:'notCompleted',rate:'Sourcing Completion Rate',statusLabel:'Sourcing Status',trendBasis:'completed_date'}
};
const viewOf=name=>views[name==='sourcing'?'sourcing':'submission'];
const dateBasis=(name,basis)=>basis==='due_date'||(name==='sourcing'&&basis==='completed_date')?basis:'created_date';
const isOpen=(row,name)=>row.status!==viewOf(name).statuses[0];
const colors=['#20834b','#d99b21','#cc5050','#84948e'];
const entities=['lsb','lsk','sp'];
// Missing ownership stays isolated from every named company, including on re-import.
const entityOf=r=>entities.includes(r.entity)?r.entity:'unassigned';
const entityLabel=r=>entityOf(r)==='unassigned'?'Unassigned':r.entity.toUpperCase();
const key=r=>entityOf(r)+':'+r.quotation_no.trim().toLowerCase();
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function days(date,now=today()){return date?Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(now+'T00:00:00Z'))/86400000):null;}
function select(records,f={}){const basis=dateBasis(f.view,f.basis),fields=viewOf(f.view).fields;return records.filter(r=>{
 if(f.entity&&f.entity!=='all'&&entityOf(r)!==f.entity)return false;
 const d=r[basis];if(f.year&&(!d||d.slice(0,4)!==f.year))return false;if(f.month&&(!d||d.slice(5,7)!==f.month))return false;
 if(f.from&&(!d||d<f.from))return false;if(f.to&&(!d||d>f.to))return false;
 for(const field of ['customer','pic','rfx_type','status','categories'])if(f[field]&&r[field]!== (f[field]==='__blank__'?'':f[field]))return false;
 return !f.search||fields.some(k=>(String(r[k]??'').toLowerCase().includes(f.search.toLowerCase())||(k.endsWith('_date')&&displayDate(r[k]).includes(f.search))));
 });}
function summary(rows,now=today(),view){
 const spec=viewOf(view),count=s=>rows.filter(r=>r.status===s).length,open=rows.filter(r=>isOpen(r,view)),done=count(spec.statuses[0]);
 return {total:rows.length,[spec.done]:done,progress:count('In Progress'),[spec.incomplete]:count(spec.statuses[2]),pending:count('Pending'),rate:rows.length?done/rows.length*100:0,rfq:rows.filter(r=>r.rfx_type==='RFQ').length,punchout:rows.filter(r=>r.rfx_type==='Punchout').length,overdue:open.filter(r=>days(r.due_date,now)<0&&r.due_date).length,today:open.filter(r=>days(r.due_date,now)===0).length,three:open.filter(r=>days(r.due_date,now)>0&&days(r.due_date,now)<=3).length,seven:open.filter(r=>days(r.due_date,now)>0&&days(r.due_date,now)<=7).length,undated:open.filter(r=>!r.due_date).length};
}
function groups(rows,field,now,view){const map=new Map();for(const r of rows){if(!map.has(r[field]))map.set(r[field],[]);map.get(r[field]).push(r);}return [...map].map(([value,items])=>{return {value,label:value||(field==='pic'?'Unassigned':'Unspecified'),rows:items,...summary(items,now,view)};}).sort((a,b)=>b.total-a.total||a.label.localeCompare(b.label));}
function trend(rows,period='daily',view){
 const basis=viewOf(view).trendBasis,buckets=new Map();for(const r of rows){if(!r[basis]||(basis==='completed_date'&&isOpen(r,view)))continue;let bucket=r[basis];
 if(period==='monthly')bucket=bucket.slice(0,7);else if(period==='weekly'){const d=new Date(bucket+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));bucket=d.toISOString().slice(0,10);}
 const b=buckets.get(bucket)||{label:bucket,RFQ:0,Punchout:0};b[r.rfx_type]++;buckets.set(bucket,b);
 }return [...buckets.values()].sort((a,b)=>a.label.localeCompare(b.label));
}
function displayDate(s){if(!s)return '—';const [y,m,d]=s.split('-');return d+'/'+m+'/'+y;}
function comparison(sourcingRecords,submissionRecords,filters={}){
 const sourcing=new Map(sourcingRecords.map(r=>[key(r),r]));
 const submission=new Map(submissionRecords.map(r=>[key(r),r]));
 const rows=select([...sourcing.values()],{...filters,view:'sourcing'}).filter(r=>r.status==='Completed').map(r=>{
  const matched=submission.get(key(r)),status=matched?.status;
  return {...r,submission_status:status||'',comparison_status:!matched?'unmatched':status==='Submitted'?'submitted':status==='Not Submitted'?'not_submitted':'other'};
 });
 const count=status=>rows.filter(r=>r.comparison_status===status).length;
 return {rows,completed:rows.length,submitted:count('submitted'),notSubmitted:count('not_submitted'),unmatched:count('unmatched'),other:count('other'),rate:rows.length?count('submitted')/rows.length*100:null};
}
function comparisonBreakdown(rows,asOf=today()){
 const buckets=new Map();
 for(const r of rows){
  if(!r.completed_date)continue;
  const month=r.completed_date.slice(0,7);
  if(!buckets.has(month))buckets.set(month,[]);
  buckets.get(month).push(r);
 }
 const monthly=[...buckets].sort(([a],[b])=>a.localeCompare(b)).map(([month,items])=>{
  const count=s=>items.filter(r=>r.comparison_status===s).length;
  return {month,completed:items.length,submitted:count('submitted'),notSubmitted:count('not_submitted'),unmatched:count('unmatched'),other:count('other'),rate:count('submitted')/items.length*100};
 });
 const bands=['0–7 days','8–14 days','15–30 days','Over 30 days','Missing completion date','Future completion date'];
 const outstanding=rows.filter(r=>r.comparison_status==='not_submitted').map(r=>{
  const ageDays=r.completed_date?-days(r.completed_date,asOf):null;
  const ageBand=bands[ageDays===null?4:ageDays<0?5:ageDays<=7?0:ageDays<=14?1:ageDays<=30?2:3];
  return {...r,ageDays,ageBand,pastDue:!!r.due_date&&days(r.due_date,asOf)<0};
 }).sort((a,b)=>(b.ageDays??-Infinity)-(a.ageDays??-Infinity)||key(a).localeCompare(key(b)));
 return {monthly,undated:rows.filter(r=>!r.completed_date).length,ageing:bands.map(label=>({label,count:outstanding.filter(r=>r.ageBand===label).length})),outstanding};
}
function yearToDateComparison(sourcing,submission,filters={},asOf=today()){
 const year=filters.year||asOf.slice(0,4);
 const through=year<asOf.slice(0,4)?year+'-12-31':asOf;
 const {month,from,to,basis,...rest}=filters;
 return {...comparison(sourcing,submission,{...rest,year,basis:'completed_date',from:year+'-01-01',to:through}),year,through};
}
function picOutstanding(sourcing,submission,filters={},asOf=today()){
 const {pic,...rest}=filters,matched=new Map(submission.map(r=>[key(r),r])),items=[];
 for(const r of select([...new Map(sourcing.map(r=>[key(r),r])).values()],{...rest,view:'sourcing'})){
  const s=matched.get(key(r));
  const category=r.status==='Not Completed'?'not_completed':r.status==='In Progress'?'in_progress':r.status==='Completed'&&!s?'unmatched':r.status==='Completed'&&s.status==='Not Submitted'?'not_submitted':null;
  if(!category)continue;
  const owner=(category==='not_submitted'?s.pic:r.pic)||'';
  if(pic&&owner!==(pic==='__blank__'?'':pic))continue;
  const due=(category==='not_submitted'?s.due_date:r.due_date)||'';
  items.push({...r,category,owner,sourcing_pic:r.pic||'',submission_pic:s?.pic||'',submission_status:s?.status||'',followup_due_date:due,pastDue:!!due&&days(due,asOf)<0});
 }
 const groups=new Map();
 for(const r of items){
  if(!groups.has(r.owner))groups.set(r.owner,{pic:r.owner,not_completed:0,in_progress:0,not_submitted:0,unmatched:0});
  groups.get(r.owner)[r.category]++;
 }
 return {groups:[...groups.values()].sort((a,b)=>a.pic.localeCompare(b.pic)),items};
}
return {fields,labels,statuses,colors,views,viewOf,dateBasis,isOpen,entities,entityLabel,entityOf,key,today,days,select,summary,groups,trend,displayDate,comparison,comparisonBreakdown,yearToDateComparison,picOutstanding};
});

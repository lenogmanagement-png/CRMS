(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.SourcingQuotation=factory();})(typeof window==='undefined'?globalThis:window,function(){
'use strict';
const fields=['quotation_no','rfx_type','categories','brands','reference_no','title','customer','created_date','due_date','pic','status'];
const labels=['Quotation No','Type','Categories','Brands','Reference No','Title','Customer','Created Date','Due Date','PIC','Status'];
const statuses=['Submitted','In Progress','Not Submitted','Pending'];
const colors=['#20834b','#d99b21','#cc5050','#84948e'];
const key=r=>r.quotation_no.trim().toLowerCase();
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function days(date,now=today()){return date?Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(now+'T00:00:00Z'))/86400000):null;}
function select(records,f={}){const basis=f.basis==='due_date'?'due_date':'created_date';return records.filter(r=>{
 const d=r[basis];if(f.year&&(!d||d.slice(0,4)!==f.year))return false;if(f.month&&(!d||d.slice(5,7)!==f.month))return false;
 if(f.from&&(!d||d<f.from))return false;if(f.to&&(!d||d>f.to))return false;
 for(const field of ['customer','pic','rfx_type','status','categories'])if(f[field]&&r[field]!== (f[field]==='__blank__'?'':f[field]))return false;
 return !f.search||fields.some(k=>(String(r[k]??'').toLowerCase().includes(f.search.toLowerCase())||(k.endsWith('_date')&&displayDate(r[k]).includes(f.search))));
 });}
function summary(rows,now=today()){
 const count=s=>rows.filter(r=>r.status===s).length,open=rows.filter(r=>r.status!=='Submitted');
 return {total:rows.length,submitted:count('Submitted'),progress:count('In Progress'),notSubmitted:count('Not Submitted'),pending:count('Pending'),rate:rows.length?count('Submitted')/rows.length*100:0,rfq:rows.filter(r=>r.rfx_type==='RFQ').length,punchout:rows.filter(r=>r.rfx_type==='Punchout').length,overdue:open.filter(r=>days(r.due_date,now)<0&&r.due_date).length,today:open.filter(r=>days(r.due_date,now)===0).length,three:open.filter(r=>days(r.due_date,now)>0&&days(r.due_date,now)<=3).length,seven:open.filter(r=>days(r.due_date,now)>0&&days(r.due_date,now)<=7).length,undated:open.filter(r=>!r.due_date).length};
}
function groups(rows,field,now){const map=new Map();for(const r of rows){if(!map.has(r[field]))map.set(r[field],[]);map.get(r[field]).push(r);}return [...map].map(([value,items])=>{return {value,label:value||(field==='pic'?'Unassigned':'Unspecified'),rows:items,...summary(items,now)};}).sort((a,b)=>b.total-a.total||a.label.localeCompare(b.label));}
function trend(rows,period='daily'){
 const buckets=new Map();for(const r of rows){if(!r.created_date)continue;let bucket=r.created_date;
 if(period==='monthly')bucket=bucket.slice(0,7);else if(period==='weekly'){const d=new Date(bucket+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));bucket=d.toISOString().slice(0,10);}
 const b=buckets.get(bucket)||{label:bucket,RFQ:0,Punchout:0};b[r.rfx_type]++;buckets.set(bucket,b);
 }return [...buckets.values()].sort((a,b)=>a.label.localeCompare(b.label));
}
function displayDate(s){if(!s)return '—';const [y,m,d]=s.split('-');return d+'/'+m+'/'+y;}
return {fields,labels,statuses,colors,key,today,days,select,summary,groups,trend,displayDate};
});

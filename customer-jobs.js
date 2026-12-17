'use strict';
const Excel=require('exceljs'),express=require('express'),crypto=require('node:crypto');
const trading=require('./public/trading-performance-model');
const KEY='lenog_customer_jobs_v1',moduleName='customer_po_performance';
const fields=['job','type','category','brands','order','date','title','client','rfq','pic','due','pr','po','invoice','do','status'];
const headers=['Job No.','Type','Categories','Brands','Customer Order','PO Date','RFQ Title','Client','Customer RFQ No.','PIC','Order Delivery Date','PR','PO','Payment Invoice','DO','Status'];
const {norm}=trading;
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function date(value,line){
 if(value instanceof Date)return value.toISOString().slice(0,10);
 const parts=String(value).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
 const iso=parts?`${parts[3]}-${parts[2].padStart(2,'0')}-${parts[1].padStart(2,'0')}`:String(value).trim();
 if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)||!Number.isFinite(Date.parse(iso))||new Date(iso).toISOString().slice(0,10)!==iso)throw fail(`Row ${line}: check PO Date and Order Delivery Date (DD/MM/YYYY).`);
 return iso;
}
async function parse(buffer,entity){
 if(!['lsb','lsk','sp'].includes(entity))throw fail('Select an entity.');
 const book=new Excel.Workbook();
 try{await book.xlsx.load(buffer);}catch{throw fail('Choose a valid Total PO Receive .xlsx workbook.');}
 const sheet=book.getWorksheet('Total PO Receive')||(book.worksheets.length===1&&book.worksheets[0]);
 if(!sheet||sheet.rowCount>20001||sheet.columnCount>100)throw fail('Select Total PO Receive with up to 20,000 data rows.');
 const head=sheet.getRow(1).values.map(norm);
 const columns=headers.map(h=>{const i=head.indexOf(norm(h));if(i<1||head.lastIndexOf(norm(h))!==i)throw fail(`Missing or repeated ${h} header. Use Total PO Receive.`);return i;});
 const jobs=new Map();let rows=0;
 sheet.eachRow((row,line)=>{
  if(line===1||columns.every(i=>!row.getCell(i).text.trim()))return;
  const j={entity};rows++;
  fields.forEach((field,i)=>{
   const cell=row.getCell(columns[i]);const text=cell.text.trim();
   if(text.length>4000||['formula','sharedFormula','error'].some(k=>cell.value?.[k]!=null))throw fail(`Row ${line}: check ${headers[i]}. Use plain values.`);
   if(['date','due'].includes(field))j[field]=date(cell.value,line);
   else if(i>=11&&i<=14){if(!/^\d+$/.test(text)||Number(text)>1e8)throw fail(`Row ${line}: invalid ${headers[i]} count.`);j[field]=Number(text);}
   else j[field]=text;
  });
  if(!j.job||!j.client||!['COMPLETED','IN PROGRESS'].includes(norm(j.status)))throw fail(`Row ${line}: Job No., Client and Completed or In Progress status required.`);
  j.pic||='Unassigned';j.order||='TBC';j.id=entity+':'+norm(j.job);j.done=norm(j.status)==='COMPLETED';delete j.status;
  const old=jobs.get(j.id);
  if(!old){jobs.set(j.id,{...j,lines:1,mixed:false});return;}
  for(const key of ['order','date','due','client','pic'])if(norm(j[key])!==norm(old[key]))throw fail(`Row ${line}: conflicting ${key} for job ${j.job}. Review before importing.`);
  old.lines++;old.mixed||=old.done!==j.done;old.done&&=j.done;
  for(const field of ['pr','po','invoice','do'])old[field]+=j[field];
 });
 if(!rows)throw fail('No customer jobs found.');
 return {jobs:[...jobs.values()],rows};
}
function reconcile(jobs,deals){
 const latest=new Map(),matches=new Map();
 for(const d of trading.reportingRecords(deals).filter(trading.isConfirmedWon)){
  const q=trading.quoteIdentity(d.no||d.quoteNo),key=JSON.stringify([d.entity,q.base||d.id||latest.size]);
  if(!latest.has(key)||q.revision>latest.get(key).revision)latest.set(key,{d,revision:q.revision});
 }
 for(const {d} of latest.values()){
  const id=d.entity+':'+norm(d.jobNo);
  if(!matches.has(id))matches.set(id,[]);matches.get(id).push(d);
 }
 const sameRef=(a,b)=>!trading.placeholder(a)&&!['TBA','TBD','NULL','—'].includes(norm(a))&&norm(a)===norm(b);
 return jobs.map(j=>{
  const lines=matches.get(j.id)||[];
  // A job's total is reliable only if every current quotation is verified.
  // Never treat a customer RFQ reference as the actual PO number.
  const types=lines.map(d=>sameRef(d.customerPo,j.order)?'order':sameRef(d.customerPo,j.rfq)?'rfq':'review');
  const match=!lines.length?'unmatched':types.includes('review')?(lines.length===1?'review':'conflict'):types.includes('rfq')?'rfq':'order';
  const valid=match==='order'||match==='rfq';
  return {...j,match,amount:valid?lines.reduce((s,d)=>s+Math.round(trading.awardValue(d)*1e8),0):null,
   quotes:lines.map(d=>d.no||d.quoteNo).filter(Boolean)};
 });
}
function install(app,db,admin){
 const base='/api/customer-jobs',view=admin.requirePerm(moduleName,'view'),edit=admin.requirePerm(moduleName);
 const read=()=>JSON.parse(db.prepare('SELECT value FROM kv_store WHERE key=?').get(KEY)?.value||'{"jobs":[],"imports":{},"notes":[]}');
 const save=state=>db.prepare('INSERT INTO kv_store(key,value,updatedAt) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt').run(KEY,JSON.stringify(state),new Date().toISOString());
 const handler=fn=>async(req,res)=>{try{res.set('Cache-Control','no-store').json(await fn(req));}catch(e){if(!e.status)console.error(e);res.status(e.status||500).json({error:e.status?e.message:'Customer job request failed.'});}};
 app.get(base,view,handler(()=>{
  const state=read();let deals=[],available=true;
  try{deals=require('./trading-analytics')(db).records();}catch{available=false;}
  return {...state,jobs:reconcile(state.jobs,deals),available,today:new Date(Date.now()+8*3600000).toISOString().slice(0,10)};
 }));
 // Reparse the same workbook at confirmation; bind preview to the entity's import version.
 app.post(base+'/import',admin.requirePerm('trading_performance'),view,express.raw({type:'application/octet-stream',limit:'5mb'}),handler(async req=>{
  const {entity,confirm}=req.query,{jobs,rows}=await parse(req.body,entity);
  return db.transaction(()=>{
   const state=read(),prior=state.jobs.filter(j=>j.entity===entity),ids=new Set(jobs.map(j=>j.id)),previous=new Set(prior.map(j=>j.id));
   const missing=prior.filter(j=>!ids.has(j.id)).map(j=>({...j,missing:true}));
   const token=crypto.createHash('sha256').update(req.body).update(JSON.stringify([req.user.email,entity,state.imports[entity]])).digest('hex');
   const summary={entity,rows,total:jobs.length,added:jobs.filter(j=>!previous.has(j.id)).length,completed:jobs.filter(j=>j.done).length,missing:missing.length,mixed:jobs.filter(j=>j.mixed).map(j=>j.job)};
   if(confirm===undefined)return {...summary,token};
   if(confirm!==token)throw fail('Workbook or records changed. Preview again.',409);
   state.jobs=[...state.jobs.filter(j=>j.entity!==entity),...jobs,...missing];
   state.imports[entity]={at:new Date().toISOString(),by:req.user.email,rows};save(state);
   admin.log(req.user,'trading_performance','update',`Total PO Receive · ${entity.toUpperCase()} · ${jobs.length} jobs`,summary);
   return {...summary,saved:true};
  }).immediate();
 }));
 app.post(base+'/remarks',view,edit,handler(req=>db.transaction(()=>{
  const {id,text,requestId}=req.body||{};
  if(typeof text!=='string'||!text.trim()||text.length>4000||typeof requestId!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId))throw fail('Enter a valid remark of 1–4,000 characters.');
  const state=read(),job=state.jobs.find(j=>j.id===id),old=state.notes.find(n=>n.requestId===requestId);
  if(old){if(old.id!==id||old.text!==text.trim()||old.email!==req.user.email)throw fail('Request already used.',409);}
  else{
   if(!job||job.done)throw fail('Only outstanding jobs accept remarks. Refresh the dashboard.',409);
   const note={id,text:text.trim(),requestId,email:req.user.email,name:req.user.name||req.user.email,at:new Date().toISOString()};
   state.notes.push(note);save(state);admin.log(req.user,moduleName,'update','Customer job remark added',note);
  }
  return state.notes.filter(n=>n.id===id);
 }).immediate()));
}
module.exports=Object.assign(install,{parse,reconcile,headers,KEY});

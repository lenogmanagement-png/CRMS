'use strict';
const ExcelJS=require('exceljs'),express=require('express'),fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto'),m=require('./public/sourcing-quotation-model');
const KEY='lenog_sourcing_quotation_v1';
const hash=x=>createHash('sha256').update(x).digest('hex');
const norm=x=>String(x??'').trim().toLowerCase().replace(/[^a-z0-9]/g,'');
const completionHeaders=['completeddate','completiondate','completedon','datecompleted','sourcingcompleteddate','sourcingcompletiondate'];
const sourcingStatusHeaders=['sourcingstatus','rfxsourcingstatus','sourcingcompletionstatus'];
const sourcingHeaders={
 quotation_no:['quotationno','quotationnumber','quoteno','quotenumber'],
 rfx_type:['type','rfxtype','quotationtype'],
 categories:['categories','category'],
 brands:['brands','brand'],
 reference_no:['referenceno','referencenumber','refno'],
 title:['title','rfxtitle','rfqtitle','quotationtitle'],
 customer:['customer','customername','client'],
 created_date:['createddate','datecreated','creationdate'],
 due_date:['duedate','deadline','submissionduedate'],
 pic:['pic','sourcingpic','personincharge'],
 status:['status','rfxstatus'],
 completed_date:completionHeaders
};
const requiredFields=['quotation_no','customer','title','rfx_type','status'];
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function date(value,date1904=false){
 if(value===''||value==null)return null;
 let y,mo,d;
 if(value instanceof Date){if(!Number.isFinite(+value))throw fail('Invalid Excel date.');[y,mo,d]=[value.getUTCFullYear(),value.getUTCMonth()+1,value.getUTCDate()];}
 else if(typeof value==='number'){
  if(!Number.isFinite(value)||value<1||value>100000)throw fail('Invalid Excel date serial.');
  return date(new Date(Date.UTC(1899,11,30)+(value+(date1904?1462:0))*86400000));
 }else{
  const s=String(value).trim(),iso=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s),dmy=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if(iso)[y,mo,d]=iso.slice(1).map(Number);else if(dmy)[d,mo,y]=dmy.slice(1).map(Number);else throw fail('Use DD/MM/YYYY or YYYY-MM-DD dates.');
 }
 const dt=new Date(Date.UTC(y,mo-1,d));if(y<1900||y>2199||dt.getUTCFullYear()!==y||dt.getUTCMonth()+1!==mo||dt.getUTCDate()!==d)throw fail('Invalid calendar date.');
 return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
}
function plain(cell){
 const v=cell.value;if(v==null)return '';
 if(cell.isMerged||cell.type===ExcelJS.ValueType.Formula||cell.type===ExcelJS.ValueType.Error)throw fail('Formula, error and merged cells are not accepted. Use plain values.');
 if(v instanceof Date||typeof v==='string')return v;
 if(typeof v==='number'){if(!Number.isFinite(v))throw fail('Invalid number.');return v;}
 if(v.richText)return v.richText.map(t=>t.text).join('');
 throw fail('Use plain text, numbers or dates.');
}
function findTables(workbook,view){
 const {fields,labels}=m.viewOf(view),tables=[];
 let issue='',identified=false;
 for(const sheet of workbook.worksheets){
  const sheetName=norm(sheet.name),submissionSheet=sheetName.includes('submission'),sourcingSheet=sheetName.includes('sourcing');
  for(let n=1;n<=Math.min(sheet.rowCount,20);n++){
   const row=sheet.getRow(n),headers=[];
   row.eachCell((cell,col)=>headers.push({name:norm(cell.text),col}));
   const specificStatus=headers.filter(h=>sourcingStatusHeaders.includes(h.name));
   const matches=fields.map((field,i)=>{
    const names=view==='submission'?[norm(labels[i])]:field==='status'&&specificStatus.length?sourcingStatusHeaders:sourcingHeaders[field];
    return headers.filter(h=>names.includes(h.name));
   });
   if(view==='submission'){
    if(matches.every(hits=>hits.length===1))tables.push({sheet,n,cols:matches.map(hits=>hits[0].col)});
    continue;
   }
   const status=matches[fields.indexOf('status')],completion=matches[fields.indexOf('completed_date')];
   const required=requiredFields.every(field=>matches[fields.indexOf(field)].length===1);
   const evidence=sourcingSheet||specificStatus.length>0||completion.length>0;
   if(!required&&matches.filter(hits=>hits.length).length<2)continue;
   if(submissionSheet&&!specificStatus.length){
    issue||='This is a quotation submission workbook. Select the RFx Sourcing workbook with sourcing statuses. Completed Date is optional for sourcing.';
    continue;
   }
   identified||=evidence;
   if(!required||matches.some(hits=>hits.length>1)){
    if(evidence){
     const duplicate=labels.filter((_,i)=>matches[i].length>1);
     const missing=labels.filter((_,i)=>requiredFields.includes(fields[i])&&!matches[i].length);
     issue=duplicate.length?'The sourcing table has multiple '+duplicate.join(', ')+' columns. Use a single column for each of these fields.'
      :'The sourcing table is missing required fields: '+missing.join(', ')+'.';
    }
    continue;
   }
   let sourcingEvidence=evidence;
   if(!sourcingEvidence){
    // Some exports use generic sheet and column names. Sourcing-only statuses
    // establish the dataset without inferring a status from the file name.
    sheet.getColumn(status[0].col).eachCell((cell,number)=>{
     if(number>n&&['completed','notcompleted'].includes(norm(cell.text)))sourcingEvidence=true;
    });
   }
   if(sourcingEvidence)tables.push({sheet,n,cols:matches.map(hits=>hits[0]?.col||0)});
   else issue||='This table could not be identified as a sourcing export. Select the RFx Sourcing workbook.';
  }
 }
 return {tables,issue,identified};
}
async function parse(buffer,view='submission',entity){
 if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>10*1024*1024)throw fail('Select one .xlsx workbook up to 10 MB.');
 try{const zip=await require('unzipper').Open.buffer(buffer);if(zip.files.length>512||zip.files.reduce((n,f)=>n+f.uncompressedSize,0)>40*1024*1024)throw Error();}catch{throw fail('Invalid or oversized Excel archive (maximum 40 MB expanded).');}
 let workbook;try{workbook=await new ExcelJS.Workbook().xlsx.load(buffer);}catch{throw fail('The file is not a readable .xlsx workbook.');}
 for(const sheet of workbook.worksheets){
  if(sheet.rowCount>20020||sheet.columnCount>256)throw fail('Maximum 20,000 records and 256 columns per worksheet.');
 }
 const sourcing=view!=='submission'?findTables(workbook,'sourcing'):null;
 if(view==='auto'){
  if(sourcing.tables.length&&findTables(workbook,'submission').tables.some(table=>
   !sourcing.tables.some(other=>other.sheet===table.sheet&&other.n===table.n)))throw fail('This workbook contains both reporting datasets. Select a performance view and upload it again.');
  view=sourcing.tables.length||sourcing.identified?'sourcing':'submission';
 }
 const {fields,labels,statuses}=m.viewOf(view);
 const {tables,issue}=view==='sourcing'?sourcing:findTables(workbook,'submission');
 if(tables.length!==1){
  if(!tables.length&&issue)throw fail(issue);
  if(view==='sourcing')throw fail('Expected one identifiable RFx Sourcing table with unique quotation, type, title, customer and sourcing status headers.');
  if(findTables(workbook,'sourcing').tables.length)throw fail('Select Sourcing Performance to preview a sourcing workbook.');
  throw fail('Expected exactly one source table with all '+fields.length+' unique template headers: '+labels.join(', ')+'.');
 }
 const {sheet,n,cols}=tables[0],rows=[],errors=[],warnings=[],seen=new Map();let total=0;
 const entityCols=[];
 sheet.getRow(n).eachCell((cell,i)=>{if(norm(cell.text)==='entity')entityCols.push(i);});
 if(entityCols.length>1)throw fail('Duplicate Entity columns.');
 if(view==='submission'&&(norm(sheet.name).includes('sourcing')||sheet.getRow(n).values.some(value=>[...completionHeaders,...sourcingStatusHeaders].includes(norm(value)))))throw fail('Select Sourcing Performance to preview a sourcing workbook.');
 sheet.eachRow((row,rowNumber)=>{
  if(rowNumber<=n||cols.every(c=>!c||row.getCell(c).value==null||row.getCell(c).value===''))return;
  total++;if(total>20000)throw fail('Maximum 20,000 quotation records.');
  try{
   if(entity&&entityCols.length){
    const value=String(plain(row.getCell(entityCols[0]))??'').trim().toLowerCase();
    if(value&&value!==entity)throw fail('Entity differs from the selected company. Upload one entity at a time.');
   }
   const raw={},record=entity?{entity}:{};fields.forEach((field,i)=>{if(!cols[i]){record[field]=field.endsWith('_date')?null:'';return;}const value=plain(row.getCell(cols[i]));if(!field.endsWith('_date')&&value instanceof Date)throw fail(labels[i]+' must be text, not a date.');if(['quotation_no','reference_no'].includes(field)&&typeof value==='number'&&!Number.isSafeInteger(value))throw fail(labels[i]+' must be text or a safe whole number.');if(typeof value==='string'&&value.length>20000)throw fail(labels[i]+' exceeds 20,000 characters.');raw[field]=value instanceof Date?value.toISOString():String(value);record[field]=field.endsWith('_date')?date(value,workbook.properties.date1904):String(value);});
   for(const field of requiredFields)if(!record[field].trim())throw fail(labels[fields.indexOf(field)]+' is required.');
   if(record.quotation_no.length>250)throw fail('Quotation No exceeds 250 characters.');
   record.rfx_type=['RFQ','Punchout'].find(s=>s.toLowerCase()===record.rfx_type.trim().toLowerCase());if(!record.rfx_type)throw fail('Type must be RFQ or Punchout.');
   record.status=statuses.find(s=>s.toLowerCase()===record.status.trim().toLowerCase());if(!record.status)throw fail('Status must be one of: '+statuses.join(', ')+'.');
   for(const field of ['categories','brands','pic'])if(!record[field].trim())record[field]='';
   const k=m.key(record);if(seen.has(k)){const first=seen.get(k);if(!errors.some(e=>e.row===first))errors.push({row:first,message:'Duplicate Quotation No: '+record.quotation_no});throw fail('Duplicate Quotation No: '+record.quotation_no+' (first at row '+first+').');}seen.set(k,rowNumber);
   const notices=[];if(!record.pic)notices.push('PIC is unassigned.');if(!record.created_date)notices.push('Created Date missing; excluded from date-based trends.');if(!record.due_date)notices.push('Due Date missing; deadline cannot be calculated.');if(record.created_date&&record.due_date&&record.due_date<record.created_date)notices.push('Due Date is earlier than Created Date.');
   if(view==='sourcing'&&record.status==='Completed'&&!record.completed_date)notices.push('Completed Date missing in workbook. A completion trend requires a stored date.');
   if(notices.length)warnings.push(...notices.map(message=>({row:rowNumber,quotation_no:record.quotation_no,message})));
   rows.push({row:rowNumber,record,raw,warnings:notices});
  }catch(e){errors.push({row:rowNumber,message:e.message});}
 });
 if(!total)throw fail('The source table has no quotation records.');
 const refs=new Map();for(const r of rows){if(r.record.reference_no){const ref=r.record.reference_no.trim();if(refs.has(ref))warnings.push({row:r.row,quotation_no:r.record.quotation_no,message:'Reference No also occurs at row '+refs.get(ref)+'. Kept as a separate quotation.'});else refs.set(ref,r.row);}}
 return {sheet:sheet.name,entity,view,total,rows,errors,warnings};
}
function read(db){const row=db.prepare('SELECT value FROM kv_store WHERE key=?').get(KEY);return row?JSON.parse(row.value):{version:0,records:[],imports:[]};}
const recordField=view=>view==='sourcing'?'sourcingRecords':'records';
function requestedView(value){
 if(value==null||value==='submission')return 'submission';
 if(value==='sourcing')return value;
 throw fail('Invalid performance view.');
}
function compare(parsed,state){
 const current=(state[recordField(parsed.view)]||[]).filter(r=>m.entityOf(r)===m.entityOf(parsed)),fields=m.viewOf(parsed.view).fields;
 const existing=new Map(current.map(r=>[m.key(r),r])),bad=new Set(parsed.errors.map(e=>e.row));
 const rows=parsed.rows.filter(r=>!bad.has(r.row)).map(r=>{
  const before=existing.get(m.key(r.record));
  const record=parsed.view==='sourcing'&&before
   ?{entity:parsed.entity,...Object.fromEntries(fields.map(field=>[field,Object.hasOwn(r.raw,field)?r.record[field]:before[field]??r.record[field]]))}
   :r.record;
  const changed=fields.filter(f=>before&&before[f]!==record[f]);
  return {...r,record,before:before||null,changed,action:!before?'new':changed.length?'updated':'unchanged'};
 });
 const incoming=new Set(parsed.rows.map(p=>m.key(p.record)));
 const summary={total:parsed.total,new:rows.filter(r=>r.action==='new').length,updated:rows.filter(r=>r.action==='updated').length,unchanged:rows.filter(r=>r.action==='unchanged').length,invalid:bad.size,warnings:parsed.warnings.length,retained:current.filter(r=>!incoming.has(m.key(r))).length};
 return {rows,summary};
}
// One collection in the existing SQLite store keeps the production schema identity
// unchanged. The existing persistence middleware durably snapshots this collection.
function commit(db,parsed,filename,user,expectedVersion,admin,fileHash){
 return db.transaction(()=>{
  const state=read(db);if(state.version!==expectedVersion)throw fail('RFx data changed since preview. Preview the workbook again.',409);
  if(parsed.errors.length)throw fail('Resolve all invalid rows before importing.');
  const field=recordField(parsed.view);
  const {rows,summary}=compare(parsed,state),id=randomUUID(),now=new Date().toISOString(),records=new Map((state[field]||[]).map(r=>[m.key(r),r]));
  const changes=[];for(const r of rows){if(r.action==='unchanged')continue;
   const after={...r.record,raw:r.raw,qualityWarnings:r.warnings,importId:id,updatedAt:now};records.set(m.key(after),after);changes.push({quotation_no:after.quotation_no,before:r.before,after,fields:r.changed});
  }
  const history={id,filename,entity:parsed.entity,view:parsed.view,uploadedBy:user.email,uploadedAt:now,summary,status:'Completed',sha256:fileHash,changes};
  state[field]=[...records.values()];state.imports.push(history);state.version++;
  db.prepare('INSERT INTO kv_store(key,value,updatedAt) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt').run(KEY,JSON.stringify(state),now);
  if(admin)admin.log(user,'sourcing_quotation_performance','import',m.entityLabel(parsed)+' · Sourcing & Quotation Excel import: '+filename,{id,summary,entity:parsed.entity});
  return {id,summary,entity:parsed.entity};
 })();
}
function referenceFile(){const dir=path.join(__dirname,'reference_files/sourcing_quotation'),exact='Executive_Dashboard_Total_RFx_Submission_2026-11-11_153403.xlsx';if(fs.existsSync(path.join(dir,exact)))return path.join(dir,exact);const files=fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>/\.xlsx$/i.test(f)&&!f.startsWith('~$')):[];if(files.length!==1)throw fail('Reference workbook is unavailable or ambiguous. Browse an updated template workbook.',404);return path.join(dir,files[0]);}
module.exports=function install(app,db,admin){
 const base='/api/sourcing-quotation',view=admin.requirePerm('sourcing_quotation_performance','view'),edit=admin.requirePerm('sourcing_quotation_performance'),pending=new Map();let parsing=0;
 app.use(base,(req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
 const history=s=>s.imports.map(({changes,...r})=>({...r,changeCount:changes.length})).reverse();
 app.get(base,view,(req,res)=>{
  const s=read(db);
  res.json({records:s.records,sourcingRecords:s.sourcingRecords||[],sourcingRemarks:s.sourcingRemarks||[],version:s.version,today:m.today(),imports:history(s).slice(0,100)});
 });
 // Keep notes in the protected collection, outside Excel rows and import history.
 // Imports re-read this state in their transaction, so notes don't invalidate previews.
 app.post(base+'/remarks',view,edit,(req,res)=>{
  const body=req.body||{}, {quotation_no,note,requestId}=body;
  if(![...m.entities,'unassigned'].includes(body.entity)||Object.keys(body).some(k=>!['entity','quotation_no','note','requestId'].includes(k))||
     typeof quotation_no!=='string'||!quotation_no.trim()||quotation_no.length>250||
     typeof requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId))
   throw fail('Invalid quotation or remark request.');
  if(typeof note!=='string'||!note.trim()||note.length>4000)throw fail('Enter a remark of 1 to 4,000 characters.');
  const result=db.transaction(()=>{
   const state=read(db),key=m.key(body);
   const row=state.sourcingRecords?.find(r=>m.key(r)===key);
   if(!row)throw fail('Sourcing quotation not found.',404);
   const entries=state.sourcingRemarks??=[];
   const prior=entries.find(n=>n.id===requestId);
   if(prior){
    if(m.key(prior)!==key||prior.updatedBy!==req.user.email||prior.note!==note.trim())
     throw fail('This remark request was already used.',409);
   }else{
    if(row.status!=='Not Completed')throw fail('Only Not Completed sourcing tasks accept remarks. Refresh to see the current status.',409);
    const updatedAt=new Date().toISOString();
    const entry={id:requestId,entity:m.entityOf(row),quotation_no:row.quotation_no,note:note.trim(),updatedBy:req.user.email,updatedName:req.user.name||req.user.email,updatedAt};
    entries.push(entry);
    db.prepare('UPDATE kv_store SET value=?,updatedAt=? WHERE key=?').run(JSON.stringify(state),updatedAt,KEY);
    admin.log(req.user,'sourcing_quotation_performance','update','Sourcing remark added',entry);
   }
   return {remarks:entries.filter(n=>m.key(n)===key),status:row.status};
  }).immediate();
  res.json(result);
 });
 app.get(base+'/imports/:id',view,(req,res)=>{const r=read(db).imports.find(h=>h.id===req.params.id);if(!r)return res.status(404).json({error:'Import not found.'});res.json(r);});
 async function preview(req,res,reference=false){
  for(const [t,p]of pending)if(p.expires<Date.now())pending.delete(t);
  if(parsing>=2||pending.size>=20)return res.status(429).json({error:'Too many pending imports. Close a preview or try again shortly.'});
  parsing++;
  try{
   let filename,buffer;if(reference){const file=referenceFile();filename=path.basename(file);buffer=await fs.promises.readFile(file);}else{try{filename=decodeURIComponent(req.get('X-Filename')||'').split(/[\\/]/).pop().slice(0,250);}catch{throw fail('Invalid filename.');}buffer=req.body;}
   if(!/\.xlsx$/i.test(filename))throw fail('Only .xlsx Excel files are supported (maximum 10 MB).');
   const dataset=!reference&&req.query.view==null?'auto':requestedView(req.query.view);
   if(reference&&dataset==='sourcing')throw fail('The supplied reference preview is a quotation submission workbook.');
   const entity=req.query.entity;
   if(!m.entities.includes(entity))throw fail('Choose LSB, LSK or SP before uploading.');
   const parsed=await parse(buffer,dataset,entity),state=read(db),result=compare(parsed,state),token=parsed.errors.length?null:randomUUID();
   if(token)pending.set(token,{parsed,filename,email:req.user.email,version:state.version,hash:hash(buffer),expires:Date.now()+15*60*1000});
   res.json({token,filename,entity,view:parsed.view,sheet:parsed.sheet,...result,errors:parsed.errors,warnings:parsed.warnings});
  }catch(e){res.status(e.status||400).json({error:e.message});}finally{parsing--;}
 }
 app.post(base+'/preview',edit,express.raw({type:'application/octet-stream',limit:'10mb'}),(req,res)=>preview(req,res));
 app.post(base+'/reference-preview',edit,(req,res)=>preview(req,res,true));
 app.delete(base+'/preview/:token',edit,(req,res)=>{if(pending.get(req.params.token)?.email===req.user.email)pending.delete(req.params.token);res.json({ok:true});});
 app.post(base+'/import',edit,(req,res)=>{
  const p=pending.get(req.body?.token);if(!p||p.email!==req.user.email||p.expires<Date.now())return res.status(409).json({error:'Preview expired. Select the workbook again.'});
  if(req.body.confirm!==true)return res.status(400).json({error:'Review and confirm the import first.'});
  if(req.body.view!=null&&req.body.view!==p.parsed.view)return res.status(409).json({error:'The selected performance view differs from the preview. Preview the workbook again.'});
  if(req.body.entity!==p.parsed.entity)return res.status(409).json({error:'Entity differs from preview. Select the workbook again.'});
  if(p.result)return res.json(p.result);
  try{p.result=commit(db,p.parsed,p.filename,req.user,p.version,admin,p.hash);res.json(p.result);}catch(e){res.status(e.status||400).json({error:e.message});}
 });
 app.get(base+'/export.xlsx',view,async(req,res)=>{
  try{const dataset=requestedView(req.query.view),{labels,fields}=m.viewOf(dataset);
   const rows=m.select(read(db)[recordField(dataset)]||[],req.query),w=new ExcelJS.Workbook(),s=w.addWorksheet(dataset==='sourcing'?'RFx Sourcing':'Total RFx Submission');w.creator='LENOG CRM';s.columns=labels.map((header,i)=>({header,key:fields[i],width:i===5||i===6?50:22}));
   s.getColumn(fields.length+1).header='Entity';s.getColumn(fields.length+1).width=18;
   for(const r of rows)s.addRow([...fields.map(f=>f.endsWith('_date')?(r[f]?m.displayDate(r[f]):''):safeCell(r[f])),m.entityLabel(r)]);
   s.views=[{state:'frozen',ySplit:1}];s.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,rows.length+1),column:fields.length+1}};s.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};s.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF185C40'}};
   res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('LENOG-RFx-'+m.today()+'.xlsx');res.send(Buffer.from(await w.xlsx.writeBuffer()));
  }catch(e){res.status(400).json({error:e.message});}
 });
 app.get(base+'/export.pdf',view,(req,res)=>{try{const dataset=requestedView(req.query.view);pdf(res,m.select(read(db)[recordField(dataset)]||[],req.query),req.query);}catch(e){if(!res.headersSent)res.status(400).json({error:e.message});else res.end();}});
 app.use(base,(error,req,res,next)=>{res.status(error.status||400).json({error:error.type==='entity.too.large'?'Workbook exceeds the 10 MB upload limit.':error.message||'RFx request failed.'});});
};
function safeCell(v){const text=String(v??'');return /^[\s]*[=+@\-\t\r]/.test(text)?"'"+text:text;}
function pdf(res,rows,filters){
 const view=filters.view,spec=m.viewOf(view),[done,progress,incomplete]=spec.statuses,sourcing=view==='sourcing',now=m.today();
 const PDF=require('pdfkit'),doc=new PDF({size:'A4',margins:{top:42,left:42,right:42,bottom:65},bufferPages:true}),s=m.summary(rows,now,view);res.type('application/pdf').attachment('LENOG-RFx-Summary-'+now+'.pdf');doc.pipe(res);
 const logo=path.join(__dirname,'public/lenog-logo.png');if(fs.existsSync(logo))doc.image(logo,42,32,{fit:[100,45]});
 doc.fontSize(18).fillColor('#185c40').text(spec.label,150,38,{width:400});doc.y=92;doc.x=42;
 const text=(v,size=10,color='#263e33')=>{doc.fontSize(size).fillColor(color).text(v,42,doc.y,{width:510});doc.moveDown(.35);};
 const filterLabels={entity:'Entity',basis:'Date basis',year:'Year',month:'Month',from:'From',to:'To',search:'Search',...Object.fromEntries(spec.fields.map((f,i)=>[f,spec.labels[i]]))};
 text('LENOG Group | Reporting date: '+now+' (Malaysia)');
 text('Period / filters: '+(Object.entries(filters).filter(([k,v])=>v&&Object.hasOwn(filterLabels,k)).map(([k,v])=>filterLabels[k]+' = '+(k==='basis'?filterLabels[m.dateBasis(view,v)]:v==='__blank__'?(k==='pic'?'Unassigned':'Unspecified'):v)).join(' | ')||'All records; Created Date basis'));
 const statusTotals=g=>`${done} ${g[spec.done]} | ${progress} ${g.progress} | ${incomplete} ${g[spec.incomplete]}${sourcing?'':' | Pending '+g.pending}`;
 text('Entities: '+[...new Set(rows.map(m.entityLabel))].join(', '));
 text('Executive overview',14);text(`Total RFx: ${s.total} | ${statusTotals(s)}`);
 text(`${spec.rate}: ${s.rate.toFixed(1)}%   RFQ: ${s.rfq}   Punchout: ${s.punchout}   Past-Due Open: ${s.overdue}`);
 text(spec.statusLabel,14);spec.statuses.forEach((status,i)=>{const count=rows.filter(r=>r.status===status).length;const y=doc.y;doc.rect(42,y,Math.max(1,s.total?count/s.total*300:0),12).fill(m.colors[i]);doc.fontSize(9).fillColor('#263e33').text(`${status}: ${count} (${s.total?(count/s.total*100).toFixed(1):'0.0'}%)`,350,y,{width:200});doc.y=y+23;});
 function table(title,groups,customer=false){text(title,14);for(const g of groups){if(doc.y>710){doc.addPage();doc.x=42;}text(`${g.label} | Total ${g.total} | ${statusTotals(g)} | Rate ${g.rate.toFixed(1)}% | Past Due ${g.overdue}${customer?' | RFQ '+g.rfq+' | Punchout '+g.punchout:''}`,9);}}
 table('PIC workload and status',m.groups(rows,'pic',now,view));table('Top customers',m.groups(rows,'customer',now,view).slice(0,10),true);
 text(sourcing?'Sourcing completions (monthly)':'RFx created volume (monthly)',14);for(const t of m.trend(rows,'monthly',view))text(`${t.label}: RFQ ${t.RFQ} · Punchout ${t.Punchout}`,9);
 text('Deadline priorities — '+(sourcing?'completion unconfirmed':'submission unconfirmed'),14);const deadlines=rows.filter(r=>m.isOpen(r,view)&&r.due_date).sort((a,b)=>a.due_date.localeCompare(b.due_date)).slice(0,20);for(const r of deadlines){if(doc.y>710){doc.addPage();doc.x=42;}text(`${m.entityLabel(r)} | ${r.quotation_no} | ${r.customer} | ${r.pic||'Unassigned'} | Due ${m.displayDate(r.due_date)} | ${m.days(r.due_date)} days | ${r.status}`,9);}
 text(sourcing?'The completion trend uses Completed Date from the sourcing dataset. Completed rows without a date are excluded from the trend.':'Submission dates are unavailable. The trend uses RFx Created Date.',9);
 const range=doc.bufferedPageRange();for(let i=range.start;i<range.start+range.count;i++){doc.switchToPage(i);const bottom=doc.page.margins.bottom;doc.page.margins.bottom=0;doc.fontSize(8).fillColor('#6b7e73').text(`LENOG CRM · ${now} · Page ${i+1} of ${range.count}`,42,doc.page.height-38,{width:510,lineBreak:false});doc.page.margins.bottom=bottom;}doc.end();
}
module.exports.parse=parse;module.exports.read=read;module.exports.commit=commit;module.exports.compare=compare;module.exports.KEY=KEY;module.exports.date=date;

'use strict';
const ExcelJS=require('exceljs'),express=require('express'),fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto'),m=require('./public/sourcing-quotation-model');
const KEY='lenog_sourcing_quotation_v1';
const hash=x=>createHash('sha256').update(x).digest('hex');
const norm=x=>String(x??'').trim().toLowerCase().replace(/[^a-z0-9]/g,'');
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
async function parse(buffer){
 if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>10*1024*1024)throw fail('Select one .xlsx workbook up to 10 MB.');
 try{const zip=await require('unzipper').Open.buffer(buffer);if(zip.files.length>512||zip.files.reduce((n,f)=>n+f.uncompressedSize,0)>40*1024*1024)throw Error();}catch{throw fail('Invalid or oversized Excel archive (maximum 40 MB expanded).');}
 let workbook;try{workbook=await new ExcelJS.Workbook().xlsx.load(buffer);}catch{throw fail('The file is not a readable .xlsx workbook.');}
 const candidates=[];
 for(const sheet of workbook.worksheets){if(sheet.rowCount>20020||sheet.columnCount>256)throw fail('Maximum 20,000 records and 256 columns per worksheet.');
  for(let n=1;n<=Math.min(sheet.rowCount,20);n++){
   const row=sheet.getRow(n),cols=m.labels.map(label=>{const hits=[];row.eachCell((cell,c)=>{if(norm(cell.text)===norm(label))hits.push(c);});return hits.length===1?hits[0]:0;});
   if(cols.every(Boolean))candidates.push({sheet,n,cols});
  }
 }
 if(candidates.length!==1)throw fail('Expected exactly one source table with all 11 unique template headers: '+m.labels.join(', ')+'.');
 const {sheet,n,cols}=candidates[0],rows=[],errors=[],warnings=[],seen=new Map();let total=0;
 sheet.eachRow((row,rowNumber)=>{
  if(rowNumber<=n||cols.every(c=>row.getCell(c).value==null||row.getCell(c).value===''))return;
  total++;if(total>20000)throw fail('Maximum 20,000 quotation records.');
  try{
   const raw={},record={};m.fields.forEach((field,i)=>{const value=plain(row.getCell(cols[i]));if(!field.endsWith('_date')&&value instanceof Date)throw fail(m.labels[i]+' must be text, not a date.');if(['quotation_no','reference_no'].includes(field)&&typeof value==='number'&&!Number.isSafeInteger(value))throw fail(m.labels[i]+' must be text or a safe whole number.');if(typeof value==='string'&&value.length>20000)throw fail(m.labels[i]+' exceeds 20,000 characters.');raw[field]=value instanceof Date?value.toISOString():String(value);record[field]=field.endsWith('_date')?date(value,workbook.properties.date1904):String(value);});
   for(const field of ['quotation_no','customer','title','rfx_type','status'])if(!record[field].trim())throw fail(m.labels[m.fields.indexOf(field)]+' is required.');
   if(record.quotation_no.length>250)throw fail('Quotation No exceeds 250 characters.');
   record.rfx_type=['RFQ','Punchout'].find(s=>s.toLowerCase()===record.rfx_type.trim().toLowerCase());if(!record.rfx_type)throw fail('Type must be RFQ or Punchout.');
   record.status=m.statuses.find(s=>s.toLowerCase()===record.status.trim().toLowerCase());if(!record.status)throw fail('Status must be Submitted, In Progress, Not Submitted or Pending.');
   for(const field of ['categories','brands','pic'])if(!record[field].trim())record[field]='';
   const k=m.key(record);if(seen.has(k)){const first=seen.get(k);if(!errors.some(e=>e.row===first))errors.push({row:first,message:'Duplicate Quotation No: '+record.quotation_no});throw fail('Duplicate Quotation No: '+record.quotation_no+' (first at row '+first+').');}seen.set(k,rowNumber);
   const notices=[];if(!record.pic)notices.push('PIC is unassigned.');if(!record.created_date)notices.push('Created Date missing; excluded from date-based trends.');if(!record.due_date)notices.push('Due Date missing; deadline cannot be calculated.');if(record.created_date&&record.due_date&&record.due_date<record.created_date)notices.push('Due Date is earlier than Created Date.');
   if(notices.length)warnings.push(...notices.map(message=>({row:rowNumber,quotation_no:record.quotation_no,message})));
   rows.push({row:rowNumber,record,raw,warnings:notices});
  }catch(e){errors.push({row:rowNumber,message:e.message});}
 });
 if(!total)throw fail('The source table has no quotation records.');
 const refs=new Map();for(const r of rows){if(r.record.reference_no){const ref=r.record.reference_no.trim();if(refs.has(ref))warnings.push({row:r.row,quotation_no:r.record.quotation_no,message:'Reference No also occurs at row '+refs.get(ref)+'. Kept as a separate quotation.'});else refs.set(ref,r.row);}}
 return {sheet:sheet.name,total,rows,errors,warnings};
}
function read(db){const row=db.prepare('SELECT value FROM kv_store WHERE key=?').get(KEY);return row?JSON.parse(row.value):{version:0,records:[],imports:[]};}
function compare(parsed,state){
 const existing=new Map(state.records.map(r=>[m.key(r),r])),bad=new Set(parsed.errors.map(e=>e.row));
 const rows=parsed.rows.filter(r=>!bad.has(r.row)).map(r=>{const before=existing.get(m.key(r.record)),changed=m.fields.filter(f=>before&&before[f]!==r.record[f]);return {...r,before:before||null,changed,action:!before?'new':changed.length?'updated':'unchanged'};});
 const incoming=new Set(parsed.rows.map(p=>m.key(p.record)));
 const summary={total:parsed.total,new:rows.filter(r=>r.action==='new').length,updated:rows.filter(r=>r.action==='updated').length,unchanged:rows.filter(r=>r.action==='unchanged').length,invalid:bad.size,warnings:parsed.warnings.length,retained:state.records.filter(r=>!incoming.has(m.key(r))).length};
 return {rows,summary};
}
// One collection in the existing SQLite store keeps the production schema identity
// unchanged. The existing persistence middleware durably snapshots this collection.
function commit(db,parsed,filename,user,expectedVersion,admin,fileHash){
 return db.transaction(()=>{
  const state=read(db);if(state.version!==expectedVersion)throw fail('RFx data changed since preview. Preview the workbook again.',409);
  if(parsed.errors.length)throw fail('Resolve all invalid rows before importing.');
  const {rows,summary}=compare(parsed,state),id=randomUUID(),now=new Date().toISOString(),records=new Map(state.records.map(r=>[m.key(r),r]));
  const changes=[];for(const r of rows){if(r.action==='unchanged')continue;
   const after={...r.record,raw:r.raw,qualityWarnings:r.warnings,importId:id,updatedAt:now};records.set(m.key(after),after);changes.push({quotation_no:after.quotation_no,before:r.before,after,fields:r.changed});
  }
  const history={id,filename,uploadedBy:user.email,uploadedAt:now,summary,status:'Completed',sha256:fileHash,changes};
  state.records=[...records.values()];state.imports.push(history);state.version++;
  db.prepare('INSERT INTO kv_store(key,value,updatedAt) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt').run(KEY,JSON.stringify(state),now);
  if(admin)admin.log(user,'tenders','import','Sourcing & Quotation Excel import: '+filename,{id,summary});
  return {id,summary};
 })();
}
function referenceFile(){const dir=path.join(__dirname,'reference_files/sourcing_quotation'),exact='Executive_Dashboard_Total_RFx_Submission_2026-11-11_153403.xlsx';if(fs.existsSync(path.join(dir,exact)))return path.join(dir,exact);const files=fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>/\.xlsx$/i.test(f)&&!f.startsWith('~$')):[];if(files.length!==1)throw fail('Reference workbook is unavailable or ambiguous. Browse an updated template workbook.',404);return path.join(dir,files[0]);}
module.exports=function install(app,db,admin){
 const base='/api/sourcing-quotation',view=admin.requirePerm('sourcing_quotation_performance','view'),edit=admin.requirePerm('sourcing_quotation_performance'),pending=new Map();let parsing=0;
 app.use(base,(req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
 const history=s=>s.imports.map(({changes,...r})=>({...r,changeCount:changes.length})).reverse();
 app.get(base,view,(req,res)=>{const s=read(db);res.json({records:s.records,version:s.version,today:m.today(),imports:history(s).slice(0,100)});});
 app.get(base+'/imports/:id',view,(req,res)=>{const r=read(db).imports.find(h=>h.id===req.params.id);if(!r)return res.status(404).json({error:'Import not found.'});res.json(r);});
 async function preview(req,res,reference=false){
  for(const [t,p]of pending)if(p.expires<Date.now())pending.delete(t);
  if(parsing>=2||pending.size>=20)return res.status(429).json({error:'Too many pending imports. Close a preview or try again shortly.'});
  parsing++;
  try{
   let filename,buffer;if(reference){const file=referenceFile();filename=path.basename(file);buffer=await fs.promises.readFile(file);}else{try{filename=decodeURIComponent(req.get('X-Filename')||'').split(/[\\/]/).pop().slice(0,250);}catch{throw fail('Invalid filename.');}buffer=req.body;}
   if(!/\.xlsx$/i.test(filename))throw fail('Only .xlsx Excel files are supported (maximum 10 MB).');
   const parsed=await parse(buffer),state=read(db),result=compare(parsed,state),token=parsed.errors.length?null:randomUUID();
   if(token)pending.set(token,{parsed,filename,email:req.user.email,version:state.version,hash:hash(buffer),expires:Date.now()+15*60*1000});
   res.json({token,filename,sheet:parsed.sheet,...result,errors:parsed.errors,warnings:parsed.warnings});
  }catch(e){res.status(e.status||400).json({error:e.message});}finally{parsing--;}
 }
 app.post(base+'/preview',edit,express.raw({type:'application/octet-stream',limit:'10mb'}),(req,res)=>preview(req,res));
 app.post(base+'/reference-preview',edit,(req,res)=>preview(req,res,true));
 app.delete(base+'/preview/:token',edit,(req,res)=>{if(pending.get(req.params.token)?.email===req.user.email)pending.delete(req.params.token);res.json({ok:true});});
 app.post(base+'/import',edit,(req,res)=>{
  const p=pending.get(req.body?.token);if(!p||p.email!==req.user.email||p.expires<Date.now())return res.status(409).json({error:'Preview expired. Select the workbook again.'});
  if(req.body.confirm!==true)return res.status(400).json({error:'Review and confirm the import first.'});
  if(p.result)return res.json(p.result);
  try{p.result=commit(db,p.parsed,p.filename,req.user,p.version,admin,p.hash);res.json(p.result);}catch(e){res.status(e.status||400).json({error:e.message});}
 });
 app.get(base+'/export.xlsx',view,async(req,res)=>{
  try{const rows=m.select(read(db).records,req.query),w=new ExcelJS.Workbook(),s=w.addWorksheet('Total RFx Submission');w.creator='LENOG CRM';s.columns=m.labels.map((header,i)=>({header,key:m.fields[i],width:i===5||i===6?50:22}));
   for(const r of rows)s.addRow(Object.fromEntries(m.fields.map(f=>[f,f.endsWith('_date')?(r[f]?m.displayDate(r[f]):''):safeCell(r[f])])));
   s.views=[{state:'frozen',ySplit:1}];s.autoFilter={from:'A1',to:'K'+Math.max(1,rows.length+1)};s.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};s.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF185C40'}};
   res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('LENOG-RFx-'+m.today()+'.xlsx');res.send(Buffer.from(await w.xlsx.writeBuffer()));
  }catch(e){res.status(400).json({error:e.message});}
 });
 app.get(base+'/export.pdf',view,(req,res)=>{try{pdf(res,m.select(read(db).records,req.query),req.query);}catch(e){if(!res.headersSent)res.status(400).json({error:e.message});else res.end();}});
 app.use(base,(error,req,res,next)=>{res.status(error.status||400).json({error:error.type==='entity.too.large'?'Workbook exceeds the 10 MB upload limit.':error.message||'RFx request failed.'});});
};
function safeCell(v){const text=String(v??'');return /^[\s]*[=+@\-\t\r]/.test(text)?"'"+text:text;}
function pdf(res,rows,filters){
 const PDF=require('pdfkit'),doc=new PDF({size:'A4',margins:{top:42,left:42,right:42,bottom:65},bufferPages:true}),s=m.summary(rows),now=m.today();res.type('application/pdf').attachment('LENOG-RFx-Summary-'+now+'.pdf');doc.pipe(res);
 const logo=path.join(__dirname,'public/lenog-logo.png');if(fs.existsSync(logo))doc.image(logo,42,32,{fit:[100,45]});
 doc.fontSize(18).fillColor('#185c40').text('Sourcing & Quotation Performance',150,38,{width:400});doc.y=92;doc.x=42;
 const text=(v,size=10,color='#263e33')=>{doc.fontSize(size).fillColor(color).text(v,42,doc.y,{width:510});doc.moveDown(.35);};
 text('LENOG Group | Reporting date: '+now+' (Malaysia)');const filterLabels={basis:'Date basis',year:'Year',month:'Month',from:'From',to:'To',search:'Search',...Object.fromEntries(m.fields.map((f,i)=>[f,m.labels[i]]))};text('Period / filters: '+(Object.entries(filters).filter(([k,v])=>v&&filterLabels[k]).map(([k,v])=>filterLabels[k]+' = '+(k==='basis'?(v==='due_date'?'Due Date':'Created Date'):v==='__blank__'?(k==='pic'?'Unassigned':'Unspecified'):v)).join(' | ')||'All records; Created Date basis'));
 text('Executive overview',14);text(`Total RFx: ${s.total}   Submitted: ${s.submitted}   In Progress: ${s.progress}   Not Submitted: ${s.notSubmitted}`);text(`Submission Rate: ${s.rate.toFixed(1)}%   RFQ: ${s.rfq}   Punchout: ${s.punchout}   Past-Due Open: ${s.overdue}`);
 text('Current quotation status',14);m.statuses.forEach((status,i)=>{const count=rows.filter(r=>r.status===status).length;const y=doc.y;doc.rect(42,y,Math.max(1,s.total?count/s.total*300:0),12).fill(m.colors[i]);doc.fontSize(9).fillColor('#263e33').text(`${status}: ${count} (${s.total?(count/s.total*100).toFixed(1):'0.0'}%)`,350,y,{width:200});doc.y=y+23;});
 function table(title,groups,customer=false){text(title,14);for(const g of groups){if(doc.y>710){doc.addPage();doc.x=42;}text(`${g.label} | Total ${g.total} | Submitted ${g.submitted} | In Progress ${g.progress} | Not Submitted ${g.notSubmitted} | Pending ${g.pending} | Rate ${g.rate.toFixed(1)}% | Past Due ${g.overdue}${customer?' | RFQ '+g.rfq+' | Punchout '+g.punchout:''}`,9);}}
 table('PIC workload and status',m.groups(rows,'pic'));table('Top customers',m.groups(rows,'customer').slice(0,10),true);
 text('RFx created volume (monthly)',14);for(const t of m.trend(rows,'monthly'))text(`${t.label}: RFQ ${t.RFQ} · Punchout ${t.Punchout}`,9);
 text('Deadline priorities — submission unconfirmed',14);const deadlines=rows.filter(r=>r.status!=='Submitted'&&r.due_date).sort((a,b)=>a.due_date.localeCompare(b.due_date)).slice(0,20);for(const r of deadlines){if(doc.y>710){doc.addPage();doc.x=42;}text(`${r.quotation_no} | ${r.customer} | ${r.pic||'Unassigned'} | Due ${m.displayDate(r.due_date)} | ${m.days(r.due_date)} days | ${r.status}`,9);}
 text('Dates describe RFx creation and deadlines. Actual submission dates are unavailable; on-time submission cannot be determined.',9);
 const range=doc.bufferedPageRange();for(let i=range.start;i<range.start+range.count;i++){doc.switchToPage(i);const bottom=doc.page.margins.bottom;doc.page.margins.bottom=0;doc.fontSize(8).fillColor('#6b7e73').text(`LENOG CRM · ${now} · Page ${i+1} of ${range.count}`,42,doc.page.height-38,{width:510,lineBreak:false});doc.page.margins.bottom=bottom;}doc.end();
}
module.exports.parse=parse;module.exports.read=read;module.exports.commit=commit;module.exports.compare=compare;module.exports.KEY=KEY;module.exports.date=date;

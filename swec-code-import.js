'use strict';
const {randomUUID,createHash}=require('node:crypto');
const ExcelJS=require('exceljs');
const model=require('./public/swec-code-model');
const columns=[['Supplier Code','supplierCode'],['Entity','entity'],['Service','service'],['MOO','moo'],['Application Status','applicationStatus'],['Valid Until','validUntil'],['Remarks','applicationRemarks']];
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const norm=value=>String(value??'').replace(/^\uFEFF/,'').trim().toLowerCase().replace(/[\s_-]+/g,'');
const legacyIdentity=r=>String(r.supplierCode||'').trim().toUpperCase();
const hash=records=>createHash('sha256').update(JSON.stringify(records)).digest('hex');

function importDate(value,date1904){
  if(value==null||String(value).trim()==='')return '';
  if(typeof value==='number'){
    if(!Number.isFinite(value)||value<(date1904?0:1)||value>2958465||(!date1904&&Math.floor(value)===60))throw Error('Valid Until contains an invalid Excel date.');
    const epoch=Date.UTC(date1904?1904:1899,date1904?0:11,date1904?1:31);
    const date=new Date(epoch+(Math.floor(value)-(date1904?0:value>60?1:0))*86400000).toISOString().slice(0,10);
    if(model.day(date)===null)throw Error('Valid Until contains an invalid Excel date.');
    return date;
  }
  const text=String(value).trim(),match=text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const date=match?match[3]+'-'+match[2].padStart(2,'0')+'-'+match[1].padStart(2,'0'):text;
  if(model.day(date)===null)throw Error('Valid Until must be YYYY-MM-DD or DD/MM/YYYY.');
  return date;
}

// Legacy register: Supplier Code. New SWEC data: Entity + Code + MOO (a blank MOO matches the single entry for that Entity + Code).
const registryKey=r=>(r.entity||'')+'|'+String(r.supplierCode||'').trim().toUpperCase()+'|'+String(r.moo||'').trim().toLowerCase().replace(/[\s_-]+/g,'');
function plan(body,current,registryMode=false){
  const identity=registryMode?registryKey:legacyIdentity;
  if(!body||!Array.isArray(body.rows)||!body.rows.length||body.rows.length>5020)throw fail('Upload a file with up to 5,000 data rows.');
  if(typeof body.filename!=='string'||body.filename.length>250||! /\.(xlsx|xls|csv)$/i.test(body.filename))throw fail('Choose an .xlsx, .xls or .csv file.');
  if(body.rows.some(row=>!Array.isArray(row)||row.length>40||row.some(cell=>cell!==null&&!['string','number','boolean'].includes(typeof cell))))throw fail('The file contains unsupported cell values or too many columns.');
  const header=body.rows.findIndex((row,index)=>index<20&&['suppliercode','entity','service'].every(key=>row.some(cell=>norm(cell)===key)));
  if(header<0)throw fail('Missing headers: Supplier Code, Entity and Service are required. Download the template.');
  const mapping={};
  for(const [label,field]of columns){const matches=body.rows[header].map((value,index)=>norm(value)===norm(label)?index:-1).filter(index=>index>=0);if(matches.length>1)throw fail('Duplicate column: '+label);if(matches.length)mapping[field]=matches[0];}
  const existing=new Map(),seen=new Map();
  for(const record of current){const key=identity(record);if(key)existing.set(key,[...(existing.get(key)||[]),record]);}
  const rows=[];
  body.rows.slice(header+1).forEach((cells,index)=>{
    if(cells.every(cell=>cell==null||String(cell).trim()===''))return;
    const rowNumber=header+index+2,input={},errors=[];
    for(const [field,col]of Object.entries(mapping)){
      const value=cells[col]??'';
      input[field]=String(value).trim();
      if(input[field].startsWith('Excel cell error: '))errors.push(columns.find(c=>c[1]===field)[0]+' contains '+input[field]+'.');
      if(input[field].length>4000)errors.push(columns.find(c=>c[1]===field)[0]+' exceeds 4,000 characters.');
    }
    input.supplierCode=input.supplierCode.toUpperCase();input.entity=input.entity.toLowerCase();
    if(!input.supplierCode)errors.push('Supplier Code is required.');
    if(!model.entities.some(([entity])=>entity===input.entity))errors.push('Entity must be LSB, LSK or SP.');
    if(!input.service)errors.push('Service is required.');
    if('validUntil'in mapping)try{input.validUntil=importDate(cells[mapping.validUntil],body.date1904===true);}catch(e){errors.push(e.message);}
    let candidates=existing.get(identity(input))||[];
    if(registryMode&&!candidates.length&&!input.moo)candidates=current.filter(r=>r.entity===input.entity&&r.supplierCode===input.supplierCode);
    const target=candidates[0];
    if(candidates.length>1)errors.push(registryMode?'Several saved entries match this Entity + Supplier Code. Add the MOO column to choose one.':'Multiple saved records have this Supplier Code. Resolve them before importing.');
    let kind='new',message='Ready to create.';
    if(errors.length){kind='invalid';message=errors.join(' ');}
    else if(seen.has(identity(input))){kind='duplicate';message='Repeated '+(registryMode?'Entity + Supplier Code + MOO':'Supplier Code')+' in this file; row '+seen.get(identity(input))+' takes precedence. This row will be skipped.';}
    else {seen.set(identity(input),rowNumber);if(target){kind='existing';message=(registryMode?'Entry already exists for '+target.entity.toUpperCase()+(target.moo?' ('+target.moo+')':''):'Supplier Code already exists'+(target.entity?' for '+target.entity.toUpperCase():' (Unassigned)'))+'. Skip Existing is the default.';}}
    rows.push({rowNumber,input,kind,message,targetId:kind==='existing'?target.id:null});
  });
  if(!rows.length)throw fail('No data rows found.');
  if(rows.length>5000)throw fail('Import up to 5,000 data rows at a time.');
  return rows;
}

module.exports=function install(app,db,admin,{readRecords,writeRecord,useRegistry=()=>false}){
  // Durable previews and receipts support restart, multiple instances and safe retries.
  // Rows are saved through writeRecord, which targets the legacy list or the new SWEC data.
  db.exec(`CREATE TABLE IF NOT EXISTS swec_code_imports(
    id TEXT PRIMARY KEY,user_email TEXT NOT NULL,filename TEXT NOT NULL,
    expires_at INTEGER NOT NULL,snapshot TEXT NOT NULL,rows_json TEXT NOT NULL,
    result_json TEXT,policy TEXT,cancelled INTEGER NOT NULL DEFAULT 0
  )`);
  const base='/api/swec-code/import',view=admin.requirePerm('swec_code','view'),edit=admin.requirePerm('swec_code');
  app.get(base+'/template',view,async(req,res)=>{
    try{
      const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('SWEC Code Data');
      sheet.addRow(columns.map(c=>c[0]));sheet.views=[{state:'frozen',ySplit:1}];
      sheet.columns=columns.map(([header])=>({header,width:header==='Service'||header==='Remarks'?45:22}));
      sheet.getRow(1).eachCell(cell=>{cell.font={bold:true,color:{argb:'FFFFFFFF'}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF03715A'}};});
      sheet.getColumn(1).numFmt='@';sheet.getColumn(6).numFmt='yyyy-mm-dd';
      sheet.dataValidations.add('B2:B5001',{type:'list',allowBlank:false,formulae:['"LSB,LSK,SP"'],showErrorMessage:true,errorTitle:'Choose an entity',error:'Entity must be LSB, LSK or SP.'});
      const notes=workbook.addWorksheet('Instructions');
      for(const text of ['Supplier Code, Entity and Service are required.','Entity: LSB, LSK or SP.','Valid Until: YYYY-MM-DD or DD/MM/YYYY; blank means Pending Submission — SWEC Code submission pending.','Remarks maps to Application Remarks.','Duplicate identity: Supplier Code (case insensitive), matching the register.','Skip Existing is the default. Update Existing changes only supplied columns.','Repeated Supplier Codes in one file are skipped after the first valid row.','Invalid rows are not saved; download their error report after review or import.'])notes.addRow([text]);
      notes.getColumn(1).width=110;
      res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('SWEC-Code-Import-Template.xlsx').send(Buffer.from(await workbook.xlsx.writeBuffer()));
    }catch(e){res.status(500).json({error:'Unable to generate the template.'});}
  });
  app.post(base+'/preview',edit,(req,res)=>{
    try{
      const preview=db.transaction(()=>{
        const current=readRecords(),rows=plan(req.body,current,useRegistry()),token=randomUUID();
        db.prepare('DELETE FROM swec_code_imports WHERE expires_at < ? AND result_json IS NULL').run(Date.now());
        if(db.prepare('SELECT count(*) n FROM swec_code_imports WHERE result_json IS NULL AND cancelled=0').get().n>=50)throw fail('Too many pending imports. Cancel a preview or try again later.',429);
        db.prepare('INSERT INTO swec_code_imports(id,user_email,filename,expires_at,snapshot,rows_json) VALUES(?,?,?,?,?,?)').run(token,req.user.email,req.body.filename,Date.now()+30*60*1000,hash(current),JSON.stringify(rows));
        return {token,filename:req.body.filename,rows,policy:'skip',summary:{total:rows.length,new:rows.filter(r=>r.kind==='new').length,existing:rows.filter(r=>r.kind==='existing').length,duplicates:rows.filter(r=>r.kind==='duplicate').length,invalid:rows.filter(r=>r.kind==='invalid').length}};
      })();res.json(preview);
    }catch(e){res.status(e.status||400).json({error:e.message});}
  });
  app.delete(base+'/preview/:token',edit,(req,res)=>{
    const result=db.prepare('UPDATE swec_code_imports SET cancelled=1 WHERE id=? AND user_email=? AND result_json IS NULL').run(req.params.token,req.user.email);
    res.json({cancelled:!!result.changes});
  });
  app.post(base+'/confirm',edit,(req,res)=>{
    try{
      if(req.body?.confirm!==true)throw fail('Review the preview and confirm before saving.');
      const policy=req.body.policy??'skip';if(!['skip','update'].includes(policy))throw fail('Choose Skip Existing or Update Existing.');
      const result=db.transaction(()=>{
        const preview=db.prepare('SELECT * FROM swec_code_imports WHERE id=?').get(String(req.body.token||''));
        if(!preview||preview.user_email!==req.user.email)throw fail('Import preview not found for this user.',409);
        if(preview.cancelled)throw fail('Import was cancelled. Upload again to preview.',409);
        if(preview.result_json){if(preview.policy!==policy)throw fail('This import was already completed with a different duplicate policy.',409);return JSON.parse(preview.result_json);}
        if(preview.expires_at<Date.now())throw fail('Import preview expired. Upload again.',409);
        const current=readRecords();if(hash(current)!==preview.snapshot)throw fail('SWEC records changed after preview. Upload again to review the latest records.',409);
        const totals={created:0,updated:0,skipped:0,failed:0},errors=[],rows=JSON.parse(preview.rows_json);
        for(const row of rows){
          if(row.kind==='invalid'){totals.failed++;errors.push(row);continue;}
          if(row.kind==='duplicate'||(row.kind==='existing'&&policy==='skip')){totals.skipped++;continue;}
          const old=row.targetId?current.find(r=>r.id===row.targetId):null;
          const input=model.record({...old,...row.input});
          const saved=writeRecord(old,input,req.user);
          if(!saved.changed)totals.skipped++;else if(old)totals.updated++;else totals.created++;
        }
        const receipt={token:preview.id,filename:preview.filename,policy,totals,errors};
        db.prepare('UPDATE swec_code_imports SET result_json=?,policy=? WHERE id=?').run(JSON.stringify(receipt),policy,preview.id);
        admin.log(req.user,'equipment','import','Imported SWEC Code data: '+totals.created+' created, '+totals.updated+' updated, '+totals.skipped+' skipped, '+totals.failed+' failed',{id:preview.id,filename:preview.filename,policy,totals});
        return receipt;
      })();res.json(result);
    }catch(e){res.status(e.status||400).json({error:e.message});}
  });
};
module.exports.plan=plan;
module.exports.importDate=importDate;

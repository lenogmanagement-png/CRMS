'use strict';
const ExcelJS=require('exceljs'),express=require('express'),{randomUUID,createHash}=require('node:crypto');
const m=require('./public/bapteec-inquiry-model');
const hash=v=>createHash('sha256').update(v).digest('hex');
const header=v=>m.norm(v).replace(/[^a-z0-9]/g,'');
function cellValue(cell,identifier=false){
  if(cell.value==null)return '';
  if(cell.type===ExcelJS.ValueType.Formula||cell.type===ExcelJS.ValueType.Error||cell.isMerged)throw new Error('Use plain values in the eight enquiry fields; formula, error and merged data cells are not supported.');
  if(identifier&&typeof cell.value==='number'&&(!Number.isSafeInteger(cell.value)||cell.value<0))throw new Error('Enquiry and material identifiers must be text or safe whole numbers.');
  if(typeof cell.value==='number')return identifier?String(cell.value):cell.value;
  if(typeof cell.value==='string')return cell.value;
  if(cell.value.richText)return cell.value.richText.map(t=>t.text).join('');
  throw new Error('Use plain text or numeric values.');
}
async function parse(buffer){
  const w=await new ExcelJS.Workbook().xlsx.load(buffer),sheet=w.getWorksheet('BAPTEEC Listing');
  if(!sheet)throw new Error('Workbook must contain the BAPTEEC Listing worksheet with headers on row 9.');
  if(sheet.rowCount>20009||sheet.columnCount>256)throw new Error('Maximum 20,000 data rows and 256 columns.');
  const columns=m.labels.map(label=>{const found=[];sheet.getRow(9).eachCell((cell,i)=>{if(header(cell.value??'')===header(label))found.push(i);});if(found.length!==1)throw new Error('Row 9 must contain exactly one '+label+' column.');return found[0];});
  const groups=new Map(),errors=[];let duplicates=0,sourceRows=0;
  sheet.eachRow((row,n)=>{
    if(n<=9||columns.every(i=>row.getCell(i).value==null||row.getCell(i).value===''))return;
    sourceRows++;
    try{
      const values=columns.map((i,f)=>cellValue(row.getCell(i),f<2));
      const record=m.record(Object.fromEntries(m.fields.map((f,i)=>[f,i<6?String(values[i]):values[i]]))),key=m.key(record),data=JSON.stringify(record);
      const group=groups.get(key)||{key,variants:[]};
      const same=group.variants.find(v=>JSON.stringify(v.record)===data);
      if(same){duplicates++;same.sourceRows.push(n);}else group.variants.push({rowNumber:n,sourceRows:[n],record});
      groups.set(key,group);
    }catch(e){errors.push({row:n,message:e.message});}
  });
  if(!sourceRows)throw new Error('No enquiry items found in the eight selected fields.');
  return {groups:[...groups.values()],errors,duplicates,sourceRows};
}
module.exports=function install(app,db,admin){
  db.exec(`CREATE TABLE IF NOT EXISTS bapteec_inquiry_records(id TEXT PRIMARY KEY,data_json TEXT NOT NULL,version INTEGER NOT NULL,manual_protected INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bapteec_inquiry_keys(record_key TEXT PRIMARY KEY,record_id TEXT NOT NULL REFERENCES bapteec_inquiry_records(id));
    CREATE TABLE IF NOT EXISTS bapteec_inquiry_imports(id TEXT PRIMARY KEY,filename TEXT NOT NULL,hash TEXT NOT NULL,imported_at TEXT NOT NULL,user_email TEXT NOT NULL,summary_json TEXT NOT NULL,source_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bapteec_inquiry_revisions(id TEXT PRIMARY KEY,record_id TEXT NOT NULL REFERENCES bapteec_inquiry_records(id),version INTEGER NOT NULL,source_type TEXT NOT NULL,source_id TEXT,source_row INTEGER NOT NULL,data_json TEXT NOT NULL,user_email TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(record_id,version));
    CREATE TABLE IF NOT EXISTS bapteec_inquiry_settings(id INTEGER PRIMARY KEY CHECK(id=1),data_json TEXT NOT NULL,version INTEGER NOT NULL,user_email TEXT NOT NULL,updated_at TEXT NOT NULL);`);
  const base='/api/bapteec-inquiry',view=admin.requirePerm('bapteec_inquiry','view'),edit=admin.requirePerm('bapteec_inquiry'),pending=new Map();let parsing=0;
  const all=()=>db.prepare('SELECT * FROM bapteec_inquiry_records ORDER BY rowid').all();
  const find=key=>db.prepare('SELECT r.* FROM bapteec_inquiry_keys k JOIN bapteec_inquiry_records r ON r.id=k.record_id WHERE k.record_key=?').get(key);
  const revision=()=>hash(JSON.stringify(all()));
  const settings=()=>{const r=db.prepare('SELECT * FROM bapteec_inquiry_settings WHERE id=1').get();const saved=r?JSON.parse(r.data_json):{};return {...saved,confirmed:!!saved.confirmed&&saved.recordRevision===revision(),recordRevision:revision(),version:r?.version||0,confirmedBy:r?.user_email||null,confirmedAt:r?.updated_at||null};};
  const fail=(msg,status=400)=>Object.assign(new Error(msg),{status});
  function write(record,old,user,sourceType,sourceId=null,sourceRow=0){
    const key=m.key(record),duplicate=find(key);if(duplicate&&duplicate.id!==old?.id)throw fail('This enquiry item already exists. Edit the existing item instead.',409);
    const json=JSON.stringify(record);if(old?.data_json===json)return {id:old.id,version:old.version,changed:false};
    const id=old?.id||randomUUID(),version=(old?.version||0)+1,now=new Date().toISOString(),protect=sourceType==='manual'?1:old?.manual_protected||0;
    if(old)db.prepare('UPDATE bapteec_inquiry_records SET data_json=?,version=?,manual_protected=?,updated_at=? WHERE id=?').run(json,version,protect,now,id);
    else db.prepare('INSERT INTO bapteec_inquiry_records VALUES(?,?,?,?,?,?)').run(id,json,version,protect,now,now);
    db.prepare('INSERT OR IGNORE INTO bapteec_inquiry_keys VALUES(?,?)').run(key,id);
    db.prepare('INSERT INTO bapteec_inquiry_revisions VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),id,version,sourceType,sourceId,sourceRow,json,user.email,now);
    return {id,version,changed:true};
  }
  app.get(base,view,(req,res)=>res.json({records:all().map(r=>({id:r.id,...JSON.parse(r.data_json),version:r.version,manualProtected:!!r.manual_protected,createdAt:r.created_at,updatedAt:r.updated_at})),finance:settings()}));
  app.get(base+'/imports',view,(req,res)=>res.json({imports:db.prepare('SELECT id,filename,imported_at,user_email,summary_json FROM bapteec_inquiry_imports ORDER BY rowid DESC LIMIT 100').all().map(r=>({...r,summary:JSON.parse(r.summary_json)}))}));
  app.get(base+'/records/:id/history',view,(req,res)=>res.json({history:db.prepare('SELECT * FROM bapteec_inquiry_revisions WHERE record_id=? ORDER BY version DESC').all(req.params.id).map(r=>({...r,data:JSON.parse(r.data_json)}))}));
  function manual(req,res){try{
    const record=m.record(req.body),result=db.transaction(()=>{
      const old=req.params.id?db.prepare('SELECT * FROM bapteec_inquiry_records WHERE id=?').get(req.params.id):null;
      if(req.params.id&&!old)throw fail('Inquiry item not found.',404);
      if(old&&req.body.version!==old.version)throw fail('This item changed while the form was open. Reopen Edit to review the latest values.',409);
      const result=write(record,old,req.user,'manual');
      if(result.changed)admin.log(req.user,'equipment',old?'edit':'create','BAPTEEC Inquiry '+(old?'edited: ':'added: ')+record.enquiry+' / '+record.itemName,result);
      return result;
    })();res.json(result);
  }catch(e){res.status(e.status||400).json({error:e.message});}}
  app.post(base+'/records',edit,manual);app.put(base+'/records/:id',edit,manual);
  app.put(base+'/finance',edit,(req,res)=>{try{
    const b=req.body;if(b.confirmed!==true||!['MYR','USD','CNY','EUR','SGD','GBP'].includes(b.currency)||!['line-total','per-unit'].includes(b.basis)||!['net','gross'].includes(b.taxBasis))throw fail('Confirm one currency, amount basis and matching tax basis for all saved items before enabling financial comparisons.');
    const result=db.transaction(()=>{const prior=settings();if(b.recordRevision!==revision())throw fail('Inquiry records changed. Refresh before confirming the financial basis.',409);if(b.version!==prior.version)throw fail('Financial basis changed. Refresh and review it again.',409);const now=new Date().toISOString(),version=prior.version+1,data={confirmed:true,currency:b.currency,basis:b.basis,taxBasis:b.taxBasis,recordRevision:revision()};db.prepare('INSERT INTO bapteec_inquiry_settings VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json,version=excluded.version,user_email=excluded.user_email,updated_at=excluded.updated_at').run(JSON.stringify(data),version,req.user.email,now);admin.log(req.user,'equipment','edit','BAPTEEC Inquiry financial basis confirmed',{before:prior,after:data});return settings();})();res.json(result);
  }catch(e){res.status(e.status||400).json({error:e.message});}});
  app.post(base+'/preview',edit,express.raw({type:'application/octet-stream',limit:'10mb'}),async(req,res)=>{
    for(const [token,p]of pending)if(p.expires<Date.now())pending.delete(token);
    if(parsing>=2||pending.size>=10)return res.status(429).json({error:'Other imports are pending. Cancel a preview or try again shortly.'});
    parsing++;
    try{
      const filename=decodeURIComponent(req.get('X-Filename')||'').split(/[\\/]/).pop().replace(/[\r\n]/g,'').slice(0,250);
      if(!/\.xlsx$/i.test(filename)||!Buffer.isBuffer(req.body))throw fail('Upload one .xlsx file, maximum 10 MB.');
      const parsed=await parse(req.body),token=parsed.errors.length?null:randomUUID();
      const matched=new Set();const rows=parsed.groups.map(group=>{const old=find(group.key);if(old&&matched.has(old.id))parsed.errors.push({row:group.variants[0].rowNumber,message:'Multiple Excel identities match the same edited item. Retain only the current identity before importing.'});if(old)matched.add(old.id);return {...group,id:old?.id||null,current:old?JSON.parse(old.data_json):null,version:old?.version||0,manualProtected:!!old?.manual_protected};});
      const actualToken=parsed.errors.length?null:token;
      if(actualToken)pending.set(actualToken,{email:req.user.email,expires:Date.now()+900000,revision:revision(),parsed,filename,hash:hash(req.body)});
      res.json({token:actualToken,rows,errors:parsed.errors,summary:{items:rows.length,sourceRows:parsed.sourceRows,duplicates:parsed.duplicates,invalid:parsed.errors.length,sourceConflicts:rows.filter(r=>r.variants.length>1).length,manualConflicts:rows.filter(r=>r.manualProtected&&r.variants.some(v=>JSON.stringify(v.record)!==JSON.stringify(r.current))).length}});
    }catch(e){res.status(e.status||400).json({error:e.message});}finally{parsing--;}
  });
  app.delete(base+'/preview/:token',edit,(req,res)=>{if(pending.get(req.params.token)?.email===req.user.email)pending.delete(req.params.token);res.json({ok:true});});
  app.post(base+'/import',edit,(req,res)=>{
    const p=pending.get(req.body?.token);if(!p||p.email!==req.user.email||p.expires<Date.now())return res.status(409).json({error:'Import preview expired. Upload again.'});
    if(p.result)return res.json(p.result);
    try{
      if(req.body.confirm!==true)throw fail('Confirm the import after reviewing any conflicts.');
      const result=db.transaction(()=>{
        if(p.revision!==revision())throw fail('Inquiry records changed after preview. Upload again to review current values.',409);
        const choices=req.body.choices||[];if(!Array.isArray(choices)||new Set(choices.map(c=>c?.key)).size!==choices.length||choices.some(c=>!p.parsed.groups.some(g=>g.key===c?.key)))throw fail('Invalid conflict choices.');
        const summary={added:0,updated:0,unchanged:0,retained:0,duplicates:p.parsed.duplicates},id=randomUUID(),selected=[];
        for(const group of p.parsed.groups){
          const old=find(group.key),choice=choices.find(c=>c.key===group.key);
          if(choice?.action==='keep'){if(!old)throw fail('There is no saved item to keep.');summary.retained++;selected.push({key:group.key,action:'keep'});continue;}
          const variant=group.variants.length===1?group.variants[0]:group.variants.find(v=>v.rowNumber===choice?.rowNumber);
          if(!variant)throw fail('Choose an Excel row for every item with competing source values.',409);
          if(old?.manual_protected&&old.data_json!==JSON.stringify(variant.record)&&choice?.action!=='overwrite')throw fail('Manual values are protected. Choose Keep saved values or explicitly Replace with Excel.',409);
          if(choice&&choice.action!=='overwrite')throw fail('Invalid conflict action.');
          const result=write(variant.record,old,req.user,'excel',id,variant.rowNumber);summary[!result.changed?'unchanged':old?'updated':'added']++;
          selected.push({key:group.key,rowNumber:variant.rowNumber,action:!result.changed?'unchanged':old?'updated':'added'});
        }
        db.prepare('INSERT INTO bapteec_inquiry_imports VALUES(?,?,?,?,?,?,?)').run(id,p.filename,p.hash,new Date().toISOString(),req.user.email,JSON.stringify(summary),JSON.stringify({groups:p.parsed.groups,selected}));
        admin.log(req.user,'equipment','import','BAPTEEC Inquiry import: '+summary.added+' added, '+summary.updated+' updated',{importId:id,...summary});
        return {importId:id,summary};
      })();p.result=result;delete p.parsed;res.json(result);
    }catch(e){res.status(e.status||400).json({error:e.message});}
  });
};
module.exports.parse=parse;

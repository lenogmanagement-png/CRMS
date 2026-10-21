'use strict';
const ExcelJS = require('exceljs');
const express = require('express');
const {createHash, randomUUID} = require('node:crypto');
const fields = ['no','serial','drawing','tag','model','partName','partNo','materials','remark'];
const headers = ['No.','Serial No.','Drawing No.','TAG No.','Model No.','Part Name','Part No.','Materials','Remark'];
const norm = value => String(value).normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
const hash = value => createHash('sha256').update(value).digest('hex');
async function parse(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet('BOM');
  if (!sheet) throw new Error('Workbook must contain a BOM worksheet.');
  if (sheet.rowCount > 20003) throw new Error('Maximum 20,000 BOM rows per import.');
  if (headers.some((h,i) => norm(sheet.getRow(3).getCell(i+1).text) !== norm(h))) throw new Error('BOM row 3 must contain: ' + headers.join(', '));
  const rows = [], errors = [], seen = new Map(); let duplicates = 0;
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber <= 3) return;
    const values = fields.map((_,i) => row.getCell(i+1).text.trim());
    if (values.every(v => !v)) return;
    const record = Object.fromEntries(fields.map((f,i) => [f,values[i]]));
    const missing = ['serial','drawing','model','partName','partNo','materials'].filter(f => !record[f]);
    if (missing.length || values.some(v => v.length > 2000) || fields.some((_,i) => row.getCell(i+1).type === ExcelJS.ValueType.Error || row.getCell(i+1).type === ExcelJS.ValueType.Formula)) {
      errors.push({row:rowNumber,message:missing.length ? 'Missing: ' + missing.join(', ') : 'Cells must be plain values of at most 2,000 characters.'}); return;
    }
    const key = hash(JSON.stringify(['serial','drawing','model','partName','partNo'].map(f => norm(record[f]))));
    if (seen.has(key)) {
      // No. is only a display number. Never use it to collapse component identities.
      if (fields.filter(f=>f!=='no').every(f => norm(seen.get(key).record[f]) === norm(record[f]))) duplicates++;
      else errors.push({row:rowNumber,message:'Conflicting duplicate of row ' + seen.get(key).rowNumber + '. Correct the workbook before importing.'});
      return;
    }
    const item = {key,record,rowNumber}; seen.set(key,item); rows.push(item);
  });
  if (!rows.length && !errors.length) throw new Error('BOM worksheet contains no records.');
  return {rows,errors,duplicates};
}
module.exports = function install(app, db, admin) {
  db.exec(`CREATE TABLE IF NOT EXISTS bapteec_bom_imports (
    id TEXT PRIMARY KEY, filename TEXT NOT NULL, hash TEXT NOT NULL, imported_at TEXT NOT NULL,
    user_email TEXT NOT NULL, summary_json TEXT NOT NULL, workbook BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS bapteec_bom_records (
    id TEXT PRIMARY KEY, record_key TEXT NOT NULL UNIQUE, data_json TEXT NOT NULL, version INTEGER NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bapteec_bom_revisions (
    id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES bapteec_bom_records(id),
    import_id TEXT NOT NULL REFERENCES bapteec_bom_imports(id), version INTEGER NOT NULL,
    source_row INTEGER NOT NULL, data_json TEXT NOT NULL, UNIQUE(record_id,version));`);
  const pending = new Map(); let parsing = 0;
  const records = () => db.prepare('SELECT * FROM bapteec_bom_records ORDER BY rowid').all();
  const revision = () => hash(JSON.stringify(records()));
  function plan(parsed) {
    const current = new Map(records().map(r => [r.record_key,r]));
    const summary = {added:0,updated:0,unchanged:0,duplicates:parsed.duplicates,invalid:parsed.errors.length};
    const rows = parsed.rows.map(r => {const old = current.get(r.key); const action = !old ? 'added' : old.data_json === JSON.stringify(r.record) ? 'unchanged' : 'updated'; summary[action]++; return {...r,action,old};});
    summary.skipped = summary.unchanged + summary.duplicates;
    summary.rejected = summary.invalid;
    return {rows,summary};
  }
  const view = admin.requirePerm('equipment','view'), edit = admin.requirePerm('equipment');
  const base = '/api/bapteec-bom';
  app.get(base,view,(req,res)=>res.json({shared:true,records:records().map(r=>({id:r.id,...JSON.parse(r.data_json),version:r.version}))}));
  app.get(base+'/imports',view,(req,res)=>res.json({imports:db.prepare('SELECT id,filename,imported_at,user_email,summary_json FROM bapteec_bom_imports ORDER BY rowid DESC').all().map(r=>({...r,summary:JSON.parse(r.summary_json)}))}));
  app.get(base+'/imports/:id/workbook',view,(req,res)=>{
    const r=db.prepare('SELECT filename,workbook FROM bapteec_bom_imports WHERE id=?').get(req.params.id);
    if(!r)return res.status(404).json({error:'Import not found.'});
    res.set('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(r.filename));
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(r.workbook);
  });
  app.get(base+'/records/:id/history',view,(req,res)=>res.json({history:db.prepare(`SELECT r.version,r.source_row,r.data_json,i.filename,i.user_email,i.imported_at FROM bapteec_bom_revisions r JOIN bapteec_bom_imports i ON i.id=r.import_id WHERE r.record_id=? ORDER BY r.version DESC`).all(req.params.id).map(r=>({...r,data:JSON.parse(r.data_json)}))}));
  app.post(base+'/preview',edit,express.raw({type:'application/octet-stream',limit:'10mb'}),async(req,res)=>{
    for(const [k,p] of pending) if(p.expires<Date.now())pending.delete(k);
    if(parsing>=2 || pending.size>=10)return res.status(429).json({error:'Other imports are pending. Cancel a preview or try again shortly.'});
    parsing++;
    try {
      const filename=decodeURIComponent(req.get('X-Filename')||'').split(/[\\/]/).pop().replace(/[\r\n]/g,'').slice(0,250);
      if(!/\.xlsx$/i.test(filename)||!Buffer.isBuffer(req.body))throw new Error('Upload one .xlsx workbook, maximum 10 MB.');
      const parsed=await parse(req.body), result=plan(parsed);
      const token=parsed.errors.length?null:randomUUID();
      if(token)pending.set(token,{email:req.user.email,expires:Date.now()+900000,revision:revision(),parsed,buffer:req.body,filename});
      res.json({token,summary:result.summary,errors:parsed.errors,rows:result.rows.map(({record,rowNumber,action})=>({record,rowNumber,action}))});
    }catch(e){res.status(400).json({error:e.message});}finally{parsing--;}
  });
  app.delete(base+'/preview/:token',edit,(req,res)=>{if(pending.get(req.params.token)?.email===req.user.email)pending.delete(req.params.token);res.json({ok:true});});
  app.post(base+'/import',edit,(req,res)=>{
    const p=pending.get(req.body?.token);
    if(!p||p.email!==req.user.email||p.expires<Date.now())return res.status(409).json({error:'Preview expired. Upload again.'});
    if(req.body.confirm!==true)return res.status(400).json({error:'Review and confirm the import first.'});
    if(p.result)return res.json(p.result);
    try {
      const result=db.transaction(()=>{
        if(p.revision!==revision()){const e=new Error('BOM records changed after preview. Upload again to review current changes.');e.status=409;throw e;}
        const {rows,summary}=plan(p.parsed),id=randomUUID(),now=new Date().toISOString();
        db.prepare('INSERT INTO bapteec_bom_imports VALUES (?,?,?,?,?,?,?)').run(id,p.filename,hash(p.buffer),now,req.user.email,JSON.stringify(summary),p.buffer);
        for(const row of rows){
          if(row.action==='unchanged')continue;
          const rid=row.old?.id||randomUUID(), version=(row.old?.version||0)+1, data=JSON.stringify(row.record);
          if(!row.old)db.prepare('INSERT INTO bapteec_bom_records VALUES (?,?,?,?,?,?)').run(rid,row.key,data,version,now,now);
          else db.prepare('UPDATE bapteec_bom_records SET data_json=?,version=?,updated_at=? WHERE id=?').run(data,version,now,rid);
          db.prepare('INSERT INTO bapteec_bom_revisions VALUES (?,?,?,?,?,?)').run(randomUUID(),rid,id,version,row.rowNumber,data);
        }
        admin.log(req.user,'equipment','import','BAPTEEC BOM import: '+summary.added+' added, '+summary.updated+' updated',{importId:id,...summary});
        return {importId:id,summary};
      })();
      p.result=result;delete p.buffer;delete p.parsed;res.json(result);
    }catch(e){res.status(e.status||400).json({error:e.message});}
  });
};
module.exports.parse=parse;

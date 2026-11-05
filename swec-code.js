'use strict';
const source=require('./swec-reference/records.json');
const model=require('./public/swec-code-model');
const {randomUUID}=require('node:crypto');
module.exports=function install(app,db,admin){
  db.exec(`CREATE TABLE IF NOT EXISTS swec_code_records(id TEXT PRIMARY KEY,data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS swec_code_sources(id TEXT PRIMARY KEY,filename TEXT NOT NULL,worksheet TEXT NOT NULL);`);
  db.transaction(()=>{
    // Add ownership without rewriting any existing SWEC documents or guessing it.
    if(!db.prepare('PRAGMA table_info(swec_code_records)').all().some(c=>c.name==='entity'))
      db.exec("ALTER TABLE swec_code_records ADD COLUMN entity TEXT CHECK(entity IN ('lsb','lsk','sp'))");
    if(db.prepare('SELECT 1 FROM swec_code_sources WHERE id=?').get('initial-reference'))return;
    const insert=db.prepare('INSERT OR IGNORE INTO swec_code_records(id,data_json) VALUES(?,?)');
    for(const r of source.records)insert.run(r.id,JSON.stringify(r));
    db.prepare('INSERT INTO swec_code_sources VALUES(?,?,?)').run('initial-reference',source.filename,source.worksheet);
  })();
  app.get('/api/swec-code',admin.requirePerm('equipment','view'),(req,res)=>{
    const records=db.prepare('SELECT data_json,entity FROM swec_code_records ORDER BY rowid').all().map(r=>({...JSON.parse(r.data_json),entity:r.entity}));
    res.set('Cache-Control','no-store').json({records,source:db.prepare('SELECT filename,worksheet FROM swec_code_sources WHERE id=?').get('initial-reference'),asOf:model.today()});
  });
  const fail=(message,status=400)=>Object.assign(new Error(message),{status});
  const readRecords=()=>db.prepare('SELECT data_json,entity FROM swec_code_records ORDER BY rowid').all().map(r=>({...JSON.parse(r.data_json),entity:r.entity}));
  function writeRecord(old,input,user){
    if(old&&model.fields.every(([field])=>(old[field]||'')===(input[field]||'')))return {record:old,changed:false};
    const now=new Date().toISOString(),record={...old,...input,id:old?.id||randomUUID(),version:(old?.version||(old?1:0))+1,createdAt:old?.createdAt||now,updatedAt:now,updatedBy:user.email};
    if(old&&(old.validUntil||'')!==input.validUntil){
      record.latestRenewalDate=model.today();
      record.renewals=[...(old.renewals||[]),{date:record.latestRenewalDate,changedAt:now,changedBy:user.email,previousValidUntil:old.validUntil||'',validUntil:input.validUntil}];
    }
    const {entity,...document}=record;
    db.prepare('INSERT INTO swec_code_records(id,data_json,entity) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json,entity=excluded.entity').run(record.id,JSON.stringify(document),entity);
    admin.log(user,'equipment',old?'edit':'add',(old?'Updated':'Created')+' SWEC Code '+(record.supplierCode||record.service),{id:record.id,before:old,after:record});
    return {record,changed:true};
  }
  function save(req,res,update){
    try{
      const result=db.transaction(()=>{
        const saved=update?db.prepare('SELECT data_json,entity FROM swec_code_records WHERE id=?').get(req.params.id):null;
        if(update&&!saved)throw fail('SWEC code not found.',404);
        const old=saved?{...JSON.parse(saved.data_json),entity:saved.entity}:null;
        if(old&&req.body?.version!==(old.version||1))throw fail('This SWEC code changed. Close the form, refresh and review the latest details.',409);
        const input=model.record(req.body,!!old&&!old.supplierCode,!!old&&!old.entity);
        if(input.supplierCode&&db.prepare('SELECT data_json FROM swec_code_records').all().some(row=>{const r=JSON.parse(row.data_json);return r.id!==old?.id&&r.supplierCode?.trim().toUpperCase()===input.supplierCode;}))throw fail('This Supplier Code already exists. Update the existing SWEC code.',409);
        return writeRecord(old,input,req.user);
      })();res.status(update?200:201).json(result);
    }catch(e){res.status(e.status||400).json({error:e.message});}
  }
  app.post('/api/swec-code/records',admin.requirePerm('equipment'),(req,res)=>save(req,res,false));
  app.put('/api/swec-code/records/:id',admin.requirePerm('equipment'),(req,res)=>save(req,res,true));
  require('./swec-code-import')(app,db,admin,{readRecords,writeRecord});
};

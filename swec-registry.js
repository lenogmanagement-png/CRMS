'use strict';
// Multi-entity SWEC data foundation: PLMS master -> Code+MOO -> company registration.
// The legacy swec_code_records table is never rewritten; it stays as the rollback source.
const ExcelJS=require('exceljs');
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');

const WORKBOOK=path.join(__dirname,'swec-reference','SWEC-Masterlist-LSB-LSK-SP.xlsx');
const ENTITIES=[['lsb','LSB'],['lsk','LSK'],['sp','SP']];
const STATUS_LABELS={active:'Active',not_active:'Not Active',pending:'Pending',rejected:'Rejected'};

const normCode=v=>String(v??'').trim().toUpperCase();
const mooKey=v=>String(v??'').trim().toLowerCase().replace(/[\s_-]+/g,'');
const regKey=(entity,code,moo)=>entity+'|'+normCode(code)+'|'+mooKey(moo);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function cellText(v){
  if(v instanceof Date)return v.toISOString().slice(0,10);
  if(v&&typeof v==='object'){
    if(Array.isArray(v.richText))return v.richText.map(t=>t.text).join('').trim();
    if('result'in v||'formula'in v||'sharedFormula'in v)return cellText(v.result??'');
    if('error'in v)return '';
    if('text'in v)return String(v.text).trim();
  }
  return String(v??'').trim();
}
function statusFromText(text){
  const t=String(text||'').trim().toLowerCase();
  if(/^(active|approved)/.test(t))return 'active';
  if(/reject/.test(t))return 'rejected';
  if(/pending|applied|submitted|in progress|processing/.test(t))return 'pending';
  return 'not_active';
}

// ---------- Workbook parsing ----------
function findHeader(sheet,required){
  for(let r=1;r<=Math.min(30,sheet.rowCount);r++){
    const cells=Array.from(sheet.getRow(r).values,cellText);
    if(required.every(label=>cells.some(c=>c.toLowerCase()===label.toLowerCase())))
      return {row:r,col:label=>cells.findIndex(c=>c.toLowerCase()===label.toLowerCase())};
  }
  return null;
}
async function parseWorkbook(input=WORKBOOK){
  const wb=new ExcelJS.Workbook();
  if(Buffer.isBuffer(input))await wb.xlsx.load(input);else await wb.xlsx.readFile(input);
  const errors=[];
  const plmsSheet=wb.getWorksheet('Full PLMS List');
  if(!plmsSheet)throw new Error('Worksheet "Full PLMS List" was not found.');
  const h=findHeader(plmsSheet,['SWEC Code','SWEC Name','Mode of Operation']);
  if(!h)throw new Error('"Full PLMS List" is missing the SWEC Code, SWEC Name and Mode of Operation headers.');
  const cols={code:h.col('SWEC Code'),name:h.col('SWEC Name'),moo:h.col('Mode of Operation'),cat1:h.col('Category (Level 1)'),cat2:h.col('Level 2'),cat3:h.col('Level 3'),description:h.col('Description')};
  const plms=[],seen=new Map();
  for(let r=h.row+1;r<=plmsSheet.rowCount;r++){
    const v=Array.from(plmsSheet.getRow(r).values,cellText),code=normCode(v[cols.code]);
    if(!code)continue;
    const row={row:r,code,name:v[cols.name]||'',moo:v[cols.moo]||'',mooKey:mooKey(v[cols.moo]),cat1:cols.cat1>0?v[cols.cat1]||'':'',cat2:cols.cat2>0?v[cols.cat2]||'':'',cat3:cols.cat3>0?v[cols.cat3]||'':'',description:cols.description>0?v[cols.description]||'':''};
    if(!row.mooKey){errors.push({sheet:'Full PLMS List',row:r,code,message:'Mode of Operation is blank.'});continue;}
    const k=code+'|'+row.mooKey;
    if(seen.has(k)){errors.push({sheet:'Full PLMS List',row:r,code,message:'Repeats row '+seen.get(k)+'.'});continue;}
    seen.set(k,r);plms.push(row);
  }
  const entities={};
  for(const [entity,label]of ENTITIES){
    const sheet=wb.getWorksheet(label);
    if(!sheet)throw new Error('Worksheet "'+label+'" was not found.');
    let expiry='';
    for(let r=1;r<=10;r++){
      const v=Array.from(sheet.getRow(r).values);
      if(/licen[cs]e expiry/i.test(cellText(v[1])))expiry=v.slice(2).map(cellText).find(x=>/^\d{4}-\d{2}-\d{2}$/.test(x))||'';
    }
    const eh=findHeader(sheet,['SWEC Code','Mode of Operation']);
    if(!eh)throw new Error('"'+label+'" is missing the SWEC Code and Mode of Operation headers.');
    const rows=[];
    for(let r=eh.row+1;r<=sheet.rowCount;r++){
      const v=Array.from(sheet.getRow(r).values,cellText),code=normCode(v[eh.col('SWEC Code')]);
      if(code)rows.push({row:r,code,moo:v[eh.col('Mode of Operation')]||'',mooKey:mooKey(v[eh.col('Mode of Operation')])});
    }
    entities[entity]={sheet:label,expiry,rows};
  }
  return {filename:path.basename(typeof input==='string'?input:'upload.xlsx'),plms,entities,errors};
}

// ---------- Migration plan (pure, no writes) ----------
// Agreed remarks so the original 228 entries can be tracked in the new records.
const REMARKS={active:'Active SWEC – on LSB tab',notActive:'Not Active – not on LSB tab',added:'New – from LSB tab'};
function buildPlan(parsed,legacy){
  const masters=new Map(),moos=new Map();
  for(const r of parsed.plms){
    if(!masters.has(r.code))masters.set(r.code,{code:r.code,name:r.name,cat1:r.cat1,cat2:r.cat2,cat3:r.cat3,description:r.description,kind:/S$/.test(r.code)?'S':/P$/.test(r.code)?'P':''});
    moos.set(r.code+'|'+r.mooKey,{code:r.code,moo:r.moo,mooKey:r.mooKey,name:r.name,description:r.description,cat3:r.cat3});
  }
  const registrations=[],byKey=new Map(),byEntityCode=new Map(),skipped=[],blockers=[];
  const add=reg=>{registrations.push(reg);byKey.set(regKey(reg.entity,reg.code||'',reg.mooKey),reg);if(reg.code){const k=reg.entity+'|'+reg.code;byEntityCode.set(k,[...(byEntityCode.get(k)||[]),reg]);}};
  for(const [entity,label]of ENTITIES){
    for(const row of parsed.entities[entity].rows){
      const base={entity:label,sheet:label,row:row.row,code:row.code,moo:row.moo};
      if(!row.mooKey){skipped.push({...base,reason:'Skipped – Mode of Operation missing'});continue;}
      const moo=moos.get(row.code+'|'+row.mooKey);
      if(!moo){skipped.push({...base,reason:'Skipped – Code + MOO not found in PLMS list'});continue;}
      if(byKey.has(regKey(entity,row.code,row.mooKey))){skipped.push({...base,reason:'Skipped – repeated on the '+label+' tab'});continue;}
      add({id:'swec-'+entity+'-'+row.code+'-'+row.mooKey,entity,code:row.code,moo:moo.moo,mooKey:row.mooKey,status:'active',source:'workbook',sourceRow:label+'!'+row.row,legacyId:null,data:{service:moo.name}});
    }
  }
  const outcomes=[];
  for(const rec of legacy){
    const entity=rec.entity||'lsb',code=normCode(rec.supplierCode),{entity:_drop,...doc}=rec;
    const migratedFrom={legacyId:rec.id,moo:rec.moo||'',applicationStatus:rec.applicationStatus||'',entity:rec.entity};
    const base={legacyId:rec.id,code,service:rec.service||'',originalMoo:rec.moo||'',entity:entity.toUpperCase(),entityAssumed:!rec.entity,originalStatus:rec.applicationStatus||''};
    if(!code){
      add({id:rec.id,entity,code:null,moo:'',mooKey:'',status:'not_active',source:'crm',legacyId:rec.id,data:{...doc,migrationRemark:REMARKS.notActive,migratedFrom}});
      outcomes.push({...base,outcome:'not_active',newMoo:'',newStatus:'Not Active',remark:REMARKS.notActive,note:'Not on the '+entity.toUpperCase()+' tab – no SWEC code in the CRM'});continue;
    }
    const candidates=byEntityCode.get(entity+'|'+code)||[];
    const target=candidates.find(r=>r.mooKey===mooKey(rec.moo)&&!r.legacyId)||(candidates.length===1&&!candidates[0].legacyId?candidates[0]:null);
    if(target){
      const corrected=target.mooKey!==mooKey(rec.moo);
      target.id=rec.id;target.legacyId=rec.id;target.source='workbook+crm';
      target.data={...doc,migrationRemark:REMARKS.active,migratedFrom};
      outcomes.push({...base,outcome:corrected?'moo_corrected':'matched',newMoo:target.moo,newStatus:'Active',remark:REMARKS.active,note:corrected?'MOO corrected from '+(rec.moo||'blank')+' to '+target.moo+' (workbook)':'Matched '+target.sourceRow});
      continue;
    }
    const plmsMoos=[...moos.values()].filter(m=>m.code===code);
    const moo=plmsMoos.find(m=>m.mooKey===mooKey(rec.moo));
    const key=regKey(entity,code,rec.moo);
    if(byKey.has(key)){
      blockers.push({legacyId:rec.id,code,message:'Another entry already uses '+entity.toUpperCase()+' + '+code+' + '+(rec.moo||'blank MOO')+'.'});
      outcomes.push({...base,outcome:'blocked',newMoo:'',newStatus:'',note:'Duplicate key – must be resolved before loading'});continue;
    }
    add({id:rec.id,entity,code,moo:moo?moo.moo:(rec.moo||''),mooKey:mooKey(rec.moo),status:'not_active',source:'crm',legacyId:rec.id,data:{...doc,migrationRemark:REMARKS.notActive,migratedFrom}});
    outcomes.push({...base,outcome:'not_active',newMoo:moo?moo.moo:(rec.moo||''),newStatus:'Not Active',remark:REMARKS.notActive,note:'Not on the '+entity.toUpperCase()+' tab – no application made yet'+(plmsMoos.length?'':' (code not in PLMS list)')});
  }
  const newLsb=registrations.filter(r=>r.source==='workbook'&&r.entity==='lsb'&&legacy.length);
  for(const r of newLsb)r.data={...r.data,migrationRemark:REMARKS.added};
  const added=newLsb.map(r=>({entity:'LSB',code:r.code,moo:r.moo,sourceRow:r.sourceRow,remark:REMARKS.added}));
  // Coverage from active registrations (what the workbook's All Entities tab shows).
  const held=new Map();
  for(const r of registrations)if(r.status==='active'){const k=r.code+'|'+r.mooKey;held.set(k,[...(held.get(k)||[]),r.entity]);}
  const exclusive={lsb:0,lsk:0,sp:0};for(const list of held.values())if(list.length===1)exclusive[list[0]]++;
  const perEntity={};
  for(const [entity,label]of ENTITIES){
    const regs=registrations.filter(r=>r.entity===entity);
    perEntity[entity]={label,licenceExpiry:parsed.entities[entity].expiry,workbookRows:parsed.entities[entity].rows.length,skipped:skipped.filter(s=>s.entity===label).length,
      active:regs.filter(r=>r.status==='active').length,notActive:regs.filter(r=>r.status==='not_active').length,noCode:regs.filter(r=>!r.code).length,total:regs.length};
  }
  const count=(list,fn)=>list.reduce((m,x)=>(m[fn(x)]=(m[fn(x)]||0)+1,m),{});
  const summary={
    workbook:parsed.filename,
    plms:{codes:masters.size,rows:moos.size,products:[...masters.values()].filter(m=>m.kind==='P').length,services:[...masters.values()].filter(m=>m.kind==='S').length,byMoo:count(parsed.plms,r=>r.moo),categories:new Set(parsed.plms.map(r=>r.cat1)).size,errors:parsed.errors.length},
    perEntity,
    coverage:{combinationsHeld:held.size,heldBy3:[...held.values()].filter(l=>l.length===3).length,heldBy2:[...held.values()].filter(l=>l.length===2).length,heldBy1:[...held.values()].filter(l=>l.length===1).length,exclusive,notHeld:moos.size-held.size},
    legacy:{total:legacy.length,entityAssumed:legacy.filter(r=>!r.entity).length,...Object.fromEntries(['matched','moo_corrected','not_active','blocked'].map(k=>[k,outcomes.filter(o=>o.outcome===k).length]))},
    registrations:registrations.length,addedFromWorkbook:added.length,skipped:skipped.length,blockers:blockers.length
  };
  const plan={summary,masters:[...masters.values()],moos:[...moos.values()],licences:ENTITIES.map(([e])=>({entity:e,expiry:parsed.entities[e].expiry})),registrations,outcomes,added,skipped,blockers,plmsErrors:parsed.errors};
  plan.hash=hash({m:plan.masters,o:plan.moos,l:plan.licences,r:registrations.map(r=>[r.id,r.entity,r.code,r.mooKey,r.status,r.data]),legacy});
  return plan;
}

// ---------- Database ----------
const REGISTRY_TABLES=['swec_master','swec_moo','swec_licences','swec_registrations','swec_registry_state'];
const ready=db=>{const have=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));return REGISTRY_TABLES.every(t=>have.has(t));};
function install(db){
  // Production opens the verified snapshot query_only during startup and pins its
  // schema, where even a no-op INSERT OR IGNORE fails and startup would loop.
  // Like trading record remarks, missing tables are left for a planned snapshot
  // migration: until then the page keeps the original SWEC list and loading the
  // new data reports that a database update is required.
  if(ready(db)&&db.prepare('SELECT 1 FROM swec_registry_state WHERE id=1').get())return;
  if(db.pragma('query_only',{simple:true}))return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS swec_master(code TEXT PRIMARY KEY,name TEXT NOT NULL,category1 TEXT,category2 TEXT,category3 TEXT,description TEXT,kind TEXT,plms_status TEXT NOT NULL DEFAULT 'current',updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS swec_moo(code TEXT NOT NULL REFERENCES swec_master(code),moo_key TEXT NOT NULL,moo TEXT NOT NULL,plms_status TEXT NOT NULL DEFAULT 'current',updated_at TEXT NOT NULL,PRIMARY KEY(code,moo_key));
    CREATE TABLE IF NOT EXISTS swec_licences(entity TEXT PRIMARY KEY CHECK(entity IN ('lsb','lsk','sp')),licence_no TEXT,expiry TEXT,updated_at TEXT NOT NULL,updated_by TEXT);
    CREATE TABLE IF NOT EXISTS swec_registrations(id TEXT PRIMARY KEY,entity TEXT NOT NULL CHECK(entity IN ('lsb','lsk','sp')),code TEXT,moo_key TEXT NOT NULL DEFAULT '',moo TEXT NOT NULL DEFAULT '',status TEXT NOT NULL CHECK(status IN ('active','not_active','pending','rejected')),legacy_id TEXT,source TEXT,data_json TEXT NOT NULL,UNIQUE(entity,code,moo_key));
    CREATE TABLE IF NOT EXISTS swec_registry_state(id INTEGER PRIMARY KEY CHECK(id=1),source TEXT NOT NULL DEFAULT 'legacy' CHECK(source IN ('legacy','registry')),applied_at TEXT,applied_by TEXT,report_hash TEXT,receipt_json TEXT);
    INSERT OR IGNORE INTO swec_registry_state(id,source) VALUES(1,'legacy');`);
}
const NOT_INSTALLED={id:1,source:'legacy',applied_at:null,applied_by:null,report_hash:null,receipt_json:null,unavailable:true};
const state=db=>ready(db)?db.prepare('SELECT * FROM swec_registry_state WHERE id=1').get():NOT_INSTALLED;
const requireReady=db=>{if(!ready(db))throw Object.assign(new Error('The new SWEC data needs a database update before it can be loaded. The original SWEC list is still in use.'),{status:503});};
function apply(db,plan,user,now=new Date().toISOString()){
  requireReady(db);
  if(plan.blockers.length)throw Object.assign(new Error('Resolve the '+plan.blockers.length+' blocked entries before loading.'),{status:409});
  return db.transaction(()=>{
    const inserted={masters:0,moos:0,licences:0,registrations:0};
    const m=db.prepare('INSERT OR IGNORE INTO swec_master(code,name,category1,category2,category3,description,kind,updated_at) VALUES(?,?,?,?,?,?,?,?)');
    for(const r of plan.masters)inserted.masters+=m.run(r.code,r.name,r.cat1,r.cat2,r.cat3,r.description,r.kind,now).changes;
    const o=db.prepare('INSERT OR IGNORE INTO swec_moo(code,moo_key,moo,updated_at) VALUES(?,?,?,?)');
    for(const r of plan.moos)inserted.moos+=o.run(r.code,r.mooKey,r.moo,now).changes;
    const l=db.prepare('INSERT OR IGNORE INTO swec_licences(entity,expiry,updated_at,updated_by) VALUES(?,?,?,?)');
    for(const r of plan.licences)inserted.licences+=l.run(r.entity,r.expiry||null,now,user.email).changes;
    const g=db.prepare('INSERT OR IGNORE INTO swec_registrations(id,entity,code,moo_key,moo,status,legacy_id,source,data_json) VALUES(?,?,?,?,?,?,?,?,?)');
    for(const r of plan.registrations){
      // A row can be skipped because its id or its key already exists (previous load or a later edit).
      inserted.registrations+=g.run(r.id,r.entity,r.code,r.mooKey,r.moo,r.status,r.legacyId,r.source,JSON.stringify({...r.data,sourceRow:r.data.sourceRow??r.sourceRow,loadedAt:now})).changes;
    }
    const previous=state(db);
    const receipt={appliedAt:previous.applied_at||now,appliedBy:previous.applied_by||user.email,reportHash:plan.hash,inserted,alreadyLoaded:!!previous.applied_at,summary:plan.summary};
    db.prepare("UPDATE swec_registry_state SET source='registry',applied_at=?,applied_by=?,report_hash=?,receipt_json=? WHERE id=1").run(receipt.appliedAt,receipt.appliedBy,plan.hash,JSON.stringify(receipt));
    return receipt;
  })();
}
function setSource(db,source){
  requireReady(db);
  if(!['legacy','registry'].includes(source))throw Object.assign(new Error('Choose legacy or registry.'),{status:400});
  if(source==='registry'&&!state(db).applied_at)throw Object.assign(new Error('Load the new SWEC data before switching to it.'),{status:409});
  db.prepare('UPDATE swec_registry_state SET source=? WHERE id=1').run(source);
}

// ---------- Compatibility layer for the current SWEC Code page ----------
function readRegistry(db){
  const licences=Object.fromEntries(db.prepare('SELECT entity,expiry FROM swec_licences').all().map(l=>[l.entity,l.expiry||'']));
  const masters=new Map(db.prepare('SELECT code,name,category1 FROM swec_master').all().map(m=>[m.code,m]));
  return db.prepare('SELECT * FROM swec_registrations ORDER BY rowid').all().map(r=>{
    const data=JSON.parse(r.data_json),master=r.code?masters.get(r.code):null;
    return {...data,id:r.id,entity:r.entity,supplierCode:r.code||'',moo:r.moo,service:data.service||master?.name||'',
      applicationStatus:STATUS_LABELS[r.status],registrationStatus:r.status,
      validUntil:data.validUntil||(r.status==='active'?licences[r.entity]||'':''),
      licenceExpiry:licences[r.entity]||'',category:master?.category1||'',inPlms:!!(r.code&&db.prepare('SELECT 1 FROM swec_moo WHERE code=? AND moo_key=?').get(r.code,r.moo_key)),
      version:data.version||1};
  });
}
function findRegistryConflict(db,id,input){
  if(!input.supplierCode)return null;
  return db.prepare('SELECT id FROM swec_registrations WHERE entity=? AND code=? AND moo_key=? AND id<>?').get(input.entity,input.supplierCode,mooKey(input.moo),id||'');
}
function saveRegistry(db,record){
  const licence=db.prepare('SELECT expiry FROM swec_licences WHERE entity=?').get(record.entity)?.expiry||'';
  const status=statusFromText(record.applicationStatus);
  const canonical=record.supplierCode?db.prepare('SELECT moo FROM swec_moo WHERE code=? AND moo_key=?').get(record.supplierCode,mooKey(record.moo)):null;
  const {entity,registrationStatus,licenceExpiry,category,inPlms,needsReview,...data}=record;
  // Active rows follow the company licence date unless a different date was entered.
  if(status==='active'&&data.validUntil===licence)data.validUntil='';
  data.moo=canonical?.moo||record.moo||'';
  db.prepare(`INSERT INTO swec_registrations(id,entity,code,moo_key,moo,status,source,data_json) VALUES(?,?,?,?,?,?,'crm',?)
    ON CONFLICT(id) DO UPDATE SET entity=excluded.entity,code=excluded.code,moo_key=excluded.moo_key,moo=excluded.moo,status=excluded.status,data_json=excluded.data_json`)
    .run(record.id,entity,record.supplierCode||null,mooKey(record.moo),data.moo,status,JSON.stringify(data));
}

module.exports={REMARKS,WORKBOOK,ENTITIES,STATUS_LABELS,normCode,mooKey,regKey,statusFromText,parseWorkbook,buildPlan,install,state,apply,setSource,readRegistry,findRegistryConflict,saveRegistry};

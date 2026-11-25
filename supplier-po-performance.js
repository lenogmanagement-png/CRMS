'use strict';
const express=require('express'),ExcelJS=require('exceljs');
const {randomUUID,createHash}=require('node:crypto');
const model=require('./public/supplier-po-performance-model');
const fields=[['Supplier PO No.','supplierPo'],['Supplier','supplier'],['Customer','customer'],['Procurement PIC','pic'],['PO Date','poDate'],['Expected Delivery Date','expectedDate'],['Delivery State','deliveryState']];
const validReference=v=>!!model.norm(v)&&!/^(?:N\/?A|NULL|UNDEFINED|-)$/i.test(String(v).trim())&&!/[\x00-\x1f]/.test(String(v))&&(typeof v!=='number'||Number.isSafeInteger(v)&&v>0);
// LSB and LSK exports share one layout; their PO numbering tells them apart.
const entityFromPo=v=>{const po=model.norm(v);return /^SKPO-\d{4}_/.test(po)?'lsk':/^PO-\d{4}_/.test(po)?'lsb':null;};
// "-R1", "-R2" … mark a revision of the same PO; the highest revision replaces earlier ones.
const revisionOf=v=>{const po=model.norm(v),m=po.match(/^(.+?)[-_ ]R(\d+)$/);return m?{base:m[1],rev:Number(m[2])}:{base:po,rev:0};};
const delivered=new Set(['Fully Delivered','Delivered']);
function combineLines(d,lines,b,p,errors){
  const col=key=>lines.map(c=>c[b.mapping[key]]??'');
  const distinct=values=>{const seen=new Map();for(const v of values){const n=model.norm(v);if(n&&!seen.has(n))seen.set(n,String(v).trim());}return [...seen.values()];};
  const suppliers=distinct(col('supplier'));if(suppliers.length>1)errors.push('Lines for this PO list different suppliers: '+suppliers.join(', ')+'.');
  d.supplier=suppliers[0]||'';d.customer=distinct(col('customer')).join(' / ');
  const pics=col('pic').map(v=>String(v).trim()).filter(Boolean),tally=new Map();for(const v of pics)tally.set(v,(tally.get(v)||0)+1);
  d.pic=[...tally].sort((x,y)=>y[1]-x[1])[0]?.[0]||'';
  for(const [key,latest]of [['poDate',false],['expectedDate',true]]){
    if(b.mapping[key]==null||b.mapping[key]<0)continue;
    const raws=col(key).filter(v=>String(v).trim()),bad=raws.find(v=>!model.date(v,b.dateFormat,p.date1904));
    if(bad!==undefined){d[key]=bad;continue;}
    const sorted=raws.map(v=>[model.date(v,b.dateFormat,p.date1904),v]).sort((x,y)=>x[0].localeCompare(y[0]));d[key]=(latest?sorted.at(-1):sorted[0])?.[1]??'';
  }
  const raw=col('deliveryState'),mapped=raw.map(v=>b.statusMapping?.[String(v)]),unmapped=raw.find((v,i)=>!model.states.includes(mapped[i]));
  if(unmapped!==undefined){d.deliveryState=unmapped;d.combinedState=null;return;}
  const states=new Set(mapped);
  d.combinedState=states.size===1?mapped[0]:[...states].some(s=>delivered.has(s)||s==='Partially Delivered')?'Partially Delivered':'Outstanding';
  d.deliveryState=raw[0];
}
module.exports=function(app,db,admin){
  // Monitoring owns its data lifecycle; financial masterlists are never read or written.
  db.exec(`CREATE TABLE IF NOT EXISTS po_monitoring_records (
    id TEXT PRIMARY KEY, entity TEXT NOT NULL, po_key TEXT NOT NULL,
    data_json TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
    source_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(entity,po_key)
  );
  CREATE TABLE IF NOT EXISTS po_monitoring_imports (
    id TEXT PRIMARY KEY, imported_at TEXT NOT NULL, user_email TEXT NOT NULL,
    filename TEXT NOT NULL, sheet_name TEXT NOT NULL,
    summary_json TEXT NOT NULL, source_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS po_monitoring_revisions (
    record_id TEXT NOT NULL REFERENCES po_monitoring_records(id),
    revision INTEGER NOT NULL, data_json TEXT NOT NULL, source_json TEXT NOT NULL,
    archived_at TEXT NOT NULL, PRIMARY KEY(record_id,revision)
  );
  CREATE TABLE IF NOT EXISTS po_monitoring_formats (
    id TEXT PRIMARY KEY, signature TEXT NOT NULL, config_json TEXT NOT NULL,
    verified_by TEXT NOT NULL, verified_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS po_monitoring_format_signature ON po_monitoring_formats(signature);
  CREATE TABLE IF NOT EXISTS po_monitoring_entity_preferences (
    signature TEXT NOT NULL, user_email TEXT NOT NULL, entity TEXT NOT NULL,
    updated_at TEXT NOT NULL, PRIMARY KEY(signature,user_email)
  );`);
  const pending=new Map(),ttl=15*60*1000;
  const observations=()=>db.prepare('SELECT * FROM po_monitoring_records ORDER BY entity,po_key').all().map(r=>({...r,data:JSON.parse(r.data_json)}));
  const revision=()=>createHash('sha256').update(JSON.stringify(db.prepare('SELECT id,revision FROM po_monitoring_records ORDER BY id').all())).digest('hex');
  const dashboard=()=>{const asOf=new Date().toISOString().slice(0,10);return {asOf,...model.records(observations().filter(r=>!r.data.archived),asOf)};};
  const cleanup=()=>{for(const [k,p] of pending)if(p.expires<Date.now())pending.delete(k);};
  function owned(req,token){const p=pending.get(token);if(!p||p.email!==req.user.email||p.expires<Date.now())throw Object.assign(new Error('Upload preview expired. Upload and preview again.'),{status:409});return p;}
  const fail=(res,e)=>res.status(e.status||400).json({error:e.message});
  app.get('/api/supplier-po-performance',admin.requirePerm('supplier_po_performance','view'),(req,res)=>res.json({...dashboard(),uploadEntity:db.prepare('SELECT entity FROM po_monitoring_entity_preferences WHERE user_email=? ORDER BY updated_at DESC LIMIT 1').get(req.user.email)?.entity||null}));
  app.get('/api/supplier-po-performance/imports',admin.requirePerm('supplier_po_performance','view'),(req,res)=>{
    res.json({imports:db.prepare('SELECT id,imported_at,user_email,filename,sheet_name,summary_json FROM po_monitoring_imports ORDER BY rowid DESC').all().map(r=>({id:r.id,importedAt:r.imported_at,userEmail:r.user_email,filename:r.filename,sheetName:r.sheet_name,summary:JSON.parse(r.summary_json)}))});
  });
  app.get('/api/supplier-po-performance/imports/:id/source',admin.requirePerm('supplier_po_performance','view'),(req,res)=>{
    const r=db.prepare('SELECT source_json FROM po_monitoring_imports WHERE id=?').get(req.params.id);
    if(!r)return res.status(404).json({error:'Monitoring import not found.'});res.json({source:JSON.parse(r.source_json)});
  });
  app.get('/api/supplier-po-performance/records/:id/history',admin.requirePerm('supplier_po_performance','view'),(req,res)=>{
    const r=db.prepare('SELECT * FROM po_monitoring_records WHERE id=?').get(req.params.id);
    if(!r)return res.status(404).json({error:'Monitoring PO not found.'});
    const old=db.prepare('SELECT * FROM po_monitoring_revisions WHERE record_id=? ORDER BY revision DESC').all(r.id);
    res.json({versions:[r,...old].map(v=>({revision:v.revision,data:JSON.parse(v.data_json),source:JSON.parse(v.source_json),savedAt:v.updated_at||v.archived_at}))});
  });
  // Notes append to the latest record independently of delivery edits and imports.
  app.post('/api/supplier-po-performance/records/:id/notes',admin.requirePerm('supplier_po_performance'),(req,res)=>{
    try{
      const b=req.body||{};
      if(Object.keys(b).some(k=>!['note','requestId'].includes(k))||typeof b.note!=='string'||!b.note.trim()||b.note.length>4000)throw new Error('Enter a management note of 1 to 4,000 characters.');
      if(typeof b.requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(b.requestId))throw new Error('A valid note request ID is required.');
      const result=db.transaction(()=>{
        const old=db.prepare('SELECT * FROM po_monitoring_records WHERE id=?').get(req.params.id);
        if(!old)throw Object.assign(new Error('Monitoring PO not found.'),{status:404});
        const data=JSON.parse(old.data_json),notes=data.managementNotes||[],text=b.note.trim(),existing=notes.find(n=>n.id===b.requestId);
        if(existing){
          if(existing.updatedBy!==req.user.email||existing.note!==text)throw Object.assign(new Error('This note request was already used. Start a new note.'),{status:409});
          return dashboard();
        }
        const ts=new Date().toISOString(),entry={id:b.requestId,supplierPo:data.supplierPo,note:text,updatedBy:req.user.email,updatedName:req.user.name||req.user.email,updatedAt:ts};
        data.managementNotes=[...notes,entry];
        db.prepare('INSERT INTO po_monitoring_revisions VALUES (?,?,?,?,?)').run(old.id,old.revision,old.data_json,old.source_json,ts);
        db.prepare('UPDATE po_monitoring_records SET data_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(data),ts,old.id);
        admin.log(req.user,'supplier_po_performance','update','Supplier PO management note added',{recordId:old.id,entity:old.entity,...entry});
        return dashboard();
      })();
      res.json(result);
    }catch(e){fail(res,e);}
  });
  app.patch('/api/supplier-po-performance/records/:id/delivery',admin.requirePerm('supplier_po_performance'),(req,res)=>{
    try{
      const result=db.transaction(()=>{
        const old=db.prepare('SELECT * FROM po_monitoring_records WHERE id=?').get(req.params.id);
        if(!old)throw Object.assign(new Error('Monitoring PO not found.'),{status:404});
        const b=req.body||{},allowed=['revision','deliveryState','actualDeliveryDate','deliveryRemarks','deliveredQuantity','receivedItems'];
        if(Object.keys(b).some(k=>!allowed.includes(k)))throw new Error('Only delivery fields may be updated.');
        if(!Number.isSafeInteger(b.revision)||b.revision!==old.revision)throw Object.assign(new Error('This PO changed. Refresh and review it before saving.'),{status:409});
        if(!['Outstanding','Partially Delivered','Delivered','Cancelled'].includes(b.deliveryState))throw new Error('Select a valid delivery status.');
        const data=JSON.parse(old.data_json),previous=data.monitoring||{},today=new Date().toISOString().slice(0,10);
        const actual=(Object.hasOwn(b,'actualDeliveryDate')?b.actualDeliveryDate:previous.actualDeliveryDate)||null;
        if(actual&&(typeof actual!=='string'||model.date(actual)!==actual||actual>today))throw new Error('Enter a valid actual delivery date on or before today.');
        if(b.deliveryState==='Delivered'&&!actual)throw new Error('Actual Delivery Date is required for Delivered POs.');
        if(actual&&model.date(previous.poDate)&&actual<previous.poDate)throw new Error('Actual Delivery Date cannot precede PO Date.');
        for(const key of ['deliveryRemarks','receivedItems'])if(b[key]!=null&&(typeof b[key]!=='string'||b[key].length>4000))throw new Error('Delivery remarks and received items must be text of at most 4,000 characters.');
        const suppliedQuantity=Object.hasOwn(b,'deliveredQuantity')?b.deliveredQuantity:previous.deliveredQuantity;
        const quantity=suppliedQuantity==null||suppliedQuantity===''?null:suppliedQuantity;
        if(quantity!==null&&(typeof quantity!=='number'||!Number.isFinite(quantity)||quantity<0))throw new Error('Delivered quantity must be a nonnegative number.');
        const ts=new Date().toISOString(),audit={supplierPo:data.supplierPo,previousStatus:previous.deliveryState||'Unknown',newStatus:b.deliveryState,actualDeliveryDate:actual,updatedBy:req.user.email,updatedTimestamp:ts};
        data.monitoring={...previous,deliveryState:b.deliveryState,actualDeliveryDate:actual,deliveryRemarks:b.deliveryRemarks??previous.deliveryRemarks??'',deliveredQuantity:quantity,receivedItems:b.receivedItems??previous.receivedItems??'',deliveryUpdatedBy:req.user.email,deliveryUpdatedAt:ts,deliveryAudit:[...(previous.deliveryAudit||[]),audit],reviewFlags:(previous.reviewFlags||[]).filter(f=>f.field!=='deliveryState')};
        db.prepare('INSERT INTO po_monitoring_revisions VALUES (?,?,?,?,?)').run(old.id,old.revision,old.data_json,old.source_json,ts);
        db.prepare('UPDATE po_monitoring_records SET data_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(data),ts,old.id);
        admin.log(req.user,'supplier_po_performance','update','Supplier PO delivery status updated', {recordId:old.id,entity:old.entity,...audit,deliveryRemarks:data.monitoring.deliveryRemarks,deliveredQuantity:quantity,receivedItems:data.monitoring.receivedItems});
        return dashboard();
      })();
      res.json(result);
    }catch(e){fail(res,e);}
  });
  app.patch('/api/supplier-po-performance/records/:id/follow-up',admin.requirePerm('supplier_po_performance'),(req,res)=>{
    try{
      const b=req.body||{};
      if(Object.keys(b).some(k=>!['revision','nextFollowUpDate'].includes(k))||!Object.hasOwn(b,'nextFollowUpDate'))
        throw new Error('Supply only the next follow-up date and record revision.');
      const next=b.nextFollowUpDate===''||b.nextFollowUpDate===null?null:b.nextFollowUpDate;
      if(next!==null&&(typeof next!=='string'||model.date(next)!==next))throw new Error('Enter a valid next follow-up date or leave it blank.');
      const result=db.transaction(()=>{
        const old=db.prepare('SELECT * FROM po_monitoring_records WHERE id=?').get(req.params.id);
        if(!old)throw Object.assign(new Error('Monitoring PO not found.'),{status:404});
        if(!Number.isSafeInteger(b.revision)||b.revision!==old.revision)
          throw Object.assign(new Error('This PO changed. Reopen its details and review the latest values before saving.'),{status:409});
        const data=JSON.parse(old.data_json),ts=new Date().toISOString();
        const previous=data.followUp?.nextFollowUpDate||null;
        data.followUp={nextFollowUpDate:next,updatedAt:ts,updatedBy:req.user.email};
        db.prepare('INSERT INTO po_monitoring_revisions VALUES (?,?,?,?,?)').run(old.id,old.revision,old.data_json,old.source_json,ts);
        db.prepare('UPDATE po_monitoring_records SET data_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(data),ts,old.id);
        admin.log(req.user,'supplier_po_performance','update','Supplier PO follow-up date updated',{
          recordId:old.id,entity:old.entity,previousDate:previous,nextFollowUpDate:next
        });
        return dashboard();
      })();
      res.json(result);
    }catch(e){fail(res,e);}
  });
  async function inspect(req){
      cleanup();if([...pending.values()].filter(p=>!p.result&&!p.importId).length>=10)throw new Error('Too many pending uploads. Cancel a preview or wait 15 minutes.');
      if(!Buffer.isBuffer(req.body)||!req.body.length)throw new Error('Upload an .xlsx workbook.');
      const book=new ExcelJS.Workbook();await book.xlsx.load(req.body);
      const sheet=book.getWorksheet('PO Monitoring Report');if(!sheet)throw new Error('Required worksheet "PO Monitoring Report" was not found.');
      if(sheet.rowCount>10030||sheet.columnCount>100)throw new Error('Use up to 10,000 data rows and 100 columns.');
      function cellValue(cell){const v=cell.value;if(v==null)return '';if(v instanceof Date)return v.toISOString().slice(0,10);if(typeof v==='object'){if('formula'in v||'sharedFormula'in v)throw new Error('Formula cells require verified values. Paste values into the monitoring worksheet before uploading.');if(v.richText)return v.richText.map(r=>r.text).join('');throw new Error('Unsupported Excel cell at '+cell.address+'. Use text, numbers or dates.');}if(!['string','number'].includes(typeof v)||String(v).length>2000)throw new Error('Unsupported cell at '+cell.address);return v;}
      const rows=Array.from({length:sheet.rowCount},(_,i)=>Array.from({length:sheet.columnCount},(_,j)=>cellValue(sheet.getCell(i+1,j+1))));
      if(Buffer.byteLength(JSON.stringify(rows))>12*1024*1024)throw new Error('Worksheet is too large.');
      cleanup();if([...pending.values()].filter(p=>!p.result&&!p.importId).length>=10)throw new Error('Too many pending uploads.');
      const token=randomUUID();let filename;try{filename=decodeURIComponent(req.get('X-Filename')||'Monitoring.xlsx');}catch{filename='Monitoring.xlsx';}
      pending.set(token,{email:req.user.email,expires:Date.now()+ttl,rows,filename:filename.slice(0,250),date1904:!!book.properties.date1904});
      return {token,fields,rows,sheetName:sheet.name};
  }
  app.post('/api/supplier-po-performance/inspect',admin.requirePerm('supplier_po_performance'),express.raw({type:'application/octet-stream',limit:'10mb'}),async(req,res)=>{
    try{res.json(await inspect(req));}catch(e){fail(res,e);}
  });
  app.delete('/api/supplier-po-performance/preview/:token',admin.requirePerm('supplier_po_performance'),(req,res)=>{const p=pending.get(req.params.token);if(p?.email===req.user.email&&!p.importId)pending.delete(req.params.token);res.json({ok:true});});
  function buildPlan(p,b){
      if(p.importId||p.result)throw new Error('This upload was already saved. Upload again for another preview.');
      delete p.plan;
      const columnEntity=b.entityColumn!=null&&b.entityColumn!==-1;
      if(!columnEntity&&!['lsb','lsk','sp'].includes(b.entity))throw new Error('Select the source entity.');
      if(!Number.isInteger(b.headerRow)||b.headerRow<1||b.headerRow>=p.rows.length||p.rows.length-b.headerRow>10000)throw new Error('Choose a valid header row with up to 10,000 data rows.');
      if(!['ISO','DMY','MDY','UNVERIFIED'].includes(b.dateFormat))throw new Error('Select the verified date format.');
      const width=p.rows[b.headerRow-1].length,indexes=[];
      for(const [label,key]of fields){const i=b.mapping?.[key];if(['poDate','expectedDate'].includes(key)&&i===-1)continue;if(!Number.isInteger(i)||i<0||i>=width)throw new Error('Map '+label+'.');indexes.push(i);}
      if(columnEntity){if(!Number.isInteger(b.entityColumn)||b.entityColumn<0||b.entityColumn>=width)throw new Error('Map the entity column.');indexes.push(b.entityColumn);}
      if(new Set(indexes).size!==indexes.length)throw new Error('Map each source column only once.');
      if(b.confirmMappings!==true||b.confirmWholePo!==true||b.confirmDates!==true||typeof b.evidence!=='string'||!b.evidence.trim()||b.evidence.length>1000)throw new Error('Confirm column meanings, one row per whole PO, expected-date verification and a verification reference before previewing.');
      const all=observations(),groups=new Map();for(const r of all){const k=model.key(r.entity,r.data.supplierPo);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
      const source=p.rows.slice(b.headerRow),lineGroups=new Map();let awaitingSupplierPo=0;
      const entityFor=cells=>columnEntity?(Object.hasOwn(b.entityMapping||{},String(cells[b.entityColumn]??''))?b.entityMapping[String(cells[b.entityColumn]??'')]:null):b.entity;
      // Line-item exports repeat a PO once per line; those lines are combined into one PO.
      // Lines without a Supplier PO number are customer orders still awaiting a supplier PO.
      source.forEach((cells,index)=>{
        if(!cells.some(v=>String(v).trim()))return;
        if(!String(cells[b.mapping.supplierPo]??'').trim()){awaitingSupplierPo++;return;}
        const k=model.key(entityFor(cells),cells[b.mapping.supplierPo]);if(!lineGroups.has(k))lineGroups.set(k,[]);lineGroups.get(k).push({cells,index});
      });
      // Only the latest revision of a PO in the workbook is imported.
      const family=(entity,po)=>JSON.stringify([entity,revisionOf(po).base]),latestInFile=new Map();let supersededInFile=0;
      for(const [k,lines]of lineGroups){const c=lines[0].cells,f=family(entityFor(c),c[b.mapping.supplierPo]),rev=revisionOf(c[b.mapping.supplierPo]).rev,cur=latestInFile.get(f);if(!cur||rev>cur.rev)latestInFile.set(f,{rev,k});}
      for(const [k,lines]of [...lineGroups]){const c=lines[0].cells;if(latestInFile.get(family(entityFor(c),c[b.mapping.supplierPo]))?.k!==k){lineGroups.delete(k);supersededInFile++;}}
      const families=new Map();for(const r of all){const f=family(r.entity,r.data.supplierPo);if(!families.has(f))families.set(f,[]);families.get(f).push(r);}
      const claimed=new Set(),superseded=new Map();
      const plan=[...lineGroups.values()].map(lines=>{
        const {cells,index}=lines[0],combined=lines.length>1;
        const entity=entityFor(cells),d=Object.fromEntries(fields.map(([,key])=>[key,cells[b.mapping[key]]??''])),errors=[],k=model.key(entity,d.supplierPo),matches=groups.get(k)||[];
        if(combined)combineLines(d,lines.map(l=>l.cells),b,p,errors);
        if(!['lsb','lsk','sp'].includes(entity))errors.push('The source entity needs a verified meaning.');
        if(!validReference(d.supplierPo))errors.push('A valid Supplier PO reference is required.');
        const owner=entityFromPo(d.supplierPo);
        if(owner&&['lsb','lsk'].includes(entity)&&owner!==entity)errors.push('This PO number belongs to '+owner.toUpperCase()+', not '+String(entity).toUpperCase()+'. Upload it under '+owner.toUpperCase()+'.');
        if(matches.length>1)errors.push('Multiple monitoring records match this PO. Resolve the monitoring identity before importing.');
        // A new revision takes over the record of the latest earlier revision, carrying its
        // remarks, follow-up and delivery updates; any other earlier revisions are archived.
        const rev=revisionOf(d.supplierPo).rev,relatives=(families.get(family(entity,d.supplierPo))||[]).filter(r=>!matches.includes(r));
        const later=relatives.filter(r=>!r.data.archived&&revisionOf(r.data.supplierPo).rev>rev);
        if(later.length)errors.push('A later revision ('+later.map(r=>r.data.supplierPo).join(', ')+') is already saved; this older revision was not imported.');
        const earlier=relatives.filter(r=>revisionOf(r.data.supplierPo).rev<rev).sort((x,y)=>revisionOf(y.data.supplierPo).rev-revisionOf(x.data.supplierPo).rev||String(y.updated_at).localeCompare(String(x.updated_at)));
        const predecessor=!matches.length&&!later.length?earlier[0]||null:null;
        const target=matches.length===1?matches[0]:predecessor;
        if(target)claimed.add(target.id);
        if(!errors.length)for(const r of earlier)if(r!==target&&!r.data.archived)superseded.set(r.id,{id:r.id,entity,supplierPo:r.data.supplierPo,reason:'Replaced by revision '+String(d.supplierPo).trim()+'.'});
        const previous=target?.data.monitoring,reviewFlags=[];
        // Revised POs may carry new dates and parties, so saved values are not protected against them.
        const prior=predecessor?null:previous,priorParty=predecessor?null:target;
        const flag=(code,field,message)=>reviewFlags.push({code,field,message});
        const names={};
        for(const key of ['supplier','customer']){
          names[key]=String(d[key]).trim()||target?.data[key]||'';
          if(!model.norm(d[key]))flag('missing_'+key,key,key+' is missing; review required.');
          else if(!combined&&priorParty&&model.norm(priorParty.data[key])&&model.norm(priorParty.data[key])!==model.norm(d[key]))errors.push(key+' conflicts with the saved monitoring masterlist.');
        }
        const pic=String(d.pic).trim()||'Unassigned';
        if(!String(d.pic).trim())flag('missing_pic','pic','Procurement PIC is missing; assigned to Unassigned.');
        const monitoring={...names,pic,verified:true};
        let dateReviewRequired=false;
        for(const field of ['poDate','expectedDate']){
          const dateLabel=field==='poDate'?'PO Date':'Expected Delivery Date';
          const raw=String(d[field]).trim(),parsed=model.date(d[field],b.dateFormat,p.date1904);
          const old=model.date(prior?.[field]),verified=!!old&&prior?.verified===true&&prior?.[field+'Verified']!==false;
          if(!raw)for(const pendingFlag of prior?.reviewFlags||[])if(pendingFlag.field===field&&/^(conflicting|invalid)_/.test(pendingFlag.code)){reviewFlags.push(pendingFlag);dateReviewRequired=true;}
          if(raw&&!parsed){flag('invalid_'+field,field,dateLabel+' is invalid or its format is unverified (uploaded: '+raw+'); saved date retained where available.');dateReviewRequired=true;}
          if(parsed&&verified&&parsed!==old){flag('conflicting_'+field,field,dateLabel+' conflicts with a verified saved date; verified date retained.');dateReviewRequired=true;}
          monitoring[field]=verified?old:parsed||old||null;
          monitoring[field+'Verified']=!!monitoring[field]&&(verified||(!!parsed&&(field==='poDate'||b.expectedDatesVerified!==false)));
          if(!monitoring[field])flag('missing_'+field,field,dateLabel+' is missing or unverified.');
        }
        if(monitoring.poDate&&monitoring.expectedDate&&monitoring.expectedDate<monitoring.poDate){
          flag('date_order','expectedDate','Expected date precedes PO date; dates require review.');dateReviewRequired=true;
        }
        const state=combined?d.combinedState:b.statusMapping?.[String(d.deliveryState)];
        monitoring.deliveryState=model.states.includes(state)?state:'Unknown';
        if(!model.states.includes(state))flag('unmapped_status','deliveryState','Delivery value "'+d.deliveryState+'" has no verified meaning; shown as Unknown.');
        // Manual delivery confirmations survive later monitoring workbook imports.
        if(previous?.deliveryUpdatedAt)for(const field of ['deliveryState','actualDeliveryDate','deliveryRemarks','deliveredQuantity','receivedItems','deliveryUpdatedBy','deliveryUpdatedAt','deliveryAudit'])monitoring[field]=previous[field];
        if(previous?.deliveryUpdatedAt)for(let i=reviewFlags.length-1;i>=0;i--)if(reviewFlags[i].field==='deliveryState')reviewFlags.splice(i,1);
        if(combined)monitoring.combinedLines=lines.length;
        monitoring.dateReviewRequired=dateReviewRequired;monitoring.reviewFlags=reviewFlags;
        const comparable=value=>JSON.stringify(Object.fromEntries(Object.keys(monitoring).map(k=>[k,value?.[k]??null])));
        return {rowNumber:b.headerRow+index+1,entity,supplierPo:String(d.supplierPo),id:target?.id,monitoring,previous:previous||null,errors,action:errors.length?'blocked':!target?'add':predecessor||target.data.archived||comparable(previous)!==comparable(monitoring)?'update':'unchanged',...(predecessor&&!errors.length?{revisedFrom:predecessor.data.supplierPo}:{}),sourceCells:cells,...(combined?{lineCells:lines.map(l=>l.cells),lineRows:lines.map(l=>b.headerRow+l.index+1)}:{})};
      });
      if(!plan.length)throw new Error('No data rows found.');
      // Each upload is the current list for its entity: active POs missing from it are
      // archived (kept, hidden from counts) and restored if they reappear. A workbook that
      // would archive more than a quarter of an entity's POs is treated as partial instead.
      const present=new Set(plan.map(r=>model.key(r.entity,r.supplierPo))),archive=[...superseded.values()],archiveSkipped=[];
      for(const entity of new Set(plan.map(r=>r.entity).filter(e=>['lsb','lsk','sp'].includes(e)))){
        const active=all.filter(r=>r.entity===entity&&!r.data.archived&&!superseded.has(r.id)),missing=active.filter(r=>!claimed.has(r.id)&&!present.has(model.key(r.entity,r.data.supplierPo)));
        if(!missing.length)continue;
        if(missing.length>active.length*0.25)archiveSkipped.push({entity,count:missing.length});else archive.push(...missing.map(r=>({id:r.id,entity,supplierPo:r.data.supplierPo,reason:'Not in the latest monitoring upload for this entity.'})));
      }
      p.plan=plan;p.archive=archive;p.archiveSkipped=archiveSkipped;p.awaitingSupplierPo=awaitingSupplierPo;p.revision=revision();p.config={entity:columnEntity?null:b.entity,entityColumn:columnEntity?b.entityColumn:null,entityMapping:columnEntity?b.entityMapping:null,headerRow:b.headerRow,mapping:b.mapping,dateFormat:b.dateFormat,statusMapping:b.statusMapping,expectedDatesVerified:b.expectedDatesVerified!==false,evidence:b.evidence.trim()};
      return {token:b.token,rows:plan,summary:{adds:plan.filter(r=>r.action==='add').length,updates:plan.filter(r=>r.action==='update').length,unchanged:plan.filter(r=>r.action==='unchanged').length,blocked:plan.filter(r=>r.action==='blocked').length,...(archive.length?{archives:archive.length}:{}),...(awaitingSupplierPo?{awaitingSupplierPo}:{}),...(plan.some(r=>r.revisedFrom)?{revised:plan.filter(r=>r.revisedFrom).length}:{}),...(supersededInFile?{olderRevisionsInFile:supersededInFile}:{})},archive,archiveSkipped};
  }
  app.post('/api/supplier-po-performance/preview',admin.requirePerm('supplier_po_performance'),(req,res)=>{
    try{const b=req.body||{};res.json(buildPlan(owned(req,b.token),b));}catch(e){fail(res,e);}
  });
  function commit(req,p,{format=null,automatic=false}={}){
      if(p.result)return {...p.result,...dashboard()};
      if(p.importId)return {importId:p.importId,summary:p.summary,...dashboard()};
      if(!p.plan||!p.plan.some(r=>!r.errors.length))throw new Error('Resolve the critical row issues and upload again. Nothing has been saved.');
      const rejectedRows=p.plan.filter(r=>r.errors.length).map(r=>({rowNumber:r.rowNumber,supplierPo:r.supplierPo,errors:r.errors}));
      const flagged=p.plan.filter(r=>!r.errors.length&&r.monitoring.reviewFlags.length).length;
      const archive=p.archive||[];
      const extra={...(flagged?{flagged}:{}),...(rejectedRows.length?{blocked:rejectedRows.length}:{}),...(p.awaitingSupplierPo?{awaitingSupplierPo:p.awaitingSupplierPo}:{}),...(p.archiveSkipped?.length?{archiveSkipped:p.archiveSkipped}:{})};
      const unchanged=p.plan.filter(r=>r.action==='unchanged').length;
      const changed=p.plan.filter(r=>['add','update'].includes(r.action));if(!changed.length&&!archive.length&&!automatic)throw new Error('No changes to save. Duplicate data is already stored.');
      const result=db.transaction(()=>{
        if(revision()!==p.revision)throw Object.assign(new Error('Supplier PO monitoring masterlist changed. Preview again before saving.'),{status:409});
        const ts=new Date().toISOString(),batchId=randomUUID();
        if(format){
          const exists=db.prepare('SELECT id FROM po_monitoring_formats WHERE id=?').get(format.id);
          if(!exists){db.prepare('INSERT INTO po_monitoring_formats VALUES (?,?,?,?,?)').run(format.id,format.signature,JSON.stringify(format.config),format.verified_by||req.user.email,format.verified_at||ts);admin.log(req.user,'tenders','import','Supplier PO monitoring format saved',{formatId:format.id,signature:format.signature,previousImportId:format.previousImportId||null});}
        }
        if(automatic)rememberEntity(req,p.config,signature(p,p.config.headerRow));
        if(automatic&&p.contentHash){
          const duplicate=findDuplicate(p,p.config);
          if(duplicate)return {batchId:duplicate.id,summary:{added:0,updated:0,unchanged:p.plan.length-rejectedRows.length,...extra},outcome:'duplicate'};
        }
        if(!changed.length&&!archive.length)return {batchId:null,summary:{added:0,updated:0,unchanged:p.plan.length-rejectedRows.length,...extra},outcome:'unchanged'};
        let added=0,updated=0;
        for(const row of changed){
          const monitoring={...row.monitoring,verifiedBy:req.user.email,verifiedAt:ts,evidence:p.config.evidence};
          const source={batchId,filename:p.filename,sheetName:'PO Monitoring Report',rowNumber:row.rowNumber,cells:row.sourceCells,...(row.lineCells?{lineCells:row.lineCells,lineRows:row.lineRows}:{}),mapping:p.config.mapping,dateFormat:p.config.dateFormat,statusMapping:p.config.statusMapping,formatId:p.formatId||null,entityRule:{entity:p.config.entity,column:p.config.entityColumn,values:p.config.entityMapping}};
          const existing=row.id?JSON.parse(db.prepare('SELECT data_json FROM po_monitoring_records WHERE id=?').get(row.id).data_json):{};
          const data={...existing,supplierPo:row.supplierPo,supplier:monitoring.supplier,customer:monitoring.customer,monitoring:{...existing.monitoring,...monitoring}};delete data.archived;
          if(row.revisedFrom)data.revisions=[...(existing.revisions||[]),{from:row.revisedFrom,to:row.supplierPo,at:ts,batchId}];
          if(!row.lineCells)delete data.monitoring.combinedLines;
          if(row.action==='add'){
            db.prepare('INSERT INTO po_monitoring_records (id,entity,po_key,data_json,source_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
              .run(randomUUID(),row.entity,model.norm(row.supplierPo),JSON.stringify(data),JSON.stringify(source),ts,ts);added++;
          }else{
            const old=db.prepare('SELECT * FROM po_monitoring_records WHERE id=?').get(row.id);
            db.prepare('INSERT INTO po_monitoring_revisions VALUES (?,?,?,?,?)').run(old.id,old.revision,old.data_json,old.source_json,ts);
            db.prepare('UPDATE po_monitoring_records SET po_key=?,data_json=?,source_json=?,revision=revision+1,updated_at=? WHERE id=?')
              .run(model.norm(row.supplierPo),JSON.stringify(data),JSON.stringify(source),ts,old.id);updated++;
          }
        }
        let archived=0;
        for(const item of archive){
          const old=db.prepare('SELECT * FROM po_monitoring_records WHERE id=?').get(item.id);if(!old)continue;
          const data=JSON.parse(old.data_json);data.archived={at:ts,batchId,filename:p.filename,reason:item.reason||'Not in the latest monitoring upload for this entity.'};
          db.prepare('INSERT INTO po_monitoring_revisions VALUES (?,?,?,?,?)').run(old.id,old.revision,old.data_json,old.source_json,ts);
          db.prepare('UPDATE po_monitoring_records SET data_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(data),ts,old.id);archived++;
        }
        const summary={added,updated,unchanged,...(archived?{archived}:{}),...extra};
        db.prepare('INSERT INTO po_monitoring_imports VALUES (?,?,?,?,?,?,?)').run(batchId,ts,req.user.email,p.filename,'PO Monitoring Report',JSON.stringify(summary),JSON.stringify({...p.config,rows:p.rows,date1904:p.date1904,formatId:p.formatId||null,contentHash:p.contentHash||null,automatic,rejectedRows}));
        admin.log(req.user,'tenders','import','Supplier PO monitoring: '+added+' added, '+updated+' updated, '+archived+' archived',{batchId,...summary});return {batchId,summary};
      })();
      p.uploadEntity=p.config.entityColumn==null?p.config.entity:null;
      p.importId=result.batchId;p.summary=result.summary;delete p.rows;delete p.plan;delete p.config;
      p.result={outcome:result.outcome||'imported',importId:p.importId,summary:p.summary,uploadEntity:p.uploadEntity||null,rejectedRows};return {...p.result,...dashboard()};
  }
  app.post('/api/supplier-po-performance/import',admin.requirePerm('supplier_po_performance'),(req,res)=>{
    try{const b=req.body||{};if(b.confirm!==true)throw new Error('Confirm the reviewed preview before saving.');res.json(commit(req,owned(req,b.token)));}catch(e){fail(res,e);}
  });

  // Immutable, editor-verified rules belong exclusively to the monitoring module.
  const aliases={supplierPo:['SUPPLIERPONO','SUPPLIERPONUMBER','PONO','SUPPLIERPO','PONUMBER'],supplier:['SUPPLIER','SUPPLIERNAME'],customer:['CUSTOMER','CUSTOMERNAME'],pic:['PROCUREMENTPIC'],poDate:['PODATE','SUPPLIERPODATE'],expectedDate:['EXPECTEDDELIVERYDATE','EXPECTEDDATE'],deliveryState:['DELIVERYSTATE','DELIVERYSTATUS'],entity:['ENTITY','COMPANY','SOURCEENTITY']};
  const label=v=>model.norm(v).replace(/[^A-Z0-9]/g,'');
  const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])])):value;
  const trimmed=row=>{const r=row.map(v=>model.norm(v));while(r.length&&!r.at(-1))r.pop();return r;};
  const signature=(p,headerRow)=>hash(p.rows.slice(0,headerRow).map(trimmed));
  function rememberEntity(req,config,sig){
    if(config.entityColumn!=null||!['lsb','lsk','sp'].includes(config.entity))return;
    db.prepare('INSERT INTO po_monitoring_entity_preferences VALUES (?,?,?,?) ON CONFLICT(signature,user_email) DO UPDATE SET entity=excluded.entity,updated_at=excluded.updated_at')
      .run(sig,req.user.email,config.entity,new Date().toISOString());
  }
  const rules=config=>({...Object.fromEntries(['entity','entityColumn','entityMapping','headerRow','mapping','dateFormat','statusMapping'].map(k=>[k,config[k]??null])),expectedDatesVerified:config.expectedDatesVerified!==false});
  function historicalFormats(p){
    const found=new Map();
    for(const prior of db.prepare('SELECT id,source_json,user_email,imported_at FROM po_monitoring_imports ORDER BY rowid DESC').all()){
      try{
        const source=JSON.parse(prior.source_json);
        if(source.formatId||!Array.isArray(source.rows)||!source.evidence||!Number.isInteger(source.headerRow)||source.headerRow<1||source.headerRow>=source.rows.length||!source.mapping||!source.statusMapping||!['ISO','DMY','MDY'].includes(source.dateFormat))continue;
        const sig=signature(source,source.headerRow);if(sig!==signature(p,source.headerRow))continue;
        const config={...rules(source),evidence:source.evidence,headers:source.rows[source.headerRow-1],context:source.rows.slice(0,source.headerRow-1)},id=hash(stable({signature:sig,config:rules(source)}));
        if(!found.has(id))found.set(id,{id,signature:sig,config,verified_by:prior.user_email,verified_at:prior.imported_at,previousImportId:prior.id});
      }catch{}
    }
    return [...found.values()];
  }
  function retainVerifiedMeanings(sig,config){
    const core=c=>{const r=rules(c);delete r.statusMapping;delete r.entityMapping;return JSON.stringify(stable(r));};
    const compatible=db.prepare('SELECT config_json FROM po_monitoring_formats WHERE signature=?').all(sig).map(r=>JSON.parse(r.config_json)).filter(c=>core(c)===core(config));
    for(const key of ['statusMapping','entityMapping']){
      if(config[key]==null)continue;
      const definitions=new Map();for(const previous of compatible)for(const [raw,value]of Object.entries(previous[key]||{})){if(!definitions.has(raw))definitions.set(raw,new Set());definitions.get(raw).add(value);}
      config[key]={...config[key]};for(const [raw,meanings]of definitions)if(!Object.hasOwn(config[key],raw)&&meanings.size===1)Object.defineProperty(config[key],raw,{value:[...meanings][0],enumerable:true,writable:true});
    }
    return config;
  }
  const contentHash=(p,config)=>{
    const source=p.rows.slice(config.headerRow).filter(r=>r.some(v=>String(v).trim()));
    const records=source.map(cells=>{
      const d=Object.fromEntries(fields.map(([,key])=>[key,cells[config.mapping[key]]??'']));
      return [config.entityColumn!=null?config.entityMapping?.[String(cells[config.entityColumn]??'')]:config.entity,
        validReference(d.supplierPo)?model.norm(d.supplierPo):{invalid:d.supplierPo},...['supplier','customer','pic'].map(k=>String(d[k]).trim()),
        ...['poDate','expectedDate'].map(k=>model.date(d[k],config.dateFormat,p.date1904)||(String(d[k]).trim()?{unverified:String(d[k]).trim()}:null)),config.statusMapping[String(d.deliveryState)]??{unmapped:String(d.deliveryState)}];
    });
    // Excel metadata, row order and unused columns do not make a new import.
    return hash(records.map(r=>JSON.stringify(r)).sort());
  };
  function findDuplicate(p,config){
    const wanted=contentHash(p,config),saved=db.prepare("SELECT id,summary_json,source_json FROM po_monitoring_imports WHERE json_extract(source_json,'$.contentHash')=? ORDER BY rowid LIMIT 1").get(wanted);
    if(saved)return saved;
    // Earlier manual imports already retain the source workbook and verified
    // rules. Recognize their contents without rewriting their audit history.
    for(const prior of db.prepare("SELECT id,source_json FROM po_monitoring_imports WHERE json_extract(source_json,'$.contentHash') IS NULL ORDER BY rowid").all()){
      try{const source=JSON.parse(prior.source_json);if(Array.isArray(source.rows)&&source.mapping&&source.evidence&&contentHash({rows:source.rows,date1904:!!source.date1904},source)===wanted)return {id:prior.id};}catch{}
    }
    return null;
  }
  const trusted=(config,token)=>({...config,token,confirmMappings:true,confirmWholePo:true,confirmDates:true,evidence:config.evidence||'Saved monitoring workbook rules'});
  const values=(p,column,headerRow)=>column>=0?[...new Set(p.rows.slice(headerRow).filter(r=>r.some(v=>String(v).trim())).map(r=>String(r[column]??'')))]:[];
  function suggestions(p,config){
    const headerRow=config?.headerRow||p.rows.slice(0,30).findIndex(r=>r.some(v=>aliases.supplierPo.includes(label(v))))+1||1;
    const columns=p.rows[headerRow-1]||[],mapping={};
    for(const [,key]of fields){const indexes=columns.flatMap((v,i)=>aliases[key].includes(label(v))?[i]:[]);mapping[key]=indexes.length===1?indexes[0]:-1;}
    const entityIndexes=columns.flatMap((v,i)=>aliases.entity.includes(label(v))?[i]:[]);
    const entityColumn=config?.entityColumn??(entityIndexes.length===1?entityIndexes[0]:null);
    const result={headerRow,mapping:config?.mapping||mapping,entity:config?.entity||'',entityColumn,entityMapping:config?.entityMapping||{},dateFormat:config?.dateFormat||'',statusMapping:config?.statusMapping||{},expectedDatesVerified:config?config.expectedDatesVerified!==false:false};
    result.statusMapping={...result.statusMapping};result.entityMapping={...result.entityMapping};
    for(const raw of values(p,result.mapping.deliveryState,headerRow))if(!Object.hasOwn(result.statusMapping,raw)){const state=model.states.find(s=>model.norm(s)===model.norm(raw));if(state)Object.defineProperty(result.statusMapping,raw,{value:state,enumerable:true,writable:true});}
    if(entityColumn!=null)for(const raw of values(p,entityColumn,headerRow))if(!Object.hasOwn(result.entityMapping,raw)&&['LSB','LSK','SP'].includes(model.norm(raw)))Object.defineProperty(result.entityMapping,raw,{value:model.norm(raw).toLowerCase(),enumerable:true,writable:true});
    if(!result.dateFormat){
      const dates=p.rows.slice(headerRow).flatMap(r=>[r[result.mapping.poDate],r[result.mapping.expectedDate]]).filter(v=>v!=null&&String(v).trim());
      if(dates.every(v=>typeof v==='number'||/^\d{4}-\d{2}-\d{2}$/.test(String(v).trim())))result.dateFormat='ISO';
      else{const formats=['DMY','MDY'].filter(f=>dates.every(v=>model.date(v,f,p.date1904)));if(formats.length===1)result.dateFormat=formats[0];}
    }
    return result;
  }
  function review(p,token,message,config,plan){
    const proposed=suggestions(p,config),clarifications={
      columns:fields.filter(([,k])=>!['poDate','expectedDate'].includes(k)&&proposed.mapping[k]<0).map(([,k])=>k),
      entity:proposed.entityColumn==null&&!['lsb','lsk','sp'].includes(proposed.entity),
      entityValues:proposed.entityColumn!=null?values(p,proposed.entityColumn,proposed.headerRow).filter(v=>!['lsb','lsk','sp'].includes(proposed.entityMapping[v])):[],
      statuses:values(p,proposed.mapping.deliveryState,proposed.headerRow).filter(v=>!model.states.includes(proposed.statusMapping[v])),
      dateFormat:!proposed.dateFormat
    };
    return {outcome:'review',token,message,fields,rows:p.rows,config:proposed,clarifications,issues:(plan?.rows||[]).filter(r=>r.errors.length).slice(0,8).map(r=>({rowNumber:r.rowNumber,supplierPo:r.supplierPo,errors:r.errors})),blocked:plan?.summary.blocked||0};
  }
  function conflictingRules(matches){
    const configs=matches.map(f=>f.config),config=JSON.parse(JSON.stringify(configs[0]));
    const differs=read=>new Set(configs.map(c=>JSON.stringify(read(c)))).size>1;
    if(differs(c=>[c.entity,c.entityColumn])){config.entity='';config.entityColumn=null;}
    if(differs(c=>c.dateFormat))config.dateFormat='';
    for(const [,key]of fields)if(differs(c=>c.mapping[key]))config.mapping[key]=-1;
    for(const key of ['statusMapping','entityMapping'])for(const raw of new Set(configs.flatMap(c=>Object.keys(c[key]||{}))))if(differs(c=>c[key]?.[raw]))delete config[key]?.[raw];
    return config;
  }
  function saveFormat(req,p,config,token,recognition){
    const plan=buildPlan(p,trusted(config,token));
    if(plan.summary.blocked===plan.rows.length)return review(p,token,'Correct only the flagged values, then try again. Nothing has been imported.',p.config,plan);
    const sig=signature(p,p.config.headerRow),savedRules=retainVerifiedMeanings(sig,rules(p.config)),id=hash(stable({signature:sig,config:savedRules}));
    p.config={...p.config,...savedRules};
    const format={id,signature:sig,config:{...savedRules,evidence:config.evidence,recognition,headers:p.rows[savedRules.headerRow-1],context:p.rows.slice(0,savedRules.headerRow-1)}};
    p.contentHash=contentHash(p,savedRules);p.formatId=id;
    return commit(req,p,{format,automatic:true});
  }
  function recognize(req,p,token,previous){
    const proposed=suggestions(p,previous);if(!proposed.dateFormat)proposed.dateFormat='UNVERIFIED';
    // Reuse only unambiguous status meanings from verified standard columns,
    // including an export that adds an explicit entity column.
    if(fields.every(([,key])=>['poDate','expectedDate'].includes(key)||proposed.mapping[key]>=0)){
      const meanings=new Map();
      for(const saved of db.prepare('SELECT config_json FROM po_monitoring_formats').all()){
        const c=JSON.parse(saved.config_json);
        if(!Array.isArray(c.headers)||!fields.every(([,key])=>['poDate','expectedDate'].includes(key)||aliases[key].includes(label(c.headers[c.mapping?.[key]]))))continue;
        for(const [raw,state]of Object.entries(c.statusMapping||{})){if(!meanings.has(raw))meanings.set(raw,new Set());meanings.get(raw).add(state);}
      }
      for(const [raw,states]of meanings)if(!Object.hasOwn(proposed.statusMapping,raw)&&states.size===1)Object.defineProperty(proposed.statusMapping,raw,{value:[...states][0],enumerable:true});
    }
    const config={...proposed,evidence:previous?.evidence||'Standard monitoring headers and explicit values recognized automatically; delivery commitments unverified.'};
    let plan;
    try{plan=buildPlan(p,trusted(config,token));}catch{}
    if(plan&&plan.summary.blocked<plan.rows.length)return saveFormat(req,p,config,token,'standard_headers');
    return review(p,token,'Please clarify only the items below. Nothing has been imported.',config,plan);
  }
  function knownDuplicate(p,config){
    p.contentHash=contentHash(p,config);
    const prior=findDuplicate(p,config);
    if(!prior)return null;
    p.result={outcome:'duplicate',importId:prior.id,summary:{...JSON.parse(prior.summary_json||'{}'),added:0,updated:0,unchanged:p.rows.slice(config.headerRow).filter(r=>r.some(v=>String(v).trim())).length-(JSON.parse(prior.summary_json||'{}').blocked||0)},rejectedRows:p.plan?.filter(r=>r.errors.length).map(r=>({rowNumber:r.rowNumber,supplierPo:r.supplierPo,errors:r.errors}))||JSON.parse(prior.source_json||'{}').rejectedRows||[]};
    delete p.rows;delete p.plan;delete p.config;return {...p.result,...dashboard()};
  }
  app.post('/api/supplier-po-performance/upload',admin.requirePerm('supplier_po_performance'),express.raw({type:'application/octet-stream',limit:'10mb'}),async(req,res)=>{
    try{
      const supplied=req.get('X-Monitoring-Entity');if(supplied!=null&&!['lsb','lsk','sp'].includes(supplied))throw new Error('Choose LSB, LSK or SP for this monitoring upload.');
      const inspected=await inspect(req),p=owned(req,inspected.token),formats=db.prepare('SELECT * FROM po_monitoring_formats ORDER BY rowid DESC').all().map(f=>({...f,config:JSON.parse(f.config_json)})),proposed=suggestions(p);
      const sig=signature(p,proposed.headerRow),remembered=db.prepare('SELECT entity FROM po_monitoring_entity_preferences WHERE signature=? AND user_email=?').get(sig,req.user.email)?.entity;
      const poColumn=proposed.mapping.supplierPo,owners=poColumn>=0&&proposed.entityColumn==null?new Set(p.rows.slice(proposed.headerRow).map(r=>r[poColumn]).filter(v=>validReference(v)).map(entityFromPo)):new Set();
      const inferred=owners.size===1&&!owners.has(null)?[...owners][0]:null;
      const selected=inferred||(req.get('X-Monitoring-Entity-Explicit')==='false'?remembered||supplied:supplied||remembered);
      if(proposed.entityColumn==null&&selected){proposed.entity=selected;p.uploadEntity=selected;}
      let matches=formats.filter(f=>f.signature===signature(p,f.config.headerRow));
      if(!matches.length)matches=historicalFormats(p);
      if(!matches.length&&fields.every(([,k])=>['poDate','expectedDate'].includes(k)||proposed.mapping[k]>=0)){
        const shape=cols=>JSON.stringify(cols.map(v=>fields.find(([,key])=>aliases[key].includes(label(v)))?.[1]||label(v)).sort());
        matches=formats.filter(f=>Array.isArray(f.config.headers)&&shape(f.config.headers)===shape(p.rows[proposed.headerRow-1])).map(f=>({...f,adapted:true,config:{...f.config,mapping:proposed.mapping,headerRow:proposed.headerRow,entityColumn:proposed.entityColumn}}));
      }
      if(selected&&proposed.entityColumn==null){
        const exact=matches.filter(f=>f.config.entityColumn==null&&f.config.entity===selected);if(exact.length)matches=exact;
        matches=matches.filter(f=>f.config.entityColumn==null).map(f=>({...f,adapted:f.adapted||f.config.entity!==selected,config:{...f.config,entity:selected}}));
      }
      matches=matches.map(f=>{
        const mapping={...f.config.mapping};let upgraded=false;
        for(const key of ['poDate','expectedDate'])if(mapping[key]<0&&proposed.mapping[key]>=0){mapping[key]=proposed.mapping[key];upgraded=true;}
        return upgraded?{...f,adapted:true,config:{...f.config,mapping,dateFormat:proposed.dateFormat}}:f;
      });
      if(!matches.length)return res.json(recognize(req,p,inspected.token,proposed));
      if(new Set(matches.filter(f=>f.config.entityColumn==null).map(f=>f.config.entity)).size>1)return res.json(review(p,inspected.token,'Which entity does this workbook belong to?',conflictingRules(matches)));
      const candidates=[];
      for(const f of matches){try{f.config=retainVerifiedMeanings(signature(p,f.config.headerRow),suggestions(p,f.config));const plan=buildPlan(p,trusted(f.config,inspected.token));if(plan.summary.blocked<plan.rows.length)candidates.push({format:f,plan});}catch{}}
      if(!candidates.length){
        return res.json(recognize(req,p,inspected.token,matches[0].config));
      }
      const effects=new Set(candidates.map(c=>JSON.stringify(c.plan.rows.map(r=>[r.entity,r.supplierPo,r.monitoring]))));
      if(effects.size!==1)return res.json(review(p,inspected.token,'Saved rules disagree. Clarify only the differing items below.',conflictingRules(candidates.map(c=>c.format))));
      const chosen=candidates[0].format;buildPlan(p,trusted(chosen.config,inspected.token));const chosenSignature=signature(p,chosen.config.headerRow),duplicate=knownDuplicate(p,chosen.config);if(duplicate){rememberEntity(req,chosen.config,chosenSignature);return res.json({...duplicate,uploadEntity:chosen.config.entityColumn==null?chosen.config.entity:null});}
      if(chosen.adapted)return res.json(saveFormat(req,p,chosen.config,inspected.token,'saved_rules_with_selected_entity'));
      buildPlan(p,trusted(chosen.config,inspected.token));p.formatId=chosen.id;
      res.json(commit(req,p,{format:chosen.previousImportId?chosen:null,automatic:true}));
    }catch(e){fail(res,e);}
  });
  app.post('/api/supplier-po-performance/review',admin.requirePerm('supplier_po_performance'),(req,res)=>{
    try{
      const b=req.body||{},p=owned(req,b.token);if(p.result)return res.json({...p.result,...dashboard()});
      if(b.confirmFormat!==true)throw new Error('Confirm the workbook rules before importing.');
      const config={...b.config,expectedDatesVerified:b.config?.expectedDatesVerified===true,evidence:'Monitoring clarification supplied by '+req.user.email+' at '+new Date().toISOString()};
      if(config.entityColumn==null&&['lsb','lsk','sp'].includes(config.entity))p.uploadEntity=config.entity;
      res.json(saveFormat(req,p,config,b.token,'clarified'));
    }catch(e){fail(res,e);}
  });
};

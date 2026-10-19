'use strict';
const express=require('express'),ExcelJS=require('exceljs');
const {randomUUID,createHash}=require('node:crypto');
const model=require('./public/supplier-po-performance-model');
const fields=[['Supplier PO No.','supplierPo'],['Supplier','supplier'],['Customer','customer'],['Procurement PIC','pic'],['PO Date','poDate'],['Expected Delivery Date','expectedDate'],['Delivery State','deliveryState']];
module.exports=function(app,db,admin){
  // Reuse the existing masterlist, import audit and revision tables. No migration.
  const pending=new Map(),ttl=15*60*1000;
  const identity=r=>JSON.stringify([r.entity,...['supplierPo','supplier','customer'].map(k=>model.norm(r.data[k]))]);
  const observations=()=>{
    const latest=new Map();
    for(const batch of db.prepare('SELECT source_json FROM supplier_po_imports ORDER BY rowid').all()){
      const source=JSON.parse(batch.source_json);if(source.monitoring===true)for(const update of source.deliveryUpdates||[])latest.set(update.id,update);
    }
    return db.prepare('SELECT * FROM supplier_po_records ORDER BY created_at,id').all().map(r=>{
      const row={...r,data:JSON.parse(r.data_json)},update=latest.get(r.id);
      if(update&&update.identity===identity(row))row.data.monitoring=update.monitoring;
      return row;
    });
  };
  const revision=()=>createHash('sha256').update(JSON.stringify([db.prepare('SELECT id,revision FROM supplier_po_records ORDER BY id').all(),db.prepare('SELECT id FROM supplier_po_imports ORDER BY rowid').all()])).digest('hex');
  const dashboard=()=>({asOf:new Date().toISOString().slice(0,10),...model.records(observations(),new Date().toISOString().slice(0,10))});
  const cleanup=()=>{for(const [k,p] of pending)if(p.expires<Date.now())pending.delete(k);};
  function owned(req,token){const p=pending.get(token);if(!p||p.email!==req.user.email||p.expires<Date.now())throw Object.assign(new Error('Upload preview expired. Upload and preview again.'),{status:409});return p;}
  const fail=(res,e)=>res.status(e.status||400).json({error:e.message});
  app.get('/api/supplier-po-performance',admin.requirePerm('tenders','view'),(req,res)=>res.json(dashboard()));
  app.post('/api/supplier-po-performance/inspect',admin.requirePerm('tenders'),express.raw({type:'application/octet-stream',limit:'10mb'}),async(req,res)=>{
    try{
      cleanup();if(pending.size>=10)throw new Error('Too many pending uploads. Cancel a preview or wait 15 minutes.');
      if(!Buffer.isBuffer(req.body)||!req.body.length)throw new Error('Upload an .xlsx workbook.');
      const book=new ExcelJS.Workbook();await book.xlsx.load(req.body);
      const sheet=book.getWorksheet('PO Monitoring Report');if(!sheet)throw new Error('Required worksheet "PO Monitoring Report" was not found.');
      if(sheet.rowCount>10030||sheet.columnCount>100)throw new Error('Use up to 10,000 data rows and 100 columns.');
      function cellValue(cell){const v=cell.value;if(v==null)return '';if(v instanceof Date)return v.toISOString().slice(0,10);if(typeof v==='object'){if('formula'in v||'sharedFormula'in v)throw new Error('Formula cells require verified values. Paste values into the monitoring worksheet before uploading.');if(v.richText)return v.richText.map(r=>r.text).join('');throw new Error('Unsupported Excel cell at '+cell.address+'. Use text, numbers or dates.');}if(!['string','number'].includes(typeof v)||String(v).length>2000)throw new Error('Unsupported cell at '+cell.address);return v;}
      const rows=Array.from({length:sheet.rowCount},(_,i)=>Array.from({length:sheet.columnCount},(_,j)=>cellValue(sheet.getCell(i+1,j+1))));
      if(Buffer.byteLength(JSON.stringify(rows))>12*1024*1024)throw new Error('Worksheet is too large.');
      cleanup();if(pending.size>=10)throw new Error('Too many pending uploads.');
      const token=randomUUID();let filename;try{filename=decodeURIComponent(req.get('X-Filename')||'Monitoring.xlsx');}catch{filename='Monitoring.xlsx';}
      pending.set(token,{email:req.user.email,expires:Date.now()+ttl,rows,filename:filename.slice(0,250),date1904:!!book.properties.date1904});
      res.json({token,fields,rows,sheetName:sheet.name});
    }catch(e){fail(res,e);}
  });
  app.delete('/api/supplier-po-performance/preview/:token',admin.requirePerm('tenders'),(req,res)=>{const p=pending.get(req.params.token);if(p?.email===req.user.email&&!p.importId)pending.delete(req.params.token);res.json({ok:true});});
  app.post('/api/supplier-po-performance/preview',admin.requirePerm('tenders'),(req,res)=>{
    try{
      const b=req.body||{},p=owned(req,b.token);if(p.importId)throw new Error('This upload was already saved. Upload again for another preview.');
      delete p.plan;
      if(!['lsb','lsk','sp'].includes(b.entity))throw new Error('Select the source entity.');
      if(!Number.isInteger(b.headerRow)||b.headerRow<1||b.headerRow>=p.rows.length||p.rows.length-b.headerRow>10000)throw new Error('Choose a valid header row with up to 10,000 data rows.');
      if(!['ISO','DMY','MDY'].includes(b.dateFormat))throw new Error('Select the verified date format.');
      const width=p.rows[b.headerRow-1].length,indexes=[];
      for(const [label,key]of fields){const i=b.mapping?.[key];if(!Number.isInteger(i)||i<0||i>=width)throw new Error('Map '+label+'.');indexes.push(i);}
      if(new Set(indexes).size!==indexes.length)throw new Error('Map each source column only once.');
      if(b.confirmMappings!==true||b.confirmWholePo!==true||b.confirmDates!==true||typeof b.evidence!=='string'||!b.evidence.trim()||b.evidence.length>1000)throw new Error('Confirm column meanings, one row per whole PO, expected-date verification and a verification reference before previewing.');
      const all=observations(),groups=new Map();for(const r of all){const k=model.key(r.entity,r.data.supplierPo);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
      const source=p.rows.slice(b.headerRow),identities=new Map();
      for(const cells of source){if(!cells.some(v=>String(v).trim()))continue;const k=model.key(b.entity,cells[b.mapping.supplierPo]);identities.set(k,(identities.get(k)||0)+1);}
      const plan=source.flatMap((cells,index)=>{
        if(!cells.some(v=>String(v).trim()))return [];
        const d=Object.fromEntries(fields.map(([,key])=>[key,cells[b.mapping[key]]??''])),errors=[],k=model.key(b.entity,d.supplierPo),matches=groups.get(k)||[];
        if(!model.norm(d.supplierPo)||typeof d.supplierPo==='number'&&!Number.isSafeInteger(d.supplierPo))errors.push('A valid Supplier PO reference is required.');
        if(identities.get(k)>1)errors.push('Repeated PO in workbook: consolidate and verify whole-PO status first.');
        if(matches.length!==1)errors.push(matches.length?'Multiple saved observations: resolve identity in the existing masterlist first.':'No matching PO: add it using Trading performance → Supplier PO Masterlist first.');
        const target=matches.length===1?matches[0]:null;
        for(const key of ['supplier','customer'])if(!model.norm(d[key]))errors.push(key+' is required.');else if(target&&model.norm(target.data[key])&&model.norm(target.data[key])!==model.norm(d[key]))errors.push(key+' conflicts with the saved masterlist.');
        const pic=String(d.pic).trim();if(!pic)errors.push('Procurement PIC is required.');
        const poDate=model.date(d.poDate,b.dateFormat,p.date1904),expectedDate=model.date(d.expectedDate,b.dateFormat,p.date1904);
        if(String(d.poDate).trim()&&!poDate)errors.push('PO Date is invalid for the selected format.');
        if(String(d.expectedDate).trim()&&!expectedDate)errors.push('Expected Delivery Date is invalid for the selected format.');
        if(poDate&&expectedDate&&expectedDate<poDate)errors.push('Expected date precedes PO date. Verify the source dates.');
        const state=b.statusMapping?.[String(d.deliveryState)];if(!model.states.includes(state))errors.push('Map delivery value "'+d.deliveryState+'" to a verified delivery state.');
        const monitoring={supplier:String(d.supplier).trim(),customer:String(d.customer).trim(),pic,poDate,expectedDate,deliveryState:state,verified:true};
        const previous=target?.data.monitoring;
        // Blank dates retain previously verified dates; never silently erase values.
        if(!String(d.poDate).trim())monitoring.poDate=previous?.poDate||null;
        if(!String(d.expectedDate).trim())monitoring.expectedDate=previous?.expectedDate||null;
        if(monitoring.poDate&&monitoring.expectedDate&&monitoring.expectedDate<monitoring.poDate)errors.push('Retained dates conflict with the supplied dates.');
        const comparable=value=>JSON.stringify(Object.fromEntries(Object.keys(monitoring).map(k=>[k,value?.[k]??null])));
        return [{rowNumber:b.headerRow+index+1,supplierPo:String(d.supplierPo),id:target?.id,monitoring,previous:previous||null,errors,action:errors.length?'blocked':comparable(previous)===comparable(monitoring)?'unchanged':'update',sourceCells:cells}];
      });
      if(!plan.length)throw new Error('No data rows found.');
      p.plan=plan;p.revision=revision();p.config={entity:b.entity,headerRow:b.headerRow,mapping:b.mapping,dateFormat:b.dateFormat,statusMapping:b.statusMapping,evidence:b.evidence.trim()};
      res.json({token:b.token,rows:plan,summary:{updates:plan.filter(r=>r.action==='update').length,unchanged:plan.filter(r=>r.action==='unchanged').length,blocked:plan.filter(r=>r.action==='blocked').length}});
    }catch(e){fail(res,e);}
  });
  app.post('/api/supplier-po-performance/import',admin.requirePerm('tenders'),(req,res)=>{
    try{
      const b=req.body||{},p=owned(req,b.token);if(b.confirm!==true)throw new Error('Confirm the reviewed preview before saving.');
      if(p.importId)return res.json({importId:p.importId,summary:p.summary,...dashboard()});
      if(!p.plan||p.plan.some(r=>r.errors.length))throw new Error('Resolve all blocked rows and preview again. Nothing has been saved.');
      const changed=p.plan.filter(r=>r.action==='update');if(!changed.length)throw new Error('No changes to save. Duplicate data is already stored.');
      const result=db.transaction(()=>{
        if(revision()!==p.revision)throw Object.assign(new Error('Supplier PO masterlist changed. Preview again before saving.'),{status:409});
        const ts=new Date().toISOString(),batchId=randomUUID(),deliveryUpdates=[];
        for(const row of changed){
          const old=db.prepare('SELECT * FROM supplier_po_records WHERE id=?').get(row.id);
          const data=JSON.parse(old.data_json);
          const monitoring={...row.monitoring,verifiedBy:req.user.email,verifiedAt:ts,evidence:p.config.evidence,source:{batchId,filename:p.filename,sheetName:'PO Monitoring Report',rowNumber:row.rowNumber,cells:row.sourceCells,mapping:p.config.mapping,dateFormat:p.config.dateFormat,statusMapping:p.config.statusMapping}};
          // Delivery metadata lives in the existing import audit, linked by immutable
          // record ID and verified identity. Financial observations/reviews stay intact.
          deliveryUpdates.push({id:old.id,identity:identity({entity:old.entity,data}),monitoring,previous:row.previous});
        }
        const summary={added:0,updated:changed.length,duplicates:0,unchanged:p.plan.length-changed.length,invalid:0,skipped:0,flagged:0,monitoring:true};
        db.prepare('INSERT INTO supplier_po_imports VALUES (?,?,?,?,?,?,?)').run(batchId,ts,req.user.email,p.filename,'PO Monitoring Report',JSON.stringify(summary),JSON.stringify({monitoring:true,...p.config,rows:p.rows,date1904:p.date1904,deliveryUpdates}));
        admin.log(req.user,'tenders','import','Supplier PO monitoring: '+changed.length+' delivery updates',{batchId,...summary});return {batchId,summary};
      })();
      p.importId=result.batchId;p.summary=result.summary;delete p.rows;delete p.plan;delete p.config;
      res.json({importId:p.importId,summary:p.summary,...dashboard()});
    }catch(e){fail(res,e);}
  });
};

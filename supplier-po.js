'use strict';
const {randomUUID,createHash}=require('node:crypto');
const model=require('./public/supplier-po-model');

module.exports=function installSupplierPO(app,db,admin){
  db.exec(`CREATE TABLE IF NOT EXISTS supplier_po_records (
    id TEXT PRIMARY KEY, entity TEXT NOT NULL, supplier_po TEXT, customer_po TEXT, quote_no TEXT,
    data_json TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE, amount_decimal TEXT, currency TEXT,
    status TEXT NOT NULL DEFAULT 'unverified', review_json TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, source_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_supplier_po_identity ON supplier_po_records(entity,supplier_po);
  CREATE TABLE IF NOT EXISTS supplier_po_imports (
    id TEXT PRIMARY KEY, imported_at TEXT NOT NULL, user_email TEXT NOT NULL, filename TEXT NOT NULL,
    sheet_name TEXT NOT NULL, summary_json TEXT NOT NULL, source_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS supplier_po_revisions (
    record_id TEXT NOT NULL REFERENCES supplier_po_records(id), revision INTEGER NOT NULL,
    data_json TEXT NOT NULL, source_json TEXT NOT NULL, review_json TEXT NOT NULL, archived_at TEXT NOT NULL,
    PRIMARY KEY(record_id,revision)
  );`);
  const previews=new Map();
  const hash=value=>createHash('sha256').update(value).digest('hex');
  const records=()=>db.prepare('SELECT * FROM supplier_po_records ORDER BY created_at,id').all().map(row=>({
    id:row.id,entity:row.entity,data:JSON.parse(row.data_json),revision:row.revision,
    currency:row.currency,amountDecimal:row.amount_decimal,status:row.status,needsReview:true,
    reviewReasons:JSON.parse(row.review_json),createdAt:row.created_at,updatedAt:row.updated_at
  }));
  const revision=()=>hash(JSON.stringify(db.prepare('SELECT id,revision,fingerprint FROM supplier_po_records ORDER BY id').all()));
  const clean=()=>{for(const [token,p]of previews)if(p.expires<Date.now())previews.delete(token);};
  const summarize=rows=>({new:rows.filter(r=>r.kind==='new').length,review:rows.filter(r=>r.kind==='review').length,
    duplicates:rows.filter(r=>r.kind==='duplicate').length,invalid:rows.filter(r=>r.kind==='invalid').length,
    flagged:rows.filter(r=>r.kind!=='invalid'&&r.kind!=='duplicate'&&r.warnings.length).length});
  const insert=db.prepare(`INSERT INTO supplier_po_records
    (id,entity,supplier_po,customer_po,quote_no,data_json,fingerprint,amount_decimal,currency,review_json,created_at,updated_at,source_json)
    VALUES (@id,@entity,@po,@customerPo,@quote,@data,@fingerprint,@amount,@currency,@review,@ts,@ts,@source)`);
  const update=db.prepare(`UPDATE supplier_po_records SET supplier_po=@po,customer_po=@customerPo,quote_no=@quote,
    data_json=@data,fingerprint=@fingerprint,amount_decimal=@amount,currency=@currency,review_json=@review,
    status='unverified',revision=revision+1,updated_at=@ts,source_json=@source WHERE id=@id`);
  app.get('/api/supplier-pos',admin.requirePerm('trading_performance','view'),(req,res)=>{
    const entity=req.query.entity||'all';if(!['all','lsb','lsk','sp'].includes(entity))return res.status(400).json({error:'Select a valid entity.'});
    res.json({records:records().filter(row=>entity==='all'||row.entity===entity)});
  });
  app.post('/api/supplier-pos/preview',admin.requirePerm('trading_performance'),(req,res)=>{
    try{
      const body=req.body||{};
      if(!Number.isSafeInteger(body.firstRow)||body.firstRow<1)throw new Error('Choose a valid source row number.');
      const parsed=model.parse(body.rows,body.mapping,body.entity,body.firstRow,body.date1904===true);
      if(!parsed.length)throw new Error('No nonempty source rows found.');
      clean();if(previews.size>=30)throw new Error('Too many pending Supplier PO previews. Cancel a preview or try again later.');
      const source={filename:String(body.filename||'Excel upload').slice(0,250),sheetName:String(body.sheetName||'').slice(0,100),
        mapping:body.mapping,columns:Array.isArray(body.columns)?body.columns.map(c=>String(c??'').slice(0,5000)):[],
        firstRow:body.firstRow,date1904:body.date1904===true,rows:body.rows};
      const bytes=Buffer.byteLength(JSON.stringify(source));
      if(bytes>20*1024*1024||[...previews.values()].reduce((n,p)=>n+(p.bytes||0),0)+bytes>40*1024*1024)throw new Error('Supplier PO preview storage is full or this workbook is too large. Cancel a preview or use a smaller workbook.');
      const rows=model.plan(parsed,records()),token=randomUUID();
      previews.set(token,{email:req.user.email,expires:Date.now()+15*60*1000,revision:revision(),rows,source,bytes});
      res.json({token,rows:rows.map(({sourceCells,...row})=>row),summary:summarize(rows),entity:body.entity});
    }catch(error){res.status(400).json({error:error.message});}
  });
  app.delete('/api/supplier-pos/preview/:token',admin.requirePerm('trading_performance'),(req,res)=>{
    const pending=previews.get(req.params.token);if(pending?.email===req.user.email&&!pending.importId)previews.delete(req.params.token);
    res.json({ok:true});
  });
  app.post('/api/supplier-pos/import',admin.requirePerm('trading_performance'),(req,res)=>{
    const body=req.body||{},pending=previews.get(body.token);
    if(!pending||pending.email!==req.user.email||pending.expires<Date.now())return res.status(409).json({error:'Preview expired. Preview the Supplier PO workbook again.'});
    if(body.confirmUnverifiedRecords!==true)return res.status(400).json({error:'Acknowledge that PO status, amounts and allocations remain unverified.'});
    if(!Array.isArray(body.choices))return res.status(400).json({error:'Review the row actions first.'});
    if(pending.importId)return res.json({importId:pending.importId,summary:pending.summary,records:records()});
    try{
      const result=db.transaction(()=>{
        if(revision()!==pending.revision){const error=new Error('Supplier PO records changed. Preview again before saving.');error.status=409;throw error;}
        const current=records(),choices=new Map(),allowedRows=new Set(pending.rows.map(r=>r.rowNumber));
        for(const choice of body.choices){
          if(!choice||!Number.isInteger(choice.rowNumber)||!allowedRows.has(choice.rowNumber)||choices.has(choice.rowNumber)||typeof choice.action!=='string')throw new Error('Invalid or duplicate row action.');
          choices.set(choice.rowNumber,choice.action);
        }
        const totals={added:0,updated:0,duplicates:0,invalid:0,skipped:0,flagged:0},ids=new Set();
        const fingerprints=new Set(current.map(row=>hash(model.canonical(row.entity,row.data))));
        const batchId=randomUUID(),ts=new Date().toISOString();
        for(const row of pending.rows){
          if(row.kind==='invalid'){totals.invalid++;continue;}
          if(row.kind==='duplicate'){totals.duplicates++;continue;}
          const action=choices.get(row.rowNumber)||'skip';if(action==='skip'){totals.skipped++;continue;}
          const target=action==='new'?null:current.find(r=>r.id===action&&row.candidates.some(c=>c.id===r.id));
          if(action!=='new'&&!target)throw new Error('Choose a saved observation from this preview or add a separate observation.');
          if(target&&ids.has(target.id))throw new Error('Two rows cannot update the same Supplier PO observation in one import.');
          const data=target?model.merge(target.data,row.data,pending.source.date1904):row.data;
          const fingerprint=hash(model.canonical(row.entity,data));
          if(fingerprints.has(fingerprint)){totals.duplicates++;continue;}
          const review=[...new Set([...model.warnings(data),...row.warnings])];
          const source={batchId,filename:pending.source.filename,sheetName:pending.source.sheetName,rowNumber:row.rowNumber,
            cells:row.sourceCells,mapping:pending.source.mapping,columns:pending.source.columns,date1904:pending.source.date1904,
            retainedFields:target?model.fields.filter(([,key])=>!model.hasValue(row.data[key])&&model.hasValue(target.data[key])).map(([,key])=>key):[]};
          const values={id:target?.id||randomUUID(),entity:row.entity,po:model.hasValue(data.supplierPo)?String(data.supplierPo):null,
            customerPo:model.hasValue(data.customerPo)?String(data.customerPo):null,quote:model.hasValue(data.quoteNo)?String(data.quoteNo):null,
            data:JSON.stringify(data),fingerprint,amount:data.amountDecimal??null,currency:data.currency??null,review:JSON.stringify(review),ts,source:JSON.stringify(source)};
          if(target){
            const previous=db.prepare('SELECT * FROM supplier_po_records WHERE id=?').get(target.id);
            db.prepare('INSERT INTO supplier_po_revisions VALUES (?,?,?,?,?,?)').run(target.id,target.revision,previous.data_json,previous.source_json,previous.review_json,ts);
            update.run(values);ids.add(target.id);totals.updated++;
          }else{insert.run(values);totals.added++;}
          fingerprints.add(fingerprint);totals.flagged++;
        }
        db.prepare('INSERT INTO supplier_po_imports VALUES (?,?,?,?,?,?,?)').run(batchId,ts,req.user.email,pending.source.filename,pending.source.sheetName,JSON.stringify(totals),JSON.stringify(pending.source));
        admin.log(req.user,'tenders','import',`Supplier PO masterlist: ${totals.added} added, ${totals.updated} updated, ${totals.duplicates} duplicates, ${totals.invalid} invalid, ${totals.skipped} skipped; status remains unverified`,{batchId,...totals});
        return {batchId,totals};
      })();
      pending.importId=result.batchId;pending.summary=result.totals;delete pending.rows;delete pending.source;pending.bytes=0;
      res.json({importId:result.batchId,summary:result.totals,records:records()});
    }catch(error){res.status(error.status||400).json({error:error.message});}
  });
  app.get('/api/supplier-pos/imports',admin.requirePerm('trading_performance','view'),(req,res)=>res.json({imports:db.prepare('SELECT id,imported_at,user_email,filename,sheet_name,summary_json FROM supplier_po_imports ORDER BY rowid DESC').all().map(row=>({
    id:row.id,importedAt:row.imported_at,userEmail:row.user_email,filename:row.filename,sheetName:row.sheet_name,summary:JSON.parse(row.summary_json)
  }))}));
  app.get('/api/supplier-pos/imports/:id/source',admin.requirePerm('trading_performance','view'),(req,res)=>{
    const row=db.prepare('SELECT source_json FROM supplier_po_imports WHERE id=?').get(req.params.id);
    if(!row)return res.status(404).json({error:'Import not found.'});res.json({source:JSON.parse(row.source_json)});
  });
  // Removes one stored Supplier PO (e.g. cancelled after an earlier upload). Uploads only
  // add or update, so this is the way to drop a PO that left the source listing. The full
  // record is copied into the activity log so the removal can be traced and re-entered.
  app.delete('/api/supplier-pos/:id',admin.requirePerm('trading_performance'),(req,res)=>{
    try{
      const removed=db.transaction(()=>{
        const row=db.prepare('SELECT * FROM supplier_po_records WHERE id=?').get(req.params.id);
        if(!row)return null;
        db.prepare('DELETE FROM supplier_po_revisions WHERE record_id=?').run(row.id);
        db.prepare('DELETE FROM supplier_po_records WHERE id=?').run(row.id);
        if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trading_record_remarks'").get())
          db.prepare("DELETE FROM trading_record_remarks WHERE record_type='supplier' AND record_key=?").run(row.id);
        const data=JSON.parse(row.data_json);
        admin.log(req.user,'tenders','delete',`Supplier PO removed: ${row.entity.toUpperCase()} ${data.supplierPo??'(no PO number)'} ${data.sourceAmount??''}`.trim(),
          {id:row.id,entity:row.entity,data,source:JSON.parse(row.source_json),createdAt:row.created_at});
        return row;
      })();
      if(!removed)return res.status(404).json({error:'Supplier PO record not found. Refresh and try again.'});
      res.json({ok:true,records:records()});
    }catch(error){res.status(500).json({error:error.message});}
  });
  app.get('/api/supplier-pos/:id/history',admin.requirePerm('trading_performance','view'),(req,res)=>{
    const row=db.prepare('SELECT * FROM supplier_po_records WHERE id=?').get(req.params.id);
    if(!row)return res.status(404).json({error:'Supplier PO observation not found.'});
    const older=db.prepare('SELECT * FROM supplier_po_revisions WHERE record_id=? ORDER BY revision DESC').all(row.id);
    res.json({versions:[{revision:row.revision,data:JSON.parse(row.data_json),source:JSON.parse(row.source_json),reviewReasons:JSON.parse(row.review_json),savedAt:row.updated_at},
      ...older.map(v=>({revision:v.revision,data:JSON.parse(v.data_json),source:JSON.parse(v.source_json),reviewReasons:JSON.parse(v.review_json),archivedAt:v.archived_at}))]});
  });
};

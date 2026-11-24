'use strict';
const {randomUUID,createHash}=require('node:crypto');
const model=require('./public/customer-po-model');

module.exports=function installCustomerPO(app,db,admin){
  // Separate import observations with stable IDs: neither PO nor quote is unique.
  db.exec(`CREATE TABLE IF NOT EXISTS customer_po_records (
    id TEXT PRIMARY KEY, entity TEXT NOT NULL,
    customer_po TEXT NOT NULL, job_no TEXT, quote_no TEXT,
    data_json TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE,
    proposed_value_minor INTEGER, currency TEXT NOT NULL DEFAULT 'MYR',
    amount_status TEXT NOT NULL DEFAULT 'unconfirmed',
    amount_scope TEXT NOT NULL DEFAULT 'unconfirmed',
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    source_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_customer_po_associations ON customer_po_records(entity,customer_po);
  CREATE INDEX IF NOT EXISTS idx_customer_po_quote ON customer_po_records(entity,quote_no);
  CREATE INDEX IF NOT EXISTS idx_customer_po_job ON customer_po_records(entity,job_no);
  CREATE TABLE IF NOT EXISTS customer_po_imports (
    id TEXT PRIMARY KEY, imported_at TEXT NOT NULL, user_email TEXT NOT NULL,
    filename TEXT NOT NULL, sheet_name TEXT NOT NULL, mapping_json TEXT NOT NULL,
    summary_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS customer_po_revisions (
    record_id TEXT NOT NULL, revision INTEGER NOT NULL,
    data_json TEXT NOT NULL, source_json TEXT NOT NULL,
    proposed_value_minor INTEGER, archived_at TEXT NOT NULL,
    PRIMARY KEY(record_id,revision)
  );`);
  const previews=new Map();
  const hash=v=>createHash('sha256').update(v).digest('hex');
  const marginSource=require('./trading-po-margin-source')(db);
  const records=()=>{
    const reviews=new Map(marginSource.read().customers.map(r=>[r.id,r.review]));
    return db.prepare('SELECT * FROM customer_po_records ORDER BY created_at,id').all().map(row=>({
    id:row.id,entity:row.entity,data:JSON.parse(row.data_json),revision:row.revision,
    proposedValueMinor:row.proposed_value_minor,currency:row.currency,amountStatus:row.amount_status,
    amountScope:row.amount_scope,createdAt:row.created_at,updatedAt:row.updated_at,
    verification:reviews.get(row.id)||null
  }));
  };
  const revision=rows=>hash(JSON.stringify(rows.map(r=>[r.id,r.revision])));
  const insert=db.prepare(`INSERT INTO customer_po_records
    (id,entity,customer_po,job_no,quote_no,data_json,fingerprint,proposed_value_minor,created_at,updated_at,source_json)
    VALUES (@id,@entity,@po,@job,@quote,@data,@fingerprint,@amount,@ts,@ts,@source)`);
  const update=db.prepare(`UPDATE customer_po_records SET customer_po=@po,job_no=@job,quote_no=@quote,
    data_json=@data,fingerprint=@fingerprint,proposed_value_minor=@amount,
    amount_status='unconfirmed',amount_scope='unconfirmed',revision=revision+1,updated_at=@ts,source_json=@source WHERE id=@id`);
  const summary=rows=>({new:rows.filter(r=>r.kind==='new').length,review:rows.filter(r=>r.kind==='review').length,
    duplicates:rows.filter(r=>r.kind==='duplicate').length,invalid:rows.filter(r=>r.kind==='invalid').length});
  app.get('/api/customer-pos',admin.requirePerm('trading_performance','view'),(req,res)=>res.json({records:records()}));
  app.post('/api/customer-pos/preview',admin.requirePerm('trading_performance'),(req,res)=>{
    try{
      const body=req.body||{};
      if(!Number.isInteger(body.firstRow)||body.firstRow<1)throw new Error('A valid source row number is required.');
      const parsed=model.parse(body.rows,body.mapping,body.entity,body.firstRow,body.date1904===true);
      if(!parsed.length)throw new Error('No nonempty rows found.');
      const existing=records();
      const raw=db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_trading'").get();
      const trading=raw?JSON.parse(raw.value):[];
      const rows=model.plan(parsed,existing,Array.isArray(trading)?trading:[]);
      const now=Date.now();
      for(const [id,p]of previews)if(p.expires<now)previews.delete(id);
      if(previews.size>=200)throw new Error('Too many pending previews. Try again later.');
      const token=randomUUID();
      previews.set(token,{email:req.user.email,expires:now+15*60*1000,revision:revision(existing),rows,
        filename:String(body.filename||'Excel upload').slice(0,250),sheetName:String(body.sheetName||'').slice(0,100),mapping:body.mapping,date1904:body.date1904===true});
      res.json({token,rows:rows.map(({sourceCells,...row})=>row),summary:summary(rows)});
    }catch(e){res.status(400).json({error:e.message});}
  });
  app.post('/api/customer-pos/import',admin.requirePerm('trading_performance'),(req,res)=>{
    const body=req.body||{},pending=previews.get(body.token);
    if(!pending||pending.email!==req.user.email||pending.expires<Date.now())return res.status(409).json({error:'Preview expired. Preview the workbook again.'});
    if(body.confirmUnverifiedAmounts!==true)return res.status(400).json({error:'Confirm that PO amounts remain unverified and excluded from totals.'});
    if(!Array.isArray(body.choices))return res.status(400).json({error:'Review the import choices first.'});
    try{
      const result=db.transaction(()=>{
        const current=records();
        if(revision(current)!==pending.revision){const err=new Error('Customer PO records changed. Preview again before importing.');err.status=409;throw err;}
        const choices=new Map();
        for(const choice of body.choices){
          if(!choice||!Number.isInteger(choice.rowNumber)||choices.has(choice.rowNumber)||!pending.rows.some(r=>r.rowNumber===choice.rowNumber))throw new Error('Invalid or duplicate row choice.');
          choices.set(choice.rowNumber,choice.action);
        }
        const totals={added:0,updated:0,duplicates:0,invalid:0,skipped:0};
        const fingerprints=new Set(current.map(r=>hash(model.canonical(r.entity,r.data))));
        const updatedIds=new Set(),batchId=randomUUID(),ts=new Date().toISOString();
        for(const row of pending.rows){
          if(row.kind==='invalid'){totals.invalid++;continue;}
          if(row.kind==='duplicate'){totals.duplicates++;continue;}
          const action=choices.get(row.rowNumber)||'skip';
          if(action==='skip'){totals.skipped++;continue;}
          const target=action==='new'?null:current.find(r=>r.id===action&&row.candidates.some(c=>c.id===r.id));
          if(action!=='new'&&!target)throw new Error('Select an existing PO record from the preview or import as a separate record.');
          if(target&&updatedIds.has(target.id))throw new Error('Two rows target the same PO record. Import them separately or skip one.');
          const data=target?model.merge(target.data,row.data):row.data;
          const fingerprint=hash(model.canonical(row.entity,data));
          if(target&&fingerprint===hash(model.canonical(target.entity,target.data))){totals.duplicates++;continue;}
          if(fingerprints.has(fingerprint)){totals.duplicates++;continue;}
          const source={batchId,filename:pending.filename,sheetName:pending.sheetName,rowNumber:row.rowNumber,cells:row.sourceCells,mapping:pending.mapping,date1904:pending.date1904};
          const values={id:target?target.id:randomUUID(),entity:row.entity,po:data.customerPo,job:data.jobNo||null,quote:data.quoteNo||null,
            data:JSON.stringify(data),fingerprint,amount:data.sourceAwardedAmountMinor??null,ts,source:JSON.stringify(source)};
          if(target){
            const previous=db.prepare('SELECT * FROM customer_po_records WHERE id=?').get(target.id);
            db.prepare('INSERT INTO customer_po_revisions VALUES (?,?,?,?,?,?)').run(target.id,target.revision,previous.data_json,previous.source_json,previous.proposed_value_minor,ts);
            fingerprints.delete(hash(model.canonical(target.entity,target.data)));
            update.run(values);updatedIds.add(target.id);totals.updated++;
          }else{insert.run(values);totals.added++;}
          fingerprints.add(fingerprint);
        }
        db.prepare('INSERT INTO customer_po_imports VALUES (?,?,?,?,?,?,?)').run(batchId,ts,req.user.email,pending.filename,pending.sheetName,JSON.stringify(pending.mapping),JSON.stringify(totals));
        admin.log(req.user,'tenders','import',`Customer PO masterlist: ${totals.added} added, ${totals.updated} updated, ${totals.duplicates} duplicates, ${totals.invalid} invalid, ${totals.skipped} skipped`,{batchId,...totals});
        return totals;
      })();
      previews.delete(body.token);res.json({summary:result,records:records()});
    }catch(e){res.status(e.status||400).json({error:e.message});}
  });
};

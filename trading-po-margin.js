'use strict';
const {randomUUID}=require('node:crypto');
const model=require('./trading-po-margin-model');
const {businessDate,scopeMargin}=require('./public/trading-performance-model');

module.exports=function installTradingPOMargin(app,db,admin){
  // Review metadata is separate from immutable import observations.
  db.exec(`CREATE TABLE IF NOT EXISTS trading_po_margin_reviews (
    record_type TEXT NOT NULL, record_id TEXT NOT NULL, source_tag TEXT NOT NULL,
    decision TEXT NOT NULL, details_json TEXT NOT NULL, review_version INTEGER NOT NULL,
    reviewed_by TEXT NOT NULL, reviewed_at TEXT NOT NULL, PRIMARY KEY(record_type,record_id)
  );
  CREATE TABLE IF NOT EXISTS trading_po_margin_review_history (
    id TEXT PRIMARY KEY, record_type TEXT NOT NULL, record_id TEXT NOT NULL,
    source_tag TEXT NOT NULL, decision TEXT NOT NULL, details_json TEXT NOT NULL,
    review_version INTEGER NOT NULL, reviewed_by TEXT NOT NULL, reviewed_at TEXT NOT NULL,
    source_snapshot_json TEXT NOT NULL
  );`);
  const previews=new Map();
  const {read,state}=require('./trading-po-margin-source')(db);
  const revision=()=>{const current=read();return model.hash([current.customers.map(r=>[r.id,r.sourceTag,r.review]),current.suppliers.map(r=>[r.id,r.sourceTag,r.review])]);};
  app.get('/api/trading-po-margin',admin.requirePerm('trading_performance','view'),(req,res)=>{
    res.set('Cache-Control','no-store');
    try{
      const full=state();
      const periodYears=[...new Set(full.customerRecords.map(r=>businessDate(r.data?.createdDate)?.slice(0,4)).filter(Boolean))];
      res.json({...scopeMargin(full,req.query),periodYears});
    }catch(error){res.status(400).json({error:error.message});}
  });
  app.post('/api/trading-po-margin/review/value-preview',admin.requirePerm('trading_performance'),(req,res)=>{
    try{
      const body=req.body||{},current=read();
      if(!['customer','supplier'].includes(body.type))throw new Error('Choose a PO source type.');
      const record=(body.type==='customer'?current.customers:current.suppliers).find(r=>r.id===body.id);
      if(!record)throw new Error('PO observation not found.');
      if(body.sourceTag!==record.sourceTag){const error=new Error('Source changed. Refresh before calculating a review preview.');error.status=409;throw error;}
      res.json({value:model.verifiedMoney(body.details||{},record.type==='supplier'?record.sourceCurrency:null),notice:'Calculation preview only. No record is verified or included until its full review is confirmed.'});
    }catch(error){res.status(error.status||400).json({error:error.message});}
  });
  app.post('/api/trading-po-margin/review/preview',admin.requirePerm('trading_performance'),(req,res)=>{
    try{
      const body=req.body||{};if(!['customer','supplier'].includes(body.type))throw new Error('Select a Customer or Supplier PO observation.');
      const current=read(),records=body.type==='customer'?current.customers:current.suppliers;
      const record=records.find(r=>r.id===body.id);if(!record){const error=new Error('PO observation not found.');error.status=404;throw error;}
      if(body.sourceTag!==record.sourceTag){const error=new Error('Source changed. Refresh and review the current observation.');error.status=409;throw error;}
      const customers=current.customers.map(model.effective),suppliers=current.suppliers.map(model.effective);
      const proposal=model.validateReview(model.effective(record),body,customers,suppliers);
      for(const [token,p]of previews)if(p.expires<Date.now())previews.delete(token);
      if(previews.size>=50)throw new Error('Too many pending margin reviews. Finish an existing review or try again later.');
      const token=randomUUID();previews.set(token,{email:req.user.email,expires:Date.now()+15*60*1000,revision:revision(),type:body.type,id:body.id,sourceTag:record.sourceTag,proposal,record});
      res.json({token,proposal,notice:'Only confirmed eligible groups enter the dashboard. MYR reporting rounds each verified net PO value once to cents; original values remain unchanged.'});
    }catch(error){res.status(error.status||400).json({error:error.message});}
  });
  app.post('/api/trading-po-margin/review',admin.requirePerm('trading_performance'),(req,res)=>{
    const pending=previews.get(req.body?.token);
    if(!pending||pending.email!==req.user.email||pending.expires<Date.now())return res.status(409).json({error:'Review preview expired. Preview the review again.'});
    if(req.body.confirm!==true)return res.status(400).json({error:'Review the MYR values, matching references and allocations before confirming.'});
    if(pending.saved)return res.json({ok:true,...state()});
    try{
      db.transaction(()=>{
        if(revision()!==pending.revision){const error=new Error('PO data or reviews changed. Refresh and preview this review again.');error.status=409;throw error;}
        const old=db.prepare('SELECT review_version FROM trading_po_margin_reviews WHERE record_type=? AND record_id=?').get(pending.type,pending.id);
        const version=(old?.review_version||0)+1,ts=new Date().toISOString(),details=JSON.stringify(pending.proposal.details);
        db.prepare(`INSERT INTO trading_po_margin_reviews VALUES (?,?,?,?,?,?,?,?)
          ON CONFLICT(record_type,record_id) DO UPDATE SET source_tag=excluded.source_tag,decision=excluded.decision,
          details_json=excluded.details_json,review_version=excluded.review_version,reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at`).run(
          pending.type,pending.id,pending.sourceTag,pending.proposal.decision,details,version,req.user.email,ts);
        const {review,...source}=pending.record;
        db.prepare('INSERT INTO trading_po_margin_review_history VALUES (?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),pending.type,pending.id,pending.sourceTag,pending.proposal.decision,details,version,req.user.email,ts,JSON.stringify(source));
        admin.log(req.user,'tenders','update',`PO margin review: ${pending.type} observation ${pending.id.slice(0,8)} ${pending.proposal.decision}`,{recordType:pending.type,recordId:pending.id,reviewVersion:version,decision:pending.proposal.decision});
      })();pending.saved=true;res.json({ok:true,...state()});
    }catch(error){res.status(error.status||400).json({error:error.message});}
  });
  app.delete('/api/trading-po-margin/review/preview/:token',admin.requirePerm('trading_performance'),(req,res)=>{
    const pending=previews.get(req.params.token);if(pending?.email===req.user.email&&!pending.saved)previews.delete(req.params.token);res.json({ok:true});
  });
  app.get('/api/trading-po-margin/reviews/:type/:id',admin.requirePerm('trading_performance','view'),(req,res)=>{
    if(!['customer','supplier'].includes(req.params.type))return res.status(400).json({error:'Invalid PO review type.'});
    const rows=db.prepare('SELECT * FROM trading_po_margin_review_history WHERE record_type=? AND record_id=? ORDER BY review_version DESC').all(req.params.type,req.params.id);
    res.json({reviews:rows.map(r=>({decision:r.decision,details:JSON.parse(r.details_json),sourceTag:r.source_tag,version:r.review_version,
      reviewedBy:r.reviewed_by,reviewedAt:r.reviewed_at,source:JSON.parse(r.source_snapshot_json)}))});
  });
};

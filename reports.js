'use strict';
const {randomUUID,randomBytes,createHmac,timingSafeEqual}=require('node:crypto');
const model=require('./reports-model');
module.exports=function installReports(app,db,admin){
  db.exec(`CREATE TABLE IF NOT EXISTS commercial_reports (
    id TEXT PRIMARY KEY, source TEXT NOT NULL CHECK(source='trading'), type TEXT NOT NULL,
    period_start TEXT NOT NULL, period_end TEXT NOT NULL, entity TEXT NOT NULL,
    snapshot_json TEXT NOT NULL, remarks_json TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('Draft','Final')), version INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL, created_by_name TEXT NOT NULL, created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL, synced_at TEXT NOT NULL, finalized_by TEXT, finalized_at TEXT
  ); CREATE INDEX IF NOT EXISTS commercial_reports_created ON commercial_reports(created_at);`);
  // A deployment-wide signing key protects stateless preview receipts. Generation
  // writes nothing; the key is initialized once with the module schema at startup.
  db.exec('CREATE TABLE IF NOT EXISTS commercial_report_config(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  if (!db.prepare('SELECT 1 FROM commercial_report_config WHERE key=?').get('preview_signing_key')) {
    if (process.env.REPLIT_DEPLOYMENT) throw Object.assign(new Error('CRM_REPORT_CONFIGURATION_MISSING'), {code:'CRM_REPORT_CONFIGURATION_MISSING'});
    db.prepare('INSERT INTO commercial_report_config VALUES(?,?)').run('preview_signing_key',randomBytes(32).toString('hex'));
  }
  const signingKey=()=>db.prepare("SELECT value FROM commercial_report_config WHERE key='preview_signing_key'").get().value;
  const signature=payload=>createHmac('sha256',signingKey()).update(payload).digest('base64url');
  const get=db.prepare('SELECT * FROM commercial_reports WHERE id=?');
  const shape=r=>({id:r.id,source:JSON.parse(r.snapshot_json).source||r.source,status:r.status,version:r.version,snapshot:JSON.parse(r.snapshot_json),remarks:JSON.parse(r.remarks_json),createdBy:r.created_by,createdByName:r.created_by_name,createdAt:r.created_at,updatedAt:r.updated_at,syncedAt:r.synced_at,finalizedBy:r.finalized_by,finalizedAt:r.finalized_at});
  // The legacy source column is retained for database compatibility. The signed
  // snapshot owns selectedSections, per-section sources, and the schema version.
  const analytics=require('./trading-analytics')(db);
  function live(input){return model.buildMulti(input,{
    trading:()=>({records:analytics.records(),margin:analytics.margin()}),
    tender:()=>({records:require('./tender-import').readState(db).records}),
    supplierPO:()=>{const m=require('./public/supplier-po-performance-model'),asOf=new Date().toISOString().slice(0,10),observations=db.prepare('SELECT * FROM po_monitoring_records ORDER BY entity,po_key').all().map(r=>({...r,data:JSON.parse(r.data_json)}));return {...m.records(observations,asOf),asOf};},
    customerPO:()=>{const m=require('./public/customer-po-performance-model');return m.records(db.prepare('SELECT id,entity,customer_po,data_json,proposed_value_minor,currency FROM customer_po_records ORDER BY entity,customer_po,id').all());},
    sourcingQuotation:()=>({records:require('./sourcing-quotation').read(db).records,asOf:require('./public/sourcing-quotation-model').today()})
  });}
  function remarks(input={}){const result={};for(const key of ['highlights','concerns','opportunities','actions']){if(input[key]!=null&&typeof input[key]!=='string')throw Error('Remarks must be text.');result[key]=input[key]||'';if(result[key].length>20000)throw Error('Each remarks section is limited to 20,000 characters.');}return result;}
  const sectionPermission={trading:'trading_performance',tender:'tender_performance',supplierPO:'supplier_po_performance',customerPO:'customer_po_performance',sourcingQuotation:'sourcing_quotation_performance'};
  const denied=()=>Object.assign(Error('No access to one or more report sections'),{status:403});
  function authorizeSections(req,keys){
    if(!keys.length || keys.some(k=>!sectionPermission[k] || !req.user.perms[sectionPermission[k]]?.view))throw denied();
  }
  function authorizeSnapshot(req,snapshot){
    // Check both declarations and actual section payloads; legacy snapshots are Trading.
    authorizeSections(req,[...new Set([...(snapshot.selectedSections||['trading']),...Object.keys(snapshot.sections||{})])]);
  }
  function selectedInput(req,input){
    const sections=input.sections===undefined?Object.keys(sectionPermission).filter(k=>req.user.perms[sectionPermission[k]]?.view):model.sectionSelection(input.sections);
    authorizeSections(req,sections);return {...input,sections};
  }
  const guard=cap=>(req,res,next)=>{const u=req.user;if(!u)return res.status(401).json({error:'Sign in required'});if(!u.perms.reports?.view||(cap!=='view'&&(!u.perms.reports?.edit||(!u.perms.admin?.edit&&!u.perms['reports_'+cap]?.edit))))return res.status(403).json({error:'No permission to '+cap+' reports'});next();};
  const wrap=fn=>(req,res,next)=>{Promise.resolve().then(()=>fn(req,res)).catch(e=>{if(!res.headersSent)res.status(e.status||400).json({error:e.message});else next(e);});};
  function record(req){const r=get.get(req.params.id);if(!r)throw Object.assign(Error('Report not found'),{status:404});authorizeSnapshot(req,JSON.parse(r.snapshot_json));return r;}
  function draft(req){const r=record(req);if(r.status!=='Draft')throw Object.assign(Error('Final reports are locked historical snapshots.'),{status:409});if(req.body.version!==r.version)throw Object.assign(Error('This report changed. Reopen it before saving.'),{status:409});return r;}
  function preview(req){
    try{const token=req.body.previewId;if(typeof token!=='string'||token.length>500000)throw Error();
      const parts=token.split('.');if(parts.length!==2)throw Error();const expected=Buffer.from(signature(parts[0])),actual=Buffer.from(parts[1]);
      if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw Error();
      const p=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));
      if(p.owner!==req.user.email||p.expires<Date.now())throw Error();authorizeSnapshot(req,p.snapshot);return p;
    }catch(e){if(e.status===403)throw e;throw Error('Preview invalid or expired. Generate the report again.');}
  }
  app.get('/api/reports/availability',guard('view'),wrap((req,res)=>{authorizeSections(req,['trading']);res.json(model.availability(analytics.records(),req.query.entity||'all'));}));
  app.post('/api/reports/preview',guard('generate'),wrap((req,res)=>{const snapshot=live(selectedInput(req,req.body)),syncedAt=new Date().toISOString();
    const payload=Buffer.from(JSON.stringify({snapshot,syncedAt,owner:req.user.email,expires:Date.now()+3600000})).toString('base64url');
    res.json({previewId:payload+'.'+signature(payload),status:'Unsaved',snapshot,remarks:remarks(),syncedAt,createdAt:syncedAt,createdBy:req.user.email,createdByName:req.user.name});}));
  app.get('/api/reports',guard('view'),wrap((req,res)=>{const rows=db.prepare('SELECT * FROM commercial_reports ORDER BY created_at DESC').all();res.json({reports:rows.filter(r=>{try{authorizeSnapshot(req,JSON.parse(r.snapshot_json));return true;}catch{return false;}}).map(shape)});}));
  app.post('/api/reports',guard('manage'),wrap((req,res)=>{const p=preview(req),id=randomUUID(),now=new Date().toISOString(),s=p.snapshot;
    db.transaction(()=>{db.prepare(`INSERT INTO commercial_reports(id,source,type,period_start,period_end,entity,snapshot_json,remarks_json,status,created_by,created_by_name,created_at,updated_at,synced_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,'trading',s.period.type,s.period.start,s.period.end,s.period.entity,JSON.stringify(s),JSON.stringify(remarks(req.body.remarks)),'Draft',req.user.email,req.user.name,now,now,p.syncedAt);admin.log(req.user,'reports','create','Saved report draft '+id);})();res.status(201).json(shape(get.get(id)));}));
  app.get('/api/reports/:id',guard('view'),wrap((req,res)=>res.json(shape(record(req)))));
  app.put('/api/reports/:id/remarks',guard('manage'),wrap((req,res)=>{db.transaction(()=>{const r=draft(req);db.prepare('UPDATE commercial_reports SET remarks_json=?,version=version+1,updated_at=? WHERE id=?').run(JSON.stringify(remarks(req.body.remarks)),new Date().toISOString(),r.id);admin.log(req.user,'reports','update','Updated report remarks '+r.id);})();res.json(shape(record(req)));}));
  app.post('/api/reports/:id/refresh',guard('manage'),wrap((req,res)=>{db.transaction(()=>{const r=draft(req),stored=JSON.parse(r.snapshot_json),snapshot=live(selectedInput(req,{...stored.period,sections:stored.selectedSections||['trading']})),now=new Date().toISOString();db.prepare('UPDATE commercial_reports SET snapshot_json=?,synced_at=?,updated_at=?,version=version+1 WHERE id=?').run(JSON.stringify(snapshot),now,now,r.id);admin.log(req.user,'reports','update','Refreshed selected report sections '+r.id);})();res.json(shape(record(req)));}));
  app.post('/api/reports/:id/finalize',guard('finalize'),wrap((req,res)=>{if(req.body.confirm!==true)throw Error('Confirm finalization first.');db.transaction(()=>{const r=draft(req),now=new Date().toISOString();db.prepare("UPDATE commercial_reports SET status='Final',finalized_by=?,finalized_at=?,updated_at=?,version=version+1 WHERE id=?").run(req.user.email,now,now,r.id);admin.log(req.user,'reports','update','Finalized report '+r.id);})();res.json(shape(record(req)));}));
  const exporter=require('./reports-export');
  app.get('/api/reports/:id/export/:format',guard('view'),wrap(async(req,res)=>exporter(shape(record(req)),req.params.format,res,{appendix:req.query.appendix==='1'})));
  app.post('/api/reports/preview/export/:format',guard('generate'),wrap(async(req,res)=>{const p=preview(req);await exporter({status:'Unsaved',snapshot:p.snapshot,remarks:remarks(req.body.remarks),syncedAt:p.syncedAt,createdAt:p.syncedAt,createdBy:req.user.email,createdByName:req.user.name},req.params.format,res,{appendix:req.body.appendix===true});}));
};

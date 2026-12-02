'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const registry=require('../swec-registry'),m=require('../public/swec-code-model'),source=require('../swec-reference/records.json');
const importer=require('../swec-code-import');

let parsedOnce;
const parsed=async()=>parsedOnce||(parsedOnce=await registry.parseWorkbook());

test('workbook parsing matches the user-confirmed PLMS and company totals',async()=>{
  const p=await parsed();
  assert.equal(new Set(p.plms.map(r=>r.code)).size,1136);
  assert.equal(p.plms.length,1880);
  assert.equal(p.errors.length,0);
  assert.deepEqual(Object.fromEntries(Object.entries(p.entities).map(([k,v])=>[k,[v.rows.length,v.expiry]])),{lsb:[210,'2029-04-16'],lsk:[147,'2027-03-31'],sp:[97,'2029-01-11']});
  assert.equal(registry.mooKey('Self Operated'),registry.mooKey('self-operated'));
});

test('migration plan merges the CRM list into LSB with the agreed rules',async()=>{
  const legacy=source.records.map(r=>({...r,entity:null}));
  const plan=registry.buildPlan(await parsed(),legacy),s=plan.summary;
  assert.deepEqual([s.perEntity.lsb.active,s.perEntity.lsk.active,s.perEntity.sp.active],[207,147,97]);
  assert.deepEqual([s.perEntity.lsb.notActive,s.perEntity.lsb.noCode],[22,5]);
  assert.deepEqual([s.coverage.heldBy3,s.coverage.heldBy2,s.coverage.heldBy1],[60,95,81]);
  assert.deepEqual(s.coverage.exclusive,{lsb:54,lsk:3,sp:24});
  assert.equal(s.legacy.matched+s.legacy.moo_corrected+s.legacy.not_active,228);
  assert.deepEqual([s.legacy.matched+s.legacy.moo_corrected,s.legacy.not_active],[206,22]);
  const remarks=plan.registrations.filter(r=>r.legacyId).reduce((m,r)=>(m[r.data.migrationRemark]=(m[r.data.migrationRemark]||0)+1,m),{});
  assert.deepEqual(remarks,{[registry.REMARKS.active]:206,[registry.REMARKS.notActive]:22});
  assert.equal(plan.registrations.find(r=>r.code==='24241400S'&&r.entity==='lsb').data.migrationRemark,registry.REMARKS.added);
  const corrected=plan.outcomes.find(o=>o.code==='21121100P');
  assert.equal(corrected.outcome,'moo_corrected');assert.equal(corrected.newMoo,'Dealer');
  assert.deepEqual(plan.skipped.map(x=>x.code).sort(),['24151200P','24151600P','24152400P']);
  assert.deepEqual(plan.added.map(a=>a.code),['24241400S']);
  assert.equal(plan.blockers.length,0);
  // Nothing in the plan loses a CRM field.
  for(const r of legacy){const reg=plan.registrations.find(x=>x.legacyId===r.id);assert.ok(reg,'kept '+r.id);for(const f of ['service','manufacturer','detailsNeeded','applicationRemarks','validUntil'])assert.equal(reg.data[f],r[f]);}
  assert.equal(registry.buildPlan(await parsed(),legacy).hash,plan.hash,'plan is deterministic');
});

test('review, load, idempotent reload, compatibility API and rollback',{timeout:60000},async t=>{
  const db=new Database(':memory:'),app=express();app.use(express.json());db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
  const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
  try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
  for(const [name,edit]of [['editor',true],['viewer',false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@reg.test',name,JSON.stringify({equipment:{view:true,edit},admin:{view:false,edit:false}}),1,'x','x');
  require('../swec-code')(app,db,admin);
  const insert=db.prepare('INSERT INTO swec_code_records(id,data_json) VALUES(?,?)');for(const r of source.records)insert.run(r.id,JSON.stringify(r));
  const legacyBefore=db.prepare('SELECT * FROM swec_code_records ORDER BY rowid').all();
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
  const call=async(route,body,user='editor',method=body?'POST':'GET')=>{const res=await fetch('http://127.0.0.1:'+server.address().port+route,{method,headers:{'Content-Type':'application/json','X-User-Email':user+'@reg.test'},body:body?JSON.stringify(body):undefined});return {status:res.status,body:res.headers.get('content-type')?.includes('json')?await res.json():Buffer.from(await res.arrayBuffer())};};

  assert.equal((await call('/api/swec-code/migration',null,'viewer')).status,403);
  const review=(await call('/api/swec-code/migration')).body;
  assert.equal(review.state.appliedAt,null);assert.equal(review.summary.plms.rows,1880);
  assert.equal(db.prepare('SELECT count(*) n FROM swec_registrations').get().n,0,'review writes nothing');
  const xlsx=(await call('/api/swec-code/migration/report.xlsx')).body,wb=new ExcelJS.Workbook();await wb.xlsx.load(xlsx);
  assert.deepEqual(wb.worksheets.map(w=>w.name),['Summary','CRM entries','New from workbook','Skipped']);assert.equal(wb.getWorksheet('CRM entries').rowCount,229);
  assert.equal((await call('/api/swec-code/migration/source',{source:'registry'})).status,409,'cannot switch before loading');
  assert.equal((await call('/api/swec-code/migration/apply',{confirm:true,reportHash:'stale'})).status,409);
  assert.equal((await call('/api/swec-code/migration/apply',{reportHash:review.hash})).status,400);
  const receipt=(await call('/api/swec-code/migration/apply',{confirm:true,reportHash:review.hash})).body;
  assert.deepEqual(receipt.inserted,{masters:1136,moos:1880,licences:3,registrations:473});
  const again=(await call('/api/swec-code/migration/apply',{confirm:true,reportHash:review.hash})).body;
  assert.deepEqual(again.inserted,{masters:0,moos:0,licences:0,registrations:0});assert.equal(again.alreadyLoaded,true);
  assert.deepEqual(db.prepare('SELECT * FROM swec_code_records ORDER BY rowid').all(),legacyBefore,'legacy table untouched');

  let records=(await call('/api/swec-code',null,'viewer')).body.records;
  assert.equal(records.length,473);
  const by=e=>records.filter(r=>r.entity===e);
  assert.deepEqual(m.summarize(by('lsb'),'2026-12-01').map(s=>s.count),[207,0,0,0,22]);
  assert.ok(by('lsk').every(r=>r.validUntil==='2027-03-31'&&r.applicationStatus==='Active'));
  const fixed=records.find(r=>r.supplierCode==='21121100P');assert.equal(fixed.moo,'Dealer');assert.equal(fixed.manufacturer,source.records.find(r=>r.id===fixed.id).manufacturer);
  assert.equal(by('lsb').filter(r=>r.applicationStatus==='Not Active').length,22);
  assert.equal(by('lsb').filter(r=>r.migrationRemark===registry.REMARKS.notActive).length,22);

  // Same Code + MOO is allowed for another company; an exact duplicate is not.
  const lsbOnly=by('lsb').find(r=>r.applicationStatus==='Active'&&!records.some(x=>x.entity!=='lsb'&&x.supplierCode===r.supplierCode));
  const body={...Object.fromEntries(m.fields.map(([f])=>[f,lsbOnly[f]||''])),entity:'sp',validUntil:''};
  const created=await call('/api/swec-code/records',body);assert.equal(created.status,201);
  assert.equal((await call('/api/swec-code/records',body)).status,409);
  assert.equal(db.prepare('SELECT status FROM swec_registrations WHERE id=?').get(created.body.record.id).status,'active');
  // Editing a not-active entry to Approved makes it active and keeps the licence date as the default.
  const na=by('lsb').find(r=>r.registrationStatus==='not_active'&&r.supplierCode);
  const upd=await call('/api/swec-code/records/'+na.id,{...Object.fromEntries(m.fields.map(([f])=>[f,na[f]||''])),applicationStatus:'Approved',version:na.version},'editor','PUT');
  assert.equal(upd.status,200);assert.equal(db.prepare('SELECT status FROM swec_registrations WHERE id=?').get(na.id).status,'active');

  // Import matches on Entity + Code + MOO and never touches another company.
  const p=importer.plan({filename:'x.csv',rows:[['Supplier Code','Entity','Service','MOO'],[lsbOnly.supplierCode,'lsk','Svc',lsbOnly.moo],[lsbOnly.supplierCode,'lsb','Svc','']]},(await call('/api/swec-code',null,'viewer')).body.records,true);
  assert.equal(p[0].kind,'new');assert.equal(p[1].kind,'existing');assert.equal(p[1].targetId,lsbOnly.id);

  // Rollback path: the original list is shown again, unchanged.
  assert.equal((await call('/api/swec-code/migration/source',{source:'legacy'})).status,200);
  records=(await call('/api/swec-code',null,'viewer')).body.records;assert.equal(records.length,228);
  assert.equal((await call('/api/swec-code/migration/source',{source:'registry'})).status,200);
  assert.equal((await call('/api/swec-code',null,'viewer')).body.records.length,474);
});

test('production startup with the snapshot opened query_only never writes, with or without the registry tables', () => {
 const Database = require('better-sqlite3');
 const withTables = new Database(':memory:'); registry.install(withTables); withTables.pragma('query_only = ON');
 assert.doesNotThrow(() => registry.install(withTables));
 assert.equal(registry.state(withTables).source, 'legacy'); assert.equal(registry.state(withTables).unavailable, undefined);
 const pinned = new Database(':memory:'); pinned.pragma('query_only = ON');
 assert.doesNotThrow(() => registry.install(pinned));
 assert.equal(pinned.prepare("SELECT count(*) n FROM sqlite_master").get().n, 0);
 assert.deepEqual([registry.state(pinned).source, registry.state(pinned).unavailable], ['legacy', true]);
 pinned.pragma('query_only = OFF');
 assert.throws(() => registry.apply(pinned, { blockers: [] }, { email: 'a@b.c' }), e => e.status === 503 && /database update/.test(e.message));
 assert.throws(() => registry.setSource(pinned, 'registry'), e => e.status === 503);
 registry.install(pinned); assert.equal(registry.state(pinned).unavailable, undefined);
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs');
const install=require('../tender-import');
const root=path.resolve(__dirname,'..');
const seed=JSON.parse(fs.readFileSync(path.join(root,'public/index.html'),'utf8').match(/let TENDERS=(\[.*?\]);/s)[1]);
const references=Object.fromEntries(fs.readdirSync(path.join(root,'tender-masterlist-reference')).map(f=>[f.includes('(SK)')?'lsk':'lsb',fs.readFileSync(path.join(root,'tender-masterlist-reference',f))]));
const item=(overrides={})=>({'No.':1,'BB Reference':'LSB-BB-100','Tender Reference':'REF-100','Registered Company':'Lenog Sdn Bhd (LSB)','End User / Client':'New client','ITB Name':'New tender','Owner':'New owner','Deadline':'26 October 2026','Submission Status':'Submitted','ITB Status':'Evaluation','Clarification Deadline':'—','Clarification Status':'Not required','Bid / No-bid Decision':'Proceed','Internal Approval':'Approved','Scope':'Scope of work','Notes':'Import notes',...overrides});
async function workbook(items,modify){const w=new ExcelJS.Workbook(),s=w.addWorksheet('Tender Summary');s.addRow(install.HEADERS);for(const row of items)s.addRow(install.HEADERS.map(h=>row[h]??''));if(modify)modify(s,w);return Buffer.from(await w.xlsx.writeBuffer());}
async function fixture(t,records=seed){
 const db=new Database(':memory:');db.exec(fs.readFileSync(path.join(root,'server.js'),'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
 const app=express();app.use(express.json({limit:'25mb'}));const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;
 try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
 for(const [user,view,edit] of [['editor',true,true],['second',true,true],['viewer',true,false],['denied',false,false]]) db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(user+'@ten.test',user,JSON.stringify({tenders:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
 const put=(k,v)=>db.prepare('INSERT OR REPLACE INTO kv_store VALUES(?,?,?)').run(k,JSON.stringify(v),'before');
 put('lenog_crm_tenders',records);put('lenog_crm_bb_counters',{lsb:42,lsk:6,sp:5});put('lenog_crm_contacts',[{id:1,name:'Untouched contact'}]);
 install(app,db,admin);
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
 async function req(route,body,user='editor',method=body?'POST':'GET',extra={}){
  const binary=Buffer.isBuffer(body),r=await fetch('http://127.0.0.1:'+server.address().port+'/api/tender-masterlist'+route,{method,headers:{'X-User-Email':user?user+'@ten.test':'','Content-Type':binary?'application/octet-stream':'application/json','X-Filename':'Tender.xlsx',...extra},body:body===undefined?undefined:binary?body:JSON.stringify(body)});
  return {status:r.status,data:await r.json()};
 }
 const preview=async(buffer,eid='lsb')=>{const r=await req('/preview?entity='+eid,buffer);assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
 const commit=(p,choices,user='editor')=>req('/import',{token:p.token,confirm:true,choices:choices??p.rows.filter(r=>r.action==='add'&&!r.needsReview).map(r=>({rowNumber:r.rowNumber,action:'add'}))},user);
 const state=()=>install.readState(db);
 return {db,req,preview,commit,state,put};
}
for(const eid of ['lsb','lsk'])test(eid.toUpperCase()+' reference: confirmed new records only; existing matches are review-only even with forged approvals',async t=>{
 const f=await fixture(t),before=f.state(),unrelated=f.db.prepare('SELECT * FROM kv_store WHERE key=?').get('lenog_crm_contacts');
 const p=await f.preview(references[eid],eid);assert.equal(p.policy,'new-records-only');assert.equal(p.rows.length,eid==='lsb'?49:7);assert.deepEqual(f.state(),before);
 assert.equal(p.summary.invalid,eid==='lsb'?1:0);assert.equal(p.summary.existingMatches,eid==='lsb'?38:6);
 if(eid==='lsb')assert.match(p.rows.find(r=>r.errors.length).errors[0],/26 May 206/);
 else {assert.ok(p.rows.some(r=>r.warnings.some(w=>/Evalution/.test(w))));assert.ok(p.rows.some(r=>r.needsReview));}
 const match=p.rows.find(r=>r.action==='review'&&r.changes.length);assert.ok(match);
 for(const action of ['update','add']){
  const rejected=await f.commit(p,[{rowNumber:match.rowNumber,action}]);assert.equal(rejected.status,400);assert.deepEqual(f.state(),before);
 }
 assert.equal((await f.req('/import',{token:p.token,choices:[]})).status,400);
 const unselected=await f.req('/import',{token:p.token,confirm:true});assert.equal(unselected.status,200);assert.equal(unselected.data.summary.added,0);assert.deepEqual(f.state(),before,'confirmation without explicit selected new rows adds nothing');
 const first=await f.preview(references[eid],eid),result=await f.commit(first);assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(result.data.summary.updated,0);
 assert.equal(result.data.summary.added,eid==='lsb'?10:0);
 assert.deepEqual(f.state().records.slice(0,before.records.length),before.records,'all existing records are unchanged');
 const reviewed=await f.preview(references[eid],eid),allNew=reviewed.rows.filter(r=>r.action==='add').map(r=>({rowNumber:r.rowNumber,action:'add'}));
 const saved=await f.commit(reviewed,allNew);assert.equal(saved.status,200);assert.equal(saved.data.summary.updated,0);
 assert.deepEqual(f.state().records.slice(0,before.records.length),before.records,'explicit mapping approvals still cannot modify existing records');
 assert.deepEqual((await f.commit(reviewed,allNew)).data,saved.data,'token replay is idempotent');
 const full=f.state(),again=await f.preview(references[eid],eid),repeat=await f.commit(again);
 assert.equal(repeat.data.summary.added,0);assert.equal(repeat.data.summary.updated,0);assert.deepEqual(f.state(),full);
 const keys=f.state().records.map(r=>r.eid+':'+r.bbRef);assert.equal(new Set(keys).size,keys.length);
 const history=await f.req('/imports');assert.equal(history.data.imports.length,4);assert.equal(history.data.imports[0].entity,eid);
 assert.deepEqual(f.db.prepare('SELECT * FROM kv_store WHERE key=?').get('lenog_crm_contacts'),unrelated);
 assert.equal(f.db.prepare('SELECT count(*) n FROM tenders').get().n,0,'legacy table is not an import or migration destination');
});
test('all 16 fields map, source row is audited, ISO/Excel dates and counters support subsequent manual registration',async t=>{
 const f=await fixture(t,[]),p=await f.preview(await workbook([item()]));assert.deepEqual(p.headers,install.HEADERS);assert.equal(p.fields.length,16);
 const result=await f.commit(p);assert.equal(result.status,200);const r=f.state().records[0];
 assert.equal(r.bbRef,'LSB-BB-100');assert.equal(r.ref,'REF-100');assert.equal(r.eid,'lsb');assert.equal(r.itbName,'New tender');assert.equal(r.client,'New client');assert.equal(r.own,'New owner');assert.equal(r.closeDate,'2026-10-26');assert.equal(r.close,'26 Oct 2026');assert.equal(r.submissionStatus,'Submitted');assert.equal(r.itbStatus,'Evaluation');assert.equal(r.approvalStatus,'Approved');assert.equal(r.scope,'Scope of work');assert.equal(r.notes,'Import notes');assert.equal(r.bid,'Proceed');assert.equal(r.clarifStatus,'Not required');assert.equal(f.state().counters.lsb,100);assert.equal(f.state().counters.sp,5);
 const audit=JSON.parse(f.db.prepare('SELECT review_json FROM tender_masterlist_imports').get().review_json);assert.equal(audit.rows[0].raw.sourceNo,'1');assert.equal(audit.rows[0].raw.registeredCompany,'Lenog Sdn Bhd (LSB)');assert.equal(audit.changes[0].after.ref,'REF-100');
 assert.deepEqual(install.date('2026-10-26'),install.date('26 October 2026'));assert.deepEqual(install.date('46321'),install.date('26 October 2026'));assert.throws(()=>install.date('31 February 2026'));
});
test('blank Excel cells and omitted tenders never erase manual notes, scope, dates, checklists or custom fields',async t=>{
 const manual={...seed[0],scope:'Manual scope',notes:'Manual note',checklist:{commercial:[{label:'Manual document',status:'completed'}]},custom:{keep:true}};
 const f=await fixture(t,[manual,seed[1]]),p=await f.preview(await workbook([item({'BB Reference':manual.bbRef,'Tender Reference':manual.ref,'ITB Name':manual.itbName,'End User / Client':manual.client,'Deadline':'','Clarification Deadline':'','Scope':'','Notes':''})]));
 const before=f.state();assert.equal((await f.commit(p)).data.summary.updated,0);assert.deepEqual(f.state(),before);
 const p2=await f.preview(await workbook([item({'BB Reference':manual.bbRef,'Notes':'Replacement note','Scope':'','Deadline':''})]));
 assert.equal((await f.commit(p2,[{rowNumber:2,action:'update'}])).status,400);
 assert.deepEqual(f.state(),before);assert.equal(p2.rows[0].action,'review');
 await f.commit(p2,[]);assert.deepEqual(f.state(),before,'review-only confirmation never changes manual data or omitted records');
});
test('unclear statuses, wrong entity, missing/duplicate headers, formulas and invalid workbooks are validated',async t=>{
 const f=await fixture(t,[]),before=f.state();
 const p=await f.preview(await workbook([item({'BB Reference':'LSB-BB-101','ITB Status':'Unknown'}),item({'BB Reference':'LSK-BB-102','Registered Company':'LENOG (SARAWAK) SDN BHD'}),item({'BB Reference':'LSB-BB-103','Deadline':'26 May 206'})]));assert.equal(p.summary.invalid,3);await f.commit(p);assert.deepEqual(f.state(),before);
 assert.equal((await f.req('/preview?entity=lsb',await workbook([item()],s=>s.getCell('A1').value='Other'))).status,400);
 assert.equal((await f.req('/preview?entity=lsb',await workbook([item()],s=>s.getCell('Q1').value='BB Reference'))).status,400);
 const formula=await f.preview(await workbook([item()],s=>s.getCell('F2').value={formula:'"Tender"',result:'Tender'}));assert.equal(formula.summary.invalid,1);
 assert.equal((await f.req('/preview?entity=lsb',Buffer.from('not a workbook'))).status,400);
 assert.equal((await f.req('/preview?entity=sp',references.lsb)).status,400);
 const review=await f.preview(await workbook([item({'Submission Status':'Not Submitted'})]));assert.equal(review.rows[0].needsReview,true);assert.equal((await f.commit(review)).data.summary.skipped,1);
 const approved=await f.preview(await workbook([item({'Submission Status':'Not Submitted'})]));await f.commit(approved,[{rowNumber:2,action:'add'}]);assert.equal(f.state().records[0].submissionStatus,'Not yet');
});
test('duplicate source rows, conflicting keys, ambiguous saved matches and fallback identity review prevent duplicate imports',async t=>{
 const f=await fixture(t,[]);let p=await f.preview(await workbook([item(),item()]));assert.equal(p.summary.duplicates,1);assert.equal((await f.commit(p)).data.summary.added,1);
 p=await f.preview(await workbook([item(),item({'Notes':'Conflicting'})]));assert.equal(p.summary.invalid,2);const before=f.state();await f.commit(p);assert.deepEqual(f.state(),before);
 p=await f.preview(await workbook([item({'BB Reference':'LSB-BB-101'})]));assert.equal(p.summary.existingMatches,1);await f.commit(p);assert.deepEqual(f.state(),before);
 p=await f.preview(await workbook([item({'BB Reference':'','Notes':'Fallback update'})]));assert.equal(p.rows[0].needsReview,true);assert.equal(p.rows[0].action,'review');await f.commit(p);assert.deepEqual(f.state(),before);
 p=await f.preview(await workbook([item({'BB Reference':'','Notes':'Fallback update'})]));assert.equal((await f.commit(p,[{rowNumber:2,action:'update'}])).status,400);assert.deepEqual(f.state(),before);
 f.put('lenog_crm_tenders',[...f.state().records,...f.state().records]);p=await f.preview(await workbook([item()]));assert.equal(p.summary.existingMatches,1);assert.match(p.rows[0].warnings[0],/multiple saved/);
});
test('stale previews, another user, denied/view-only access, unconfirmed and forged choices cannot mutate tenders',async t=>{
 const f=await fixture(t),p=await f.preview(references.lsk,'lsk'),before=f.state();
 assert.equal((await f.req('/import',{token:p.token})).status,400);
 assert.equal((await f.commit(p,[],'second')).status,403);
 assert.equal((await f.req('/imports',undefined,'viewer')).status,200);
 for(const user of ['viewer','denied','']){assert.equal((await f.req('/preview?entity=lsk',references.lsk,user)).status,user?403:401);assert.equal((await f.commit(p,[],user)).status,user?403:401);}
 assert.equal((await f.req('/imports',undefined,'denied')).status,403);
 assert.equal((await f.commit(p,[{rowNumber:999,action:'update'}])).status,400);assert.deepEqual(f.state(),before);
 f.put('lenog_crm_tenders',[...before.records,{...seed[0],bbRef:'LSB-BB-999',notes:'Concurrent manual edit'}]);const concurrent=f.state();assert.equal((await f.commit(p)).status,409);assert.deepEqual(f.state(),concurrent);assert.equal(f.db.prepare('SELECT count(*) n FROM tender_masterlist_imports').get().n,0);
});

test('missing canonical collection blocks import instead of migrating legacy tender records',async t=>{
 const f=await fixture(t,[]);
 f.db.prepare('DELETE FROM kv_store WHERE key=?').run('lenog_crm_tenders');
 f.db.prepare('INSERT INTO tenders(bbRef,eid,itbName,notes) VALUES(?,?,?,?)').run('LSB-BB-001','lsb','Legacy manual tender','Never migrate');
 const legacy=f.db.prepare('SELECT * FROM tenders ORDER BY id').all(),store=f.db.prepare('SELECT * FROM kv_store ORDER BY key').all();
 const r=await f.req('/preview?entity=lsb',await workbook([item()]));assert.equal(r.status,409);assert.match(r.data.error,/migrating or resetting/);
 assert.deepEqual(f.db.prepare('SELECT * FROM tenders ORDER BY id').all(),legacy);assert.deepEqual(f.db.prepare('SELECT * FROM kv_store ORDER BY key').all(),store);
});

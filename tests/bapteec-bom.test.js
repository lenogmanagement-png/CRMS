'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Database=require('better-sqlite3'),express=require('express'),ExcelJS=require('exceljs');
const root=path.resolve(__dirname,'..'),original=fs.readFileSync(path.join(root,'bapteec-bom-reference/BOM Summary 13.08.26.xlsx'));
async function workbook(change){const w=new ExcelJS.Workbook();await w.xlsx.load(original);change(w.getWorksheet('BOM'),w);return Buffer.from(await w.xlsx.writeBuffer());}
async function fixture(t){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'bom-workflow-')),file=path.join(folder,'crm.db');
 const source=new Database(path.join(root,'crm.db'),{readonly:true});await source.backup(file);source.close();
 const db=new Database(file);db.pragma('foreign_keys=ON');const app=express();app.use(express.json());
 const admin=require('../admin')(app,db);
 for(const [name,view,edit]of [['editor',true,true],['viewer',true,false],['denied',false,false]])db.prepare('INSERT OR REPLACE INTO app_users VALUES (?,?,?,?,?,?)').run(name+'@bom.test',name,JSON.stringify({equipment:{view,edit},admin:{view:false,edit:false}}),1,'test','test');
 require('../bapteec-bom')(app,db,admin);db.exec('DELETE FROM bapteec_bom_revisions; DELETE FROM bapteec_bom_records; DELETE FROM bapteec_bom_imports;');const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(async()=>{await new Promise(r=>server.close(r));db.close();fs.rmSync(folder,{recursive:true,force:true});});
 const request=async(route='',body,who='editor',method)=>{const binary=Buffer.isBuffer(body);const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/bapteec-bom'+route,{method:method||(body?'POST':'GET'),headers:{'X-User-Email':who+'@bom.test','Content-Type':binary?'application/octet-stream':'application/json','X-Filename':'BOM.xlsx'},body:binary?body:body?JSON.stringify(body):undefined});return {status:response.status,data:await response.json()};};
 const preview=async(buffer=original)=>{const r=await request('/preview',buffer);assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
 const save=async(p)=>{const r=await request('/import',{token:p.token,confirm:true});assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
 return {db,file,request,preview,save};
}
test('real BOM workbook import, repeat/update history, optional blanks, preservation, and durable records',{timeout:30000},async t=>{
 const {db,file,request,preview,save}=await fixture(t);
 const snapshot=()=>db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'bapteec_bom_%' AND name NOT IN ('activity_log','sqlite_sequence') ORDER BY name").all().map(({name})=>[name,db.prepare('SELECT * FROM "'+name+'" ORDER BY rowid').all()]);
 const baseline=snapshot();const p=await preview();assert.deepEqual(p.summary,{added:936,updated:0,unchanged:0,duplicates:0,invalid:0,skipped:0,rejected:0});assert.equal(db.prepare('SELECT count(*) n FROM bapteec_bom_records').get().n,0);
 const first=await save(p);assert.deepEqual(await save(p),first);
 let data=(await request()).data.records;assert.equal(data.length,936);for(const [f,n]of [['serial',55],['drawing',9],['materials',18]])assert.equal(new Set(data.map(r=>r[f])).size,n);
 assert.equal(data.filter(r=>!r.tag).length,630);assert.equal(data.filter(r=>!r.remark).length,826);
 const repeated=await preview();assert.equal(repeated.summary.unchanged,936);assert.equal(repeated.summary.skipped,936);assert.equal(repeated.summary.rejected,0);await save(repeated);assert.equal(db.prepare('SELECT count(*) n FROM bapteec_bom_revisions').get().n,936);
 const changed=await workbook(s=>{s.getRow(4).getCell(8).value='Updated material';s.getRow(4).getCell(4).value='';s.getRow(4).getCell(9).value='Updated remark';});
 const update=await preview(changed);assert.equal(update.summary.updated,1);await save(update);
 data=(await request()).data.records;const record=data.find(r=>r.no==='1');assert.equal(record.materials,'Updated material');assert.equal(record.tag,'');assert.equal(record.version,2);
 const history=(await request('/records/'+record.id+'/history')).data.history;assert.equal(history.length,2);assert.equal(history[1].data.materials,'WCB SA-216');
 const subset=await workbook(s=>s.spliceRows(5,935));assert.equal((await preview(subset)).summary.updated,1);await save(await preview(subset));assert.equal((await request()).data.records.length,936);
 assert.equal((await request('/imports')).data.imports.length,4);
 const durable=new Database(file,{readonly:true});assert.equal(durable.prepare('SELECT count(*) n FROM bapteec_bom_records').get().n,936);assert.equal(durable.pragma('integrity_check',{simple:true}),'ok');durable.close();assert.deepEqual(snapshot(),baseline);
});
test('duplicate conflicts, invalid workbooks, identity changes, stale previews, and permissions',{timeout:30000},async t=>{
 const {db,request,preview,save}=await fixture(t);
 const duplicate=await workbook(s=>s.addRow(s.getRow(4).values));assert.equal((await preview(duplicate)).summary.duplicates,1);
 const conflict=await workbook(s=>{const r=s.addRow(s.getRow(4).values);r.getCell(8).value='Conflicting material';});const invalid=await preview(conflict);assert.equal(invalid.token,null);assert.equal(invalid.summary.rejected,1);assert.match(invalid.errors[0].message,/Conflicting duplicate/);
 const missing=await preview(await workbook(s=>s.getRow(4).getCell(7).value=''));assert.equal(missing.token,null);
 const wrong=await request('/preview',await workbook((s,w)=>{s.name='Wrong';}));assert.equal(wrong.status,400);
 const header=await request('/preview',await workbook(s=>s.getRow(3).getCell(1).value='Wrong'));assert.equal(header.status,400);
 for(const user of ['viewer','denied','unknown']){assert.equal((await request('/preview',original,user)).status,user==='unknown'?401:403);assert.equal((await request('/import',{token:'fake',confirm:true},user)).status,user==='unknown'?401:403);}
 assert.equal((await request('/imports',undefined,'denied')).status,403);
 assert.equal((await request('',undefined,'viewer')).status,200);assert.equal((await request('',undefined,'denied')).status,403);
 const p=await preview(),stale=await preview();assert.equal((await request('/import',{token:p.token,confirm:true},'viewer')).status,403);assert.equal((await request('/import',{token:p.token})).status,400);await save(p);
 assert.equal((await request('/import',{token:stale.token,confirm:true})).status,409);
 const identity=await preview(await workbook(s=>s.getRow(4).getCell(7).value='NEW-PART'));assert.equal(identity.summary.added,1);await save(identity);assert.equal(db.prepare('SELECT count(*) n FROM bapteec_bom_records').get().n,937);
});

test('manual add/edit shares Excel records, validates duplicates and permissions, records actor history, and detects stale edits',{timeout:30000},async t=>{
 const {db,request,preview,save}=await fixture(t);await save(await preview());
 const before=db.prepare('SELECT * FROM bapteec_bom_records ORDER BY rowid').all();
 const record={no:'937',serial:'MANUAL-001',drawing:'DRAW-M1',tag:'',model:'MODEL-M1',partName:'Manual Body',partNo:'PART-M1',materials:'Manual steel',remark:''};
 for(const who of ['viewer','denied','unknown'])assert.equal((await request('/records',record,who)).status,who==='unknown'?401:403);
 assert.equal((await request('/records',{...record,serial:''})).status,400);
 assert.equal((await request('/records',{...record,remark:{bad:true}})).status,400);
 const added=await request('/records',record);assert.equal(added.status,200);assert.equal(added.data.version,1);
 assert.deepEqual(db.prepare('SELECT * FROM bapteec_bom_records ORDER BY rowid LIMIT 936').all(),before);
 const duplicate=await request('/records',{...record,serial:' manual-001 ',partName:'MANUAL   BODY'});assert.equal(duplicate.status,409);
 const id=added.data.id;
 assert.equal((await request('/records/'+id,{...record,version:1},'viewer','PUT')).status,403);
 const changed={...record,materials:'Manual alloy',remark:'Changed by editor',version:1};
 const edited=await request('/records/'+id,changed,'editor','PUT');assert.equal(edited.status,200);assert.equal(edited.data.version,2);
 assert.equal((await request('/records/'+id,changed,'editor','PUT')).status,409);
 const noop=await request('/records/'+id,{...changed,version:2},'editor','PUT');assert.equal(noop.data.changed,false);
 const first=(await request()).data.records[0];const collision=await request('/records/'+id,{...first,version:2},'editor','PUT');assert.equal(collision.status,409);
 const identity=await request('/records/'+id,{...changed,partNo:'PART-M2',version:2},'editor','PUT');assert.equal(identity.data.version,3);
 const history=(await request('/records/'+id+'/history')).data.history;assert.equal(history.length,3);assert.ok(history.every(h=>h.source_type==='manual'&&h.user_email==='editor@bom.test'&&h.imported_at));assert.equal(history[2].data.materials,'Manual steel');
 assert.equal((await request('/imports')).data.imports.length,1,'manual changes do not masquerade as Excel workbook imports');
 assert.equal((await request()).data.records.length,937);
 assert.equal(db.prepare("SELECT count(*) n FROM activity_log WHERE summary LIKE 'BAPTEEC BOM added:%' OR summary LIKE 'BAPTEEC BOM edited:%'").get().n,3);
});

test('Excel conflicts require explicit per-record choices; keep, overwrite and stale-preview protection retain revision history',{timeout:30000},async t=>{
 const {db,request,preview,save}=await fixture(t);await save(await preview());
 const first=(await request()).data.records[0],id=first.id;
 const edit=await request('/records/'+id,{...first,materials:'Protected manual material'},'editor','PUT');assert.equal(edit.status,200);
 const conflict=await preview();assert.equal(conflict.conflicts.length,1);assert.deepEqual(conflict.conflicts[0].fields,['materials']);assert.equal(conflict.conflicts[0].changedBy,'editor@bom.test');assert.equal(conflict.conflicts[0].current.materials,'Protected manual material');
 const count=db.prepare('SELECT count(*) n FROM bapteec_bom_imports').get().n;
 assert.equal((await request('/import',{token:conflict.token,confirm:true})).status,409);
 assert.equal((await request('/import',{token:conflict.token,confirm:true,conflictChoices:[{id:'wrong',action:'overwrite'}]})).status,409);
 assert.equal(db.prepare('SELECT count(*) n FROM bapteec_bom_imports').get().n,count);
 const keep=await request('/import',{token:conflict.token,confirm:true,conflictChoices:[{id,action:'keep'}]});assert.equal(keep.status,200);assert.equal(keep.data.summary.retained,1);assert.equal(keep.data.summary.updated,0);assert.equal(keep.data.summary.skipped,936);
 assert.equal((await request()).data.records.find(r=>r.id===id).materials,'Protected manual material');
 const stale=await preview();await request('/records/'+id,{...first,materials:'Newer manual material',version:2},'editor','PUT');
 assert.equal((await request('/import',{token:stale.token,confirm:true,conflictChoices:[{id,action:'overwrite'}]})).status,409);
 const overwrite=await preview();const applied=await request('/import',{token:overwrite.token,confirm:true,conflictChoices:[{id,action:'overwrite'}]});assert.equal(applied.status,200);assert.equal(applied.data.summary.updated,1);
 const history=(await request('/records/'+id+'/history')).data.history;assert.equal(history.length,4);assert.equal(history[0].source_type,'excel');assert.equal(history[1].data.materials,'Newer manual material');assert.equal(history[2].data.materials,'Protected manual material');assert.equal(history[0].data.materials,first.materials);
 // A manually created item matching a workbook row receives the same protection.
 const extra={no:'999',serial:'MANUAL-IMPORT',drawing:'D',tag:'',model:'M',partName:'Body',partNo:'P',materials:'Manual steel',remark:''};const created=await request('/records',extra);
 const incoming=await workbook(s=>s.addRow(['999','MANUAL-IMPORT','D','','M','Body','P','Excel steel','']));const manualConflict=await preview(incoming);assert.equal(manualConflict.conflicts.length,1);assert.equal(manualConflict.conflicts[0].id,created.data.id);
 assert.equal(db.prepare('SELECT count(*) n FROM bapteec_bom_records').get().n,937);
});

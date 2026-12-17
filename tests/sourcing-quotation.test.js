'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const express=require('express'),Database=require('better-sqlite3'),ExcelJS=require('exceljs'),install=require('../sourcing-quotation'),m=require('../public/sourcing-quotation-model');
const reference=fs.readFileSync(path.join(__dirname,'../reference_files/sourcing_quotation/Executive_Dashboard_Total_RFx_Submission_2026-11-11_153403.xlsx'));
const item=(extra={})=>({quotation_no:'QT-001_R1',rfx_type:'RFQ',categories:'Valves',brands:'',reference_no:'SAME-REF',title:'Valve enquiry',customer:'Customer A',created_date:'10/11/2026',due_date:'13/11/2026',pic:'Alex',status:'In Progress',...extra});
async function workbook(items,modify){const w=new ExcelJS.Workbook(),s=w.addWorksheet('Total RFx Submission');s.addRow(m.labels);for(const r of items)s.addRow(m.fields.map(f=>r[f]??null));if(modify)modify(s,w);return Buffer.from(await w.xlsx.writeBuffer());}
async function fixture(t){
 const db=new Database(':memory:');db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT);CREATE TABLE unrelated(id TEXT PRIMARY KEY,value TEXT);INSERT INTO unrelated VALUES(\'keep\',\'original\')');
 const app=express();app.use(express.json());const prior=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(prior===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=prior;}
 for(const [name,view,edit]of [['editor',true,true],['other',true,true],['viewer',true,false],['denied',false,false]])db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@sq.test',name,JSON.stringify({tenders:{view,edit},admin:{view:false,edit:false}}),1,'before','before');
 install(app,db,admin);app.use(express.static(path.join(__dirname,'../public')));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
 const base='http://127.0.0.1:'+server.address().port;
 async function request(route='',body,method=body===undefined?'GET':'POST',email='editor@sq.test'){
  const binary=Buffer.isBuffer(body);const res=await fetch(base+'/api/sourcing-quotation'+route,{method,headers:{'X-User-Email':email,'Content-Type':binary?'application/octet-stream':'application/json','X-Filename':'RFx.xlsx'},body:binary?body:body===undefined?undefined:JSON.stringify(body)});
  return {status:res.status,data:res.headers.get('content-type')?.includes('application/json')?await res.json():Buffer.from(await res.arrayBuffer())};
 }
 const preview=async rows=>{const r=await request('/preview?entity=lsb',Buffer.isBuffer(rows)?rows:await workbook(rows));assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
 const commit=(p,extra={})=>request('/import',{token:p.token,entity:p.entity,confirm:true,...extra});return {db,app,base,request,preview,commit};
}
test('actual reference reconciles every count; preserves revisions, duplicate references, raw dates and optional blanks',async()=>{
 const p=await install.parse(reference);assert.equal(p.total,123);assert.deepEqual(p.errors,[]);assert.equal(p.rows.length,123);assert.equal(p.warnings.length,11);
 const rows=p.rows.map(r=>r.record),s=m.summary(rows,'2026-11-13');assert.deepEqual([s.total,s.rfq,s.punchout,s.submitted,s.progress,s.notSubmitted,s.pending],[123,77,46,34,36,52,1]);assert.equal(s.rate,34/123*100);assert.equal(s.overdue,63);
 assert.equal(rows.filter(r=>!r.pic).length,9);assert.equal(rows.filter(r=>!r.categories).length,13);assert.equal(rows.filter(r=>!r.brands).length,119);assert.equal(rows.filter(r=>r.reference_no==='RFP-000000197474').length,2);
 assert.ok(rows.some(r=>r.quotation_no==='QT-2611_3274_R1'));assert.equal(p.rows[0].record.created_date,'2026-11-11');assert.equal(p.rows[0].raw.created_date,'11/11/2026');assert.equal(p.rows[0].record.reference_no,'6100068437');assert.equal(rows.filter(r=>r.due_date<r.created_date).length,1);
});
test('dates are strict, native Excel dates and serials work, Malaysia midnight is respected',async()=>{
 assert.equal(install.date('03/11/2026'),'2026-11-03');assert.equal(install.date('2026-11-03'),'2026-11-03');assert.equal(install.date(new Date('2026-11-03T00:00:00Z')),'2026-11-03');assert.equal(install.date(46329),'2026-11-03');assert.equal(install.date(46329-1462,true),'2026-11-03');
 for(const d of ['31/02/2026','2026-13-01','11-03-26','not a date','01/01/1800'])assert.throws(()=>install.date(d));
 const context={Intl,Date:class extends Date{constructor(...args){super(...(args.length?args:['2026-11-12T17:01:00Z']));}}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/sourcing-quotation-model.js'),'utf8'),context);assert.equal(context.SourcingQuotation.today(),'2026-11-13');
 const p=await install.parse(await workbook([item({pic:'',categories:'',brands:'',due_date:''})]));assert.equal(p.errors.length,0);assert.equal(p.rows[0].record.due_date,null);assert.equal(p.warnings.length,2);
});
test('preview is read-only; commit is atomic, auditable, idempotent, schema-preserving and database-backed',async t=>{
 const f=await fixture(t),schema=f.db.prepare("SELECT sql FROM sqlite_master ORDER BY name").all(),users=f.db.prepare('SELECT * FROM app_users').all();
 const p=await f.preview(reference);assert.equal(p.summary.new,123);assert.equal(install.read(f.db).records.length,0);assert.equal(f.db.prepare('SELECT count(*) n FROM activity_log').get().n,0);
 assert.equal((await f.commit(p,{confirm:false})).status,400);
 const saved=await f.commit(p);assert.equal(saved.status,200);assert.equal(saved.data.summary.new,123);assert.deepEqual((await f.commit(p)).data,saved.data);
 const again=await f.preview(reference);assert.equal(again.summary.unchanged,123);assert.equal((await f.commit(again)).status,200);
 const data=(await f.request()).data;assert.equal(data.records.length,123);assert.equal(data.imports.length,2);assert.equal(data.imports[1].uploadedBy,'editor@sq.test');assert.equal(data.imports[1].filename,'RFx.xlsx');assert.equal(data.imports[0].changeCount,0);
 const history=(await f.request('/imports/'+saved.data.id)).data;assert.equal(history.changes.length,123);assert.equal(history.changes[0].before,null);assert.equal(history.changes[0].after.raw.created_date,'11/11/2026');
 assert.deepEqual(f.db.prepare('SELECT sql FROM sqlite_master ORDER BY name').all(),schema);assert.deepEqual(f.db.prepare('SELECT * FROM app_users').all(),users);assert.deepEqual(f.db.prepare('SELECT * FROM unrelated').all(),[{id:'keep',value:'original'}]);
});
test('upserts changed statuses, retains missing quotations, adds revisions and rejects stale or foreign previews',async t=>{
 const f=await fixture(t);let p=await f.preview([item(),item({quotation_no:'QT-002',pic:''})]);await f.commit(p);
 p=await f.preview([item({status:'Submitted'}),item({quotation_no:'QT-001_R2'})]);assert.deepEqual([p.summary.new,p.summary.updated,p.summary.retained],[1,1,1]);assert.deepEqual(p.rows[0].changed,['status']);assert.equal((await f.commit(p)).status,200);
 let data=(await f.request()).data;assert.equal(data.records.length,3);assert.equal(data.records.find(r=>r.quotation_no==='QT-001_R1').status,'Submitted');assert.equal(data.records.find(r=>r.quotation_no==='QT-002').pic,'');
 const hist=(await f.request('/imports/'+data.imports[0].id)).data;assert.equal(hist.changes[0].before.status,'In Progress');assert.equal(hist.changes[0].after.status,'Submitted');
 const stale=await f.preview([item({status:'Pending'})]),fresh=await f.preview([item({status:'Not Submitted'})]);assert.equal((await f.request('/import',{token:fresh.token,confirm:true},'POST','other@sq.test')).status,409);await f.commit(fresh);assert.equal((await f.commit(stale)).status,409);
 p=await f.preview([item()]);await f.request('/preview/'+p.token,undefined,'DELETE');assert.equal((await f.commit(p)).status,409);
});
test('invalid headers, duplicates, formulas, unsupported formats and invalid dates block writes',async t=>{
 const f=await fixture(t);
 assert.equal((await f.request('/preview?entity=lsb',await workbook([item()],s=>s.getCell('A1').value='Wrong Header'))).status,400);
 assert.equal((await f.request('/preview?entity=lsb',Buffer.from('not a workbook'))).status,400);
 for(const rows of [[item(),item({quotation_no:' qt-001_r1 '})],[item({due_date:'31/02/2026'})],[item({status:'Approved'})],[item({customer:''})]]){const p=await f.preview(rows);assert.ok(p.errors.length);assert.equal(p.token,null);assert.equal((await f.commit(p)).status,409);assert.equal(install.read(f.db).records.length,0);}
 const duplicate=await f.preview([item(),item()]);assert.equal(duplicate.summary.invalid,2);assert.equal(duplicate.rows.length,0);
 const formula=await f.preview(await workbook([item()],s=>s.getCell('F2').value={formula:'1+1',result:2}));assert.match(formula.errors[0].message,/Formula/);
 const blank=await f.preview([item({quotation_no:' QT-001_R1 ',pic:''})]);assert.equal(blank.rows[0].record.quotation_no,' QT-001_R1 ');
 // A transaction error must roll back the collection and the audit entry together.
 f.db.exec("CREATE TRIGGER reject_log BEFORE INSERT ON activity_log BEGIN SELECT RAISE(ABORT, 'test rollback'); END");assert.equal((await f.commit(blank)).status,400);assert.equal(install.read(f.db).records.length,0);
});
test('permissions cover reads, uploads, previews, confirmation, histories, exports and direct collection bypasses',async t=>{
 const f=await fixture(t),p=await f.preview([item()]);await f.commit(p);
 for(const email of ['denied@sq.test','unknown@sq.test',''])for(const route of ['','/export.xlsx','/export.pdf','/imports/'+(await f.request()).data.imports[0].id])assert.ok([401,403].includes((await f.request(route,undefined,'GET',email)).status));
 assert.equal((await f.request('',undefined,'GET','viewer@sq.test')).status,200);
 for(const email of ['viewer@sq.test','denied@sq.test','unknown@sq.test']){assert.ok([401,403].includes((await f.request('/preview?entity=lsb',reference,'POST',email)).status));assert.ok([401,403].includes((await f.request('/reference-preview',{},'POST',email)).status));assert.ok([401,403].includes((await f.request('/import',{token:p.token,confirm:true},'POST',email)).status));}
 const store=await fetch(f.base+'/api/store',{headers:{'X-User-Email':'viewer@sq.test'}});assert.equal(store.status,200);assert.equal(Object.hasOwn((await store.json()).data,install.KEY),false);
 const bypass=await fetch(f.base+'/api/store/'+install.KEY,{method:'DELETE',headers:{'X-User-Email':'editor@sq.test'}});assert.equal(bypass.status,403);
 const privateFile=await fetch(f.base+'/reference_files/sourcing_quotation/Executive_Dashboard_Total_RFx_Submission_2026-11-11_153403.xlsx');assert.equal(privateFile.status,404);
});
test('all dashboard filters, totals, groups and trends reconcile; deadlines exclude submitted',async()=>{
 const rows=(await install.parse(reference)).rows.map(r=>r.record);
 for(const field of ['customer','pic','rfx_type','status','categories'])for(const value of new Set(rows.map(r=>r[field]))){const filtered=m.select(rows,{[field]:value||'__blank__'});assert.equal(filtered.length,rows.filter(r=>r[field]===value).length);}
 assert.equal(m.select(rows,{year:'2026',month:'11'}).length,123);assert.equal(m.select(rows,{year:'2025'}).length,0);assert.equal(m.select(rows,{from:'2026-11-11',to:'2026-11-11'}).length,6);assert.equal(m.select(rows,{basis:'due_date',from:'2026-11-13',to:'2026-11-13'}).length,17);
 assert.equal(m.select(rows,{search:'QT-2611_3274_R1'}).length,1);assert.ok(m.select(rows,{search:'13/11/2026'}).length>0);assert.equal(m.select(rows,{rfx_type:'RFQ',status:'Submitted'}).length,rows.filter(r=>r.rfx_type==='RFQ'&&r.status==='Submitted').length);
 for(const period of ['daily','weekly','monthly'])assert.equal(m.trend(rows,period).reduce((n,r)=>n+r.RFQ+r.Punchout,0),123);
 assert.equal(m.groups(rows,'pic').reduce((n,g)=>n+g.total,0),123);assert.equal(m.groups(rows,'customer').reduce((n,g)=>n+g.total,0),123);
 const s=m.summary([item({due_date:'2026-11-12'}),item({quotation_no:'B',due_date:'2026-11-12',status:'Submitted'}),item({quotation_no:'C',due_date:'2026-11-13'}),item({quotation_no:'D',due_date:'2026-11-16'}),item({quotation_no:'E',due_date:null})],'2026-11-13');assert.deepEqual([s.overdue,s.today,s.three,s.seven,s.undated],[1,1,1,1,1]);
});
test('sourcing imports keep independent statuses, dates and PICs for matching quotations',async t=>{
 const f=await fixture(t);
 await f.commit(await f.preview([item({status:'Not Submitted',pic:'Quotation PIC'})]));
 const submission=install.read(f.db).records;
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('RFx Sourcing'),spec=m.views.sourcing;
 sheet.addRow(spec.labels);
 for(const r of [
  item({quotation_no:' qt-001_r1 ',status:'Completed',pic:'Sourcing PIC',completed_date:'12/11/2026'}),
  item({quotation_no:'SRC-ONLY',status:'Not Completed',pic:'Sourcing PIC',due_date:'12/11/2026'}),
  item({quotation_no:'NO-DATE',status:'Completed',rfx_type:'Punchout',pic:''}),
  item({quotation_no:'IN-PROGRESS',status:'In Progress',due_date:'14/11/2026'})
 ])sheet.addRow(spec.fields.map(field=>r[field]??null));
 const bytes=Buffer.from(await book.xlsx.writeBuffer());
 assert.equal((await f.request('/preview?entity=lsb&view=submission',bytes)).status,400);
 const wrongWorkbook=await f.request('/preview?entity=lsb&view=sourcing',reference);
 assert.equal(wrongWorkbook.status,400);
 assert.match(wrongWorkbook.data.error,/quotation submission workbook.*Completed Date/);
 assert.deepEqual(install.read(f.db).records,submission);
 assert.equal((await f.request('/preview?entity=lsb&view=sourcing',bytes,'POST','viewer@sq.test')).status,403);
 const p=(await f.request('/preview?entity=lsb&view=sourcing',bytes)).data;
 assert.equal(p.summary.new,4);assert.equal(p.view,'sourcing');assert.ok(p.warnings.some(w=>/Completed Date missing/.test(w.message)));
 assert.equal(install.read(f.db).sourcingRecords,undefined);
 assert.equal((await f.commit(p)).status,200);
 const {records,sourcingRecords,imports}=(await f.request()).data;
 assert.deepEqual(records,submission);
 assert.equal(sourcingRecords.find(r=>m.key(r)===m.key(records[0])).status,'Completed');
 assert.equal(records[0].status,'Not Submitted');assert.equal(records[0].completed_date,undefined);
 assert.equal(imports[0].view,'sourcing');
 const stats=m.summary(sourcingRecords,'2026-11-13','sourcing');
 assert.deepEqual([stats.total,stats.completed,stats.progress,stats.notCompleted,stats.rate,stats.overdue,stats.three,stats.rfq,stats.punchout],[4,2,1,1,50,1,1,3,1]);
 assert.equal(m.groups(sourcingRecords,'pic','2026-11-13','sourcing').find(g=>g.value==='Sourcing PIC').rate,50);
 assert.deepEqual(m.trend(sourcingRecords,'daily','sourcing'),[{label:'2026-11-12',RFQ:1,Punchout:0}]);
 assert.equal(m.select(sourcingRecords,{view:'sourcing',basis:'completed_date',from:'2026-11-12',to:'2026-11-12',search:'12/11/2026'}).length,1);
 const exported=await f.request('/export.xlsx?view=sourcing&status=Completed&basis=completed_date&from=2026-11-12');
 const worksheet=(await new ExcelJS.Workbook().xlsx.load(exported.data)).worksheets[0];
 assert.equal(worksheet.rowCount,2);assert.equal(worksheet.getCell('L1').value,'Completed Date');assert.equal(worksheet.getCell('L2').value,'12/11/2026');
 assert.equal((await f.request('/export.pdf?view=sourcing')).data.subarray(0,5).toString(),'%PDF-');
});
test('sourcing exports without a completion-date column can be imported as supplied',async t=>{
 const f=await fixture(t);
 const input=[item({status:'Completed'}),item({quotation_no:'Q-2',status:'In Progress'})];
 const original=await workbook(input,s=>{s.name='RFx Sourcing All';});
 const originalBytes=Buffer.from(original);
 const upload=await f.request('/preview?entity=lsb&view=sourcing',original);
 assert.equal(upload.status,200);
 assert.equal(upload.data.summary.new,2);
 assert.equal(upload.data.rows[0].record.completed_date,null);
 assert.equal(Object.hasOwn(upload.data.rows[0].raw,'completed_date'),false);
 assert.deepEqual(original,originalBytes);
 assert.equal((await f.request('/preview?entity=lsb&view=submission',original)).status,400);
 await f.commit(upload.data);
 const state=install.read(f.db);
 assert.equal(state.records.length,0);
 assert.equal(m.summary(state.sourcingRecords,undefined,'sourcing').completed,1);
 assert.deepEqual(m.trend(state.sourcingRecords,'daily','sourcing'),[]);
 const generic=await workbook(input,s=>{s.name='Export';});
 assert.equal((await install.parse(generic,'sourcing')).rows.length,2);
 const ambiguous=await workbook([input[1]],s=>{s.name='Export';});
 await assert.rejects(()=>install.parse(ambiguous,'sourcing'),/could not be identified/);
 const duplicate=await workbook(input,s=>{s.name='RFx Sourcing';s.getCell('L1').value='Completed Date';s.getCell('M1').value='Completion Date';});
 await assert.rejects(()=>install.parse(duplicate,'sourcing'),/multiple Completed Date columns/);
 const dated={...state,sourcingRecords:[{...state.sourcingRecords[0],completed_date:'2026-11-12'},state.sourcingRecords[1]]};
 const parsed=await install.parse(original,'sourcing','lsb');
 assert.equal(install.compare(parsed,dated).rows[0].record.completed_date,'2026-11-12');
});
test('sourcing uses named export columns and the confirmation keeps the preview dataset',async t=>{
 const f=await fixture(t);
 await f.commit(await f.preview([item({status:'Not Submitted'})]));
 const submission=install.read(f.db).records;
 const book=new ExcelJS.Workbook();
 book.addWorksheet('Instructions').addRow(['Dashboard export']);
 const sheet=book.addWorksheet('RFx Sourcing All');
 sheet.addRow(['Sourcing export']);
 sheet.addRow([]);
 sheet.addRow(['Completed Date','Customer Name','Quotation Number','RFx Type','RFx Title','Status','Sourcing Status','Sourcing PIC']);
 sheet.addRow(['12/11/2026','Client A','QT-001_R1','RFQ','Valve enquiry','Not Submitted','Completed','Sourcing PIC']);
 const bytes=Buffer.from(await book.xlsx.writeBuffer()),original=Buffer.from(bytes);
 assert.equal((await f.request('/preview?entity=lsb&view=submission',bytes)).status,400);
 const explicit=await f.request('/preview?entity=lsb&view=sourcing',bytes);
 const automatic=await f.request('/preview?entity=lsb',bytes);
 assert.equal(explicit.status,200);assert.equal(automatic.status,200);
 assert.equal(automatic.data.view,'sourcing');assert.equal(automatic.data.sheet,'RFx Sourcing All');
 assert.deepEqual(automatic.data.rows,explicit.data.rows);
 const [{row,record}]=automatic.data.rows;
 assert.equal(row,4);
 assert.deepEqual([record.quotation_no,record.status,record.completed_date,record.pic],['QT-001_R1','Completed','2026-11-12','Sourcing PIC']);
 assert.equal((await f.commit(automatic.data,{view:'submission'})).status,409);
 assert.equal(install.read(f.db).sourcingRecords,undefined);
 assert.equal((await f.commit(automatic.data,{view:'sourcing'})).status,200);
 const reloaded=(await f.request()).data;
 assert.deepEqual(reloaded.records,submission);
 assert.equal(reloaded.sourcingRecords[0].status,'Completed');
 assert.equal(reloaded.sourcingRecords[0].completed_date,'2026-11-12');
 assert.deepEqual(bytes,original);
});
test('Excel export is filtered, has all 11 fields and escapes formula injection; PDF is a real multipage document',async t=>{
 const f=await fixture(t);await f.commit(await f.preview(reference));
 const exported=await f.request('/export.xlsx?rfx_type=RFQ&status=Submitted'),w=await new ExcelJS.Workbook().xlsx.load(exported.data),s=w.worksheets[0];assert.equal(exported.status,200);assert.deepEqual(s.getRow(1).values.slice(1),[...m.labels,'Entity']);assert.equal(s.rowCount-1,m.select(install.read(f.db).records,{rfx_type:'RFQ',status:'Submitted'}).length);s.eachRow((r,i)=>{if(i>1){assert.equal(r.getCell(2).value,'RFQ');assert.equal(r.getCell(11).value,'Submitted');}});
 const pdf=await f.request('/export.pdf?year=2026');assert.equal(pdf.status,200);assert.equal(pdf.data.subarray(0,5).toString(),'%PDF-');assert.match(pdf.data.toString('latin1'),/\/Count 2\b/);assert.equal((pdf.data.toString('latin1').match(/\/Type \/Page\b/g)||[]).length,2);
 await f.commit(await f.preview([item({quotation_no:'INJECT',title:'=HYPERLINK("evil")',customer:'+cmd',pic:'@bad'})]));const safe=await f.request('/export.xlsx?search=INJECT'),safeBook=await new ExcelJS.Workbook().xlsx.load(safe.data);assert.equal(safeBook.worksheets[0].getCell('F2').value,'\'=HYPERLINK("evil")');assert.equal(safeBook.worksheets[0].getCell('G2').value,"'+cmd");assert.equal(safeBook.worksheets[0].getCell('J2').value,"'@bad");
});

test('sourcing remarks append once, survive Excel updates and become read only when status changes',async t=>{
 const f=await fixture(t),uuid=require('node:crypto').randomUUID;
 const source=async rows=>f.preview(await workbook(rows,s=>{s.name='RFx Sourcing';}));
 const save=(body,user='editor')=>f.request('/remarks',body,'POST',user+'@sq.test');
 const note={entity:'lsb',quotation_no:'QT-001_R1',note:' Waiting for supplier ',requestId:uuid()};
 await f.commit(await f.preview([item({status:'Not Submitted'})]));
 assert.equal((await save(note)).status,404);
 const open=item({status:'Not Completed'});
 await f.commit(await source([open,item({quotation_no:'QT-001_R2',status:'Not Completed'}),item({quotation_no:'B'})]));
 for(const user of ['viewer','denied'])assert.equal((await save(note,user)).status,403);
 for(const invalid of [{note:'  '},{note:'x'.repeat(4001)},{updatedBy:'someone'},{requestId:'bad'}])assert.equal((await save({...note,...invalid})).status,400);
 assert.equal((await save({...note,quotation_no:'B'})).status,409);
 const next=await source([{...open,quotation_no:' qt-001_r1 ',pic:'New PIC'}]);
 const audit=()=>f.db.prepare('SELECT count(*) n FROM activity_log').get().n,before=audit();
 const first=await save(note);assert.equal(first.status,200);assert.equal(first.data.remarks.length,1);
 const entry=first.data.remarks[0];assert.equal(entry.updatedBy,'editor@sq.test');assert.equal(entry.updatedName,'editor');assert.ok(Date.parse(entry.updatedAt));assert.equal(entry.note,note.note.trim());
 assert.deepEqual((await save(note)).data,first.data);
 for(const conflict of [{note:'changed'},{quotation_no:'QT-001_R2'}])assert.equal((await save({...note,...conflict})).status,409);
 assert.equal((await save(note,'other')).status,409);assert.equal(audit(),before+1);
 assert.equal((await f.commit(next)).status,200);
 const results=await Promise.all(['editor','other'].map(user=>save({...note,requestId:uuid(),note:user==='editor'?'x'.repeat(4000):'Followed up'},user)));
 assert.deepEqual(results.map(r=>r.status),[200,200]);
 const completed=await source([{...open,status:'Completed'}]);await f.commit(completed);
 assert.equal((await save({...note,requestId:uuid()})).status,409);
 const data=(await f.request('',undefined,'GET','viewer@sq.test')).data;
 assert.equal(data.sourcingRemarks.length,3);assert.deepEqual(data.sourcingRemarks[0],entry);
 assert.ok(data.sourcingRemarks.every(r=>m.key(r)===m.key({...open,entity:'lsb'})));assert.ok(data.sourcingRemarks.some(r=>r.updatedBy==='other@sq.test'));
 assert.equal(data.records[0].status,'Not Submitted');assert.ok(!JSON.stringify(data.records).includes(entry.note));
 assert.ok(!JSON.stringify(install.read(f.db).imports).includes(entry.note));
});

test('entity is required, stays bound to the preview and isolates legacy rows, reports and notes',async t=>{
 const f=await fixture(t),uuid=require('node:crypto').randomUUID,quotation_no='QT-001_R1';
 const legacy={version:0,records:[item({status:'Submitted'})],sourcingRecords:[item({status:'Not Completed'})],sourcingRemarks:[{quotation_no,note:'Existing note'}],imports:[]};
 f.db.prepare('INSERT INTO kv_store VALUES(?,?,?)').run(install.KEY,JSON.stringify(legacy),'before');
 const source=status=>workbook([item({status})],s=>{s.name='RFx Sourcing';});
 const bytes=await source('Not Completed');
 for(const suffix of ['', '?entity=all','?entity=unassigned','?entity=invalid'])assert.equal((await f.request('/preview'+suffix,bytes)).status,400);
 assert.equal((await f.request('/reference-preview',{})).status,400);
 const conflicting=await workbook([item()],s=>{s.getCell('L1').value='Entity';s.getCell('L2').value='LSK';});
 assert.equal((await f.request('/preview?entity=lsb',conflicting)).data.token,null);
 const upload=async(entity,book)=>{
  const p=(await f.request('/preview?entity='+entity,book)).data;
  assert.ok(p.token);assert.equal(p.entity,entity);assert.equal(p.summary.retained,0);
  assert.equal((await f.commit(p,{entity:'invalid'})).status,409);
  assert.equal((await f.commit(p)).status,200);return p;
 };
 for(const entity of m.entities){
  assert.equal((await upload(entity,bytes)).summary.new,1);
  const result=await f.request('/remarks',{entity,quotation_no,note:entity,requestId:uuid()});assert.equal(result.status,200);assert.deepEqual(result.data.remarks.map(r=>r.note),[entity]);
  if(entity!=='sp')await upload(entity,await workbook([item({status:entity==='lsb'?'Submitted':'Not Submitted'})]));
  assert.equal((await upload(entity,await source('Completed'))).summary.updated,1);
 }
 const {data}=await f.request();assert.equal(data.sourcingRecords.length,4);assert.equal(data.sourcingRemarks.length,4);
 assert.deepEqual(m.select(data.sourcingRecords,{entity:'unassigned'}),legacy.sourcingRecords);
 assert.deepEqual(data.sourcingRemarks[0],legacy.sourcingRemarks[0]);
 for(const [entity,status] of [['lsb','submitted'],['lsk','not_submitted'],['sp','unmatched']]){
  const rows=m.comparison(data.sourcingRecords,data.records,{entity}).rows;
  assert.equal(rows.length,1);assert.equal(rows[0].comparison_status,status);
  assert.deepEqual(data.sourcingRemarks.filter(r=>m.key(r)===m.key(rows[0])).map(r=>r.note),[entity]);
 }
 const x=await f.request('/export.xlsx?entity=lsk&view=sourcing');const sheet=(await new ExcelJS.Workbook().xlsx.load(x.data)).worksheets[0];
 assert.equal(sheet.rowCount,2);assert.equal(sheet.getCell('M2').value,'LSK');
});

test('approved LSB assignment preserves older details and isolates conflicts and subsequent imports',()=>{
 const assign=require('../sourcing-lsb'),db=new Database(':memory:');
 db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT,updatedAt TEXT)');
 const row=quotation_no=>({quotation_no,importId:'old',status:'Completed',pic:'Alex',completed_date:'2026-11-13'});
 const old={version:9,records:[row('A'),row('B'),{...row(' b '),entity:'lsb'},{...row('A'),entity:'lsk'}],sourcingRecords:[row('A'),row('B'),{...row('C'),importId:'later'}],sourcingRemarks:[{quotation_no:'A',note:'Keep'},{quotation_no:'B',note:'Review'}],imports:[{id:'old',uploadedAt:'2026-12-14T01:17:12.453Z',changes:[{after:row('A')}]},{id:'later',uploadedAt:'2026-12-18T00:00:00Z'}]};
 db.prepare('INSERT INTO kv_store VALUES(?,?,?)').run(install.KEY,JSON.stringify(old),'');
 assert.equal(assign(db),true);const result=install.read(db);
 assert.deepEqual(result.records,[{...old.records[0],entity:'lsb'},...old.records.slice(1)]);
 assert.deepEqual(result.sourcingRecords,[{...row('A'),entity:'lsb'},...old.sourcingRecords.slice(1)]);
 assert.deepEqual(result.sourcingRemarks,[{...old.sourcingRemarks[0],entity:'lsb'},old.sourcingRemarks[1]]);
 assert.deepEqual(result.imports,[{...old.imports[0],entity:'lsb'},old.imports[1]]);
 assert.equal(result.version,10);assert.equal(assign(db),false);assert.deepEqual(install.read(db),result);db.close();
});

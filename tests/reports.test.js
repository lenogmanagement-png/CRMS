'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Database=require('better-sqlite3'),express=require('express'),model=require('../reports-model'),trading=require('../public/trading-performance-model');
const records=[
 {id:'a',entity:'lsb',client:'Alpha',status:'Won',createdDate:'2026-12-01',poDate:'2026-10-01',month:'Oct',awardedAmount:1234.56,quotationAmount:9999},
 {id:'b',entity:'lsk',client:'Beta',status:'Won',createdDate:'2026-10-15',poDate:'2026-10-15',month:'Oct',awardedAmount:500},
 {id:'c',entity:'sp',client:'Gamma',status:'Won',createdDate:'2026-10-16',poDate:'2026-10-16',month:'Oct',awardedAmount:200},
 {id:'d',entity:'lsb',client:'Alpha',status:'Won',createdDate:'2026-10-31',poDate:'2026-10-31',month:'Oct',awardedAmount:300},
 {id:'lost',entity:'lsb',client:'Alpha',status:'Lost',createdDate:'2026-10-05',month:'Oct',awardedAmount:99999},
 {id:'no-value',entity:'lsb',client:'Delta',status:'Won',createdDate:'2026-10-20',poDate:'2026-10-20',month:'Oct',value:4},
 {id:'prior',entity:'sp',client:'Gamma',status:'Won',createdDate:'2026-09-30',poDate:'2026-09-30',month:'Sep',awardedAmount:50},
 {id:'legacy',entity:'lsk',client:'Legacy',status:'Won',month:'Oct',awardedAmount:12.34},
];
const input={type:'biweekly',year:2026,month:10,half:2,entity:'all'};
test('calendar halves, prior periods, month/year rollovers and leap day',()=>{
 assert.equal(model.period(input).label,'16–31 October 2026');assert.equal(model.previous(model.period(input)).label,'1–15 October 2026');
 assert.equal(model.previous(model.period({...input,half:1})).label,'16–30 September 2026');
 assert.equal(model.previous(model.period({...input,year:2027,month:1,half:1})).label,'16–31 December 2026');
 assert.equal(model.period({...input,year:2028,month:2}).end,'2028-02-29');
 assert.equal(model.previous(model.period({...input,type:'monthly',month:1})).label,'December 2025');
 for(const invalid of [{type:'tender'},{entity:'other'},{month:13},{half:3},{year:'bad'}])assert.throws(()=>model.period({...input,...invalid}));
});
test('all entities and each entity match dashboard totals and rankings, with no invented margin',()=>{
 for(const type of ['biweekly','monthly'])for(const entity of ['all','lsb','lsk','sp']){
  const report=model.build(records,{...input,type,entity}),rows=model.selected(records,report.period),expected=trading.tradingTotals(rows);
  assert.equal(report.kpis.value,+(expected.value*1e6).toFixed(2));assert.equal(report.kpis.count,expected.won);assert.equal(report.kpis.grossMargin,null);assert.equal(report.kpis.marginPct,null);
  assert.deepEqual(report.customers.map(c=>c.customer),trading.computeClients(rows).slice(0,5).map(c=>c.client));assert.equal(report.entities.length,entity==='all'?3:1);
 }
 const first=model.build(records,{...input,half:1});assert.equal(first.kpis.value,1734.56);assert.equal(first.kpis.count,2);
 const second=model.build(records,input);assert.equal(second.kpis.value,500);assert.equal(second.kpis.count,2);assert.equal(second.comparison[0].previous,1734.56);assert.equal(second.comparison[0].variance,-1234.56);assert.equal(second.trend.length,6);
 assert.equal(model.build(records,{...input,type:'monthly'}).kpis.value,2246.9);
 const empty=model.build(records,{...input,year:2025});assert.equal(empty.kpis.value,0);assert.equal(empty.customers.length,0);assert.equal(empty.comparison[0].variancePct,null);assert.doesNotMatch(empty.summary,/LSB contributed|LSK contributed|SP contributed/);
 const many=Array.from({length:8},(_,i)=>({...records[0],id:String(i),client:'Customer '+i,awardedAmount:i+1}));assert.equal(model.build(many,{...input,half:1}).customers.length,5);
});
function fixture(filename=':memory:'){
 const db=new Database(filename),app=express();app.use(express.json());db.exec('CREATE TABLE IF NOT EXISTS kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
 const env=process.env.ADMIN_EMAILS;process.env.ADMIN_EMAILS='';let admin;try{admin=require('../admin')(app,db);}finally{if(env===undefined)delete process.env.ADMIN_EMAILS;else process.env.ADMIN_EMAILS=env;}
 require('../reports')(app,db,admin);return {db,app};
}
async function serverFor(f){const server=f.app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
 return {server,request:async(url='',method='GET',body,email='manager@reports.test')=>{const response=await fetch(base+'/api/reports'+url,{method,headers:{'X-User-Email':email,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=response.headers.get('content-type')?.includes('application/json')?await response.json():Buffer.from(await response.arrayBuffer());return {status:response.status,data};},close:()=>new Promise(r=>server.close(r))};}
function users(db){for(const [name,perms]of Object.entries({manager:{reports:{view:true},reports_generate:{edit:true},reports_manage:{edit:true},reports_finalize:{edit:true}},viewer:{reports:{view:true}},generator:{reports:{view:true},reports_generate:{edit:true}},denied:{reports:{view:false}},admin:{admin:{edit:true}}}))db.prepare('INSERT OR IGNORE INTO app_users VALUES(?,?,?,?,?,?)').run(name+'@reports.test',name,JSON.stringify(perms),1,'before','before');}
test('preview, draft, remarks, refresh, optimistic locking, final immutability, exports and restart',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lenog-reports-')),filename=path.join(dir,'test.db');let f=fixture(filename),http=await serverFor(f);
 try{
 users(f.db);f.db.prepare('INSERT INTO kv_store VALUES(?,?,?)').run('lenog_crm_trading',JSON.stringify(records),'before');
 f.db.exec('CREATE TABLE unrelated_records(id TEXT PRIMARY KEY,data TEXT)');f.db.prepare('INSERT INTO unrelated_records VALUES(?,?)').run('preserve','original');
 const changesBefore=f.db.prepare('SELECT total_changes() n').get().n;let result=await http.request('/preview','POST',input);assert.equal(result.status,200);assert.equal(f.db.prepare('SELECT total_changes() n').get().n,changesBefore);const preview=result.data;assert.equal(f.db.prepare('SELECT COUNT(*) n FROM commercial_reports').get().n,0);
 const sourceBefore=f.db.prepare('SELECT * FROM kv_store').all();
 const remark={highlights:'Real highlights',concerns:'Supply delay',opportunities:'New enquiries',actions:'Follow up'};
 result=await http.request('','POST',{previewId:preview.previewId,remarks:remark,snapshot:{kpis:{value:999999}}});assert.equal(result.status,201);let saved=result.data;const id=saved.id;assert.equal(saved.status,'Draft');assert.equal(saved.snapshot.kpis.value,500);assert.equal(saved.createdBy,'manager@reports.test');
 assert.equal((await http.request('/'+id)).data.snapshot.kpis.value,500);
 result=await http.request('/'+id+'/remarks','PUT',{version:saved.version,remarks:{...remark,highlights:'Revised'}});assert.equal(result.status,200);saved=result.data;
 assert.equal((await http.request('/'+id+'/remarks','PUT',{version:1,remarks:remark})).status,409);
 const changed=records.map(r=>r.id==='c'?{...r,awardedAmount:1200}:r);f.db.prepare("UPDATE kv_store SET value=? WHERE key='lenog_crm_trading'").run(JSON.stringify(changed));
 assert.equal((await http.request('/'+id)).data.snapshot.kpis.value,500);
 result=await http.request('/'+id+'/refresh','POST',{version:saved.version});assert.equal(result.status,200);saved=result.data;assert.equal(saved.snapshot.kpis.value,1500);assert.equal(saved.remarks.highlights,'Revised');assert.notEqual(saved.syncedAt,preview.syncedAt);
 assert.equal((await http.request('/'+id+'/finalize','POST',{version:saved.version})).status,400);
 result=await http.request('/'+id+'/finalize','POST',{version:saved.version,confirm:true});assert.equal(result.status,200);saved=result.data;assert.equal(saved.status,'Final');assert.equal(saved.finalizedBy,'manager@reports.test');assert.ok(saved.finalizedAt);
 const final=JSON.stringify(saved);f.db.prepare("UPDATE kv_store SET value='[]' WHERE key='lenog_crm_trading'").run();
 for(const [endpoint,method,body]of [['refresh','POST',{}],['remarks','PUT',{remarks:remark}],['finalize','POST',{confirm:true}]])assert.equal((await http.request('/'+id+'/'+endpoint,method,{version:saved.version,...body})).status,409);
 assert.equal(JSON.stringify((await http.request('/'+id)).data),final);
 const excel=await http.request('/'+id+'/export/xlsx');assert.equal(excel.status,200);const wb=new(require('exceljs').Workbook)();await wb.xlsx.load(excel.data);const tradingSheet=wb.getWorksheet('Trading Performance'),valueRow=tradingSheet.getColumn(1).values.indexOf('Total Trading Value');assert.ok(valueRow>0);assert.equal(tradingSheet.getCell(valueRow,2).value,1500);assert.equal(wb.getWorksheet('Management Remarks').getCell('B2').value,'Revised');assert.equal(wb.worksheets.length,7);
 const pdf=await http.request('/'+id+'/export/pdf');assert.equal(pdf.status,200);assert.equal(pdf.data.subarray(0,5).toString(),'%PDF-');assert.ok(pdf.data.length>3000);fs.writeFileSync('/tmp/lenog-report-final.pdf',pdf.data);
 assert.equal((await http.request()).data.reports.length,1);
 assert.deepEqual(f.db.prepare('SELECT * FROM unrelated_records').all(),[{id:'preserve',data:'original'}]);
 // Only the test's explicit source changes occurred. Reporting itself never writes source data.
 assert.equal(sourceBefore[0].updatedAt,f.db.prepare('SELECT updatedAt FROM kv_store').get().updatedAt);
 await http.close();f.db.close();f=fixture(filename);http=await serverFor(f);assert.equal((await http.request('/preview/export/xlsx','POST',{previewId:preview.previewId,remarks:remark})).status,200);assert.equal(JSON.stringify((await http.request('/'+id)).data),final);assert.equal((await http.request()).data.reports.length,1);
 }finally{await http.close();f.db.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('permissions enforce each operation and previews cannot be forged or used by another user',async()=>{
 const f=fixture(),http=await serverFor(f);try{
 users(f.db);f.db.prepare('INSERT INTO kv_store VALUES(?,?,?)').run('lenog_crm_trading',JSON.stringify(records),'before');
 assert.equal((await http.request('','GET',null,'')).status,401);assert.equal((await http.request('','GET',null,'denied@reports.test')).status,403);assert.equal((await http.request('','GET',null,'viewer@reports.test')).status,200);
 assert.equal((await http.request('/preview','POST',input,'viewer@reports.test')).status,403);
 const preview=(await http.request('/preview','POST',input,'generator@reports.test')).data;
 assert.equal((await http.request('','POST',{previewId:preview.previewId},'generator@reports.test')).status,403);
 assert.equal((await http.request('','POST',{previewId:preview.previewId})).status,400);
 assert.equal((await http.request('','POST',{snapshot:model.build(records,input)})).status,400);
 const own=(await http.request('/preview','POST',input)).data;const parts=own.previewId.split('.'),payload=JSON.parse(Buffer.from(parts[0],'base64url').toString());payload.snapshot.kpis.value=999999;const forged=Buffer.from(JSON.stringify(payload)).toString('base64url')+'.'+parts[1];assert.equal((await http.request('','POST',{previewId:forged})).status,400);const saved=(await http.request('','POST',{previewId:own.previewId})).data;
 for(const op of ['refresh','finalize'])assert.equal((await http.request('/'+saved.id+'/'+op,'POST',{version:1,confirm:true},'viewer@reports.test')).status,403);
 assert.equal((await http.request('/'+saved.id+'/remarks','PUT',{version:1,remarks:{}},'viewer@reports.test')).status,403);
 assert.equal((await http.request('/'+saved.id+'/export/pdf','GET',null,'viewer@reports.test')).status,200);
 assert.equal((await http.request('/preview','POST',input,'admin@reports.test')).status,200);
 }finally{await http.close();f.db.close();}
});

test('availability is read-only, entity-scoped source metadata, with real dated halves and monthly-only historical rows',async()=>{
 const f=fixture(),http=await serverFor(f);try{
  users(f.db);f.db.prepare('INSERT INTO kv_store VALUES(?,?,?)').run('lenog_crm_trading',JSON.stringify(records),'before');
  const changes=f.db.prepare('SELECT total_changes() n').get().n;
  const result=await http.request('/availability?entity=all','GET',null,'viewer@reports.test');assert.equal(result.status,200);
  assert.deepEqual(result.data.months.map(m=>m.label),['October 2026','September 2026']);
  const october=result.data.months[0];assert.equal(october.recordCount,7);assert.equal(october.datedCount,6);assert.equal(october.monthOnlyCount,1);
  assert.deepEqual(october.periods.map(p=>[p.label,p.recordCount]),[['1–15 October 2026',3],['16–31 October 2026',3]]);
  assert.equal(f.db.prepare('SELECT total_changes() n').get().n,changes);
  const lsk=await http.request('/availability?entity=lsk');assert.deepEqual(lsk.data.months.map(m=>m.label),['October 2026']);assert.equal(lsk.data.months[0].monthOnlyCount,1);
  assert.equal((await http.request('/availability?entity=bad')).status,400);assert.equal((await http.request('/availability','GET',null,'denied@reports.test')).status,403);
  const snapshot=(await http.request('/preview','POST',{...input,half:1})).data.snapshot;assert.deepEqual(snapshot.monthAvailability,october);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM commercial_reports').get().n,0);
 }finally{await http.close();f.db.close();}
});

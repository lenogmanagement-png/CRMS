'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net'),{spawn}=require('node:child_process'),{once}=require('node:events'),Database=require('better-sqlite3');
test('published startup entry point preserves multi-section Final snapshots across a full process restart',{timeout:30000},async t=>{
 const root=path.resolve(__dirname,'..'),folder=fs.mkdtempSync(path.join(os.tmpdir(),'reports-runtime-'));let child;
 const stop=async()=>{if(!child||child.exitCode!==null||child.signalCode!==null)return;const exited=once(child,'exit');child.kill('SIGTERM');await exited;};
 t.after(async()=>{await stop();fs.rmSync(folder,{recursive:true,force:true});});
 for(const name of fs.readdirSync(root).filter(n=>n.endsWith('.js')))fs.copyFileSync(path.join(root,name),path.join(folder,name));
 for(const name of ['public','node_modules','swec-reference'])fs.symlinkSync(path.join(root,name),path.join(folder,name),'dir');
 const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;await new Promise(r=>listener.close(r));const base='http://127.0.0.1:'+port;
 const start=async()=>{child=spawn(process.execPath,[path.join(folder,'start.js')],{cwd:folder,env:{...process.env,PORT:String(port),ADMIN_EMAILS:'',CRM_PERSIST:'0',DATABASE_URL:'',REPLIT_DEPLOYMENT:''},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
  for(let i=0;i<200;i++){if(child.exitCode!==null)throw Error(output);try{const r=await fetch(base+'/api/reports',{headers:{'X-User-Email':'restart@reports.test'}});if(r.status===401||r.status===403||r.status===200)return;}catch{}await new Promise(r=>setTimeout(r,25));}throw Error('Startup did not finish: '+output);};
 const req=async(url='',body)=>{const r=await fetch(base+'/api/reports'+url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-User-Email':'restart@reports.test'},body:body?JSON.stringify(body):undefined});const value=r.headers.get('content-type').includes('json')?await r.json():Buffer.from(await r.arrayBuffer());assert.ok(r.ok,JSON.stringify(value));return value;};
 await start();await stop();
 let db=new Database(path.join(folder,'crm.db'));
 db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run('restart@reports.test','Restart Test',JSON.stringify({reports:{view:true},reports_generate:{edit:true},reports_manage:{edit:true},reports_finalize:{edit:true}}),1,'before','before');
 for(const [key,value]of Object.entries({lenog_crm_trading:[{entity:'lsb',client:'Runtime',status:'Won',awardedAmount:123,createdDate:'2026-10-02',poDate:'2026-10-02'}],lenog_crm_tenders:[{eid:'lsk',closeDate:'2026-10-02',submissionStatus:'Submitted',itbStatus:'Awarded'}]}))db.prepare('INSERT OR REPLACE INTO kv_store VALUES(?,?,?)').run(key,JSON.stringify(value),'before');
 db.prepare('INSERT INTO po_monitoring_records(id,entity,po_key,data_json,source_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('runtime','sp','runtime',JSON.stringify({supplierPo:'runtime',monitoring:{poDate:'2026-10-02',deliveryState:'Fully Delivered'}}),'{}','before','before');db.close();
 await start();const preview=await req('/preview',{type:'monthly',year:2026,month:10,entity:'all'}),draft=await req('',{previewId:preview.previewId}),final=await req('/'+draft.id+'/finalize',{version:draft.version,confirm:true});
 assert.equal(final.snapshot.sections.trading.kpis.value,123);assert.equal(final.snapshot.sections.tender.kpis.awarded,1);assert.equal(final.snapshot.sections.supplierPO.kpis.fully,1);
 await stop();db=new Database(path.join(folder,'crm.db'));const stored=db.prepare('SELECT snapshot_json FROM commercial_reports WHERE id=?').get(final.id).snapshot_json;db.prepare("UPDATE kv_store SET value='[]'").run();db.prepare("UPDATE po_monitoring_records SET data_json='{}'").run();db.close();
 await start();assert.deepEqual(await req('/'+final.id),final);assert.deepEqual((await req()).reports[0].snapshot.selectedSections,['trading','tender','supplierPO','customerPO','sourcingQuotation']);
 assert.equal((await req('/'+final.id+'/export/pdf')).subarray(0,5).toString(),'%PDF-');const wb=new(require('exceljs').Workbook)();await wb.xlsx.load(await req('/'+final.id+'/export/xlsx'));assert.equal(wb.worksheets.length,7);
 // Previews retain their signed receipt across process restarts as well.
 assert.equal((await req('/preview/export/pdf',{previewId:preview.previewId})).subarray(0,5).toString(),'%PDF-');
 await stop();db=new Database(path.join(folder,'crm.db'),{readonly:true});assert.equal(db.prepare('SELECT snapshot_json FROM commercial_reports WHERE id=?').get(final.id).snapshot_json,stored);db.close();
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{createHash}=require('node:crypto'),Database=require('better-sqlite3'),install=require('../sourcing-quotation');
const ExcelJS=require('exceljs'),model=require('../public/sourcing-quotation-model');
const root=path.resolve(__dirname,'..');
test('full CRM starts and restarts with database RFx data, without the reference folder or unrelated record changes',{timeout:30000},async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'sourcing-runtime-'));let child;
 const stop=async()=>{if(!child||child.exitCode!==null||child.signalCode!==null)return;const done=once(child,'exit');child.kill('SIGTERM');await done;};
 t.after(async()=>{await stop();fs.rmSync(folder,{recursive:true,force:true});});
 for(const name of fs.readdirSync(root).filter(n=>n.endsWith('.js')))fs.copyFileSync(path.join(root,name),path.join(folder,name));
 for(const name of ['public','node_modules','swec-reference'])fs.symlinkSync(path.join(root,name),path.join(folder,name),'dir');
 const source=new Database(path.join(root,'crm.db'),{readonly:true});try{await source.backup(path.join(folder,'crm.db'));}finally{source.close();}
 let db=new Database(path.join(folder,'crm.db'));db.prepare('DELETE FROM kv_store WHERE key=?').run(install.KEY);db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run('sourcing-runtime@example.test','RFx runtime test',JSON.stringify({tenders:{view:true,edit:true},admin:{view:false,edit:false}}),1,'before','before');db.close();
 const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;await new Promise(r=>listener.close(r));const base='http://127.0.0.1:'+port;
 async function start(){child=spawn(process.execPath,[path.join(folder,'start.js')],{cwd:folder,env:{...process.env,PORT:String(port),ADMIN_EMAILS:'',CRM_PERSIST:'0',REPLIT_DEPLOYMENT:'',DATABASE_URL:'',CRM_SNAPSHOT_DATABASE_URL:''},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',s=>output+=s);child.stderr.on('data',s=>output+=s);for(let n=0;n<100;n++){if(child.exitCode!==null)throw Error(output);try{if((await fetch(base+'/api/ready')).ok)return;}catch{}await new Promise(r=>setTimeout(r,30));}throw Error(output);}
 async function request(route='',body){const binary=Buffer.isBuffer(body),r=await fetch(base+'/api/sourcing-quotation'+route,{method:body?'POST':'GET',headers:{'X-User-Email':'sourcing-runtime@example.test','Content-Type':binary?'application/octet-stream':'application/json','X-Filename':'Reference.xlsx'},body:binary?body:body?JSON.stringify(body):undefined});const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return data;}
 function preserved(){const copy=new Database(path.join(folder,'crm.db'),{readonly:true});try{return copy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('activity_log','sqlite_sequence') ORDER BY name").all().map(({name})=>{const rows=copy.prepare('SELECT * FROM "'+name.replaceAll('"','""')+'" ORDER BY rowid').all().filter(r=>name!=='kv_store'||r.key!==install.KEY);return [name,createHash('sha256').update(JSON.stringify(rows)).digest('hex')];});}finally{copy.close();}}
 await start();const before=preserved();assert.equal((await request()).records.length,0);const p=await request('/preview?entity=lsb',fs.readFileSync(path.join(root,'reference_files/sourcing_quotation/Executive_Dashboard_Total_RFx_Submission_2026-11-11_153403.xlsx')));const result=await request('/import',{entity:'lsb',token:p.token,confirm:true});assert.equal(result.summary.new,123);const first=await request();assert.equal(first.records.length,123);assert.deepEqual(preserved(),before);
 const original=first.records.find(row=>row.status==='Not Submitted');
 const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('RFx Sourcing'),spec=model.views.sourcing;
 const sourcingFixture={...original,status:'Completed',completed_date:'2026-11-12'};
 sheet.addRow(spec.labels);sheet.addRow(spec.fields.map(field=>sourcingFixture[field]));
 const sourcingPreview=await request('/preview?entity=lsb&view=sourcing',Buffer.from(await workbook.xlsx.writeBuffer()));
 assert.equal(sourcingPreview.view,'sourcing');
 await request('/import',{entity:'lsb',token:sourcingPreview.token,confirm:true});
 const saved=await request();
 assert.deepEqual(saved.records,first.records);
 assert.equal(saved.sourcingRecords.length,1);
 assert.deepEqual([saved.sourcingRecords[0].quotation_no,saved.sourcingRecords[0].status,saved.sourcingRecords[0].completed_date],[original.quotation_no,'Completed','2026-11-12']);
 await stop();await start();const after=await request();assert.deepEqual(after.records,saved.records);assert.deepEqual(after.sourcingRecords,saved.sourcingRecords);assert.deepEqual(after.imports,saved.imports);assert.deepEqual(preserved(),before);assert.equal(fs.existsSync(path.join(folder,'reference_files')),false);
 db=new Database(path.join(folder,'crm.db'),{readonly:true});try{assert.equal(db.pragma('integrity_check',{simple:true}),'ok');}finally{db.close();}
});

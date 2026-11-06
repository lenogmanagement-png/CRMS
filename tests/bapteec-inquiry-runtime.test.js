'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net'),{spawn}=require('node:child_process'),{once}=require('node:events'),Database=require('better-sqlite3');
const m=require('../public/bapteec-inquiry-model');
test('Inquiry workspace, real audit metadata and financial confirmation survive restarting the deployment entry point',{timeout:30000},async t=>{
 const root=path.resolve(__dirname,'..'),folder=fs.mkdtempSync(path.join(os.tmpdir(),'inquiry-runtime-'));let child;
 const stop=async()=>{if(!child||child.exitCode!==null||child.signalCode!==null)return;const exited=once(child,'exit');child.kill('SIGTERM');await exited;};
 t.after(async()=>{await stop();fs.rmSync(folder,{recursive:true,force:true});});
 for(const name of fs.readdirSync(root).filter(n=>n.endsWith('.js')))fs.copyFileSync(path.join(root,name),path.join(folder,name));
 for(const name of ['public','node_modules','swec-reference'])fs.symlinkSync(path.join(root,name),path.join(folder,name),'dir');
 const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;await new Promise(r=>listener.close(r));const base='http://127.0.0.1:'+port;
 const start=async()=>{child=spawn(process.execPath,[path.join(folder,'start.js')],{cwd:folder,env:{...process.env,PORT:String(port),ADMIN_EMAILS:'',CRM_PERSIST:'0',DATABASE_URL:'',REPLIT_DEPLOYMENT:''},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
  for(let i=0;i<200;i++){if(child.exitCode!==null)throw Error(output);try{const r=await fetch(base+'/api/bapteec-inquiry',{headers:{'X-User-Email':'restart@inquiry.test'}});if([200,401,403].includes(r.status))return;}catch{}await new Promise(r=>setTimeout(r,25));}throw Error('Startup did not finish: '+output);};
 const req=async(url='',body,method=body?'POST':'GET')=>{const r=await fetch(base+'/api/bapteec-inquiry'+url,{method,headers:{'Content-Type':'application/json','X-User-Email':'restart@inquiry.test'},body:body?JSON.stringify(body):undefined});const result=await r.json();assert.ok(r.ok,JSON.stringify(result));return result;};
 const stored=()=>{const db=new Database(path.join(folder,'crm.db'),{readonly:true});try{return ['bapteec_inquiry_records','bapteec_inquiry_keys','bapteec_inquiry_revisions','bapteec_inquiry_imports','bapteec_inquiry_settings'].map(name=>[name,db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()]);}finally{db.close();}};
 await start();await stop();const db=new Database(path.join(folder,'crm.db'));db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run('restart@inquiry.test','Restart Test',JSON.stringify({equipment:{view:true,edit:true}}),1,'before','before');db.close();
 await start();let first;
 for(const [index,amounts]of [{cost:'0.00',price:'0.00'},{cost:null,price:'10.00'},{cost:'10.00',price:null},{cost:null,price:null}].entries()){
  const created=await req('/records',{enquiry:'RUNTIME-'+index,material:'000'+index,itemName:'Test item '+index,itemPart:'',model:'',part:'',...amounts});if(index===0)first=created;
 }
 let data=await req();const record=data.records.find(r=>r.id===first.id);await req('/records/'+first.id,{...record,price:'100.50'},'PUT');
 data=await req();await req('/finance',{confirmed:true,currency:'MYR',basis:'line-total',taxBasis:'net',version:data.finance.version,recordRevision:data.finance.recordRevision},'PUT');data=await req();
 const history=await req('/records/'+first.id+'/history');assert.deepEqual(history.history.map(h=>h.version),[2,1]);assert.equal(data.records.find(r=>r.id===first.id).updatedAt,history.history[0].created_at);assert.equal(history.history[0].user_email,'restart@inquiry.test');
 assert.deepEqual(m.insights(data.records,data.finance).counts,{complete:1,'pending-cost':1,'pending-price':1,incomplete:1,'basis-unconfirmed':0});assert.equal(m.summarize(data.records,data.finance).spread,'100.50');const snapshot=stored();
 await stop();await start();assert.deepEqual(await req(),data);assert.deepEqual(await req('/records/'+first.id+'/history'),history);assert.deepEqual(stored(),snapshot);
 for(const route of ['/bapteec-inquiry-ui.js','/bapteec-inquiry-model.js','/bapteec-inquiry.css'])assert.equal((await fetch(base+route)).status,200);
 assert.equal((await fetch(base+'/')).status,200);
});

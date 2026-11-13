'use strict';
// Explicit one-time development import. Never invoked by startup/build/deploy.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),Database=require('better-sqlite3');
const root=path.resolve(__dirname,'..'),importer=require('../sourcing-quotation');
(async()=>{
 if(process.env.REPLIT_DEPLOYMENT||require('../persist').status().required)throw Error('This helper is restricted to local development with durable production persistence disabled. Use the authenticated upload interface for published data.');
 const dir=path.join(root,'reference_files/sourcing_quotation'),files=fs.readdirSync(dir).filter(f=>/\.xlsx$/i.test(f)&&!f.startsWith('~$')),preferred='Executive_Dashboard_Total_RFx_Submission_2026-11-11_153403.xlsx';
 const filename=files.includes(preferred)?preferred:files.length===1?files[0]:null;if(!filename)throw Error('Reference workbook is unavailable or ambiguous.');
 const bytes=fs.readFileSync(path.join(dir,filename)),parsed=await importer.parse(bytes),summary=importer.compare(parsed,{records:[]}).summary;
 console.log(JSON.stringify({filename,summary,warnings:parsed.warnings},null,2));if(parsed.errors.length)throw Error('Resolve invalid rows first.');
 if(!process.argv.includes('--confirm')){console.log('Preview only. Pass --confirm to authorize the one-time development import.');return;}
 const db=new Database(path.join(root,'crm.db'),{fileMustExist:true});try{
  if(db.prepare('SELECT 1 FROM kv_store WHERE key=?').get(importer.KEY))throw Error('A sourcing dataset already exists. Use the dashboard to preview updates; this helper never replaces it.');
  const backupDir=path.join(root,'backups','sourcing-quotation-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(backupDir,{recursive:true,mode:0o700});await db.backup(path.join(backupDir,'crm.db'));
  const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
  const preserved=()=>db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('activity_log','sqlite_sequence') ORDER BY name").all().map(({name})=>[name,digest(db.prepare('SELECT * FROM "'+name.replaceAll('"','""')+'" ORDER BY rowid').all().filter(r=>name!=='kv_store'||r.key!==importer.KEY))]);
  const user={email:'system:development-reference',name:'Authorized development reference import'};
  const audit={log:(u,module,action,message,details)=>db.prepare('INSERT INTO activity_log(ts,email,name,module,action,summary,details) VALUES(?,?,?,?,?,?,?)').run(new Date().toISOString(),u.email,u.name,module,action,message,JSON.stringify(details))};
  const result=db.transaction(()=>{const baseline=JSON.stringify(preserved()),r=importer.commit(db,parsed,filename,user,0,audit,createHash('sha256').update(bytes).digest('hex'));if(JSON.stringify(preserved())!==baseline)throw Error('Unrelated record preservation check failed.');return r;})();
  console.log(JSON.stringify({result,backup:backupDir,unrelatedRecordsUnchanged:true},null,2));
 }finally{db.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});

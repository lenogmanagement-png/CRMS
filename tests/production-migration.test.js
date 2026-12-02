'use strict';
const test = require('node:test');
const APP_TABLES = (() => { const D = require('better-sqlite3'); const db = new D(require('node:path').join(__dirname, '..', 'crm.db'), { readonly: true, fileMustExist: true }); try { return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name); } finally { db.close(); } })();
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { once } = require('node:events');
const { spawn, spawnSync } = require('node:child_process');
const { Client } = require('pg');
const { digest, validateSnapshot } = require('../snapshot-validation');
const { configuration, assertProductionConnection } = require('../persistence-config');
const root = path.resolve(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function port() { const s = net.createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening'); const p = s.address().port; await new Promise(r => s.close(r)); return p; }

test('production connection policy rejects override, development, missing pins and wrong identity before networking', () => {
  const verified = { REPLIT_DEPLOYMENT:'1', DATABASE_URL:'postgresql://fixture:do-not-log@verified.example:5544/crm', CRM_EXPECTED_PRODUCTION_HOST:'verified.example', CRM_EXPECTED_PRODUCTION_PORT:'5544', CRM_EXPECTED_PRODUCTION_DATABASE:'crm', CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256:'a'.repeat(64), CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256:'b'.repeat(64) };
  assert.doesNotThrow(() => assertProductionConnection(configuration(verified)));
  for (const [change, code] of [
    [{CRM_SNAPSHOT_DATABASE_URL:verified.DATABASE_URL},'CRM_PRODUCTION_OVERRIDE_FORBIDDEN'],
    [{DATABASE_URL:verified.DATABASE_URL+'?host=helium'},'CRM_PRODUCTION_CONNECTION_PARAMETERS_FORBIDDEN'],
    [{DATABASE_URL:verified.DATABASE_URL+'?database=heliumdb'},'CRM_PRODUCTION_CONNECTION_PARAMETERS_FORBIDDEN'],
    [{CRM_SNAPSHOT_DATABASE_URL:'postgresql://fixture:do-not-log@helium/heliumdb'},'CRM_PRODUCTION_OVERRIDE_FORBIDDEN'],
    [{DATABASE_URL:'postgresql://fixture:do-not-log@helium./crm'},'CRM_DEVELOPMENT_DATABASE_FORBIDDEN'],
    [{DATABASE_URL:'postgresql://fixture:do-not-log@%68elium/crm'},'CRM_DEVELOPMENT_DATABASE_FORBIDDEN'],
    [{DATABASE_URL:'postgresql://fixture:do-not-log@verified-pooler.example/crm'},'CRM_PRODUCTION_DIRECT_CONNECTION_REQUIRED'],
    [{DATABASE_URL:'postgresql://fixture:do-not-log@verified.example:5544/heliumdb'},'CRM_DEVELOPMENT_DATABASE_FORBIDDEN'],
    [{CRM_EXPECTED_PRODUCTION_HOST:''},'CRM_PRODUCTION_DATABASE_UNVERIFIED'],
    [{CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256:''},'CRM_PRODUCTION_DATABASE_UNVERIFIED'],
    [{CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256:''},'CRM_PRODUCTION_DATABASE_UNVERIFIED'],
    [{CRM_EXPECTED_PRODUCTION_HOST:'wrong.example'},'CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH'],
    [{CRM_EXPECTED_PRODUCTION_PORT:'5545'},'CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH'],
    [{CRM_EXPECTED_PRODUCTION_DATABASE:'wrong'},'CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH'],
  ]) assert.throws(() => assertProductionConnection(configuration({...verified,...change})), {code});
});

test('real production startup/restart preserves all application tables and users using only isolated PostgreSQL', {timeout:120000}, async t => {
  const source = process.env.LENOG_MIGRATION_REHEARSAL_SOURCE;
  if (!source) return t.skip('Set LENOG_MIGRATION_REHEARSAL_SOURCE to an approved frozen SQLite backup');
  const data = fs.readFileSync(source), sourceSHA256 = digest(data);
  const baseline = validateSnapshot(data);
  assert.equal(baseline.tables.filter(t => !t.name.startsWith('sqlite_')).length, APP_TABLES.filter(n => n !== 'crm_historical_archive').length + baseline.tables.filter((T) => T.name === 'crm_historical_archive').length);
  // Exactly the application tables in crm.db, plus only the optional read-only historical archive.
  assert.deepEqual(baseline.tables.map((T) => T.name).filter(n => !n.startsWith('sqlite_') && !APP_TABLES.includes(n)).filter(n => n !== 'crm_historical_archive'), []);
  assert.ok(APP_TABLES.every(n => baseline.tables.some((T) => T.name === n)), 'every application table present');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'crm-production-migration-'));
  const cluster = path.join(dir,'pg'), pgPort = await port(); let started = false, client;
  const run = (cmd,args) => { const r=spawnSync(cmd,args,{encoding:'utf8',timeout:30000}); assert.equal(r.status,0,r.stderr||r.error?.message); };
  t.after(async()=>{if(client)await client.end();if(started)run('pg_ctl',['-D',cluster,'-m','immediate','-w','stop']);fs.rmSync(dir,{recursive:true,force:true});assert.equal(digest(fs.readFileSync(source)),sourceSHA256);});
  run('initdb',['-D',cluster,'-U','migration_fixture','--auth=trust','--no-locale','-E','UTF8']);
  run('pg_ctl',['-D',cluster,'-l',path.join(dir,'pg.log'),'-o',`-h 127.0.0.1 -p ${pgPort} -k ${dir}`,'-w','start']); started=true;
  client=new Client({host:'127.0.0.1',port:pgPort,user:'migration_fixture',database:'postgres',ssl:false});await client.connect();
  await client.query('CREATE TABLE public.crm_snapshot(id INTEGER PRIMARY KEY,version BIGINT NOT NULL,data BYTEA NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now()); CREATE TABLE public.crm_recovery_receipts(snapshot_sha256 TEXT PRIMARY KEY)');
  await client.query('INSERT INTO public.crm_snapshot(id,version,data) VALUES(1,1,$1)',[data]);
  await client.query('INSERT INTO public.crm_recovery_receipts VALUES($1)',[sourceSHA256]);
  const app=path.join(dir,'app');fs.mkdirSync(app);
  for(const entry of fs.readdirSync(root,{withFileTypes:true})){
    if(entry.isFile()&&entry.name.endsWith('.js'))fs.copyFileSync(path.join(root,entry.name),path.join(app,entry.name));
    if(entry.isDirectory()&&(entry.name==='public'||entry.name.endsWith('-reference')))fs.cpSync(path.join(root,entry.name),path.join(app,entry.name),{recursive:true});
  }
  fs.symlinkSync(path.join(root,'node_modules'),path.join(app,'node_modules'),'dir');
  const baseEnv={...process.env,REPLIT_DEPLOYMENT:'1',CRM_PERSIST:'0',CRM_SNAPSHOT_DATABASE_URL:'',CRM_RECOVERY_APPROVED_SHA256:'',CRM_ALLOW_INITIAL_SETUP:'1',ADMIN_EMAILS:'must-not-be-created@example.test,faiq@lenog.com.my',DATABASE_URL:`postgresql://migration_fixture@127.0.0.1:${pgPort}/postgres?sslmode=disable`,CRM_EXPECTED_PRODUCTION_HOST:'127.0.0.1',CRM_EXPECTED_PRODUCTION_PORT:String(pgPort),CRM_EXPECTED_PRODUCTION_DATABASE:'postgres',CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256:sourceSHA256,CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256:baseline.schemaSHA256};
  async function boot(extra={}){
    const appPort=await port();let output='';
    const child=spawn(process.execPath,[path.join(app,'start.js')],{cwd:app,env:{...baseEnv,PORT:String(appPort),...extra},stdio:['ignore','pipe','pipe']});
    child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);const exited=once(child,'exit');
    const request=(route,options={})=>fetch(`http://127.0.0.1:${appPort}${route}`,{...options,signal:AbortSignal.timeout(2000)});
    const stop=async()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');return(await exited)[0];};
    t.after(stop);
    async function wait(predicate){const deadline=Date.now()+20000;while(Date.now()<deadline){if(child.exitCode!==null)throw Error('Isolated app exited before readiness');try{if(await predicate())return;}catch{}await sleep(40);}throw Error('Isolated startup timed out: '+output);}
    return{request,stop,wait,output:()=>output};
  }
  // There is no bundled SQLite file: the first boot must restore PostgreSQL.
  assert.equal(fs.existsSync(path.join(app,'crm.db')),false);
  for(let restart=0;restart<2;restart++){
    const process=await boot();await process.wait(async()=> (await process.request('/api/ready')).status===200);
    const ready=await(await process.request('/api/ready')).json();assert.equal(ready.persistence.healthy,true);assert.equal(ready.persistence.connection.selectedSource,'DATABASE_URL');
    assert.equal((await process.request('/')).status,200);
    assert.equal((await process.request('/api/admin/users')).status,401);
    assert.equal((await process.request('/api/auth/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'not-created@example.test',name:'Not created'})})).status,409);
    assert.equal(await process.stop(),0);
    const row=(await client.query('SELECT version,data FROM public.crm_snapshot WHERE id=1')).rows[0];
    assert.equal(row.version,'1');assert.deepEqual(row.data,data);
    assert.deepEqual(validateSnapshot(fs.readFileSync(path.join(app,'crm.db'))).tables,baseline.tables);
    assert.deepEqual(validateSnapshot(row.data),baseline);
  }
  for(const [extra,code]of [
    [{CRM_SNAPSHOT_DATABASE_URL:baseEnv.DATABASE_URL},'CRM_PRODUCTION_OVERRIDE_FORBIDDEN'],
    [{CRM_EXPECTED_PRODUCTION_HOST:''},'CRM_PRODUCTION_DATABASE_UNVERIFIED'],
    [{CRM_EXPECTED_PRODUCTION_DATABASE:'not-this-database'},'CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH'],
    [{CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256:'0'.repeat(64)},'CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH'],
    [{CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256:'0'.repeat(64)},'CRM_SNAPSHOT_SCHEMA_IDENTITY_MISMATCH']
  ]){const process=await boot(extra);await process.wait(()=>process.output().includes(code));assert.equal((await process.request('/api/ready')).status,503);await process.stop();assert.deepEqual((await client.query('SELECT data FROM public.crm_snapshot')).rows[0].data,data);}
  // Delete only the disposable test target; automatic recovery must stay disabled.
  await client.query('DELETE FROM public.crm_snapshot');
  const missing=await boot({CRM_RECOVERY_APPROVED_SHA256:sourceSHA256});await missing.wait(()=>missing.output().includes('CRM_SNAPSHOT_MISSING'));assert.equal((await missing.request('/api/ready')).status,503);await missing.stop();assert.equal((await client.query('SELECT count(*)::int AS n FROM public.crm_snapshot')).rows[0].n,0);
  t.diagnostic(`Verified ${APP_TABLES.length} application tables, all record fingerprints, user/permission rows and source SHA256 ${sourceSHA256}; no workspace database used by isolated app.`);
});

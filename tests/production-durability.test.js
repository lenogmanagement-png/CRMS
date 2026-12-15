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
const Database = require('better-sqlite3');
const { digest, decodeSnapshot, validateSnapshot } = require('../snapshot-validation');
const { migrateSnapshot } = require('../scripts/migrate-snapshot');
const root = path.resolve(__dirname, '..');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() { const s = net.createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening'); const p = s.address().port; await new Promise(r => s.close(r)); return p; }

test('production CRUD is durable across crash, redeploy, reconnection and single-writer handover', {timeout:120000}, async t => {
  const source = process.env.LENOG_MIGRATION_REHEARSAL_SOURCE;
  if (!source) return t.skip('Set LENOG_MIGRATION_REHEARSAL_SOURCE to a verified frozen SQLite backup');
  const bytes = fs.readFileSync(source), checksum = digest(bytes), baseline = validateSnapshot(bytes);
  assert.equal(baseline.tables.filter(x => !x.name.startsWith('sqlite_')).length, APP_TABLES.filter(n => n !== 'crm_historical_archive').length + baseline.tables.filter((T) => T.name === 'crm_historical_archive').length);
  // Exactly the application tables in crm.db, plus only the optional read-only historical archive.
  assert.deepEqual(baseline.tables.map((T) => T.name).filter(n => !n.startsWith('sqlite_') && !APP_TABLES.includes(n)).filter(n => n !== 'crm_historical_archive'), []);
  assert.ok(APP_TABLES.every(n => baseline.tables.some((T) => T.name === n)), 'every application table present');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-durability-'));
  const cluster = path.join(dir, 'pg'), pgPort = await freePort();
  const apps = []; let client, started = false;
  const run = (command,args) => { const r=spawnSync(command,args,{encoding:'utf8',timeout:30000}); assert.equal(r.status,0,r.stderr||r.error?.message); };
  t.after(async()=>{for(const app of apps)await app.stop();if(client)await client.end();if(started)run('pg_ctl',['-D',cluster,'-m','immediate','-w','stop']);fs.rmSync(dir,{recursive:true,force:true});assert.equal(digest(fs.readFileSync(source)),checksum);});
  run('initdb',['-D',cluster,'-U','durability_fixture','--auth=trust','--no-locale','-E','UTF8']);
  run('pg_ctl',['-D',cluster,'-l',path.join(dir,'pg.log'),'-o',`-h 127.0.0.1 -p ${pgPort} -k ${dir}`,'-w','start']); started=true;
  client=new Client({host:'127.0.0.1',port:pgPort,user:'durability_fixture',database:'postgres',ssl:false});await client.connect();
  const settings=(await client.query("SELECT current_setting('fsync') AS fsync,current_setting('synchronous_commit') AS synchronous_commit,current_setting('full_page_writes') AS full_page_writes")).rows[0];
  assert.deepEqual(settings,{fsync:'on',synchronous_commit:'on',full_page_writes:'on'});
  const migration = {source,execute:true,approvedSHA256:checksum,connectionString:`postgresql://durability_fixture@127.0.0.1:${pgPort}/postgres?sslmode=disable`,expectedHost:'127.0.0.1',expectedPort:String(pgPort),expectedDatabase:'postgres'};
  const imported=await migrateSnapshot({...migration,output:path.join(dir,'migration.json')});assert.equal(imported.status,'IMPORTED');assert.equal(imported.destinationSHA256,checksum);
  await assert.rejects(migrateSnapshot({...migration,output:path.join(dir,'refused-repeat.json')}),{code:'CRM_MIGRATION_TARGET_NOT_EMPTY'});
  await assert.rejects(migrateSnapshot({...migration,approvedSHA256:'0'.repeat(64),output:path.join(dir,'refused-checksum.json')}),{code:'CRM_SNAPSHOT_CHECKSUM_MISMATCH'});
  const planned=await migrateSnapshot({source,output:path.join(dir,'offline-plan.json'),connectionString:'must-not-be-used'});assert.equal(planned.status,'PLANNED');assert.equal(planned.destinationVerified,false);
  const sourceCopy=path.join(dir,'source-readonly.sqlite');fs.writeFileSync(sourceCopy,bytes,{mode:0o600});
  const original=new Database(sourceCopy,{readonly:true,fileMustExist:true});
  const email=original.prepare('SELECT email,perms FROM app_users WHERE active=1 ORDER BY email').all().find(u=>JSON.parse(u.perms).tenders?.edit).email; // needs Tender edit access for the CRUD below
  const originalTenders=original.prepare('SELECT * FROM tenders ORDER BY id').all();
  const originalActivity=original.prepare('SELECT * FROM activity_log ORDER BY id').all();original.close();
  let number=0;
  async function boot(databaseUser='durability_fixture',extraEnv={}) {
    const folder=path.join(dir,'container-'+(++number));fs.mkdirSync(folder);
    for(const e of fs.readdirSync(root,{withFileTypes:true})){
      if(e.isFile()&&e.name.endsWith('.js'))fs.copyFileSync(path.join(root,e.name),path.join(folder,e.name));
      if(e.isDirectory()&&(e.name==='public'||e.name.endsWith('-reference')))fs.cpSync(path.join(root,e.name),path.join(folder,e.name),{recursive:true});
    }
    fs.symlinkSync(path.join(root,'node_modules'),path.join(folder,'node_modules'),'dir');
    assert.equal(fs.existsSync(path.join(folder,'crm.db')),false);
    const appPort=await freePort();let output='';
    const child=spawn(process.execPath,[path.join(folder,'start.js')],{cwd:folder,env:{...process.env,PORT:String(appPort),REPLIT_DEPLOYMENT:'1',CRM_PERSIST:'1',CRM_SNAPSHOT_DATABASE_URL:'',CRM_RECOVERY_APPROVED_SHA256:'',CRM_ALLOW_INITIAL_SETUP:'',ADMIN_EMAILS:'do-not-add@example.test',DATABASE_URL:`postgresql://${databaseUser}@127.0.0.1:${pgPort}/postgres?sslmode=disable`,CRM_EXPECTED_PRODUCTION_HOST:'127.0.0.1',CRM_EXPECTED_PRODUCTION_PORT:String(pgPort),CRM_EXPECTED_PRODUCTION_DATABASE:'postgres',CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256:checksum,CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256:baseline.schemaSHA256,CRM_REQUEST_HOLD_MS:'1000',...extraEnv},stdio:['ignore','pipe','pipe']});
    child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);const exited=once(child,'exit');
    const request=(route,options={})=>fetch(`http://127.0.0.1:${appPort}${route}`,{...options,headers:{'X-User-Email':email,...options.headers},signal:AbortSignal.timeout(5000)});
    const stop=async(signal='SIGTERM')=>{if(child.exitCode===null&&child.signalCode===null)child.kill(signal);return await exited;};
    async function wait(predicate,limit=20000){const end=Date.now()+limit;while(Date.now()<end){if(child.exitCode!==null)throw Error('Isolated app exited');try{if(await predicate())return;}catch{}await delay(40);}throw Error('Isolated app timed out: '+output);}
    const app={request,stop,wait,output:()=>output,folder,child};apps.push(app);return app;
  }
  async function ready(app){await app.wait(async()=> (await app.request('/api/ready')).status===200);}
  async function mutate(app,method,route,body,status){const r=await app.request(route,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});assert.equal(r.status,status,await r.clone().text());return status===204?null:r.json();}
  async function durableRow(id){const row=(await client.query('SELECT data FROM public.crm_snapshot WHERE id=1')).rows[0];const folder=fs.mkdtempSync(path.join(dir,'inspect-'));let db;try{const f=path.join(folder,'snapshot.db');fs.writeFileSync(f,decodeSnapshot(row.data),{mode:0o600});db=new Database(f,{readonly:true,fileMustExist:true});return db.prepare('SELECT * FROM tenders WHERE id=?').get(id);}finally{db?.close();fs.rmSync(folder,{recursive:true,force:true});}}
  const make=n=>({bbRef:'DURABILITY-ONLY-'+n,eid:'lsb',itbName:'Isolated synthetic transaction '+n,notes:'created'});
  let first,second,third,a,b,c;
  await t.test('created records commit to PostgreSQL before success and survive abrupt application crash',async()=>{
    first=await boot();await ready(first);
    [a,b,c]=await Promise.all(['a','b','c'].map(n=>mutate(first,'POST','/api/tenders',make(n),201)));
    for(const r of [a,b,c])assert.equal((await durableRow(r.id)).notes,'created');
    await first.stop('SIGKILL');
    second=await boot();await ready(second);
    for(const r of [a,b,c])assert.equal((await(await second.request('/api/tenders/'+r.id)).json()).bbRef,r.bbRef);
  });
  await t.test('updates and deletes survive crash and fresh-container redeployment',async()=>{
    await mutate(second,'PUT','/api/tenders/'+a.id,{notes:'durably updated'},200);
    await mutate(second,'DELETE','/api/tenders/'+b.id,null,204);
    assert.equal((await durableRow(a.id)).notes,'durably updated');assert.equal(await durableRow(b.id),undefined);
    await second.stop('SIGKILL');third=await boot();await ready(third);
    assert.equal((await(await third.request('/api/tenders/'+a.id)).json()).notes,'durably updated');assert.equal((await third.request('/api/tenders/'+b.id)).status,404);
  });
  await t.test('overlapping instances cannot both become writers or accept conflicting mutations',async()=>{
    const standby=await boot();await standby.wait(()=>standby.output().includes('CRM_PRODUCTION_INSTANCE_ALREADY_ACTIVE'));
    assert.equal((await standby.request('/api/ready')).status,503);
    assert.equal((await standby.request('/api/tenders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(make('blocked'))})).status,503);
    assert.equal(fs.existsSync(path.join(standby.folder,'crm.db')),false);await standby.stop();
    await Promise.all(Array.from({length:6},(_,n)=>mutate(third,'POST','/api/tenders',make('parallel-'+n),201)));
    const records=await(await third.request('/api/tenders')).json();assert.equal(records.filter(r=>r.bbRef.startsWith('DURABILITY-ONLY-parallel-')).length,6);
  });
  await t.test('a lost writer session is reclaimed in place when the durable version is unchanged',async()=>{
    // An idle database (Neon scale to zero) closes the session while Autoscale has paused the CRM.
    const killed=await client.query("SELECT pg_terminate_backend(pid) AS killed FROM pg_stat_activity WHERE application_name='lenog-crm-writer' AND datname=current_database()");assert.equal(killed.rows.filter(r=>r.killed).length,1);
    await third.wait(()=>third.output().includes('writer-reclaimed'));await ready(third);
    await mutate(third,'PUT','/api/tenders/'+c.id,{notes:'after reclaim'},200);
    assert.equal((await durableRow(c.id)).notes,'after reclaim');
    assert.doesNotMatch(third.output(),/"event":"restarting"/);
  });
  await t.test('a paused writer is taken over; the old process cannot write after it resumes',async()=>{
    // SIGSTOP is what Autoscale does to an idle instance: no CPU, socket left open.
    third.child?.kill?.('SIGSTOP');
    const replacement=await boot('durability_fixture',{CRM_STALE_WRITER_SECONDS:'10'});
    await replacement.wait(async()=> (await replacement.request('/api/ready')).status===200,60000);
    assert.match(replacement.output(),/stale-writer-taken-over/);
    assert.equal((await(await replacement.request('/api/tenders/'+a.id)).json()).notes,'durably updated');assert.equal((await replacement.request('/api/tenders/'+b.id)).status,404);
    await mutate(replacement,'PUT','/api/tenders/'+c.id,{notes:'after takeover'},200);
    assert.equal((await durableRow(c.id)).notes,'after takeover');
    third.child?.kill?.('SIGCONT');
    // The resumed process finds its session gone and the lock held by a live writer.
    await third.wait(async()=> (await third.request('/api/ready')).status===503);
    assert.equal((await third.request('/api/tenders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(make('fenced'))})).status,503);
    assert.equal((await durableRow(c.id)).notes,'after takeover');
    await mutate(replacement,'PUT','/api/tenders/'+c.id,{notes:'after reconnect'},200);
    assert.equal((await durableRow(c.id)).notes,'after reconnect');assert.equal((await third.request('/api/ready')).status,503);
    await replacement.stop();await third.stop();
  });
  await t.test('an actual PostgreSQL crash/restart preserves acknowledged data and permits controlled handover',async()=>{
    await client.end();client=null;
    run('pg_ctl',['-D',cluster,'-m','immediate','-w','stop']);started=false;
    run('pg_ctl',['-D',cluster,'-l',path.join(dir,'pg.log'),'-o',`-h 127.0.0.1 -p ${pgPort} -k ${dir}`,'-w','start']);started=true;
    client=new Client({host:'127.0.0.1',port:pgPort,user:'durability_fixture',database:'postgres',ssl:false});await client.connect();
    const app=await boot();await ready(app);
    assert.equal((await(await app.request('/api/tenders/'+a.id)).json()).notes,'durably updated');assert.equal((await app.request('/api/tenders/'+b.id)).status,404);assert.equal((await(await app.request('/api/tenders/'+c.id)).json()).notes,'after reconnect');await app.stop();
  });
  await t.test('all original business records, users, permissions and attachments remain unchanged',async()=>{
    const row=(await client.query('SELECT data FROM public.crm_snapshot WHERE id=1')).rows[0];const manifest=validateSnapshot(decodeSnapshot(row.data));
    assert.equal(manifest.schemaSHA256,baseline.schemaSHA256);
    for(const table of baseline.tables.filter(t=>!['tenders','activity_log','sqlite_sequence'].includes(t.name)))assert.deepEqual(manifest.tables.find(x=>x.name===table.name),table);
    const file=path.join(dir,'final-readonly.db');fs.writeFileSync(file,decodeSnapshot(row.data),{mode:0o600});const db=new Database(file,{readonly:true,fileMustExist:true});try{
      for(const record of originalTenders)assert.deepEqual(db.prepare('SELECT * FROM tenders WHERE id=?').get(record.id),record);
      for(const record of originalActivity)assert.deepEqual(db.prepare('SELECT * FROM activity_log WHERE id=?').get(record.id),record);
      assert.ok(db.prepare('SELECT count(*) AS n FROM activity_log').get().n>originalActivity.length,'New transaction audit records must also persist');
      assert.equal(db.prepare("SELECT count(*) AS n FROM tenders WHERE bbRef IN ('DURABILITY-ONLY-blocked','DURABILITY-ONLY-fenced')").get().n,0);
    }finally{db.close();}
    const auditRoot=path.join(dir,'empty-audit-root');fs.mkdirSync(auditRoot);
    const audit=spawnSync(process.execPath,[path.join(root,'scripts/audit-persistence.js'),auditRoot,'--postgres'],{encoding:'utf8',timeout:20000,env:{...process.env,DATABASE_URL:migration.connectionString,CRM_SNAPSHOT_DATABASE_URL:'',REPLIT_DEPLOYMENT:''}});
    assert.equal(audit.status,0,audit.stdout);
    const metadata=audit.stdout.trim().split('\n').map(line=>JSON.parse(line)).find(row=>row.snapshotID===1);
    assert.equal(metadata.integrity[0].integrity_check,'ok');assert.equal(metadata.counts.app_users,baseline.tables.find(t=>t.name==='app_users').count);
  });
  await t.test('least-privilege runtime can persist business requests without table creation, insert or delete grants',async()=>{
    await client.query('CREATE ROLE lenog_runtime LOGIN; GRANT CONNECT ON DATABASE postgres TO lenog_runtime; GRANT USAGE ON SCHEMA public TO lenog_runtime; GRANT SELECT,UPDATE ON public.crm_snapshot TO lenog_runtime; GRANT SELECT ON public.crm_recovery_receipts TO lenog_runtime');
    const restricted=new Client({host:'127.0.0.1',port:pgPort,user:'lenog_runtime',database:'postgres',ssl:false});await restricted.connect();try{
      await assert.rejects(restricted.query('DELETE FROM public.crm_snapshot WHERE false'),{code:'42501'});
      await assert.rejects(restricted.query('INSERT INTO public.crm_snapshot(id,version,data) VALUES(99,1,NULL)'),{code:'42501'});
      await assert.rejects(restricted.query('CREATE TABLE public.must_not_be_created(id INTEGER)'),{code:'42501'});
    }finally{await restricted.end();}
    const app=await boot('lenog_runtime');await ready(app);
    const row=await mutate(app,'POST','/api/tenders',make('least-privilege'),201);assert.equal((await durableRow(row.id)).bbRef,row.bbRef);await app.stop();
    const manifest=validateSnapshot(decodeSnapshot((await client.query('SELECT data FROM public.crm_snapshot WHERE id=1')).rows[0].data));
    assert.deepEqual(manifest.tables.find(t=>t.name==='app_users'),baseline.tables.find(t=>t.name==='app_users'));
  });
  t.diagnostic('Exercised acknowledged CRUD, audit records, SIGKILL, fresh containers, writer-session loss, primary crash/restart, concurrent requests and single-writer handover with fsync/synchronous_commit on; source checksum verified in cleanup.');
});

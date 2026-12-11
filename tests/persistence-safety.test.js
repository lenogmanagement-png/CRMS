'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { once } = require('node:events');
const { spawn, spawnSync } = require('node:child_process');
const { Client } = require('pg');
const Database = require('better-sqlite3');
const config = require('../persistence-config');
const root = path.resolve(__dirname, '..');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function syntheticDatabase(file = ':memory:', marker = 'authoritative') {
  const db = new Database(file);
  db.exec(`CREATE TABLE app_users(email TEXT PRIMARY KEY); CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE tenders(id INTEGER PRIMARY KEY); CREATE TABLE trading_deals(id INTEGER PRIMARY KEY);`);
  db.prepare('INSERT INTO app_users VALUES(?)').run('synthetic@example.test');
  db.prepare('INSERT INTO kv_store VALUES(?,?)').run('fixture', marker);
  return db;
}
function loadPersistence(env) {
  const module = { exports: {} }, logs = [];
  const logger = { log: (...args) => logs.push(args.join(' ')), error: (...args) => logs.push(args.join(' ')) };
  const wrapped = vm.runInThisContext('(function(require,module,exports,console){' + fs.readFileSync(path.join(root, 'persist.js'), 'utf8') + '\n})', { filename: 'isolated-persist.js' });
  wrapped(name => name === './persistence-config' ? { ...config, configuration: () => config.configuration(env) } : createRequire(path.join(root, 'persist.js'))(name), module, module.exports, logger);
  return { persist: module.exports, logs };
}
async function freePort() {
  const s = net.createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening');
  const port = s.address().port; await new Promise(resolve => s.close(resolve)); return port;
}

test('required persistence cannot be disabled by a missing URL; explicit URL takes precedence without leaking secrets', async t => {
  assert.equal(config.configuration({ REPLIT_DEPLOYMENT: '1' }).required, true);
  assert.equal(config.configuration({ REPLIT_DEPLOYMENT: '1', CRM_PERSIST: '0' }).required, true);
  const c = config.configuration({ CRM_PERSIST: '1', DATABASE_URL: 'postgresql://dev:secret@helium/heliumdb', CRM_SNAPSHOT_DATABASE_URL: 'postgresql://prod:hidden@ep-fixture.neon.tech/crm?sslmode=require' });
  assert.equal(c.host, 'ep-fixture.neon.tech'); assert.equal(c.provider, 'neon'); assert.equal(c.source, 'CRM_SNAPSHOT_DATABASE_URL');
  for (const url of ['', 'not a URL', 'mysql://private:password@host/database']) {
    const { persist, logs } = loadPersistence({ CRM_PERSIST: '1', DATABASE_URL: url });
    await assert.rejects(persist.restore('/must-not-be-touched.db'), { code: url ? 'CRM_DATABASE_URL_INVALID' : 'CRM_DATABASE_URL_MISSING' });
    assert.equal(persist.status().healthy, false);
    assert.doesNotMatch(logs.join('\n'), /private|password|not a URL/);
    await persist.close();
  }
  assert.deepEqual(config.safeError(new Error('postgresql://user:password@host/private')), { code: 'CRM_PERSISTENCE_ERROR' });
});

test('snapshot recovery and health against an isolated PostgreSQL cluster', { timeout: 90000 }, async t => {
  // Always create our own disposable cluster. Never use inherited DATABASE_URL.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-pg-safety-'));
  const datadir = path.join(directory, 'pg'), port = await freePort();
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 0, r.error?.message || r.stderr || r.stdout);
  };
  if (spawnSync('initdb', ['--version']).error) { fs.rmSync(directory, { recursive: true, force: true }); t.skip('PostgreSQL test binaries are unavailable'); return; }
  run('initdb', ['-D', datadir, '-U', 'crm_fixture', '--auth=trust', '--no-locale', '-E', 'UTF8']);
  let started = false, client;
  t.after(async () => {
    if (client) await client.end();
    if (started) run('pg_ctl', ['-D', datadir, '-m', 'immediate', '-w', 'stop']);
    fs.rmSync(directory, { recursive: true, force: true });
  });
  run('pg_ctl', ['-D', datadir, '-l', path.join(directory, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port} -k ${directory}`, '-w', 'start']);
  started = true;
  const url = `postgresql://crm_fixture@127.0.0.1:${port}/postgres?sslmode=disable`;
  client = new Client({ connectionString: url }); await client.connect();
  const source = syntheticDatabase(), snapshot = source.serialize(); source.close();
  const createTable = () => client.query('CREATE TABLE public.crm_snapshot(id INTEGER PRIMARY KEY,version BIGINT NOT NULL,data BYTEA NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const seed = async (data = snapshot, version = '1') => {
    await client.query('TRUNCATE public.crm_snapshot');
    await client.query('INSERT INTO public.crm_snapshot(id,version,data) VALUES(1,$1,$2)', [version, data]);
  };
  const fixture = subtest => {
    const folder = fs.mkdtempSync(path.join(directory, 'local-')), file = path.join(folder, 'crm.db');
    const bundled = syntheticDatabase(file, 'bundled'); bundled.close();
    const f = loadPersistence({ CRM_PERSIST: '1', DATABASE_URL: 'postgresql://wrong:secret@helium/heliumdb', CRM_SNAPSHOT_DATABASE_URL: url });
    let database;
    subtest.after(async () => { await f.persist.close().catch(() => {}); if (database?.open) database.close(); });
    return { ...f, file, folder, open: () => (database = new Database(file)) };
  };

  await t.test('missing table and missing row never initialize PostgreSQL or alter local SQLite/WAL', async st => {
    const f = fixture(st), before = fs.readFileSync(f.file);
    fs.writeFileSync(f.file + '-wal', 'fixture WAL sentinel');
    await assert.rejects(f.persist.restore(f.file), { code: '42P01' });
    assert.equal((await client.query("SELECT to_regclass('public.crm_snapshot') AS name")).rows[0].name, null);
    assert.deepEqual(fs.readFileSync(f.file), before);
    assert.equal(fs.readFileSync(f.file + '-wal', 'utf8'), 'fixture WAL sentinel');
    await createTable();
    await assert.rejects(f.persist.restore(f.file), { code: 'CRM_SNAPSHOT_MISSING' });
    assert.equal((await client.query('SELECT count(*)::int AS n FROM public.crm_snapshot')).rows[0].n, 0);
    assert.deepEqual(fs.readFileSync(f.file), before);
    assert.equal(fs.readdirSync(f.folder).length, 2);
  });

  await t.test('invalid SQLite data, wrong schema and invalid versions leave original data untouched', async st => {
    const empty = new Database(':memory:'); empty.exec('CREATE TABLE other(id INTEGER)'); const wrongSchema = empty.serialize(); empty.close();
    const blank = syntheticDatabase(); blank.exec('DELETE FROM app_users'); const blankData = blank.serialize(); blank.close();
    for (const [data, version, code] of [[Buffer.from('invalid'), '1', 'CRM_SNAPSHOT_INVALID'], [wrongSchema, '1', 'CRM_SNAPSHOT_SCHEMA_INVALID'], [blankData, '1', 'CRM_SNAPSHOT_EMPTY'], [snapshot, '0', 'CRM_SNAPSHOT_VERSION_INVALID']]) {
      await seed(data, version);
      const f = fixture(st), before = fs.readFileSync(f.file);
      await assert.rejects(f.persist.restore(f.file), { code });
      assert.deepEqual(fs.readFileSync(f.file), before);
      assert.equal((await client.query('SELECT version FROM public.crm_snapshot')).rows[0].version, version);
    }
  });

  await t.test('valid restore backs up bundled data; migrations and edits save with exact bigint versions', async st => {
    await seed(snapshot, '9007199254740993');
    const f = fixture(st); await f.persist.restore(f.file);
    assert.equal(f.persist.status().healthy, false);
    const backupFolder = fs.readdirSync(f.folder).find(name => name.startsWith('crm-before-restore-'));
    const backup = new Database(path.join(f.folder, backupFolder, 'crm.db'), { readonly: true });
    assert.equal(backup.prepare('SELECT value FROM kv_store').get().value, 'bundled'); backup.close();
    const db = f.open(); assert.equal(db.prepare('SELECT value FROM kv_store').get().value, 'authoritative');
    db.exec('CREATE TABLE startup_migration(id INTEGER)');
    await f.persist.attach(db);
    assert.equal(f.persist.status().version, '9007199254740994');
    db.prepare('UPDATE kv_store SET value=?').run('saved edit'); await f.persist.save();
    assert.equal(f.persist.status().version, '9007199254740995');
    const remote = new Database(require('../snapshot-validation').decodeSnapshot((await client.query('SELECT data FROM public.crm_snapshot')).rows[0].data), { readonly: true });
    assert.equal(remote.prepare('SELECT value FROM kv_store').get().value, 'saved edit');
    assert.ok(remote.prepare("SELECT 1 FROM sqlite_master WHERE name='startup_migration'").get()); remote.close();
    assert.doesNotMatch(f.logs.join('\n'), /wrong|secret|crm_fixture|postgresql:\/\//);
  });

  await t.test('deleted snapshots are not recreated by save or shutdown', async st => {
    await seed(); const f = fixture(st); await f.persist.restore(f.file); const db = f.open(); await f.persist.attach(db);
    db.prepare('UPDATE kv_store SET value=?').run('pending');
    await client.query('DELETE FROM public.crm_snapshot');
    await assert.rejects(f.persist.save(), { code: 'CRM_SNAPSHOT_MISSING' });
    await assert.rejects(f.persist.close(), { code: 'CRM_SNAPSHOT_MISSING' });
    assert.equal((await client.query('SELECT count(*)::int AS n FROM public.crm_snapshot')).rows[0].n, 0);
    assert.equal(f.persist.status().healthy, false); assert.equal(db.prepare('SELECT value FROM kv_store').get().value, 'pending');
  });

  await t.test('newer authoritative snapshot cannot be overwritten by pending local changes', async st => {
    await seed(); const f = fixture(st); await f.persist.restore(f.file); const db = f.open(); await f.persist.attach(db);
    db.prepare('UPDATE kv_store SET value=?').run('pending local');
    await client.query('UPDATE public.crm_snapshot SET version=version+1,data=$1', [snapshot]);
    await assert.rejects(f.persist.save(), { code: 'CRM_SNAPSHOT_CONFLICT' });
    assert.deepEqual(require('../snapshot-validation').decodeSnapshot((await client.query('SELECT data FROM public.crm_snapshot')).rows[0].data), snapshot);
    assert.equal(db.prepare('SELECT value FROM kv_store').get().value, 'pending local');
    assert.equal(f.persist.status().healthy, false);
  });

  await t.test('clean instances pull newer snapshots and reject rollback or unsupported schema', async st => {
    await seed(); const f = fixture(st); await f.persist.restore(f.file); const db = f.open(); await f.persist.attach(db);
    await client.query('UPDATE public.crm_snapshot SET version=version+1,data=$1', [snapshot]);
    await f.persist.check(); assert.equal(f.persist.status().version, '3');
    const newer = syntheticDatabase(); newer.exec('CREATE TABLE unsupported(id INTEGER)'); const data = newer.serialize(); newer.close();
    await client.query('UPDATE public.crm_snapshot SET version=version+1,data=$1', [data]);
    await assert.rejects(f.persist.check(), { code: 'CRM_SNAPSHOT_SCHEMA_NEWER' });
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='unsupported'").get().n, 0);
    await client.query('UPDATE public.crm_snapshot SET version=1');
    await assert.rejects(f.persist.check(), { code: 'CRM_SNAPSHOT_ROLLED_BACK' });
  });

  await t.test('WAL snapshots survive PostgreSQL save, newer-version pull and fresh restore', async st => {
    await seed();
    const first = fixture(st); await first.persist.restore(first.file); const one = first.open(); one.pragma('journal_mode=WAL'); await first.persist.attach(one);
    const second = fixture(st); await second.persist.restore(second.file); const two = second.open(); two.pragma('journal_mode=WAL'); await second.persist.attach(two);
    two.prepare('UPDATE kv_store SET value=?').run('isolated WAL edit'); await second.persist.save();
    assert.equal(require('../snapshot-validation').decodeSnapshot((await client.query('SELECT data FROM public.crm_snapshot')).rows[0].data)[18], 2);
    await first.persist.check(); assert.equal(one.prepare('SELECT value FROM kv_store').get().value, 'isolated WAL edit');
    const restarted = fixture(st); await restarted.persist.restore(restarted.file); assert.equal(restarted.open().prepare('SELECT value FROM kv_store').get().value, 'isolated WAL edit');
  });

  async function runtime(st, connection, inherited = 'postgresql://ignored:secret@helium/heliumdb', recovery = {}) {
    const folder = fs.mkdtempSync(path.join(directory, 'runtime-'));
    for (const file of ['start.js', 'persist.js', 'persistence-config.js', 'snapshot-recovery.js', 'snapshot-validation.js', 'schema-migrations.js']) fs.copyFileSync(path.join(root, file), path.join(folder, file));
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(folder, 'node_modules'), 'dir');
    fs.mkdirSync(path.join(folder, 'public')); fs.writeFileSync(path.join(folder, 'public/index.html'), '<html>Fixture CRM</html>');
    if (recovery.data) {
      fs.mkdirSync(path.join(folder, 'deployment-recovery'));
      fs.writeFileSync(path.join(folder, 'deployment-recovery/selected.sqlite'), recovery.data);
    }
    fs.writeFileSync(path.join(folder, 'server.js'), `const Database=require('better-sqlite3'),express=require('express'),persist=require('./persist'); const db=new Database(require('path').join(__dirname,'crm.db')); const app=express();app.use('/api',persist.middleware);app.get('/api/fixture',(req,res)=>res.json(db.prepare('SELECT value FROM kv_store').get()));app.post('/api/fixture',(req,res)=>{db.prepare("UPDATE kv_store SET value='runtime edit'").run();res.json({ok:true});});module.exports={app,db};`);
    const bundled = syntheticDatabase(path.join(folder, 'crm.db'), 'bundled'); bundled.close();
    const before = fs.readFileSync(path.join(folder, 'crm.db'));
    const appPort = await freePort();
    const child = spawn(process.execPath, [path.join(folder, 'start.js')], { cwd: folder, env: { ...process.env, PORT: String(appPort), REPLIT_DEPLOYMENT: recovery.production ? '1' : '', CRM_PERSIST: '1', CRM_EXPECTED_PRODUCTION_HOST: '127.0.0.1', CRM_EXPECTED_PRODUCTION_PORT: String(port), CRM_EXPECTED_PRODUCTION_DATABASE: 'postgres', CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256: require('../snapshot-validation').digest(snapshot), CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256: require('../snapshot-validation').validateSnapshot(snapshot).schemaSHA256, DATABASE_URL: inherited, CRM_SNAPSHOT_DATABASE_URL: connection, CRM_RECOVERY_APPROVED_SHA256: recovery.approval || '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; child.stdout.on('data', b => output += b); child.stderr.on('data', b => output += b);
    const exited = once(child, 'exit');
    st.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM'); await exited; });
    const request = (route, options = {}) => fetch(`http://127.0.0.1:${appPort}${route}`, { ...options, signal: AbortSignal.timeout(1500) });
    async function waitFor(predicate) {
      const end = Date.now() + 15000;
      while (Date.now() < end) {
        if (child.exitCode !== null) throw Error(output);
        try { if (await predicate()) return; } catch (error) { if (error.name === 'AssertionError') throw error; }
        await delay(30);
      }
      throw Error('Fixture runtime timeout: ' + output);
    }
    await waitFor(async () => (await request('/')).status === 200);
    return { child, exited, request, waitFor, output: () => output, folder, before };
  }

  await t.test('required persistence with no URL keeps HTTP live and APIs unready without touching SQLite', async st => {
    const f = await runtime(st, '', '');
    await f.waitFor(() => f.output().includes('CRM_DATABASE_URL_MISSING'));
    const r = await f.request('/api/ready'); assert.equal(r.status, 503); const health = await r.json();
    assert.equal(health.ready, false); assert.equal(health.persistence.required, true); assert.equal(health.persistence.healthy, false);
    assert.equal((await f.request('/api/fixture', { method: 'POST' })).status, 503);
    assert.deepEqual(fs.readFileSync(path.join(f.folder, 'crm.db')), f.before);
  });

  await t.test('missing snapshot startup leaves SQLite unchanged and reports safe errors without credentials', async st => {
    await client.query('TRUNCATE public.crm_snapshot');
    const f = await runtime(st, url);
    await f.waitFor(() => f.output().includes('CRM_SNAPSHOT_MISSING'));
    assert.equal((await f.request('/')).status, 200); assert.equal((await f.request('/api/ready')).status, 503);
    assert.deepEqual(fs.readFileSync(path.join(f.folder, 'crm.db')), f.before);
    assert.doesNotMatch(f.output(), /ignored|secret|crm_fixture|postgresql:\/\//);
    assert.equal((await client.query('SELECT count(*)::int AS n FROM public.crm_snapshot')).rows[0].n, 0);
  });

  await t.test('readiness tracks persistence loss/recovery; writes survive a full worker restart', async st => {
    await seed(); const f = await runtime(st, url);
    await f.waitFor(async () => (await f.request('/api/ready')).status === 200);
    assert.equal((await (await f.request('/api/fixture')).json()).value, 'authoritative');
    assert.equal((await f.request('/api/fixture', { method: 'POST' })).status, 200);
    await f.waitFor(async () => Number((await client.query('SELECT version FROM public.crm_snapshot')).rows[0].version) >= 3);
    const saved = (await client.query('SELECT version,data FROM public.crm_snapshot')).rows[0];
    await client.query('DELETE FROM public.crm_snapshot');
    await f.waitFor(async () => (await f.request('/api/ready')).status === 503);
    assert.equal((await f.request('/')).status, 200); assert.equal((await f.request('/api/fixture', { method: 'POST' })).status, 503);
    await seed(saved.data, saved.version);
    await f.waitFor(async () => (await f.request('/api/ready')).status === 200);
    f.child.kill('SIGTERM'); assert.equal((await f.exited)[0], 0);
    const restarted = await runtime(st, url);
    await restarted.waitFor(async () => (await restarted.request('/api/ready')).status === 200);
    assert.equal((await (await restarted.request('/api/fixture')).json()).value, 'runtime edit');
  });

  await t.test('shutdown fails visibly when pending edits cannot be flushed', async st => {
    await seed(); const f = await runtime(st, url);
    await f.waitFor(async () => (await f.request('/api/ready')).status === 200);
    await client.query('DROP TABLE public.crm_snapshot');
    f.child.kill('SIGTERM'); assert.equal((await f.exited)[0], 1);
    assert.match(f.output(), /CRM shutdown failed/);
    assert.equal((await client.query("SELECT to_regclass('public.crm_snapshot') AS name")).rows[0].name, null);
    await createTable();
  });

  await t.test('failed flush returns 503 instead of acknowledging an unsaved mutation', async st => {
    await seed(); const f = await runtime(st, url);
    await f.waitFor(async () => (await f.request('/api/ready')).status === 200);
    await client.query(`CREATE FUNCTION reject_fixture_save() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture rejected write'; END $$`);
    await client.query('CREATE TRIGGER reject_fixture_save BEFORE UPDATE ON public.crm_snapshot FOR EACH ROW EXECUTE FUNCTION reject_fixture_save()');
    try {
      const r = await f.request('/api/fixture', { method: 'POST' });
      assert.equal(r.status, 503); assert.equal((await r.json()).code, 'P0001');
      await f.waitFor(async () => (await f.request('/api/ready')).status === 503);
      const remote = new Database(require('../snapshot-validation').decodeSnapshot((await client.query('SELECT data FROM public.crm_snapshot')).rows[0].data), { readonly: true });
      assert.equal(remote.prepare('SELECT value FROM kv_store').get().value, 'authoritative'); remote.close();
      assert.doesNotMatch(f.output(), /fixture rejected write/);
    } finally {
      await client.query('DROP TRIGGER reject_fixture_save ON public.crm_snapshot');
      await client.query('DROP FUNCTION reject_fixture_save()');
    }
  });

  const digest = data => require('node:crypto').createHash('sha256').update(data).digest('hex');
  const emptyFixtureDatabase = async () => {
    await client.query('DROP TABLE IF EXISTS public.crm_snapshot');
    await client.query('DROP TABLE IF EXISTS public.crm_recovery_receipts');
  };

  await t.test('unapproved, altered and invalid recovery artifacts cannot initialize PostgreSQL', async st => {
    await emptyFixtureDatabase();
    for (const recovery of [{ data: snapshot }, { data: snapshot, approval: '0'.repeat(64) }, { data: Buffer.from('invalid'), approval: digest(Buffer.from('invalid')) }]) {
      const f = await runtime(st, url, '', recovery);
      const code = !recovery.approval ? '42P01' : recovery.approval === '0'.repeat(64) ? 'CRM_RECOVERY_APPROVAL_MISMATCH' : 'CRM_SNAPSHOT_INVALID';
      await f.waitFor(() => f.output().includes(code));
      assert.equal((await f.request('/api/ready')).status, 503);
      assert.deepEqual(fs.readFileSync(path.join(f.folder, 'crm.db')), f.before);
      assert.equal((await client.query("SELECT to_regclass('public.crm_snapshot') AS name")).rows[0].name, null);
    }
  });

  await t.test('explicit development recovery uses the exact approved artifact and reuses saved data', async st => {
    await emptyFixtureDatabase();
    // No explicit override: exercise the real Replit production variable.
    const f = await runtime(st, '', url, { data: snapshot, approval: digest(snapshot) });
    await f.waitFor(async () => (await f.request('/api/ready')).status === 200);
    assert.match(f.output(), /approved-recovery-initialized/);
    assert.equal((await (await f.request('/api/fixture')).json()).value, 'authoritative');
    assert.equal((await client.query('SELECT count(*)::int AS n FROM public.crm_recovery_receipts')).rows[0].n, 1);
    assert.equal((await f.request('/api/fixture', { method: 'POST' })).status, 200);
    f.child.kill('SIGTERM'); assert.equal((await f.exited)[0], 0);
    const replacement = syntheticDatabase(':memory:', 'must not overwrite'); const other = replacement.serialize(); replacement.close();
    const restarted = await runtime(st, '', url, { data: other, approval: digest(other) });
    await restarted.waitFor(async () => (await restarted.request('/api/ready')).status === 200);
    assert.equal((await (await restarted.request('/api/fixture')).json()).value, 'runtime edit');
    assert.doesNotMatch(restarted.output(), /approved-recovery-initialized/);
    restarted.child.kill('SIGTERM'); assert.equal((await restarted.exited)[0], 0);
  });

  await t.test('a recorded recovery cannot silently reseed a subsequently deleted snapshot', async st => {
    await client.query('DELETE FROM public.crm_snapshot');
    const f = await runtime(st, '', url, { data: snapshot, approval: digest(snapshot) });
    await f.waitFor(() => f.output().includes('CRM_RECOVERY_ALREADY_USED'));
    assert.equal((await f.request('/api/ready')).status, 503);
    assert.equal((await client.query('SELECT count(*)::int AS n FROM public.crm_snapshot')).rows[0].n, 0);
  });

  await t.test('recovery refuses unrelated database contents and production never connects to development helium', async st => {
    await emptyFixtureDatabase();
    await client.query('CREATE TABLE unrelated_existing_data(id INTEGER)');
    const f = await runtime(st, '', url, { data: snapshot, approval: digest(snapshot) });
    await f.waitFor(() => f.output().includes('CRM_RECOVERY_DATABASE_NOT_EMPTY'));
    assert.equal((await client.query("SELECT to_regclass('public.crm_snapshot') AS name")).rows[0].name, null);
    await client.query('DROP TABLE unrelated_existing_data');
    const denied = await runtime(st, '', 'postgresql://fixture:private@helium/heliumdb', {production:true});
    await denied.waitFor(() => denied.output().includes('CRM_DEVELOPMENT_DATABASE_FORBIDDEN'));
    assert.equal((await denied.request('/')).status, 200);
    assert.equal((await denied.request('/api/ready')).status, 503);
    assert.doesNotMatch(denied.output(), /private|postgresql:\/\//);
  });

  await t.test('production rejects an override before connecting and uses only the pinned existing database', async st => {
    await emptyFixtureDatabase(); await createTable(); await seed();
    const bad = await runtime(st, 'postgresql://fixture:private@helium/heliumdb', url, {production:true});
    await bad.waitFor(() => bad.output().includes('CRM_PRODUCTION_OVERRIDE_FORBIDDEN'));
    const unavailable = await (await bad.request('/api/ready')).json();
    assert.equal(unavailable.ready, false);
    assert.equal(unavailable.persistence.connection.databaseURLConfigured, true);
    assert.equal(unavailable.persistence.connection.snapshotOverrideConfigured, true);
    assert.equal(unavailable.persistence.connection.selectedSource, 'DATABASE_URL');
    assert.equal(unavailable.persistence.connection.selectedHost, '127.0.0.1');
    assert.equal((await client.query('SELECT version FROM public.crm_snapshot')).rows[0].version, '1');
    assert.deepEqual(fs.readFileSync(path.join(bad.folder, 'crm.db')), bad.before);
    assert.doesNotMatch(bad.output(), /private|postgresql:\/\//);
    await client.query('CREATE TABLE public.crm_recovery_receipts(snapshot_sha256 TEXT PRIMARY KEY)');
    await client.query('INSERT INTO public.crm_recovery_receipts VALUES($1)', [digest(snapshot)]);
    const corrected = await runtime(st, '', url, {production:true});
    await corrected.waitFor(async () => (await corrected.request('/api/ready')).status === 200);
    const ready = await (await corrected.request('/api/ready')).json();
    assert.equal(ready.persistence.connection.selectedSource, 'DATABASE_URL');
    assert.equal(ready.persistence.connection.snapshotOverrideConfigured, false);
    assert.equal(ready.persistence.healthy, true);
    assert.equal((await (await corrected.request('/api/fixture')).json()).value, 'authoritative');
    assert.doesNotMatch(corrected.output(), /approved-recovery-initialized/);
    corrected.child.kill('SIGTERM'); assert.equal((await corrected.exited)[0], 0);
  });
});

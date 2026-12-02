'use strict';
// Rehearses the planned production schema migration against a frozen copy of
// the live snapshot, using an isolated local PostgreSQL and a copied app folder.
// Never touches the workspace crm.db or any real database.
// Usage: node scripts/rehearse-schema-migration.js /tmp/prod.db
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { Client } = require('pg');
const assert = require('node:assert/strict');
const { digest, validateSnapshot } = require('../snapshot-validation');
const { MIGRATIONS } = require('../schema-migrations');
const root = path.join(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = () => new Promise(r => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

(async () => {
  const source = process.argv[2];
  const data = fs.readFileSync(source), sha = digest(data), before = validateSnapshot(data);
  const migration = MIGRATIONS.find(m => m.from === before.schemaSHA256);
  assert.ok(migration, 'source snapshot has the planned "from" schema');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-schema-rehearsal-')), cluster = path.join(dir, 'pg'), pgPort = await port();
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 30000 }); assert.equal(r.status, 0, r.stderr); };
  const children = [];
  let client;
  try {
    run('initdb', ['-D', cluster, '-U', 'rehearsal', '--auth=trust', '--no-locale', '-E', 'UTF8']);
    run('pg_ctl', ['-D', cluster, '-l', path.join(dir, 'pg.log'), '-o', `-h 127.0.0.1 -p ${pgPort} -k ${dir}`, '-w', 'start']);
    client = new Client({ host: '127.0.0.1', port: pgPort, user: 'rehearsal', database: 'postgres' }); await client.connect();
    await client.query('CREATE TABLE public.crm_snapshot(id INTEGER PRIMARY KEY,version BIGINT NOT NULL,data BYTEA NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now()); CREATE TABLE public.crm_recovery_receipts(snapshot_sha256 TEXT PRIMARY KEY)');
    // Use a later version so the version-1 receipt checksum does not apply, as in live.
    await client.query('INSERT INTO public.crm_snapshot(id,version,data) VALUES(1,500,$1)', [data]);
    await client.query('INSERT INTO public.crm_recovery_receipts VALUES($1)', [sha]);
    const app = path.join(dir, 'app'); fs.mkdirSync(app);
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (e.isFile() && e.name.endsWith('.js')) fs.copyFileSync(path.join(root, e.name), path.join(app, e.name));
      if (e.isDirectory() && (e.name === 'public' || e.name.endsWith('-reference'))) fs.cpSync(path.join(root, e.name), path.join(app, e.name), { recursive: true });
    }
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(app, 'node_modules'), 'dir');
    const env = { ...process.env, REPLIT_DEPLOYMENT: '1', CRM_PERSIST: '0', CRM_SNAPSHOT_DATABASE_URL: '', CRM_RECOVERY_APPROVED_SHA256: '', DATABASE_URL: `postgresql://rehearsal@127.0.0.1:${pgPort}/postgres?sslmode=disable`, CRM_EXPECTED_PRODUCTION_HOST: '127.0.0.1', CRM_EXPECTED_PRODUCTION_PORT: String(pgPort), CRM_EXPECTED_PRODUCTION_DATABASE: 'postgres', CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256: sha, CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256: migration.to };
    for (const k of ['SSO_ISSUER', 'SSO_PORTAL_URL', 'SSO_CLIENT_ID', 'SSO_CLIENT_SECRET', 'SSO_REDIRECT_URI', 'SSO_MODE']) delete env[k];
    async function boot() {
      const appPort = await port(); let output = '';
      const child = spawn(process.execPath, [path.join(app, 'start.js')], { cwd: app, env: { ...env, PORT: String(appPort) }, stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(child); child.stdout.on('data', b => output += b); child.stderr.on('data', b => output += b);
      const request = (route, o = {}) => fetch(`http://127.0.0.1:${appPort}${route}`, { ...o, signal: AbortSignal.timeout(5000) });
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) { try { if ((await request('/api/ready')).status === 200) break; } catch {} if (child.exitCode !== null) throw Error('exited: ' + output); await sleep(100); }
      if ((await request('/api/ready')).status !== 200) throw Error('not ready: ' + output);
      const stop = () => new Promise(r => { child.once('exit', r); child.kill('SIGTERM'); });
      return { request, stop, output: () => output };
    }
    const local = () => validateSnapshot(fs.readFileSync(path.join(app, 'crm.db')));
    const unchanged = after => { const old = new Map(before.tables.map(t => [t.name, JSON.stringify(t)])); for (const t of after.tables) if (old.has(t.name)) assert.equal(JSON.stringify(t), old.get(t.name), 'table unchanged: ' + t.name); };

    // 1. First start migrates the working copy only.
    let p = await boot();
    assert.match(p.output(), /schema-migrated/);
    const reader = new (require('better-sqlite3'))(source, { readonly: true });
    const email = reader.prepare("SELECT email,perms FROM app_users WHERE active=1").all().find(u => JSON.parse(u.perms || '{}').trading_performance?.edit)?.email;
    const trading = JSON.parse(reader.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_trading'").get().value);
    const record = trading.find(r => r.no === 'QT-2611_3318_R1') || trading.find(r => r.id && r.no);
    reader.close();
    assert.ok(email, 'an active user with Trading edit access');
    // Reading remarks before any save works (empty list).
    let r = await p.request('/api/trading-record-remarks/trading', { headers: { 'X-User-Email': email } });
    assert.equal(r.status, 200, await r.clone().text());
    // 2. Save a remark: it must persist and upload the new tables.
    r = await p.request('/api/trading-record-remarks/trading/' + encodeURIComponent(record.id), { method: 'PUT', headers: { 'X-User-Email': email, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Rehearsal remark', version: 0 }) });
    assert.equal(r.status, 200, await r.clone().text());
    await p.stop();
    const row = (await client.query('SELECT version,data FROM public.crm_snapshot WHERE id=1')).rows[0];
    assert.ok(BigInt(row.version) > 500n, 'saved to PostgreSQL');
    const uploaded = validateSnapshot(row.data);
    assert.equal(uploaded.schemaSHA256, migration.to);
    // Every original table except the activity log (which records the save) is identical.
    unchanged({ tables: uploaded.tables.filter(t => !['activity_log', 'sqlite_sequence'].includes(t.name)) });
    // 3. Restart: no second migration; the remark is still there.
    p = await boot();
    assert.doesNotMatch(p.output(), /schema-migrat/);
    r = await p.request('/api/trading-record-remarks/trading', { headers: { 'X-User-Email': email } });
    const saved = (await r.json()).remarks.find(x => x.recordId === record.id);
    assert.equal(saved.text, 'Rehearsal remark');
    // SWEC registry is now installed (no "database update required").
    await p.stop();
    const final = local();
    unchanged({ tables: final.tables.filter(t => !['activity_log', 'sqlite_sequence'].includes(t.name)) });
    for (const name of Object.keys(migration.adds)) assert.ok(final.tables.some(t => t.name === name), 'table present: ' + name);
    assert.equal(final.tables.find(t => t.name === 'swec_registry_state').count, 1);
    console.log('REHEARSAL PASSED: migrated', Object.keys(migration.adds).join(', '), '; remark saved and survived restart; all', before.tables.length, 'original tables unchanged (activity log gained the save entry).');
  } finally {
    for (const c of children) if (c.exitCode === null) c.kill('SIGKILL');
    if (client) await client.end().catch(() => {});
    spawnSync('pg_ctl', ['-D', cluster, '-m', 'immediate', '-w', 'stop']);
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(e => { console.error('REHEARSAL FAILED:', e.message); process.exit(1); });

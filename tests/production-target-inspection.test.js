'use strict';
// Read-only destination inspection, against a disposable local PostgreSQL
// cluster and a synthetic SQLite source (no CRM business data involved).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { once } = require('node:events');
const Database = require('better-sqlite3');
const { Client } = require('pg');
const { inspect } = require('../scripts/inspect-production-target');
const { migrateSnapshot } = require('../scripts/migrate-snapshot');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const freePort = async () => { const l = net.createServer().listen(0, '127.0.0.1'); await once(l, 'listening'); const p = l.address().port; await new Promise(r => l.close(r)); return p; };

function syntheticSource(file, marker) {
  const db = new Database(file);
  db.exec(`CREATE TABLE app_users(email TEXT PRIMARY KEY, perms TEXT); CREATE TABLE kv_store(key TEXT PRIMARY KEY, value TEXT, updatedAt TEXT);
    CREATE TABLE tenders(id INTEGER PRIMARY KEY, bbRef TEXT); CREATE TABLE trading_deals(id INTEGER PRIMARY KEY, client TEXT);`);
  db.prepare('INSERT INTO app_users VALUES (?,?)').run('a@example.test', '{}');
  db.prepare('INSERT INTO kv_store VALUES (?,?,?)').run('k', marker, 'x');
  db.pragma('journal_mode = DELETE'); db.close();
  return sha(fs.readFileSync(file));
}

test('destination inspection: refuses unsafe endpoints, requires empty, verifies the committed image read-only', { timeout: 120000 }, async t => {
  if (spawnSync('initdb', ['--version']).status !== 0) return t.skip('PostgreSQL initdb not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-target-'));
  const cluster = path.join(dir, 'pg'), port = await freePort();
  let started = false, su;
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 30000 }); assert.equal(r.status, 0, r.stderr); };
  t.after(async () => { if (su) await su.end(); if (started) run('pg_ctl', ['-D', cluster, '-m', 'immediate', '-w', 'stop']); fs.rmSync(dir, { recursive: true, force: true }); });
  run('initdb', ['-D', cluster, '-U', 'fixture', '--auth=trust', '--no-locale', '-E', 'UTF8']);
  run('pg_ctl', ['-D', cluster, '-l', path.join(dir, 'pg.log'), '-o', `-h 127.0.0.1 -p ${port} -k ${dir}`, '-w', 'start']); started = true;
  su = new Client({ host: '127.0.0.1', port, user: 'fixture', database: 'postgres' }); await su.connect();
  await su.query('CREATE DATABASE lenog_crm_production'); await su.query('CREATE DATABASE occupied');
  { const c = new Client({ host: '127.0.0.1', port, user: 'fixture', database: 'occupied' }); await c.connect(); await c.query('CREATE TABLE unrelated(x int)'); await c.end(); }
  const url = db => `postgresql://fixture@127.0.0.1:${port}/${db}?sslmode=disable`;
  const pins = db => ({ expectedHost: '127.0.0.1', expectedPort: String(port), expectedDatabase: db });

  await t.test('forbidden endpoints are refused before any connection', async () => {
    const helium = await inspect({ phase: 'pre', connectionString: 'postgresql://u:p@helium/heliumdb?sslmode=disable', expectedHost: 'helium', expectedDatabase: 'heliumdb' });
    assert.equal(helium.connected, false); assert.ok(helium.blocking.includes('CRM_DEVELOPMENT_DATABASE_FORBIDDEN'));
    const pooled = await inspect({ phase: 'pre', connectionString: 'postgresql://u:p@ep-x-pooler.example.neon.tech/db', expectedHost: 'ep-x-pooler.example.neon.tech', expectedDatabase: 'db' });
    assert.equal(pooled.connected, false); assert.ok(pooled.blocking.includes('CRM_PRODUCTION_DIRECT_CONNECTION_REQUIRED'));
    const mismatch = await inspect({ phase: 'pre', connectionString: url('lenog_crm_production'), ...pins('other') });
    assert.equal(mismatch.connected, false); assert.ok(mismatch.blocking.includes('CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH'));
    assert.ok(!JSON.stringify([helium, pooled]).includes('u:p@'), 'credentials never printed');
  });

  await t.test('pre: empty, durable loopback target passes; occupied target blocks', async () => {
    const r = await inspect({ phase: 'pre', connectionString: url('lenog_crm_production'), ...pins('lenog_crm_production') });
    assert.deepEqual(r.blocking, []); assert.equal(r.ready, true); assert.equal(r.facts.userRelations, 0); assert.equal(r.facts.fsync, 'on'); assert.equal(r.facts.durabilityMode, 'local-fsync');
    assert.equal(r.facts.clientTLS.loopbackExempt, true); assert.equal(r.facts.readOnlySession, 'on');
    const occupied = await inspect({ phase: 'pre', connectionString: url('occupied'), ...pins('occupied') });
    assert.ok(occupied.blocking.includes('CRM_MIGRATION_TARGET_NOT_EMPTY'));
  });

  await t.test('post: imported image verified exactly; tampering and wrong approval detected; inspection never writes', async () => {
    const source = path.join(dir, 'approved.sqlite'), approved = syntheticSource(source, 'v1');
    const imported = await migrateSnapshot({ source, output: path.join(dir, 'import.json'), execute: true, approvedSHA256: approved, connectionString: url('lenog_crm_production'), ...pins('lenog_crm_production') });
    assert.equal(imported.status, 'IMPORTED');
    const ok = await inspect({ phase: 'post', connectionString: url('lenog_crm_production'), ...pins('lenog_crm_production'), source, approvedSHA256: approved });
    assert.deepEqual(ok.blocking, []); assert.equal(ok.facts.snapshotVersion, '1'); assert.deepEqual(ok.facts.tableDifferences, []); assert.equal(ok.facts.committedSHA256, approved);
    assert.ok((await inspect({ phase: 'post', connectionString: url('lenog_crm_production'), ...pins('lenog_crm_production'), source, approvedSHA256: '0'.repeat(64) })).blocking.includes('CRM_TARGET_RECEIPT_MISSING'));
    const c = new Client({ host: '127.0.0.1', port, user: 'fixture', database: 'lenog_crm_production' }); await c.connect();
    const before = sha((await c.query('SELECT data FROM public.crm_snapshot')).rows[0].data);
    const other = path.join(dir, 'other.sqlite'); syntheticSource(other, 'tampered');
    await c.query('UPDATE public.crm_snapshot SET data=$1', [fs.readFileSync(other)]); // simulate a wrong image at version 1
    const tampered = await inspect({ phase: 'post', connectionString: url('lenog_crm_production'), ...pins('lenog_crm_production'), source, approvedSHA256: approved });
    assert.ok(tampered.blocking.includes('CRM_SNAPSHOT_CHECKSUM_MISMATCH')); assert.ok(tampered.blocking.includes('CRM_TARGET_ROWS_DIFFER_FROM_SOURCE'));
    assert.deepEqual(tampered.facts.tableDifferences.map(d => d.table), ['kv_store']);
    await c.query('UPDATE public.crm_snapshot SET data=$1', [fs.readFileSync(source)]);
    assert.equal(sha((await c.query('SELECT data FROM public.crm_snapshot')).rows[0].data), before);
    await inspect({ phase: 'post', connectionString: url('lenog_crm_production'), ...pins('lenog_crm_production'), source, approvedSHA256: approved });
    assert.equal(sha((await c.query('SELECT data FROM public.crm_snapshot')).rows[0].data), before, 'inspection does not modify the target');
    await c.end();
  });
});

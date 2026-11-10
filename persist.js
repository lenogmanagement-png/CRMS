'use strict';
// SQLite is the application database. PostgreSQL holds its authoritative durable
// snapshot. Missing snapshots remain blocked unless the owner explicitly approves
// the exact frozen recovery artifact for a new, empty production database.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { configuration, safeError } = require('./persistence-config');
const config = configuration();
const enabled = config.required;
const LOCK_KEY = 726541;
let pool, db, restored = false, version = 0n, baseline = 0;
let queue = Promise.resolve();
let state = { required: enabled, healthy: !enabled, status: enabled ? 'starting' : 'disabled', code: null, version: null };
const subscribers = new Set();

function status() { return { ...state }; }
function onStatus(callback) { subscribers.add(callback); callback(status()); return () => subscribers.delete(callback); }
function update(healthy, phase, error) {
  const next = { required: enabled, healthy, status: phase, code: error ? safeError(error).code : null, version: restored ? String(version) : null };
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  console.log('persist:', JSON.stringify({ event: phase, ...next }));
  for (const callback of subscribers) callback(status());
}
function fault(code) { return Object.assign(new Error(code), { code }); }
function serial(fn) {
  const result = queue.then(fn);
  queue = result.catch(() => {});
  return result;
}
async function guarded(fn) {
  try { return await fn(); }
  catch (error) { update(false, 'unavailable', error); throw error; }
}
function getPool() {
  if (!config.valid) throw fault(config.connectionString ? 'CRM_DATABASE_URL_INVALID' : 'CRM_DATABASE_URL_MISSING');
  if (config.production && config.host === 'helium') throw fault('CRM_DEVELOPMENT_DATABASE_FORBIDDEN');
  if (!pool) {
    console.log('persist:', JSON.stringify({ event: 'connecting', provider: config.provider, host: config.host, source: config.source }));
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: config.connectionString, max: 5, connectionTimeoutMillis: 5000, statement_timeout: 5000, query_timeout: 6000, options: '-c lock_timeout=4000' });
    pool.on('error', error => update(false, 'connection-error', error));
  }
  return pool;
}
function parseVersion(value) {
  if (!/^[1-9][0-9]*$/.test(String(value))) throw fault('CRM_SNAPSHOT_VERSION_INVALID');
  return BigInt(value);
}
function validate(data) {
  if (!Buffer.isBuffer(data) || data.subarray(0, 16).toString() !== 'SQLite format 3\0') throw fault('CRM_SNAPSHOT_INVALID');
  let snapshot;
  try {
    const Database = require('better-sqlite3');
    snapshot = new Database(data, { readonly: true });
    if (snapshot.pragma('integrity_check', { simple: true }) !== 'ok') throw fault('CRM_SNAPSHOT_INVALID');
    const tables = new Set(snapshot.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
    if (!['app_users', 'kv_store', 'tenders', 'trading_deals'].every(t => tables.has(t))) throw fault('CRM_SNAPSHOT_SCHEMA_INVALID');
    if (!snapshot.prepare('SELECT 1 FROM app_users LIMIT 1').get() || !snapshot.prepare('SELECT 1 FROM kv_store LIMIT 1').get()) throw fault('CRM_SNAPSHOT_EMPTY');
  } catch (error) {
    throw fault(error.code?.startsWith('CRM_') ? error.code : 'CRM_SNAPSHOT_INVALID');
  } finally { if (snapshot) snapshot.close(); }
}
const totalChanges = () => db.prepare('SELECT total_changes() AS n').get().n;
const dirty = () => totalChanges() !== baseline;

async function remote(client, withData = false) {
  const { rows } = await client.query(`SELECT version${withData ? ', data' : ''} FROM public.crm_snapshot WHERE id = 1`);
  if (rows.length !== 1) throw fault('CRM_SNAPSHOT_MISSING');
  return { ...rows[0], version: parseVersion(rows[0].version) };
}

// Validate first, preserve a consistent SQLite backup including committed WAL,
// then atomically replace only the disposable local working copy.
async function restore(dbPath) {
  if (!enabled) return;
  return guarded(async () => {
    let row;
    try { row = await remote(getPool(), true); }
    catch (error) {
      if (!config.recoveryApproval || !['42P01', 'CRM_SNAPSHOT_MISSING'].includes(error.code)) throw error;
      const { initializeApprovedSnapshot } = require('./snapshot-recovery');
      const initialized = await initializeApprovedSnapshot(getPool(), { approval: config.recoveryApproval, validate, host: config.host });
      if (initialized) console.log('persist:', JSON.stringify({ event: 'approved-recovery-initialized', version: '1' }));
      row = await remote(getPool(), true);
    }
    console.log('persist:', JSON.stringify({ event: 'connected', provider: config.provider, host: config.host }));
    validate(row.data);
    const folder = fs.mkdtempSync(path.join(path.dirname(dbPath), 'crm-before-restore-'));
    const staged = path.join(folder, 'incoming.db');
    fs.writeFileSync(staged, row.data, { mode: 0o600, flag: 'wx' });
    if (fs.existsSync(dbPath)) {
      const Database = require('better-sqlite3');
      const original = new Database(dbPath, { readonly: true, fileMustExist: true });
      try { await original.backup(path.join(folder, 'crm.db')); }
      finally { original.close(); }
    }
    for (const suffix of ['-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
    fs.renameSync(staged, dbPath);
    version = row.version;
    restored = true;
    update(false, 'restored');
    console.log('persist:', JSON.stringify({ event: 'snapshot-restored', version: String(version), bytes: row.data.length, localBackup: path.basename(folder) }));
  });
}

function load(data) {
  validate(data);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-snapshot-'));
  const tmp = path.join(folder, 'snapshot.db');
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  const fk = db.pragma('foreign_keys', { simple: true });
  let attached = false;
  try {
    db.pragma('foreign_keys = OFF');
    db.prepare('ATTACH DATABASE ? AS snap').run(tmp);
    attached = true;
    const tables = schema => db.prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_stat%'`).all().map(r => r.name);
    const quote = name => '"' + name.replaceAll('"', '""') + '"';
    const columns = (schema, table) => db.prepare(`PRAGMA ${schema}.table_info(${quote(table)})`).all().map(c => c.name);
    const ours = new Set(tables('main'));
    for (const t of tables('snap')) {
      if (!ours.has(t) || columns('snap', t).some(c => !columns('main', t).includes(c))) throw fault('CRM_SNAPSHOT_SCHEMA_NEWER');
    }
    db.transaction(() => {
      for (const t of tables('snap')) {
        const q = quote(t), cols = columns('snap', t).map(quote).join(', ');
        db.exec(`DELETE FROM main.${q}`);
        if (cols) db.exec(`INSERT INTO main.${q} (${cols}) SELECT ${cols} FROM snap.${q}`);
      }
    })();
  } finally {
    if (attached) db.exec('DETACH DATABASE snap');
    db.pragma(`foreign_keys = ${fk ? 'ON' : 'OFF'}`);
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

async function pull(client) {
  const row = await remote(client);
  if (row.version < version) throw fault('CRM_SNAPSHOT_ROLLED_BACK');
  if (row.version === version) return;
  if (dirty()) throw fault('CRM_SNAPSHOT_CONFLICT');
  const next = await remote(client, true);
  load(next.data);
  version = next.version;
  baseline = totalChanges();
  console.log('persist:', JSON.stringify({ event: 'snapshot-pulled', version: String(version) }));
}

async function push(client) {
  if (!restored) throw fault('CRM_SNAPSHOT_NOT_RESTORED');
  const next = version + 1n;
  // Compare-and-swap only. Deleted/changed authoritative rows are never seeded.
  const result = await client.query('UPDATE public.crm_snapshot SET version=$1, data=$2, updated_at=now() WHERE id=1 AND version=$3 RETURNING version', [String(next), db.serialize(), String(version)]);
  if (result.rowCount !== 1) throw fault('CRM_SNAPSHOT_CONFLICT');
  version = next;
  baseline = totalChanges();
  update(true, 'ready');
}

async function locked(fn) {
  const client = await getPool().connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    try { return await fn(client); }
    finally { await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]); }
  } finally { client.release(); }
}

async function attach(database) {
  db = database;
  if (!enabled) return;
  return serial(() => guarded(async () => {
    if (!restored) throw fault('CRM_SNAPSHOT_NOT_RESTORED');
    baseline = 0; // startup migrations are pending changes, not a saved baseline
    await locked(async client => {
      await pull(client);
      await push(client);
    });
  }));
}

// Serialize local API work as well as taking the existing cross-instance lock.
// A pull cannot replace an in-flight edit. A failed flush blocks later requests
// until pending changes can be saved without overwriting a newer snapshot.
function middleware(req, res, next) {
  if (!enabled) return next();
  let finish, endArgs;
  const originalEnd = res.end;
  const deferEnd = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  const done = new Promise(resolve => { finish = resolve; });
  res.once('close', finish);
  // Do not acknowledge a completed mutation until its snapshot is durable.
  // Streamed responses can send headers/chunks early, but are aborted on a
  // failed flush rather than ending successfully with unsaved changes.
  if (deferEnd) res.end = function (...args) {
    if (!endArgs) endArgs = args;
    finish();
    return res;
  };
  serial(() => guarded(() => locked(async client => {
    if (!restored) throw fault('CRM_SNAPSHOT_NOT_RESTORED');
    await pull(client);
    if (dirty()) await push(client);
    if (res.destroyed) return;
    next();
    await done;
    if (dirty()) await push(client);
    if (deferEnd) {
      res.end = originalEnd;
      if (endArgs && !res.destroyed) originalEnd.apply(res, endArgs);
    }
    update(true, 'ready');
  }))).catch(error => {
    console.error('persist:', JSON.stringify({ event: 'request-failed', ...safeError(error) }));
    res.end = originalEnd;
    if (!res.headersSent && !res.destroyed) {
      for (const header of ['Content-Length', 'Content-Type', 'Content-Encoding', 'Content-Disposition', 'ETag']) res.removeHeader(header);
      res.status(503).json({ error: 'Required CRM persistence is unavailable', code: safeError(error).code });
    } else if (!res.writableEnded) res.destroy();
  });
}

async function save() {
  if (!enabled) return;
  return serial(() => guarded(() => locked(async client => {
    if (!restored || !db) throw fault('CRM_SNAPSHOT_NOT_RESTORED');
    const row = await remote(client);
    if (row.version !== version) {
      if (dirty()) throw fault('CRM_SNAPSHOT_CONFLICT');
      await pull(client);
    }
    if (dirty()) await push(client);
    update(true, 'ready');
  })));
}

// Bounded background probe; retries pending flushes only with version checks.
async function check() {
  if (enabled) await save();
  return status();
}
async function close() {
  try { if (db && restored) await save(); }
  finally { if (pool) await pool.end(); }
}

module.exports = { enabled, restore, attach, middleware, save, check, close, status, onStatus, safeError };

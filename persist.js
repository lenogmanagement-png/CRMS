'use strict';
// SQLite is the application database. PostgreSQL holds its authoritative durable
// snapshot. Production never initializes missing snapshots. Development/offline
// recovery requires approval of the exact frozen artifact and an empty target.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { configuration, connectionStatus, safeError, assertProductionConnection, assessDurability, assessTransport, DURABILITY_SQL } = require('./persistence-config');
const { digest, decodeSnapshot, inspectDatabase, validateSnapshot } = require('./snapshot-validation');
const schemaMigrations = require('./schema-migrations');
const { promisify } = require('node:util');
const gzip = promisify(require('node:zlib').gzip);
const config = configuration();
const enabled = config.required;
// Off by default. Every release that can read gzip snapshots must be live (and
// any rollback target must be one of them) before this is turned on.
const compressSnapshots = process.env.CRM_SNAPSHOT_COMPRESSION === 'gzip';
const LOCK_KEY = 726541;
const WRITER_LOCK_KEY = 726542;
let pool, db, restored = false, version = 0n, baseline = 0;
let restoredManifest;
let writer, writerPID, writerLost = false;
let queue = Promise.resolve();
let state = { required: enabled, healthy: !enabled, status: enabled ? 'starting' : 'disabled', code: null, version: null };
const subscribers = new Set();

function status() { return { ...state, connection: connectionStatus(config) }; }
function onStatus(callback) { subscribers.add(callback); callback(status()); return () => subscribers.delete(callback); }
function update(healthy, phase, error) {
  if (writerLost) { healthy = false; phase = 'fenced'; error = fault('CRM_PRODUCTION_LEASE_LOST'); }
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
  assertProductionConnection(config);
  if (!config.valid) throw fault(config.connectionString ? 'CRM_DATABASE_URL_INVALID' : 'CRM_DATABASE_URL_MISSING');
  if (!pool) {
    console.log('persist:', JSON.stringify({ event: 'connecting', provider: config.provider, host: config.host, source: config.source }));
    const { Pool } = require('pg');
    // TCP keepalive stops idle network paths (Neon proxy, NAT) from silently
    // dropping the long-lived writer session that holds the production lease.
    pool = new Pool({ connectionString: config.connectionString, max: 5, keepAlive: true, keepAliveInitialDelayMillis: 10000, connectionTimeoutMillis: 5000, statement_timeout: 5000, query_timeout: 6000, options: '-c lock_timeout=4000' });
    pool.on('error', error => update(false, 'connection-error', error));
  }
  return pool;
}
function parseVersion(value) {
  if (!/^[1-9][0-9]*$/.test(String(value))) throw fault('CRM_SNAPSHOT_VERSION_INVALID');
  return BigInt(value);
}
function validate(data) {
  const result = validateSnapshot(data);
  if (config.production && !schemaMigrations.acceptedSchemas(config.expectedSchema).has(result.schemaSHA256)) throw fault('CRM_SNAPSHOT_SCHEMA_IDENTITY_MISMATCH');
  return result;
}
const totalChanges = () => db.prepare('SELECT total_changes() AS n').get().n;
const dirty = () => totalChanges() !== baseline;

async function remote(client, withData = false) {
  if (config.production) {
    try {
      const identity = await client.query("SELECT current_database() AS name, pg_backend_pid() AS backend_pid, current_setting('fsync') AS fsync, current_setting('synchronous_commit') AS synchronous_commit, EXISTS(SELECT 1 FROM public.crm_recovery_receipts WHERE snapshot_sha256=$1) AS approved", [config.expectedReceipt]);
      if (writer && identity.rows[0]?.backend_pid !== writerPID) { writerLost = true; throw fault('CRM_PRODUCTION_LEASE_LOST'); }
      if (identity.rows[0]?.name !== config.expectedDatabase || !identity.rows[0]?.approved) throw fault('CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH');
      if (!assessDurability((await client.query(DURABILITY_SQL)).rows[0], config.host).ok) throw fault('CRM_DATABASE_DURABILITY_UNVERIFIED');
      const transport = assessTransport(client, config.host);
      if (!transport.ok) throw fault(transport.code);
    } catch (error) {
      throw fault(error.code?.startsWith('CRM_') ? error.code : 'CRM_PRODUCTION_DATABASE_UNVERIFIED');
    }
  }
  const { rows } = await client.query(`SELECT version${withData ? ', data' : ''} FROM public.crm_snapshot WHERE id = 1`);
  if (rows.length !== 1) throw fault('CRM_SNAPSHOT_MISSING');
  const result = { ...rows[0], version: parseVersion(rows[0].version) };
  if (withData) result.data = decodeSnapshot(result.data);
  if (config.production && withData && result.version === 1n && digest(result.data) !== config.expectedReceipt) throw fault('CRM_SNAPSHOT_CHECKSUM_MISMATCH');
  return result;
}

// One production writer per durable database. All production snapshot reads and
// writes use this exact session: losing its lease also makes writes impossible.
// A fenced process requires a fresh restore/restart, never a silent lease retry.
async function claimWriter() {
  if (!config.production) return getPool();
  if (writerLost) throw fault('CRM_PRODUCTION_LEASE_LOST');
  if (writer) return writer;
  const client = await getPool().connect();
  client.on('error', () => {
    if (writer === client) {
      writerLost = true;
      update(false, 'fenced', fault('CRM_PRODUCTION_LEASE_LOST'));
    }
  });
  try {
    await client.query("SET synchronous_commit=on; SET application_name='lenog-crm-writer'");
    await remote(client); // Verify identity/durability before acquiring ownership.
    const result = await client.query('SELECT pg_try_advisory_lock($1) AS acquired,pg_backend_pid() AS pid', [WRITER_LOCK_KEY]);
    if (!result.rows[0].acquired) throw fault('CRM_PRODUCTION_INSTANCE_ALREADY_ACTIVE');
    writer = client;
    writerPID = result.rows[0].pid;
    return client;
  } catch (error) { client.release(true); throw error; }
}

// Validate first, preserve a consistent SQLite backup including committed WAL,
// then atomically replace only the disposable local working copy.
async function restore(dbPath) {
  if (!enabled) return;
  console.log('persist:', JSON.stringify({ event: 'configuration', ...connectionStatus(config) }));
  return guarded(async () => {
    let row;
    try { row = await remote(await claimWriter(), true); }
    catch (error) {
      if (config.production || !config.recoveryApproval || !['42P01', 'CRM_SNAPSHOT_MISSING'].includes(error.code)) throw error;
      const { initializeApprovedSnapshot } = require('./snapshot-recovery');
      const initialized = await initializeApprovedSnapshot(getPool(), { approval: config.recoveryApproval, validate, host: config.host });
      if (initialized) console.log('persist:', JSON.stringify({ event: 'approved-recovery-initialized', version: '1' }));
      row = await remote(getPool(), true);
    }
    console.log('persist:', JSON.stringify({ event: 'connected', provider: config.provider, host: config.host }));
    const { sha256, ...manifest } = validate(row.data);
    restoredManifest = manifest;
    const folder = fs.mkdtempSync(path.join(path.dirname(dbPath), 'crm-before-restore-'));
    const staged = path.join(folder, 'incoming.db');
    fs.writeFileSync(staged, row.data, { mode: 0o600, flag: 'wx' });
    if (digest(fs.readFileSync(staged)) !== sha256) throw fault('CRM_SNAPSHOT_CHECKSUM_MISMATCH');
    // A planned schema migration only adds empty tables to the working copy. The
    // next saved change uploads them; until then a restart simply repeats it.
    const migration = config.production && schemaMigrations.pending(manifest.schemaSHA256, config.expectedSchema);
    if (migration) {
      try {
        restoredManifest = schemaMigrations.migrateFile(staged, migration, manifest);
        console.log('persist:', JSON.stringify({ event: 'schema-migrated', migration: migration.id }));
      } catch (error) {
        console.error('persist:', JSON.stringify({ event: 'schema-migration-skipped', migration: migration.id, ...safeError(error) }));
      }
    }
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
  if (config.production && (writerLost || client !== writer)) throw fault('CRM_PRODUCTION_LEASE_LOST');
  const next = version + 1n;
  const changes = totalChanges();
  // Level 1 gzip: about 6x smaller for roughly 50 ms per 12 MB, off the event loop.
  const image = compressSnapshots ? await gzip(db.serialize(), { level: 1 }) : db.serialize();
  // A request can commit while the image is compressed; it is then still dirty
  // and the next flush includes it.
  // Compare-and-swap only. Deleted/changed authoritative rows are never seeded.
  const result = await client.query('UPDATE public.crm_snapshot SET version=$1, data=$2, updated_at=now() WHERE id=1 AND version=$3' + (config.production ? ' AND pg_backend_pid()=$4' : '') + ' RETURNING version', [String(next), image, String(version), ...(config.production ? [writerPID] : [])]);
  if (result.rowCount !== 1) throw fault('CRM_SNAPSHOT_CONFLICT');
  version = next;
  baseline = changes;
  update(true, 'ready');
}

async function locked(fn) {
  if (config.production && (writerLost || !writer)) throw fault('CRM_PRODUCTION_LEASE_LOST');
  const client = config.production ? writer : await getPool().connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    try { return await fn(client); }
    finally { await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]); }
  } finally { if (!config.production) client.release(); }
}

async function attach(database) {
  db = database;
  if (!enabled) return;
  return serial(() => guarded(async () => {
    if (!restored) throw fault('CRM_SNAPSHOT_NOT_RESTORED');
    if (config.production && JSON.stringify(inspectDatabase(db)) !== JSON.stringify(restoredManifest)) throw fault('CRM_STARTUP_DATA_MUTATION');
    baseline = config.production ? totalChanges() : 0;
    await locked(async client => {
      await pull(client);
      if (!config.production) await push(client);
      else update(true, 'ready');
    });
  }));
}

// Serialize local API work as well as taking the existing cross-instance lock.
// A pull cannot replace an in-flight edit. A failed flush blocks later requests
// until pending changes can be saved without overwriting a newer snapshot.
function middleware(req, res, next) {
  if (!enabled) return next();
  // Production holds the single-writer lease, so no other process can change the
  // snapshot: a per-request pull only repeats the identity and version checks,
  // costing several PostgreSQL round trips and queueing every read behind every
  // other request. Plain reads therefore use local SQLite directly. The 2-second
  // health probe keeps verifying the lease, and a lost lease or failed flush
  // still makes the public listener answer 503. Sign-in routes stay serialized
  // because some GETs there record sessions and replay protection.
  if (config.production && restored && db && !writerLost && ['GET', 'HEAD'].includes(req.method) && !req.path.startsWith('/auth/')) {
    // A read that unexpectedly wrote is flushed right away instead of waiting for the probe.
    res.once('finish', () => { if (dirty()) save().catch(() => {}); });
    return next();
  }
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
  try {
    if (db && restored) {
      if (writerLost) { if (dirty()) throw fault('CRM_PRODUCTION_LEASE_LOST'); }
      else await save();
    }
  } finally {
    // Destroying the writer session releases the lifetime advisory lock even if
    // PostgreSQL disconnected; never return it to the ordinary connection pool.
    if (writer) { writer.release(true); writer = null; }
    if (pool) await pool.end();
  }
}

module.exports = { enabled, restore, attach, middleware, save, check, close, status, onStatus, safeError };

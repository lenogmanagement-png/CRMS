'use strict';
// Metadata only. Never import server.js/start.js/persist.js or call restore().
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { configuration, safeError } = require('../persistence-config');
const { decodeSnapshot } = require('../snapshot-validation');
const excluded = new Set(['node_modules', '.git', '.local', '.config', '.cache', '.agents']);
const quote = value => '"' + value.replaceAll('"', '""') + '"';
const emit = value => console.log(JSON.stringify(value));
function inspect(db) {
  db.pragma('query_only = ON');
  db.exec('BEGIN');
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
    const schema = db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
    const counts = {}, timestamps = {}, collections = {};
    for (const table of tables) {
      counts[table] = db.prepare(`SELECT count(*) AS n FROM ${quote(table)}`).get().n;
      const cols = db.prepare(`PRAGMA table_info(${quote(table)})`).all().map(c => c.name);
      for (const col of ['updatedAt', 'updated_at', 'createdAt', 'created_at']) {
        if (cols.includes(col)) timestamps[table + '.' + col] = db.prepare(`SELECT max(${quote(col)}) AS latest FROM ${quote(table)}`).get().latest;
      }
    }
    if (tables.includes('kv_store')) {
      for (const { key, value } of db.prepare('SELECT key,value FROM kv_store').all()) {
        // Limit output to known collection names, never arbitrary stored keys.
        if (!/^lenog_[a-z0-9_]+$/.test(key)) continue;
        try { const data = JSON.parse(value); if (Array.isArray(data)) collections[key] = data.length; } catch {}
      }
    }
    return { integrity: db.pragma('integrity_check'), userVersion: db.pragma('user_version', { simple: true }), schemaVersion: db.pragma('schema_version', { simple: true }), schemaSHA256: crypto.createHash('sha256').update(JSON.stringify(schema)).digest('hex'), counts, timestamps, collections };
  } finally { db.exec('ROLLBACK'); }
}
function walk(root) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) { if (!excluded.has(entry.name)) walk(file); continue; }
    if (!/\.(?:db|sqlite|sqlite3)(?:-wal|-shm)?$|\.(?:dump|backup)$/.test(entry.name)) continue;
    const stat = fs.statSync(file), metadata = { file, bytes: stat.size, modifiedUTC: stat.mtime.toISOString() };
    if (/\.(db|sqlite|sqlite3)$/.test(entry.name)) {
      let db;
      try { db = new Database(file, { readonly: true, fileMustExist: true }); Object.assign(metadata, inspect(db)); }
      catch (error) { metadata.error = safeError(error); }
      finally { if (db) db.close(); }
    }
    emit(metadata);
  }
}
(async () => {
  const roots = process.argv.slice(2).filter(arg => arg !== '--postgres');
  for (const root of roots.length ? roots : [path.resolve(__dirname, '..')]) walk(path.resolve(root));
  if (!process.argv.includes('--postgres')) return;
  const config = configuration();
  emit({ postgres: { source: config.source, host: config.host, provider: config.provider } });
  if (!config.valid) { emit({ error: { code: 'CRM_DATABASE_URL_INVALID' } }); process.exitCode = 1; return; }
  const { Client } = require('pg');
  const client = new Client({ connectionString: config.connectionString, connectionTimeoutMillis: 5000, statement_timeout: 5000, options: '-c default_transaction_read_only=on' });
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    emit({ database: (await client.query("SELECT current_database() AS name,current_setting('server_version') AS version,current_setting('transaction_read_only') AS read_only")).rows[0] });
    const table = (await client.query("SELECT to_regclass('public.crm_snapshot')::text AS name")).rows[0].name;
    if (!table) emit({ snapshot: 'missing-table' });
    else {
      const rows = (await client.query('SELECT id,version,updated_at,data FROM public.crm_snapshot ORDER BY id')).rows;
      if (!rows.length) emit({ snapshot: 'missing-row' });
      for (const row of rows) {
        let db, folder;
        const metadata = { snapshotID: row.id, snapshotVersion: row.version, updatedUTC: row.updated_at, bytes: row.data?.length };
        try {
          folder = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-audit-image-'));
          const file = path.join(folder, 'snapshot.db');
          fs.writeFileSync(file, decodeSnapshot(row.data), { mode: 0o600, flag: 'wx' });
          db = new Database(file, { readonly: true, fileMustExist: true }); Object.assign(metadata, inspect(db));
        }
        catch (error) { metadata.error = safeError(error); }
        finally { try { if (db) db.close(); } finally { if (folder) fs.rmSync(folder, {recursive:true,force:true}); } }
        emit(metadata);
      }
    }
    await client.query('ROLLBACK');
  } catch (error) { emit({ error: safeError(error) }); process.exitCode = 1; }
  finally { await client.end(); }
})().catch(error => { emit({ error: safeError(error) }); process.exitCode = 1; });

'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const Database = require('better-sqlite3');
const fault = code => Object.assign(new Error(code), { code });
const digest = data => createHash('sha256').update(data).digest('hex');
// Snapshots written with CRM_SNAPSHOT_COMPRESSION=gzip are gzip-compressed
// SQLite images. Raw images start with "SQLite format 3", never 0x1f 0x8b, so
// both formats decode unambiguously; the approved version 1 import stays raw.
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);
const MAX_SNAPSHOT_BYTES = 1024 * 1024 * 1024;
function decodeSnapshot(data) {
  if (!Buffer.isBuffer(data) || !data.subarray(0, 2).equals(GZIP_MAGIC)) return data;
  try { return require('node:zlib').gunzipSync(data, { maxOutputLength: MAX_SNAPSHOT_BYTES }); }
  catch { throw fault('CRM_SNAPSHOT_INVALID'); }
}
const encode = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? { integer: String(v) } : v);
const quote = value => '"' + value.replaceAll('"', '""') + '"';

// Metadata/fingerprints only. Never return record values, names or credentials.
function inspectDatabase(db) {
  if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw fault('CRM_SNAPSHOT_INVALID');
  if (db.pragma('foreign_key_check').length) throw fault('CRM_SNAPSHOT_FOREIGN_KEYS_INVALID');
  const schema = db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({ name }) => {
    const rows = db.prepare(`SELECT * FROM ${quote(name)}`).safeIntegers().raw().all();
    return { name, count: rows.length, rowsSHA256: digest(rows.map(row => digest(encode(row))).sort().join('\n')) };
  });
  if (!['app_users', 'kv_store', 'tenders', 'trading_deals'].every(name => tables.some(t => t.name === name))) throw fault('CRM_SNAPSHOT_SCHEMA_INVALID');
  if (!tables.find(t => t.name === 'app_users').count || !tables.find(t => t.name === 'kv_store').count) throw fault('CRM_SNAPSHOT_EMPTY');
  return { schemaSHA256: digest(encode(schema)), tables };
}

function validateSnapshot(data, { expectedSHA256, expectedManifest } = {}) {
  if (!Buffer.isBuffer(data) || data.subarray(0, 16).toString() !== 'SQLite format 3\0') throw fault('CRM_SNAPSHOT_INVALID');
  const sha256 = digest(data);
  if (expectedSHA256 && sha256 !== expectedSHA256) throw fault('CRM_SNAPSHOT_CHECKSUM_MISMATCH');
  // WAL-mode serialized images cannot reliably be deserialized into :memory:.
  // Validate an isolated, private file; never change journal header bytes.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-validate-'));
  let db;
  try {
    const file = path.join(folder, 'snapshot.db');
    fs.writeFileSync(file, data, { mode: 0o600, flag: 'wx' });
    db = new Database(file, { readonly: true, fileMustExist: true });
    db.pragma('query_only = ON');
    db.exec('BEGIN');
    const manifest = inspectDatabase(db);
    if (expectedManifest && encode(manifest) !== encode(expectedManifest)) throw fault('CRM_SNAPSHOT_MANIFEST_MISMATCH');
    if (digest(fs.readFileSync(file)) !== sha256) throw fault('CRM_SNAPSHOT_CHECKSUM_MISMATCH');
    return { sha256, ...manifest };
  } catch (error) {
    throw fault(error.code?.startsWith('CRM_') ? error.code : 'CRM_SNAPSHOT_INVALID');
  } finally {
    try { if (db) db.close(); }
    finally { fs.rmSync(folder, { recursive: true, force: true }); }
  }
}
module.exports = { digest, decodeSnapshot, inspectDatabase, validateSnapshot };

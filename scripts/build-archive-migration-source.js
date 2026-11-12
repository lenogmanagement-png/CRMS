'use strict';
// Build a migration source that preserves historical records AS ARCHIVES.
//
// Copies a frozen base CRM image to a NEW file and adds one read-only archive
// table, crm_historical_archive. Historical opportunities, the OPP-021 draft
// and equipment-rate archive rows are stored there with their original
// identifiers, statuses and values (BLOBs byte-for-byte). Nothing is added to
// live CRM collections or tables, so no archived record becomes active.
// Every base table is verified unchanged. Inputs are opened read-only; the
// output must not exist. No PostgreSQL connection is opened.
//
// node scripts/build-archive-migration-source.js \
//   --base frozen.sqlite --opportunities archive.db --equipment equipment.sqlite \
//   --draft OPP-021-preserved.json --output new-source.sqlite
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const fault = code => Object.assign(new Error(code), { code });
const EQUIPMENT_TABLES = ['equipment_rate_imports', 'equipment_rate_items', 'equipment_rate_versions'];

function tableHashes(db) {
  return Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()
    .map(({ name }) => [name, sha(JSON.stringify(db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}" ORDER BY rowid`).all(), (_, v) => (v && v.type === 'Buffer' ? v : v)))]));
}
// JSON for a row; BLOBs are referenced by hash and stored separately in record_blob.
function encodeRow(row) {
  let blob = null;
  const json = {};
  for (const [k, v] of Object.entries(row)) {
    if (Buffer.isBuffer(v)) { if (blob) throw fault('CRM_ARCHIVE_MULTIPLE_BLOBS'); blob = v; json[k] = { blobSHA256: sha(v), bytes: v.length }; }
    else json[k] = v;
  }
  return { json: JSON.stringify(json), blob };
}

async function build({ base, opportunities, equipment, draft, output }) {
  for (const f of [base, opportunities, equipment, draft]) if (!f || !fs.existsSync(f)) throw fault('CRM_ARCHIVE_INPUT_MISSING');
  if (!output || fs.existsSync(output) || fs.existsSync(output + '.manifest.json')) throw fault('CRM_ARCHIVE_OUTPUT_EXISTS');
  const live = path.resolve(__dirname, '../crm.db');
  if (path.resolve(output) === live || path.resolve(base) === live) throw fault('CRM_ARCHIVE_LIVE_DATABASE_REFUSED');
  if (fs.existsSync(base + '-wal') && fs.statSync(base + '-wal').size) throw fault('CRM_ARCHIVE_BASE_NOT_FROZEN');

  const inputs = Object.fromEntries(Object.entries({ base, opportunities, equipment, draft }).map(([k, f]) => [k, { file: path.resolve(f), sha256: sha(fs.readFileSync(f)) }]));
  const src = new Database(base, { readonly: true, fileMustExist: true });
  const baseHashes = tableHashes(src);
  const baseOpps = JSON.parse(src.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_opps'").get()?.value || '[]');
  await src.backup(output);
  src.close();

  const db = new Database(output);
  db.pragma('journal_mode = DELETE');
  const archivedAt = new Date().toISOString();
  db.exec(`CREATE TABLE crm_historical_archive (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    kind          TEXT NOT NULL,
    record_id     TEXT NOT NULL,
    record_status TEXT,
    source_table  TEXT NOT NULL,
    source_file   TEXT NOT NULL,
    source_sha256 TEXT NOT NULL,
    record_json   TEXT NOT NULL,
    record_sha256 TEXT NOT NULL,
    record_blob   BLOB,
    archived_at   TEXT NOT NULL,
    note          TEXT NOT NULL,
    UNIQUE (kind, source_table, record_id)
  )`);
  const insert = db.prepare('INSERT INTO crm_historical_archive (kind, record_id, record_status, source_table, source_file, source_sha256, record_json, record_sha256, record_blob, archived_at, note) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  const counts = {};
  const add = (kind, id, status, table, input, row, note) => {
    const { json, blob } = encodeRow(row);
    insert.run(kind, String(id), status == null ? null : String(status), table, path.basename(input.file), input.sha256, json, sha(json), blob, archivedAt, note);
    counts[kind] = (counts[kind] || 0) + 1;
  };

  db.transaction(() => {
    const arch = new Database(opportunities, { readonly: true, fileMustExist: true });
    const opps = JSON.parse(arch.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_opps'").get()?.value || '[]');
    arch.close();
    const present = new Set(baseOpps.map(o => String(o.id)));
    for (const o of opps) if (!present.has(String(o.id)))
      add('opportunity', o.id, o.st, 'kv_store:lenog_crm_opps', inputs.opportunities, o, 'Historical opportunity, archived; status as recorded; not an active opportunity');

    const d = JSON.parse(fs.readFileSync(draft, 'utf8'));
    add('opportunity-draft', 'OPP-021', d.status || 'draft', 'preserved-draft', inputs.draft, d, 'Preserved unapproved draft; not a committed opportunity');

    const eq = new Database(equipment, { readonly: true, fileMustExist: true });
    for (const table of EQUIPMENT_TABLES)
      for (const row of eq.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all())
        add('equipment-rate:' + table.replace('equipment_rate_', ''), row.id, null, table, inputs.equipment, row, 'Historical equipment-rate archive; not loaded into live rate tables');
    eq.close();
  })();

  // Verification: archive integrity, all base tables untouched, blobs exact.
  if (db.pragma('integrity_check', { simple: true }) !== 'ok' || db.pragma('foreign_key_check').length) throw fault('CRM_ARCHIVE_INTEGRITY_FAILED');
  const after = tableHashes(db);
  const changed = Object.keys(baseHashes).filter(t => t !== 'sqlite_sequence' && after[t] !== baseHashes[t]);
  if (changed.length) throw fault('CRM_ARCHIVE_BASE_TABLE_CHANGED');
  for (const r of db.prepare('SELECT record_json, record_sha256, record_blob FROM crm_historical_archive').all()) {
    if (sha(r.record_json) !== r.record_sha256) throw fault('CRM_ARCHIVE_ROW_HASH_MISMATCH');
    const j = JSON.parse(r.record_json);
    for (const v of Object.values(j)) if (v && v.blobSHA256 && (!r.record_blob || sha(r.record_blob) !== v.blobSHA256)) throw fault('CRM_ARCHIVE_BLOB_MISMATCH');
  }
  db.close();
  const manifest = { createdUTC: archivedAt, status: 'BUILT — REQUIRES APPROVAL BEFORE MIGRATION', inputs, output: path.resolve(output),
    outputSHA256: sha(fs.readFileSync(output)), archivedRecords: counts, baseTablesUnchanged: Object.keys(baseHashes).filter(t => t !== 'sqlite_sequence').length,
    excluded: { approvedDummyProposalDeletions: 'PRO-2025-029/035/039/043/047 were approved for removal on 2026-11-12 and are not re-added (pre-removal backup retained)',
      equipmentActivityLog: 'already present in live activity_log (IDs 38, 42)' } };
  fs.writeFileSync(output + '.manifest.json', JSON.stringify(manifest, null, 1), { flag: 'wx' });
  return manifest;
}

if (require.main === module) {
  const a = process.argv.slice(2), arg = n => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
  build({ base: arg('base'), opportunities: arg('opportunities'), equipment: arg('equipment'), draft: arg('draft'), output: arg('output') })
    .then(m => console.log(JSON.stringify({ status: m.status, outputSHA256: m.outputSHA256, archivedRecords: m.archivedRecords, baseTablesUnchanged: m.baseTablesUnchanged })))
    .catch(e => { console.error('Archive build failed:', e.code || e.message); process.exitCode = 1; });
}
module.exports = { build };

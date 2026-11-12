'use strict';
// Synthetic fixtures only: the archive builder preserves historical records as
// archives without activating them or altering any base table.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { build } = require('../scripts/build-archive-migration-source');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function fixtures(dir) {
  const base = path.join(dir, 'base.sqlite'), opps = path.join(dir, 'opps.db'), eq = path.join(dir, 'eq.sqlite'), draft = path.join(dir, 'draft.json');
  let db = new Database(base);
  db.exec(`CREATE TABLE kv_store(key TEXT PRIMARY KEY, value TEXT NOT NULL, updatedAt TEXT);
    CREATE TABLE app_users(email TEXT PRIMARY KEY, name TEXT, perms TEXT, active INTEGER, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE equipment_rate_items(id TEXT PRIMARY KEY, equipment TEXT);
    CREATE TABLE tenders(id INTEGER PRIMARY KEY, bbRef TEXT);
    CREATE TABLE trading_deals(id INTEGER PRIMARY KEY, client TEXT);`);
  db.prepare('INSERT INTO kv_store VALUES (?,?,?)').run('lenog_crm_opps', JSON.stringify([{ id: 'OPP-022', st: 'New' }]), 'x');
  db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run('a@example.test', 'A', '{"admin":{"view":true,"edit":true}}', 1, 'x', 'x');
  db.close();
  db = new Database(opps);
  db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY, value TEXT NOT NULL, updatedAt TEXT)');
  db.prepare('INSERT INTO kv_store VALUES (?,?,?)').run('lenog_crm_opps', JSON.stringify([{ id: 'OPP-022', st: 'New' }, { id: 'OPP-006', st: 'Tender', v: 12.5 }, { id: 'OPP-011', st: 'Negotiation' }]), 'x');
  db.close();
  db = new Database(eq);
  db.exec(`CREATE TABLE equipment_rate_imports(id TEXT PRIMARY KEY, filename TEXT, workbook_blob BLOB);
    CREATE TABLE equipment_rate_items(id TEXT PRIMARY KEY, equipment TEXT);
    CREATE TABLE equipment_rate_versions(id TEXT PRIMARY KEY, item_id TEXT, rate_minor INTEGER);`);
  db.prepare('INSERT INTO equipment_rate_imports VALUES (?,?,?)').run('imp-1', 'rates.xlsx', crypto.randomBytes(5000));
  db.prepare('INSERT INTO equipment_rate_items VALUES (?,?)').run('item-1', 'Crane');
  db.prepare('INSERT INTO equipment_rate_versions VALUES (?,?,?)').run('ver-1', 'item-1', 123456);
  db.close();
  fs.writeFileSync(draft, JSON.stringify({ status: 'draft', auditEntries: [{ id: 1 }] }));
  return { base, opportunities: opps, equipment: eq, draft };
}
const hashes = file => { const db = new Database(file, { readonly: true }); try { return Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != 'crm_historical_archive'").all().map(({ name }) => [name, sha(JSON.stringify(db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()))])); } finally { db.close(); } };

test('historical records are archived exactly, never activated, and base tables are untouched', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lenog-archive-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = fixtures(dir);
  const inputsBefore = Object.values(f).map(x => sha(fs.readFileSync(x)));
  const output = path.join(dir, 'out.sqlite');
  const m = await build({ ...f, output });
  assert.deepEqual(m.archivedRecords, { opportunity: 2, 'opportunity-draft': 1, 'equipment-rate:imports': 1, 'equipment-rate:items': 1, 'equipment-rate:versions': 1 });
  assert.deepEqual(Object.values(f).map(x => sha(fs.readFileSync(x))), inputsBefore, 'inputs unchanged');
  assert.deepEqual(hashes(output), hashes(f.base), 'every base table unchanged');
  const db = new Database(output, { readonly: true });
  t.after(() => db.close());
  assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_opps'").get().value).map(o => o.id), ['OPP-022'], 'archived opportunities not activated');
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_items').get().n, 0, 'archived rates not loaded into live tables');
  const a = db.prepare("SELECT * FROM crm_historical_archive WHERE record_id='OPP-006'").get();
  assert.equal(a.record_status, 'Tender'); assert.deepEqual(JSON.parse(a.record_json), { id: 'OPP-006', st: 'Tender', v: 12.5 }, 'values and status exact');
  assert.equal(db.prepare("SELECT count(*) n FROM crm_historical_archive WHERE record_id='OPP-022'").get().n, 0, 'no duplicate of a live record');
  const src = new Database(f.equipment, { readonly: true });
  assert.ok(Buffer.from(db.prepare("SELECT record_blob FROM crm_historical_archive WHERE record_id='imp-1'").get().record_blob).equals(src.prepare('SELECT workbook_blob FROM equipment_rate_imports').get().workbook_blob), 'BLOB byte-identical');
  src.close();
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  assert.equal(require('../snapshot-validation').inspectDatabase(db).tables.some(x => x.name === 'crm_historical_archive'), true);
});

test('refuses existing outputs, missing inputs and the live crm.db', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lenog-archive-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = fixtures(dir);
  const existing = path.join(dir, 'exists.sqlite'); fs.writeFileSync(existing, 'x');
  await assert.rejects(build({ ...f, output: existing }), { code: 'CRM_ARCHIVE_OUTPUT_EXISTS' });
  assert.equal(fs.readFileSync(existing, 'utf8'), 'x', 'existing file not overwritten');
  await assert.rejects(build({ ...f, draft: path.join(dir, 'nope.json'), output: path.join(dir, 'o2.sqlite') }), { code: 'CRM_ARCHIVE_INPUT_MISSING' });
  await assert.rejects(build({ ...f, output: path.resolve(__dirname, '../crm.db') }), { code: 'CRM_ARCHIVE_OUTPUT_EXISTS' });
  await assert.rejects(build({ ...f, base: path.resolve(__dirname, '../crm.db'), output: path.join(dir, 'o3.sqlite') }), { code: 'CRM_ARCHIVE_LIVE_DATABASE_REFUSED' });
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const Database = require('better-sqlite3');
const { validateSnapshot } = require('../snapshot-validation');
const { MIGRATIONS, acceptedSchemas, pending, migrateFile } = require('../schema-migrations');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-mig-'));
  const file = path.join(dir, 'crm.db');
  const db = new Database(file);
  db.exec("CREATE TABLE app_users(email TEXT); CREATE TABLE kv_store(key TEXT,value TEXT); CREATE TABLE tenders(id INTEGER); CREATE TABLE trading_deals(id INTEGER); INSERT INTO app_users VALUES('a@example.test'); INSERT INTO kv_store VALUES('k','v');");
  db.close();
  return { dir, file, before: (({ sha256, ...m }) => m)(validateSnapshot(fs.readFileSync(file))) };
}
function planned(before, overrides = {}) {
  const real = MIGRATIONS[0], { file, dir } = fixture();
  const copy = path.join(dir, 'probe.db'); fs.copyFileSync(file, copy);
  const db = new Database(copy); db.transaction(() => real.apply(db))(); db.close();
  return { ...real, from: before.schemaSHA256, to: validateSnapshot(fs.readFileSync(copy)).schemaSHA256, ...overrides };
}

test('the pinned schema also accepts only the planned source schema', () => {
  const m = MIGRATIONS[0];
  assert.deepEqual([...acceptedSchemas(m.to)].sort(), [m.from, m.to].sort());
  assert.deepEqual([...acceptedSchemas('f'.repeat(64))], ['f'.repeat(64)]);
  assert.equal(pending(m.from, m.to), m);
  assert.equal(pending(m.to, m.to), null);
  assert.equal(pending(m.from, 'f'.repeat(64)), null);
});

test('migration adds only the empty remarks and SWEC tables and keeps all data', t => {
  const { dir, file, before } = fixture(); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const migration = planned(before);
  const after = migrateFile(file, migration, before);
  assert.equal(after.schemaSHA256, migration.to);
  for (const table of before.tables) assert.deepEqual(after.tables.find(x => x.name === table.name), table);
  assert.deepEqual(after.tables.filter(x => !before.tables.some(b => b.name === x.name)).map(x => [x.name, x.count]).sort(), Object.entries(migration.adds).sort());
  assert.deepEqual(fs.readdirSync(dir).sort(), ['crm.db']);
});

test('an unexpected result leaves the restored copy untouched', t => {
  const { dir, file, before } = fixture(); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const original = fs.readFileSync(file);
  assert.throws(() => migrateFile(file, planned(before, { to: '0'.repeat(64) }), before), { code: 'CRM_SCHEMA_MIGRATION_RESULT_MISMATCH' });
  const migration = planned(before);
  assert.throws(() => migrateFile(file, { ...migration, apply(db) { migration.apply(db); db.exec("UPDATE kv_store SET value='changed'"); } }, before), { code: 'CRM_SCHEMA_MIGRATION_CHANGED_DATA' });
  assert.deepEqual(fs.readFileSync(file), original);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['crm.db']);
});

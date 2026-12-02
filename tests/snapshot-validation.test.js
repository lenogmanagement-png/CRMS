'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { digest, validateSnapshot } = require('../snapshot-validation');

test('WAL backups and post-write serialized images validate without changing their source', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-wal-source-'));
  const file = path.join(dir, 'source.db');
  const db = new Database(file);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  db.pragma('journal_mode=WAL');
  db.exec(`CREATE TABLE app_users(email TEXT PRIMARY KEY,perms TEXT);
    CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE tenders(id INTEGER PRIMARY KEY);
    CREATE TABLE trading_deals(id INTEGER PRIMARY KEY);
    CREATE TABLE related(id INTEGER PRIMARY KEY,user_email TEXT REFERENCES app_users(email));
    INSERT INTO app_users VALUES('fixture@example.test','{"admin":{"view":true,"edit":false}}');
    INSERT INTO kv_store VALUES('fixture','{"preserve":true}');
    INSERT INTO related VALUES(7,'fixture@example.test');`);
  const backup = path.join(dir, 'online.db');
  await db.backup(backup);
  for (const data of [fs.readFileSync(backup), db.serialize()]) {
    assert.equal(data[18], 2);
    const before = [file, file + '-wal', backup].map(p => digest(fs.readFileSync(p)));
    const result = validateSnapshot(data, { expectedSHA256: digest(data) });
    assert.equal(result.tables.find(t => t.name === 'related').count, 1);
    const { sha256, ...manifest } = result;
    assert.equal(validateSnapshot(data, { expectedManifest: manifest }).sha256, sha256);
    assert.throws(() => validateSnapshot(data, { expectedSHA256: '0'.repeat(64) }), { code: 'CRM_SNAPSHOT_CHECKSUM_MISMATCH' });
    assert.throws(() => validateSnapshot(data, { expectedManifest: { ...manifest, tables: [] } }), { code: 'CRM_SNAPSHOT_MANIFEST_MISMATCH' });
    assert.deepEqual([file, file + '-wal', backup].map(p => digest(fs.readFileSync(p))), before);
  }
  db.prepare('UPDATE kv_store SET value=?').run('{"newer":true}');
  assert.equal(validateSnapshot(db.serialize()).tables.length, 5);
  db.pragma('foreign_keys=OFF'); // Deliberately invalid isolated fixture.
  db.prepare('INSERT INTO related VALUES(8,?)').run('missing@example.test');
  assert.throws(() => validateSnapshot(db.serialize()), { code: 'CRM_SNAPSHOT_FOREIGN_KEYS_INVALID' });
  assert.throws(() => validateSnapshot(Buffer.from('corrupt')), { code: 'CRM_SNAPSHOT_INVALID' });
});

test('decodeSnapshot passes raw SQLite images through and expands gzip snapshots', () => {
  const zlib = require('node:zlib');
  const { decodeSnapshot } = require('../snapshot-validation');
  const raw = Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(4080, 7)]);
  assert.equal(decodeSnapshot(raw), raw);
  assert.deepEqual(decodeSnapshot(zlib.gzipSync(raw, { level: 1 })), raw);
  assert.throws(() => decodeSnapshot(Buffer.from([0x1f, 0x8b, 1, 2, 3])), { code: 'CRM_SNAPSHOT_INVALID' });
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const Database = require('better-sqlite3');
const installAdmin = require('../admin');

function install(db, env) {
  db.exec('CREATE TABLE IF NOT EXISTS kv_store(key TEXT PRIMARY KEY,value TEXT,updatedAt TEXT)');
  const old = { ...process.env };
  try { Object.assign(process.env, { ADMIN_EMAILS: '', CRM_ALLOW_INITIAL_SETUP: '', REPLIT_DEPLOYMENT: '' }, env); const app = express(); app.use(express.json()); installAdmin(app, db); return app; }
  finally { for (const key of ['ADMIN_EMAILS', 'CRM_ALLOW_INITIAL_SETUP', 'REPLIT_DEPLOYMENT']) { if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key]; } }
}
test('routine startup preserves inactive users, passwords, roles and raw permissions even with setup enabled', () => {
  const db = new Database(':memory:');
  try {
    install(db, {});
    db.exec('ALTER TABLE app_users ADD COLUMN password_hash TEXT; ALTER TABLE app_users ADD COLUMN role TEXT');
    db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?,?,?)').run('existing@example.test', 'Existing', '{"admin":{"view":true,"edit":false},"custom":"preserved"}', 0, 'created', 'updated', 'fixture-hash', 'auditor');
    const before = db.prepare('SELECT * FROM app_users').all();
    for (const production of ['', '1']) {
      for (let restart = 0; restart < 2; restart++) install(db, { REPLIT_DEPLOYMENT: production, CRM_ALLOW_INITIAL_SETUP: '1', ADMIN_EMAILS: 'existing@example.test,new@example.test' });
      assert.deepEqual(db.prepare('SELECT * FROM app_users').all(), before);
      assert.equal(db.prepare('SELECT count(*) AS n FROM activity_log').get().n, 0);
    }
  } finally { db.close(); }
});
test('administrator bootstrap requires explicit first-time non-production authorization', () => {
  for (const [env, count] of [[{},0],[{REPLIT_DEPLOYMENT:'1',CRM_ALLOW_INITIAL_SETUP:'1'},0],[{CRM_ALLOW_INITIAL_SETUP:'1'},1]]) {
    const db = new Database(':memory:');
    try { install(db, { ADMIN_EMAILS:'first@example.test', ...env }); assert.equal(db.prepare('SELECT count(*) AS n FROM app_users').get().n, count); }
    finally { db.close(); }
  }
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { clean, summarize, rateLimiter } = require('../customer-surveys');

test('survey: valid response is cleaned and optional fields may be empty', () => {
  const r = clean({ entity: 'lsk', overall: '4', recommend: 10, speed: '', improve: '  Faster quotes \r\n please ', email: '' });
  assert.equal(r.overall, 4);
  assert.equal(r.recommend, 10);
  assert.equal(r.speed, null);
  assert.equal(r.improve, 'Faster quotes \n please');
  assert.equal(r.name, '');
});

test('survey: required answers, ranges, lengths and email are enforced', () => {
  assert.throws(() => clean({ overall: 4, recommend: 5 }), /Lenog company/);
  assert.throws(() => clean({ entity: 'sp', overall: 4, recommend: 5 }), /which Lenog company/);
  assert.throws(() => clean({ entity: 'lsb', recommend: 5 }), /Overall rating/);
  assert.throws(() => clean({ entity: 'lsb', overall: 6, recommend: 5 }), /between 1 and 5/);
  assert.throws(() => clean({ entity: 'lsb', overall: 3, recommend: 11 }), /between 0 and 10/);
  assert.throws(() => clean({ entity: 'lsb', overall: 3, recommend: 2.5 }), /between 0 and 10/);
  assert.throws(() => clean({ entity: 'xx', overall: 3, recommend: 2 }), /Lenog company/);
  assert.throws(() => clean({ entity: 'lsb', overall: 3, recommend: 2, improve: 'x'.repeat(2001) }), /too long/);
  assert.throws(() => clean({ entity: 'lsb', overall: 3, recommend: 2, email: 'not-an-email' }), /valid email/);
});

test('survey: recommend score is promoters % minus detractors %', () => {
  const rows = [9, 10, 8, 3].map((recommend, i) => ({ recommend, overall: i + 2, speed: i ? 4 : null }));
  const s = summarize(rows);
  assert.equal(s.nps, 25); // 2 promoters, 1 detractor, 4 responses
  assert.equal(s.overall, 3.5);
  assert.equal(s.areas.speed, 4);
  assert.equal(summarize([]).nps, null);
});

test('survey: rate limiter caps each connection per hour', () => {
  let t = 0; const allow = rateLimiter(() => t);
  for (let i = 0; i < 5; i++) assert.ok(allow('a'));
  assert.equal(allow('a'), false);
  assert.ok(allow('b'));
  t = 3600e3 + 1;
  assert.ok(allow('a'));
});

test('survey: menu count is per person and clears when opened', async t => {
  const Database = require('better-sqlite3'), express = require('express');
  const db = new Database(':memory:'), app = express(); app.use(express.json());
  db.exec('CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT)');
  const admin = require('../admin')(app, db);
  require('../customer-surveys')(app, db, admin);
  const add = (n, perms) => db.prepare('INSERT INTO app_users VALUES(?,?,?,?,?,?)').run(n + '@s.test', n, JSON.stringify(perms), 1, 'x', 'x');
  add('a', { admin: true }); add('b', { admin: true }); add('c', { admin: false });
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = (path, who, method = 'GET', body) => fetch(base + path, { method, headers: { 'X-User-Email': who + '@s.test', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const submit = () => fetch(base + '/api/public/survey', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entity: 'lsb', overall: 5, recommend: 10, started: Date.now() - 60000 }) });
  const count = async who => (await (await call('/api/customer-surveys/unseen', who)).json()).count;
  await submit(); await submit();
  assert.equal(await count('a'), 2);
  assert.equal((await call('/api/customer-surveys/seen', 'a', 'POST')).status, 200);
  assert.equal(await count('a'), 0);
  assert.equal(await count('b'), 2, 'each person has their own count');
  assert.equal((await call('/api/customer-surveys/unseen', 'c')).status, 403, 'no access, no count');
  await new Promise(r => setTimeout(r, 5));
  await submit();
  assert.equal(await count('a'), 1);
  const store = await (await call('/api/store', 'a')).json();
  assert.equal(store.data.lenog_crm_survey_seen, undefined, 'seen markers are never sent to browsers');
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const express = require('express');
const Database = require('better-sqlite3');

async function fixture(t) {
  const db = new Database(':memory:');
  const schema = fs.readFileSync(require.resolve('../server'), 'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1];
  db.exec(schema);
  const app = express();
  app.use(express.json());
  const prior = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = '';
  let admin;
  try { admin = require('../admin')(app, db); }
  finally { if (prior == null) delete process.env.ADMIN_EMAILS; else process.env.ADMIN_EMAILS = prior; }
  const legacy = {
    clients: {view: true, edit: false}, contacts: {view: false, edit: false},
    opportunities: {view: true, edit: true}, proposals: false, tenders: true,
    visits: {view: true, edit: false}, admin: {view: false, edit: false}
  };
  const add = (email, perms, active = 1) => db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email, email, JSON.stringify(perms), active, 'before', 'before');
  add('admin@example.com', {...legacy, admin: {view: true, edit: true}});
  add('ordinary@example.com', legacy);
  add('viewer@example.com', {...legacy, equipment: {view: true, edit: false}});
  add('editor@example.com', {...legacy, equipment: {view: false, edit: true}});
  add('inactive@example.com', {...legacy, equipment: {view: true, edit: true}}, 0);
  const before = db.prepare('SELECT * FROM app_users ORDER BY email').all();
  require('../equipment')(app, admin, db);
  assert.deepEqual(db.prepare('SELECT * FROM app_users ORDER BY email').all(), before);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  const request = async (path, email = 'admin@example.com', method = 'GET', body) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method, headers: {'Content-Type': 'application/json', ...(email ? {'X-User-Email': email} : {})},
      body: body ? JSON.stringify(body) : undefined
    });
    return {status: response.status, data: await response.json().catch(() => null)};
  };
  const login = email => request('/api/auth/login', '', 'POST', {email, silent: true});
  return {db, request, login};
}

test('equipment defaults deny ordinary users, grant administrators, and preserve legacy permissions without rewriting records', async t => {
  const {db, login} = await fixture(t);
  const before = db.prepare('SELECT * FROM app_users ORDER BY email').all();
  const ordinary = (await login('ordinary@example.com')).data.user;
  assert.deepEqual(ordinary.perms.equipment, {view: false, edit: false});
  assert.deepEqual(ordinary.perms.clients, {view: true, edit: false});
  assert.deepEqual(ordinary.perms.contacts, {view: false, edit: false});
  assert.deepEqual(ordinary.perms.opportunities, {view: true, edit: true});
  assert.deepEqual(ordinary.perms.proposals, {view: true, edit: false});
  assert.deepEqual(ordinary.perms.tenders, {view: true, edit: true});
  assert.deepEqual(ordinary.perms.visits, {view: true, edit: false});
  assert.deepEqual(ordinary.perms.admin, {view: false, edit: false});
  assert.deepEqual((await login('admin@example.com')).data.user.perms.equipment, {view: true, edit: true});
  assert.deepEqual((await login('editor@example.com')).data.user.perms.equipment, {view: true, edit: true});
  assert.deepEqual(db.prepare('SELECT * FROM app_users ORDER BY email').all(), before);
});

test('equipment rates enforce authentication, module permission, active status and entity validation', async t => {
  const {request} = await fixture(t);
  for (const directory of ['rates']) {
    const path = '/api/equipment/' + directory;
    assert.equal((await request(path, '')).status, 401);
    assert.equal((await request(path, 'ordinary@example.com')).status, 403);
    assert.equal((await request(path, 'inactive@example.com')).status, 401);
    for (const email of ['viewer@example.com', 'editor@example.com', 'admin@example.com']) {
      for (const entity of ['all', 'lsb', 'lsk', 'sp']) {
        const result = await request(path + '?entity=' + entity, email);
        assert.equal(result.status, 200);
        assert.deepEqual(result.data, {records: [], rentalRecords: [], entity, shared: true, importsEnabled: true});
      }
    }
    assert.equal((await request(path + '?entity=unknown')).status, 400);
    assert.equal((await request(path, 'editor@example.com', 'POST', {rows: []})).status, 404);
  }
});

test('administrators can assign, upgrade and revoke equipment permission without changing other permissions', async t => {
  const {request, login, db} = await fixture(t);
  const initial = (await login('ordinary@example.com')).data.user.perms;
  const list = await request('/api/admin/users');
  assert.ok(list.data.modules.some(m => m.id === 'equipment' && m.label === 'Machinery & Equipment'));
  for (const equipment of [{view: true, edit: false}, {view: true, edit: true}, {view: false, edit: false}]) {
    const result = await request('/api/admin/users/ordinary@example.com', 'admin@example.com', 'PUT', {perms: {...initial, equipment}});
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.user.perms, {...initial, equipment});
    assert.equal((await request('/api/equipment/rates', 'ordinary@example.com')).status, equipment.view ? 200 : 403);
  }
  assert.equal((await request('/api/admin/users/ordinary@example.com', 'editor@example.com', 'PUT', {perms: initial})).status, 403);
  const logs = db.prepare("SELECT details FROM activity_log WHERE action='update'").all();
  assert.equal(logs.length, 3);
  assert.ok(logs.every(row => JSON.parse(row.details).changes.every(change => change.field === 'Machinery & Equipment')));
  const created = await request('/api/admin/users', 'admin@example.com', 'POST', {name: 'New ordinary user', email: 'new@example.com', perms: {}});
  assert.equal(created.status, 201);
  assert.deepEqual(created.data.user.perms.equipment, {view: false, edit: false});
});

test('explicit equipment denial is respected for administrators and read endpoints write no records', async t => {
  const {request, login, db} = await fixture(t);
  const user = (await login('admin@example.com')).data.user;
  assert.equal((await request('/api/admin/users/admin@example.com', 'admin@example.com', 'PUT', {perms: {...user.perms, equipment: {view: false, edit: false}}})).status, 200);
  assert.deepEqual((await login('admin@example.com')).data.user.perms.equipment, {view: false, edit: false});
  assert.equal((await request('/api/equipment/rates')).status, 403);
  const snapshot = () => JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name}) => [name, db.prepare('SELECT * FROM "' + name + '"').all()]));
  const before = snapshot();
  await request('/api/equipment/rates?entity=lsb', 'viewer@example.com');
  await request('/api/equipment/rates?entity=lsk', 'editor@example.com');
  assert.equal(snapshot(), before);
});

test('removed Cost Register has no API routes, page, navigation or dedicated script', async t => {
  const {request} = await fixture(t);
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    assert.equal((await request('/api/equipment/costs', 'editor@example.com', method)).status, 404);
  }
  const html = fs.readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');
  assert.ok(!html.includes('equipment-costs'));
  assert.ok(!html.includes('Equipment Rental Cost Register'));
  assert.ok(!html.includes('/equipment-ui.js'));
  assert.ok(html.includes('<div class="nav-gl">Database Management</div>'));
  for (const mapping of ["equipment:['equipment-rates']","bapteec_bom:['bapteec-bom']","bapteec_inquiry:['bapteec-inquiry']","swec_code:['swec-code']"]) assert.ok(html.includes(mapping));
  assert.ok(html.includes('id="equipment-rates-file"'));
  assert.equal(fs.existsSync(require('node:path').join(__dirname, '../public/equipment-ui.js')), false);
});

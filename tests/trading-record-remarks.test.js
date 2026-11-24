'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const express = require('express');
const Database = require('better-sqlite3');
const cModel = require('../public/customer-po-model');
const sModel = require('../public/supplier-po-model');

async function fixture(t) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE kv_store (key TEXT PRIMARY KEY,value TEXT)');
  const app = express();
  app.use(express.json());
  const admin = {
    requirePerm: (module, level = 'edit') => (req, res, next) => {
      const role = req.get('X-Test-Role');
      if (!role) return res.status(401).json({ error: 'Sign in' });
      if (role === 'none' || (level === 'edit' && role !== 'editor')) return res.status(403).json({ error: 'Not permitted' });
      req.user = { email: 'test@example.invalid' }; next();
    },
    log() {}
  };
  require('../customer-po')(app, db, admin);
  require('../supplier-po')(app, db, admin);
  require('../trading-record-remarks')(app, db, admin);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.close(); db.close(); });
  const api = async (url, body, method, role = 'editor') => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', ...(role ? { 'X-Test-Role': role } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: r.status, data: await r.json() };
  };
  const setTrading = rows => db.prepare("INSERT OR REPLACE INTO kv_store VALUES ('lenog_crm_trading',?)").run(JSON.stringify(rows));
  const save = (type, id, text, version = 0) => api(`/api/trading-record-remarks/${type}/${id}`, { text, version }, 'PUT');
  const get = async type => (await api(`/api/trading-record-remarks/${type}`)).data.remarks;
  return { db, api, setTrading, save, get };
}

test('remarks survive trading reimports and revisions; separate entities and new records stay distinct', async t => {
  const f = await fixture(t);
  const html = fs.readFileSync('public/index.html', 'utf8');
  const context = vm.createContext({ Date, TradingPerformance: require('../public/trading-performance-model') });
  vm.runInContext(html.slice(html.indexOf('const TRADING_HEADERS='), html.indexOf('let TDEALS=')) +
    '\nthis.merge=mergeTradingRecords;', context);
  let rows = [{ id: 'original', no: 'QT-10', entity: 'lsb', awardedAmount: 123 }];
  f.setTrading(rows);
  assert.equal((await f.save('trading', 'original', 'Follow up with client')).status, 200);
  rows = context.merge(rows, [{ id: 'new-upload', no: 'QT-10_R1', entity: 'lsb', awardedAmount: 456 }]).next;
  f.setTrading(rows);
  assert.equal((await f.get('trading'))[0].text, 'Follow up with client');
  assert.equal(rows[0].awardedAmount, 456);
  // A correction to the entity must not orphan the note on this stable record.
  rows[0].entity = 'sp';
  rows.push({ id: 'another-entity', no: 'QT-10_R1', entity: 'lsk' }, { id: 'new-quote', no: 'QT-11', entity: 'lsb' });
  f.setTrading(rows);
  const remarks = await f.get('trading');
  assert.equal(remarks.find(r => r.recordId === 'original').text, 'Follow up with client');
  assert.equal(remarks.find(r => r.recordId === 'another-entity').text, '');
  assert.equal(remarks.find(r => r.recordId === 'new-quote').text, '');
});

for (const type of ['customer', 'supplier']) {
  test(`${type} PO remarks survive actual import updates and duplicate uploads`, async t => {
    const f = await fixture(t), model = type === 'customer' ? cModel : sModel;
    const values = type === 'customer'
      ? { 'Customer PO': 'PO-10', Client: 'Example customer', 'Quote No.': 'QT-10', 'Awarded Amount': '100' }
      : { 'PO No.': 'SPO-10', Supplier: 'Example supplier', Customer: 'Example customer', Amount: 'MYR 100' };
    const upload = async (action = 'new') => {
      const preview = await f.api(`/api/${type}-pos/preview`, {
        rows: [model.headers.map(h => values[h] ?? '')], mapping: model.defaultMapping(model.headers),
        entity: 'lsb', firstRow: 2, filename: 'test.xlsx', sheetName: 'Data'
      });
      assert.equal(preview.status, 200, JSON.stringify(preview.data));
      const imported = await f.api(`/api/${type}-pos/import`, {
        token: preview.data.token, choices: [{ rowNumber: 2, action }],
        confirmUnverifiedAmounts: true, confirmUnverifiedRecords: true
      });
      assert.equal(imported.status, 200, JSON.stringify(imported.data));
      return imported.data;
    };
    const first = await upload(), id = first.records[0].id;
    assert.equal((await f.save(type, id, 'Keep this note after import')).status, 200);
    values[type === 'customer' ? 'Awarded Amount' : 'Amount'] = type === 'customer' ? '250' : 'MYR 250';
    const updated = await upload(id);
    assert.equal(updated.summary.updated, 1);
    assert.equal(updated.records[0].id, id);
    assert.equal((await f.get(type))[0].text, 'Keep this note after import');
    const duplicate = await upload(id);
    assert.equal(duplicate.summary.duplicates, 1);
    assert.equal((await f.get(type))[0].text, 'Keep this note after import');
    // Deliberately adding a separate observation does not copy another row's note.
    values[type === 'customer' ? 'Awarded Amount' : 'Amount'] = type === 'customer' ? '300' : 'MYR 300';
    await upload('new');
    assert.equal((await f.get(type)).find(r => r.recordId !== id).text, '');
  });
}

test('remarks enforce access, validation, optimistic concurrency and explicit clearing', async t => {
  const f = await fixture(t);
  f.setTrading([{ id: 'q', no: 'QT-1', entity: 'lsb' }]);
  const url = '/api/trading-record-remarks/trading/q', body = { text: 'First', version: 0 };
  assert.equal((await f.api('/api/trading-record-remarks/trading', null, 'GET', '')).status, 401);
  assert.equal((await f.api('/api/trading-record-remarks/trading', null, 'GET', 'none')).status, 403);
  assert.equal((await f.api(url, body, 'PUT', 'viewer')).status, 403);
  assert.equal((await f.api(url, body, 'PUT')).status, 200);
  assert.equal((await f.api(url, body, 'PUT')).status, 409);
  assert.equal((await f.api(url, { text: 'x'.repeat(4001), version: 1 }, 'PUT')).status, 400);
  assert.equal((await f.save('trading', 'missing', 'Text')).status, 404);
  assert.equal((await f.save('bad', 'q', 'Text')).status, 400);
  const cleared = await f.save('trading', 'q', '', 1);
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.text, '');
  assert.equal(cleared.data.version, 2);
  assert.equal((await f.get('trading'))[0].text, '');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM trading_record_remarks').get().n, 1);
});

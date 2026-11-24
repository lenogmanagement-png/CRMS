'use strict';
// Isolated fixture: real remarks API and UI, synthetic data only.
const { chromium } = require('playwright-core');
const express = require('express');
const Database = require('better-sqlite3');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const db = new Database(':memory:'), app = express();
  db.exec(`CREATE TABLE kv_store(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE customer_po_records(id TEXT PRIMARY KEY);
    CREATE TABLE supplier_po_records(id TEXT PRIMARY KEY);`);
  const types = ['trading', 'customer', 'supplier'];
  const all = Object.fromEntries(types.map(type => [type, Array.from({ length: 12 }, (_, i) => ({
    id: `${type}-${i + 1}`, no: `Q-${i + 1}`, entity: 'lsb',
    data: { customerPo: `CPO-${i + 1}`, supplierPo: `SPO-${i + 1}` }
  }))]));
  db.prepare('INSERT INTO kv_store VALUES (?,?)').run('lenog_crm_trading', JSON.stringify(all.trading));
  for (const type of ['customer', 'supplier']) for (const row of all[type]) db.prepare(`INSERT INTO ${type}_po_records VALUES (?)`).run(row.id);
  app.use(express.json());
  require('../trading-record-remarks')(app, db, {
    requirePerm: () => (req, res, next) => { req.user = { email: 'fixture@example.invalid' }; next(); },
    log() {}
  });
  app.get('/', (req, res) => res.send(`<!doctype html><html><head>
    <link rel="stylesheet" href="/record-remarks-ui.css"></head><body>
    ${types.map(type => `<section><h2>${type}</h2><div><table><thead><tr><th>No.</th><th>Reference</th><th>Remarks</th></tr></thead><tbody id="${type}"></tbody></table></div></section>`).join('')}
    <script src="/record-table-pagination.js"></script><script src="/record-remarks-ui.js"></script>
    <script>
      window.__LENOG_USER__={email:'fixture@example.invalid'};
      window.lenogCanEdit=()=>!new URLSearchParams(location.search).has('readonly');
      const rows=${JSON.stringify(all)};
      window.render=function(type){
        document.getElementById(type).innerHTML=rows[type].map((r,i)=>'<tr><td>'+(i+1)+'</td><td>'+r.no+'</td></tr>').join('');
        mountRemarks(type,type,rows[type]);paginateRecordTable(type,type);
      };
      Object.keys(rows).forEach(render);
    </script></body></html>`));
  app.use(express.static(path.resolve('public')));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const browser = await chromium.launch({ executablePath: '/repl/tools/bin/chromium', headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(base);
    for (const type of types) {
      const id = `${type}-11`, nav = page.locator(`#${type}-pagination`);
      await nav.getByRole('button', { name: /next page/ }).click();
      await page.locator(`[data-remarks-open="${id}"]`).click();
      const text = `Follow up ${type}\n<script>window.injected=true</script>`;
      await page.locator('#record-remarks-text').fill(text);
      // A filter/table rerender must not lose the modal draft.
      await page.evaluate(type => window.render(type), type);
      assert.equal(await page.locator('#record-remarks-text').inputValue(), text);
      await page.locator('#record-remarks-save').click();
      await page.waitForFunction(() => document.getElementById('record-remarks-status').dataset.state === 'success');
      await page.locator('#record-remarks-cancel').click();
      await nav.getByRole('button', { name: /next page/ }).click();
      await page.locator(`[data-remarks-open="${id}"]`).click();
      assert.equal(await page.locator('#record-remarks-text').inputValue(), text);
      await page.locator('#record-remarks-text').fill(text + ' updated');
      await page.locator('#record-remarks-save').click();
      await page.waitForFunction(() => document.getElementById('record-remarks-status').dataset.state === 'success');
      await page.locator('#record-remarks-cancel').click();
      assert.match(await nav.textContent(), /Page 2 of 2/);
      assert.equal(await page.evaluate(() => window.injected), undefined);
    }
    await page.reload();
    await page.locator('#trading-pagination').getByRole('button', { name: /next page/ }).click();
    await page.locator('[data-remarks-open="trading-11"]').click();
    assert.match(await page.locator('#record-remarks-text').inputValue(), /updated$/);
    // Concurrent edit: draft remains, no silent overwriting.
    await page.evaluate(async () => {
      const data = await (await fetch('/api/trading-record-remarks/trading')).json();
      const current = data.remarks.find(r => r.recordId === 'trading-11');
      await fetch('/api/trading-record-remarks/trading/trading-11', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Another user edit', version: current.version })
      });
    });
    await page.locator('#record-remarks-text').fill('My unsaved draft');
    await page.locator('#record-remarks-save').click();
    await page.waitForFunction(() => document.getElementById('record-remarks-status').dataset.state === 'error');
    assert.equal(await page.locator('#record-remarks-text').inputValue(), 'My unsaved draft');
    page.once('dialog', d => d.accept());
    await page.locator('#record-remarks-reload').click();
    await page.waitForFunction(() => document.getElementById('record-remarks-text').value === 'Another user edit');
    await page.locator('#record-remarks-text').fill('');
    await page.locator('#record-remarks-save').click();
    await page.waitForFunction(() => document.getElementById('record-remarks-status').dataset.state === 'success');
    await page.locator('#record-remarks-cancel').click();
    // Read-only access can read saved notes but not edit them.
    await page.goto(base + '/?readonly');
    await page.locator('#customer-pagination').getByRole('button', { name: /next page/ }).click();
    await page.locator('[data-remarks-open="customer-11"]').click();
    assert.equal(await page.locator('#record-remarks-text').getAttribute('readonly'), '');
    assert.equal(await page.locator('#record-remarks-save').isVisible(), false);
    await page.locator('#record-remarks-cancel').click();
    // Failed loads have an explicit retry instead of looking like empty remarks.
    await page.route('**/api/trading-record-remarks/supplier', route => route.fulfill({
      status: 503, contentType: 'application/json', body: '{"error":"Test failure"}'
    }));
    await page.evaluate(() => window.render('supplier'));
    await page.locator('[data-remarks-retry="supplier"]').first().waitFor();
    await page.unroute('**/api/trading-record-remarks/supplier');
    await page.locator('[data-remarks-retry="supplier"]').first().click();
    await page.locator('#supplier-pagination').getByRole('button', { name: /next page/ }).click();
    await page.locator('[data-remarks-open="supplier-11"]').waitFor();
    assert.deepEqual(errors, []);
    console.log('Remarks UI passed: all three tables, save/edit/clear, page retention, reload, conflicts, read-only, safe text, load retry.');
  } finally {
    await browser.close(); server.close(); db.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

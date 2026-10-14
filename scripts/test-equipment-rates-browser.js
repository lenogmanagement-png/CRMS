'use strict';
// Optional real-browser check: install Playwright outside the app, then set
// PLAYWRIGHT_MODULE to its module path and CHROMIUM_PATH to a Chromium binary.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const Database = require('better-sqlite3');
const ExcelJS = require('exceljs');
const root = path.resolve(__dirname, '..');

(async () => {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(root, 'server.js'), 'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  const app = express(); app.use(express.json());
  process.env.ADMIN_EMAILS = '';
  const admin = require('../admin')(app, db);
  for (const [email, edit] of [['editor@example.com', true], ['viewer@example.com', false]]) {
    db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email, email, JSON.stringify({equipment: {view: true, edit}, admin: {view: false, edit: false}}), 1, 'before', 'before');
  }
  require('../equipment')(app, admin, db);
  app.get('/api/store', (req, res) => res.json({data: {}}));
  app.use(express.static(path.join(root, 'public')));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {}), args: ['--no-sandbox']});
    const context = await browser.newContext();
    await context.addInitScript(() => localStorage.setItem('lenog_session_email', 'editor@example.com'));
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // These optional CDN assets do not participate in equipment imports.
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.locator('[data-v="equipment-rates"]').click();
    const selector = suffix => '#equipment-rates-' + suffix;
    const file = fs.readFileSync(path.join(root, 'equipment-rate-reference/Schedule of Rates - Equipment.xlsx'));
    const upload = async (buffer, drag = false) => {
      if (drag) {
        const transfer = await page.evaluateHandle(bytes => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(bytes)], 'Equipment.xlsx', {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
          return dt;
        }, [...buffer]);
        await page.locator(selector('drop')).dispatchEvent('drop', {dataTransfer: transfer});
        await transfer.dispose();
      } else await page.locator(selector('file')).setInputFiles({name: 'Equipment.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer});
      await page.waitForFunction(() => !document.getElementById('equipment-rates-preview').hidden);
      await page.waitForFunction(() => !document.getElementById('equipment-rates-file').disabled);
    };
    const confirm = async () => {
      await page.locator(selector('confirm')).click();
      await page.waitForFunction(() => document.getElementById('equipment-rates-status').textContent.startsWith('Import saved:'));
    };
    await upload(file, true);
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_items').get().n, 0);
    assert.equal(await page.locator(selector('preview-rows') + ' tr').count(), 92);
    await confirm();
    assert.equal(await page.locator(selector('rows') + ' tr').count(), 92);
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 124);
    const directory = await page.evaluate(async () => (await (await fetch('/api/equipment/rates', {headers: {'X-User-Email': 'editor@example.com'}})).json()).records);
    const supplier = directory.find(row => row.quotes.length > 1).quotes[0].supplier;
    await page.locator(selector('supplier')).selectOption(supplier);
    assert.equal(await page.locator(selector('rows') + ' tr').count(), directory.filter(row => row.quotes.some(quote => quote.supplier === supplier)).length);
    const monthlyType = directory.find(row => row.chargeType.startsWith('Monthly')).chargeType;
    await page.locator(selector('charge')).selectOption(monthlyType);
    await page.locator(selector('availability')).selectOption('available');
    const filtered = directory.filter(row => row.chargeType === monthlyType && row.lowestMinor > 0 && row.quotes.some(quote => quote.supplier === supplier));
    assert.equal(await page.locator(selector('rows') + ' tr').count(), filtered.length);
    await page.locator(selector('refresh')).click();
    await page.waitForFunction(() => !document.getElementById('equipment-rates-count').textContent.startsWith('Loading'));
    assert.equal(await page.locator(selector('supplier')).inputValue(), supplier);
    assert.equal(await page.locator(selector('rows') + ' tr').count(), filtered.length);
    await page.locator(selector('supplier')).selectOption('');
    await page.locator(selector('charge')).selectOption('');
    await page.locator(selector('availability')).selectOption('unavailable');
    assert.equal(await page.locator(selector('rows') + ' tr').count(), directory.filter(row => row.lowestMinor == null).length);
    await page.locator(selector('availability')).selectOption('');
    await page.locator(selector('search')).fill('Grinder - Electric');
    assert.equal(await page.locator(selector('rows') + ' tr').count(), 4);
    await page.locator(selector('search')).fill('not an equipment item');
    assert.match(await page.locator(selector('rows')).innerText(), /No equipment rates match/);
    await page.locator(selector('search')).fill('');
    await upload(file); await confirm();
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 124);
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(file);
    workbook.getWorksheet('Equipment').getCell('G8').value = 5000;
    await upload(Buffer.from(await workbook.xlsx.writeBuffer())); await confirm();
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 125);
    await page.locator(selector('search')).fill('Electric Welding Machine (Single Phase)');
    const monthly = page.locator(selector('rows') + ' tr').filter({hasText: 'Monthly'});
    assert.match(await monthly.innerText(), /RM 5,000.00/);
    await monthly.locator('[data-rate-history]').click();
    await page.waitForFunction(() => document.getElementById('equipment-rates-history-content').textContent.includes('v2'));
    assert.match(await page.locator(selector('history-content')).innerText(), /v1/);
    await page.locator(selector('history-close')).click();
    workbook.getWorksheet('Equipment').getCell('G8').value = -1;
    await upload(Buffer.from(await workbook.xlsx.writeBuffer()));
    assert.equal(await page.locator(selector('confirm')).isDisabled(), true);
    await page.locator(selector('cancel')).click();
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_imports').get().n, 3);
    await page.reload(); await page.locator('[data-v="equipment-rates"]').click();
    await page.waitForFunction(() => document.getElementById('equipment-rates-count').textContent.startsWith('92 of 92'));
    assert.equal(await page.locator('[data-v="equipment-costs"]').count(), 0);
    assert.equal(await page.locator('#v-equipment-costs').count(), 0);
    const costResponse = await page.request.get('http://127.0.0.1:' + server.address().port + '/api/equipment/costs', {headers: {'X-User-Email': 'editor@example.com'}});
    assert.equal(costResponse.status(), 404);
    const viewer = await browser.newContext();
    await viewer.addInitScript(() => localStorage.setItem('lenog_session_email', 'viewer@example.com'));
    const viewerPage = await viewer.newPage();
    await viewerPage.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
    await viewerPage.goto('http://127.0.0.1:' + server.address().port);
    await viewerPage.locator('[data-v="equipment-rates"]').click();
    assert.equal(await viewerPage.locator(selector('file')).isDisabled(), true);
    assert.equal(await viewerPage.locator('#v-equipment-rates .equipment-upload').isVisible(), false);
    assert.deepEqual(errors, []);
    console.log('Browser checks passed: drag/drop, read-only preview, confirm, search, combined supplier/charge/availability filters, duplicate upload, rate update/history, invalid-file blocking, reload persistence, viewer access, Cost Register removal.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve)); db.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});

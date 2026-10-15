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
    const getDirectory = () => page.evaluate(async () => (await (await fetch('/api/equipment/rates', {headers: {'X-User-Email': 'editor@example.com'}})).json()).rentalRecords);
    await upload(file, true);
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_items').get().n, 0);
    assert.equal(await page.locator(selector('preview-rows') + ' tr').count(), 92);
    await confirm();
    const directory = await getDirectory();
    assert.equal(await page.locator(selector('rows') + ' tr').count(), directory.length);
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 124);
    assert.deepEqual(await page.locator('#v-equipment-rates [aria-label="Machinery & Equipment Rental Rate table"] th').allTextContents(),
      ['No.', 'Supplier Name', 'Equipment Description', 'UOM', 'Mob & Demob (RM)', 'Daily Rental (RM)', 'Weekly Rental (RM)', 'Monthly Rental (RM)', 'Actions']);
    const supplier = directory.find(row => row.supplier).supplier;
    await page.locator(selector('supplier')).selectOption(supplier);
    await page.locator(selector('charge')).selectOption('Monthly (30 days/month)');
    await page.locator(selector('availability')).selectOption('available');
    const filtered = directory.filter(row => row.supplier === supplier && row.rates[3] > 0);
    assert.equal(await page.locator(selector('rows') + ' tr').count(), filtered.length);
    await page.locator(selector('refresh')).click();
    await page.waitForFunction(() => !document.getElementById('equipment-rates-count').textContent.startsWith('Loading'));
    assert.equal(await page.locator(selector('supplier')).inputValue(), supplier);
    assert.equal(await page.locator(selector('rows') + ' tr').count(), filtered.length);
    await page.locator(selector('supplier')).selectOption('');
    await page.locator(selector('charge')).selectOption('');
    await page.locator(selector('availability')).selectOption('unavailable');
    assert.equal(await page.locator(selector('rows') + ' tr').count(), directory.filter(row => !row.rates.some(rate => rate > 0)).length);
    await page.locator(selector('availability')).selectOption('');
    await page.locator(selector('search')).fill('Grinder - Electric');
    assert.equal(await page.locator(selector('rows') + ' tr').count(), directory.filter(row => row.equipment.includes('Grinder - Electric')).length);
    await page.locator(selector('search')).fill('not an equipment item');
    assert.match(await page.locator(selector('rows')).innerText(), /No equipment rates match/);
    await page.locator(selector('search')).fill('');
    await upload(file); await confirm();
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 124);

    // Create, cancel, validate and edit through the actual form.
    const originalCount = directory.length;
    await page.locator(selector('add')).click();
    await page.locator(selector('input-equipment')).fill('Cancelled Crane');
    await page.locator(selector('editor-cancel')).click();
    assert.equal((await getDirectory()).length, originalCount);
    await page.locator(selector('add')).click();
    await page.locator(selector('input-supplier')).fill('Browser Supplier');
    await page.locator(selector('input-equipment')).fill('Browser Crane');
    await page.locator(selector('input-uom')).fill('Unit');
    await page.locator(selector('input-0')).fill('-1');
    await page.locator(selector('save')).click();
    assert.equal(await page.locator(selector('editor')).isVisible(), true);
    assert.equal((await getDirectory()).length, originalCount);
    await page.locator(selector('input-0')).fill('100');
    await page.locator(selector('input-1')).fill('20');
    await page.locator(selector('input-2')).fill('0');
    await page.locator(selector('save')).click();
    await page.waitForFunction(() => !document.getElementById('equipment-rates-editor').open);
    assert.equal(await page.locator(selector('rows') + ' tr').count(), originalCount + 1);
    await page.locator(selector('search')).fill('Browser Crane');
    assert.match(await page.locator(selector('rows')).innerText(), /Lowest available/);
    await page.locator('[data-rate-edit]').click();
    await page.locator(selector('input-1')).fill('18');
    await page.locator(selector('save')).click();
    await page.waitForFunction(() => !document.getElementById('equipment-rates-editor').open);
    assert.match(await page.locator(selector('rows')).innerText(), /RM 18.00/);
    await page.locator('[data-rate-history]').click();
    await page.waitForFunction(() => document.getElementById('equipment-rates-history-content').textContent.includes('v2'));
    await page.locator(selector('history-content') + ' summary').first().click();
    assert.match(await page.locator(selector('history-content')).innerText(), /editor@example.com/);
    await page.locator(selector('history-close')).click();

    // The second sheet updates the same manually created supplier record.
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(file);
    workbook.getWorksheet('Equipment Rental Cost Header').addRow([1, 'Browser Supplier', 'Browser Crane', 'Unit', 100, 17, 0, null]);
    const secondSheet = Buffer.from(await workbook.xlsx.writeBuffer());
    await upload(secondSheet, true); await confirm();
    assert.equal((await getDirectory()).length, originalCount + 1);
    assert.match(await page.locator(selector('rows')).innerText(), /RM 17.00/);
    const versions = db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n;
    await upload(secondSheet); await confirm();
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, versions);
    await page.reload(); await page.locator('[data-v="equipment-rates"]').click();
    await page.waitForFunction(() => !document.getElementById('equipment-rates-count').textContent.startsWith('Loading'));
    assert.equal(await page.locator(selector('rows') + ' tr').count(), originalCount + 1);
    workbook.getWorksheet('Equipment Rental Cost Header').getCell('E2').value = -1;
    await upload(Buffer.from(await workbook.xlsx.writeBuffer()));
    assert.equal(await page.locator(selector('confirm')).isDisabled(), true);
    await page.locator(selector('cancel')).click();
    assert.equal(await page.locator(selector('preview')).isVisible(), false);
    const viewer = await browser.newContext();
    await viewer.addInitScript(() => localStorage.setItem('lenog_session_email', 'viewer@example.com'));
    const viewerPage = await viewer.newPage();
    await viewerPage.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
    await viewerPage.goto('http://127.0.0.1:' + server.address().port);
    await viewerPage.locator('[data-v="equipment-rates"]').click();
    assert.equal(await viewerPage.locator(selector('file')).isDisabled(), true);
    assert.equal(await viewerPage.locator('#v-equipment-rates .equipment-upload').isVisible(), false);
    assert.equal(await viewerPage.locator(selector('add')).isVisible(), false);
    assert.equal(await viewerPage.locator('[data-rate-edit]').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Browser checks passed: eight columns, manual Save/Cancel, validation, editing, lowest rates, actor history, both Excel layouts, drag/drop, duplicate prevention, filters, reload, and viewer permissions.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve)); db.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});

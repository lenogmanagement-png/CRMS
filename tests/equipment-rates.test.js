const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const express = require('express');
const Database = require('better-sqlite3');
const ExcelJS = require('exceljs');
const {parseWorkbook} = require('../equipment-rate-workbook');
const original = fs.readFileSync('equipment-rate-reference/Schedule of Rates - Equipment.xlsx');

async function changed(edit) {
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(original);
  edit(workbook.getWorksheet('Equipment'), workbook);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
async function fixture(t, savedDb) {
  const db = savedDb || new Database(':memory:');
  if (!savedDb) {
    db.exec(fs.readFileSync(require.resolve('../server'), 'utf8').match(/db\.exec\(`([\s\S]*?)`\);/)[1]);
  }
  const app = express(); app.use(express.json());
  const prior = process.env.ADMIN_EMAILS; process.env.ADMIN_EMAILS = '';
  let admin;
  try { admin = require('../admin')(app, db); }
  finally { if (prior == null) delete process.env.ADMIN_EMAILS; else process.env.ADMIN_EMAILS = prior; }
  if (!savedDb) {
    for (const [email, view, edit] of [['editor@example.com', true, true], ['second@example.com', true, true], ['viewer@example.com', true, false], ['denied@example.com', false, false]]) {
      db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run(email, email, JSON.stringify({equipment: {view, edit}, admin: {view: false, edit: false}}), 1, 'before', 'before');
    }
    db.prepare('INSERT INTO kv_store VALUES (?,?,?)').run('lenog_crm_trading', JSON.stringify([{id: 'existing', value: 99}]), 'before');
    db.prepare('INSERT INTO tenders (bbRef,eid,itbName) VALUES (?,?,?)').run('Existing', 'lsb', 'Existing tender');
  }
  require('../equipment')(app, admin, db);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); if (!savedDb) db.close(); });
  const request = async (path = '', email = 'editor@example.com', method = 'GET', body) => {
    const binary = Buffer.isBuffer(body);
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/equipment/rates' + path, {
      method, headers: {...(email ? {'X-User-Email': email} : {}), 'X-Filename': encodeURIComponent('Schedule of Rates - Equipment.xlsx'),
        'Content-Type': binary ? 'application/octet-stream' : 'application/json'}, body: binary ? body : body ? JSON.stringify(body) : undefined
    });
    const data = response.headers.get('content-type')?.includes('spreadsheet') ? Buffer.from(await response.arrayBuffer()) : await response.json().catch(() => null);
    return {status: response.status, data};
  };
  const preview = async (buffer = original) => { const result = await request('/preview', 'editor@example.com', 'POST', buffer); assert.equal(result.status, 200, JSON.stringify(result.data)); return result.data; };
  const commit = p => request('/import', 'editor@example.com', 'POST', {token: p.token, confirm: true});
  const snapshot = () => ['kv_store', 'tenders', 'trading_deals', 'app_users'].map(name => db.prepare('SELECT * FROM "' + name + '"').all());
  return {db, request, preview, commit, snapshot};
}

test('actual workbook maps both worksheets, all four charge types, formulas, zeros and no-quote rows', async () => {
  const parsed = await parseWorkbook(original);
  assert.equal(parsed.lines.length, 92);
  assert.equal(parsed.lines.reduce((n, row) => n + row.quotes.length, 0), 124);
  assert.equal(parsed.lines.flatMap(row => row.quotes).filter(quote => quote.rateMinor === 0).length, 94);
  assert.equal(parsed.lines.filter(row => !row.quotes.length).length, 24);
  assert.ok(parsed.lines.every(row => row.errors.length === 0));
  assert.equal(new Set(parsed.lines.map(row => row.equipment)).size, 23);
  assert.equal(new Set(parsed.lines.map(row => row.chargeType)).size, 4);
  assert.deepEqual(parsed.sheets.map(sheet => sheet.name), ['Equipment', 'Equipment Rental Cost Header']);
  const row = r => parsed.lines.find(row => row.rowNumber === r);
  assert.equal(row(44).lowestMinor, 24000);
  assert.equal(row(44).source.Q44.formula, 'MIN(G44,I44,K44,M44,O44)');
  assert.equal(row(44).source.Q44.result, 0);
  assert.equal(row(16).quotes[0].rateMinor, 330000);
  assert.equal(row(19).quotes[0].rateMinor, 126000);
  assert.notEqual(row(25).itemKey, row(29).itemKey); // repeated No. is not an identity
});

test('preview is read-only; confirm persists shared rates, raw workbook, source formulas and import history', async t => {
  const {db, request, preview, commit, snapshot} = await fixture(t);
  const before = snapshot(); const p = await preview();
  assert.equal(p.summary.newItems, 92); assert.equal(p.summary.newQuotes, 124); assert.equal(p.summary.invalid, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_items').get().n, 0);
  const saved = await commit(p); assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.records.length, 92);
  for (const entity of ['all', 'lsb', 'lsk', 'sp']) {
    const result = await request('?entity=' + entity, 'viewer@example.com');
    assert.equal(result.status, 200); assert.equal(result.data.shared, true); assert.deepEqual(result.data.records, saved.data.records);
  }
  assert.deepEqual(snapshot(), before);
  const imports = (await request('/imports', 'viewer@example.com')).data.imports;
  assert.equal(imports.length, 1); assert.equal(imports[0].effectiveDate, imports[0].uploadedAt.slice(0, 10));
  assert.deepEqual((await request('/imports/' + imports[0].id + '/workbook', 'viewer@example.com')).data, original);
  const item = saved.data.records.find(row => row.equipment === 'Generator Welding Machine (Single Phase)' && row.chargeType.startsWith('Monthly'));
  const history = (await request('/' + item.id + '/history', 'viewer@example.com')).data.versions;
  assert.equal(history[0].source.cells.G16.formula, '2400+900'); assert.equal(history[0].source.cells.G16.result, 3300);
  assert.equal(db.prepare("SELECT count(*) n FROM activity_log WHERE module='equipment' AND action='import'").get().n, 1);
});

test('identical reuploads and retrying confirmation do not duplicate items or versions', async t => {
  const {db, preview, commit} = await fixture(t);
  const p = await preview(); const first = await commit(p); const retry = await commit(p);
  assert.equal(retry.status, 200); assert.equal(retry.data.importId, first.data.importId);
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_imports').get().n, 1);
  const repeat = await preview(); assert.equal(repeat.summary.unchangedQuotes, 124); await commit(repeat);
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_items').get().n, 92);
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 124);
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_imports').get().n, 2);
});

test('changed prices create history, stale cached formulas recalculate, omissions survive, and returning to an old price creates a new version', async t => {
  const {db, request, preview, commit} = await fixture(t);
  await commit(await preview());
  const update = await changed(sheet => {sheet.getCell('G18').value = {formula: '150+80', result: 180}; sheet.getCell('B18').value = '  Generator Welding Machine (3-Phase)   - Rental - 24 hrs/day '; sheet.getCell('H18').value = ' FREEWAY MACHINERY S/B '; sheet.getCell('G8').value = null; sheet.getCell('H8').value = null;});
  const p = await preview(update); assert.equal(p.summary.changedQuotes, 2); assert.equal(p.summary.newItems, 0); assert.equal(p.summary.newQuotes, 0);
  assert.ok(p.warnings.some(warning => warning.includes('G18'))); await commit(p);
  const items = (await request()).data.records;
  const daily = items.find(row => row.equipment === 'Generator Welding Machine (3-Phase)' && row.chargeType.startsWith('Daily'));
  assert.equal(daily.quotes[0].rateMinor, 23000);
  assert.equal(items.find(row => row.equipment === 'Electric Welding Machine (Single Phase)' && row.chargeType.startsWith('Monthly')).quotes[0].rateMinor, 480000);
  const back = await preview(); assert.equal(back.summary.changedQuotes, 2); await commit(back);
  const history = (await request('/' + daily.id + '/history')).data.versions;
  assert.deepEqual(history.map(row => row.rateMinor), [18000, 23000, 18000]);
  assert.deepEqual(history.map(row => row.version), [3, 2, 1]);
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 128);
});

test('supplier column movement, case/space changes and repeated source lines are matched without duplicate quotes', async t => {
  const {db, preview, commit} = await fixture(t); await commit(await preview());
  const rearranged = await changed(sheet => {
    const cost = sheet.getCell('G8').value, supplier = sheet.getCell('H8').value;
    sheet.getCell('G8').value = null; sheet.getCell('H8').value = null;
    sheet.getCell('I8').value = cost; sheet.getCell('J8').value = ' ' + supplier.toUpperCase() + ' ';
    sheet.getRow(97).values = sheet.getRow(8).values;
  });
  const p = await preview(rearranged); assert.equal(p.summary.newQuotes, 0); assert.equal(p.summary.changedQuotes, 0); assert.equal(p.summary.unchangedQuotes, 124);
  assert.ok(p.warnings.some(w => w.includes('Repeated identical'))); await commit(p);
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 124);
});

test('validation blocks conflicts, unknown charge types, missing suppliers, negative amounts and unsupported formulas', async t => {
  const {db, preview, request} = await fixture(t);
  for (const edit of [sheet => {sheet.getCell('G8').value = -1;}, sheet => {sheet.getCell('H8').value = null;}, sheet => {sheet.getCell('G8').value = 2.001;}, sheet => {sheet.getCell('G8').value = {formula: 'INDIRECT("G9")', result: 4800};}, sheet => {sheet.getCell('B8').value = 'Unknown charge';}, sheet => {sheet.getCell('I8').value = 99; sheet.getCell('J8').value = sheet.getCell('H8').value;}]) {
    const p = await preview(await changed(edit)); assert.ok(p.summary.invalid > 0); assert.equal(p.token, null);
  }
  const missing = await changed((sheet, workbook) => workbook.removeWorksheet(sheet.id));
  assert.equal((await request('/preview', 'editor@example.com', 'POST', missing)).status, 400);
  assert.equal((await request('/preview', 'editor@example.com', 'POST', Buffer.from('not Excel'))).status, 400);
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 0);
});

test('permissions, preview ownership, confirmation and stale previews are enforced without partial writes', async t => {
  const {db, request, preview, commit, snapshot} = await fixture(t);
  assert.equal((await request('/preview', 'viewer@example.com', 'POST', original)).status, 403);
  assert.equal((await request('/preview', '', 'POST', original)).status, 401);
  assert.equal((await request('', 'denied@example.com')).status, 403);
  const p = await preview(), stale = await preview();
  assert.equal((await request('/import', 'second@example.com', 'POST', {token: p.token, confirm: true})).status, 409);
  assert.equal((await request('/import', 'editor@example.com', 'POST', {token: p.token})).status, 400);
  const before = snapshot(); await commit(p); assert.equal((await commit(stale)).status, 409);
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_imports').get().n, 1); assert.deepEqual(snapshot(), before);
  const cancelled = await preview(); await request('/preview/' + cancelled.token, 'editor@example.com', 'DELETE'); assert.equal((await commit(cancelled)).status, 409);
  const id = (await request('/imports')).data.imports[0].id;
  assert.equal((await request('/imports/' + id + '/workbook', 'denied@example.com')).status, 403);
});

test('storage survives reinstalling the rate routes and ties include all lowest suppliers while zero stays unavailable', async t => {
  const first = await fixture(t);
  const tie = await changed(sheet => {sheet.getCell('G64').value = 168;});
  await first.commit(await first.preview(tie));
  const second = await fixture(t, first.db);
  const items = (await second.request()).data.records;
  const grinder = items.find(row => row.equipment === 'Grinder - Electric' && row.chargeType.startsWith('Monthly'));
  assert.equal(grinder.lowestMinor, 16800); assert.equal(grinder.lowestSuppliers.length, 2);
  assert.ok(items.find(row => row.equipment === 'Electric Welding Machine (Single Phase)' && row.chargeType.startsWith('Daily')).lowestMinor === null);
  assert.equal((await second.request('/imports')).data.imports.length, 1);
});

test('blank prices retain known quotations and transaction failures leave no partial import', async t => {
  const {db, preview, commit, request} = await fixture(t); await commit(await preview());
  const blank = await changed(sheet => {sheet.getCell('G8').value = null;});
  const p = await preview(blank);
  assert.equal(p.rows.find(row => row.rowNumber === 8).quotes[0].action, 'retained');
  assert.equal(p.rows.find(row => row.rowNumber === 8).lowestMinor, 480000);
  await commit(p);
  const monthly = (await request()).data.records.find(row => row.equipment === 'Electric Welding Machine (Single Phase)' && row.chargeType.startsWith('Monthly'));
  assert.equal(monthly.quotes[0].rateMinor, 480000);
  const snapshot = () => ['equipment_rate_items', 'equipment_rate_versions', 'equipment_rate_imports', 'activity_log'].map(name => db.prepare('SELECT * FROM "' + name + '"').all());
  const before = snapshot();
  const update = await preview(await changed(sheet => {sheet.getCell('G8').value = 5000; sheet.getCell('G16').value = 9999;}));
  db.exec("CREATE TRIGGER fail_rate_insert BEFORE INSERT ON equipment_rate_versions WHEN NEW.rate_minor=999900 BEGIN SELECT RAISE(ABORT,'Test rollback'); END;");
  assert.equal((await commit(update)).status, 400);
  assert.deepEqual(snapshot(), before);
});

test('rate storage survives closing and reopening a physical SQLite database', async t => {
  const {db, preview, commit} = await fixture(t); await commit(await preview());
  const os = require('node:os'), path = require('node:path');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'equipment-rate-persistence-'));
  const file = path.join(folder, 'crm.db');
  await db.backup(file);
  let reopened = new Database(file); assert.equal(reopened.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 124); reopened.close();
  reopened = new Database(file);
  const next = await fixture(t, reopened);
  assert.equal((await next.request()).data.records.length, 92);
  assert.equal((await next.request('/imports')).data.imports.length, 1);
  t.after(() => {reopened.close(); fs.rmSync(folder, {recursive: true, force: true});});
});

test('preview comparisons include omitted saved suppliers and match the confirmed directory', async t => {
  const {preview, commit} = await fixture(t);
  await commit(await preview());
  const update = await changed(sheet => {
    // Retain the lowest supplier while increasing the remaining source quotation.
    sheet.getCell('I64').value = null; sheet.getCell('J64').value = null;
    sheet.getCell('G64').value = 999;
  });
  const p = await preview(update);
  const line = p.rows.find(row => row.rowNumber === 64);
  assert.equal(line.lowestMinor, 16800);
  const saved = await commit(p);
  const record = saved.data.records.find(row => row.equipment === line.equipment && row.chargeType === line.chargeType);
  assert.equal(record.lowestMinor, line.lowestMinor);
  assert.equal(record.quotes.length, 5); // Includes three preserved RM0 quotations.
});

test('duplicate equipment rows with conflicting quantities cannot be confirmed', async t => {
  const {preview, db} = await fixture(t);
  const update = await changed(sheet => {
    sheet.getRow(97).values = sheet.getRow(8).values;
    sheet.getCell('D97').value = 2;
  });
  const p = await preview(update);
  assert.equal(p.token, null);
  assert.ok(p.rows.find(row => row.rowNumber === 97).errors.some(error => error.includes('Conflicting quantities')));
  assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_items').get().n, 0);
});

test('an explicit RM0 update creates a revision and removes that quotation from lowest comparisons', async t => {
  const {preview, commit, request} = await fixture(t);
  await commit(await preview());
  const p = await preview(await changed(sheet => {sheet.getCell('G8').value = 0;}));
  assert.equal(p.summary.changedQuotes, 1);
  const saved = await commit(p);
  const item = saved.data.records.find(row => row.equipment === 'Electric Welding Machine (Single Phase)' && row.chargeType.startsWith('Monthly'));
  assert.equal(item.quotes[0].rateMinor, 0);
  assert.equal(item.lowestMinor, null);
  const history = (await request('/' + item.id + '/history')).data.versions;
  assert.deepEqual(history.map(row => row.rateMinor), [0, 480000]);
  assert.equal(history[0].effectiveDate, p.effectiveDate);
});

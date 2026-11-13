'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const Database = require('better-sqlite3');
const ExcelJS = require('exceljs');
const root = path.resolve(__dirname, '..');

// Exercise the complete server in separate processes using a consistent copy of
// the current CRM database. Only the temporary copy receives test revisions.
test('full CRM process restart preserves rate revisions, unrelated data and permissions', {timeout: 30000}, async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'equipment-rates-runtime-'));
  let processHandle;
  const stop = async () => {
    if (!processHandle || processHandle.exitCode !== null || processHandle.signalCode !== null) return;
    const exited = once(processHandle, 'exit'); processHandle.kill('SIGTERM'); await exited;
  };
  t.after(async () => {await stop(); fs.rmSync(folder, {recursive: true, force: true});});
  for (const name of ['demo-record-policy.js','runtime-errors.js','start.js','persistence-config.js','snapshot-validation.js','trading-analytics.js','trading-po-margin-source.js','reports.js','reports-model.js','reports-export.js','swec-code.js','swec-code-import.js','tender-import.js','sourcing-quotation.js','bapteec-inquiry.js','bapteec-bom.js','server.js', 'persist.js', 'admin.js', 'portal-sso.js', 'equipment.js', 'equipment-rates.js', 'equipment-rate-workbook.js', 'customer-po.js','customer-po-performance.js', 'supplier-po.js', 'supplier-po-performance.js', 'trading-po-margin.js', 'trading-po-margin-model.js']) fs.copyFileSync(path.join(root, name), path.join(folder, name));
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(folder, 'node_modules'), 'dir');
  fs.symlinkSync(path.join(root, 'public'), path.join(folder, 'public'), 'dir');
  fs.cpSync(path.join(root,'swec-reference'),path.join(folder,'swec-reference'),{recursive:true});
  const source = new Database(path.join(root, 'crm.db'), {readonly: true});
  try {await source.backup(path.join(folder, 'crm.db'));} finally {source.close();}
  let db = new Database(path.join(folder, 'crm.db'));
  try {
    for (const name of ['equipment_rate_versions', 'equipment_rate_imports', 'equipment_rate_items']) {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)) db.exec('DELETE FROM ' + name);
    }
    db.prepare('INSERT INTO app_users VALUES (?,?,?,?,?,?)').run('runtime-equipment@example.com', 'Equipment runtime test', JSON.stringify({equipment: {view: true, edit: true}, admin: {view: false, edit: false}}), 1, 'before', 'before');
  } finally {db.close();}
  const listener = net.createServer(); listener.listen(0, '127.0.0.1'); await once(listener, 'listening');
  const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const start = async () => {
    processHandle = spawn(process.execPath, [path.join(folder, 'server.js')], {cwd: folder, env: {...process.env, PORT: String(port), ADMIN_EMAILS: '', CRM_PERSIST: '0', REPLIT_DEPLOYMENT: '', DATABASE_URL: '', CRM_SNAPSHOT_DATABASE_URL: ''}, stdio: ['ignore', 'pipe', 'pipe']});
    let output = ''; processHandle.stdout.on('data', chunk => {output += chunk;}); processHandle.stderr.on('data', chunk => {output += chunk;});
    for (let i = 0; i < 100; i++) {
      if (processHandle.exitCode !== null) throw new Error('CRM startup failed: ' + output);
      try {if ((await fetch(base + '/api/ready')).ok) return;} catch {}
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('CRM startup timed out: ' + output);
  };
  const request = async (suffix, body, method = body ? 'POST' : 'GET') => {
    const binary = Buffer.isBuffer(body);
    const response = await fetch(base + '/api/equipment/rates' + suffix, {method, headers: {
      'X-User-Email': 'runtime-equipment@example.com', 'Content-Type': binary ? 'application/octet-stream' : 'application/json', 'X-Filename': 'Equipment.xlsx'
    }, body: binary ? body : body ? JSON.stringify(body) : undefined});
    assert.equal(response.status, 200, await response.clone().text()); return response.json();
  };
  const preview = buffer => request('/preview', buffer);
  const commit = pending => request('/import', {token: pending.token, confirm: true});
  const preserved = () => {
    const copy = new Database(path.join(folder, 'crm.db'), {readonly: true});
    try {
      return copy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'equipment_rate_%' AND name NOT IN ('activity_log','sqlite_sequence') ORDER BY name").all().map(({name}) => [name, copy.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()]);
    } finally {copy.close();}
  };
  await start(); const baseline = preserved();
  const original = fs.readFileSync(path.join(root, 'equipment-rate-reference/Schedule of Rates - Equipment.xlsx'));
  const firstPreview = await preview(original), first = await commit(firstPreview);
  assert.equal(first.records.length, 92); assert.equal(first.summary.newQuotes, 124);
  assert.equal((await commit(firstPreview)).importId, first.importId);
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(original);
  for (const cost of [5000, 0]) {
    workbook.getWorksheet('Equipment').getCell('G8').value = cost;
    const p = await preview(Buffer.from(await workbook.xlsx.writeBuffer())); assert.equal(p.summary.changedQuotes, 1);
    const result = await commit(p);
    const item = result.records.find(row => row.equipment === 'Electric Welding Machine (Single Phase)' && row.chargeType.startsWith('Monthly'));
    assert.equal(item.quotes[0].rateMinor, cost * 100); assert.equal(item.lowestMinor, cost > 0 ? cost * 100 : null);
  }
  const final = await commit(await preview(original));
  const item = final.records.find(row => row.equipment === 'Electric Welding Machine (Single Phase)' && row.chargeType.startsWith('Monthly'));
  const history = await request('/' + item.id + '/history');
  assert.deepEqual(history.versions.map(row => row.rateMinor), [480000, 0, 500000, 480000]);
  const imports = await request('/imports');
  assert.equal(imports.imports.length, 4);
  for (const record of imports.imports) assert.equal(record.effectiveDate, record.uploadedAt.slice(0, 10));
  assert.deepEqual(preserved(), baseline);
  const oldPid = processHandle.pid; await stop(); await start(); assert.notEqual(processHandle.pid, oldPid);
  assert.deepEqual((await request('')).records, final.records);
  assert.deepEqual(await request('/' + item.id + '/history'), history);
  assert.deepEqual(await request('/imports'), imports);
  assert.deepEqual(preserved(), baseline);
  const repeat = await preview(original); assert.equal(repeat.summary.changedQuotes, 0); assert.equal(repeat.summary.unchangedQuotes, 124); await commit(repeat);
  assert.deepEqual(await request('/' + item.id + '/history'), history);
  assert.deepEqual(preserved(), baseline);
  db = new Database(path.join(folder, 'crm.db'), {readonly: true});
  try {
    assert.equal(db.pragma('integrity_check', {simple: true}), 'ok'); assert.deepEqual(db.pragma('foreign_key_check'), []);
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_versions').get().n, 127);
    assert.equal(db.prepare('SELECT count(*) n FROM equipment_rate_items').get().n, 92);
  } finally {db.close();}
});

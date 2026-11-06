'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {createRequire} = require('node:module');
const ExcelJS = require('exceljs');
const expressRequire = createRequire(require.resolve('express'));
const excelRequire = createRequire(require.resolve('exceljs'));

test('Express qs safely serializes hostile comma-array elements', () => {
  const qs = expressRequire('qs');
  for (const encodeValuesOnly of [false, true]) {
    for (const input of [
      JSON.parse('{"a":[{"toString":"x"}]}'),
      qs.parse('a[0][toString]=x', {allowPrototypes: true}),
      qs.parse('a[][b]=c', {plainObjects: true})
    ]) {
      assert.doesNotThrow(() => qs.stringify(input, {arrayFormat: 'comma', encodeValuesOnly}));
    }
  }
  assert.equal(qs.stringify({a: ['x', 'y']}, {arrayFormat: 'comma'}), 'a=x%2Cy');
});

test('ExcelJS uuid rejects out-of-bounds writes and supports extended formatting', async () => {
  const uuid = excelRequire('uuid');
  for (const generate of [
    buffer => uuid.v3('x', uuid.v3.DNS, buffer, 4),
    buffer => uuid.v5('x', uuid.v5.DNS, buffer, 4),
    buffer => uuid.v6({}, buffer, 4)
  ]) {
    const buffer = new Uint8Array(8).fill(170);
    assert.throws(() => generate(buffer), RangeError);
    assert.deepEqual(buffer, new Uint8Array(8).fill(170));
  }
  assert.equal(uuid.validate(uuid.v4()), true);

  // Extended data bars use ExcelJS's CommonJS uuid.v4 import during XLSX writing.
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Security regression');
  sheet.addRow([10]);
  sheet.addConditionalFormatting({
    ref: 'A1',
    rules: [{type: 'dataBar', minLength: 0, maxLength: 100,
      cfvo: [{type: 'min'}, {type: 'max'}], color: {argb: 'FF638EC6'}}]
  });
  const buffer = await workbook.xlsx.writeBuffer();
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(buffer);
  assert.equal(restored.worksheets[0].getCell('A1').value, 10);
  assert.match(sheet.conditionalFormattings[0].rules[0].x14Id,
    /^\{[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}\}$/);
});

test('compressed requests with trailing bytes cannot crash Express', () => {
  // Isolate the server so an uncaught decompression error fails this test,
  // rather than terminating the entire test runner.
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const express = require('express');
    const {gzipSync} = require('node:zlib');
    const app = express();
    app.use(express.json());
    app.post('/', (req, res) => res.json(req.body));
    app.use((err, req, res, next) => res.sendStatus(err.status || 500));
    const timer = setTimeout(() => process.exit(2), 10000);
    const server = app.listen(0, '127.0.0.1', async () => {
      try {
        const url = 'http://127.0.0.1:' + server.address().port;
        const compressed = gzipSync(JSON.stringify({ok: true}));
        const headers = {'Content-Type': 'application/json', 'Content-Encoding': 'gzip'};
        const normal = await fetch(url, {method: 'POST', headers, body: compressed});
        assert.equal(normal.status, 200);
        assert.deepEqual(await normal.json(), {ok: true});
        const malformed = await fetch(url, {method: 'POST', headers,
          body: Buffer.concat([compressed, Buffer.from('trailing garbage')])});
        await malformed.arrayBuffer();
        assert.ok([200, 400].includes(malformed.status));
        await new Promise(resolve => setTimeout(resolve, 100));
        const healthy = await fetch(url, {method: 'POST',
          headers: {'Content-Type': 'application/json'}, body: '{"ok":true}'});
        assert.equal(healthy.status, 200);
        assert.deepEqual(await healthy.json(), {ok: true});
      } catch (error) {
        console.error(error);
        process.exitCode = 1;
      } finally {
        clearTimeout(timer);
        server.close();
        server.closeAllConnections();
      }
    });
  `], {cwd: require('node:path').resolve(__dirname, '..'), encoding: 'utf8', timeout: 15000});
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

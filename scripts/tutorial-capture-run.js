'use strict';
// The browser half of scripts/tutorial-capture.js. See that file.
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { startIsolatedCrm, openBrowser } = require('./tutorial-server');
const { seed, INPUTS } = require('./tutorial-capture');

const root = path.resolve(__dirname, '..');
const OUT = path.join(root, 'public/tutorial/fixtures-captured.js');
const DEMO_DIR = path.join(root, 'public/tutorial/demo');
const YEAR = new Date().getFullYear();
// Answers the sandbox builds itself, from the collections in fixtures.js.
const SKIP = /^\/api\/(auth\/|store|tutorial\/|ready|health|activities$|tender-performance$|trading-analytics|swec-code\/migration|customer-jobs$)/;
const VIEWS = ['dashboard', 'tenders', 'equipment-rates', 'bapteec-bom', 'bapteec-inquiry', 'swec-code', 'supplier-po-performance', 'customer-po-performance', 'sourcing-quotation-performance', 'reports'];

async function equipmentWorkbook() {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Equipment Rental Cost Header');
  sheet.addRow(['No.', 'Supplier Name', 'Equipment Description', 'UOM', 'Mob & Demob (RM)', 'Daily Rental (RM)', 'Weekly Rental (RM)', 'Monthly Rental (RM)']);
  sheet.addRow([1, 'Mega Hoist Rental (DEMO)', 'Forklift 3 tonne (DEMO)', 'Unit', 300, 480, 2600, 9000]);
  sheet.addRow([2, 'Tegap Plant Hire (DEMO)', 'Scissor lift 12 metre (DEMO)', 'Unit', 350, 520, 3100, 10500]);
  sheet.addRow([3, 'Borneo Heavy Lift (DEMO)', 'Boom lift 20 metre (DEMO)', 'Unit', 400, 650, 3900, 13500]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

async function run() {
  const crm = await startIsolatedCrm();
  const captured = { capturedAt: new Date().toISOString(), inputs: INPUTS, get: {}, saves: {}, posts: {} };
  let browser;
  try {
    await seed(crm);
    fs.mkdirSync(DEMO_DIR, { recursive: true });
    const workbook = await equipmentWorkbook();
    fs.writeFileSync(path.join(DEMO_DIR, 'Equipment-Rates-DEMO.xlsx'), workbook);

    const opened = await openBrowser(crm);
    browser = opened.browser;
    const page = opened.page;
    let sink = captured.get;
    const pending = [];
    page.on('response', res => {
      const req = res.request();
      const u = new URL(res.url());
      if (req.method() !== 'GET' || !u.pathname.startsWith('/api/') || SKIP.test(u.pathname)) return;
      const target = sink;
      pending.push(res.text().then(text => {
        try { target[u.pathname + u.search] = JSON.parse(text); } catch { /* not JSON: downloads */ }
      }).catch(() => {}));
    });
    const settle = async () => { await page.waitForLoadState('networkidle'); await page.waitForTimeout(400); await Promise.all(pending.splice(0)); };
    await page.goto(crm.base + '/');
    await settle();
    const visit = async (views = VIEWS) => {
      for (const v of views) { await page.evaluate(view => window.nav(view), v); await settle(); }
      await page.evaluate(() => window.openTradingView()); await settle();
      await page.evaluate(() => window.closeTradingView()); await settle();
    };
    await visit();

    // A save: its answer, then every screen answer that changed after it.
    async function save(key, method, url, body, views) {
      const response = await crm.raw(method, url, Buffer.isBuffer(body) ? body : JSON.stringify(body),
        Buffer.isBuffer(body) ? { 'Content-Type': 'application/octet-stream', 'X-Filename': 'upload.xlsx' } : { 'Content-Type': 'application/json' });
      const after = {};
      sink = after;
      await visit(views);
      sink = captured.get;
      for (const k of Object.keys(after)) if (JSON.stringify(after[k]) === JSON.stringify(captured.get[k])) delete after[k];
      captured.saves[key] = { method, path: url, response, get: after };
      return response;
    }
    await save('equipment', 'POST', '/api/equipment/rates/records', INPUTS.equipment, ['equipment-rates']);
    await save('inquiry', 'POST', '/api/bapteec-inquiry/records', INPUTS.inquiry, ['bapteec-inquiry']);
    await save('swec', 'POST', '/api/swec-code/records', INPUTS.swec, ['swec-code']);
    const spp = await crm.api('GET', '/api/supplier-po-performance');
    const late = spp.records.find(r => r.supplierPo === 'SPO-DEMO-002');
    await save('supplier-note', 'POST', `/api/supplier-po-performance/records/${encodeURIComponent(late.id)}/notes`, { note: INPUTS.followUp, requestId: require('node:crypto').randomUUID() }, ['supplier-po-performance']);

    // Import preview of the DEMO workbook. The tutorial never confirms it.
    captured.posts['equipment-preview'] = { method: 'POST', path: '/api/equipment/rates/preview', response: await crm.raw('POST', '/api/equipment/rates/preview', workbook, { 'Content-Type': 'application/octet-stream', 'X-Filename': 'Equipment-Rates-DEMO.xlsx' }) };

    // Report preview for October, as the Reports screen asks for it.
    await page.evaluate(() => window.nav('reports'));
    await settle();
    const previews = [];
    page.on('response', async res => {
      const req = res.request();
      if (req.method() === 'POST' && new URL(res.url()).pathname === '/api/reports/preview') {
        try { previews.push({ body: JSON.parse(req.postData() || '{}'), status: res.status(), response: await res.json() }); } catch { /* ignore */ }
      }
    });
    await page.selectOption('#rep-type', 'monthly');
    await page.fill('#rep-month', `${YEAR}-10`);
    await page.dispatchEvent('#rep-month', 'change');
    await page.click('[data-rep-action="preview"], #rep-preview-btn, button:has-text("Preview Report")');
    await settle();
    await page.waitForTimeout(1500);
    const october = previews.filter(p => p.status === 200 && p.body.type === 'monthly' && p.body.year === YEAR && p.body.month === 10).pop();
    if (!october) throw new Error('No October report preview was captured: ' + JSON.stringify(previews.map(p => [p.status, p.body])));
    captured.posts['report-preview'] = { method: 'POST', path: '/api/reports/preview', body: october.body, response: october.response };

    const text = '/* Generated by scripts/tutorial-capture.js on ' + captured.capturedAt.slice(0, 10) + '. Do not edit by hand: rerun the script. */\n' +
      '(function () {\n  \'use strict\';\n  var T = window.CrmsTutorial;\n  if (!T || !T.active) return;\n  T.captured = ' + JSON.stringify(captured) + ';\n})();\n';
    fs.writeFileSync(OUT, text);
    console.log(`Wrote ${path.relative(root, OUT)}: ${Object.keys(captured.get).length} screen answers, ${Object.keys(captured.saves).length} saves, ${Object.keys(captured.posts).length} previews (${Math.round(text.length / 1024)} KB).`);
  } finally {
    if (browser) await browser.close();
    await crm.stop();
  }
}

module.exports = { run };

'use strict';
// Regenerates public/tutorial/fixtures-captured.js: the dummy data for the
// CRM screens that have their own server module (Machinery & Equipment,
// BAPTEEC, SWEC Code, Supplier and Customer PO, Sourcing, PO margin, Reports).
//
//   node scripts/tutorial-capture.js
//
// It starts an isolated CRM on a brand new, empty database (never crm.db),
// fills it with the DEMO records below through the real API, opens every
// screen as an administrator in a real browser and records each answer the
// screens receive. It then performs the saves the lessons ask for, with the
// exact values the lessons check, and records the answers again, so the
// sandbox can show the saved record afterwards. Rerun it when a module's
// server answers change shape. Needs playwright-core and a Chromium
// (CHROMIUM_PATH, default /opt/pw-browsers/chromium).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ExcelJS = require('exceljs');
const { startIsolatedCrm } = require('./tutorial-server');

const root = path.resolve(__dirname, '..');
const OUT = path.join(root, 'public/tutorial/fixtures-captured.js');
const DEMO_DIR = path.join(root, 'public/tutorial/demo');
const sModel = require('../public/supplier-po-model');
const sqModel = require('../public/sourcing-quotation-model');

// ── The hand written collections (public/tutorial/fixtures.js) ─────────────
function storeFixtures() {
  const T = { active: true, fixtures: { store: {}, get: {} }, route() {}, storeValue() { return null; } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public/tutorial/fixtures.js'), 'utf8'), { window: { CrmsTutorial: T }, Date, JSON, Math, Number, String });
  return T.fixtures.store;
}
const YEAR = new Date().getFullYear();
const day = offset => { const d = new Date(Date.now() + 8 * 3600e3); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };

// ── The lesson saves, with the values the lessons check ─────────────────────
// Exported for the lessons through fixtures-captured.js (CrmsTutorial.captured.inputs).
const INPUTS = {
  equipment: { supplier: 'Sinar Lift Services (DEMO)', equipment: 'Mobile crane 50 tonne (DEMO)', uom: 'Unit', rates: [null, '2800.00', null, null] },
  inquiry: { enquiry: 'ENQ-DEMO-031', material: '', itemName: 'Mechanical seal (DEMO)', itemPart: 'Seal cartridge', model: 'BX-200', part: 'MS-2045', cost: '1850.00', price: '2400.00' },
  swec: { supplierCode: 'SUP-DEMO-077', entity: 'lsk', service: 'Scaffolding services', moo: '', applicationStatus: 'Approved', validUntil: `${YEAR + 1}-12-31`, manufacturer: 'Tegap Scaffold Sdn Bhd (DEMO)', manufacturerRemarks: '', additionalRequirements: '', detailsNeeded: '', appliedDate: '', applicationRemarks: '' },
  followUp: 'Supplier confirmed dispatch next week.'
};

async function seed(crm) {
  const { api } = crm;
  const store = storeFixtures();
  for (const [key, value] of Object.entries(store)) await api('PUT', '/api/store/' + key, { value: typeof value === 'string' ? value : JSON.stringify(value) });

  // Machinery & Equipment: three suppliers quote the same crane, so the lowest daily rate is marked.
  const equipment = [
    ['Mega Hoist Rental (DEMO)', 'Mobile crane 50 tonne (DEMO)', 'Unit', ['1500.00', '3200.00', '19000.00', '68000.00']],
    ['Borneo Heavy Lift (DEMO)', 'Mobile crane 50 tonne (DEMO)', 'Unit', ['1800.00', '2950.00', '18500.00', null]],
    ['Mega Hoist Rental (DEMO)', 'Forklift 3 tonne (DEMO)', 'Unit', ['300.00', '450.00', '2600.00', '9000.00']],
    ['Borneo Heavy Lift (DEMO)', 'Boom lift 20 metre (DEMO)', 'Unit', ['400.00', '650.00', '3900.00', '13500.00']],
    ['Tegap Plant Hire (DEMO)', 'Air compressor 750 cfm (DEMO)', 'Unit', ['250.00', '380.00', '2200.00', '7800.00']],
    ['Tegap Plant Hire (DEMO)', 'Welding machine 400A (DEMO)', 'Set', ['0.00', '120.00', '700.00', '2400.00']]
  ];
  for (const [supplier, eq, uom, rates] of equipment) await api('POST', '/api/equipment/rates/records', { supplier, equipment: eq, uom, rates });

  const bom = [
    ['1', 'BP-1001', 'DWG-DEMO-110', 'P-101A', 'BX-200', 'Impeller', 'IMP-2001', 'Stainless steel 316', 'Spare for main pump'],
    ['2', 'BP-1001', 'DWG-DEMO-110', 'P-101A', 'BX-200', 'Mechanical seal', 'MS-2045', 'Silicon carbide', ''],
    ['3', 'BP-1001', 'DWG-DEMO-110', 'P-101A', 'BX-200', 'Bearing housing', 'BH-2050', 'Cast iron', ''],
    ['4', 'BP-1002', 'DWG-DEMO-120', 'C-201', 'CX-90', 'Valve plate', 'VP-9011', 'Duplex steel', 'Long lead time'],
    ['5', 'BP-1002', 'DWG-DEMO-120', 'C-201', 'CX-90', 'Piston ring set', 'PR-9020', 'PTFE', '']
  ];
  const bomFields = ['no', 'serial', 'drawing', 'tag', 'model', 'partName', 'partNo', 'materials', 'remark'];
  for (const r of bom) await api('POST', '/api/bapteec-bom/records', Object.fromEntries(bomFields.map((f, i) => [f, r[i]])));

  const inquiries = [
    ['ENQ-DEMO-021', 'MAT-5501', 'Impeller (DEMO)', 'Impeller', 'BX-200', 'IMP-2001', '5200.00', '6900.00'],
    ['ENQ-DEMO-022', 'MAT-5502', 'Valve plate (DEMO)', 'Valve plate', 'CX-90', 'VP-9011', '3100.00', ''],
    ['ENQ-DEMO-023', '', 'Piston ring set (DEMO)', 'Piston ring', 'CX-90', 'PR-9020', '', '']
  ];
  const inqFields = ['enquiry', 'material', 'itemName', 'itemPart', 'model', 'part', 'cost', 'price'];
  for (const r of inquiries) await api('POST', '/api/bapteec-inquiry/records', Object.fromEntries(inqFields.map((f, i) => [f, r[i]])));

  const swec = [
    ['SUP-DEMO-011', 'lsb', 'Valve repair', 'Approved', day(200), 'Petra Valve Services (DEMO)'],
    ['SUP-DEMO-024', 'lsb', 'Insulation works', 'Approved', day(20), 'Kemas Insulation (DEMO)'],
    ['SUP-DEMO-035', 'lsk', 'Rope access', 'Approved', day(2), 'Tinggi Access (DEMO)'],
    ['SUP-DEMO-046', 'sp', 'Painting and blasting', 'Expired', day(-10), 'Warna Coating (DEMO)']
  ];
  for (const [supplierCode, entity, service, applicationStatus, validUntil, manufacturer] of swec) {
    await api('POST', '/api/swec-code/records', { ...INPUTS.swec, supplierCode, entity, service, applicationStatus, validUntil, manufacturer });
  }

  // Supplier PO listing: one supplier PO behind each won trading quotation.
  const trading = typeof store.lenog_crm_trading === 'string' ? JSON.parse(store.lenog_crm_trading) : store.lenog_crm_trading;
  const won = trading.filter(q => q.status === 'Won');
  const suppliers = ['Valve Supply Asia (DEMO)', 'Marine Hose Trading (DEMO)', 'Sensor Works (DEMO)', 'Valve Supply Asia (DEMO)', 'Fire Safety Supplies (DEMO)'];
  const byEntity = {};
  won.forEach((q, i) => { (byEntity[q.entity] = byEntity[q.entity] || []).push({ q, i }); });
  for (const [entity, list] of Object.entries(byEntity)) {
    const rows = list.map(({ q, i }, n) => {
      const values = { '#': n + 1, Supplier: suppliers[i], Customer: q.client, 'RFx No.': q.no, 'Customer PO No.': q.customerPo, 'PO No.': 'SPO-DEMO-' + String(i + 1).padStart(3, '0'), Amount: 'MYR ' + (q.awardedAmount * 0.82).toFixed(2), 'Approval Date': q.poDate.split('-').reverse().join('/') };
      return sModel.headers.map(h => values[h]);
    });
    const p = await api('POST', '/api/supplier-pos/preview', { rows, mapping: sModel.defaultMapping(sModel.headers), entity, firstRow: 2, filename: 'Supplier-PO-DEMO.xlsx', sheetName: 'Sheet1' });
    await api('POST', '/api/supplier-pos/import', { token: p.token, choices: p.rows.filter(r => r.kind === 'new').map(r => ({ rowNumber: r.rowNumber, action: 'new' })), confirmUnverifiedRecords: true });
  }

  // Supplier PO delivery monitoring.
  const monitorHeaders = ['Supplier PO No.', 'Supplier', 'Customer', 'Procurement PIC', 'PO Date', 'Expected Delivery Date', 'Delivery State'];
  const monitorRows = [
    ['SPO-DEMO-001', suppliers[0], won[0].client, 'Aisyah Rahman', day(-120), day(-90), 'Done'],
    ['SPO-DEMO-002', suppliers[1], won[1].client, 'Lim Wei Ken', day(-60), day(-12), 'Awaiting'],
    ['SPO-DEMO-003', suppliers[2], won[2].client, 'Aisyah Rahman', day(-40), day(-3), 'Partial'],
    ['SPO-DEMO-004', suppliers[3], won[3].client, 'Lim Wei Ken', day(-20), day(5), 'Awaiting'],
    ['SPO-DEMO-005', suppliers[4], won[4].client, 'Aisyah Rahman', day(-10), day(25), 'Awaiting']
  ];
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('PO Monitoring Report');
  sheet.addRow(monitorHeaders);
  monitorRows.forEach(r => sheet.addRow(r));
  const buffer = Buffer.from(await book.xlsx.writeBuffer());
  const inspect = await crm.raw('POST', '/api/supplier-po-performance/inspect', buffer, { 'Content-Type': 'application/octet-stream', 'X-Filename': 'PO-Monitoring-DEMO.xlsx' });
  const preview = await api('POST', '/api/supplier-po-performance/preview', {
    token: inspect.token, entity: 'lsb', headerRow: 1, mapping: { supplierPo: 0, supplier: 1, customer: 2, pic: 3, poDate: 4, expectedDate: 5, deliveryState: 6 }, dateFormat: 'ISO',
    statusMapping: { Awaiting: 'Outstanding', Partial: 'Partially Delivered', Done: 'Fully Delivered' },
    confirmMappings: true, confirmWholePo: true, confirmDates: true, evidence: 'DEMO delivery report for the tutorial'
  });
  await api('POST', '/api/supplier-po-performance/import', { token: preview.token, confirm: true });

  // Sourcing and quotation: RFx submissions, then the sourcing view of the same RFx.
  const rfx = [
    ['RFX-DEMO-301', 'RFQ', 'Valves', 'DEMO Brand', 'REF-301', 'Ball valves 4 inch', won[0].client, day(-80), day(-70), 'Aisyah Rahman', 'Submitted'],
    ['RFX-DEMO-302', 'RFQ', 'Instruments', 'DEMO Brand', 'REF-302', 'Pressure transmitters', won[1].client, day(-60), day(-50), 'Lim Wei Ken', 'Submitted'],
    ['RFX-DEMO-303', 'RFQ', 'Hoses', 'DEMO Brand', 'REF-303', 'Chemical hoses', won[2].client, day(-30), day(-20), 'Aisyah Rahman', 'Not Submitted'],
    ['RFX-DEMO-304', 'Punchout', 'Safety', 'DEMO Brand', 'REF-304', 'Gas detectors', won[3].client, day(-15), day(5), 'Lim Wei Ken', 'Submitted']
  ];
  for (const [view, rows] of [['submission', rfx], ['sourcing', rfx.map((r, i) => [...r.slice(0, 10), i === 2 ? 'In Progress' : 'Completed', i === 2 ? '' : day(-60 + i * 15)])]]) {
    const spec = sqModel.views[view];
    const b = new ExcelJS.Workbook();
    const s = b.addWorksheet(view === 'sourcing' ? 'RFx Sourcing' : 'RFx Submission');
    s.addRow(spec.labels);
    rows.forEach(r => s.addRow(r));
    const p = await crm.raw('POST', '/api/sourcing-quotation/preview' + (view === 'sourcing' ? '?view=sourcing' : ''), Buffer.from(await b.xlsx.writeBuffer()), { 'Content-Type': 'application/octet-stream', 'X-Filename': 'RFx-' + view + '-DEMO.xlsx' });
    if (!p.token) throw new Error('Sourcing preview refused: ' + JSON.stringify(p.errors).slice(0, 500));
    await api('POST', '/api/sourcing-quotation/import', { token: p.token, confirm: true });
  }
}

module.exports = { seed, INPUTS, storeFixtures };

if (require.main === module) {
  require('./tutorial-capture-run').run().catch(e => { console.error(e); process.exit(1); });
}

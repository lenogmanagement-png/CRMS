'use strict';
// Plays every tutorial lesson in a real browser, step by step, as a learner
// would. Used by tests/tutorial-lessons.test.js; every lesson step needs an
// entry here, so a lesson cannot be added untested.
//
// Each entry does what the step asks. Some first do it wrong on purpose, to
// prove the step refuses a wrong answer or a wrong save.

const TODAY = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const inDays = n => { const d = new Date(Date.now() + 8 * 3600e3); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

async function choose(page, text) {
  await page.locator('#tut-card .tut-choices button', { hasText: text }).first().click();
}
async function next(page) { await page.click('#tut-card [data-act="next"]'); }
async function nav(page, view) { await page.click(`.ni[data-v="${view}"]`); }
// The step must still be waiting, with an error on the card.
async function refused(page) {
  await page.waitForFunction(() => window.CrmsTutorial.state.attempts > 0, null, { timeout: 5000 });
  await page.waitForSelector('#tut-card .tut-box.err', { timeout: 5000 });
  // Let the screen take the refusal back before the next attempt.
  await page.waitForTimeout(200);
}
async function closeDrawers(page) {
  await page.evaluate(() => {
    for (const fn of ['closeClientDetail', 'closeContactDetail', 'closeOppDetail', 'closeProposalDetail', 'closeTenderDetail', 'closeVisitDetail']) {
      try { if (typeof window[fn] === 'function') window[fn](); } catch (e) { /* ignore */ }
    }
  });
}

const PLAYS = {
  basics: {
    welcome: next,
    'open-clients': p => nav(p, 'clients'),
    shared: async p => { await choose(p, 'Only LSB'); await refused(p); await choose(p, 'same client and contact list'); },
    dashboard: p => nav(p, 'dashboard'),
    'entity-filter': p => p.click('.esp[data-e="lsk"]'),
    'read-kpi': p => choose(p, 'RM 6.4M'),
    collapse: p => p.click('#app-sb-toggle'),
    expand: p => p.click('#app-sb-toggle'),
    profile: p => p.click('#app-user-btn'),
    'wrap-up': next
  },
  'clients-contacts': {
    'open-clients': p => nav(p, 'clients'),
    search: p => p.fill('#cli-f-search', 'Borneo'),
    'open-client': p => p.locator('#cli-tbody tr', { hasText: 'Borneo Gas' }).click(),
    'linked-contacts': p => choose(p, 'Two'),
    'add-client': async p => { await closeDrawers(p); await p.fill('#cli-f-search', ''); await p.click('#v-clients [onclick="openAddClient()"]'); },
    'save-client': async p => {
      await p.waitForSelector('#ce-name', { state: 'visible' });
      await p.fill('#ce-name', 'Kuantan Fertiliser Sdn Bhd (DEMO)');
      await p.fill('#ce-industry', 'Fertiliser');
      await p.fill('#ce-location', 'Kuantan, Pahang');
      await p.selectOption('#ce-category', 'Prospect');
      await p.selectOption('#ce-priority', 'Tier 1');
      await p.selectOption('#ce-owner', 'Eric Sao');
      await p.click('[onclick="saveClientEdit()"]');
      await refused(p);
      await p.click('[onclick="openClientEdit()"]');
      await p.selectOption('#ce-priority', 'Tier 2');
      await p.click('[onclick="saveClientEdit()"]');
    },
    'open-contacts': async p => { await closeDrawers(p); await nav(p, 'contacts'); },
    'add-contact': p => p.click('#v-contacts [onclick="openAddContact()"]'),
    'save-contact': async p => {
      await p.waitForSelector('#coe-name', { state: 'visible' });
      await p.fill('#coe-name', 'Nurul Huda Rahman');
      await p.selectOption('#coe-company', 'Kuantan Fertiliser Sdn Bhd (DEMO)');
      await p.fill('#coe-title', 'Procurement Manager');
      await p.selectOption('#coe-dm', 'true');
      await p.selectOption('#coe-rel', 'New');
      await p.click('[onclick="saveContactEdit()"]');
    },
    'wrap-up': next
  },
  pipeline: {
    'open-opps': p => nav(p, 'opportunities'),
    'filter-lsb': p => p.click('#opp-efilt .efp[data-fe="lsb"]'),
    'read-stages': p => choose(p, 'Negotiation'),
    'new-opp': p => p.click('#v-opportunities [onclick="openAddOpp()"]'),
    'save-opp': async p => {
      await p.waitForSelector('#oe-name', { state: 'visible' });
      await p.fill('#oe-name', 'Cooling Tower Refurbishment (DEMO)');
      await p.selectOption('#oe-eid', 'lsk');
      await p.selectOption('#oe-client', 'Borneo Gas Terminal Sdn Bhd (DEMO)');
      await p.fill('#oe-value', '24');
      await p.selectOption('#oe-stage', 'Qualified');
      await p.fill('#oe-nxt', 'Arrange a site survey');
      await p.fill('#oe-nxtdate', inDays(7));
      await p.click('[onclick="saveOppEdit()"]');
      await refused(p); // the form stays open with what was typed
      await p.fill('#oe-value', '2.4');
      await p.click('[onclick="saveOppEdit()"]');
    },
    lost: async p => {
      await closeDrawers(p);
      await p.click('#opp-efilt .efp[data-fe="all"]');
      await p.locator('#opp-tbody tr', { hasText: 'Compressor Overhaul' }).click();
      await p.click('[onclick="openOppEdit()"]');
      await p.selectOption('#oe-stage', 'Lost');
      await p.fill('#oe-lossreason', 'Client deferred the budget');
      await p.click('[onclick="saveOppEdit()"]');
    },
    'open-proposals': async p => { await closeDrawers(p); await nav(p, 'proposals'); },
    'new-proposal': p => p.click('#v-proposals [onclick="openAddProposal()"]'),
    'save-proposal': async p => {
      await p.waitForSelector('#pe-name', { state: 'visible' });
      await p.fill('#pe-name', 'Cooling Tower Refurbishment (DEMO)');
      await p.selectOption('#pe-eid', 'lsk');
      await p.selectOption('#pe-client', 'Borneo Gas Terminal Sdn Bhd (DEMO)');
      await p.fill('#pe-value', '2.4');
      await p.fill('#pe-dldate', inDays(14));
      await p.click('#plink-opp-btn');
      const id = await p.evaluate(() => window.CrmsTutorial.memory.oppId);
      await p.selectOption('#pe-linked-opp', id);
      await p.click('[onclick="saveProposalEdit()"]');
    },
    submit: async p => {
      await closeDrawers(p);
      const ref = 'PRO-' + new Date().getFullYear() + '-049';
      await p.locator('#pro-tbody tr', { hasText: ref }).click();
      await p.click('[onclick="openProposalEdit()"]');
      await p.selectOption('#pe-st', 'Submitted');
      await p.click('[onclick="saveProposalEdit()"]');
      await p.waitForSelector('#pe-sub-warn.show');
      await p.selectOption('#pe-apr', 'Approved');
      await p.fill('#pe-subdate', TODAY());
      await p.click('[onclick="saveProposalEdit()"]');
    },
    'wrap-up': next
  },
  tenders: {
    'open-tenders': p => nav(p, 'tenders'),
    'register-open': p => p.click('#v-tenders [onclick="openRegisterTender()"]'),
    'register-save': async p => {
      await p.selectOption('#reg-company', 'sp');
      await p.fill('#reg-itbname', 'Tank Farm Painting (DEMO)');
      await p.fill('#reg-client', 'Pengerang Terminal Sdn Bhd (DEMO)');
      await p.selectOption('#reg-owner', 'Martin Prashant');
      await p.fill('#reg-deadline', inDays(21));
      await p.click('[onclick="submitRegisterTender()"]');
    },
    'bb-ref': async p => { await choose(p, 'SP-BB-001'); await refused(p); await choose(p, 'SP-BB-004'); },
    checklist: async p => {
      await p.locator('#ten-tbody tr', { hasText: 'LSB-BB-001' }).click();
      const item = p.locator('#td-checklist-wrap .tcl-item', { hasText: 'Schedule of Rate (Priced)' });
      await item.click();
      await p.waitForTimeout(150);
      await p.locator('#td-checklist-wrap .tcl-item', { hasText: 'Schedule of Rate (Priced)' }).click();
    },
    clarification: async p => { await p.selectOption('#td-clarif-sel', 'Submitted'); await p.click('[onclick="saveTenderDetail()"]'); },
    activities: async p => { await closeDrawers(p); await nav(p, 'activities'); },
    'most-overdue': p => choose(p, 'HSE Plan'),
    'tender-performance': p => p.click('#nav-tenderperf'),
    awarded: p => choose(p, 'Three'),
    'open-visits': async p => { await p.evaluate(() => window.closeTenderWinView && window.closeTenderWinView()); await nav(p, 'visits'); },
    'visit-open': p => p.click('#v-visits [onclick="openRegisterVisit()"]'),
    'visit-save': async p => {
      await p.fill('#vf-date', TODAY());
      await p.fill('#vf-client', 'Straits Chemicals Bhd (DEMO)');
      await p.locator('#vf-rep-grid input[value="Eric Sao"]').check();
      await p.locator('#vf-contacts-wrap .vf-cname').first().fill('Daniel Wong');
      await p.locator('#vf-contacts-wrap .vf-cpos').first().fill('Plant Manager');
      await p.fill('#vf-purpose', 'Heat exchanger cleaning scope');
      await p.selectOption('#vf-status', 'Pending Follow-up');
      await p.click('[onclick="submitRegisterVisit()"]');
    },
    'wrap-up': next
  }
};

/**
 * Plays one lesson from the picker to "Lesson complete". `shot(name)` is
 * called after each step, for screenshots. Returns the steps played.
 */
const DEMO_BOOK = require('path').join(__dirname, '..', 'public', 'tutorial', 'demo', 'Equipment-Rates-DEMO.xlsx');
const inputs = p => p.evaluate(() => window.CrmsTutorial.captured.inputs);
async function opened(p, id) { await p.waitForFunction(i => document.getElementById(i) && document.getElementById(i).open, id, { timeout: 5000 }); }

Object.assign(PLAYS, {
  database: {
    'open-equipment': p => nav(p, 'equipment-rates'),
    'search-crane': p => p.fill('#equipment-rates-search', 'crane'),
    'lowest-crane': async p => { await choose(p, 'Mega Hoist Rental'); await refused(p); await choose(p, 'RM 2,950.00'); },
    'add-equipment': p => p.click('#equipment-rates-add'),
    'save-equipment': async p => {
      const { equipment: e } = await inputs(p);
      await opened(p, 'equipment-rates-editor');
      // The card stays usable while a modal dialog is open.
      await p.click('#tut-card [data-act="hint"]');
      await p.waitForSelector('#equipment-rates-editor #tut-card .tut-box.hint');
      await p.fill('#equipment-rates-input-supplier', e.supplier);
      await p.fill('#equipment-rates-input-equipment', e.equipment);
      await p.fill('#equipment-rates-input-uom', e.uom);
      await p.fill('#equipment-rates-input-1', '280');
      await p.click('#equipment-rates-save');
      await refused(p);
      await p.fill('#equipment-rates-input-1', '2800');
      await p.click('#equipment-rates-save');
    },
    'upload-preview': async p => {
      await p.fill('#equipment-rates-search', '');
      await p.setInputFiles('#equipment-rates-file', { name: 'My-Rates.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: require('fs').readFileSync(DEMO_BOOK) });
      await refused(p);
      await p.setInputFiles('#equipment-rates-file', DEMO_BOOK);
    },
    'read-preview': p => choose(p, 'Forklift 3 tonne'),
    'cancel-preview': p => p.click('#equipment-rates-cancel'),
    'open-bom': p => nav(p, 'bapteec-bom'),
    'bom-search': async p => { await p.fill('#bom-search', 'MS-2045'); await choose(p, 'Serial BP-1001'); },
    'open-inquiry': p => nav(p, 'bapteec-inquiry'),
    'add-inquiry': p => p.click('#inq-add'),
    'save-inquiry': async p => {
      const { inquiry: q } = await inputs(p);
      await opened(p, 'inq-editor');
      for (const f of ['enquiry', 'itemName', 'itemPart', 'model', 'part']) await p.fill('#inq-input-' + f, q[f]);
      await p.fill('#inq-input-cost', '1850');
      await p.fill('#inq-input-price', '2400');
      await p.click('#inq-save');
    },
    'open-swec': p => nav(p, 'swec-code'),
    'create-swec': p => p.click('#swec-create'),
    'save-swec': async p => {
      const { swec: w } = await inputs(p);
      await opened(p, 'swec-editor');
      await p.fill('#swec-input-supplierCode', w.supplierCode);
      await p.selectOption('#swec-input-entity', 'lsb');
      await p.fill('#swec-input-service', w.service);
      await p.fill('#swec-input-applicationStatus', w.applicationStatus);
      await p.fill('#swec-input-validUntil', w.validUntil);
      await p.fill('#swec-input-manufacturer', w.manufacturer);
      await p.click('#swec-save');
      await refused(p);
      await p.selectOption('#swec-input-entity', w.entity);
      await p.click('#swec-save');
    },
    'wrap-up': next
  },
  trading: {
    'open-trading': p => p.click('#nav-trading'),
    'win-rate': p => choose(p, '63%'),
    'filter-lsk': p => p.click('#t-overlay .t-efp[data-te="lsk"]'),
    'lsk-rate': async p => { await choose(p, '63%'); await refused(p); await choose(p, '50%'); },
    'back-all': p => p.click('#t-overlay .t-efp[data-te="all"]'),
    'top-client': p => choose(p, 'Petrolux Refining'),
    margin: p => choose(p, 'RM 159,120.00'),
    'wrap-up': next
  },
  procurement: {
    'open-spp': p => nav(p, 'supplier-po-performance'),
    'pic-filter': p => p.selectOption('#spp-pic', 'Lim Wei Ken'),
    'pic-count': p => choose(p, '2'),
    'show-supplier-orders': p => p.click('#spp-records-panel > summary'),
    'open-details': p => p.locator('#spp-records tr', { hasText: 'SPO-DEMO-002' }).locator('[data-po-details]').click(),
    'add-remark': async p => {
      const { followUp } = await inputs(p);
      await p.fill('#spp-note-text', 'Called supplier.');
      await p.click('#spp-note-save');
      await refused(p);
      await p.fill('#spp-note-text', followUp);
      await p.click('#spp-note-save');
    },
    'close-details': p => p.click('#spp-delivery-cancel'),
    'open-cpp': p => nav(p, 'customer-po-performance'),
    'show-breakdown': p => p.click('#cj-financial > summary'),
    'not-linked': async p => { await p.waitForSelector('#cpp-delivery-chips', { state: 'visible' }); await choose(p, '3'); },
    'open-sourcing': p => nav(p, 'sourcing-quotation-performance'),
    'sq-pic': p => p.selectOption('#sq-pic', 'Lim Wei Ken'),
    'sq-count': p => choose(p, '2'),
    'wrap-up': next
  },
  reports: {
    'open-reports': p => nav(p, 'reports'),
    type: p => p.selectOption('#rep-type', 'monthly'),
    month: async p => {
      const b = await p.evaluate(() => window.CrmsTutorial.captured.posts['report-preview'].body);
      await p.fill('#rep-month', b.year + '-' + String(b.month).padStart(2, '0'));
    },
    generate: p => p.click('button[type="submit"][form="rep-form"]'),
    read: p => choose(p, 'RM 61,000.00'),
    outputs: next,
    history: p => p.click('#rep-tab-history'),
    'wrap-up': next
  }
});

async function playLesson(page, lessonId, { shot } = {}) {
  await page.click('#tut-start');
  await page.click(`[data-start="${lessonId}"]`);
  await page.waitForFunction(id => window.CrmsTutorial && window.CrmsTutorial.state && window.CrmsTutorial.state.lesson.id === id, lessonId, { timeout: 15000 });
  const steps = await page.evaluate(() => window.CrmsTutorial.state.lesson.steps.map(s => s.id));
  const plays = PLAYS[lessonId];
  if (!plays) throw new Error(`No play list for lesson ${lessonId}`);
  for (const id of steps) if (!plays[id]) throw new Error(`No play for ${lessonId} step ${id}`);
  for (let i = 0; i < steps.length; i++) {
    const id = steps[i];
    await page.waitForFunction(n => window.CrmsTutorial.state.index === n, i, { timeout: 5000 });
    if (shot) { await page.waitForTimeout(1300); await shot(`${lessonId}--${String(i + 1).padStart(2, '0')}-${id}`); }
    try { await plays[id](page); }
    catch (e) { throw new Error(`${lessonId} step ${id}: ${e.message}`); }
    try {
      await page.waitForFunction(n => window.CrmsTutorial.state.index > n || window.CrmsTutorial.state.finished, i, { timeout: 8000 });
    } catch (e) {
      const why = await page.evaluate(() => ({ errors: window.CrmsTutorial.state.errors, unknown: window.CrmsTutorial.log.unknown }));
      throw new Error(`${lessonId} step ${id} did not pass: ${JSON.stringify(why)}`);
    }
  }
  await page.waitForSelector('#tut-card [data-act="exit"]');
  if (shot) await shot(`${lessonId}--99-finished`);
  return steps;
}

module.exports = { PLAYS, playLesson };

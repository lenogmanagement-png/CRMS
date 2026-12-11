'use strict';
// The new user tutorial, end to end, against a real CRM on a throwaway database.
//
// 1. The server side: the tutorial cookie refuses writes, progress is per user,
//    and the progress record is never sent to browsers.
// 2. Every lesson is played step by step in Chromium, including deliberate
//    wrong answers. It checks that no save reaches the server, that the
//    sandbox answered every request the screens made, and that the real data
//    is unchanged afterwards.
//
// The browser part needs Chromium and playwright-core (or playwright). It is
// skipped when they are missing. Set TUTORIAL_SHOTS=<folder> to save a
// screenshot of every step (TUTORIAL_SCALE=2 for sharp ones, TUTORIAL_SHOTS_JPEG=1
// for smaller files).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startIsolatedCrm, openBrowser } = require('../scripts/tutorial-server');
const { playLesson } = require('../scripts/tutorial-play');

function browserAvailable() {
  let found = false;
  for (const name of [process.env.PLAYWRIGHT_MODULE, 'playwright-core', 'playwright'].filter(Boolean)) {
    try { require.resolve(name); found = true; break; } catch { /* try the next */ }
  }
  if (!found) return 'playwright-core is not installed (npm i --no-save playwright-core, or set PLAYWRIGHT_MODULE)';
  if (process.env.CHROMIUM_PATH && !fs.existsSync(process.env.CHROMIUM_PATH)) return `CHROMIUM_PATH ${process.env.CHROMIUM_PATH} does not exist`;
  return null;
}

test('tutorial cookie refuses writes; progress is per user and hidden from the store', async () => {
  const crm = await startIsolatedCrm();
  try {
    const cookie = { Cookie: 'crms_tutorial=1', 'Content-Type': 'application/json' };
    const refused = await crm.req('PUT', '/api/store/lenog_crm_clients', JSON.stringify({ value: '[]' }), cookie);
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, 'CRM_TUTORIAL_ACTIVE');
    for (const [method, url] of [['POST', '/api/equipment/rates/records'], ['DELETE', '/api/store/lenog_crm_clients'], ['PATCH', '/api/supplier-po-performance/records/x/delivery']]) {
      const r = await crm.req(method, url, '{}', cookie);
      assert.equal(r.status, 403, `${method} ${url} with the tutorial cookie`);
    }
    // Reads still work with the cookie, and so does the progress record.
    assert.equal((await crm.req('GET', '/api/store', null, { Cookie: 'crms_tutorial=1' })).status, 200);
    const saved = await crm.req('POST', '/api/tutorial/progress', JSON.stringify({ lessonId: 'basics' }), cookie);
    assert.equal(saved.status, 200);
    // Without the cookie a normal save works.
    assert.equal((await crm.req('PUT', '/api/store/lenog_crm_clients', JSON.stringify({ value: '[]' }), { 'Content-Type': 'application/json' })).status, 200);

    const mine = await crm.api('GET', '/api/tutorial/progress');
    assert.deepEqual(mine.progress.map(p => p.lessonId), ['basics']);
    assert.equal((await crm.req('POST', '/api/tutorial/progress', JSON.stringify({ lessonId: 'Not a slug!' }), { 'Content-Type': 'application/json' })).status, 400);
    // The lesson files and the demo workbook are plain static files.
    for (const file of ['/tutorial/sandbox.js', '/tutorial/fixtures-captured.js', '/tutorial/demo/Equipment-Rates-DEMO.xlsx']) {
      assert.equal((await crm.req('GET', file)).status, 200, file);
    }
    const store = await crm.api('GET', '/api/store');
    assert.ok(!Object.keys(store.data).some(k => /tutorial/.test(k)), 'the progress record must not reach browsers');
  } finally { await crm.stop(); }
});

test('every lesson plays through on dummy data without saving anything', { timeout: 15 * 60e3 }, async t => {
  const missing = browserAvailable();
  if (missing) return t.skip(missing);
  const crm = await startIsolatedCrm();
  const shots = process.env.TUTORIAL_SHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const { browser, page, errors } = await openBrowser(crm, { scale: Number(process.env.TUTORIAL_SCALE || 1) });
  const leaks = [];
  page.on('request', r => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) return;
    const ok = (r.method() === 'GET' && /^\/api\/(auth\/(status|session)|tutorial\/progress)$/.test(u.pathname)) ||
      (r.method() === 'POST' && /^\/api\/(auth\/login|tutorial\/progress)$/.test(u.pathname));
    if (!ok) leaks.push(`${r.method()} ${u.pathname}`);
  });
  try {
    await page.goto(crm.base + '/');
    await page.waitForSelector('#tut-start');
    const before = await crm.api('GET', '/api/store');
    leaks.length = 0;
    const lessons = await page.evaluate(() => window.CrmsTutorial.lessons.map(l => l.id));
    assert.deepEqual(lessons, ['basics', 'clients-contacts', 'pipeline', 'tenders', 'database', 'trading', 'procurement', 'reports']);
    for (const id of lessons) {
      await t.test(id, async () => {
        const jpeg = process.env.TUTORIAL_SHOTS_JPEG === '1';
        const shot = shots ? name => page.screenshot(jpeg ? { path: path.join(shots, name + '.jpg'), type: 'jpeg', quality: 82 } : { path: path.join(shots, name + '.png') }) : null;
        await playLesson(page, id, { shot });
        const log = await page.evaluate(() => window.CrmsTutorial.log);
        assert.deepEqual(log.unknown, [], 'every request during the lesson is answered by the sandbox');
        assert.deepEqual(leaks, [], 'no request other than sign in and progress reaches the server');
        // Finish: back to the real CRM.
        await page.click('#tut-card [data-act="exit"]');
        await page.waitForFunction(() => window.CrmsTutorial && !window.CrmsTutorial.active && document.querySelector('#tut-start'));
        assert.ok(!(await page.evaluate(() => document.cookie)).includes('crms_tutorial=1'), 'the tutorial cookie is cleared after the lesson');
        leaks.length = 0;
      });
    }
    const after = await crm.api('GET', '/api/store');
    assert.deepEqual(after.data, before.data, 'real CRM data is unchanged');
    const progress = await crm.api('GET', '/api/tutorial/progress');
    assert.deepEqual(progress.progress.map(p => p.lessonId).sort(), [...lessons].sort());
    assert.deepEqual(errors, [], 'no script errors on the page');
  } finally {
    await browser.close();
    await crm.stop();
  }
});

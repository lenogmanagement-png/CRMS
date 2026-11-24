const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ executablePath: '/repl/tools/bin/chromium', headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    const ids = ['t-quotes-body', 't-po-records', 't-spo-records'];
    await page.setContent(ids.map(id => `<div style="max-height:360px;overflow:auto"><table><tbody id="${id}"></tbody></table></div>`).join(''));
    await page.addScriptTag({ path: path.resolve('public/record-table-pagination.js') });
    for (const id of ids) {
      const fill = async count => page.evaluate(({ id, count }) => {
        document.getElementById(id).innerHTML = count
          ? Array.from({ length: count }, (_, i) => `<tr><td>${i + 1}</td><td>Record ${i + 1}</td></tr>`).join('')
          : '<tr><td colspan="8">No matching records</td></tr>';
        window.paginateRecordTable(id, id);
      }, { id, count });
      const numbers = () => page.locator(`#${id} tr:visible td:first-child`).allTextContents();
      const nav = page.locator(`#${id}-pagination`);
      await fill(23);
      assert.deepEqual(await numbers(), Array.from({ length: 10 }, (_, i) => String(i + 1)));
      assert.equal(await nav.getByRole('button', { name: /previous page/ }).isDisabled(), true);
      await nav.getByRole('button', { name: /next page/ }).click();
      assert.deepEqual(await numbers(), Array.from({ length: 10 }, (_, i) => String(i + 11)));
      await nav.getByRole('button', { name: /next page/ }).click();
      assert.deepEqual(await numbers(), ['21', '22', '23']);
      assert.equal(await nav.getByRole('button', { name: /next page/ }).isDisabled(), true);
      await nav.getByRole('button', { name: /previous page/ }).click();
      assert.equal((await numbers())[0], '11');
      // Filtering/reloading resets the page and does not duplicate controls.
      await fill(4);
      assert.deepEqual(await numbers(), ['1', '2', '3', '4']);
      assert.equal(await nav.count(), 1);
      assert.equal(await nav.getByRole('button', { name: /next page/ }).isDisabled(), true);
      await fill(10);
      assert.equal((await numbers()).length, 10);
      assert.equal(await nav.getByRole('button', { name: /next page/ }).isDisabled(), true);
      await fill(0);
      assert.deepEqual(await numbers(), ['No matching records']);
      assert.equal(await nav.getByRole('status').textContent(), '0 records');
      console.log(`${id}: pagination, numbering, reset and empty state passed`);
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("browser-parsed inline scripts are complete JavaScript", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  let count = 0;
  // HTML ends a script at the first literal closing tag, even inside JS strings.
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/.test(match[1])) continue;
    count += 1;
    assert.doesNotThrow(() => new vm.Script(match[2], {
      filename: `index.html inline script ${count}`,
    }));
  }
  assert.ok(count > 0, "the page must contain its application scripts");
  assert.ok(html.indexOf('/reports-presentation.js') < html.indexOf('/reports-ui.js'), "presentation helpers load before the Reports UI");
  assert.equal((html.match(/<script src="\/reports-ui\.js(?:\?v=[a-f0-9]+)?"><\/script>/g) || []).length, 1);
});

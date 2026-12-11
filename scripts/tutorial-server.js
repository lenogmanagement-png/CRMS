'use strict';
// Starts an isolated CRM for the tutorial capture and lesson test: a copy of
// the server code in a temporary folder with a brand new, empty crm.db and one
// administrator. The workspace crm.db is never opened.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

const root = path.resolve(__dirname, '..');
const ADMIN = 'tutorial.admin@lenog.example';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort() {
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function startIsolatedCrm({ env = {} } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'crms-tutorial-'));
  for (const name of fs.readdirSync(root).filter(n => n.endsWith('.js'))) fs.copyFileSync(path.join(root, name), path.join(folder, name));
  for (const name of fs.readdirSync(root)) {
    const full = path.join(root, name);
    if ((name === 'public' || name === 'node_modules' || name.endsWith('-reference')) && fs.existsSync(full)) fs.symlinkSync(fs.realpathSync(full), path.join(folder, name), 'dir');
  }
  fs.copyFileSync(path.join(root, 'package.json'), path.join(folder, 'package.json'));
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  let logs = '';
  const clean = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(SSO_|CRM_OIDC_|CRM_PORTAL_|CRM_AUTH_MODE$)/.test(k)) clean[k] = v;
  const child = spawn(process.execPath, [path.join(folder, 'start.js')], {
    cwd: folder,
    env: { ...clean, PORT: String(port), CRM_PERSIST: '0', REPLIT_DEPLOYMENT: '', DATABASE_URL: '', CRM_SNAPSHOT_DATABASE_URL: '', CRM_RECOVERY_APPROVED_SHA256: '', CRM_ALLOW_INITIAL_SETUP: '1', ADMIN_EMAILS: ADMIN, NODE_ENV: 'development', ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', d => { logs += d; });
  child.stderr.on('data', d => { logs += d; });
  for (let i = 0; i < 400; i++) {
    if (child.exitCode !== null) throw new Error('Isolated CRM failed to start: ' + logs);
    try { if ((await fetch(base + '/api/ready')).status === 200) break; } catch { /* starting */ }
    await delay(50);
    if (i === 399) throw new Error('Isolated CRM did not become ready: ' + logs);
  }
  const api = async (method, url, body, email = ADMIN) => {
    const res = await fetch(base + url, { method, headers: { 'X-User-Email': email, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${text.slice(0, 300)}`);
    return data;
  };
  const raw = async (method, url, body, headers = {}, email = ADMIN) => {
    const res = await fetch(base + url, { method, headers: { 'X-User-Email': email, ...headers }, body });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${text.slice(0, 300)}`);
    return data;
  };
  /** Like raw, but returns { status, body } instead of throwing on an error status. */
  const req = async (method, url, body, headers = {}, email = ADMIN) => {
    const res = await fetch(base + url, { method, headers: { 'X-User-Email': email, ...headers }, body: body == null ? undefined : body });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, body: data };
  };
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; }
    fs.rmSync(folder, { recursive: true, force: true });
  }
  return { base, folder, api, raw, req, stop, admin: ADMIN, logs: () => logs, dbPath: path.join(folder, 'crm.db') };
}

// A browser signed in to the isolated CRM. Uses playwright-core (a CRM
// dependency) and CHROMIUM_PATH, or Playwright's own Chromium if installed.
// TUTORIAL_CDN_DIR serves the page's CDN libraries from local copies, for
// machines without internet access to the CDNs.
async function openBrowser(crm, { email = crm.admin, viewport = { width: 1440, height: 900 }, scale = 1, dismissWelcome = true } = {}) {
  let chromium;
  try { ({ chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')); } catch { ({ chromium } = require('playwright')); }
  const executablePath = process.env.CHROMIUM_PATH || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport, deviceScaleFactor: scale });
  const cdn = process.env.TUTORIAL_CDN_DIR;
  if (cdn) {
    const file = f => fs.readFileSync(path.join(cdn, f));
    await context.route(/cdnjs\.cloudflare\.com\/.*chart\.umd\.min\.js/, r => r.fulfill({ body: file('chart.js-4.4.0/package/dist/chart.umd.js'), contentType: 'application/javascript' }));
    await context.route(/cdnjs\.cloudflare\.com\/.*xlsx\.full\.min\.js/, r => r.fulfill({ body: file('xlsx-0.18.5/package/dist/xlsx.full.min.js'), contentType: 'application/javascript' }));
    await context.route(/cdn\.jsdelivr\.net\/npm\/@tabler\/icons-webfont@[^/]+\/dist\/(.*)/, r => {
      const f = path.join(cdn, 'tabler-icons-webfont-3.19.0/package/dist', new URL(r.request().url()).pathname.split('/dist/')[1]);
      if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
      return r.fulfill({ body: fs.readFileSync(f), contentType: f.endsWith('.css') ? 'text/css' : 'font/woff2' });
    });
    await context.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
  }
  await context.addInitScript(([e, dismiss]) => {
    try { localStorage.setItem('lenog_session_email', e); if (dismiss) localStorage.setItem('crms.tutorial.welcome.dismissed:' + e, '1'); } catch { /* ignore */ }
  }, [email, dismissWelcome]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('dialog', d => d.accept());
  return { browser, context, page, errors };
}

module.exports = { startIsolatedCrm, openBrowser, ADMIN };

'use strict';
// Workspace preview sign-in: off in production, code protected, existing
// accounts only, and a cookie that works inside Replit's preview frame.
// Integration cases run on a temporary copy of crm.db.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const Database = require('better-sqlite3');
const sso = require('../portal-sso');
const devLogin = require('../dev-login');
const root = path.resolve(__dirname, '..');
const delay = ms => new Promise(r => setTimeout(r, ms));

const CODE = 'preview-test-code';
const DEV = 'preview-test.replit.dev';
const PORTAL = {
  SSO_ISSUER: 'https://portal.example.test/api', SSO_CLIENT_ID: 'crm', SSO_CLIENT_SECRET: 'client-secret-for-tests',
  SSO_REDIRECT_URI: 'https://crm.example.test/api/auth/lenog/callback', SSO_PORTAL_URL: 'https://portal.example.test/app',
  SESSION_SECRET: 'workspace-session-secret-0123456789abcdefgh',
};
const WORKSPACE = { ...PORTAL, REPLIT_DEV_DOMAIN: DEV, DEV_LOGIN_CODE: CODE };
const quiet = fn => { const { log, warn } = console, lines = []; console.log = console.warn = (...a) => lines.push(a.join(' ')); try { return { value: fn(), lines }; } finally { Object.assign(console, { log, warn }); } };

test('preview sign-in is off anywhere but a workspace whose Portal callback is elsewhere', () => {
  const allowed = extra => { const env = { ...WORKSPACE, ...extra }; return devLogin.allowed(sso.configuration(env), env); };
  assert.equal(allowed({}), true);
  for (const [name, extra] of Object.entries({
    deployment: { REPLIT_DEPLOYMENT: '1' }, production: { NODE_ENV: 'production' }, 'durable persistence': { CRM_PERSIST: '1' },
    'no workspace': { REPLIT_DEV_DOMAIN: '' }, 'Portal not configured': { SSO_CLIENT_SECRET: '' },
    'legacy mode': { CRM_AUTH_MODE: 'legacy' }, 'hybrid mode': { CRM_AUTH_MODE: 'hybrid' },
    'callback registered for this workspace': { SSO_REDIRECT_URI: `https://${DEV}/api/auth/lenog/callback` },
  })) assert.equal(allowed(extra), false, name);
});

test('code: a pinned code is never logged, a short one is replaced, wrong codes lock for 15 minutes', () => {
  let clock = 1000;
  const make = extra => { const env = { ...WORKSPACE, ...extra }; return quiet(() => devLogin.create(sso.configuration(env), env, () => clock)); };
  const pinned = make({});
  assert.ok(!pinned.lines.join('\n').includes(CODE));
  const short = make({ DEV_LOGIN_CODE: 'abc' });
  assert.equal(short.value.check('abc'), 'wrong');
  assert.equal(short.value.check(short.lines.join('\n').match(/Code: ([0-9a-f]{10})/)[1]), 'ok');
  for (let i = 0; i < 10; i++) assert.equal(pinned.value.check(i ? 'nope' : undefined), 'wrong');
  assert.equal(pinned.value.check(CODE), 'locked');
  clock += 15 * 60 * 1000 + 1;
  assert.equal(pinned.value.check(CODE), 'ok');
});

async function boot(t, extra) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lenog-dev-login-'));
  const source = new Database(path.join(root, 'crm.db'), { readonly: true, fileMustExist: true });
  await source.backup(path.join(folder, 'crm.db')); source.close();
  for (const name of fs.readdirSync(root).filter(n => n.endsWith('.js'))) fs.copyFileSync(path.join(root, name), path.join(folder, name));
  for (const name of ['public', 'node_modules', 'swec-reference']) fs.symlinkSync(path.join(root, name), path.join(folder, name), 'dir');
  const db = new Database(path.join(folder, 'crm.db'));
  const users = db.prepare('SELECT * FROM app_users ORDER BY name COLLATE NOCASE').all();
  const admin = users.find(u => u.active && JSON.parse(u.perms).admin?.edit), other = users.find(u => u.active && u.email !== admin.email);
  db.prepare('UPDATE app_users SET active=0 WHERE email=?').run(other.email); db.close();
  const listener = net.createServer().listen(0, '127.0.0.1'); await once(listener, 'listening');
  const port = listener.address().port; await new Promise(r => listener.close(r));
  let logs = '';
  const child = spawn(process.execPath, [path.join(folder, 'start.js')], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: String(port), CRM_PERSIST: '0', REPLIT_DEPLOYMENT: '', NODE_ENV: '', DATABASE_URL: '', CRM_SNAPSHOT_DATABASE_URL: '', CRM_ALLOW_INITIAL_SETUP: '', ADMIN_EMAILS: '', CRM_AUTH_MODE: '', ...WORKSPACE, ...extra } });
  child.stdout.on('data', d => logs += d); child.stderr.on('data', d => logs += d);
  t.after(async () => { if (child.exitCode === null) { const e = once(child, 'exit'); child.kill('SIGTERM'); await e; } fs.rmSync(folder, { recursive: true, force: true }); });
  const request = (url, o = {}) => fetch(`http://127.0.0.1:${port}${url}`, { redirect: 'manual', ...o, signal: AbortSignal.timeout(15000) });
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 400) throw Error('startup failed: ' + logs);
    try { if ((await request('/api/ready')).status === 200) break; } catch {}
    await delay(25);
  }
  const signIn = body => request(devLogin.PATH, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const count = () => { const d = new Database(path.join(folder, 'crm.db'), { readonly: true }); try { return d.prepare('SELECT count(*) n FROM app_users').get().n; } finally { d.close(); } };
  return { request, signIn, admin, other, users, count, logs: () => logs };
}

test('workspace preview: sign in, use the CRM, sign out', { timeout: 60000 }, async t => {
  const h = await boot(t);
  const status = await (await h.request('/api/auth/status')).json();
  assert.equal(status.portal.oidcLogin, devLogin.PATH, 'the page opens the preview sign-in, not the Portal');
  assert.equal((await (await h.request('/api/store')).json()).loginUrl, devLogin.PATH);
  const form = await h.request(devLogin.PATH + '?return_to=' + encodeURIComponent('/?v="><script>x'));
  assert.equal(form.status, 200);
  assert.ok(!(await form.text()).includes('"><script>x'), 'return path is escaped');

  assert.equal((await h.signIn({ code: 'wrong' })).status, 401);
  assert.equal((await h.signIn({ code: CODE, email: 'stranger@example.test' })).status, 403);
  assert.equal((await h.signIn({ code: CODE, email: h.other.email })).status, 403, 'disabled account');
  assert.equal(h.count(), h.users.length, 'no account created');
  assert.equal((await h.signIn({ code: CODE, return_to: 'https://evil.example' })).headers.get('location'), '/');

  const res = await h.signIn({ code: CODE, return_to: '/?v=proposals' });
  assert.equal(res.status, 303); assert.equal(res.headers.get('location'), '/?v=proposals');
  assert.match(res.headers.get('set-cookie'), /^lenog_crm_session=.*HttpOnly; Secure; SameSite=None; Partitioned/);
  const headers = { Cookie: res.headers.get('set-cookie').split(';')[0] };
  assert.equal((await (await h.request('/api/auth/session', { headers })).json()).user.email, h.admin.email);
  assert.equal((await h.request('/api/store', { headers })).status, 200);
  assert.equal((await h.request('/api/auth/logout', { method: 'POST', headers: { ...headers, Origin: 'https://evil.example' } })).status, 403, 'cross-origin writes stay refused');
  const out = await h.request('/api/auth/logout', { method: 'POST', headers });
  assert.equal(out.status, 200); assert.equal((await out.json()).logoutUrl, undefined, 'sign out stays in the preview');
  assert.equal((await h.request('/api/store', { headers })).status, 401);
  assert.ok(!h.logs().includes(CODE));
});

test('without a workspace the route does not exist and Portal sign-in is unchanged', { timeout: 60000 }, async t => {
  const h = await boot(t, { REPLIT_DEV_DOMAIN: '' });
  const status = await (await h.request('/api/auth/status')).json();
  assert.equal(status.portal.oidcLogin, '/api/auth/lenog/login'); assert.equal(status.portal.name, 'LENOG Portal');
  assert.notEqual((await h.request(devLogin.PATH)).status, 200);
  const res = await h.signIn({ code: CODE });
  assert.equal(res.status, 401); assert.equal(res.headers.get('set-cookie'), null);
});

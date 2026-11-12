'use strict';
// LENOG Portal OIDC (authorization code + PKCE) against a local mock IdP.
// The mock is SIMULATED: it stands in for the real Portal IdP, whose values are
// not available in this workspace. CRM runs on a temporary copy of crm.db; the
// live database is hashed before/after and must be unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const Database = require('better-sqlite3');
const root = path.resolve(__dirname, '..');
const delay = ms => new Promise(r => setTimeout(r, ms));
const freePort = async () => { const l = net.createServer().listen(0, '127.0.0.1'); await once(l, 'listening'); const p = l.address().port; await new Promise(r => l.close(r)); return p; };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
const CLIENT_ID = 'lenog-crm', CLIENT_SECRET = 'mock-client-secret-0123456789abcdefghij';

function mockIdp(port, crmBase) {
  const issuer = `http://127.0.0.1:${port}`;
  const k1 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }), k2 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = (k, kid) => ({ ...k.publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' });
  const mode = { user: null, error: null, claims: {}, kid: 'k1', key: k1.privateKey, keys: [jwk(k1, 'k1')], header: {}, issuer, tokenRequests: 0, authorizeRequests: 0 };
  const codes = new Map();
  const sign = (claims, kid = mode.kid, key = mode.key, header = mode.header) => {
    const data = b64({ alg: 'RS256', typ: 'JWT', kid, ...header }) + '.' + b64(claims);
    return data + '.' + (header.alg === 'none' ? '' : crypto.sign('sha256', Buffer.from(data), key).toString('base64url'));
  };
  const redirectUri = crmBase + '/api/auth/oidc/callback';
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    const json = (s, d) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    if (url.pathname === '/.well-known/openid-configuration') return json(200, { issuer: mode.issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token', jwks_uri: issuer + '/jwks', end_session_endpoint: issuer + '/logout', code_challenge_methods_supported: ['S256'], id_token_signing_alg_values_supported: ['RS256'] });
    if (url.pathname === '/jwks') return json(200, { keys: mode.keys });
    if (url.pathname === '/authorize') {
      mode.authorizeRequests++;
      const p = Object.fromEntries(url.searchParams);
      if (p.client_id !== CLIENT_ID || p.redirect_uri !== redirectUri || p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge || '') || !p.state || !p.nonce || !(p.scope || '').split(' ').includes('openid')) return json(400, { error: 'invalid_request' });
      const back = new URL(p.redirect_uri);
      if (mode.error) { back.searchParams.set('error', mode.error); back.searchParams.set('state', p.state); }
      else { const code = crypto.randomBytes(16).toString('hex'); codes.set(code, { ...p, email: mode.user }); back.searchParams.set('code', code); back.searchParams.set('state', p.state); }
      res.writeHead(302, { Location: back.toString() }); return res.end();
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      mode.tokenRequests++;
      let body = ''; for await (const c of req) body += c;
      const p = Object.fromEntries(new URLSearchParams(body));
      const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
      if (auth !== `${CLIENT_ID}:${CLIENT_SECRET}`) return json(401, { error: 'invalid_client' });
      const c = codes.get(p.code); codes.delete(p.code);
      if (!c || p.grant_type !== 'authorization_code' || p.redirect_uri !== c.redirect_uri) return json(400, { error: 'invalid_grant' });
      if (crypto.createHash('sha256').update(p.code_verifier || '').digest('base64url') !== c.code_challenge) return json(400, { error: 'invalid_grant', error_description: 'PKCE' });
      const t = now();
      return json(200, { token_type: 'Bearer', access_token: 'opaque', id_token: sign({ iss: issuer, aud: CLIENT_ID, sub: 'portal-' + c.email, email: c.email, email_verified: true, iat: t, exp: t + 300, nonce: c.nonce, ...mode.claims }) });
    }
    json(404, {});
  });
  return { server, mode, issuer, k1, k2, jwk, sign, listen: () => new Promise(r => server.listen(port, '127.0.0.1', r)) };
}

function contents(db) {
  return Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({ name }) => [name, crypto.createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '" ORDER BY rowid').all())).digest('hex')]));
}

async function setup(t, extraEnv = {}) {
  const crmPort = await freePort(), idpPort = await freePort();
  const crmBase = 'http://127.0.0.1:' + crmPort;
  const idp = mockIdp(idpPort, crmBase); await idp.listen();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lenog-oidc-'));
  const source = new Database(path.join(root, 'crm.db'), { readonly: true, fileMustExist: true });
  const baseline = contents(source);
  await source.backup(path.join(folder, 'crm.db'));
  for (const name of fs.readdirSync(root).filter(n => n.endsWith('.js'))) fs.copyFileSync(path.join(root, name), path.join(folder, name));
  for (const name of ['public', 'node_modules', 'swec-reference']) fs.symlinkSync(path.join(root, name), path.join(folder, name), 'dir');
  const users = source.prepare('SELECT * FROM app_users').all();
  const admin = users.find(u => u.active && JSON.parse(u.perms).admin?.edit);
  const other = users.find(u => u.active && u.email !== admin.email);
  { const db = new Database(path.join(folder, 'crm.db')); db.prepare('UPDATE app_users SET active=0 WHERE email=?').run(other.email); db.close(); } // temp copy only
  let child, logs = '';
  t.after(async () => {
    if (child && child.exitCode === null) { const e = once(child, 'exit'); child.kill('SIGTERM'); await e; }
    idp.server.close();
    try { assert.deepEqual(contents(source), baseline, 'live crm.db unchanged'); } finally { source.close(); fs.rmSync(folder, { recursive: true, force: true }); }
  });
  const env = { ...process.env, PORT: String(crmPort), CRM_PERSIST: '0', REPLIT_DEPLOYMENT: '', DATABASE_URL: '', CRM_SNAPSHOT_DATABASE_URL: '', CRM_RECOVERY_APPROVED_SHA256: '', CRM_ALLOW_INITIAL_SETUP: '', ADMIN_EMAILS: '',
    CRM_AUTH_MODE: 'portal', CRM_SESSION_SECRET: 'crm-test-session-secret-0123456789abcdefgh', CRM_PORTAL_URL: 'https://portal.example.test/',
    CRM_OIDC_ISSUER: idp.issuer, CRM_OIDC_CLIENT_ID: CLIENT_ID, CRM_OIDC_CLIENT_SECRET: CLIENT_SECRET, CRM_OIDC_REDIRECT_URI: crmBase + '/api/auth/oidc/callback',
    CRM_PORTAL_ISSUER: '', CRM_PORTAL_AUDIENCE: '', CRM_PORTAL_JWT_SECRET: '', CRM_PORTAL_JWT_PUBLIC_KEY: '', ...extraEnv };
  child = spawn(process.execPath, [path.join(folder, 'start.js')], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => logs += d); child.stderr.on('data', d => logs += d);
  const request = (url, o = {}) => fetch(url.startsWith('http') ? url : crmBase + url, { redirect: 'manual', ...o, signal: AbortSignal.timeout(15000) });
  for (let i = 0; i < 400; i++) { if (child.exitCode !== null) throw Error('startup failed: ' + logs); try { if ((await request('/api/ready')).status === 200) break; } catch {} await delay(25); }
  const cookieOf = (res, name) => (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).find(c => c.startsWith(name + '=')) || '';
  // One full code flow without a browser. Returns the callback response.
  async function flow(email, { returnTo = '/', tamper } = {}) {
    idp.mode.user = email;
    const login = await request('/api/auth/oidc/login?return_to=' + encodeURIComponent(returnTo));
    assert.equal(login.status, 302, 'login redirects to IdP');
    const stateCookie = cookieOf(login, 'lenog_crm_oidc');
    assert.ok(stateCookie, 'state cookie set');
    const authorize = await request(login.headers.get('location'));
    assert.equal(authorize.status, 302, 'IdP accepted the authorization request');
    let callback = authorize.headers.get('location');
    let cookie = stateCookie;
    if (tamper) ({ callback, cookie } = tamper({ callback, cookie }));
    return { res: await request(callback, { headers: cookie ? { Cookie: cookie } : {} }), callback, stateCookie, login };
  }
  return { idp, admin, other, request, flow, cookieOf, crmBase, users, folder, logs: () => logs };
}

test('OIDC: Portal identity reaches the CRM dashboard with existing account and permissions', { timeout: 120000 }, async t => {
  const h = await setup(t);
  const { idp, admin, request, flow, cookieOf } = h;

  await t.test('status advertises OIDC sign-in; launch-token route is not offered', async () => {
    const st = await (await request('/api/auth/status')).json();
    assert.equal(st.authMode, 'portal'); assert.equal(st.portal.oidcLogin, '/api/auth/oidc/login'); assert.equal(st.portal.launch, false);
    assert.equal((await request('/api/auth/portal/launch', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=x' })).status, 404);
  });

  let session;
  await t.test('authorization request carries PKCE S256, state, nonce, exact redirect URI and openid scope', async () => {
    const login = await request('/api/auth/oidc/login');
    const u = new URL(login.headers.get('location'));
    assert.equal(u.origin + u.pathname, idp.issuer + '/authorize');
    const p = Object.fromEntries(u.searchParams);
    assert.equal(p.response_type, 'code'); assert.equal(p.client_id, 'lenog-crm'); assert.equal(p.code_challenge_method, 'S256');
    assert.equal(p.redirect_uri, h.crmBase + '/api/auth/oidc/callback'); assert.ok(p.scope.split(' ').includes('openid'));
    assert.ok(p.state.length >= 43 && p.nonce.length >= 43 && p.code_challenge.length === 43);
    assert.ok(!u.toString().includes(CLIENT_SECRET), 'client secret never in the browser redirect');
    assert.match(login.headers.get('set-cookie'), /lenog_crm_oidc=.*Path=\/api\/auth\/oidc; HttpOnly; Secure; SameSite=Lax; Max-Age=600/);
  });

  await t.test('valid Portal user: callback signs in the existing CRM account (no new users)', async () => {
    const before = h.users.length;
    const { res } = await flow(admin.email.toUpperCase(), { returnTo: '/?v=proposals' });
    assert.equal(res.status, 303); assert.equal(res.headers.get('location'), '/?v=proposals');
    session = cookieOf(res, 'lenog_crm_session');
    assert.ok(session);
    assert.match((res.headers.getSetCookie() || []).join('\n'), /lenog_crm_oidc=; Path=\/api\/auth\/oidc.*Max-Age=0/, 'state cookie cleared');
    const s = await (await request('/api/auth/session', { headers: { Cookie: session } })).json();
    assert.equal(s.user.email, admin.email);
    assert.equal((await request('/api/admin/users', { headers: { Cookie: session } })).status, 200, 'existing admin permission applies');
    const db = new Database(path.join(h.folder, 'crm.db'), { readonly: true });
    assert.equal(db.prepare('SELECT count(*) n FROM app_users').get().n, before, 'no account created'); db.close();
  });

  await t.test('state, PKCE, replay and IdP errors are rejected without a session', async () => {
    const cases = {
      'state mismatch': ({ callback, cookie }) => ({ callback: callback.replace(/state=[^&]+/, 'state=forged'), cookie }),
      'missing state cookie': ({ callback }) => ({ callback, cookie: '' }),
      'forged state cookie': ({ callback, cookie }) => ({ callback, cookie: cookie.slice(0, -3) + 'abc' }),
    };
    for (const [name, tamper] of Object.entries(cases)) {
      const { res } = await flow(admin.email, { tamper });
      assert.equal(res.status, 400, name); assert.equal(cookieOf(res, 'lenog_crm_session'), '', name);
    }
    const first = await flow(admin.email);
    assert.equal(first.res.status, 303);
    const replay = await request(first.callback, { headers: { Cookie: first.stateCookie } });
    assert.equal(replay.status, 401, 'replayed callback rejected'); assert.equal(cookieOf(replay, 'lenog_crm_session'), '');
    idp.mode.error = 'login_required';
    const denied = await flow(admin.email);
    assert.equal(denied.res.status, 401); assert.match(await denied.res.text(), /did not complete sign-in/);
    idp.mode.error = null;
  });

  await t.test('ID token validation: issuer, audience, azp, expiry, nonce, signature, alg and key', async () => {
    const t0 = now();
    const bad = {
      'wrong issuer': { claims: { iss: 'https://evil.example' } },
      'wrong audience': { claims: { aud: 'another-app' } },
      'foreign azp': { claims: { aud: ['lenog-crm', 'x'], azp: 'x' } },
      'expired': { claims: { iat: t0 - 900, exp: t0 - 300 } },
      'future iat': { claims: { iat: t0 + 900 } },
      'wrong nonce': { claims: { nonce: 'not-the-nonce' } },
      'unverified email': { claims: { email_verified: false } },
      'unknown key': { kid: 'nope', key: idp.k2.privateKey },
      'bad signature': { kid: 'k1', key: idp.k2.privateKey },
      'alg none': { header: { alg: 'none' } },
      'alg HS256 with public key': { header: { alg: 'HS256' } },
    };
    for (const [name, m] of Object.entries(bad)) {
      Object.assign(idp.mode, { claims: m.claims || {}, kid: m.kid || 'k1', key: m.key || idp.k1.privateKey, header: m.header || {} });
      const { res } = await flow(admin.email);
      assert.equal(res.status, 401, name); assert.equal(cookieOf(res, 'lenog_crm_session'), '', name);
    }
    Object.assign(idp.mode, { claims: {}, kid: 'k1', key: idp.k1.privateKey, header: {} });
  });

  await t.test('key rotation: a new kid published in JWKS is accepted', async () => {
    idp.mode.keys = [idp.jwk(idp.k1, 'k1'), idp.jwk(idp.k2, 'k2')];
    Object.assign(idp.mode, { kid: 'k2', key: idp.k2.privateKey });
    await delay(31000); // allow the CRM's JWKS refetch rate limit (30 s) to pass
    const { res } = await flow(admin.email);
    assert.equal(res.status, 303);
    Object.assign(idp.mode, { kid: 'k1', key: idp.k1.privateKey });
  });

  await t.test('unauthorized Portal users are blocked; nobody is created', async () => {
    const unknown = await flow('not-in-crm@lenog.com.my');
    assert.equal(unknown.res.status, 403); assert.match(await unknown.res.text(), /not on the CRM access list/);
    const disabled = await flow(h.other.email);
    assert.equal(disabled.res.status, 403); assert.equal(cookieOf(disabled.res, 'lenog_crm_session'), '');
  });

  await t.test('expired session points to OIDC sign-in; logout uses the IdP end-session endpoint', async () => {
    const r = await request('/api/store', { headers: { Cookie: 'lenog_crm_session=forged.value' } });
    assert.equal(r.status, 401); assert.equal((await r.json()).loginUrl, '/api/auth/oidc/login');
    const out = await (await request('/api/auth/logout', { method: 'POST', headers: { Cookie: session } })).json();
    const u = new URL(out.logoutUrl);
    assert.equal(u.origin + u.pathname, idp.issuer + '/logout'); assert.equal(u.searchParams.get('client_id'), 'lenog-crm');
    assert.equal((await request('/api/store', { headers: { Cookie: session } })).status, 401, 'session revoked');
  });
});

test('OIDC fails closed: misconfiguration and issuer mismatch', { timeout: 60000 }, async t => {
  const sso = require('../portal-sso');
  const c = sso.configuration({ CRM_AUTH_MODE: 'portal', CRM_OIDC_ISSUER: 'http://evil.example', CRM_SESSION_SECRET: 'x'.repeat(40), CRM_PORTAL_URL: 'https://p.example/' , CRM_OIDC_REDIRECT_URI: 'https://lenog-crms.replit.app/wrong' });
  for (const p of ['CRM_OIDC_ISSUER_INVALID', 'CRM_OIDC_CLIENT_ID_MISSING', 'CRM_OIDC_REDIRECT_URI_PATH_INVALID']) assert.ok(c.problems.includes(p), p);
  assert.equal(c.configured, false);
  const ok = sso.configuration({ CRM_AUTH_MODE: 'portal', CRM_OIDC_ISSUER: 'https://portal.example', CRM_OIDC_CLIENT_ID: 'lenog-crm', CRM_OIDC_CLIENT_SECRET: 's', CRM_OIDC_REDIRECT_URI: 'https://lenog-crms.replit.app/api/auth/oidc/callback', CRM_SESSION_SECRET: 'x'.repeat(40), CRM_PORTAL_URL: 'https://p.example/' });
  assert.deepEqual(ok.problems, []); assert.equal(ok.launchEnabled, false, 'launch tokens not required with OIDC');
  const h = await setup(t);
  h.idp.mode.issuer = 'https://impostor.example';
  const login = await h.request('/api/auth/oidc/login');
  assert.equal(login.status, 503, 'discovery issuer mismatch blocks sign-in');
});

test('browser: open CRM → Portal IdP (valid session) → CRM dashboard, no sign-in screen; IdP refusal does not loop', { timeout: 120000 }, async t => {
  if (!process.env.PLAYWRIGHT_MODULE) return t.skip('Set PLAYWRIGHT_MODULE to an installed playwright-core module');
  const h = await setup(t);
  h.idp.mode.user = h.admin.email;
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => { new MutationObserver(() => { if (document.querySelector('.adm-gate')) window.__GATE_SEEN__ = true; }).observe(document, { childList: true, subtree: true }); });
  await page.goto(h.crmBase + '/api/auth/oidc/login'); // what the Portal tile opens
  await page.waitForSelector('#lenog-back-portal', { timeout: 15000 });
  assert.equal(new URL(page.url()).pathname, '/');
  assert.equal(await page.evaluate(() => window.__LENOG_USER__ && window.__LENOG_USER__.email), h.admin.email);
  assert.equal(await page.evaluate(() => !!window.__GATE_SEEN__), false, 'no CRM sign-in screen');
  assert.equal(h.idp.mode.authorizeRequests, 1);

  // Direct CRM URL with no CRM session: automatic sign-in through the IdP.
  const fresh = await browser.newContext();
  const p2 = await fresh.newPage();
  await p2.goto(h.crmBase + '/?v=dashboard');
  await p2.waitForSelector('#lenog-back-portal', { timeout: 15000 });
  assert.equal(await p2.evaluate(() => window.__LENOG_USER__ && window.__LENOG_USER__.email), h.admin.email, 'bookmark/direct URL lands signed in');
  assert.equal(new URL(p2.url()).search, '?v=dashboard', 'returned to the requested page');

  // IdP refuses (e.g. no Portal session): one attempt, static page, no loop.
  h.idp.mode.error = 'login_required';
  const before = h.idp.mode.authorizeRequests;
  const p3 = await (await browser.newContext()).newPage();
  await p3.goto(h.crmBase + '/');
  await p3.waitForURL(/\/api\/auth\/oidc\/callback/, { timeout: 15000 });
  await delay(3000);
  assert.equal(h.idp.mode.authorizeRequests - before, 1, 'exactly one authorization attempt — no redirect loop');
  assert.match(await p3.textContent('body'), /did not complete sign-in/);
  h.idp.mode.error = null;
  assert.deepEqual(errors, []);
});

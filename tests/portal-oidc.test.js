'use strict';
// LENOG Portal (LOS) OIDC sign-in, per docs/crm-sso-contract.md.
// SIMULATED: a local mock provider mirrors the verified LOS contract
// (issuer path /api, ES256 P-256 JWKS, code+PKCE, `iss` on the authorization
// response, no end_session, access_denied without a system grant, 60 s
// single-use codes). It is not the real Portal. CRM runs on a temporary copy
// of crm.db; the live database is hashed before/after and must be unchanged.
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
const CLIENT_ID = 'crm-client-id-from-los', CLIENT_SECRET = 'mock-client-secret-0123456789abcdefghij';
const PORTAL_HOME = 'https://lenog-operating-system.example.test/app';

function mockLos(port, crmBase) {
  const origin = `http://127.0.0.1:${port}`, issuer = origin + '/api';
  const ec = () => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const k1 = ec(), k2 = ec();
  const jwk = (k, kid) => ({ ...k.publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'ES256' });
  const mode = { user: null, granted: new Set(), sub: null, claims: {}, kid: 'k1', key: k1.privateKey, keys: [jwk(k1, 'k1')], header: {}, issuer, sendIss: true, issValue: null, authorizeRequests: 0 };
  const codes = new Map();
  const sign = claims => {
    const header = { alg: 'ES256', typ: 'JWT', kid: mode.kid, ...mode.header };
    const data = b64(header) + '.' + b64(claims);
    return data + '.' + (header.alg === 'none' ? '' : crypto.sign('sha256', Buffer.from(data), { key: mode.key, dsaEncoding: 'ieee-p1363' }).toString('base64url'));
  };
  const redirectUri = crmBase + '/api/auth/lenog/callback';
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    const json = (s, d) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    if (url.pathname === '/api/.well-known/openid-configuration') return json(200, {
      issuer: mode.issuer, authorization_endpoint: issuer + '/oidc/authorize', token_endpoint: issuer + '/oidc/token', userinfo_endpoint: issuer + '/oidc/userinfo',
      jwks_uri: issuer + '/sso/jwks.json', scopes_supported: ['openid', 'email', 'profile', 'los:systems'], response_types_supported: ['code'], response_modes_supported: ['query'],
      authorization_response_iss_parameter_supported: true, grant_types_supported: ['authorization_code', 'client_credentials'], subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['ES256'], token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'], code_challenge_methods_supported: ['S256'] });
    if (url.pathname === '/api/sso/jwks.json') return json(200, { keys: mode.keys });
    if (url.pathname === '/api/oidc/authorize') {
      mode.authorizeRequests++;
      const p = Object.fromEntries(url.searchParams);
      if (p.client_id !== CLIENT_ID || p.redirect_uri !== redirectUri || p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge || '') || !p.state || !p.nonce || !(p.scope || '').split(' ').includes('openid') || p.response_mode) return json(400, { error: 'invalid_request' });
      const back = new URL(p.redirect_uri);
      back.searchParams.set('state', p.state);
      if (mode.sendIss) back.searchParams.set('iss', mode.issValue || issuer);
      if (!mode.user) back.searchParams.set('error', 'login_required');
      else if (!mode.granted.has(mode.user)) back.searchParams.set('error', 'access_denied');
      else { const code = crypto.randomBytes(16).toString('hex'); codes.set(code, { ...p, email: mode.user, sub: mode.sub || 'acct-' + crypto.createHash('sha256').update(mode.user).digest('hex').slice(0, 12), exp: Date.now() + 60000 }); back.searchParams.set('code', code); }
      res.writeHead(302, { Location: back.toString() }); return res.end();
    }
    if (url.pathname === '/api/oidc/token' && req.method === 'POST') {
      let body = ''; for await (const c of req) body += c;
      const p = Object.fromEntries(new URLSearchParams(body));
      const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
      if (auth !== `${CLIENT_ID}:${CLIENT_SECRET}`) return json(401, { error: 'invalid_client' });
      const c = codes.get(p.code); codes.delete(p.code); // single use
      if (!c || c.exp < Date.now() || p.grant_type !== 'authorization_code' || p.redirect_uri !== c.redirect_uri) return json(400, { error: 'invalid_grant' });
      if (crypto.createHash('sha256').update(p.code_verifier || '').digest('base64url') !== c.code_challenge) return json(400, { error: 'invalid_grant' });
      if (!mode.granted.has(c.email)) return json(400, { error: 'invalid_grant' }); // grant re-checked at redemption
      const t = now();
      return json(200, { token_type: 'Bearer', expires_in: 600, access_token: 'at', id_token: sign({ iss: issuer, aud: CLIENT_ID, sub: c.sub, iat: t, exp: t + 600, nonce: c.nonce, email: c.email.toLowerCase(), email_verified: true, name: 'Employee', ...mode.claims }) });
    }
    json(404, {});
  });
  return { server, mode, issuer, k1, k2, jwk, listen: () => new Promise(r => server.listen(port, '127.0.0.1', r)) };
}

function contents(db) {
  return Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({ name }) => [name, crypto.createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '" ORDER BY rowid').all())).digest('hex')]));
}

async function setup(t, extraEnv = {}) {
  const crmPort = await freePort(), idpPort = await freePort();
  const crmBase = 'http://127.0.0.1:' + crmPort;
  const idp = mockLos(idpPort, crmBase); await idp.listen();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lenog-oidc-'));
  const source = new Database(path.join(root, 'crm.db'), { readonly: true, fileMustExist: true });
  const baseline = contents(source);
  await source.backup(path.join(folder, 'crm.db'));
  for (const name of fs.readdirSync(root).filter(n => n.endsWith('.js'))) fs.copyFileSync(path.join(root, name), path.join(folder, name));
  for (const name of ['public', 'node_modules', 'swec-reference']) fs.symlinkSync(path.join(root, name), path.join(folder, name), 'dir');
  const users = source.prepare('SELECT * FROM app_users').all();
  const admin = users.find(u => u.active && JSON.parse(u.perms).admin?.edit);
  const others = users.filter(u => u.active && u.email !== admin.email);
  const disabled = others[0], second = others[1];
  { const db = new Database(path.join(folder, 'crm.db')); db.prepare('UPDATE app_users SET active=0 WHERE email=?').run(disabled.email); db.close(); } // temp copy only
  for (const u of users) idp.mode.granted.add(u.email);
  let child, logs = '';
  t.after(async () => {
    if (child && child.exitCode === null) { const e = once(child, 'exit'); child.kill('SIGTERM'); await e; }
    idp.server.close();
    try { assert.deepEqual(contents(source), baseline, 'live crm.db unchanged'); } finally { source.close(); fs.rmSync(folder, { recursive: true, force: true }); }
  });
  // Exactly the contract's variables (+ the existing SESSION_SECRET); no CRM_AUTH_MODE.
  const env = { ...process.env, PORT: String(crmPort), CRM_PERSIST: '0', REPLIT_DEPLOYMENT: '', DATABASE_URL: '', CRM_SNAPSHOT_DATABASE_URL: '', CRM_RECOVERY_APPROVED_SHA256: '', CRM_ALLOW_INITIAL_SETUP: '', ADMIN_EMAILS: '',
    CRM_AUTH_MODE: '', CRM_SESSION_SECRET: '', SESSION_SECRET: 'workspace-session-secret-0123456789abcdefgh',
    SSO_ISSUER: idp.issuer, SSO_CLIENT_ID: CLIENT_ID, SSO_CLIENT_SECRET: CLIENT_SECRET, SSO_REDIRECT_URI: crmBase + '/api/auth/lenog/callback', SSO_PORTAL_URL: PORTAL_HOME,
    CRM_OIDC_ISSUER: '', CRM_PORTAL_ISSUER: '', CRM_PORTAL_AUDIENCE: '', CRM_PORTAL_JWT_SECRET: '', CRM_PORTAL_JWT_PUBLIC_KEY: '', CRM_PORTAL_URL: '', CRM_PORTAL_LOGOUT_URL: '', ...extraEnv };
  child = spawn(process.execPath, [path.join(folder, 'start.js')], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => logs += d); child.stderr.on('data', d => logs += d);
  const request = (url, o = {}) => fetch(url.startsWith('http') ? url : crmBase + url, { redirect: 'manual', ...o, signal: AbortSignal.timeout(15000) });
  for (let i = 0; i < 400; i++) { if (child.exitCode !== null) throw Error('startup failed: ' + logs); try { if ((await request('/api/ready')).status === 200) break; } catch {} await delay(25); }
  const cookieOf = (res, name) => (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).find(c => c.startsWith(name + '=')) || '';
  async function flow(email, { returnTo = '/', tamper, sub } = {}) {
    idp.mode.user = email; idp.mode.sub = sub || null;
    const login = await request('/api/auth/lenog/login?return_to=' + encodeURIComponent(returnTo));
    assert.equal(login.status, 302, 'login-start redirects to the Portal');
    const stateCookie = cookieOf(login, 'lenog_crm_oidc');
    const authorize = await request(login.headers.get('location'));
    assert.equal(authorize.status, 302, 'Portal accepted the authorization request');
    let callback = authorize.headers.get('location'), cookie = stateCookie;
    if (tamper) ({ callback, cookie } = tamper({ callback, cookie }));
    return { res: await request(callback, { headers: cookie ? { Cookie: cookie } : {} }), callback, stateCookie };
  }
  const links = () => { const db = new Database(path.join(folder, 'crm.db'), { readonly: true }); try { return JSON.parse(db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_sso_links'").get()?.value || '{}').links || {}; } finally { db.close(); } };
  return { idp, admin, disabled, second, request, flow, cookieOf, crmBase, users, folder, links, logs: () => logs };
}

test('LOS OIDC (simulated): contract configuration, sign-in, account linking and access control', { timeout: 150000 }, async t => {
  const h = await setup(t);
  const { idp, admin, request, flow, cookieOf } = h;

  await t.test('contract variables alone enable Portal-only sign-in; launch-token route stays disabled', async () => {
    const st = await (await request('/api/auth/status')).json();
    assert.equal(st.authMode, 'portal'); assert.equal(st.portal.oidcLogin, '/api/auth/lenog/login'); assert.equal(st.portal.launch, false);
    assert.equal(st.portal.url, PORTAL_HOME);
    assert.equal((await request('/api/auth/portal/launch', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=x' })).status, 404);
    assert.equal((await request('/api/store', { headers: { 'X-User-Email': admin.email } })).status, 401, 'legacy header rejected');
  });

  await t.test('authorization request matches the contract (code, query, PKCE S256, state, nonce, exact redirect)', async () => {
    const login = await request('/api/auth/lenog/login');
    const u = new URL(login.headers.get('location'));
    assert.equal(u.origin + u.pathname, idp.issuer + '/oidc/authorize');
    const p = Object.fromEntries(u.searchParams);
    assert.equal(p.response_type, 'code'); assert.equal(p.response_mode, undefined, 'query mode (default), never form_post');
    assert.equal(p.client_id, CLIENT_ID); assert.equal(p.code_challenge_method, 'S256'); assert.equal(p.scope, 'openid email profile');
    assert.equal(p.redirect_uri, h.crmBase + '/api/auth/lenog/callback');
    assert.ok(p.state.length >= 43 && p.nonce.length >= 43);
    assert.ok(!u.toString().includes(CLIENT_SECRET));
    assert.match(login.headers.get('set-cookie'), /lenog_crm_oidc=.*Path=\/api\/auth\/lenog; HttpOnly; Secure; SameSite=Lax; Max-Age=600/);
  });

  let session;
  await t.test('first sign-in links the existing CRM account by email and stores sub; roles from CRM only', async () => {
    const { res } = await flow(admin.email, { returnTo: '/?v=proposals', sub: 'acct-admin-1' });
    assert.equal(res.status, 303); assert.equal(res.headers.get('location'), '/?v=proposals');
    session = cookieOf(res, 'lenog_crm_session');
    assert.match((res.headers.getSetCookie() || []).join('\n'), /lenog_crm_session=.*HttpOnly; Secure; SameSite=Lax; Max-Age=28800/);
    const s = await (await request('/api/auth/session', { headers: { Cookie: session } })).json();
    assert.equal(s.user.email, admin.email);
    assert.deepEqual(s.user.perms, JSON.parse(JSON.stringify(s.user.perms)));
    assert.equal((await request('/api/admin/users', { headers: { Cookie: session } })).status, 200, 'existing CRM admin role applies');
    assert.equal(h.links()['acct-admin-1'].email, admin.email, 'sub stored');
    const db = new Database(path.join(h.folder, 'crm.db'), { readonly: true });
    assert.equal(db.prepare('SELECT count(*) n FROM app_users').get().n, h.users.length, 'no account created');
    assert.equal(db.prepare("SELECT count(*) n FROM activity_log WHERE summary LIKE '%linked to%'").get().n, 1, 'linking audited');
    db.close();
  });

  await t.test('second sign-in uses the stored sub even if the email claim changes', async () => {
    const { res } = await flow(h.second.email, { sub: 'acct-admin-1' }); // same Portal account, different email claim
    assert.equal(res.status, 303);
    const s = await (await request('/api/auth/session', { headers: { Cookie: cookieOf(res, 'lenog_crm_session') } })).json();
    assert.equal(s.user.email, admin.email, 'sub is authoritative');
  });

  await t.test('another Portal identity cannot take over an already linked CRM account by email', async () => {
    const { res } = await flow(admin.email, { sub: 'acct-attacker' });
    assert.equal(res.status, 403); assert.match(await res.text(), /linked to a different LENOG Portal identity/);
  });

  await t.test('Portal denials and expired state/code show clear pages and never a session', async () => {
    idp.mode.granted.delete(h.second.email);
    const denied = await flow(h.second.email);
    assert.equal(denied.res.status, 403); assert.match(await denied.res.text(), /has not been given access to LENOG CRM/);
    idp.mode.granted.add(h.second.email);
    const loginRequired = await flow(null);
    assert.equal(loginRequired.res.status, 401); assert.match(await loginRequired.res.text(), /Sign in to the LENOG Portal first/);
    const first = await flow(admin.email, { sub: 'acct-admin-1' });
    assert.equal(first.res.status, 303);
    const reused = await request(first.callback, { headers: { Cookie: first.stateCookie } });
    assert.equal(reused.status, 401, 'reused callback rejected'); assert.equal(cookieOf(reused, 'lenog_crm_session'), '');
    for (const [name, tamper, status] of [
      ['state mismatch', ({ callback, cookie }) => ({ callback: callback.replace(/state=[^&]+/, 'state=forged'), cookie }), 400],
      ['missing state cookie', ({ callback }) => ({ callback, cookie: '' }), 400],
      ['forged state cookie', ({ callback, cookie }) => ({ callback, cookie: cookie.slice(0, -3) + 'abc' }), 400],
      ['missing iss on response', ({ callback, cookie }) => ({ callback: callback.replace(/&?iss=[^&]+/, ''), cookie }), 401],
    ]) {
      const { res } = await flow(admin.email, { tamper, sub: 'acct-admin-1' });
      assert.equal(res.status, status, name); assert.equal(cookieOf(res, 'lenog_crm_session'), '', name);
    }
    idp.mode.issValue = 'https://evil.example/api';
    const mixup = await flow(admin.email, { sub: 'acct-admin-1' });
    assert.equal(mixup.res.status, 401, 'mix-up: wrong iss on authorization response'); idp.mode.issValue = null;
  });

  await t.test('ID token validation: ES256 via JWKS, iss, aud, exp, nonce, typ, sub', async () => {
    const t0 = now();
    const cases = {
      'wrong issuer': { claims: { iss: 'https://evil.example/api' } },
      'wrong audience': { claims: { aud: 'another-system' } },
      'expired': { claims: { iat: t0 - 1200, exp: t0 - 600 } },
      'wrong nonce': { claims: { nonce: 'other' } },
      'access token presented as ID token (typ at+jwt)': { header: { typ: 'at+jwt' } },
      'missing sub': { claims: { sub: '' } },
      'unverified email': { claims: { email_verified: false } },
      'unknown key': { kid: 'nope', key: idp.k2.privateKey },
      'wrong key for kid': { kid: 'k1', key: idp.k2.privateKey },
      'alg not advertised (RS256)': { header: { alg: 'RS256' } },
      'alg none': { header: { alg: 'none' } },
    };
    for (const [name, m] of Object.entries(cases)) {
      Object.assign(idp.mode, { claims: m.claims || {}, kid: m.kid || 'k1', key: m.key || idp.k1.privateKey, header: m.header || {} });
      const { res } = await flow(admin.email, { sub: 'acct-admin-1' });
      assert.equal(res.status, 401, name); assert.equal(cookieOf(res, 'lenog_crm_session'), '', name);
    }
    Object.assign(idp.mode, { claims: {}, kid: 'k1', key: idp.k1.privateKey, header: {} });
  });

  await t.test('JWKS rotation: new kid is fetched and accepted', async () => {
    idp.mode.keys = [idp.jwk(idp.k1, 'k1'), idp.jwk(idp.k2, 'k2')];
    Object.assign(idp.mode, { kid: 'k2', key: idp.k2.privateKey });
    await delay(31000); // CRM rate-limits unknown-kid refetches to one per 30 s
    assert.equal((await flow(admin.email, { sub: 'acct-admin-1' })).res.status, 303);
    Object.assign(idp.mode, { kid: 'k1', key: idp.k1.privateKey });
  });

  await t.test('CRM-side blocks: not on CRM access list, or disabled in CRM', async () => {
    idp.mode.granted.add('not-in-crm@lenog.com.my');
    const unknown = await flow('not-in-crm@lenog.com.my');
    assert.equal(unknown.res.status, 403); assert.match(await unknown.res.text(), /not on the CRM access list/);
    const off = await flow(h.disabled.email);
    assert.equal(off.res.status, 403); assert.equal(cookieOf(off.res, 'lenog_crm_session'), '');
    assert.equal(Object.values(h.links()).some(l => l.email === h.disabled.email), false, 'blocked accounts are not linked');
  });

  await t.test('link state is internal: hidden from and immutable through the store API', async () => {
    const data = (await (await request('/api/store', { headers: { Cookie: session } })).json()).data;
    assert.equal('lenog_crm_sso_links' in data, false);
    assert.equal((await request('/api/store/lenog_crm_sso_links', { method: 'PUT', headers: { Cookie: session, 'Content-Type': 'application/json' }, body: JSON.stringify({ value: '{}' }) })).status, 403);
  });

  await t.test('expired session points to login-start; logout ends only the CRM session and links Portal home', async () => {
    const r = await request('/api/store', { headers: { Cookie: 'lenog_crm_session=forged.value' } });
    assert.equal(r.status, 401); assert.equal((await r.json()).loginUrl, '/api/auth/lenog/login');
    const out = await (await request('/api/auth/logout', { method: 'POST', headers: { Cookie: session } })).json();
    assert.equal(out.logoutUrl, PORTAL_HOME, 'no single sign-out; return to Portal home');
    assert.equal((await request('/api/store', { headers: { Cookie: session } })).status, 401, 'CRM session revoked');
  });
});

test('OIDC configuration fails closed', async () => {
  const sso = require('../portal-sso');
  const base = { SSO_ISSUER: 'https://lenog-operating-system.replit.app/api', SSO_CLIENT_ID: 'id', SSO_CLIENT_SECRET: 's', SSO_REDIRECT_URI: 'https://lenog-crms.replit.app/api/auth/lenog/callback', SSO_PORTAL_URL: 'https://lenog-operating-system.replit.app/app', SESSION_SECRET: 'x'.repeat(40) };
  const ok = sso.configuration(base);
  assert.equal(ok.mode, 'portal'); assert.deepEqual(ok.problems, []); assert.equal(ok.launchEnabled, false);
  assert.equal(ok.oidc.discoveryUrl, 'https://lenog-operating-system.replit.app/api/.well-known/openid-configuration');
  const cases = {
    CRM_OIDC_CLIENT_SECRET_MISSING: { SSO_CLIENT_SECRET: '' },
    CRM_OIDC_CLIENT_ID_MISSING: { SSO_CLIENT_ID: '' },
    CRM_OIDC_REDIRECT_URI_PATH_INVALID: { SSO_REDIRECT_URI: 'https://lenog-crms.replit.app/api/auth/oidc/callback' },
    CRM_OIDC_ISSUER_INVALID: { SSO_ISSUER: 'http://lenog-operating-system.replit.app/api' },
    CRM_SESSION_SECRET_WEAK_OR_MISSING: { SESSION_SECRET: 'short' },
    CRM_OIDC_TOKEN_AUTH_INVALID: { CRM_OIDC_TOKEN_AUTH: 'none' },
  };
  for (const [code, change] of Object.entries(cases)) assert.ok(sso.configuration({ ...base, ...change }).problems.includes(code), code);
  assert.equal(sso.configuration({}).mode, 'legacy', 'nothing configured: unchanged legacy behaviour');
});

test('discovery issuer mismatch blocks sign-in', { timeout: 60000 }, async t => {
  const h = await setup(t);
  h.idp.mode.issuer = 'https://impostor.example/api';
  assert.equal((await h.request('/api/auth/lenog/login')).status, 503);
});

test('browser (simulated Portal): card → Portal → CRM dashboard with no login form; direct link; denial without loop', { timeout: 120000 }, async t => {
  if (!process.env.PLAYWRIGHT_MODULE) return t.skip('Set PLAYWRIGHT_MODULE to an installed playwright-core module');
  const h = await setup(t);
  h.idp.mode.user = h.admin.email;
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  t.after(() => browser.close());
  const errors = [];
  const fresh = async () => { const p = await (await browser.newContext()).newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(() => { new MutationObserver(() => { if (document.querySelector('.adm-gate, #adm-g-email, input[type=password]')) window.__LOGIN_UI_SEEN__ = true; }).observe(document, { childList: true, subtree: true }); }); return p; };

  const card = await fresh();
  await card.goto(h.crmBase + '/api/auth/lenog/login'); // the registered login-start address
  await card.waitForSelector('#lenog-back-portal', { timeout: 15000 });
  assert.equal(new URL(card.url()).pathname, '/');
  assert.equal(await card.evaluate(() => window.__LENOG_USER__ && window.__LENOG_USER__.email), h.admin.email);
  assert.equal(await card.evaluate(() => !!window.__LOGIN_UI_SEEN__), false, 'no login form or CRM sign-in screen');
  assert.equal(await card.getAttribute('#lenog-back-portal', 'href'), PORTAL_HOME);

  const direct = await fresh();
  await direct.goto(h.crmBase + '/?v=dashboard');
  await direct.waitForSelector('#lenog-back-portal', { timeout: 15000 });
  assert.equal(await direct.evaluate(() => window.__LENOG_USER__ && window.__LENOG_USER__.email), h.admin.email, 'direct link goes through the Portal');
  assert.equal(new URL(direct.url()).search, '?v=dashboard');

  h.idp.mode.granted.delete(h.admin.email);
  const before = h.idp.mode.authorizeRequests;
  const denied = await fresh();
  await denied.goto(h.crmBase + '/');
  await denied.waitForURL(/\/api\/auth\/lenog\/callback/, { timeout: 15000 });
  await delay(3000);
  assert.equal(h.idp.mode.authorizeRequests - before, 1, 'exactly one attempt — no redirect loop');
  assert.match(await denied.textContent('body'), /has not been given access to LENOG CRM/);
  assert.deepEqual(errors, []);
});

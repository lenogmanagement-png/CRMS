'use strict';
// LENOG Portal SSO: token verification, sessions, routing and data preservation.
// Integration cases run against a temporary consistent backup of crm.db; the
// live database is hashed before and after and must be byte-for-byte unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const Database = require('better-sqlite3');
const sso = require('../portal-sso');
const root = path.resolve(__dirname, '..');
const delay = ms => new Promise(r => setTimeout(r, ms));

const SECRET = 'portal-test-signing-secret-0123456789abcdef';
const SESSION = 'crm-test-session-secret-0123456789abcdefgh';
const BASE_ENV = {
  CRM_AUTH_MODE: 'portal', CRM_PORTAL_JWT_ALG: 'HS256', CRM_PORTAL_JWT_SECRET: SECRET,
  CRM_PORTAL_ISSUER: 'https://portal.example.test', CRM_PORTAL_AUDIENCE: 'lenog-crm',
  CRM_PORTAL_URL: 'https://portal.example.test/', CRM_PORTAL_LOGIN_URL: 'https://portal.example.test/login',
  CRM_PORTAL_LOGOUT_URL: 'https://portal.example.test/logout', CRM_SESSION_SECRET: SESSION,
};
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
function jwt(claims = {}, { alg = 'HS256', key = SECRET, header = {} } = {}) {
  const t = now();
  const body = { iss: BASE_ENV.CRM_PORTAL_ISSUER, aud: 'lenog-crm', iat: t, exp: t + 120, jti: crypto.randomUUID(), sub: 'portal-user-1', email: 'someone@lenog.com.my', ...claims };
  const data = b64({ alg, typ: 'JWT', ...header }) + '.' + b64(body);
  let sig;
  if (alg === 'HS256') sig = crypto.createHmac('sha256', key).update(data).digest();
  else if (alg === 'RS256') sig = crypto.sign('sha256', Buffer.from(data), key);
  else if (alg === 'ES256') sig = crypto.sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' });
  else sig = Buffer.alloc(0);
  return data + '.' + sig.toString('base64url');
}
const quiet = fn => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };
const make = (env = {}, clock) => quiet(() => sso.create({ ...BASE_ENV, ...env }, clock));
const codeOf = fn => { try { fn(); return 'ACCEPTED'; } catch (e) { return e.code; } };

test('launch token verification accepts only correctly signed, scoped, fresh, single-use tokens', () => {
  const s = make();
  assert.equal(s.config.configured, true);
  const ok = s.verifyLaunchToken(jwt({ email: ' Someone@LENOG.com.my ' }));
  assert.equal(ok.email, 'someone@lenog.com.my', 'email normalized for linking');
  const t = now();
  const cases = {
    CRM_SSO_TOKEN_MALFORMED: 'not.a-jwt',
    CRM_SSO_TOKEN_MALFORMED_NONE: jwt({}, { alg: 'none' }),
    CRM_SSO_TOKEN_SIGNATURE_INVALID: jwt({}, { key: 'a-different-secret-that-is-long-enough-000' }),
    CRM_SSO_TOKEN_ISSUER_INVALID: jwt({ iss: 'https://evil.example' }),
    CRM_SSO_TOKEN_AUDIENCE_INVALID: jwt({ aud: 'another-system' }),
    CRM_SSO_TOKEN_EXPIRED: jwt({ iat: t - 400, exp: t - 200 }),
    CRM_SSO_TOKEN_LIFETIME_INVALID: jwt({ exp: t + 3600 }),
    CRM_SSO_TOKEN_NOT_YET_VALID: jwt({ nbf: t + 600 }),
    CRM_SSO_TOKEN_JTI_MISSING: jwt({ jti: undefined }),
    CRM_SSO_TOKEN_EMAIL_MISSING: jwt({ email: 'not-an-email' }),
    CRM_SSO_TOKEN_EMAIL_UNVERIFIED: jwt({ email_verified: false }),
  };
  for (const [code, token] of Object.entries(cases)) assert.equal(codeOf(() => s.verifyLaunchToken(token)), code.replace('_NONE', ''), code); // alg:none has an empty signature segment
  // alg is fixed by configuration: an HS256 token signed with the RSA public key PEM must fail.
  assert.equal(codeOf(() => s.verifyLaunchToken(jwt({}, { header: { alg: 'RS256' } }))), 'CRM_SSO_TOKEN_ALG_REJECTED');
  assert.equal(codeOf(() => s.verifyLaunchToken(jwt({}, { header: { crit: ['x'] } }))), 'CRM_SSO_TOKEN_ALG_REJECTED');
  const once1 = jwt();
  assert.equal(codeOf(() => s.verifyLaunchToken(once1)), 'ACCEPTED');
  assert.equal(codeOf(() => s.verifyLaunchToken(once1)), 'CRM_SSO_TOKEN_REPLAYED');
  assert.equal(codeOf(() => s.verifyLaunchToken(jwt({ aud: ['x', 'lenog-crm'] }))), 'ACCEPTED');
});

test('RS256 and ES256 public-key verification', () => {
  for (const [alg, type, opts] of [['RS256', 'rsa', { modulusLength: 2048 }], ['ES256', 'ec', { namedCurve: 'P-256' }]]) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync(type, opts);
    const s = make({ CRM_PORTAL_JWT_ALG: alg, CRM_PORTAL_JWT_SECRET: '', CRM_PORTAL_JWT_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }).replace(/\n/g, '\\n') });
    assert.equal(s.config.configured, true, alg);
    assert.equal(codeOf(() => s.verifyLaunchToken(jwt({}, { alg, key: privateKey }))), 'ACCEPTED', alg);
    const other = crypto.generateKeyPairSync(type, opts).privateKey;
    assert.equal(codeOf(() => s.verifyLaunchToken(jwt({}, { alg, key: other }))), 'CRM_SSO_TOKEN_SIGNATURE_INVALID', alg);
  }
});

test('misconfiguration fails closed and the default mode is legacy', () => {
  assert.equal(quiet(() => sso.create({})).config.mode, 'legacy');
  assert.equal(quiet(() => sso.create({})).config.sso, false);
  const weak = make({ CRM_PORTAL_JWT_SECRET: 'short', CRM_SESSION_SECRET: '', CRM_PORTAL_ISSUER: '', CRM_PORTAL_URL: 'http://insecure.example' });
  assert.equal(weak.config.configured, false);
  for (const p of ['CRM_PORTAL_JWT_SECRET_WEAK_OR_MISSING', 'CRM_SESSION_SECRET_WEAK_OR_MISSING', 'CRM_PORTAL_ISSUER_MISSING', 'CRM_PORTAL_URL_INVALID']) assert.ok(weak.config.problems.includes(p), p);
  assert.equal(codeOf(() => weak.verifyLaunchToken(jwt())), 'CRM_SSO_NOT_CONFIGURED');
  assert.equal(make({ CRM_AUTH_MODE: 'bogus' }).config.mode, 'legacy');
});

test('sessions: signed, expiring, revocable; return paths stay on this origin', () => {
  const s = make();
  const req = cookie => ({ headers: { cookie } });
  const { cookie, session } = s.issueSession({ email: 'someone@lenog.com.my', sub: 'x' });
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax; Max-Age=28800/);
  const value = cookie.split(';')[0];
  assert.equal(s.readSession(req(value)).session.email, 'someone@lenog.com.my');
  const [name, raw] = value.split('=');
  const [body, mac] = raw.split('.');
  const forged = Buffer.from(JSON.stringify({ ...session, email: 'admin@lenog.com.my' })).toString('base64url');
  assert.equal(s.readSession(req(`${name}=${forged}.${mac}`)).error, 'CRM_SESSION_INVALID');
  assert.equal(make({ CRM_SESSION_SECRET: 'another-session-secret-0123456789abcdefgh' }).readSession(req(value)).error, 'CRM_SESSION_INVALID');
  const past = make({}, () => now() - 30000);
  const expired = past.issueSession({ email: 'someone@lenog.com.my' }).cookie.split(';')[0];
  assert.equal(s.readSession(req(expired)).error, 'CRM_SESSION_EXPIRED');
  s.revoke(session);
  assert.equal(s.readSession(req(value)).error, 'CRM_SESSION_REVOKED');
  assert.deepEqual(s.readSession(req('other=1')), {});
  for (const bad of ['//evil.example', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)', '', '/ x']) assert.equal(s.safeReturnPath(bad), '/', bad);
  assert.equal(s.safeReturnPath('/?v=proposals'), '/?v=proposals');
});

// ── Integration ────────────────────────────────────────────────────────────
function contents(db) {
  return Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({ name }) => [name, crypto.createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '" ORDER BY rowid').all())).digest('hex')]));
}
const schemaRows = db => db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
const schema = db => crypto.createHash('sha256').update(JSON.stringify(schemaRows(db))).digest('hex');

async function harness(t, env) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lenog-sso-'));
  const source = new Database(path.join(root, 'crm.db'), { readonly: true, fileMustExist: true });
  const baseline = contents(source), baseSchema = schema(source), baseRows = schemaRows(source);
  await source.backup(path.join(folder, 'crm.db'));
  for (const name of fs.readdirSync(root).filter(n => n.endsWith('.js'))) fs.copyFileSync(path.join(root, name), path.join(folder, name));
  for (const name of ['public', 'node_modules', 'swec-reference']) fs.symlinkSync(path.join(root, name), path.join(folder, name), 'dir');
  const users = source.prepare('SELECT * FROM app_users').all();
  const listener = net.createServer().listen(0, '127.0.0.1'); await once(listener, 'listening');
  const port = listener.address().port; await new Promise(r => listener.close(r));
  let child, logs = '';
  t.after(async () => {
    if (child && child.exitCode === null) { const e = once(child, 'exit'); child.kill('SIGTERM'); await e; }
    try {
      assert.equal(source.pragma('integrity_check', { simple: true }), 'ok');
      assert.deepEqual(contents(source), baseline, 'every live CRM table remains unchanged');
      assert.equal(schema(source), baseSchema, 'live schema unchanged');
    } finally { source.close(); fs.rmSync(folder, { recursive: true, force: true }); }
  });
  const prepare = fn => { const db = new Database(path.join(folder, 'crm.db')); try { fn(db); } finally { db.close(); } };
  const base = 'http://127.0.0.1:' + port;
  const request = (url, o = {}) => fetch(base + url, { redirect: 'manual', ...o, signal: AbortSignal.timeout(15000) });
  const boot = async () => {
    child = spawn(process.execPath, [path.join(folder, 'start.js')], { cwd: folder, env: { ...process.env, PORT: String(port), CRM_PERSIST: '0', REPLIT_DEPLOYMENT: '', DATABASE_URL: '', CRM_SNAPSHOT_DATABASE_URL: '', CRM_RECOVERY_APPROVED_SHA256: '', CRM_ALLOW_INITIAL_SETUP: '', ADMIN_EMAILS: '', CRM_AUTH_MODE: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', d => logs += d); child.stderr.on('data', d => logs += d);
    for (let i = 0; i < 400; i++) {
      if (child.exitCode !== null) throw Error('startup failed: ' + logs);
      try { if ((await request('/api/ready')).status === 200) return; } catch {}
      await delay(25);
    }
    throw Error('startup timed out: ' + logs);
  };
  const copy = () => { const db = new Database(path.join(folder, 'crm.db'), { readonly: true }); try { return { contents: contents(db), schema: schema(db), rows: schemaRows(db), users: db.prepare('SELECT * FROM app_users ORDER BY email').all() }; } finally { db.close(); } };
  const stop = async () => { if (child && child.exitCode === null) { const e = once(child, 'exit'); child.kill('SIGTERM'); await e; } };
  const kv = () => { const db = new Database(path.join(folder, 'crm.db'), { readonly: true }); try { return db.prepare('SELECT key, value FROM kv_store ORDER BY key').all(); } finally { db.close(); } };
  return { users, baseline, baseSchema, baseRows, prepare, boot, stop, request, copy, kv, logs: () => logs };
}
const launchForm = (token, extra = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://portal.example.test' }, body: new URLSearchParams({ token, ...extra }).toString() });
const cookieOf = res => (res.headers.get('set-cookie') || '').split(';')[0];

test('portal mode: SSO links existing accounts, rejects unauthorized access, preserves data', { timeout: 120000 }, async t => {
  const h = await harness(t, BASE_ENV);
  const admin = h.users.find(u => u.active && JSON.parse(u.perms).admin?.edit);
  const other = h.users.find(u => u.active && u.email !== admin.email);
  assert.ok(admin && other, 'existing accounts available');
  h.prepare(db => db.prepare('UPDATE app_users SET active=0 WHERE email=?').run(other.email)); // temp copy only
  const before = h.copy(), beforeKv = h.kv();
  await h.boot();
  const { request } = h;

  await t.test('status advertises portal mode and Portal links, no secrets', async () => {
    const st = await (await request('/api/auth/status')).json();
    assert.equal(st.authMode, 'portal');
    assert.equal(st.setupRequired, false);
    assert.equal(st.portal.url, 'https://portal.example.test/');
    assert.equal(st.portal.loginUrl, 'https://portal.example.test/login');
    assert.ok(!JSON.stringify(st).includes(SECRET) && !JSON.stringify(st).includes(SESSION));
  });

  await t.test('unauthenticated and legacy-header access is rejected', async () => {
    for (const url of ['/api/store', '/api/admin/users', '/api/tenders', '/api/trading-analytics']) {
      assert.equal((await request(url)).status, 401, url);
      const r = await request(url, { headers: { 'X-User-Email': admin.email } });
      assert.equal(r.status, 401, 'header alone ' + url);
      assert.equal((await r.json()).code, 'CRM_PORTAL_SIGN_IN_REQUIRED');
    }
    const login = await request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: admin.email }) });
    assert.equal(login.status, 401, 'email-only sign-in disabled');
    assert.equal((await request('/api/auth/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'x@lenog.com.my', name: 'X' }) })).status, 409);
    assert.equal((await request('/api/auth/session')).status, 401);
  });

  let cookie;
  await t.test('valid launch signs in the existing account with a secure session', async () => {
    const token = jwt({ email: admin.email.toUpperCase() });
    const res = await request('/api/auth/portal/launch', launchForm(token, { return_to: '//evil.example/x' }));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/', 'open redirect refused');
    assert.match(res.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
    cookie = cookieOf(res);
    const s = await request('/api/auth/session', { headers: { Cookie: cookie } });
    assert.equal(s.status, 200);
    const sj = await s.json();
    assert.equal(sj.user.email, admin.email);
    assert.deepEqual(sj.user.perms, JSON.parse(JSON.stringify(sj.user.perms)));
    assert.equal((await request('/api/store', { headers: { Cookie: cookie } })).status, 200);
    assert.equal((await request('/api/admin/users', { headers: { Cookie: cookie, 'X-User-Email': admin.email } })).status, 200, 'existing permissions retained');
    const silent = await request('/api/auth/login', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: admin.email, silent: true }) });
    assert.equal(silent.status, 200, 'page silent revalidation works with session');
    assert.equal((await request('/api/auth/portal/launch', launchForm(token))).status, 401, 'replay rejected');
    const get = await request('/api/auth/portal/launch?token=' + jwt({ email: admin.email }));
    assert.equal(get.status, 405, 'token in a URL refused by default'); assert.equal(get.headers.get('set-cookie'), null);
    const viaQuery = await request('/api/auth/portal/launch?token=' + jwt({ email: admin.email }), launchForm(''));
    assert.equal(viaQuery.status, 401, 'query-string token ignored on POST');
    const ret = await request('/api/auth/portal/launch', launchForm(jwt({ email: admin.email }), { return_to: '/?v=proposals' }));
    assert.equal(ret.status, 303); assert.equal(ret.headers.get('location'), '/?v=proposals');
  });

  await t.test('identity mismatch, cross-origin writes and forged cookies are rejected', async () => {
    assert.equal((await request('/api/store', { headers: { Cookie: cookie, 'X-User-Email': other.email } })).status, 401);
    const put = (origin) => request('/api/store/lenog_crm_bb_counters', { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ value: '{}' }) });
    const x = await put('https://evil.example');
    assert.equal(x.status, 403); assert.equal((await x.json()).code, 'CRM_ORIGIN_REJECTED');
    const [n, v] = cookie.split('=');
    assert.equal((await request('/api/store', { headers: { Cookie: n + '=' + v.slice(0, -2) + 'xx' } })).status, 401);
  });

  await t.test('unknown, disabled and invalid identities never create users', async () => {
    const unknown = await request('/api/auth/portal/launch', launchForm(jwt({ email: 'not-a-crm-user@lenog.com.my' })));
    assert.equal(unknown.status, 403); assert.equal(unknown.headers.get('set-cookie'), null);
    assert.match(await unknown.text(), /Back to LENOG Portal/);
    assert.equal((await request('/api/auth/portal/launch', launchForm(jwt({ email: other.email })))).status, 403, 'disabled account');
    for (const bad of [jwt({ aud: 'other' }), jwt({}, { key: 'wrong-secret-wrong-secret-wrong-secret-00' }), jwt({}, { alg: 'none' }), '']) {
      const r = await request('/api/auth/portal/launch', launchForm(bad));
      assert.equal(r.status, 401); assert.equal(r.headers.get('set-cookie'), null);
    }
  });

  await t.test('expired and logged-out sessions are refused', async () => {
    const past = make({}, () => now() - 30000).issueSession({ email: admin.email }).cookie.split(';')[0];
    const r = await request('/api/store', { headers: { Cookie: past } });
    assert.equal(r.status, 401);
    const body = await r.json();
    assert.equal(body.code, 'CRM_SESSION_EXPIRED'); assert.equal(body.loginUrl, 'https://portal.example.test/login');
    assert.match(r.headers.get('set-cookie') || '', /Max-Age=0/, 'stale cookie cleared');
    const out = await request('/api/auth/logout', { method: 'POST', headers: { Cookie: cookie } });
    assert.equal(out.status, 200); assert.equal((await out.json()).logoutUrl, 'https://portal.example.test/logout');
    const after = await request('/api/store', { headers: { Cookie: cookie } });
    assert.equal(after.status, 401); assert.equal((await after.json()).code, 'CRM_SESSION_REVOKED');
  });

  await t.test('replay protection and logout revocation persist across a restart; state is hidden and hashed', async () => {
    const token = jwt({ email: admin.email });
    const a = await request('/api/auth/portal/launch', launchForm(token)); assert.equal(a.status, 303);
    const revoked = cookieOf(a);
    const b = await request('/api/auth/portal/launch', launchForm(jwt({ email: admin.email }))); assert.equal(b.status, 303);
    const kept = cookieOf(b);
    assert.equal((await request('/api/auth/logout', { method: 'POST', headers: { Cookie: revoked } })).status, 200);
    await h.stop(); await h.boot();
    assert.equal((await request('/api/auth/portal/launch', launchForm(token))).status, 401, 'spent token still rejected after restart');
    const r = await request('/api/store', { headers: { Cookie: revoked } });
    assert.equal(r.status, 401); assert.equal((await r.json()).code, 'CRM_SESSION_REVOKED', 'logout survives restart');
    const ok = await request('/api/store', { headers: { Cookie: kept } });
    assert.equal(ok.status, 200, 'unrevoked session survives restart');
    assert.equal(Object.keys((await ok.json()).data).includes('lenog_crm_auth_security'), false, 'security state never sent to browsers');
    for (const method of ['PUT', 'DELETE']) {
      const w = await request('/api/store/lenog_crm_auth_security', { method, headers: { Cookie: kept, 'Content-Type': 'application/json' }, body: method === 'PUT' ? JSON.stringify({ value: '{}' }) : undefined });
      assert.equal(w.status, 403, method + ' of security state refused');
    }
    const row = h.kv().find(x => x.key === 'lenog_crm_auth_security');
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
    const sid = JSON.parse(Buffer.from(revoked.split('=')[1].split('.')[0], 'base64url')).sid;
    assert.ok(row && !row.value.includes(payload.jti) && !row.value.includes(sid), 'only hashes stored');
  });

  await t.test('page includes Back to Portal and Portal sign-in handling', async () => {
    const html = await (await request('/')).text();
    for (const marker of ['lenog-back-portal', '/api/auth/session', 'adm-g-portal']) assert.ok(html.includes(marker), marker);
  });

  await t.test('database preservation: no schema change, no new or altered users, business records intact', async () => {
    const after = h.copy();
    // Identical to the pinned schema, except tables a planned migration adds
    // (schema-migrations.js); a development boot creates those directly.
    const planned = new Set(require('../schema-migrations').MIGRATIONS.flatMap(m => Object.keys(m.adds)));
    const key = r => r.type + ':' + r.name, base = new Map(h.baseRows.map(r => [key(r), r.sql]));
    for (const r of after.rows) {
      if (base.has(key(r))) assert.equal(r.sql, base.get(key(r)), 'schema object changed: ' + key(r));
      else assert.ok(planned.has(r.tbl_name), 'unplanned schema object: ' + key(r));
    }
    for (const k of base.keys()) assert.ok(after.rows.some(r => key(r) === k), 'schema object removed: ' + k);
    assert.deepEqual(after.users, before.users, 'no user created, merged or modified by SSO');
    // Allowed differences: sign-in audit rows and the SSO security-state key.
    for (const [table, hash] of Object.entries(before.contents)) if (!['activity_log', 'sqlite_sequence', 'kv_store'].includes(table)) assert.equal(after.contents[table], hash, 'table changed: ' + table);
    assert.deepEqual(h.kv().filter(x => x.key !== 'lenog_crm_auth_security'), beforeKv, 'every business collection in kv_store unchanged');
  });
});

test('legacy (default) and hybrid modes keep existing sign-in working', { timeout: 120000 }, async t => {
  const legacy = await harness(t, {});
  const admin = legacy.users.find(u => u.active && JSON.parse(u.perms).admin?.edit);
  await legacy.boot();
  const st = await (await legacy.request('/api/auth/status')).json();
  assert.equal(st.authMode, 'legacy'); assert.equal(st.portal, null);
  assert.equal((await legacy.request('/api/auth/session')).status, 404);
  assert.equal((await legacy.request('/api/auth/portal/launch', launchForm(jwt({ email: admin.email })))).status, 404);
  assert.equal((await legacy.request('/api/store', { headers: { 'X-User-Email': admin.email } })).status, 200);
  assert.equal((await legacy.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: admin.email, silent: true }) })).status, 200);
});

test('hybrid mode accepts both Portal sessions and the existing sign-in', { timeout: 120000 }, async t => {
  const h = await harness(t, { ...BASE_ENV, CRM_AUTH_MODE: 'hybrid' });
  const admin = h.users.find(u => u.active && JSON.parse(u.perms).admin?.edit);
  await h.boot();
  assert.equal((await h.request('/api/store', { headers: { 'X-User-Email': admin.email } })).status, 200, 'legacy header still works');
  const res = await h.request('/api/auth/portal/launch', launchForm(jwt({ email: admin.email })));
  assert.equal(res.status, 303);
  assert.equal((await h.request('/api/store', { headers: { Cookie: cookieOf(res) } })).status, 200, 'portal session works');
});

test('browser: Portal launch opens the CRM with Back to Portal; no session shows Portal sign-in; expiry returns to sign-in', { timeout: 120000 }, async t => {
  if (!process.env.PLAYWRIGHT_MODULE) return t.skip('Set PLAYWRIGHT_MODULE to an installed playwright-core module');
  const h = await harness(t, BASE_ENV);
  const admin = h.users.find(u => u.active && JSON.parse(u.perms).admin?.edit);
  await h.boot();
  const port = new URL((await h.request('/api/ready')).url).port;
  const base = 'http://localhost:' + port;
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));

  await page.goto(base + '/');
  await page.waitForSelector('#adm-g-portal', { timeout: 15000 });
  assert.equal(await page.getAttribute('#adm-g-portal', 'href'), 'https://portal.example.test/login');
  assert.equal(await page.locator('#adm-g-email').count(), 0, 'no email sign-in form in portal mode');

  // Normal launch: exactly launch → one 303 → dashboard. No request to the
  // Portal (no redirect loop) and the sign-in gate is never rendered.
  const navs = [], portalHits = [];
  page.on('framenavigated', f => { if (f === page.mainFrame()) navs.push(new URL(f.url()).pathname); });
  page.on('request', r => { if (new URL(r.url()).hostname.endsWith('portal.example.test')) portalHits.push(r.url()); });
  await page.addInitScript(() => {
    new MutationObserver(() => { if (document.querySelector('.adm-gate')) window.__GATE_SEEN__ = true; }).observe(document, { childList: true, subtree: true });
  });
  // The Portal page auto-submits the launch form (the supported delivery).
  await page.route('https://portal.example.test/launch-crm', route => route.fulfill({ contentType: 'text/html',
    body: `<form id="f" method="post" action="${base}/api/auth/portal/launch"><input type="hidden" name="token" value="${jwt({ email: admin.email })}"></form><script>document.getElementById('f').submit()</script>` }));
  const landed = page.waitForResponse(r => r.url() === base + '/' && r.request().resourceType() === 'document');
  await page.goto('https://portal.example.test/launch-crm');
  const launchResponse = await landed;
  assert.equal(launchResponse.request().redirectedFrom()?.method(), 'POST', 'single redirect from the POST launch');
  assert.ok(launchResponse.request().redirectedFrom().url().endsWith('/api/auth/portal/launch'), 'no token in the launch URL');
  assert.equal(launchResponse.request().redirectedFrom().redirectedFrom(), null, 'no redirect chain');
  assert.equal(new URL(page.url()).pathname, '/');
  await page.waitForTimeout(1500);
  assert.deepEqual(navs, ['/launch-crm', '/'], 'Portal page then dashboard; no reloads or bounces');
  assert.deepEqual(portalHits.filter(u => !u.endsWith('/launch-crm')), [], 'no round-trip to the Portal after launch');
  assert.equal(await page.evaluate(() => !!window.__GATE_SEEN__), false, 'no intermediate sign-in screen');
  await page.waitForSelector('#lenog-back-portal', { timeout: 15000 });
  assert.equal(await page.getAttribute('#lenog-back-portal', 'href'), 'https://portal.example.test/');
  assert.equal((await page.textContent('#lenog-back-portal')).trim(), 'Home', 'standard shell Home button');
  assert.match(await page.getAttribute('#lenog-back-portal', 'title'), /Back to LENOG Portal/);
  assert.equal(await page.getAttribute('#lenog-back-portal', 'target'), null, 'same tab');
  assert.equal(await page.locator('.adm-gate').count(), 0, 'signed in, no gate');
  const user = await page.evaluate(() => window.__LENOG_USER__ && window.__LENOG_USER__.email);
  assert.equal(user, admin.email);
  const cookies = await context.cookies();
  const c = cookies.find(x => x.name === 'lenog_crm_session');
  assert.ok(c && c.httpOnly && c.sameSite === 'Lax');
  assert.equal(await page.evaluate(() => document.cookie.includes('lenog_crm_session')), false, 'session cookie not readable by scripts');

  // Real Portal delivery: auto-submitted cross-site form POST in a fresh browser.
  const portalContext = await browser.newContext();
  const portalPage = await portalContext.newPage();
  await portalPage.route('https://portal.example.test/launch-crm', route => route.fulfill({ contentType: 'text/html',
    body: `<form id="f" method="post" action="${base}/api/auth/portal/launch"><input type="hidden" name="token" value="${jwt({ email: admin.email })}"></form><script>document.getElementById('f').submit()</script>` }));
  await portalPage.goto('https://portal.example.test/launch-crm');
  await portalPage.waitForURL(base + '/', { timeout: 15000 });
  await portalPage.waitForSelector('#lenog-back-portal', { timeout: 15000 });
  assert.equal(await portalPage.locator('.adm-gate').count(), 0, 'cross-site POST launch lands signed in');
  assert.equal(await portalPage.evaluate(() => window.__LENOG_USER__ && window.__LENOG_USER__.email), admin.email);
  await portalContext.close();

  // Session ends (simulated by an expired cookie): next reload shows the Portal sign-in with a message.
  const expired = make({}, () => now() - 30000).issueSession({ email: admin.email }).cookie.split(';')[0].split('=');
  await context.addCookies([{ name: expired[0], value: expired[1], url: base }]);
  await page.reload();
  await page.waitForSelector('#adm-g-portal', { timeout: 15000 });
  assert.match(await page.textContent('#adm-g-err'), /session has expired/i);
  assert.deepEqual(errors, [], 'no page errors');
});

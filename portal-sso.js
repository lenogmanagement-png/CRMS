'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// LENOG Portal single sign-on for the CRM.
//
// The Portal signs a short-lived JWT launch token for an already authenticated
// Portal identity. The CRM verifies it (fixed algorithm, issuer, audience,
// lifetime, single use), links it to the EXISTING CRM account with the same
// normalized email, and issues its own signed, HttpOnly, expiring session
// cookie. No account is ever created, changed or merged by SSO, and no table
// is added (the production snapshot pins the schema hash).
//
// CRM_AUTH_MODE:
//   legacy (default) — existing email allowlist + X-User-Email; SSO disabled.
//   hybrid           — SSO sessions accepted; legacy email sign-in still works.
//   portal           — SSO only. Bare X-User-Email and email sign-in rejected.
// ─────────────────────────────────────────────────────────────────────────────
const crypto = require('node:crypto');

const MODES = ['legacy', 'hybrid', 'portal'];
const ALGS = { HS256: 'hmac', RS256: 'rsa', ES256: 'ecdsa' };
const COOKIE = 'lenog_crm_session';
const SKEW = 60;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normEmail = e => String(e || '').trim().toLowerCase();
const b64json = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
const fail = code => { throw Object.assign(new Error(code), { code }); };

function safeUrl(value, problems, name, required) {
  if (!value) { if (required) problems.push(name + '_MISSING'); return ''; }
  try {
    const u = new URL(value);
    const local = ['localhost', '127.0.0.1'].includes(u.hostname);
    if (u.protocol === 'https:' || (local && u.protocol === 'http:')) return u.toString();
  } catch {}
  problems.push(name + '_INVALID');
  return '';
}

function configuration(env = process.env) {
  const problems = [];
  // Contract names (docs/crm-sso-contract.md) are primary; CRM_OIDC_* remain accepted.
  const pick = (a, b) => env[a] || env[b] || '';
  const ssoIssuer = pick('SSO_ISSUER', 'CRM_OIDC_ISSUER');
  // Configuring the LENOG Portal OIDC client implies Portal-only sign-in.
  const mode = MODES.includes(env.CRM_AUTH_MODE) ? env.CRM_AUTH_MODE : (env.SSO_ISSUER ? 'portal' : 'legacy');
  if (env.CRM_AUTH_MODE && !MODES.includes(env.CRM_AUTH_MODE)) problems.push('CRM_AUTH_MODE_INVALID');
  const sso = mode !== 'legacy';
  // Two supported Portal mechanisms; either or both may be configured:
  //   launch — Portal-signed JWT delivered by form POST (CRM_PORTAL_*)
  //   oidc   — OIDC authorization code + PKCE against the Portal IdP (CRM_OIDC_*)
  const oidcRequested = sso && !!ssoIssuer;
  const launchRequested = sso && (!oidcRequested || !!(env.CRM_PORTAL_ISSUER || env.CRM_PORTAL_AUDIENCE || env.CRM_PORTAL_JWT_SECRET || env.CRM_PORTAL_JWT_PUBLIC_KEY));
  const alg = env.CRM_PORTAL_JWT_ALG || 'HS256';
  if (launchRequested && !ALGS[alg]) problems.push('CRM_PORTAL_JWT_ALG_UNSUPPORTED');
  let key = null;
  if (launchRequested && ALGS[alg] === 'hmac') {
    const secret = env.CRM_PORTAL_JWT_SECRET || '';
    if (Buffer.byteLength(secret) < 32) problems.push('CRM_PORTAL_JWT_SECRET_WEAK_OR_MISSING');
    else key = Buffer.from(secret);
  } else if (launchRequested && ALGS[alg]) {
    try {
      key = crypto.createPublicKey(String(env.CRM_PORTAL_JWT_PUBLIC_KEY || '').replace(/\\n/g, '\n'));
      const type = key.asymmetricKeyType;
      if ((alg === 'RS256' && type !== 'rsa') || (alg === 'ES256' && type !== 'ec')) { key = null; problems.push('CRM_PORTAL_JWT_PUBLIC_KEY_TYPE_MISMATCH'); }
    } catch { problems.push('CRM_PORTAL_JWT_PUBLIC_KEY_INVALID'); }
  }
  const sessionSecret = env.CRM_SESSION_SECRET || env.SESSION_SECRET || '';
  if (sso && Buffer.byteLength(sessionSecret) < 32) problems.push('CRM_SESSION_SECRET_WEAK_OR_MISSING');
  const issuer = env.CRM_PORTAL_ISSUER || '';
  const audience = env.CRM_PORTAL_AUDIENCE || '';
  if (launchRequested && !issuer) problems.push('CRM_PORTAL_ISSUER_MISSING');
  if (launchRequested && !audience) problems.push('CRM_PORTAL_AUDIENCE_MISSING');
  let oidc = null;
  if (oidcRequested) {
    // Issuer is compared exactly (no trailing-slash normalisation).
    const oidcIssuer = safeUrl(ssoIssuer, problems, 'CRM_OIDC_ISSUER', true) ? ssoIssuer : '';
    const discoveryUrl = safeUrl(env.CRM_OIDC_DISCOVERY_URL, problems, 'CRM_OIDC_DISCOVERY_URL', false) || (oidcIssuer ? oidcIssuer.replace(/\/$/, '') + '/.well-known/openid-configuration' : '');
    const redirectUri = safeUrl(pick('SSO_REDIRECT_URI', 'CRM_OIDC_REDIRECT_URI'), problems, 'CRM_OIDC_REDIRECT_URI', true);
    if (redirectUri && new URL(redirectUri).pathname !== '/api/auth/lenog/callback') problems.push('CRM_OIDC_REDIRECT_URI_PATH_INVALID');
    const clientId = pick('SSO_CLIENT_ID', 'CRM_OIDC_CLIENT_ID');
    if (!clientId) problems.push('CRM_OIDC_CLIENT_ID_MISSING');
    const clientSecret = pick('SSO_CLIENT_SECRET', 'CRM_OIDC_CLIENT_SECRET');
    // The LENOG Portal registers confidential clients only.
    const tokenAuth = env.CRM_OIDC_TOKEN_AUTH || 'client_secret_basic';
    if (!['client_secret_basic', 'client_secret_post'].includes(tokenAuth)) problems.push('CRM_OIDC_TOKEN_AUTH_INVALID');
    if (!clientSecret) problems.push('CRM_OIDC_CLIENT_SECRET_MISSING');
    const scopes = (env.CRM_OIDC_SCOPES || 'openid email profile').split(/\s+/).filter(Boolean);
    if (!scopes.includes('openid')) problems.push('CRM_OIDC_SCOPES_MISSING_OPENID');
    oidc = { issuer: oidcIssuer, discoveryUrl, redirectUri, clientId, clientSecret, tokenAuth, scopes,
      emailClaim: env.CRM_OIDC_EMAIL_CLAIM || 'email',
      postLogoutRedirectUri: safeUrl(env.CRM_OIDC_POST_LOGOUT_REDIRECT_URI, problems, 'CRM_OIDC_POST_LOGOUT_REDIRECT_URI', false) };
  }
  const portalUrl = safeUrl(pick('SSO_PORTAL_URL', 'CRM_PORTAL_URL'), problems, 'CRM_PORTAL_URL', sso);
  const loginUrl = safeUrl(env.CRM_PORTAL_LOGIN_URL, problems, 'CRM_PORTAL_LOGIN_URL', false) || portalUrl;
  const logoutUrl = safeUrl(env.CRM_PORTAL_LOGOUT_URL, problems, 'CRM_PORTAL_LOGOUT_URL', false) || '';
  const int = (v, d, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : d; };
  return {
    mode, sso, alg, key, issuer, audience, portalUrl, loginUrl, logoutUrl, oidc,
    launchEnabled: launchRequested,
    portalName: env.CRM_PORTAL_NAME || 'LENOG Portal',
    emailClaim: env.CRM_PORTAL_EMAIL_CLAIM || 'email',
    tokenMaxAge: int(env.CRM_PORTAL_TOKEN_MAX_AGE_SECONDS, 300, 30, 900),
    sessionTtl: int(env.CRM_SESSION_TTL_SECONDS, 28800, 300, 86400),
    // Tokens in URLs leak into history, logs and Referer: POST only by default.
    allowGetLaunch: env.CRM_PORTAL_ALLOW_GET_LAUNCH === '1',
    sessionKey: sessionSecret ? crypto.createHash('sha256').update('lenog-crm-session\0' + sessionSecret).digest() : null,
    problems,
    configured: sso && problems.length === 0,
  };
}

// Security state (spent launch-token ids, revoked sessions). The default is
// process memory; admin.js supplies a store persisted in the CRM database so
// replay protection and logout survive restarts and redeploys.
function memoryStore() {
  const used = new Map(), revoked = new Map();
  const purge = (map, t) => { for (const [k, exp] of map) if (exp < t) map.delete(k); };
  return {
    consume(jti, exp, t) { purge(used, t); if (used.has(jti)) return false; used.set(jti, exp); return true; },
    revoke(sid, exp, t) { purge(revoked, t); revoked.set(sid, exp); },
    isRevoked(sid, t) { const exp = revoked.get(sid); return exp != null && exp >= t; },
  };
}

function create(env = process.env, now = () => Math.floor(Date.now() / 1000), store = memoryStore()) {
  const config = configuration(env);
  if (config.sso) console.log('crm:', JSON.stringify({ event: 'auth-configuration', mode: config.mode, alg: config.alg, configured: config.configured, problems: config.problems }));

  function verifySignature(alg, data, sig) {
    if (ALGS[alg] === 'hmac') {
      const expected = crypto.createHmac('sha256', config.key).update(data).digest();
      return sig.length === expected.length && crypto.timingSafeEqual(sig, expected);
    }
    const key = ALGS[alg] === 'ecdsa' ? { key: config.key, dsaEncoding: 'ieee-p1363' } : config.key;
    return crypto.verify('sha256', Buffer.from(data), key, sig);
  }

  // Returns { email, sub, jti, exp } or throws with a CRM_SSO_* code.
  function verifyLaunchToken(token) {
    if (!config.configured || !config.launchEnabled) fail('CRM_SSO_NOT_CONFIGURED');
    const parts = String(token || '').split('.');
    if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) fail('CRM_SSO_TOKEN_MALFORMED');
    let header, claims;
    try { header = b64json(parts[0]); claims = b64json(parts[1]); } catch { fail('CRM_SSO_TOKEN_MALFORMED'); }
    if (!header || header.alg !== config.alg || header.crit) fail('CRM_SSO_TOKEN_ALG_REJECTED');
    if (!verifySignature(config.alg, parts[0] + '.' + parts[1], Buffer.from(parts[2], 'base64url'))) fail('CRM_SSO_TOKEN_SIGNATURE_INVALID');
    const t = now();
    if (claims.iss !== config.issuer) fail('CRM_SSO_TOKEN_ISSUER_INVALID');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(config.audience)) fail('CRM_SSO_TOKEN_AUDIENCE_INVALID');
    for (const c of ['exp', 'iat']) if (!Number.isFinite(claims[c])) fail('CRM_SSO_TOKEN_CLAIMS_MISSING');
    if (claims.exp <= t - SKEW) fail('CRM_SSO_TOKEN_EXPIRED');
    if (claims.iat > t + SKEW || t - claims.iat > config.tokenMaxAge + SKEW || claims.exp - claims.iat > config.tokenMaxAge) fail('CRM_SSO_TOKEN_LIFETIME_INVALID');
    if (claims.nbf != null && (!Number.isFinite(claims.nbf) || claims.nbf > t + SKEW)) fail('CRM_SSO_TOKEN_NOT_YET_VALID');
    if (typeof claims.jti !== 'string' || !claims.jti || claims.jti.length > 200) fail('CRM_SSO_TOKEN_JTI_MISSING');
    const email = normEmail(claims[config.emailClaim]);
    if (!EMAIL_RE.test(email)) fail('CRM_SSO_TOKEN_EMAIL_MISSING');
    if (claims.email_verified === false) fail('CRM_SSO_TOKEN_EMAIL_UNVERIFIED');
    if (!store.consume(claims.jti, claims.exp + SKEW, t)) fail('CRM_SSO_TOKEN_REPLAYED');
    return { email, sub: claims.sub == null ? null : String(claims.sub), jti: claims.jti, exp: claims.exp };
  }

  const sign = body => crypto.createHmac('sha256', config.sessionKey).update(body).digest('base64url');
  function issueSession(identity) {
    const iat = now();
    const session = { v: 1, email: identity.email, sub: identity.sub, sid: crypto.randomBytes(16).toString('base64url'), iat, exp: iat + config.sessionTtl };
    const body = Buffer.from(JSON.stringify(session)).toString('base64url');
    return { session, cookie: `${COOKIE}=${body}.${sign(body)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${config.sessionTtl}` };
  }
  const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

  function rawCookie(req) {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return '';
  }
  // { session } when valid; { error } when a cookie is present but unusable; {} when absent.
  function readSession(req) {
    const raw = rawCookie(req);
    if (!raw) return {};
    if (!config.configured) return { error: 'CRM_SSO_NOT_CONFIGURED' };
    const [body, mac] = raw.split('.');
    if (!body || !mac) return { error: 'CRM_SESSION_INVALID' };
    const expected = Buffer.from(sign(body)), given = Buffer.from(mac);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return { error: 'CRM_SESSION_INVALID' };
    let s; try { s = b64json(body); } catch { return { error: 'CRM_SESSION_INVALID' }; }
    if (!s || s.v !== 1 || !s.sid || !EMAIL_RE.test(s.email || '')) return { error: 'CRM_SESSION_INVALID' };
    if (!(s.exp > now())) return { error: 'CRM_SESSION_EXPIRED' };
    if (store.isRevoked(s.sid, now())) return { error: 'CRM_SESSION_REVOKED' };
    return { session: s };
  }
  function revoke(session) { if (session) store.revoke(session.sid, session.exp, now()); }

  // Only a same-origin relative path; never a scheme, host or protocol-relative URL.
  function safeReturnPath(value) {
    const v = String(value || '');
    return /^\/(?![\/\\])[^\s]*$/.test(v) && v.length <= 512 ? v : '/';
  }

  function publicInfo() {
    return {
      authMode: config.mode,
      portal: config.sso ? { name: config.portalName, url: config.portalUrl || null, loginUrl: config.loginUrl || null, logoutUrl: config.logoutUrl || null, configured: config.configured } : (config.portalUrl ? { name: config.portalName, url: config.portalUrl, loginUrl: null, logoutUrl: null, configured: false } : null),
    };
  }

  return { config, verifyLaunchToken, issueSession, clearCookie, readSession, revoke, safeReturnPath, publicInfo, COOKIE };
}

module.exports = { create, configuration, memoryStore, MODES };

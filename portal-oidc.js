'use strict';
// OIDC authorization-code client for LENOG Portal sign-in (RFC 6749 + PKCE
// RFC 7636 S256 + OpenID Connect Core). Used only when CRM_OIDC_ISSUER is set.
//
//   GET /api/auth/lenog/login     → 302 to the Portal authorize endpoint
//   GET /api/auth/lenog/callback  → code exchange, ID token verification
// Matches docs/crm-sso-contract.md (LENOG Portal / LOS OIDC provider).
//
// state, nonce and the PKCE verifier live in a short-lived, HMAC-signed,
// HttpOnly cookie scoped to /api/auth/lenog. The ID token is verified against
// the issuer's JWKS (RS256/ES256; HS256 only with a client secret), with
// exact iss, aud/azp, exp/iat and nonce checks. Nonces are single use.
const crypto = require('node:crypto');

const STATE_COOKIE = 'lenog_crm_oidc';
const STATE_TTL = 600;
const SKEW = 60;
const ASYM = { RS256: 'rsa', ES256: 'ec' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fail = code => { throw Object.assign(new Error(code), { code }); };
const rand = () => crypto.randomBytes(32).toString('base64url');
const b64json = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
function secureUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' || (['localhost', '127.0.0.1'].includes(u.hostname) && u.protocol === 'http:')) return u.toString();
  } catch {}
  return null;
}

function create(oidc, { sessionKey, now = () => Math.floor(Date.now() / 1000), fetchImpl = (...a) => fetch(...a) }) {
  let discovery = null, discoveredAt = 0, jwks = null, jwksAt = 0;
  const mac = body => crypto.createHmac('sha256', sessionKey).update('oidc-state\0' + body).digest('base64url');

  async function getJSON(url, init = {}) {
    const res = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8000) });
    const text = await res.text();
    if (text.length > 1_000_000) fail('CRM_OIDC_RESPONSE_TOO_LARGE');
    let data; try { data = JSON.parse(text); } catch { fail('CRM_OIDC_RESPONSE_INVALID'); }
    return { status: res.status, data };
  }

  async function discover() {
    if (discovery && now() - discoveredAt < 3600) return discovery;
    const { status, data } = await getJSON(oidc.discoveryUrl);
    if (status !== 200 || !data) fail('CRM_OIDC_DISCOVERY_FAILED');
    if (data.issuer !== oidc.issuer) fail('CRM_OIDC_DISCOVERY_ISSUER_MISMATCH');
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) if (!secureUrl(data[k])) fail('CRM_OIDC_DISCOVERY_ENDPOINT_INVALID');
    if (data.end_session_endpoint && !secureUrl(data.end_session_endpoint)) delete data.end_session_endpoint;
    if (Array.isArray(data.code_challenge_methods_supported) && !data.code_challenge_methods_supported.includes('S256')) fail('CRM_OIDC_PKCE_S256_UNSUPPORTED');
    discovery = data; discoveredAt = now();
    return discovery;
  }

  async function keys(force) {
    if (jwks && !force && now() - jwksAt < 600) return jwks;
    if (force && jwks && now() - jwksAt < 30) return jwks; // rate-limit refetch on unknown kid
    const { status, data } = await getJSON((await discover()).jwks_uri);
    if (status !== 200 || !data || !Array.isArray(data.keys)) fail('CRM_OIDC_JWKS_FAILED');
    jwks = data.keys; jwksAt = now();
    return jwks;
  }

  // Build the authorize redirect and the signed state cookie.
  async function begin(returnTo) {
    const d = await discover();
    const state = rand(), nonce = rand(), verifier = rand();
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const url = new URL(d.authorization_endpoint);
    for (const [k, v] of Object.entries({ response_type: 'code', client_id: oidc.clientId, redirect_uri: oidc.redirectUri, scope: oidc.scopes.join(' '), state, nonce, code_challenge: challenge, code_challenge_method: 'S256' })) url.searchParams.set(k, v);
    const body = Buffer.from(JSON.stringify({ s: state, n: nonce, v: verifier, r: returnTo, exp: now() + STATE_TTL })).toString('base64url');
    return { location: url.toString(), cookie: `${STATE_COOKIE}=${body}.${mac(body)}; Path=/api/auth/lenog; HttpOnly; Secure; SameSite=Lax; Max-Age=${STATE_TTL}` };
  }
  const clearStateCookie = () => `${STATE_COOKIE}=; Path=/api/auth/lenog; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

  function readState(req) {
    let raw = '';
    for (const part of String(req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === STATE_COOKIE) raw = part.slice(i + 1).trim(); }
    const [body, sig] = raw.split('.');
    if (!body || !sig || !safeEq(sig, mac(body))) fail('CRM_OIDC_STATE_MISSING');
    let st; try { st = b64json(body); } catch { fail('CRM_OIDC_STATE_MISSING'); }
    if (!(st.exp > now())) fail('CRM_OIDC_STATE_EXPIRED');
    return st;
  }

  async function verifyIdToken(idToken, expectedNonce) {
    const parts = String(idToken || '').split('.');
    if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) fail('CRM_OIDC_ID_TOKEN_MALFORMED');
    let header, claims; try { header = b64json(parts[0]); claims = b64json(parts[1]); } catch { fail('CRM_OIDC_ID_TOKEN_MALFORMED'); }
    const data = Buffer.from(parts[0] + '.' + parts[1]), sig = Buffer.from(parts[2], 'base64url');
    if (header.crit) fail('CRM_OIDC_ID_TOKEN_ALG_REJECTED');
    // An access token (typ at+jwt) must never be accepted as an ID token.
    if (header.typ != null && String(header.typ).toLowerCase() !== 'jwt') fail('CRM_OIDC_ID_TOKEN_TYPE_INVALID');
    const advertised = (await discover()).id_token_signing_alg_values_supported;
    if (Array.isArray(advertised) && !advertised.includes(header.alg)) fail('CRM_OIDC_ID_TOKEN_ALG_REJECTED');
    if (header.alg === 'HS256') {
      if (!oidc.clientSecret) fail('CRM_OIDC_ID_TOKEN_ALG_REJECTED');
      const expected = crypto.createHmac('sha256', oidc.clientSecret).update(data).digest();
      if (!(sig.length === expected.length && crypto.timingSafeEqual(sig, expected))) fail('CRM_OIDC_ID_TOKEN_SIGNATURE_INVALID');
    } else if (ASYM[header.alg]) {
      const pick = list => list.filter(k => k.kty === (header.alg === 'RS256' ? 'RSA' : 'EC') && (!k.use || k.use === 'sig') && (!k.alg || k.alg === header.alg) && (header.kid ? k.kid === header.kid : true));
      let candidates = pick(await keys(false));
      if (!candidates.length) candidates = pick(await keys(true));
      if (!candidates.length || (!header.kid && candidates.length > 1)) fail('CRM_OIDC_ID_TOKEN_KEY_UNKNOWN');
      let key; try { key = crypto.createPublicKey({ key: candidates[0], format: 'jwk' }); } catch { fail('CRM_OIDC_ID_TOKEN_KEY_UNKNOWN'); }
      const ok = crypto.verify('sha256', data, header.alg === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key, sig);
      if (!ok) fail('CRM_OIDC_ID_TOKEN_SIGNATURE_INVALID');
    } else fail('CRM_OIDC_ID_TOKEN_ALG_REJECTED');
    const t = now();
    if (claims.iss !== oidc.issuer) fail('CRM_OIDC_ID_TOKEN_ISSUER_INVALID');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(oidc.clientId)) fail('CRM_OIDC_ID_TOKEN_AUDIENCE_INVALID');
    if ((aud.length > 1 || claims.azp != null) && claims.azp !== oidc.clientId) fail('CRM_OIDC_ID_TOKEN_AZP_INVALID');
    if (!Number.isFinite(claims.exp) || claims.exp <= t - SKEW) fail('CRM_OIDC_ID_TOKEN_EXPIRED');
    if (!Number.isFinite(claims.iat) || claims.iat > t + SKEW) fail('CRM_OIDC_ID_TOKEN_IAT_INVALID');
    if (claims.nbf != null && (!Number.isFinite(claims.nbf) || claims.nbf > t + SKEW)) fail('CRM_OIDC_ID_TOKEN_NOT_YET_VALID');
    if (typeof claims.nonce !== 'string' || !safeEq(claims.nonce, expectedNonce)) fail('CRM_OIDC_ID_TOKEN_NONCE_INVALID');
    const email = String(claims[oidc.emailClaim] || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) fail('CRM_OIDC_ID_TOKEN_EMAIL_MISSING');
    if (claims.email_verified === false) fail('CRM_OIDC_ID_TOKEN_EMAIL_UNVERIFIED');
    if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) fail('CRM_OIDC_ID_TOKEN_SUB_MISSING');
    return { email, sub: claims.sub, exp: claims.exp };
  }

  async function complete(req) {
    if (req.query.error) fail(req.query.error === 'access_denied' ? 'CRM_OIDC_ACCESS_DENIED' : req.query.error === 'login_required' ? 'CRM_OIDC_LOGIN_REQUIRED' : 'CRM_OIDC_AUTHORIZATION_DENIED');
    const st = readState(req);
    if (typeof req.query.state !== 'string' || !safeEq(req.query.state, st.s)) fail('CRM_OIDC_STATE_MISMATCH');
    const d0 = await discover();
    // RFC 9207: the issuer identifies who answered (mix-up attack defence).
    if (d0.authorization_response_iss_parameter_supported ? req.query.iss !== oidc.issuer : (req.query.iss != null && req.query.iss !== oidc.issuer)) fail('CRM_OIDC_RESPONSE_ISSUER_INVALID');
    if (typeof req.query.code !== 'string' || !req.query.code || req.query.code.length > 4096) fail('CRM_OIDC_CODE_MISSING');
    const d = await discover();
    const form = new URLSearchParams({ grant_type: 'authorization_code', code: req.query.code, redirect_uri: oidc.redirectUri, code_verifier: st.v, client_id: oidc.clientId });
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
    if (oidc.tokenAuth === 'client_secret_basic') headers.Authorization = 'Basic ' + Buffer.from(encodeURIComponent(oidc.clientId) + ':' + encodeURIComponent(oidc.clientSecret)).toString('base64');
    if (oidc.tokenAuth === 'client_secret_post') form.set('client_secret', oidc.clientSecret);
    const { status, data } = await getJSON(d.token_endpoint, { method: 'POST', headers, body: form.toString() });
    if (status === 400 && data && data.error === 'invalid_grant') fail('CRM_OIDC_CODE_EXPIRED'); // 60 s single-use codes
    if (status !== 200 || !data || !data.id_token) fail('CRM_OIDC_TOKEN_EXCHANGE_FAILED');
    const identity = await verifyIdToken(data.id_token, st.n);
    return { identity, nonce: st.n, returnTo: st.r };
  }

  function logoutUrl() {
    if (!discovery || !discovery.end_session_endpoint) return null;
    const u = new URL(discovery.end_session_endpoint);
    u.searchParams.set('client_id', oidc.clientId);
    if (oidc.postLogoutRedirectUri) u.searchParams.set('post_logout_redirect_uri', oidc.postLogoutRedirectUri);
    return u.toString();
  }

  return { begin, complete, clearStateCookie, logoutUrl, discover, verifyIdToken, STATE_COOKIE };
}

module.exports = { create };

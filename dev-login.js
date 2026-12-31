'use strict';
// Sign-in for the Replit workspace preview only.
//
// The Portal returns people to the one registered callback, which is the
// published CRM, so Portal sign-in can never finish in the workspace preview.
// This lets a developer in with a code instead, the same way as HRMS, ODOS and
// the Admin System.
//
// All of these must hold, otherwise the routes answer 404 and nothing changes:
//   - not a deployment (REPLIT_DEPLOYMENT unset, NODE_ENV not production, and
//     durable persistence not required);
//   - running in a Replit workspace (REPLIT_DEV_DOMAIN set);
//   - Portal-only sign-in configured with a callback on another host.
// It signs in EXISTING active CRM accounts only and never creates or changes one.
//
// The code is DEV_LOGIN_CODE (8 characters or more). Without it a new code is
// made at every start and printed in the workflow console.
const crypto = require('node:crypto');
const { required } = require('./persistence-config');

const PATH = '/api/auth/dev/login';
const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;

function allowed(config, env = process.env) {
  if (env.REPLIT_DEPLOYMENT || env.NODE_ENV === 'production' || required(env)) return false;
  if (!env.REPLIT_DEV_DOMAIN || !config.configured || config.mode !== 'portal' || !config.oidc) return false;
  return new URL(config.oidc.redirectUri).host !== env.REPLIT_DEV_DOMAIN;
}

const digest = v => crypto.createHash('sha256').update(String(v)).digest();

function create(config, env = process.env, now = Date.now) {
  if (!allowed(config, env)) return null;
  const configured = String(env.DEV_LOGIN_CODE || '').trim();
  const pinned = configured.length >= 8;
  const code = pinned ? configured : crypto.randomBytes(5).toString('hex');
  if (configured && !pinned) console.warn('crm: DEV_LOGIN_CODE is shorter than 8 characters and is ignored.');
  console.log(pinned ? 'crm: preview sign-in is on. Use the DEV_LOGIN_CODE secret.' : `crm: preview sign-in is on. Code: ${code} (changes at every start; set DEV_LOGIN_CODE to keep one)`);

  // Every preview request arrives through one proxy, so wrong codes are counted
  // together rather than per address. A restart clears the count.
  let failures = 0, since = 0;
  function check(given) {
    if (failures && now() - since > WINDOW_MS) failures = 0;
    if (failures >= MAX_FAILURES) return 'locked';
    if (crypto.timingSafeEqual(digest(String(given || '').trim()), digest(code))) { failures = 0; return 'ok'; }
    if (!failures) since = now();
    failures++;
    return 'wrong';
  }

  // Replit shows the preview inside a frame on another site, where browsers drop
  // SameSite=Lax cookies. Partitioned keeps this one tied to that frame.
  const frameCookie = cookie => cookie.replace('SameSite=Lax', 'SameSite=None; Partitioned');

  return { path: PATH, check, frameCookie, publishedUrl: new URL(config.oidc.redirectUri).origin + '/' };
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function page({ error = '', email = '', returnTo = '/', publishedUrl }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LENOG CRM preview sign in</title>
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#eef4f2;color:#1a2b26}main{width:100%;max-width:400px;background:#fff;border-radius:12px;padding:28px;box-shadow:0 8px 30px rgba(0,0,0,.08)}h1{font-size:20px;margin:0 0 8px;color:#03715A}p{font-size:14px;line-height:1.5;margin:0 0 16px;color:#4a5b56}label{display:block;font-size:13px;font-weight:600;margin:0 0 4px}input{width:100%;padding:10px;margin:0 0 14px;border:1px solid #c5d3ce;border-radius:8px;font-size:14px}button{width:100%;padding:11px;border:0;border-radius:8px;background:#03715A;color:#fff;font-size:14px;font-weight:600;cursor:pointer}.err{background:#fdecea;color:#a12622;border-radius:8px;padding:10px}.foot{margin:16px 0 0;font-size:13px}a{color:#03715A}</style></head>
<body><main><h1>Preview sign in</h1><p>This is the Replit preview of LENOG CRM. The code is the DEV_LOGIN_CODE secret, or the one printed in the Start CRM console.</p>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}<form method="post" action="${PATH}"><input type="hidden" name="return_to" value="${esc(returnTo)}">
<label for="code">Preview code</label><input id="code" name="code" type="password" required autofocus autocomplete="off">
<label for="email">CRM account email (optional)</label><input id="email" name="email" type="email" autocomplete="off" value="${esc(email)}" placeholder="Leave empty for the first administrator">
<button type="submit">Sign in</button></form><p class="foot"><a href="${esc(publishedUrl)}" target="_blank" rel="noopener">Open the published CRM</a></p></main></body></html>`;
}

module.exports = { create, allowed, page, PATH };

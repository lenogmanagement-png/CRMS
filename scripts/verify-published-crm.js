'use strict';
// Public GET checks only. No credentials, database access, login or publishing.
// Run AFTER an authorized deployment: node scripts/verify-published-crm.js URL
// A passing result is not a real-user SSO, data, restart or Portal acceptance test.

function origin(value) {
  try {
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
        url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
        url.hostname === 'replit.dev' || url.hostname.endsWith('.replit.dev')) return null;
    return url.origin;
  } catch { return null; }
}

async function verify(value, fetchImpl = fetch) {
  const base = origin(value);
  const checks = [];
  if (!base) return { ready: false, checks, blocking: ['CRM_PRODUCTION_ORIGIN_REQUIRED'] };
  const definitions = [
    ['/api/ready', 'CRM_PUBLISHED_BACKEND_NOT_READY', async response => {
      const body = await response.json();
      return body.ok === true && body.ready === true && body.status === 'ready' &&
        body.database?.healthy === true && body.persisted === true &&
        body.persistence?.required === true && body.persistence?.healthy === true &&
        body.persistence?.connection?.production === true &&
        body.persistence?.connection?.selectedSource === 'DATABASE_URL' &&
        body.persistence?.connection?.snapshotOverrideConfigured === false;
    }],
    ['/', 'CRM_PUBLISHED_FRONTEND_NOT_READY', async response => {
      const body = await response.text();
      return /text\/html/i.test(response.headers.get('content-type') || '') &&
        /<html\b/i.test(body) && /<script\b/i.test(body) && /LENOG/i.test(body);
    }],
    ['/api/auth/status', 'CRM_PUBLISHED_OIDC_NOT_CONFIGURED', async response => {
      const body = await response.json();
      return body.authMode === 'portal' && body.setupRequired === false &&
        body.portal?.configured === true && body.portal?.launch === false &&
        body.portal?.oidcLogin === '/api/auth/lenog/login';
    }],
  ];
  for (const [path, failure, validate] of definitions) {
    let status = null, passed = false;
    try {
      const response = await fetchImpl(base + path, {
        method: 'GET', redirect: 'manual', credentials: 'omit',
        signal: AbortSignal.timeout(30000), headers: { Accept: path === '/' ? 'text/html' : 'application/json' },
      });
      status = response.status;
      passed = status === 200 && await validate(response);
    } catch { /* Never print response bodies, remote messages or credentials. */ }
    checks.push({ path, status, passed, code: passed ? null : failure });
  }
  const blocking = checks.filter(check => !check.passed).map(check => check.code);
  return { ready: blocking.length === 0, checks, blocking,
    scope: 'public HTTP checks only; real-user SSO, permissions, records, restart and stopped-workspace verification remain required' };
}

module.exports = { verify };
if (require.main === module) {
  verify(process.argv[2]).then(result => {
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.ready ? 0 : 1;
  });
}

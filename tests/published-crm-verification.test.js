'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { verify } = require('../scripts/verify-published-crm');

const healthy = () => ({
  ok: true, ready: true, status: 'ready', database: { healthy: true }, persisted: true,
  persistence: { required: true, healthy: true, connection: {
    production: true, selectedSource: 'DATABASE_URL', snapshotOverrideConfigured: false,
  } },
});
const auth = () => ({ authMode: 'portal', setupRequired: false,
  portal: { configured: true, launch: false, oidcLogin: '/api/auth/lenog/login' } });
function fixture(changes = {}, calls = []) {
  return async (url, options) => {
    const path = new URL(url).pathname;
    calls.push({ url, options });
    if (changes[path] instanceof Error) throw changes[path];
    if (changes[path] instanceof Response) return changes[path];
    if (path === '/') return new Response('<html>LENOG CRM<script></script></html>', { headers: { 'content-type': 'text/html' } });
    return Response.json(changes[path] || (path === '/api/ready' ? healthy() : auth()));
  };
}

test('published check uses only credential-free GETs and requires real backend, frontend and OIDC status', async () => {
  const calls = [];
  const result = await verify('https://crm.example.test', fixture({}, calls));
  assert.equal(result.ready, true);
  assert.deepEqual(calls.map(call => new URL(call.url).pathname), ['/api/ready', '/', '/api/auth/status']);
  for (const { options } of calls) {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.body, undefined);
    assert.equal(options.headers.Authorization, undefined);
  }
});

test('preview URLs, credentials and non-origin inputs are rejected before requests', async () => {
  const calls = [];
  for (const url of ['https://x.replit.dev', 'https://user:private@crm.example.test',
    'http://crm.example.test', 'https://crm.example.test/api', 'https://crm.example.test/?token=private',
    'https://crm.example.test/#private', undefined]) {
    const result = await verify(url, fixture({}, calls));
    assert.equal(result.ready, false);
    assert.deepEqual(result.blocking, ['CRM_PRODUCTION_ORIGIN_REQUIRED']);
  }
  assert.equal(calls.length, 0);
});

test('liveness and HTTP 200 placeholders never establish readiness', async () => {
  assert.equal((await verify('https://crm.example.test', fixture({ '/api/ready': { ok: true, ready: false } }))).ready, false);
  assert.equal((await verify('https://crm.example.test', fixture({ '/': new Response('LENOG CRM is unavailable.') }))).ready, false);
  assert.equal((await verify('https://crm.example.test', fixture({ '/api/ready': Response.json(healthy(), { status: 503 }) }))).ready, false);
});

test('unhealthy, development or overridden persistence fails even when ready is true', async () => {
  const candidates = [
    { ...healthy(), database: { healthy: false } },
    { ...healthy(), persisted: false },
    { ...healthy(), persistence: { ...healthy().persistence, healthy: false } },
    ...[{ production: false }, { selectedSource: 'CRM_SNAPSHOT_DATABASE_URL' }, { snapshotOverrideConfigured: true }]
      .map(change => ({ ...healthy(), persistence: { ...healthy().persistence,
        connection: { ...healthy().persistence.connection, ...change } } })),
  ];
  for (const state of candidates) assert.equal((await verify('https://crm.example.test', fixture({ '/api/ready': state }))).ready, false);
});

test('legacy, unconfigured and launch-token authentication cannot pass OIDC checks', async () => {
  const candidates = [{ ...auth(), authMode: 'legacy' }, { ...auth(), setupRequired: true },
    ...[{ configured: false }, { launch: true }, { oidcLogin: null }]
      .map(change => ({ ...auth(), portal: { ...auth().portal, ...change } }))];
  for (const state of candidates) assert.equal((await verify('https://crm.example.test', fixture({ '/api/auth/status': state }))).ready, false);
});

test('redirects, invalid JSON and network errors fail without leaking remote content', async () => {
  const secret = 'private-remote-value';
  const result = await verify('https://crm.example.test', fixture({
    '/api/ready': new Response(secret), '/': new Response(secret, { status: 302, headers: { location: 'https://elsewhere.test' } }),
    '/api/auth/status': new Error(secret),
  }));
  assert.equal(result.ready, false);
  assert.equal(result.blocking.length, 3);
  assert.ok(!JSON.stringify(result).includes(secret));
});

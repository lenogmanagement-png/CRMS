'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { check } = require('../scripts/check-production-config');

const HEX = 'a'.repeat(64), HEX2 = 'b'.repeat(64);
const GOOD = {
  DATABASE_URL: 'postgresql://runtime:pw@db.example-direct.test:5432/lenog_crm_production?sslmode=require',
  CRM_EXPECTED_PRODUCTION_HOST: 'db.example-direct.test', CRM_EXPECTED_PRODUCTION_DATABASE: 'lenog_crm_production',
  CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256: HEX, CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256: HEX2,
  CRM_AUTH_MODE: 'portal', CRM_PORTAL_JWT_ALG: 'HS256', CRM_PORTAL_JWT_SECRET: 'p'.repeat(40),
  CRM_PORTAL_ISSUER: 'https://portal.example.test', CRM_PORTAL_AUDIENCE: 'lenog-crm',
  CRM_PORTAL_URL: 'https://portal.example.test/', CRM_SESSION_SECRET: 's'.repeat(40),
};
const VM = 'deploymentTarget = "vm"';
const quiet = fn => { const l = console.log; console.log = () => {}; try { return fn(); } finally { console.log = l; } };

test('complete production configuration passes without exposing values', () => {
  const r = quiet(() => check(GOOD, VM));
  assert.deepEqual(r.blocking, []); assert.equal(r.ready, true); assert.deepEqual(r.warnings, []);
  const text = JSON.stringify(r);
  for (const secret of ['pw@', 'p'.repeat(40), 's'.repeat(40)]) assert.ok(!text.includes(secret));
});

test('OIDC-only Portal configuration passes the preflight', () => {
  const env = { ...GOOD, CRM_PORTAL_JWT_SECRET: '', CRM_PORTAL_ISSUER: '', CRM_PORTAL_AUDIENCE: '', CRM_PORTAL_JWT_ALG: '',
    CRM_OIDC_ISSUER: 'https://portal.example.test', CRM_OIDC_CLIENT_ID: 'lenog-crm', CRM_OIDC_CLIENT_SECRET: 'c'.repeat(40),
    CRM_OIDC_REDIRECT_URI: 'https://lenog-crms.replit.app/api/auth/oidc/callback' };
  const r = quiet(() => check(env, VM));
  assert.deepEqual(r.blocking, []); assert.ok(!JSON.stringify(r).includes('c'.repeat(40)));
  const missing = quiet(() => check({ ...env, CRM_OIDC_CLIENT_ID: '' }, VM));
  assert.ok(missing.blocking.includes('CRM_OIDC_CLIENT_ID_MISSING'));
});

test('current workspace-style configuration is reported with precise blocking codes', () => {
  const r = quiet(() => check({ DATABASE_URL: 'postgresql://u:pw@helium/heliumdb?sslmode=disable' }, 'deploymentTarget = "cloudrun"'));
  assert.equal(r.ready, false);
  for (const c of ['CRM_DEVELOPMENT_DATABASE_FORBIDDEN', 'CRM_AUTH_MODE_NOT_PORTAL']) assert.ok(r.blocking.includes(c), c);
  assert.ok(r.warnings.includes('CRM_DEPLOYMENT_TARGET_CLOUDRUN_NOT_APPROVED_SINGLE_INSTANCE'));
});

test('each unsafe or missing production setting blocks', () => {
  const cases = {
    CRM_DATABASE_URL_MISSING: { DATABASE_URL: '' },
    CRM_PRODUCTION_DATABASE_UNVERIFIED: { CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256: '' },
    CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH: { CRM_EXPECTED_PRODUCTION_DATABASE: 'other' },
    CRM_PRODUCTION_DIRECT_CONNECTION_REQUIRED: { DATABASE_URL: GOOD.DATABASE_URL.replace('db.example-direct', 'db-pooler.example'), CRM_EXPECTED_PRODUCTION_HOST: 'db-pooler.example.test' },
    CRM_PRODUCTION_OVERRIDE_FORBIDDEN: { CRM_SNAPSHOT_DATABASE_URL: 'postgresql://x@y/z' },
    CRM_RECOVERY_APPROVAL_MUST_BE_UNSET: { CRM_RECOVERY_APPROVED_SHA256: HEX },
    CRM_INITIAL_SETUP_MUST_BE_UNSET: { CRM_ALLOW_INITIAL_SETUP: '1' },
    CRM_PORTAL_JWT_SECRET_WEAK_OR_MISSING: { CRM_PORTAL_JWT_SECRET: 'short' },
    CRM_SESSION_SECRET_MUST_DIFFER_FROM_PORTAL_SECRET: { CRM_SESSION_SECRET: GOOD.CRM_PORTAL_JWT_SECRET },
    CRM_PORTAL_ISSUER_MISSING: { CRM_PORTAL_ISSUER: '' },
    CRM_PORTAL_URL_INVALID: { CRM_PORTAL_URL: 'http://portal.example.test' },
  };
  for (const [code, change] of Object.entries(cases)) {
    const r = quiet(() => check({ ...GOOD, ...change }, VM));
    assert.equal(r.ready, false, code); assert.ok(r.blocking.includes(code), code + ' got ' + r.blocking);
  }
  const hybrid = quiet(() => check({ ...GOOD, CRM_AUTH_MODE: 'hybrid' }, VM));
  assert.ok(hybrid.warnings.includes('CRM_AUTH_MODE_HYBRID_TRUSTS_LEGACY_HEADER'));
  assert.ok(quiet(() => check({ ...GOOD, CRM_PORTAL_ALLOW_GET_LAUNCH: '1' }, VM)).warnings.includes('CRM_PORTAL_GET_LAUNCH_ENABLED_TOKENS_IN_URLS'));
});

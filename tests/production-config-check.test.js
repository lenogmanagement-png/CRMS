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

test('preflight identifies missing and malformed production pins by name without printing values', () => {
  const result = check({ ...GOOD, CRM_EXPECTED_PRODUCTION_HOST: '', CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256: 'malformed-private-value' }, VM);
  assert.deepEqual(result.invalidDatabaseVariables, ['CRM_EXPECTED_PRODUCTION_HOST', 'CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256']);
  assert.deepEqual(result.databaseVariableChecks.CRM_EXPECTED_PRODUCTION_HOST, { present: false, valid: false });
  assert.deepEqual(result.databaseVariableChecks.CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256, { present: true, valid: false });
  assert.deepEqual(result.databaseVariableChecks.CRM_EXPECTED_PRODUCTION_PORT, { present: false, valid: true });
  const serialized = JSON.stringify(result);
  for (const value of [GOOD.DATABASE_URL, GOOD.CRM_PORTAL_JWT_SECRET, GOOD.CRM_SESSION_SECRET, 'malformed-private-value', HEX, HEX2]) assert.ok(!serialized.includes(value));
  assert.deepEqual(check(GOOD, VM).invalidDatabaseVariables, []);
});

test('preflight blocks a migration credential without exposing or changing it', () => {
  const credential = 'postgresql://migration:private-fixture-password@migration.example.test/crm';
  const env = { ...GOOD, LENOG_MIGRATION_DATABASE_URL: credential };
  const before = { ...env };
  const result = check(env, VM);
  assert.equal(result.ready, false);
  assert.deepEqual(result.blocking, ['CRM_MIGRATION_CREDENTIAL_MUST_BE_UNSET']);
  assert.ok(!JSON.stringify(result).includes(credential));
  assert.ok(!JSON.stringify(result).includes('private-fixture-password'));
  assert.deepEqual(env, before);
  assert.equal(check({ ...GOOD, LENOG_MIGRATION_DATABASE_URL: '' }, VM).ready, true);
});

test('OIDC-only Portal configuration passes the preflight', () => {
  // Exactly the docs/crm-sso-contract.md variables (+ SESSION_SECRET); CRM_AUTH_MODE derived.
  const env = { ...GOOD, CRM_AUTH_MODE: '', CRM_PORTAL_JWT_SECRET: '', CRM_PORTAL_ISSUER: '', CRM_PORTAL_AUDIENCE: '', CRM_PORTAL_JWT_ALG: '', CRM_PORTAL_URL: '', CRM_SESSION_SECRET: '',
    SESSION_SECRET: 'w'.repeat(40), SSO_ISSUER: 'https://lenog-operating-system.replit.app/api', SSO_CLIENT_ID: 'crm-client', SSO_CLIENT_SECRET: 'c'.repeat(40),
    SSO_REDIRECT_URI: 'https://lenog-crms.replit.app/api/auth/lenog/callback', SSO_PORTAL_URL: 'https://lenog-operating-system.replit.app/app' };
  const r = quiet(() => check(env, VM));
  assert.deepEqual(r.blocking, []); assert.deepEqual(r.warnings, []); assert.equal(r.authMode, 'portal');
  assert.ok(!JSON.stringify(r).includes('c'.repeat(40)));
  assert.ok(quiet(() => check({ ...env, SSO_CLIENT_ID: '' }, VM)).blocking.includes('CRM_OIDC_CLIENT_ID_MISSING'));
  assert.ok(quiet(() => check({ ...env, SSO_CLIENT_SECRET: '' }, VM)).blocking.includes('CRM_OIDC_CLIENT_SECRET_MISSING'));
  assert.ok(quiet(() => check({ ...env, SSO_REDIRECT_URI: 'https://x.replit.dev/api/auth/lenog/callback' }, VM)).warnings.includes('CRM_SSO_REDIRECT_URI_NOT_PRODUCTION_HOST'));
  assert.ok(quiet(() => check({ ...env, CRM_PORTAL_ISSUER: 'i', CRM_PORTAL_AUDIENCE: 'a', CRM_PORTAL_JWT_SECRET: 'p'.repeat(40) }, VM)).warnings.includes('CRM_PORTAL_LAUNCH_TOKEN_ENABLED_CONTRACT_REQUIRES_DISABLED'));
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

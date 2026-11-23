'use strict';
// Offline production configuration preflight for the LENOG CRM.
// Checks presence and shape of the production settings the CRM requires.
// It never prints secret values, opens crm.db or connects to any database.
// Usage (with the candidate production environment loaded):
//   node scripts/check-production-config.js
const fs = require('node:fs');
const path = require('node:path');
const { configuration, assertProductionConnection } = require('../persistence-config');
const { configuration: ssoConfiguration } = require('../portal-sso');

function check(env = process.env, replitConfig = readReplit()) {
  const blocking = [], warnings = [];
  // Evaluate exactly as a published deployment would.
  const db = configuration({ ...env, REPLIT_DEPLOYMENT: env.REPLIT_DEPLOYMENT || '1' });
  // Names and validation results only. Operators can identify the exact missing
  // pin without disclosing URLs, credentials or approved snapshot fingerprints.
  const databaseVariableChecks = Object.fromEntries([
    ['DATABASE_URL', db.valid],
    ['CRM_EXPECTED_PRODUCTION_HOST', !!db.expectedHost],
    ['CRM_EXPECTED_PRODUCTION_PORT', /^\d+$/.test(db.expectedPort) && Number(db.expectedPort) >= 1 && Number(db.expectedPort) <= 65535],
    ['CRM_EXPECTED_PRODUCTION_DATABASE', !!db.expectedDatabase],
    ['CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256', /^[a-f0-9]{64}$/.test(db.expectedReceipt)],
    ['CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256', /^[a-f0-9]{64}$/.test(db.expectedSchema)],
  ].map(([name, valid]) => [name, { present: !!env[name], valid }]));
  if (!db.connectionString) blocking.push('CRM_DATABASE_URL_MISSING');
  else if (!db.valid) blocking.push('CRM_DATABASE_URL_INVALID');
  else {
    try { assertProductionConnection(db); } catch (e) { blocking.push(e.code || 'CRM_PRODUCTION_DATABASE_UNVERIFIED'); }
  }
  if (env.CRM_RECOVERY_APPROVED_SHA256) blocking.push('CRM_RECOVERY_APPROVAL_MUST_BE_UNSET');
  if (env.CRM_ALLOW_INITIAL_SETUP) blocking.push('CRM_INITIAL_SETUP_MUST_BE_UNSET');
  if (env.CRM_PERSIST === '0') blocking.push('CRM_PERSIST_MUST_NOT_BE_DISABLED');
  // Publishing can sync workspace secrets. A migration credential is for
  // explicit operator inspection/import only, never the published runtime.
  if (env.LENOG_MIGRATION_DATABASE_URL) blocking.push('CRM_MIGRATION_CREDENTIAL_MUST_BE_UNSET');

  const sso = ssoConfiguration(env);
  if (sso.mode === 'legacy') blocking.push('CRM_AUTH_MODE_NOT_PORTAL');
  else if (sso.mode === 'hybrid') warnings.push('CRM_AUTH_MODE_HYBRID_TRUSTS_LEGACY_HEADER');
  for (const p of sso.problems) blocking.push(p);
  if (sso.allowGetLaunch) warnings.push('CRM_PORTAL_GET_LAUNCH_ENABLED_TOKENS_IN_URLS');
  if (sso.oidc && sso.oidc.redirectUri && new URL(sso.oidc.redirectUri).host !== 'lenog-crms.replit.app') warnings.push('CRM_SSO_REDIRECT_URI_NOT_PRODUCTION_HOST');
  if (sso.launchEnabled && sso.oidc) warnings.push('CRM_PORTAL_LAUNCH_TOKEN_ENABLED_CONTRACT_REQUIRES_DISABLED');
  if (sso.sso && env.CRM_SESSION_SECRET && env.CRM_SESSION_SECRET === env.CRM_PORTAL_JWT_SECRET) blocking.push('CRM_SESSION_SECRET_MUST_DIFFER_FROM_PORTAL_SECRET');

  const target = (replitConfig.match(/deploymentTarget\s*=\s*"([^"]+)"/) || [])[1] || 'unknown';
  if (target !== 'vm') warnings.push('CRM_DEPLOYMENT_TARGET_' + target.toUpperCase() + '_NOT_APPROVED_SINGLE_INSTANCE');

  return { ready: blocking.length === 0, blocking: [...new Set(blocking)], warnings, databaseProvider: db.provider, authMode: sso.mode, deploymentTarget: target,
    databaseVariableChecks,
    invalidDatabaseVariables: Object.entries(databaseVariableChecks).filter(([, result]) => !result.valid).map(([name]) => name) };
}

function readReplit() {
  try { return fs.readFileSync(path.join(__dirname, '..', '.replit'), 'utf8'); } catch { return ''; }
}

if (require.main === module) {
  const result = check();
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ready ? 0 : 1;
}
module.exports = { check };

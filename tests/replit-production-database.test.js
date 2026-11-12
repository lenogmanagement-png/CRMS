'use strict';
// Replit-managed production database on the internal `helium` host: accepted
// only when explicitly pinned and never the development database `heliumdb`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { configuration, assertProductionConnection, isDevelopmentDatabase } = require('../persistence-config');
const { inspect } = require('../scripts/inspect-production-target');

const HEX = 'a'.repeat(64), HEX2 = 'b'.repeat(64);
const pinned = (url, extra = {}) => configuration({ REPLIT_DEPLOYMENT: '1', DATABASE_URL: url, CRM_EXPECTED_PRODUCTION_HOST: 'helium',
  CRM_EXPECTED_PRODUCTION_DATABASE: 'crm_production', CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256: HEX, CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256: HEX2, ...extra });

test('pinned Replit production database on helium is accepted; all other pins still enforced', () => {
  assert.doesNotThrow(() => assertProductionConnection(pinned('postgresql://u:p@helium/crm_production?sslmode=disable')));
  const cases = [
    ['postgresql://u:p@helium/heliumdb', { CRM_EXPECTED_PRODUCTION_DATABASE: 'heliumdb' }, 'CRM_DEVELOPMENT_DATABASE_FORBIDDEN'],
    ['postgresql://u:p@helium/crm_production', { CRM_EXPECTED_PRODUCTION_HOST: '' }, 'CRM_DEVELOPMENT_DATABASE_FORBIDDEN'],
    ['postgresql://u:p@helium/crm_production', { CRM_EXPECTED_PRODUCTION_HOST: 'other.example' }, 'CRM_DEVELOPMENT_DATABASE_FORBIDDEN'],
    ['postgresql://u:p@helium./crm_production', {}, 'CRM_DEVELOPMENT_DATABASE_FORBIDDEN'],
    ['postgresql://u:p@helium/other_db', {}, 'CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH'],
    ['postgresql://u:p@helium/crm_production', { CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256: '' }, 'CRM_PRODUCTION_DATABASE_UNVERIFIED'],
    ['postgresql://u:p@helium/crm_production', { CRM_SNAPSHOT_DATABASE_URL: 'postgresql://x@y/z' }, 'CRM_PRODUCTION_OVERRIDE_FORBIDDEN'],
    ['postgresql://u:p@helium/crm_production?host=elsewhere', {}, 'CRM_PRODUCTION_CONNECTION_PARAMETERS_FORBIDDEN'],
  ];
  for (const [url, extra, code] of cases) assert.throws(() => assertProductionConnection(pinned(url, extra)), { code }, url + ' ' + JSON.stringify(extra));
});

test('development database is refused in every form', () => {
  for (const c of [{ host: 'helium', database: 'heliumdb', expectedHost: 'helium' }, { host: 'helium', database: 'x', expectedHost: '' }, { host: 'HELIUM', database: 'x', expectedHost: 'helium' }, { host: 'db.example', database: 'heliumdb', expectedHost: 'db.example' }])
    assert.equal(isDevelopmentDatabase(c), true, JSON.stringify(c));
  assert.equal(isDevelopmentDatabase({ host: 'helium', database: 'crm_production', expectedHost: 'helium' }), false);
  assert.equal(isDevelopmentDatabase({ host: 'db.example', database: 'lenog_crm_production', expectedHost: 'db.example' }), false);
});

test('inspector refuses the development database before connecting, even when pinned', async () => {
  const r = await inspect({ phase: 'pre', connectionString: 'postgresql://u:p@helium/heliumdb?sslmode=disable', expectedHost: 'helium', expectedDatabase: 'heliumdb' });
  assert.equal(r.connected, false); assert.ok(r.blocking.includes('CRM_DEVELOPMENT_DATABASE_FORBIDDEN'));
});

'use strict';

function required(env = process.env) {
  return !!env.REPLIT_DEPLOYMENT || env.CRM_PERSIST === '1';
}

function configuration(env = process.env) {
  const production = !!env.REPLIT_DEPLOYMENT;
  const source = !production && env.CRM_SNAPSHOT_DATABASE_URL ? 'CRM_SNAPSHOT_DATABASE_URL' : 'DATABASE_URL';
  const connectionString = env[source] || '';
  let host = null, database = null, port = null, provider = 'unconfigured', valid = false, routingOverrideConfigured = false;
  try {
    const url = new URL(connectionString);
    routingOverrideConfigured = [...url.searchParams.keys()].some(key => ['host', 'hostaddr', 'port', 'database', 'dbname', 'service'].includes(key.toLowerCase()));
    valid = ['postgres:', 'postgresql:'].includes(url.protocol) && !!url.hostname && !!url.pathname.slice(1);
    if (valid) {
      host = decodeURIComponent(url.hostname);
      database = decodeURIComponent(url.pathname.slice(1));
      port = url.port || '5432';
      provider = host === 'helium' ? 'replit-helium' : host.endsWith('.neon.tech') ? 'neon' : 'postgresql';
    }
  } catch {}
  return { required: required(env), production, source, connectionString, host, database, port, provider, valid, routingOverrideConfigured, recoveryApproval: env.CRM_RECOVERY_APPROVED_SHA256 || '', databaseURLConfigured: !!env.DATABASE_URL, snapshotOverrideConfigured: !!env.CRM_SNAPSHOT_DATABASE_URL,
    expectedHost: env.CRM_EXPECTED_PRODUCTION_HOST || '', expectedPort: env.CRM_EXPECTED_PRODUCTION_PORT || '5432',
    expectedDatabase: env.CRM_EXPECTED_PRODUCTION_DATABASE || '', expectedReceipt: env.CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256 || '', expectedSchema: env.CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256 || '' };
}

// The development database is `heliumdb` on Replit's internal `helium` host and
// is always refused. Replit's own production database may also live on that
// host; it is accepted ONLY when explicitly pinned (CRM_EXPECTED_PRODUCTION_HOST
// =helium) and its name is not `heliumdb`. The database-name, schema and
// approved-import receipt pins are still verified on connect, so the
// development database can never pass.
function isDevelopmentDatabase({ host, database, expectedHost }) {
  if (database === 'heliumdb') return true;
  if (/^helium\.?$/i.test(host || '')) return !(host === 'helium' && expectedHost === 'helium');
  return false;
}

function assertProductionConnection(config) {
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  if (!config.production) return;
  if (config.snapshotOverrideConfigured) fail('CRM_PRODUCTION_OVERRIDE_FORBIDDEN');
  if (config.routingOverrideConfigured) fail('CRM_PRODUCTION_CONNECTION_PARAMETERS_FORBIDDEN');
  if (isDevelopmentDatabase(config)) fail('CRM_DEVELOPMENT_DATABASE_FORBIDDEN');
  if (/pooler|pgbouncer/i.test(config.host || '')) fail('CRM_PRODUCTION_DIRECT_CONNECTION_REQUIRED');
  if (!config.expectedHost || !config.expectedDatabase || !/^[a-f0-9]{64}$/.test(config.expectedReceipt) || !/^[a-f0-9]{64}$/.test(config.expectedSchema)) fail('CRM_PRODUCTION_DATABASE_UNVERIFIED');
  if (config.host !== config.expectedHost || config.port !== config.expectedPort || config.database !== config.expectedDatabase) fail('CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH');
}

function connectionStatus(config = configuration()) {
  return { production: config.production, selectedSource: config.source, selectedHost: config.host, provider: config.provider, valid: config.valid, databaseURLConfigured: config.databaseURLConfigured, snapshotOverrideConfigured: config.snapshotOverrideConfigured };
}

// Driver messages can contain connection strings or SQL values. Log codes only.
function safeError(error) {
  return { code: /^[A-Z0-9_]{1,64}$/.test(error?.code || '') ? error.code : 'CRM_PERSISTENCE_ERROR' };
}

module.exports = { required, configuration, connectionStatus, safeError, assertProductionConnection, isDevelopmentDatabase };

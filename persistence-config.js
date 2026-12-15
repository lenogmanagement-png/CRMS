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

function assertProductionConnection(config) {
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  if (!config.production) return;
  if (config.snapshotOverrideConfigured) fail('CRM_PRODUCTION_OVERRIDE_FORBIDDEN');
  if (config.routingOverrideConfigured) fail('CRM_PRODUCTION_CONNECTION_PARAMETERS_FORBIDDEN');
  if (/^helium\.?$/i.test(config.host || '') || config.database === 'heliumdb') fail('CRM_DEVELOPMENT_DATABASE_FORBIDDEN');
  if (/pooler|pgbouncer/i.test(config.host || '')) fail('CRM_PRODUCTION_DIRECT_CONNECTION_REQUIRED');
  if (!config.expectedHost || !config.expectedDatabase || !/^[a-f0-9]{64}$/.test(config.expectedReceipt) || !/^[a-f0-9]{64}$/.test(config.expectedSchema)) fail('CRM_PRODUCTION_DATABASE_UNVERIFIED');
  if (config.host !== config.expectedHost || config.port !== config.expectedPort || config.database !== config.expectedDatabase) fail('CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH');
}

// ── Durability ──────────────────────────────────────────────────────────────
// Standard PostgreSQL: fsync=on and synchronous commit. The single exception
// is Neon (the provider behind Replit's managed production database): its
// compute node is stateless with fsync=off by design, and a commit is
// acknowledged only after WAL reaches the replicated safekeepers. That is
// accepted ONLY when every Neon signal is present; any other fsync=off server
// is refused. Query: SELECT current_setting('fsync'), current_setting(
// 'synchronous_commit'), current_setting('synchronous_standby_names'),
// current_setting('neon.safekeepers', true)
const DURABILITY_SQL = "SELECT current_setting('fsync') AS fsync, current_setting('synchronous_commit') AS synchronous_commit, current_setting('full_page_writes') AS full_page_writes, current_setting('synchronous_standby_names') AS synchronous_standby_names, current_setting('neon.safekeepers', true) AS neon_safekeepers";
function assessDurability(settings, host) {
  const s = settings || {};
  const syncCommit = ['on', 'remote_apply'].includes(s.synchronous_commit);
  if (s.fsync === 'on' && syncCommit) return { ok: true, mode: 'local-fsync' };
  const neonHost = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.neon\.tech$/i.test(host || '') && !/pooler/i.test(host || '');
  if (neonHost && syncCommit && s.synchronous_standby_names === 'walproposer' && typeof s.neon_safekeepers === 'string' && s.neon_safekeepers.trim())
    return { ok: true, mode: 'neon-safekeepers' };
  return { ok: false, code: 'CRM_DATABASE_DURABILITY_UNVERIFIED' };
}

// ── Transport security ─────────────────────────────────────────────────────
// Verified on the client side of the actual connection: managed providers
// terminate TLS at a proxy, so the server's pg_stat_ssl cannot see it.
// Loopback fixtures (tests) are the only exemption.
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
function assessTransport(client, host) {
  const stream = client && client.connection && client.connection.stream;
  const encrypted = !!(stream && stream.encrypted), verified = !!(stream && stream.encrypted && stream.authorized);
  if (encrypted && verified) return { ok: true, encrypted, verified, protocol: stream.getProtocol ? stream.getProtocol() : null };
  if (LOOPBACK.has(host)) return { ok: true, encrypted, verified, loopback: true };
  return { ok: false, encrypted, verified, code: encrypted ? 'CRM_DATABASE_TLS_CERTIFICATE_UNVERIFIED' : 'CRM_DATABASE_TLS_NOT_IN_USE' };
}

function connectionStatus(config = configuration()) {
  return { production: config.production, selectedSource: config.source, selectedHost: config.host, provider: config.provider, valid: config.valid, databaseURLConfigured: config.databaseURLConfigured, snapshotOverrideConfigured: config.snapshotOverrideConfigured };
}

// Driver messages can contain connection strings or SQL values. Log codes only.
// The pg driver raises timeouts and dropped connections without a code; those
// fixed driver messages are mapped to codes so the logs say which one happened.
// The message itself is never logged or returned.
const DRIVER_FAILURES = [
  [/^timeout exceeded when trying to connect$|^Connection terminated due to connection timeout$/i, 'CRM_DATABASE_CONNECT_TIMEOUT'],
  [/^Query read timeout$/i, 'CRM_DATABASE_QUERY_TIMEOUT'],
  [/^Connection terminated( unexpectedly)?$|^Client has encountered a connection error and is not queryable$|^Client was closed and is not queryable$/i, 'CRM_DATABASE_CONNECTION_LOST'],
];
function safeError(error) {
  if (/^[A-Z0-9_]{1,64}$/.test(error?.code || '')) return { code: error.code };
  const message = typeof error?.message === 'string' ? error.message : '';
  const known = DRIVER_FAILURES.find(([pattern]) => pattern.test(message));
  return { code: known ? known[1] : 'CRM_PERSISTENCE_ERROR' };
}

// Startup failures that retrying can fix: the database was slow, asleep, or
// dropped the connection, or the previous instance still held the writer lock.
// Integrity and configuration failures (schema, checksum, identity, missing
// snapshot or URL) are not retried and stay blocked for manual repair.
const TRANSIENT_CODES = new Set(['CRM_PERSISTENCE_ERROR', 'CRM_PRODUCTION_DATABASE_UNVERIFIED', 'CRM_PRODUCTION_INSTANCE_ALREADY_ACTIVE', 'CRM_PRODUCTION_LEASE_LOST', 'CRM_DATABASE_CONNECT_TIMEOUT', 'CRM_DATABASE_QUERY_TIMEOUT', 'CRM_DATABASE_CONNECTION_LOST']);
function transientPersistenceCode(code) {
  return TRANSIENT_CODES.has(code) || (typeof code === 'string' && !code.startsWith('CRM_'));
}

module.exports = { required, configuration, connectionStatus, safeError, transientPersistenceCode, assertProductionConnection, assessDurability, assessTransport, DURABILITY_SQL };

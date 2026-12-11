'use strict';
// Read-only inspection of a PostgreSQL destination for the CRM snapshot.
//
//   pre  — before import: identity pins, not development/pooled, TLS in use,
//          durability settings, server version, and the database is EMPTY.
//   post — after import: only the snapshot/receipt tables exist, the approved
//          receipt is recorded, and the committed image matches the approved
//          source (byte-identical at version 1; schema + every table's row
//          fingerprint and count). Later versions report differences only.
//
// Runs in a READ ONLY transaction, never writes, never prints the connection
// string or record values. Forbidden endpoints are refused before connecting.
//
// node scripts/inspect-production-target.js --phase pre|post \
//   --connection-env LENOG_MIGRATION_DATABASE_URL \
//   --expected-host HOST --expected-port 5432 --expected-database lenog_crm_production \
//   [--source approved.sqlite --approved-sha256 HEX]   (post only)
const fs = require('node:fs');
const { Client } = require('pg');
const { configuration, safeError, assessDurability, assessTransport, DURABILITY_SQL } = require('../persistence-config');
const { decodeSnapshot, validateSnapshot } = require('../snapshot-validation');
const crypto = require('node:crypto');

async function inspect({ phase, connectionString, expectedHost, expectedPort = '5432', expectedDatabase, source, approvedSHA256 }) {
  const blocking = [], warnings = [], facts = { phase };
  if (!['pre', 'post'].includes(phase)) return { ready: false, blocking: ['CRM_TARGET_PHASE_INVALID'], warnings, facts };
  const c = configuration({ REPLIT_DEPLOYMENT: '1', DATABASE_URL: connectionString || '' });
  if (!connectionString) blocking.push('CRM_DATABASE_URL_MISSING');
  else if (!c.valid) blocking.push('CRM_DATABASE_URL_INVALID');
  else {
    if (c.routingOverrideConfigured) blocking.push('CRM_PRODUCTION_CONNECTION_PARAMETERS_FORBIDDEN');
    if (/^helium\.?$/i.test(c.host) || c.database === 'heliumdb') blocking.push('CRM_DEVELOPMENT_DATABASE_FORBIDDEN');
    if (/pooler|pgbouncer/i.test(c.host)) blocking.push('CRM_PRODUCTION_DIRECT_CONNECTION_REQUIRED');
    if (!expectedHost || !expectedDatabase) blocking.push('CRM_TARGET_IDENTITY_PINS_REQUIRED');
    else if (c.host !== expectedHost || c.port !== String(expectedPort) || c.database !== expectedDatabase) blocking.push('CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH');
    Object.assign(facts, { provider: c.provider, host: c.host, port: c.port, database: c.database });
  }
  if (phase === 'post' && (!source || !/^[a-f0-9]{64}$/.test(approvedSHA256 || ''))) blocking.push('CRM_TARGET_POST_REQUIRES_APPROVED_SOURCE');
  if (blocking.length) return { ready: false, blocking, warnings, facts, connected: false };

  const client = new Client({ connectionString, connectionTimeoutMillis: 8000, statement_timeout: 15000 });
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    const id = (await client.query("SELECT current_database() AS db, current_setting('server_version_num')::int AS version, current_setting('fsync') AS fsync, current_setting('synchronous_commit') AS sync, current_setting('full_page_writes') AS fpw, current_setting('transaction_read_only') AS ro, COALESCE((SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), false) AS tls")).rows[0];
    const durability = assessDurability((await client.query(DURABILITY_SQL)).rows[0], c.host);
    const transport = assessTransport(client, c.host);
    Object.assign(facts, { serverVersionNum: id.version, serverSideTLS: id.tls, clientTLS: { encrypted: transport.encrypted, certificateVerified: transport.verified, protocol: transport.protocol || null, loopbackExempt: !!transport.loopback },
      fsync: id.fsync, synchronousCommit: id.sync, fullPageWrites: id.fpw, durabilityMode: durability.mode || null, readOnlySession: id.ro });
    if (id.db !== expectedDatabase) blocking.push('CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH');
    if (!transport.ok) blocking.push(transport.code);
    if (!durability.ok) blocking.push(durability.code);
    else if (durability.mode === 'local-fsync' && id.fpw !== 'on') blocking.push('CRM_DATABASE_DURABILITY_UNVERIFIED');
    if (id.version < 140000) warnings.push('CRM_TARGET_POSTGRES_OLDER_THAN_14');
    const relations = (await client.query("SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','v','m','f','S') ORDER BY 1,2")).rows;
    facts.userRelations = relations.length;
    if (phase === 'pre') {
      if (relations.length) blocking.push('CRM_MIGRATION_TARGET_NOT_EMPTY');
    } else {
      const allowed = new Set(['public.crm_snapshot', 'public.crm_recovery_receipts']);
      if (relations.some(r => r.kind !== 'r' || !allowed.has(r.schema + '.' + r.name))) blocking.push('CRM_TARGET_UNEXPECTED_RELATIONS');
      if (relations.length < 2) blocking.push('CRM_SNAPSHOT_MISSING');
      else {
        const receipt = (await client.query('SELECT 1 FROM public.crm_recovery_receipts WHERE snapshot_sha256=$1', [approvedSHA256])).rows.length === 1;
        if (!receipt) blocking.push('CRM_TARGET_RECEIPT_MISSING');
        const rows = (await client.query('SELECT version::text AS version, data FROM public.crm_snapshot')).rows;
        if (rows.length !== 1) blocking.push('CRM_SNAPSHOT_MISSING');
        else {
          const sourceBytes = fs.readFileSync(source);
          if (crypto.createHash('sha256').update(sourceBytes).digest('hex') !== approvedSHA256) blocking.push('CRM_SNAPSHOT_CHECKSUM_MISMATCH');
          const expected = validateSnapshot(sourceBytes);
          let actual;
          try { actual = validateSnapshot(decodeSnapshot(rows[0].data)); } catch (e) { blocking.push(safeError(e).code); }
          facts.snapshotVersion = rows[0].version;
          if (actual) {
            facts.committedSHA256 = actual.sha256;
            const byName = Object.fromEntries(actual.tables.map(t => [t.name, t]));
            facts.tableDifferences = expected.tables.filter(t => !byName[t.name] || byName[t.name].rowsSHA256 !== t.rowsSHA256).map(t => ({ table: t.name, sourceCount: t.count, committedCount: byName[t.name]?.count ?? null }));
            facts.extraTables = actual.tables.filter(t => !expected.tables.some(e => e.name === t.name)).map(t => t.name);
            if (actual.schemaSHA256 !== expected.schemaSHA256) blocking.push('CRM_SNAPSHOT_SCHEMA_IDENTITY_MISMATCH');
            if (rows[0].version === '1') {
              if (actual.sha256 !== approvedSHA256) blocking.push('CRM_SNAPSHOT_CHECKSUM_MISMATCH');
              if (facts.tableDifferences.length || facts.extraTables.length) blocking.push('CRM_TARGET_ROWS_DIFFER_FROM_SOURCE');
            } else if (facts.tableDifferences.length) warnings.push('CRM_TARGET_HAS_NEWER_VERSION_ROWS_CHANGED');
            facts.tables = actual.tables.length;
            facts.runtimeSchemaSHA256 = actual.schemaSHA256;
          }
        }
      }
    }
    await client.query('ROLLBACK');
  } catch (e) {
    blocking.push(safeError(e).code === 'CRM_PERSISTENCE_ERROR' ? 'CRM_TARGET_CONNECTION_FAILED' : safeError(e).code);
  } finally { await client.end().catch(() => {}); }
  return { ready: blocking.length === 0, blocking: [...new Set(blocking)], warnings, facts, connected: true };
}

if (require.main === module) {
  const a = process.argv.slice(2), v = f => (a.includes(f) ? a[a.indexOf(f) + 1] : undefined);
  const envName = v('--connection-env');
  inspect({ phase: v('--phase'), connectionString: envName ? process.env[envName] : undefined, expectedHost: v('--expected-host'), expectedPort: v('--expected-port') || '5432',
    expectedDatabase: v('--expected-database'), source: v('--source'), approvedSHA256: v('--approved-sha256') })
    .then(r => { console.log(JSON.stringify(r, null, 2)); process.exitCode = r.ready ? 0 : 1; });
}
module.exports = { inspect };

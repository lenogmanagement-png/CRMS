'use strict';
// Planning is offline/read-only by default. Execution imports ONLY into an
// already-provisioned, explicitly pinned, empty database; never creates a DB.
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { validateSnapshot } = require('../snapshot-validation');
const { configuration, assertProductionConnection, safeError, assessDurability, assessTransport, DURABILITY_SQL } = require('../persistence-config');
const { initializeApprovedSnapshot } = require('../snapshot-recovery');
const fault = code => Object.assign(new Error(code), { code });

async function migrateSnapshot({ source, output, execute = false, approvedSHA256, connectionString, expectedHost, expectedPort = '5432', expectedDatabase }) {
  if (!source || !output) throw fault('CRM_MIGRATION_ARGUMENTS_REQUIRED');
  if (fs.existsSync(output)) throw fault('CRM_MIGRATION_REPORT_EXISTS');
  const stat = fs.statSync(source);
  const live = path.resolve(__dirname, '../crm.db');
  if (fs.existsSync(live)) { const s = fs.statSync(live); if (s.dev === stat.dev && s.ino === stat.ino) throw fault('CRM_MIGRATION_SOURCE_NOT_FROZEN'); }
  if (fs.existsSync(source + '-wal') && fs.statSync(source + '-wal').size) throw fault('CRM_MIGRATION_SOURCE_NOT_FROZEN');
  const bytes = fs.readFileSync(source);
  const result = validateSnapshot(bytes, { expectedSHA256: approvedSHA256 });
  const { sha256, ...manifest } = result;
  const report = { createdUTC: new Date().toISOString(), status: 'PLANNED', databaseCreated: false, source: path.resolve(source), sourceBytes: bytes.length, sourceSHA256: sha256, sourceManifest: manifest, destinationVerified: false };
  // Reserve a private report before connecting or importing; no existing report
  // or database is ever overwritten by a retry.
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  if (!execute) return report;
  let pool;
  try {
    if (!approvedSHA256 || !connectionString) throw fault('CRM_MIGRATION_EXPLICIT_APPROVAL_REQUIRED');
    const config = configuration({ REPLIT_DEPLOYMENT: '1', DATABASE_URL: connectionString, CRM_EXPECTED_PRODUCTION_HOST: expectedHost, CRM_EXPECTED_PRODUCTION_PORT: expectedPort, CRM_EXPECTED_PRODUCTION_DATABASE: expectedDatabase, CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256: approvedSHA256, CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256: manifest.schemaSHA256 });
    assertProductionConnection(config);
    if (!config.valid) throw fault('CRM_DATABASE_URL_INVALID');
    pool = new Pool({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 10000, options: '-c synchronous_commit=on -c lock_timeout=4000' });
    const client = await pool.connect();
    try {
      await client.query('SET synchronous_commit=on');
      await client.query('BEGIN READ ONLY');
      const identity = (await client.query("SELECT current_database() AS name,current_setting('fsync') AS fsync,current_setting('synchronous_commit') AS synchronous_commit")).rows[0];
      if (identity.name !== expectedDatabase) throw fault('CRM_PRODUCTION_DATABASE_IDENTITY_MISMATCH');
      if (!assessDurability((await client.query(DURABILITY_SQL)).rows[0], config.host).ok) throw fault('CRM_DATABASE_DURABILITY_UNVERIFIED');
      const transport = assessTransport(client, config.host);
      if (!transport.ok) throw fault(transport.code);
      const objects = await client.query("SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','v','m','f','S') LIMIT 1");
      if (objects.rows.length) throw fault('CRM_MIGRATION_TARGET_NOT_EMPTY');
      await client.query('ROLLBACK');
    } finally { await client.query('ROLLBACK').catch(() => {}); client.release(); }
    const validate = data => validateSnapshot(data, { expectedSHA256: approvedSHA256, expectedManifest: manifest });
    const initialized = await initializeApprovedSnapshot(pool, { file: source, approval: approvedSHA256, validate, host: config.host });
    if (!initialized) throw fault('CRM_MIGRATION_TARGET_NOT_EMPTY');
    const committed = (await pool.query('SELECT version,data FROM public.crm_snapshot WHERE id=1')).rows[0];
    const destination = validate(committed.data);
    if (committed.version !== '1') throw fault('CRM_MIGRATION_DESTINATION_CHANGED');
    Object.assign(report, { status: 'IMPORTED', destinationVerified: true, snapshotVersion: committed.version, destinationSHA256: destination.sha256, destinationManifest: manifest, runtimePins: { CRM_EXPECTED_PRODUCTION_HOST: config.host, CRM_EXPECTED_PRODUCTION_PORT: config.port, CRM_EXPECTED_PRODUCTION_DATABASE: config.database, CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256: sha256, CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256: manifest.schemaSHA256 } });
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    return report;
  } catch (error) {
    Object.assign(report, { status: 'FAILED_REQUIRES_TARGET_INSPECTION', error: safeError(error) });
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    throw error;
  } finally { if (pool) await pool.end(); }
}

module.exports = { migrateSnapshot };
if (require.main === module) {
  const args = process.argv.slice(2);
  const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  migrateSnapshot({ source: value('--source'), output: value('--output'), execute: args.includes('--execute'), approvedSHA256: value('--approved-sha256'), expectedHost: value('--expected-host'), expectedPort: value('--expected-port'), expectedDatabase: value('--expected-database'), connectionString: value('--connection-env') ? process.env[value('--connection-env')] : undefined })
    .then(report => console.log(JSON.stringify({ status: report.status, sourceSHA256: report.sourceSHA256, databaseCreated: false, destinationVerified: report.destinationVerified })))
    .catch(error => { console.error(JSON.stringify(safeError(error))); process.exitCode = 1; });
}

'use strict';
// Planned production schema migrations. Production startup opens the restored
// snapshot query_only and pins its schema fingerprint (CRM_EXPECTED_PRODUCTION_
// SCHEMA_SHA256), so new tables can never appear by accident. A migration here
// runs only when the restored snapshot has exactly the `from` schema and the pin
// is its `to` schema. It may only ADD the listed tables: every existing table
// must keep identical rows, or the migrated copy is discarded.
const fs = require('node:fs');
const Database = require('better-sqlite3');
const { validateSnapshot } = require('./snapshot-validation');
const fault = code => Object.assign(new Error(code), { code });

const MIGRATIONS = [{
  id: 'record-remarks-and-swec-registry',
  from: '7c100fb52d725e60ecc42c5da63129cf2c0236381a415ca75b34605448e04a35',
  to: '4e0434b0f07e704a273d97648db648f8960a14f2fcd7fe0e3107a3a8c662f038',
  adds: { trading_record_remarks: 0, swec_master: 0, swec_moo: 0, swec_licences: 0, swec_registrations: 0, swec_registry_state: 1 },
  apply(db) {
    db.exec(require('./trading-record-remarks').TABLE_SQL);
    require('./swec-registry').install(db);
  },
}, {
  id: 'customer-survey-responses',
  from: '4e0434b0f07e704a273d97648db648f8960a14f2fcd7fe0e3107a3a8c662f038',
  to: '9f01707f20e447e1171eee231b81898cb602ed50d89c98cee4d0e523d3da811a',
  adds: { customer_survey_responses: 0 },
  apply(db) {
    db.exec(require('./customer-surveys').TABLE_SQL);
  },
}];

// Schemas a restored snapshot may have under the given pin: the pin itself, plus
// the source schema of a migration that leads to it.
function acceptedSchemas(pin) {
  return new Set([pin, ...MIGRATIONS.filter(m => m.to === pin).map(m => m.from)]);
}
function pending(schema, pin) {
  return MIGRATIONS.find(m => m.from === schema && m.to === pin && schema !== pin) || null;
}

// Migrates a private copy of `file`. Returns the new manifest after replacing
// `file`, or throws (leaving `file` untouched) when the result is not exactly
// the planned addition.
function migrateFile(file, migration, before) {
  const candidate = file + '.migrating';
  fs.copyFileSync(file, candidate);
  try {
    const db = new Database(candidate, { fileMustExist: true });
    try { db.transaction(() => migration.apply(db))(); }
    finally { db.close(); }
    for (const suffix of ['-wal', '-shm']) if (fs.existsSync(candidate + suffix) && fs.statSync(candidate + suffix).size) throw fault('CRM_SCHEMA_MIGRATION_UNCHECKPOINTED');
    const { sha256, ...after } = validateSnapshot(fs.readFileSync(candidate));
    if (after.schemaSHA256 !== migration.to) throw fault('CRM_SCHEMA_MIGRATION_RESULT_MISMATCH');
    const old = new Map(before.tables.map(t => [t.name, JSON.stringify(t)]));
    for (const t of after.tables) {
      if (old.has(t.name)) { if (old.get(t.name) !== JSON.stringify(t)) throw fault('CRM_SCHEMA_MIGRATION_CHANGED_DATA'); old.delete(t.name); }
      else if (migration.adds[t.name] !== t.count) throw fault('CRM_SCHEMA_MIGRATION_UNEXPECTED_TABLE');
    }
    if (old.size || after.tables.length !== before.tables.length + Object.keys(migration.adds).length) throw fault('CRM_SCHEMA_MIGRATION_UNEXPECTED_TABLE');
    fs.renameSync(candidate, file);
    return after;
  } finally {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(candidate + suffix, { force: true });
  }
}

module.exports = { MIGRATIONS, acceptedSchemas, pending, migrateFile };

'use strict';

// Shared with schema-migrations.js: the production schema pin hashes this exact text.
const TABLE_SQL = `CREATE TABLE IF NOT EXISTS trading_record_remarks (
    record_type TEXT NOT NULL, record_key TEXT NOT NULL,
    text TEXT NOT NULL, version INTEGER NOT NULL,
    updated_at TEXT NOT NULL, updated_by TEXT NOT NULL,
    PRIMARY KEY(record_type,record_key)
  )`;

module.exports = installRecordRemarks;
module.exports.TABLE_SQL = TABLE_SQL;
function installRecordRemarks(app, db, admin) {
  // Importers never write this table. Source values and human notes have
  // independent lifecycles, including an explicit version for concurrent edits.
  // Production opens the verified snapshot read-only during startup and pins its
  // schema, so a missing table must not be created here: that needs a planned
  // snapshot migration. Until then remarks read as empty and cannot be saved.
  const tableExists = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trading_record_remarks'").get();
  if (!tableExists() && !db.pragma('query_only', { simple: true })) db.exec(TABLE_SQL);
  let statements;
  function prepared() {
    if (statements) return statements;
    if (!tableExists()) return null;
    return statements = {
      read: db.prepare('SELECT * FROM trading_record_remarks WHERE record_type=? AND record_key=?'),
      write: db.prepare(`INSERT INTO trading_record_remarks
    (record_type,record_key,text,version,updated_at,updated_by) VALUES (?,?,?,?,?,?)
    ON CONFLICT(record_type,record_key) DO UPDATE SET
    text=excluded.text,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by`),
    };
  }
  const read = { get: (type, key) => prepared()?.read.get(type, key) };
  const unavailable = () => Object.assign(new Error('Record remarks are not available yet. A database update is required.'), { status: 503 });
  const write = { run: (...args) => { const s = prepared(); if (!s) throw unavailable(); return s.write.run(...args); } };
  function records(type) {
    // Customer PO masterlist records are retired; their saved remarks remain
    // readable only while the old table exists.
    if (type === 'customer' && !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='customer_po_records'").get()) return [];
    if (type === 'customer' || type === 'supplier') {
      return db.prepare(`SELECT id FROM ${type}_po_records`).all().map(row => ({ id: row.id, key: row.id }));
    }
    if (type !== 'trading') throw Object.assign(new Error('Unknown record type.'), { status: 400 });
    const row = db.prepare("SELECT value FROM kv_store WHERE key='lenog_crm_trading'").get();
    const data = row ? JSON.parse(row.value) : [];
    if (!Array.isArray(data)) throw new Error('Trading records could not be read.');
    // Trading merge retains the original ID on reimports and revisions.
    // Do not key notes by mutable Excel fields such as company or quote number.
    return data.filter(r => r.id && r.no).map(r => ({ id: r.id, key: r.id }));
  }
  function result(recordId, row) {
    return { recordId, text: row?.text || '', version: row?.version || 0, updatedAt: row?.updated_at || null };
  }
  function fail(res, error) {
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Unable to access record remarks. Please try again.' });
  }
  app.get('/api/trading-record-remarks/:type', admin.requirePerm('trading_performance', 'view'), (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json({ remarks: records(req.params.type).map(r => result(r.id, read.get(req.params.type, r.key))) });
    } catch (error) { fail(res, error); }
  });
  const save = db.transaction((type, id, body, user) => {
    if (!prepared()) throw unavailable();
    const record = records(type).find(r => r.id === id);
    if (!record) throw Object.assign(new Error('This record no longer exists. Refresh the table.'), { status: 404 });
    const current = read.get(type, record.key);
    if ((current?.version || 0) !== body.version) {
      throw Object.assign(new Error('These remarks were changed by another user. Load the latest remarks before saving.'), { status: 409 });
    }
    const text = body.text.trim(), version = body.version + 1, now = new Date().toISOString();
    write.run(type, record.key, text, version, now, user.email);
    admin.log(user, 'trading_performance', 'update', `Updated ${type} record remarks`, {
      recordId: id, recordType: type, version, cleared: !text
    });
    return result(id, { text, version, updated_at: now });
  });
  app.put('/api/trading-record-remarks/:type/:id', admin.requirePerm('trading_performance'), (req, res) => {
    res.set('Cache-Control', 'no-store');
    const body = req.body;
    if (!body || typeof body.text !== 'string' || body.text.length > 4000 ||
        !Number.isSafeInteger(body.version) || body.version < 0) {
      return res.status(400).json({ error: 'Remarks must be text of at most 4,000 characters with a valid version.' });
    }
    try { res.json(save(req.params.type, req.params.id, body, req.user)); }
    catch (error) { fail(res, error); }
  });
};

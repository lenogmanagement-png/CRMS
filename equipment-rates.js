'use strict';
const express = require('express');
const {randomUUID} = require('node:crypto');
const {parseWorkbook, hash} = require('./equipment-rate-workbook');

module.exports = function installEquipmentRates(app, db, admin) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS equipment_rate_items (
      id TEXT PRIMARY KEY, item_key TEXT NOT NULL UNIQUE,
      equipment TEXT NOT NULL, description TEXT NOT NULL, charge_type TEXT NOT NULL,
      uom TEXT NOT NULL, quantity REAL NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS equipment_rate_imports (
      id TEXT PRIMARY KEY, filename TEXT NOT NULL, workbook_hash TEXT NOT NULL,
      uploaded_at TEXT NOT NULL, effective_date TEXT NOT NULL, confirmed_at TEXT NOT NULL,
      user_email TEXT NOT NULL, summary_json TEXT NOT NULL, structure_json TEXT NOT NULL,
      workbook_blob BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS equipment_rate_versions (
      id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES equipment_rate_items(id),
      quote_key TEXT NOT NULL, supplier TEXT NOT NULL, rate_minor INTEGER,
      version INTEGER NOT NULL, effective_date TEXT NOT NULL, uploaded_at TEXT NOT NULL,
      import_id TEXT NOT NULL REFERENCES equipment_rate_imports(id), source_json TEXT NOT NULL,
      UNIQUE(quote_key, version), CHECK(rate_minor IS NULL OR rate_minor >= 0)
    );
    CREATE INDEX IF NOT EXISTS idx_equipment_rate_versions_item ON equipment_rate_versions(item_id);
  `);
  const previews = new Map();
  let parsing = 0;
  const latest = () => db.prepare(`SELECT v.* FROM equipment_rate_versions v
    WHERE v.version = (SELECT MAX(other.version) FROM equipment_rate_versions other WHERE other.quote_key=v.quote_key)
    ORDER BY v.quote_key`).all();
  const revision = () => hash(JSON.stringify([
    db.prepare('SELECT item_key,updated_at FROM equipment_rate_items ORDER BY item_key').all(),
    latest().map(row => [row.quote_key, row.version])
  ]));
  function directory() {
    const quotes = latest(), items = db.prepare('SELECT * FROM equipment_rate_items ORDER BY equipment COLLATE NOCASE,charge_type,uom').all();
    return items.map(item => {
      const offers = quotes.filter(quote => quote.item_id === item.id).map(quote => ({
        id: quote.id, supplier: quote.supplier, rateMinor: quote.rate_minor, version: quote.version,
        effectiveDate: quote.effective_date, uploadedAt: quote.uploaded_at, importId: quote.import_id
      })).sort((a, b) => a.supplier.localeCompare(b.supplier));
      const positive = offers.filter(quote => quote.rateMinor > 0);
      const lowestMinor = positive.length ? Math.min(...positive.map(quote => quote.rateMinor)) : null;
      return {id: item.id, equipment: item.equipment, description: item.description, chargeType: item.charge_type,
        uom: item.uom, quantity: item.quantity, quotes: offers, lowestMinor,
        lowestSuppliers: positive.filter(quote => quote.rateMinor === lowestMinor).map(quote => quote.supplier), updatedAt: item.updated_at};
    });
  }
  function plan(parsed) {
    const items = new Set(db.prepare('SELECT item_key FROM equipment_rate_items').all().map(row => row.item_key));
    const current = new Map(latest().map(row => [row.quote_key, row]));
    const projected = new Map([...current].map(([key, row]) => [key, {itemId: row.item_id, rateMinor: row.rate_minor}]));
    const itemIds = new Map(db.prepare('SELECT item_key,id FROM equipment_rate_items').all().map(row => [row.item_key, row.id]));
    const newItems = new Set();
    const summary = {rows: parsed.lines.length, newItems: 0, newQuotes: 0, changedQuotes: 0, unchangedQuotes: 0, unavailable: 0, invalid: 0};
    const rows = parsed.lines.map(line => {
      if (line.errors.length) summary.invalid++;
      if (!items.has(line.itemKey)) newItems.add(line.itemKey);
      const quotes = line.quotes.map(quote => {
        const old = current.get(quote.quoteKey);
        const action = !old ? 'new' : quote.rateMinor == null && old.rate_minor != null ? 'retained' : old.rate_minor === quote.rateMinor ? 'unchanged' : 'changed';
        summary[action === 'new' ? 'newQuotes' : action === 'changed' ? 'changedQuotes' : 'unchangedQuotes']++;
        if (quote.rateMinor == null || quote.rateMinor === 0) summary.unavailable++;
        projected.set(quote.quoteKey, {itemKey: line.itemKey, rateMinor: action === 'retained' ? old.rate_minor : quote.rateMinor});
        return {...quote, action, previousRateMinor: old?.rate_minor ?? null, previousVersion: old?.version ?? null};
      });
      return {...line, quotes};
    });
    summary.newItems = newItems.size;
    const keysById = new Map([...itemIds].map(([key, id]) => [id, key])), lowest = new Map();
    for (const quote of projected.values()) {
      const key = quote.itemKey || keysById.get(quote.itemId);
      if (quote.rateMinor > 0) lowest.set(key, Math.min(lowest.get(key) ?? Infinity, quote.rateMinor));
    }
    for (const row of rows) row.lowestMinor = lowest.get(row.itemKey) ?? null;
    return {rows, summary};
  }
  app.get('/api/equipment/rates', admin.requirePerm('equipment', 'view'), (req, res) => {
    const entity = req.query.entity || 'all';
    if (!['all', 'lsb', 'lsk', 'sp'].includes(entity)) return res.status(400).json({error: 'Select a valid entity.'});
    res.json({records: directory(), entity, shared: true, importsEnabled: true});
  });
  app.post('/api/equipment/rates/preview', admin.requirePerm('equipment'), express.raw({type: 'application/octet-stream', limit: '10mb'}), async (req, res) => {
    if (parsing >= 2) return res.status(429).json({error: 'Other workbooks are being validated. Try again shortly.'});
    const now = Date.now();
    for (const [token, pending] of previews) if (pending.expires < now) previews.delete(token);
    if (previews.size >= 30 || [...previews.values()].reduce((sum, pending) => sum + (pending.buffer?.length || 0), 0) > 40 * 1024 * 1024) return res.status(429).json({error: 'Too many pending uploads. Cancel an existing preview or try again shortly.'});
    const uploadedAt = new Date().toISOString(), effectiveDate = uploadedAt.slice(0, 10);
    parsing++;
    try {
      const filename = decodeURIComponent(req.get('X-Filename') || '').replace(/[\r\n]/g, '').split(/[\\/]/).pop().slice(0, 250);
      if (!/\.xlsx$/i.test(filename)) throw new Error('Choose a Schedule of Rates .xlsx workbook.');
      if (!Buffer.isBuffer(req.body)) throw new Error('Upload the workbook as a binary file.');
      const parsed = await parseWorkbook(req.body);
      const result = plan(parsed), token = result.summary.invalid ? null : randomUUID();
      if (token) previews.set(token, {email: req.user.email, expires: now + 15 * 60 * 1000, revision: revision(), parsed,
        buffer: req.body, filename, uploadedAt, effectiveDate});
      res.json({token, ...result, uploadedAt, effectiveDate, warnings: parsed.warnings,
        sheets: parsed.sheets, shared: true});
    } catch (error) { res.status(400).json({error: error.message}); }
    finally { parsing--; }
  });
  app.delete('/api/equipment/rates/preview/:token', admin.requirePerm('equipment'), (req, res) => {
    const pending = previews.get(req.params.token);
    if (pending?.email === req.user.email && !pending.importId) previews.delete(req.params.token);
    res.json({ok: true});
  });
  app.post('/api/equipment/rates/import', admin.requirePerm('equipment'), (req, res) => {
    const pending = previews.get(req.body?.token);
    if (!pending || pending.email !== req.user.email || pending.expires < Date.now()) return res.status(409).json({error: 'Preview expired. Upload and preview the workbook again.'});
    if (req.body.confirm !== true) return res.status(400).json({error: 'Review and confirm the import first.'});
    if (pending.importId) return res.json({importId: pending.importId, summary: pending.summary, records: directory()});
    try {
      const result = db.transaction(() => {
        if (revision() !== pending.revision) { const error = new Error('Rates changed after this preview. Upload and preview again before saving.'); error.status = 409; throw error; }
        const result = plan(pending.parsed), id = randomUUID(), confirmedAt = new Date().toISOString();
        if (result.summary.invalid) throw new Error('Correct all invalid rows before importing.');
        db.prepare('INSERT INTO equipment_rate_imports VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, pending.filename, hash(pending.buffer), pending.uploadedAt, pending.effectiveDate,
          confirmedAt, req.user.email, JSON.stringify(result.summary), JSON.stringify({sheets: pending.parsed.sheets, headerRow: pending.parsed.headerRow, pairs: pending.parsed.pairs}), pending.buffer);
        for (const line of result.rows) {
          let item = db.prepare('SELECT * FROM equipment_rate_items WHERE item_key=?').get(line.itemKey);
          if (!item) {
            item = {id: randomUUID()};
            db.prepare('INSERT INTO equipment_rate_items VALUES (?,?,?,?,?,?,?,?,?)').run(item.id, line.itemKey, line.equipment, line.description, line.chargeType, line.uom, line.quantity, confirmedAt, confirmedAt);
          } else if (item.description !== line.description || item.quantity !== line.quantity) {
            db.prepare('UPDATE equipment_rate_items SET description=?,quantity=?,updated_at=? WHERE id=?').run(line.description, line.quantity, confirmedAt, item.id);
          }
          for (const quote of line.quotes) {
            if (quote.action === 'unchanged' || quote.action === 'retained') continue;
            db.prepare('INSERT INTO equipment_rate_versions VALUES (?,?,?,?,?,?,?,?,?,?)').run(randomUUID(), item.id, quote.quoteKey, quote.supplier, quote.rateMinor,
              (quote.previousVersion || 0) + 1, pending.effectiveDate, pending.uploadedAt, id,
              JSON.stringify({sheet: 'Equipment', rowNumber: line.rowNumber, no: line.no, description: line.description, quantity: line.quantity, slot: quote.slot, costCell: quote.costCell, cells: line.source}));
            db.prepare('UPDATE equipment_rate_items SET updated_at=? WHERE id=?').run(confirmedAt, item.id);
          }
        }
        admin.log(req.user, 'equipment', 'import', `Equipment rates: ${result.summary.newItems} items added, ${result.summary.newQuotes} new quotations, ${result.summary.changedQuotes} price changes, ${result.summary.unchangedQuotes} unchanged`, {importId: id, ...result.summary});
        return {id, summary: result.summary};
      })();
      pending.importId = result.id; pending.summary = result.summary; delete pending.buffer; delete pending.parsed;
      res.json({importId: result.id, summary: result.summary, records: directory()});
    } catch (error) { res.status(error.status || 400).json({error: error.message}); }
  });
  app.get('/api/equipment/rates/imports', admin.requirePerm('equipment', 'view'), (req, res) => {
    const rows = db.prepare('SELECT id,filename,workbook_hash,uploaded_at,effective_date,confirmed_at,user_email,summary_json FROM equipment_rate_imports ORDER BY confirmed_at DESC,rowid DESC').all();
    res.json({imports: rows.map(row => ({id: row.id, filename: row.filename, workbookHash: row.workbook_hash, uploadedAt: row.uploaded_at,
      effectiveDate: row.effective_date, confirmedAt: row.confirmed_at, userEmail: row.user_email, summary: JSON.parse(row.summary_json)}))});
  });
  app.get('/api/equipment/rates/imports/:id/workbook', admin.requirePerm('equipment', 'view'), (req, res) => {
    const row = db.prepare('SELECT filename,workbook_blob FROM equipment_rate_imports WHERE id=?').get(req.params.id);
    if (!row) return res.status(404).json({error: 'Import not found.'});
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(row.filename));
    res.send(row.workbook_blob);
  });
  app.get('/api/equipment/rates/:id/history', admin.requirePerm('equipment', 'view'), (req, res) => {
    if (!db.prepare('SELECT id FROM equipment_rate_items WHERE id=?').get(req.params.id)) return res.status(404).json({error: 'Equipment rate not found.'});
    const rows = db.prepare(`SELECT v.*,i.filename FROM equipment_rate_versions v JOIN equipment_rate_imports i ON i.id=v.import_id
      WHERE v.item_id=? ORDER BY v.supplier COLLATE NOCASE,v.version DESC`).all(req.params.id);
    res.json({versions: rows.map(row => ({id: row.id, supplier: row.supplier, rateMinor: row.rate_minor, version: row.version,
      effectiveDate: row.effective_date, uploadedAt: row.uploaded_at, importId: row.import_id, filename: row.filename, source: JSON.parse(row.source_json)}))});
  });
};

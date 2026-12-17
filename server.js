/**
 * LENOG CRM — single-file backend for Replit
 * Express + better-sqlite3, one process, one file.
 *
 * Setup on Replit:
 *   1. Create a Node.js repl, drop this file in as server.js
 *   2. package.json dependencies: express, better-sqlite3
 *   3. Run: npm start (node server.js uses the same health-first startup).
 *
 * Data file: crm.db (created next to this script on first run, then reused).
 * Existing databases and historical recovery files must be preserved.
 */

// Hosts may invoke package.json's main file directly instead of npm start.
// Delegate before loading dependencies or opening SQLite so every supported
// entry point opens the public health listener before database initialization.
if (require.main === module) {
  require('./start');
} else {

const path = require("path");
const express = require("express");
const Database = require("better-sqlite3");
const persist = require("./persist"); // keeps the published app's data in Postgres (see persist.js)
if (process.env.REPLIT_DEPLOYMENT && !persist.status().version) {
  throw Object.assign(new Error('CRM_SNAPSHOT_NOT_RESTORED'), { code: 'CRM_SNAPSHOT_NOT_RESTORED' });
}

const DB_PATH = path.join(__dirname, "crm.db");
const db = new Database(DB_PATH, { fileMustExist: !!process.env.REPLIT_DEPLOYMENT });
db.pragma("journal_mode = WAL");
// Production startup registers routes against an already verified snapshot.
// Any initializer needing a migration must fail instead of changing data.
if (process.env.REPLIT_DEPLOYMENT) db.pragma('query_only = ON');

// ── Schema ──────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS tenders (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    bbRef           TEXT UNIQUE NOT NULL,
    ref             TEXT,
    eid             TEXT NOT NULL,
    itbName         TEXT NOT NULL,
    client          TEXT,
    close           TEXT,
    closeDate       TEXT,
    closeW          INTEGER DEFAULT 0,
    clarif          TEXT,
    clarifDate      TEXT,
    clarifStatus    TEXT,
    bid             TEXT,
    own             TEXT,
    submissionStatus TEXT,
    itbStatus       TEXT,
    scope           TEXT,
    source          TEXT,
    siteVisit       TEXT,
    approvalStatus  TEXT,
    notes           TEXT
  );

  CREATE TABLE IF NOT EXISTS trading_deals (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    month   TEXT NOT NULL,
    client  TEXT NOT NULL,
    entity  TEXT NOT NULL,
    status  TEXT NOT NULL,
    value   REAL NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_tenders_eid ON tenders(eid);
  CREATE INDEX IF NOT EXISTS idx_tenders_submission ON tenders(submissionStatus);
  CREATE INDEX IF NOT EXISTS idx_tenders_itb ON tenders(itbStatus);
  CREATE INDEX IF NOT EXISTS idx_deals_entity ON trading_deals(entity);
  CREATE INDEX IF NOT EXISTS idx_deals_status ON trading_deals(status);
  CREATE INDEX IF NOT EXISTS idx_deals_month ON trading_deals(month);

  CREATE TABLE IF NOT EXISTS kv_store (
    key       TEXT PRIMARY KEY,
    value     TEXT NOT NULL,
    updatedAt TEXT
  );
`);

// Business records are created through authenticated entry/import only.

// ── App ─────────────────────────────────────────────────────────
const app = express();
// Tutorial backstop: refuses every write from a browser that is running a
// lesson, before persistence or any route sees it (see tutorial.js).
const tutorial = require("./tutorial");
app.use(tutorial.tutorialWriteGuard);
app.use("/api", persist.middleware);
app.use(express.json({ limit: "25mb" }));
const revalidatedAssets=new Set(['index.html','trading-performance-model.js','trading-po-margin-ui.js','trading-po-margin.css']);
app.use(express.static(path.join(__dirname, "public"), {
  setHeaders(res,filename) {
    if(revalidatedAssets.has(path.basename(filename)))res.setHeader('Cache-Control','no-cache');
  }
}));

// Admin module: sign-in, per-module edit permissions, activity log.
// Must be installed before the routes below so its guards run first.
const admin = require("./admin")(app, db);
tutorial.installTutorialProgress(app, db);
require("./reports")(app, db, admin);
const tradingAnalytics = require('./trading-analytics')(db);
app.get('/api/trading-analytics', admin.requirePerm('trading_performance','view'), (req,res) => {
  res.set('Cache-Control','no-store');
  try { res.json(req.query.mode==='records'?{records:tradingAnalytics.records()}:tradingAnalytics.analyze(req.query)); }
  catch(error) { res.status(400).json({error:error.message}); }
});
app.get('/api/tender-performance', admin.requirePerm('tender_performance','view'), (req,res) => {
  res.set('Cache-Control','no-store').json({records:require('./tender-import').readState(db).records});
});
require("./customer-po-performance")(app, db, admin);
require("./customer-jobs")(app, db, admin);
require("./supplier-po")(app, db, admin);
require("./supplier-po-performance")(app, db, admin);
require("./trading-record-remarks")(app, db, admin);
require("./trading-po-margin")(app, db, admin);
require("./equipment")(app, admin, db);
require("./bapteec-bom")(app, db, admin);
require("./bapteec-inquiry")(app, db, admin);
require("./swec-code")(app, db, admin);
require("./tender-import")(app, db, admin);
require("./sourcing-quotation")(app, db, admin);
require("./customer-surveys")(app, db, admin);

// ---- Tenders ------------------------------------------------------------

app.get("/api/tenders", (req, res) => {
  const { eid, submissionStatus, itbStatus } = req.query;
  let sql = "SELECT * FROM tenders WHERE 1=1";
  const params = [];
  if (eid) { sql += " AND eid = ?"; params.push(eid); }
  if (submissionStatus) { sql += " AND submissionStatus = ?"; params.push(submissionStatus); }
  if (itbStatus) { sql += " AND itbStatus = ?"; params.push(itbStatus); }
  sql += " ORDER BY bbRef";
  res.json(db.prepare(sql).all(...params));
});

app.get("/api/tenders/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM tenders WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Tender not found" });
  res.json(row);
});

app.post("/api/tenders", (req, res) => {
  const t = req.body;
  if (!t.bbRef || !t.eid || !t.itbName) {
    return res.status(400).json({ error: "bbRef, eid, and itbName are required" });
  }
  try {
    const stmt = db.prepare(`
      INSERT INTO tenders
        (bbRef, ref, eid, itbName, client, close, closeDate, closeW, clarif,
         clarifDate, clarifStatus, bid, own, submissionStatus, itbStatus,
         scope, source, siteVisit, approvalStatus, notes)
      VALUES
        (@bbRef, @ref, @eid, @itbName, @client, @close, @closeDate, @closeW, @clarif,
         @clarifDate, @clarifStatus, @bid, @own, @submissionStatus, @itbStatus,
         @scope, @source, @siteVisit, @approvalStatus, @notes)
    `);
    const info = stmt.run({
      ref: "", client: "", close: "", closeDate: "", closeW: 0, clarif: "",
      clarifDate: "", clarifStatus: "", bid: "", own: "", submissionStatus: "New",
      itbStatus: "Active", scope: "", source: "", siteVisit: "", approvalStatus: "",
      notes: "", ...t, closeW: t.closeW ? 1 : 0,
    });
    res.status(201).json(db.prepare("SELECT * FROM tenders WHERE id = ?").get(info.lastInsertRowid));
  } catch (e) {
    res.status(409).json({ error: e.message }); // e.g. duplicate bbRef
  }
});

app.put("/api/tenders/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM tenders WHERE id = ?").get(req.params.id);
  if (!existing) return res.status(404).json({ error: "Tender not found" });
  const merged = { ...existing, ...req.body, closeW: (req.body.closeW ?? existing.closeW) ? 1 : 0 };
  db.prepare(`
    UPDATE tenders SET
      bbRef=@bbRef, ref=@ref, eid=@eid, itbName=@itbName, client=@client,
      close=@close, closeDate=@closeDate, closeW=@closeW, clarif=@clarif,
      clarifDate=@clarifDate, clarifStatus=@clarifStatus, bid=@bid, own=@own,
      submissionStatus=@submissionStatus, itbStatus=@itbStatus, scope=@scope,
      source=@source, siteVisit=@siteVisit, approvalStatus=@approvalStatus, notes=@notes
    WHERE id=@id
  `).run(merged);
  res.json(db.prepare("SELECT * FROM tenders WHERE id = ?").get(req.params.id));
});

app.delete("/api/tenders/:id", (req, res) => {
  const info = db.prepare("DELETE FROM tenders WHERE id = ?").run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: "Tender not found" });
  res.status(204).end();
});

// ---- Trading deals --------------------------------------------------------

app.get("/api/deals", (req, res) => {
  const { entity, status, month } = req.query;
  let sql = "SELECT * FROM trading_deals WHERE 1=1";
  const params = [];
  if (entity) { sql += " AND entity = ?"; params.push(entity); }
  if (status) { sql += " AND status = ?"; params.push(status); }
  if (month) { sql += " AND month = ?"; params.push(month); }
  sql += " ORDER BY id";
  res.json(db.prepare(sql).all(...params));
});

app.post("/api/deals", (req, res) => {
  const d = req.body;
  if (!d.month || !d.client || !d.entity || !d.status) {
    return res.status(400).json({ error: "month, client, entity, and status are required" });
  }
  const info = db.prepare(`
    INSERT INTO trading_deals (month, client, entity, status, value)
    VALUES (@month, @client, @entity, @status, @value)
  `).run({ value: 0, ...d });
  res.status(201).json(db.prepare("SELECT * FROM trading_deals WHERE id = ?").get(info.lastInsertRowid));
});

app.delete("/api/deals/:id", (req, res) => {
  const info = db.prepare("DELETE FROM trading_deals WHERE id = ?").run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: "Deal not found" });
  res.status(204).end();
});

// ---- Dashboard summary (mirrors the CRM's KPI cards) -----------------------

app.get("/api/summary", (req, res) => {
  const { eid } = req.query;
  const tenders = require("./tender-import").readState(db).records.filter(t => !eid || t.eid === eid);
  const count = (field, value) => tenders.filter(t => t[field] === value).length;
  const total = tenders.length;
  const submitted = count('submissionStatus', 'Submitted');
  const inPrep = count('submissionStatus', 'In preparation');
  const awarded = count('itbStatus', 'Awarded');
  const active = count('itbStatus', 'Active');
  const evaluation = count('itbStatus', 'Evaluation');
  const closed = count('itbStatus', 'Closed');
  const cancelled = count('itbStatus', 'Cancelled');
  const winRate = submitted > 0 ? Math.round((awarded / submitted) * 100) : 0;

  const dWhere = eid ? "WHERE entity = ?" : "";
  const dParams = eid ? [eid] : [];
  const won = db.prepare(`SELECT COUNT(*) AS n FROM trading_deals ${dWhere} ${eid ? "AND" : "WHERE"} status='Won'`).get(...dParams).n;
  const lost = db.prepare(`SELECT COUNT(*) AS n FROM trading_deals ${dWhere} ${eid ? "AND" : "WHERE"} status='Lost'`).get(...dParams).n;
  const wonValue = db.prepare(`SELECT COALESCE(SUM(value),0) AS v FROM trading_deals ${dWhere} ${eid ? "AND" : "WHERE"} status='Won'`).get(...dParams).v;
  const tradingWinRate = (won + lost) > 0 ? Math.round((won / (won + lost)) * 100) : 0;

  res.json({
    tenders: { total, submitted, inPreparation: inPrep, awarded, active, evaluation, closed, cancelled, winRatePct: winRate },
    trading: { won, lost, wonValueMillionsRM: wonValue, winRatePct: tradingWinRate },
  });
});

app.get("/api/health", (req, res) => res.json({ ok: true, db: DB_PATH, persisted: persist.enabled }));

// ---- Generic document store (mirrors the frontend's localStorage) ----------
// The branded CRM keeps each collection (contacts, clients, opportunities,
// proposals, visits, entity owners, tenders + counters) as a JSON blob under a
// stable key. These routes persist those blobs so data survives restarts and is
// shared across every browser/device that opens the app.
const kvGetAll = db.prepare("SELECT key, value FROM kv_store");
const kvUpsert = db.prepare(`
  INSERT INTO kv_store (key, value, updatedAt) VALUES (@key, @value, @updatedAt)
  ON CONFLICT(key) DO UPDATE SET value = @value, updatedAt = @updatedAt
`);
const kvDelete = db.prepare("DELETE FROM kv_store WHERE key = ?");

app.get("/api/store", (req, res) => {
  const data = {};
  for (const row of kvGetAll.all()) data[row.key] = row.value;
  res.json({ data });
});

require("./proposal-register").install(app,db);
require("./opportunity-register").install(app,db);
app.put("/api/store/:key", (req, res) => {
  const v = req.body && req.body.value;
  const value = typeof v === "string" ? v : JSON.stringify(v == null ? null : v);
  kvUpsert.run({ key: req.params.key, value, updatedAt: new Date().toISOString() });
  res.json({ ok: true });
});

app.delete("/api/store/:key", (req, res) => {
  kvDelete.run(req.params.key);
  res.status(204).end();
});

// start.js (the published app) opens the port itself before the database is
// ready, so health checks pass while startup finishes; it just needs the app.
app.use(require('./runtime-errors'));
if (process.env.REPLIT_DEPLOYMENT) db.pragma('query_only = OFF');
module.exports = { app, db, assignReviewedSourcing: require("./sourcing-lsb"), resetApprovedOpportunities: require("./opportunity-register").resetApprovedOpportunities, resetApprovedDrafts: require("./proposal-register").resetApprovedDrafts };
}

// ─────────────────────────────────────────────────────────────────────────────
// LENOG CRM — durable storage for the published app
//
// Replit Autoscale deployments start every container from the files bundled at
// publish time, and anything written to disk is thrown away when the container
// stops or the app is republished. On its own, crm.db would roll back to the
// publish-time copy (losing new users, records and edits).
//
// So in a deployment the SQLite file is only a working copy: the whole database
// is kept in PostgreSQL (DATABASE_URL) as one snapshot row with a version
// number. On startup the snapshot is restored before crm.db is opened. After any
// request that changes data, a new snapshot is saved. Writes take a Postgres
// advisory lock and every request first picks up a newer snapshot saved by
// another instance, so several Autoscale instances stay consistent.
//
// In the Replit workspace (development) this is off and crm.db is used as is,
// so testing never touches live data. Set CRM_PERSIST=1 to force it on.
// ─────────────────────────────────────────────────────────────────────────────

const fs = require("fs");
const os = require("os");
const path = require("path");

const enabled = !!(process.env.REPLIT_DEPLOYMENT || process.env.CRM_PERSIST === "1") && !!process.env.DATABASE_URL;
const LOCK_KEY = 726541; // arbitrary, identifies the CRM write lock
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

let pool = null;
let db = null;
let version = 0; // snapshot version the local crm.db matches
let baseline = 0; // total_changes() when local crm.db last matched `version`
let restored = false;

function getPool() {
  if (!pool) {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 15000 });
    pool.on("error", (err) => console.error("persist: idle Postgres client error:", err.message));
  }
  return pool;
}

const totalChanges = () => db.prepare("SELECT total_changes() AS n").get().n;
const dirty = () => totalChanges() !== baseline;

// Before crm.db is opened: replace it with the saved snapshot, if there is one.
async function restore(dbPath) {
  if (!enabled) return;
  const p = getPool();
  await p.query(`CREATE TABLE IF NOT EXISTS crm_snapshot (
    id INTEGER PRIMARY KEY, version BIGINT NOT NULL, data BYTEA NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  const { rows } = await p.query("SELECT version, data FROM crm_snapshot WHERE id = 1");
  if (rows.length) {
    for (const f of [dbPath, dbPath + "-wal", dbPath + "-shm"]) fs.rmSync(f, { force: true });
    fs.writeFileSync(dbPath, rows[0].data);
    version = Number(rows[0].version);
    console.log(`persist: restored database snapshot v${version} from Postgres (${rows[0].data.length} bytes)`);
  } else {
    console.log("persist: no snapshot in Postgres yet — starting from the bundled crm.db");
  }
  restored = true;
}

// Copy every table from a newer snapshot into the open connection. The
// connection itself stays, so prepared statements held by modules keep working.
function load(data) {
  const tmp = path.join(os.tmpdir(), `crm-snapshot-${process.pid}-${Date.now()}.db`);
  fs.writeFileSync(tmp, data);
  const fk = db.pragma("foreign_keys", { simple: true });
  db.pragma("foreign_keys = OFF");
  db.prepare("ATTACH DATABASE ? AS snap").run(tmp);
  try {
    const tables = (schema) =>
      db.prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_stat%'`).all().map((r) => r.name);
    const theirs = new Set(tables("snap"));
    const cols = (schema, t) => db.prepare(`PRAGMA ${schema}.table_info("${t.replace(/"/g, '""')}")`).all().map((c) => c.name);
    db.transaction(() => {
      for (const t of tables("main")) {
        if (!theirs.has(t)) continue;
        const q = `"${t.replace(/"/g, '""')}"`;
        const shared = cols("snap", t).filter((c) => cols("main", t).includes(c)).map((c) => `"${c.replace(/"/g, '""')}"`).join(", ");
        db.exec(`DELETE FROM main.${q}`);
        if (shared) db.exec(`INSERT INTO main.${q} (${shared}) SELECT ${shared} FROM snap.${q}`);
      }
    })();
  } finally {
    db.exec("DETACH DATABASE snap");
    db.pragma(`foreign_keys = ${fk ? "ON" : "OFF"}`);
    fs.rmSync(tmp, { force: true });
  }
}

// Bring the local copy up to date with the newest saved snapshot.
async function pull(client) {
  const { rows } = await client.query("SELECT version FROM crm_snapshot WHERE id = 1");
  if (!rows.length || Number(rows[0].version) <= version) return;
  const r = await client.query("SELECT version, data FROM crm_snapshot WHERE id = 1");
  load(r.rows[0].data);
  version = Number(r.rows[0].version);
  baseline = totalChanges();
  console.log(`persist: loaded newer snapshot v${version}`);
}

async function push(client) {
  const data = db.serialize();
  const next = version + 1;
  await client.query(
    `INSERT INTO crm_snapshot (id, version, data, updated_at) VALUES (1, $1, $2, now())
     ON CONFLICT (id) DO UPDATE SET version = $1, data = $2, updated_at = now()`,
    [next, data]
  );
  version = next;
  baseline = totalChanges();
}

// Runs `fn` while holding the cross-instance write lock.
async function locked(fn) {
  const client = await getPool().connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    try {
      return await fn(client);
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}

// After every module has set up its tables: save the startup state.
async function attach(database) {
  db = database;
  if (!enabled) return;
  if (!restored) throw new Error("persist: restore() must run before the database is opened");
  baseline = -1; // always save once: migrations / built-in admins may have changed rows
  await locked(async (client) => {
    const { rows } = await client.query("SELECT version FROM crm_snapshot WHERE id = 1");
    const remote = rows.length ? Number(rows[0].version) : 0;
    if (remote > version) {
      // Another instance saved while we were starting; take its data, keep our schema changes.
      await pull(client);
      return;
    }
    await push(client);
  });
  console.log(`persist: database is saved to Postgres (snapshot v${version})`);
}

// Express middleware: install before any route that touches the database.
function middleware(req, res, next) {
  if (!enabled) return next();
  if (SAFE.has(req.method)) {
    getPool().connect().then(async (client) => {
      try { await pull(client); } finally { client.release(); }
    }).then(() => {
      res.once("close", () => { if (dirty()) save().catch(() => {}); });
      next();
    }, next);
    return;
  }
  // Writes: hold the lock until the response is done, then save.
  let release;
  const done = new Promise((r) => (release = r));
  locked(async (client) => {
    await pull(client);
    next();
    await done;
    if (dirty()) await push(client);
  }).catch((err) => {
    console.error("persist: failed to save database to Postgres:", err.message);
    if (!res.headersSent) next(err);
  });
  res.once("close", release);
}

// Saves outstanding local changes (e.g. a read request that wrote something).
function save() {
  return locked(async (client) => {
    const { rows } = await client.query("SELECT version FROM crm_snapshot WHERE id = 1");
    if (rows.length && Number(rows[0].version) !== version) return; // someone else saved first; theirs wins
    if (dirty()) await push(client);
  }).catch((err) => console.error("persist: failed to save database to Postgres:", err.message));
}

module.exports = { enabled, restore, attach, middleware, save };

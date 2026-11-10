'use strict';
// Makes private consistent copies; never changes source databases or PostgreSQL.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');
const root = path.resolve(__dirname, '..');
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const quote = name => '"' + name.replaceAll('"', '""') + '"';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const destination = path.join(root, 'backups', 'production-recovery-' + stamp);
const snapshots = path.join(destination, 'snapshots');
const manifest = { createdUTC: new Date().toISOString(), productionDataVerified: false, approvalGranted: false, sources: [] };
fs.mkdirSync(snapshots, { recursive: true, mode: 0o700 });
fs.chmodSync(destination, 0o700);
function inspect(file) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    db.pragma('query_only = ON');
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw Error('Recovery backup integrity check failed');
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
    const counts = Object.fromEntries(tables.map(t => [t, db.prepare(`SELECT count(*) AS n FROM ${quote(t)}`).get().n]));
    const collections = {};
    if (tables.includes('kv_store')) for (const r of db.prepare('SELECT key,value,updatedAt FROM kv_store').all()) {
      if (!/^lenog_[a-z0-9_]+$/.test(r.key)) continue;
      try { const v = JSON.parse(r.value); if (Array.isArray(v)) collections[r.key] = { count: v.length, updatedUTC: r.updatedAt }; } catch {}
    }
    return { sha256: sha256(fs.readFileSync(file)), bytes: fs.statSync(file).size, integrity: 'ok', tables: tables.length, userVersion: db.pragma('user_version', { simple: true }), counts, collections };
  } finally { db.close(); }
}
async function backup(source, name, provenance) {
  const target = path.join(snapshots, name);
  if (fs.existsSync(target)) throw Error('Refusing to overwrite an existing backup');
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try { await db.backup(target); } finally { db.close(); }
  fs.chmodSync(target, 0o600);
  const entry = { source: provenance || path.relative(root, source), file: path.relative(destination, target), ...inspect(target) };
  manifest.sources.push(entry);
  return target;
}
function privateWrite(file, data) { fs.writeFileSync(file, data, { mode: 0o600, flag: 'wx' }); }
(async () => {
  const selected = await backup(path.join(root, 'crm.db'), 'current-crm.sqlite');
  // Enumerate existing backup files before creating any copies of those files.
  const originals = [];
  function walk(folder) {
    for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
      const f = path.join(folder, e.name);
      if (f.startsWith(destination) || e.name.startsWith('production-recovery-')) continue;
      if (e.isDirectory()) walk(f);
      else if (/\.(db|sqlite|sqlite3)$/.test(e.name)) originals.push(f);
    }
  }
  walk(path.join(root, 'backups'));
  for (let i = 0; i < originals.length; i++) await backup(originals[i], `archive-${i + 1}.sqlite`);
  const equipment = path.join(root, 'backups/equipment-rates-2026-10-15T00-35-41-393Z');
  if (fs.existsSync(equipment)) fs.cpSync(equipment, path.join(destination, 'equipment-archive'), { recursive: true, errorOnExist: true, force: false });
  const configDir = path.join(destination, 'configuration'); fs.mkdirSync(configDir, { mode: 0o700 });
  for (const name of ['.replit', '.gitignore', 'package.json', 'package-lock.json', 'start.js', 'persist.js', 'persistence-config.js','snapshot-validation.js', 'admin.js', 'README.md']) {
    fs.copyFileSync(path.join(root, name), path.join(configDir, name), fs.constants.COPYFILE_EXCL);
    fs.chmodSync(path.join(configDir, name), 0o600);
  }
  const current = new Database(selected, { readonly: true });
  try {
    const rows = current.prepare("SELECT id,ts,email,name,action,details FROM activity_log WHERE module='opportunities' AND details IS NOT NULL ORDER BY id").all();
    const drafts = rows.filter(r => { try { return JSON.parse(r.details).record?.id === 'OPP-021'; } catch { return false; } });
    privateWrite(path.join(destination, 'OPP-021-preserved.json'), JSON.stringify({ status: 'unresolved; not merged into selected snapshot', auditEntries: drafts.map(r => ({ ...r, details: JSON.parse(r.details) })) }, null, 2));
    manifest.opp021AuditEntriesPreserved = drafts.length;
  } finally { current.close(); }
  const history = execFileSync('git', ['log', '--all', '--format=%H%n%aI%n%B%x00'], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const seen = new Set();
  for (const entry of history.split('\0')) {
    const lines = entry.trim().split('\n'), match = entry.match(/Replit-Commit-Deployment-Build-Id: ([a-f0-9-]+)/);
    if (!match || seen.has(match[1])) continue;
    seen.add(match[1]);
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-release-backup-'));
    try {
      for (const name of ['crm.db', 'crm.db-wal', 'crm.db-shm']) {
        const result = spawnSync('git', ['show', `${lines[0]}:${name}`], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
        if (result.status === 0) privateWrite(path.join(temporary, name), result.stdout);
      }
      if (fs.existsSync(path.join(temporary, 'crm.db'))) await backup(path.join(temporary, 'crm.db'), 'release-' + match[1] + '.sqlite', { commit: lines[0], publishedUTC: lines[1], buildID: match[1] });
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  }
  // Frozen deployable candidate. No approval or database initialization occurs.
  const artifactDir = path.join(root, 'deployment-recovery');
  fs.mkdirSync(artifactDir, { mode: 0o700 });
  const artifact = path.join(artifactDir, 'selected.sqlite');
  fs.copyFileSync(selected, artifact, fs.constants.COPYFILE_EXCL); fs.chmodSync(artifact, 0o600);
  const selectedInfo = inspect(artifact);
  manifest.selected = { file: 'deployment-recovery/selected.sqlite', ...selectedInfo };
  privateWrite(path.join(artifactDir, 'manifest.json'), JSON.stringify({ backupDirectory: path.relative(root, destination), ...manifest.selected, productionDataVerified: false, approvalGranted: false }, null, 2));
  privateWrite(path.join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({ backupDirectory: path.relative(root, destination), verifiedSQLiteCopies: manifest.sources.length, selectedSHA256: selectedInfo.sha256, opp021PreservedSeparately: draftsPreserved(), productionDataVerified: false, approvalGranted: false }));
  function draftsPreserved() { return manifest.opp021AuditEntriesPreserved > 0; }
})().catch(error => { console.error('Recovery preparation failed:', error.message); process.exitCode = 1; });

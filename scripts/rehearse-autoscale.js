'use strict';
// Rehearses how the CRM behaves on Replit Autoscale, where an instance gets CPU
// only while a request is open. A local gate stands in front of the CRM and
// pauses the whole process (SIGSTOP) whenever no request is in flight, the way
// Autoscale throttles an idle instance. A simulated person keeps trying to open
// the CRM the way a browser does.
//
//   node scripts/rehearse-autoscale.js <frozen-sqlite> [app-folder]
//
// Needs PostgreSQL binaries (initdb, pg_ctl) on PATH and must not run as root.
// It creates a throwaway PostgreSQL cluster and never touches DATABASE_URL.
// Scenarios:
//   1. cold start: a fresh instance starting while only people's requests give it CPU
//   2. idle: the instance sits paused, the database closes the writer session
//      (Neon does this after 5 idle minutes), then someone opens the CRM
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { once } = require('node:events');
const { spawn, spawnSync } = require('node:child_process');
const { Client } = require('pg');
const { digest, validateSnapshot } = require('../snapshot-validation');
const { migrateSnapshot } = require('./migrate-snapshot');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() { const s = net.createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening'); const p = s.address().port; await new Promise(r => s.close(r)); return p; }
const run = (command, args) => { const r = spawnSync(command, args, { encoding: 'utf8', timeout: 30000 }); if (r.status !== 0) throw Error(command + ' failed: ' + (r.stderr || r.error?.message)); };

async function main() {
  const source = process.argv[2];
  const appRoot = path.resolve(process.argv[3] || path.join(__dirname, '..'));
  if (!source) throw Error('Usage: node scripts/rehearse-autoscale.js <frozen-sqlite> [app-folder]');
  const bytes = fs.readFileSync(source), checksum = digest(bytes), baseline = validateSnapshot(bytes);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-autoscale-'));
  const cluster = path.join(dir, 'pg'), pgPort = await freePort();
  let started = false, client, app, gate;
  const cleanup = async () => {
    if (app) await app.kill();
    if (gate) gate.close();
    if (client) await client.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', cluster, '-m', 'immediate', '-w', 'stop']);
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try {
    run('initdb', ['-D', cluster, '-U', 'autoscale_fixture', '--auth=trust', '--no-locale', '-E', 'UTF8']);
    run('pg_ctl', ['-D', cluster, '-l', path.join(dir, 'pg.log'), '-o', `-h 127.0.0.1 -p ${pgPort} -k ${dir}`, '-w', 'start']); started = true;
    const url = `postgresql://autoscale_fixture@127.0.0.1:${pgPort}/postgres?sslmode=disable`;
    const imported = await migrateSnapshot({ source, execute: true, approvedSHA256: checksum, connectionString: url, expectedHost: '127.0.0.1', expectedPort: String(pgPort), expectedDatabase: 'postgres', output: path.join(dir, 'import.json') });
    if (imported.status !== 'IMPORTED') throw Error('import failed');
    client = new Client({ connectionString: url }); await client.connect();

    const folder = path.join(dir, 'container'); fs.mkdirSync(folder);
    for (const e of fs.readdirSync(appRoot, { withFileTypes: true })) {
      if (e.isFile() && e.name.endsWith('.js')) fs.copyFileSync(path.join(appRoot, e.name), path.join(folder, e.name));
      if (e.isDirectory() && (e.name === 'public' || e.name.endsWith('-reference'))) fs.cpSync(path.join(appRoot, e.name), path.join(folder, e.name), { recursive: true });
    }
    fs.symlinkSync(fs.realpathSync(path.join(__dirname, '..', 'node_modules')), path.join(folder, 'node_modules'), 'dir');
    const appPort = await freePort();
    const env = { ...process.env, PORT: String(appPort), REPLIT_DEPLOYMENT: '1', CRM_PERSIST: '1', CRM_SNAPSHOT_DATABASE_URL: '', CRM_RECOVERY_APPROVED_SHA256: '', ADMIN_EMAILS: 'nobody@example.test', DATABASE_URL: url,
      CRM_EXPECTED_PRODUCTION_HOST: '127.0.0.1', CRM_EXPECTED_PRODUCTION_PORT: String(pgPort), CRM_EXPECTED_PRODUCTION_DATABASE: 'postgres', CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256: checksum, CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256: baseline.schemaSHA256,
      // Local PostgreSQL answers in milliseconds; Neon over the internet does not.
      // Scale the old 5/6 second limits down by the same factor the local database is faster.
      CRM_DB_CONNECT_TIMEOUT_MS: process.env.CRM_DB_CONNECT_TIMEOUT_MS || '', CRM_FENCED_RESTART_MS: '3000' };

    // The app process, restarted like Replit restarts a run command that exits.
    let output = '', child, paused = false, inflight = 0, restarts = 0;
    function spawnApp() {
      child = spawn(process.execPath, [path.join(folder, 'start.js')], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
      paused = false;
      child.stdout.on('data', b => { output += b; }); child.stderr.on('data', b => { output += b; });
      child.on('exit', () => { if (app?.stopping) return; restarts++; setTimeout(spawnApp, 1000); });
      // Like a cold container: it runs until it listens, then waits for traffic.
      setTimeout(() => pause(), 1500);
    }
    const pause = () => { if (!paused && inflight === 0 && child.exitCode === null) { child.kill('SIGSTOP'); paused = true; } };
    const resume = () => { if (paused && child.exitCode === null) { child.kill('SIGCONT'); paused = false; } };
    app = { stopping: false, kill: async () => { app.stopping = true; resume(); if (child.exitCode === null) { child.kill('SIGKILL'); await once(child, 'exit').catch(() => {}); } } };
    spawnApp();

    // The Autoscale gate: CPU only while a request is open.
    const gatePort = await freePort();
    gate = http.createServer((req, res) => {
      inflight++; resume();
      const done = () => { inflight--; setTimeout(pause, 20); };
      const up = http.request({ host: '127.0.0.1', port: appPort, method: req.method, path: req.url, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); r.on('end', done); });
      up.on('error', () => { if (!res.headersSent) { res.writeHead(502); res.end(); } done(); });
      req.pipe(up);
    }).listen(gatePort, '127.0.0.1');

    // A person opening the CRM: the browser asks, gets an answer, and the page
    // asks again 2 seconds after a "not ready" (the old page refreshed every 2 s;
    // the new page waits on /api/ready?wait=1).
    async function personOpens(limitMs) {
      const start = Date.now(); let attempts = 0, refused = 0;
      while (Date.now() - start < limitMs) {
        attempts++;
        try {
          const r = await fetch(`http://127.0.0.1:${gatePort}/api/ready?wait=1`, { signal: AbortSignal.timeout(30000) });
          await r.arrayBuffer();
          if (r.status === 200) return { ready: true, seconds: Math.round((Date.now() - start) / 100) / 10, attempts, refused };
          refused++;
        } catch { refused++; }
        await delay(2000);
      }
      return { ready: false, seconds: Math.round(limitMs / 1000), attempts, refused };
    }

    const limit = Number(process.env.REHEARSAL_LIMIT_MS) || 180000;
    const results = {};
    results.coldStart = { ...(await personOpens(limit)), restarts };

    // Idle: paused with no traffic; the database closes the writer session.
    await delay(1000); pause();
    await delay(15000);
    await client.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name='lenog-crm-writer' AND datname=current_database()");
    await delay(2000);
    const before = restarts;
    results.afterIdle = { ...(await personOpens(limit)), restarts: restarts - before };
    results.log = {
      startupRetries: (output.match(/"event":"startup-retry"/g) || []).length,
      reclaimed: (output.match(/"event":"writer-reclaimed"/g) || []).length,
      restartsLogged: (output.match(/"event":"restarting"/g) || []).length,
      blocked: (output.match(/CRM startup blocked/g) || []).length,
      codes: [...new Set((output.match(/"code":"[A-Z0-9_]+"/g) || []))].slice(0, 12),
    };
    console.log(JSON.stringify(results, null, 2));
  } finally { await cleanup(); }
}

main().catch(error => { console.error(error); process.exit(1); });

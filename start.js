'use strict';
// Keep the public listener independent of synchronous SQLite restoration and
// module initialization. The worker owns the existing CRM and persistence flow.
const http = require('node:http');
const path = require('node:path');
const { Worker, isMainThread, parentPort } = require('node:worker_threads');
const { required, safeError, transientPersistenceCode } = require('./persistence-config');

if (isMainThread) {
  const fs = require('node:fs/promises');
  const zlib = require('node:zlib');
  const { createHash } = require('node:crypto');
  const port = process.env.PORT || 5000;
  const homepagePath = path.join(__dirname, 'public/index.html');
  let worker, backendPort, homepage, ready = false, stopping = false;
  let persisted = required();
  let persistence = { required: persisted, healthy: !persisted, status: persisted ? 'starting' : 'disabled', code: null };
  let persistenceCheckedAt = 0, startupBlocked = false;
  let database = { healthy: false, code: null }, workerCheckedAt = 0;
  const configuredTimeout = Number(process.env.CRM_PROXY_IDLE_TIMEOUT_MS);
  const proxyIdleTimeout = Number.isFinite(configuredTimeout) && configuredTimeout >= 100 ? configuredTimeout : 60000;
  let errorWindow = Date.now(), errorCount = 0;
  // A fenced process can never recover in place: the durable snapshot moved on
  // while it held unsaved changes. Exit after a grace period so the platform
  // replaces it with a fresh instance that restores from PostgreSQL. A lost
  // writer session that is merely reconnecting is not fenced and is never
  // restarted: the worker reclaims it in place. Unacknowledged mutations are
  // never lost: success is only sent after a durable push.
  const configuredRestart = Number(process.env.CRM_FENCED_RESTART_MS);
  const restartDelay = Number.isFinite(configuredRestart) && configuredRestart >= 1000 ? configuredRestart : 30000;
  let restartTimer;
  function scheduleRestart(code) {
    if (restartTimer || stopping) return;
    console.error('crm:', JSON.stringify({ event: 'restart-scheduled', code, delayMs: restartDelay }));
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (persistence?.status !== 'fenced') return; // recovered meanwhile
      console.error('crm:', JSON.stringify({ event: 'restarting', code }));
      process.exit(1);
    }, restartDelay);
  }
  // Autoscale gives the instance CPU only while a request is open. A request
  // that is answered 503 at once ends that window, so a cold start or a health
  // check after an idle spell never gets the time it needs, and the CRM can sit
  // in "temporarily unavailable" until enough people keep refreshing. Instead a
  // request waits (up to CRM_REQUEST_HOLD_MS) while the worker finishes starting
  // or re-checks its database, and is then served normally.
  const configuredHold = Number(process.env.CRM_REQUEST_HOLD_MS);
  const requestHold = Number.isFinite(configuredHold) && configuredHold >= 0 ? configuredHold : (process.env.REPLIT_DEPLOYMENT ? 25000 : 0);
  const waiters = new Set();
  const notifyWaiters = () => { for (const wake of [...waiters]) wake(); };
  let lastNudge = 0;
  function nudge() {
    if (!worker || Date.now() - lastNudge < 1000) return;
    lastNudge = Date.now();
    worker.postMessage({ type: 'probe-now' });
  }
  async function waitUntilServing(req, limit) {
    const deadline = Date.now() + limit;
    while (!available()) {
      if (startupBlocked || stopping || persistence?.status === 'fenced' || req.destroyed) return false;
      const left = deadline - Date.now();
      if (left <= 0) return false;
      nudge();
      await new Promise(resolve => {
        const wake = () => { clearTimeout(timer); waiters.delete(wake); resolve(); };
        const timer = setTimeout(wake, Math.min(left, 1000));
        waiters.add(wake);
      });
    }
    return true;
  }
  // A person who opens a CRM link (for example the Portal sign-in) while it is
  // starting gets a page that waits and continues by itself, not raw JSON.
  // A form post (the Portal launch) gets the page too, but it continues to the
  // CRM home rather than reloading, which would post the form again.
  function wantsPage(req) {
    const mode = String(req.headers['sec-fetch-mode'] || '');
    if (mode) return mode === 'navigate';
    return (req.method === 'GET' || req.method === 'HEAD') && /text\/html/i.test(String(req.headers.accept || ''));
  }
  function waitingPage(res, status, { title, message, reload = true }) {
    const body = Buffer.from(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LENOG CRM</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0f172a;color:#e2e8f0}main{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .75rem}p{margin:.5rem 0;color:#94a3b8;line-height:1.5}.dot{display:inline-block;width:.6rem;height:.6rem;margin:1rem .2rem 0;border-radius:50%;background:#38bdf8;animation:b 1.2s infinite ease-in-out}.dot:nth-child(2){animation-delay:.2s}.dot:nth-child(3){animation-delay:.4s}@keyframes b{0%,80%,100%{opacity:.25}40%{opacity:1}}a{color:#38bdf8}</style></head>
<body><main><h1>${title}</h1><p>${message}</p><div><span class="dot"></span><span class="dot"></span><span class="dot"></span></div><p><a href="${reload ? 'javascript:location.reload()' : '/'}">${reload ? 'Try again now' : 'Open the CRM'}</a></p></main>
<script>(function(){var stop=Date.now()+600000;function go(){${reload ? 'location.reload()' : "location.href='/'"};}
function poll(){if(Date.now()>stop)return;fetch('/api/ready?wait=1',{cache:'no-store',credentials:'same-origin'}).then(function(r){if(r.ok)go();else setTimeout(poll,1000);},function(){setTimeout(poll,3000);});}poll();})();</script></body></html>`);
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'Retry-After': '5' });
    return res.end(res.req?.method === 'HEAD' ? undefined : body);
  }

  function available() {
    return ready && !stopping && database.healthy && Date.now() - workerCheckedAt < 12000 && (!persistence.required || (persistence.healthy && Date.now() - persistenceCheckedAt < 12000));
  }

  function fail(error) {
    console.error('CRM startup failed:', error.stack || error);
    process.exit(1);
  }
  function announceReady() {
    if (!ready && backendPort && homepage) {
      ready = true;
      console.log('LENOG CRM ready');
      notifyWaiters();
    }
  }
  // Compress text responses (HTML, scripts, styles, JSON) for browsers that
  // accept it. Binary exports (PDF, xlsx, images) are already compressed.
  const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml)|image\/svg\+xml)/i;
  const MIN_COMPRESS_BYTES = 1024;
  function negotiateEncoding(req) {
    const accepted = new Map(String(req.headers['accept-encoding'] || '').split(',').map(part => {
      const [name, ...params] = part.trim().toLowerCase().split(';');
      const q = params.map(p => p.trim()).find(p => p.startsWith('q='));
      return [name, q ? Number(q.slice(2)) : 1];
    }));
    for (const name of ['br', 'gzip']) if (accepted.get(name) > 0) return name;
    return null;
  }
  function compressor(encoding, sizeHint = 0) {
    return encoding === 'br'
      ? zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: sizeHint } })
      : zlib.createGzip({ level: 6 });
  }
  function compressBuffer(encoding, buffer) {
    return new Promise((resolve, reject) => {
      const done = (error, result) => error ? reject(error) : resolve(result);
      if (encoding === 'br') zlib.brotliCompress(buffer, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buffer.length } }, done);
      else zlib.gzip(buffer, { level: 6 }, done);
    });
  }
  const addVary = value => {
    const names = String(value || '').split(',').map(v => v.trim()).filter(Boolean);
    return names.some(v => v === '*' || v.toLowerCase() === 'accept-encoding') ? names.join(', ') : [...names, 'Accept-Encoding'].join(', ');
  };
  // The homepage is about 0.9 MB. Browsers revalidate it on every load and get
  // 304 when it is unchanged; compressed copies are cached per content hash.
  let homepageVariant = { hash: null, encoded: new Map() };
  async function sendHomepage(req, res, body) {
    const hash = createHash('sha256').update(body).digest('base64url');
    if (homepageVariant.hash !== hash) homepageVariant = { hash, encoded: new Map() };
    const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ETag: `W/"${hash}"`, Vary: 'Accept-Encoding' };
    const tags = String(req.headers['if-none-match'] || '').split(',').map(tag => tag.trim().replace(/^W\//, ''));
    if (tags.includes(`"${hash}"`) || tags.includes('*')) {
      res.writeHead(304, headers);
      return res.end();
    }
    const encoding = body.length >= MIN_COMPRESS_BYTES ? negotiateEncoding(req) : null;
    let payload = body;
    if (encoding) {
      if (!homepageVariant.encoded.has(encoding)) homepageVariant.encoded.set(encoding, compressBuffer(encoding, body));
      try { payload = await homepageVariant.encoded.get(encoding); headers['Content-Encoding'] = encoding; }
      catch { homepageVariant.encoded.delete(encoding); payload = body; }
    }
    res.writeHead(200, { ...headers, 'Content-Length': payload.length });
    return res.end(req.method === 'HEAD' ? undefined : payload);
  }
  function json(res, status, data) {
    const body = Buffer.from(JSON.stringify(data));
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
    res.end(body);
  }
  const listener = http.createServer(async (req, res) => {
    const started = Date.now();
    const pathname = req.url.split('?')[0];
    // Do not log emails, record identifiers, query strings, or request bodies.
    const category = pathname.startsWith('/api/auth/') ? 'auth' : pathname.startsWith('/api/') ? 'api' : 'page';
    res.on('finish', () => {
      // Unknown API routes are logged with an id-free path so missing routes
      // can be diagnosed in production. No query strings, bodies or emails.
      if (res.statusCode === 404 && category === 'api') console.error('crm:', JSON.stringify({ event: 'http-not-found', method: req.method, path: pathname.replace(/\/[^/]*\d[^/]*/g, '/:id').slice(0, 120) }));
      if (res.statusCode < 500) return;
      if (Date.now() - errorWindow >= 60000) { errorWindow = Date.now(); errorCount = 0; }
      errorCount++;
      console.error('crm:', JSON.stringify({ event: 'http-service-error', category, status: res.statusCode, durationMs: Date.now() - started }));
      if (errorCount % 5 === 0) console.error('crm:', JSON.stringify({ event: 'http-5xx-threshold', count: errorCount, windowMs: 60000 }));
    });
    const read = req.method === 'GET' || req.method === 'HEAD';
    let serving = available();
    // Health stays instant. A readiness check waits only when asked (?wait=1),
    // which the waiting page uses. The homepage waits only if the CRM was
    // already serving and just re-checks its database: while it is still
    // starting, the platform's health check on / needs a quick 200.
    const health = read && pathname === '/api/health';
    const readiness = read && pathname === '/api/ready';
    if (!serving && requestHold > 0 && !health && (!readiness || /[?&]wait=1(&|$)/.test(req.url))) {
      if (pathname !== '/') serving = await waitUntilServing(req, requestHold);
      else if (ready) serving = await waitUntilServing(req, Math.min(requestHold, 8000));
    }
    if (req.destroyed) return;
    if (read && pathname === '/') {
      let body;
      if (serving) {
        try {
          // Workspace assets are served from disk; use the same policy for HTML
          // so preview edits don't mix an old page with newer scripts.
          body = process.env.REPLIT_DEPLOYMENT ? homepage : await fs.readFile(homepagePath);
        } catch (error) {
          console.error('CRM homepage unavailable:', error.code);
          res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '2' });
          return res.end('LENOG CRM is temporarily unavailable. Please refresh in a moment.');
        }
        return sendHomepage(req, res, body);
      }
      if (startupBlocked) {
        body = Buffer.from('LENOG CRM is unavailable. Please try again later.');
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', Refresh: '30' });
        return res.end(body);
      }
      // 200 so platform health checks pass while the CRM starts. The page keeps
      // one request open (/api/ready?wait=1) so the instance has CPU to finish.
      return waitingPage(res, 200, ready
        ? { title: 'LENOG CRM is reconnecting', message: 'The CRM is checking its database. This page continues by itself.' }
        : { title: 'LENOG CRM is starting', message: 'The CRM is starting up. This page continues by itself in a moment.' });
    }
    if (read && (pathname === '/api/health' || pathname === '/api/ready')) {
      return json(res, pathname === '/api/ready' && !serving ? 503 : 200, {
        ok: pathname === '/api/health' || serving,
        ready: serving,
        status: serving ? 'ready' : startupBlocked || ready ? 'unavailable' : 'starting',
        db: path.join(__dirname, 'crm.db'),
        persisted,
        database: { ...database, healthy: database.healthy && Date.now() - workerCheckedAt < 12000 },
        persistence: { ...persistence, healthy: persistence.healthy && (!persistence.required || Date.now() - persistenceCheckedAt < 12000) },
      });
    }
    if (!serving) {
      if (!startupBlocked && wantsPage(req)) {
        return waitingPage(res, 503, { title: 'LENOG CRM is starting', message: 'The CRM is not ready yet. This page continues by itself as soon as it is.', reload: read });
      }
      res.setHeader('Retry-After', '2');
      return json(res, 503, { error: 'The CRM is temporarily unavailable. Please wait a moment and refresh.' });
    }

    // Preserve methods, query strings, authentication headers, binary uploads
    // and streamed exports. The worker's HTTP port is loopback-only.
    const upstream = http.request({ hostname: '127.0.0.1', port: backendPort, method: req.method, path: req.url, headers: req.headers }, response => {
      response.on('error', () => res.destroy());
      const length = Number(response.headers['content-length']);
      const encoding = req.method !== 'HEAD' && response.statusCode === 200 && !response.headers['content-encoding']
        && COMPRESSIBLE.test(response.headers['content-type'] || '') && !(length < MIN_COMPRESS_BYTES) ? negotiateEncoding(req) : null;
      if (!encoding) {
        res.writeHead(response.statusCode, response.headers);
        return response.pipe(res);
      }
      const headers = { ...response.headers, 'content-encoding': encoding, vary: addVary(response.headers.vary) };
      delete headers['content-length'];
      // The body changes per encoding, so the validator becomes weak.
      if (headers.etag && !headers.etag.startsWith('W/')) headers.etag = 'W/' + headers.etag;
      res.writeHead(response.statusCode, headers);
      const stream = compressor(encoding, Number.isFinite(length) ? length : 0);
      stream.on('error', () => res.destroy());
      response.pipe(stream).pipe(res);
    });
    upstream.on('error', () => {
      if (!res.headersSent) json(res, 502, { error: 'The CRM request could not be completed. Please retry.' });
      else res.destroy();
    });
    // An inactivity timeout also covers a worker that accepts a request but
    // never responds. Never retry a mutation: it may already have committed.
    upstream.setTimeout(proxyIdleTimeout, () => {
      console.error('crm:', JSON.stringify({ event: 'upstream-timeout', category }));
      if (!res.headersSent) json(res, 504, { error: 'The CRM request timed out. Check the current record before retrying any change.' });
      else res.destroy();
      upstream.destroy();
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
    req.pipe(upstream);
  });
  listener.on('error', fail);
  listener.listen(port, '0.0.0.0', () => {
    console.log(`LENOG CRM listening on port ${port} (starting up)`);
    fs.readFile(homepagePath).then(buffer => {
      homepage = buffer;
      announceReady();
    }, fail);
    worker = new Worker(__filename);
    worker.on('message', message => {
      if (message.type === 'ready') {
        backendPort = message.port;
        persisted = message.persisted;
        if (message.persistence) persistence = message.persistence;
        persistenceCheckedAt = Date.now();
        database = message.database || { healthy: true, code: null };
        workerCheckedAt = Date.now();
        announceReady();
      } else if (message.type === 'database') {
        database = message.status;
        workerCheckedAt = Date.now();
      } else if (message.type === 'persistence') {
        persistence = message.status;
        persistenceCheckedAt = Date.now();
        if (persistence?.status === 'fenced') scheduleRestart(persistence.code);
      } else if (message.type === 'persistence-blocked') {
        // Only errors that retrying cannot fix reach here (schema, checksum,
        // identity, missing snapshot). They stay blocked for manual repair.
        startupBlocked = true;
        console.error('CRM startup blocked: required persistence unavailable', JSON.stringify(message.error));
      } else if (message.type === 'startup-error') fail(message.error);
      notifyWaiters();
    });
    worker.on('error', fail);
    worker.on('exit', code => {
      if (stopping) process.exit(code === 0 ? 0 : 1);
      fail(new Error(`CRM worker exited unexpectedly (code ${code}).`));
    });
  });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    ready = false;
    console.log('crm:', JSON.stringify({ event: 'shutdown', signal }));
    // Drain public requests before flushing the existing persistence layer.
    listener.close(() => {
      if (worker) worker.postMessage({ type: 'shutdown' });
      else process.exit(0);
    });
    setTimeout(() => { console.error('CRM shutdown timed out before persistence flush completed'); process.exit(1); }, 10000).unref();
  });
} else {
  let persist, database, internalServer, probeTimer, probing = false, shuttingDown = false, wakeStartup;
  // Keep the worker alive even while asynchronous database restore is pending.
  parentPort.on('message', async message => {
    if (message.type === 'probe-now') {
      // A request is waiting: re-check now instead of at the next timer, and
      // cut a startup retry wait short. Autoscale may have paused this
      // process for minutes, so the regular timers can be far behind.
      if (wakeStartup) wakeStartup();
      else if (probeTimer !== undefined && !probing && !shuttingDown) { clearTimeout(probeTimer); probe(); }
      return;
    }
    if (message.type !== 'shutdown' || shuttingDown) return;
    shuttingDown = true;
    clearTimeout(probeTimer);
    if (wakeStartup) wakeStartup();
    try {
      if (internalServer) await new Promise(resolve => internalServer.close(resolve));
      if (persist?.close) await persist.close();
      else if (database && persist.enabled && persist.save) await persist.save();
      if (database?.close) database.close();
      process.exit(0);
    } catch (error) {
      console.error('CRM shutdown failed:', JSON.stringify(safeError(error)));
      process.exit(1);
    }
  });
  async function probe() {
    if (shuttingDown || probing) return;
    probing = true;
    try {
      let health = { healthy: true, code: null };
      try {
        if (database?.prepare) database.prepare('SELECT 1 AS ready').get();
      } catch (error) {
        health = { healthy: false, ...safeError(error) };
        console.error('crm:', JSON.stringify({ event: 'database-probe-failed', code: health.code }));
      }
      parentPort.postMessage({ type: 'database', status: health });
      if (persist.enabled && persist.check) try { await persist.check(); } catch {}
      if (!shuttingDown && persist.status) parentPort.postMessage({ type: 'persistence', status: persist.status() });
    } finally {
      probing = false;
      if (!shuttingDown) { clearTimeout(probeTimer); probeTimer = setTimeout(probe, 2000); }
    }
  }
  // A database that is slow to answer (a paused instance, a sleeping database)
  // is retried in this process rather than by exiting: a restart repeats the
  // whole slow start and, on Autoscale, ran in a loop for hours.
  async function retrying(step) {
    for (let attempt = 1; ; attempt++) {
      try { return await step(); }
      catch (error) {
        const code = safeError(error).code;
        if (shuttingDown || !persist?.enabled || !persist.status || !transientPersistenceCode(code)) throw error;
        const delayMs = Math.min(30000, 1000 * 2 ** Math.min(attempt - 1, 5));
        console.error('crm:', JSON.stringify({ event: 'startup-retry', code, attempt, delayMs }));
        if (persist.reset) await persist.reset();
        await new Promise(resolve => {
          const timer = setTimeout(done, delayMs);
          function done() { clearTimeout(timer); wakeStartup = null; resolve(); }
          wakeStartup = done;
        });
        if (shuttingDown) throw error;
      }
    }
  }
  (async () => {
    persist = require('./persist');
    if (persist.onStatus) persist.onStatus(status => parentPort.postMessage({ type: 'persistence', status }));
    await retrying(() => persist.restore(path.join(__dirname, 'crm.db')));
    const server = require('./server');
    database = server.db;
    await retrying(() => persist.attach(database));
    // Only after snapshot verification and writer attachment, before serving requests.
    const assignedSourcing = (!process.env.REPLIT_DEPLOYMENT || persist.enabled)
      && server.assignReviewedSourcing?.(database);
    if (process.env.REPLIT_DEPLOYMENT && persist.enabled) {
      const opportunitiesReset = server.resetApprovedOpportunities?.(database);
      const proposalsReset = server.resetApprovedDrafts?.(database);
      if (opportunitiesReset || proposalsReset || assignedSourcing) await persist.save();
    } else if (assignedSourcing && persist.enabled) {
      await persist.save();
    }
    internalServer = http.createServer(server.app);
    internalServer.on('error', error => { throw error; });
    internalServer.listen(0, '127.0.0.1', () => {
      parentPort.postMessage({ type: 'ready', port: internalServer.address().port, persisted: persist.enabled, persistence: persist.status?.() });
      probeTimer = setTimeout(probe, 2000);
    });
  })().catch(error => {
    if (persist?.enabled && persist.status) {
      parentPort.postMessage({ type: 'persistence-blocked', error: safeError(error) });
      return; // retain HTTP liveness, block every CRM API, require repair
    }
    parentPort.postMessage({ type: 'startup-error', error: error.stack || String(error) });
    process.exit(1);
  });
}

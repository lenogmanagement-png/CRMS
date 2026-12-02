'use strict';
// Keep the public listener independent of synchronous SQLite restoration and
// module initialization. The worker owns the existing CRM and persistence flow.
const http = require('node:http');
const path = require('node:path');
const { Worker, isMainThread, parentPort } = require('node:worker_threads');
const { required, safeError } = require('./persistence-config');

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
  // A fenced process (lost writer lease) or one blocked by a still-held lease can
  // never recover in place. Exit after a grace period so the platform replaces it
  // with a fresh instance that restores from PostgreSQL and re-acquires the lease.
  // Unacknowledged mutations are never lost: success is only sent after a durable push.
  const RESTARTABLE = new Set(['CRM_PRODUCTION_LEASE_LOST', 'CRM_PRODUCTION_INSTANCE_ALREADY_ACTIVE']);
  const configuredRestart = Number(process.env.CRM_FENCED_RESTART_MS);
  const restartDelay = Number.isFinite(configuredRestart) && configuredRestart >= 1000 ? configuredRestart : 30000;
  let restartTimer;
  // A startup blocked by a dropped or slow database connection (no code, a
  // PostgreSQL/network code such as 57P01 or EPIPE, or an unverifiable session)
  // is transient: retry with a fresh process instead of staying unavailable
  // until someone republishes. Integrity and configuration failures (schema,
  // checksum, identity, missing snapshot) stay blocked for manual repair.
  const TRANSIENT_STARTUP = new Set(['CRM_PERSISTENCE_ERROR', 'CRM_PRODUCTION_DATABASE_UNVERIFIED']);
  const transientStartup = code => RESTARTABLE.has(code) || TRANSIENT_STARTUP.has(code) || (typeof code === 'string' && !code.startsWith('CRM_'));
  function scheduleRestart(code, retryable = RESTARTABLE.has(code)) {
    if (restartTimer || stopping || !retryable) return;
    console.error('crm:', JSON.stringify({ event: 'restart-scheduled', code, delayMs: restartDelay }));
    restartTimer = setTimeout(() => {
      console.error('crm:', JSON.stringify({ event: 'restarting', code }));
      process.exit(1);
    }, restartDelay);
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
    const serving = available();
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
      body = Buffer.from(startupBlocked || ready ? 'LENOG CRM is unavailable. Please try again later.' : 'LENOG CRM is starting. Please refresh in a moment.');
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        Refresh: '2',
      });
      return res.end(body);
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
        startupBlocked = true;
        scheduleRestart(message.error?.code, transientStartup(message.error?.code));
        console.error('CRM startup blocked: required persistence unavailable', JSON.stringify(message.error));
      } else if (message.type === 'startup-error') fail(message.error);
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
  let persist, database, internalServer, probeTimer, shuttingDown = false;
  // Keep the worker alive even while asynchronous database restore is pending.
  parentPort.on('message', async message => {
    if (message.type !== 'shutdown' || shuttingDown) return;
    shuttingDown = true;
    clearTimeout(probeTimer);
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
  (async () => {
    persist = require('./persist');
    if (persist.onStatus) persist.onStatus(status => parentPort.postMessage({ type: 'persistence', status }));
    await persist.restore(path.join(__dirname, 'crm.db'));
    const server = require('./server');
    database = server.db;
    await persist.attach(database);
    internalServer = http.createServer(server.app);
    internalServer.on('error', error => { throw error; });
    internalServer.listen(0, '127.0.0.1', () => {
      parentPort.postMessage({ type: 'ready', port: internalServer.address().port, persisted: persist.enabled, persistence: persist.status?.() });
      async function probe() {
        if (shuttingDown) return;
        let health = { healthy: true, code: null };
        try {
          if (database?.prepare) database.prepare('SELECT 1 AS ready').get();
        } catch (error) {
          health = { healthy: false, ...safeError(error) };
          console.error('crm:', JSON.stringify({ event: 'database-probe-failed', code: health.code }));
        }
        parentPort.postMessage({ type: 'database', status: health });
        if (persist.enabled && persist.check) try { await persist.check(); } catch {}
        if (!shuttingDown) {
          if (persist.status) parentPort.postMessage({ type: 'persistence', status: persist.status() });
          probeTimer = setTimeout(probe, 2000);
        }
      }
      probeTimer = setTimeout(probe, 2000);
    });
  })().catch(error => {
    if (persist?.enabled && persist.status) {
      parentPort.postMessage({ type: 'persistence-blocked', error: safeError(error) });
      return; // retain HTTP liveness, block every CRM API, require restart after repair
    }
    parentPort.postMessage({ type: 'startup-error', error: error.stack || String(error) });
    process.exit(1);
  });
}

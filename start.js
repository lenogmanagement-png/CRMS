'use strict';
// Keep the public listener independent of synchronous SQLite restoration and
// module initialization. The worker owns the existing CRM and persistence flow.
const http = require('node:http');
const path = require('node:path');
const { Worker, isMainThread, parentPort } = require('node:worker_threads');

if (isMainThread) {
  const fs = require('node:fs/promises');
  const port = process.env.PORT || 5000;
  let worker, backendPort, homepage, ready = false, stopping = false;
  let persisted = !!(process.env.REPLIT_DEPLOYMENT || process.env.CRM_PERSIST === '1') && !!process.env.DATABASE_URL;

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
  function json(res, status, data) {
    const body = Buffer.from(JSON.stringify(data));
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
    res.end(body);
  }
  const listener = http.createServer((req, res) => {
    const pathname = req.url.split('?')[0];
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (read && pathname === '/') {
      const body = ready ? homepage : Buffer.from('LENOG CRM is starting. Please refresh in a moment.');
      res.writeHead(200, {
        'Content-Type': ready ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        ...(!ready ? { Refresh: '2' } : {}),
      });
      return res.end(body);
    }
    if (read && (pathname === '/api/health' || pathname === '/api/ready')) {
      return json(res, pathname === '/api/ready' && !ready ? 503 : 200, {
        ok: pathname === '/api/health' || ready,
        ready,
        status: ready ? 'ready' : 'starting',
        db: path.join(__dirname, 'crm.db'),
        persisted,
      });
    }
    if (!ready) {
      res.setHeader('Retry-After', '2');
      return json(res, 503, { error: 'The CRM is starting, try again in a moment' });
    }

    // Preserve methods, query strings, authentication headers, binary uploads
    // and streamed exports. The worker's HTTP port is loopback-only.
    const upstream = http.request({ hostname: '127.0.0.1', port: backendPort, method: req.method, path: req.url, headers: req.headers }, response => {
      res.writeHead(response.statusCode, response.headers);
      response.on('error', () => res.destroy());
      response.pipe(res);
    });
    upstream.on('error', () => {
      if (!res.headersSent) json(res, 502, { error: 'The CRM request could not be completed. Please retry.' });
      else res.destroy();
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
    req.pipe(upstream);
  });
  listener.on('error', fail);
  listener.listen(port, '0.0.0.0', () => {
    console.log(`LENOG CRM listening on port ${port} (starting up)`);
    fs.readFile(path.join(__dirname, 'public/index.html')).then(buffer => {
      homepage = buffer;
      announceReady();
    }, fail);
    worker = new Worker(__filename);
    worker.on('message', message => {
      if (message.type === 'ready') {
        backendPort = message.port;
        persisted = message.persisted;
        announceReady();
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
    // Drain public requests before flushing the existing persistence layer.
    listener.close(() => {
      if (worker) worker.postMessage({ type: 'shutdown' });
      else process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  });
} else {
  let persist, database, internalServer, shuttingDown = false;
  // Keep the worker alive even while asynchronous database restore is pending.
  parentPort.on('message', async message => {
    if (message.type !== 'shutdown' || shuttingDown) return;
    shuttingDown = true;
    try {
      if (internalServer) await new Promise(resolve => internalServer.close(resolve));
      if (database && persist.enabled && persist.save) await persist.save();
      process.exit(0);
    } catch (error) {
      console.error('CRM shutdown failed:', error.stack || error);
      process.exit(1);
    }
  });
  (async () => {
    persist = require('./persist');
    await persist.restore(path.join(__dirname, 'crm.db'));
    const server = require('./server');
    database = server.db;
    await persist.attach(database);
    internalServer = http.createServer(server.app);
    internalServer.on('error', error => { throw error; });
    internalServer.listen(0, '127.0.0.1', () => {
      parentPort.postMessage({ type: 'ready', port: internalServer.address().port, persisted: persist.enabled });
    });
  })().catch(error => {
    parentPort.postMessage({ type: 'startup-error', error: error.stack || String(error) });
    process.exit(1);
  });
}

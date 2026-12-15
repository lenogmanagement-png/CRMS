'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

async function fixture(t, { restore, server, entrypoint = 'start.js', env = {} }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-health-'));
  fs.copyFileSync(path.join(__dirname, '../start.js'), path.join(directory, 'start.js'));
  fs.copyFileSync(path.join(__dirname, '../persistence-config.js'), path.join(directory, 'persistence-config.js'));
  fs.writeFileSync(path.join(directory, 'persist.js'), restore);
  fs.writeFileSync(path.join(directory, 'server.js'), server);
  fs.mkdirSync(path.join(directory, 'public'));
  fs.writeFileSync(path.join(directory, 'public/index.html'), '<html><body>LENOG fixture</body></html>');
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const child = spawn(process.execPath, [path.join(directory, entrypoint)], {
    cwd: directory,
    env: { ...process.env, PORT: String(port), DATABASE_URL: '', CRM_PERSIST: '0', REPLIT_DEPLOYMENT: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  async function waitOutput(value) {
    const deadline = Date.now() + 10000;
    while (!output.includes(value)) {
      if (child.exitCode !== null || child.signalCode !== null) throw Error(output);
      if (Date.now() > deadline) throw Error('Missing startup message ' + value + ': ' + output);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  async function request(url, options = {}) {
    return fetch('http://127.0.0.1:' + port + url, { ...options, signal: AbortSignal.timeout(1500) });
  }
  return { child, waitOutput, request, exited, directory, output: () => output };
}

test('workspace homepage edits are served without restarting CRM', { timeout: 15000 }, async t => {
  const f = await fixture(t, {
    restore: `exports.enabled=false; exports.restore=async()=>{}; exports.attach=async()=>{};`,
    server: `exports.db={}; exports.app=(req,res)=>res.end('ok');`,
  });
  await f.waitOutput('LENOG CRM ready');
  assert.match(await (await f.request('/')).text(), /LENOG fixture/);
  const homepage = path.join(f.directory, 'public/index.html');
  fs.writeFileSync(homepage, '<html><body id="po-margin-reconciliation">Updated fixture</body></html>');
  const updated = await f.request('/');
  assert.equal(updated.status, 200);
  // Always revalidated, so edits show immediately; unchanged pages return 304.
  assert.equal(updated.headers.get('cache-control'), 'no-cache');
  assert.match(await updated.text(), /id="po-margin-reconciliation"/);
  fs.unlinkSync(homepage);
  assert.equal((await f.request('/')).status, 503);
  assert.equal((await f.request('/api/health')).status, 200);
});

test('homepage and text API responses are compressed and revalidated, binary and small responses are not', { timeout: 15000 }, async t => {
  const zlib = require('node:zlib');
  const http = require('node:http');
  const f = await fixture(t, {
    restore: `exports.enabled=false; exports.restore=async()=>{}; exports.attach=async()=>{};`,
    server: `exports.db={}; exports.app=(req,res)=>{
      if(req.url==='/api/big'){res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('ETag','"big-1"');return res.end(JSON.stringify({rows:Array.from({length:2000},(_, i)=>({id:i,name:'Row '+i}))}));}
      if(req.url==='/api/small'){res.setHeader('Content-Type','application/json');return res.end('{"ok":true}');}
      if(req.url==='/export.pdf'){res.setHeader('Content-Type','application/pdf');return res.end(Buffer.alloc(5000,1));}
      res.end('ok');
    };`,
  });
  const homepage = path.join(f.directory, 'public/index.html');
  const html = '<html><body>' + 'LENOG compressed fixture '.repeat(400) + '</body></html>';
  fs.writeFileSync(homepage, html);
  await f.waitOutput('LENOG CRM ready');
  const port = new URL((await f.request('/api/health')).url).port;
  // Raw requests so the transfer encoding is visible (fetch decodes it).
  const raw = (url, headers = {}) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: url, headers }, res => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
  const gz = await raw('/', { 'Accept-Encoding': 'gzip' });
  assert.equal(gz.status, 200); assert.equal(gz.headers['content-encoding'], 'gzip'); assert.equal(gz.headers.vary, 'Accept-Encoding');
  assert.equal(zlib.gunzipSync(gz.body).toString(), html); assert.ok(gz.body.length < html.length / 5);
  const br = await raw('/', { 'Accept-Encoding': 'gzip, deflate, br' });
  assert.equal(br.headers['content-encoding'], 'br'); assert.equal(zlib.brotliDecompressSync(br.body).toString(), html);
  const plain = await raw('/', { 'Accept-Encoding': 'gzip;q=0, identity' });
  assert.equal(plain.headers['content-encoding'], undefined); assert.equal(plain.body.toString(), html);
  assert.equal((await raw('/')).body.toString(), html);
  assert.ok(gz.headers.etag);
  const revalidated = await raw('/', { 'If-None-Match': gz.headers.etag, 'Accept-Encoding': 'gzip' });
  assert.equal(revalidated.status, 304); assert.equal(revalidated.body.length, 0);
  fs.writeFileSync(homepage, html.replace('LENOG', 'Changed'));
  const changed = await raw('/', { 'If-None-Match': gz.headers.etag });
  assert.equal(changed.status, 200); assert.match(changed.body.toString(), /Changed compressed fixture/);

  const api = await raw('/api/big', { 'Accept-Encoding': 'gzip' });
  assert.equal(api.status, 200); assert.equal(api.headers['content-encoding'], 'gzip'); assert.equal(api.headers['content-length'], undefined);
  assert.equal(api.headers.etag, 'W/"big-1"'); assert.match(api.headers.vary, /Accept-Encoding/);
  assert.equal(JSON.parse(zlib.gunzipSync(api.body)).rows.length, 2000);
  assert.equal((await (await f.request('/api/big')).json()).rows[1999].name, 'Row 1999');
  const small = await raw('/api/small', { 'Accept-Encoding': 'gzip' });
  assert.equal(small.headers['content-encoding'], undefined); assert.equal(small.body.toString(), '{"ok":true}');
  const pdf = await raw('/export.pdf', { 'Accept-Encoding': 'gzip' });
  assert.equal(pdf.headers['content-encoding'], undefined); assert.equal(pdf.body.length, 5000);
});

const slowServer = `
console.log('Fixture synchronous initialization started');
const deadline = Date.now() + 6000;
while (Date.now() < deadline) {}
exports.db = {};
exports.app = (req, res) => {
  if (req.url === '/api/block') {
    console.log('Fixture synchronous request started');
    const end = Date.now() + 2000;
    while (Date.now() < end) {}
    return res.end('finished');
  }
  if (req.url.startsWith('/api/echo')) {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      res.writeHead(201, {'Content-Type': req.headers['content-type'], 'X-Fixture': 'preserved'});
      res.end(Buffer.concat(chunks));
    });
    return;
  }
  res.writeHead(200, {'Content-Type': 'application/json'});
  res.end(JSON.stringify({method: req.method, url: req.url, user: req.headers['x-user-email']}));
};`;

test('root health responds during slow synchronous initialization and busy CRM requests', { timeout: 20000 }, async t => {
  const f = await fixture(t, {
    restore: `exports.enabled=false; exports.restore=async()=>{await new Promise(r=>setTimeout(r,100));}; exports.attach=async()=>{};`,
    server: slowServer,
  });
  await f.waitOutput('Fixture synchronous initialization started');
  for (const url of ['/', '/?health=1', '/api/health']) {
    const response = await f.request(url);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  assert.equal((await f.request('/', { method: 'HEAD' })).status, 200);
  assert.equal((await f.request('/api/ready')).status, 503);
  assert.equal((await f.request('/api/private')).status, 503);
  await f.waitOutput('LENOG CRM ready');
  assert.match(await (await f.request('/')).text(), /LENOG fixture/);
  assert.equal((await f.request('/api/ready')).status, 200);
  const health = await (await f.request('/api/health')).json();
  assert.equal(health.ok, true);
  assert.equal(health.ready, true);
  const api = await (await f.request('/api/list?q=part', { headers: { 'X-User-Email': 'fixture@example.test' } })).json();
  assert.equal(api.url, '/api/list?q=part');
  assert.equal(api.user, 'fixture@example.test');
  const binary = Buffer.from([0, 255, 42, 10, 128]);
  const echo = await f.request('/api/echo?upload=1', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: binary });
  assert.equal(echo.status, 201);
  assert.equal(echo.headers.get('x-fixture'), 'preserved');
  assert.deepEqual(Buffer.from(await echo.arrayBuffer()), binary);
  const blocked = fetch('http://127.0.0.1:' + new URL(echo.url).port + '/api/block', { signal: AbortSignal.timeout(6000) });
  await f.waitOutput('Fixture synchronous request started');
  assert.equal((await f.request('/')).status, 200);
  assert.equal((await f.request('/api/health')).status, 200);
  assert.equal(await (await blocked).text(), 'finished');
});

test('a stalled development worker becomes unready and recovers after the event loop resumes', { timeout: 30000 }, async t => {
  const f = await fixture(t, {
    restore: `exports.enabled=false; exports.restore=async()=>{}; exports.attach=async()=>{};`,
    server: `exports.db={}; exports.app=(req,res)=>{console.log('Fixture stalled');const end=Date.now()+14000;while(Date.now()<end){}res.end('recovered');};`,
  });
  await f.waitOutput('LENOG CRM ready');
  const request = fetch((await f.request('/api/ready')).url.replace('/api/ready','/api/stall'));
  await f.waitOutput('Fixture stalled');
  await new Promise(resolve => setTimeout(resolve, 12500));
  assert.equal((await f.request('/api/health')).status, 200);
  assert.equal((await f.request('/api/ready')).status, 503);
  assert.equal(await (await request).text(), 'recovered');
  for (let i=0; i<30; i++) {
    if ((await f.request('/api/ready')).status===200) return;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.fail('Worker did not recover readiness');
});

test('a silent upstream times out with a safe response and later requests still work', async t => {
  const f = await fixture(t, {
    env: { CRM_PROXY_IDLE_TIMEOUT_MS: '200' },
    restore: `exports.enabled=false; exports.restore=async()=>{}; exports.attach=async()=>{};`,
    server: `exports.db={}; exports.app=(req,res)=>{if(req.url==='/api/hang')return;res.end('working');};`,
  });
  await f.waitOutput('LENOG CRM ready');
  const response = await f.request('/api/hang');
  assert.equal(response.status,504);
  assert.match((await response.json()).error,/check.*before.*retry/i);
  assert.equal(await (await f.request('/api/working')).text(),'working');
  assert.match(f.output(),/upstream-timeout/);
});

test('repeated service errors emit a threshold event without logging identity or query values', async t => {
  const f = await fixture(t, {
    restore: `exports.enabled=false; exports.restore=async()=>{}; exports.attach=async()=>{};`,
    server: `exports.db={}; exports.app=(req,res)=>{res.writeHead(503);res.end('temporarily unavailable');};`,
  });
  await f.waitOutput('LENOG CRM ready');
  for(let i=0;i<5;i++) {
    const response=await f.request('/api/auth/login?private=do-not-log',{headers:{'X-User-Email':'do-not-log@example.test'}});
    assert.equal(response.status,503);await response.text();
  }
  await f.waitOutput('http-5xx-threshold');
  assert.match(f.output(),/"category":"auth"/);
  assert.equal(f.output().includes('do-not-log'),false);
});

test('readiness detects SQLite probe errors and recovers without replacing the database', async t => {
  const f = await fixture(t, {
    restore: `exports.enabled=false; exports.restore=async()=>{}; exports.attach=async()=>{};`,
    server: `let broken=false;exports.db={prepare:()=>({get:()=>{if(broken)throw Object.assign(Error('private fixture SQL'),{code:'SQLITE_IOERR'});return {ready:1};}})};exports.app=(req,res)=>{broken=true;setTimeout(()=>{broken=false;},4000);res.end('ok');};`,
  });
  await f.waitOutput('LENOG CRM ready');
  await f.request('/api/break');
  await new Promise(resolve=>setTimeout(resolve,2200));
  const response=await f.request('/api/ready');
  assert.equal(response.status,503);
  assert.equal((await response.json()).database.code,'SQLITE_IOERR');
  assert.equal(f.output().includes('private fixture SQL'),false);
  await new Promise(resolve=>setTimeout(resolve,4200));
  assert.equal((await f.request('/api/ready')).status,200);
});

test('root health remains available while PostgreSQL restore is pending, without marking APIs ready', async t => {
  const f = await fixture(t, {
    restore: `exports.enabled=true; exports.restore=async()=>{console.log('Fixture restore pending');await new Promise(()=>{});}; exports.attach=async()=>{};`,
    server: `throw Error('Server must not open before restore finishes');`,
  });
  await f.waitOutput('Fixture restore pending');
  const response = await f.request('/');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /starting/i);
  assert.equal((await f.request('/api/ready')).status, 503);
  assert.equal((await f.request('/api/private')).status, 503);
});

test('running server.js directly opens the health listener before database initialization', async t => {
  const f = await fixture(t, {
    entrypoint: 'server.js',
    restore: `exports.enabled=true; exports.restore=async()=>{console.log('Fixture direct restore pending');await new Promise(()=>{});}; exports.attach=async()=>{};`,
    server: fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8'),
  });
  await f.waitOutput('Fixture direct restore pending');
  for (const url of ['/', '/?health=1', '/api/health']) {
    const response = await f.request(url);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  assert.equal((await f.request('/', { method: 'HEAD' })).status, 200);
  assert.equal((await f.request('/api/ready')).status, 503);
  assert.equal((await f.request('/api/private')).status, 503);
});

test('a startup failure is logged and exits rather than permanently hiding a broken CRM behind health responses', async t => {
  const f = await fixture(t, {
    restore: `exports.restore=async()=>{throw Error('Fixture restore failed');};`,
    server: `throw Error('Unexpected server load');`,
  });
  const [code] = await f.exited;
  assert.equal(code, 1);
  assert.match(f.output(), /Fixture restore failed/);
});

for (const enabled of [false, true]) {
  test(`shutdown ${enabled ? 'flushes enabled persistence' : 'does not connect to a disabled persistence database'}`, async t => {
    const f = await fixture(t, {
      restore: `exports.enabled=${enabled}; exports.restore=async()=>{}; exports.attach=async()=>{}; exports.save=async()=>{console.log('Fixture persistence flushed');};`,
      server: `exports.db={}; exports.app=(req,res)=>res.end('ready');`,
    });
    await f.waitOutput('LENOG CRM ready');
    f.child.kill('SIGTERM');
    const [code] = await f.exited;
    assert.equal(code, 0);
    assert.equal(f.output().includes('Fixture persistence flushed'), enabled);
  });
}

test('a CRM worker crash stops the public listener instead of reporting a permanently healthy application', async t => {
  const f = await fixture(t, {
    restore: `exports.enabled=false; exports.restore=async()=>{}; exports.attach=async()=>{};`,
    server: `exports.db={}; exports.app=(req,res)=>{res.end('sent');setImmediate(()=>{throw Error('Fixture CRM crashed');});};`,
  });
  await f.waitOutput('LENOG CRM ready');
  await f.request('/api/trigger').catch(() => undefined);
  const [code] = await f.exited;
  assert.equal(code, 1);
  assert.match(f.output(), /Fixture CRM crashed/);
});

// Autoscale gives an instance CPU only while a request is open. These tests
// cover what the CRM does about that: hold requests instead of answering 503 at
// once, retry a slow database in the same process, and recover after a pause.
test('with a request hold, an API call made during startup waits and is served once ready', { timeout: 20000 }, async t => {
  const f = await fixture(t, {
    env: { CRM_REQUEST_HOLD_MS: '8000' },
    restore: `exports.enabled=false; exports.restore=async()=>{console.log('Fixture slow restore');await new Promise(r=>setTimeout(r,1500));}; exports.attach=async()=>{};`,
    server: `exports.db={}; exports.app=(req,res)=>res.end('served '+req.url);`,
  });
  await f.waitOutput('Fixture slow restore');
  const port = new URL((await f.request('/api/health')).url).port;
  const response = await fetch('http://127.0.0.1:' + port + '/api/held', { signal: AbortSignal.timeout(8000) });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'served /api/held');
  // The platform health check on / is never held while starting.
  assert.equal((await f.request('/api/health')).status, 200);
});

test('a slow or dropped database during startup is retried in the same process instead of restarting', { timeout: 30000 }, async t => {
  const f = await fixture(t, {
    restore: `let attempts=0; exports.enabled=true; exports.status=()=>({required:false,healthy:true,status:'ready'}); exports.reset=async()=>{console.log('Fixture reset');};
      exports.restore=async()=>{attempts++; if(attempts<3) throw Object.assign(Error('timeout exceeded when trying to connect'),{}); console.log('Fixture restored after '+attempts);};
      exports.attach=async()=>{}; exports.check=async()=>{};`,
    server: `exports.db={}; exports.app=(req,res)=>res.end('ok');`,
  });
  await f.waitOutput('LENOG CRM ready');
  assert.match(f.output(), /"event":"startup-retry","code":"CRM_DATABASE_CONNECT_TIMEOUT","attempt":1/);
  assert.match(f.output(), /Fixture reset/);
  assert.match(f.output(), /Fixture restored after 3/);
  assert.equal(f.child.exitCode, null);
  assert.doesNotMatch(f.output(), /"event":"restarting"/);
  assert.equal(await (await f.request('/api/x')).text(), 'ok');
});

test('a browser opening a CRM link while it is starting gets a page that continues by itself, scripts still get JSON', { timeout: 15000 }, async t => {
  const f = await fixture(t, {
    restore: `exports.enabled=false; exports.restore=async()=>{console.log('Fixture restore pending');await new Promise(()=>{});}; exports.attach=async()=>{};`,
    server: `throw Error('not reached');`,
  });
  await f.waitOutput('Fixture restore pending');
  // fetch() always sends Sec-Fetch-Mode: cors, so the browser request is made raw.
  const port = new URL((await f.request('/api/health')).url).port;
  const page = await new Promise((resolve, reject) => {
    require('node:http').get({ host: '127.0.0.1', port, path: '/api/auth/lenog/login', headers: { 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html' } }, res => {
      let body = ''; res.on('data', c => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
    }).on('error', reject);
  });
  assert.equal(page.status, 503);
  assert.match(page.type, /text\/html/);
  const html = page.body;
  assert.match(html, /LENOG CRM is starting/);
  assert.match(html, /\/api\/ready\?wait=1/);
  const api = await f.request('/api/auth/lenog/login', { headers: { 'Sec-Fetch-Mode': 'cors' } });
  assert.equal(api.status, 503);
  assert.match((await api.json()).error, /temporarily unavailable/);
  const root = await f.request('/');
  assert.equal(root.status, 200);
  assert.match(await root.text(), /starting/i);
});

test('after the whole process is paused (as Autoscale does when idle), the first request is served, not refused', { timeout: 40000 }, async t => {
  const f = await fixture(t, {
    // Required persistence whose check is a 300 ms database round trip, as in production.
    env: { CRM_REQUEST_HOLD_MS: '10000', CRM_PERSIST: '1' },
    restore: `const state={required:true,healthy:true,status:'ready',code:null};
      exports.enabled=true; exports.status=()=>state; exports.restore=async()=>{}; exports.attach=async()=>{};
      exports.check=async()=>{await new Promise(r=>setTimeout(r,300));return state;};`,
    server: `exports.db={prepare:()=>({get:()=>({ready:1})})}; exports.app=(req,res)=>res.end('after pause');`,
  });
  await f.waitOutput('LENOG CRM ready');
  const port = new URL((await f.request('/api/health')).url).port;
  f.child.kill('SIGSTOP');
  await new Promise(resolve => setTimeout(resolve, 14000)); // longer than the 12 s health window
  f.child.kill('SIGCONT');
  const response = await fetch('http://127.0.0.1:' + port + '/api/first', { signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'after pause');
});

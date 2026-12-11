/*
 * LENOG CRM tutorial: the browser sandbox. Must be the first script on the page.
 *
 * While a lesson runs, every call the CRM makes to /api/... is answered here,
 * in the browser, from dummy data held in memory (public/tutorial/fixtures.js).
 * Nothing reaches the real API except the identity calls in PASSTHROUGH and
 * the learner's own tutorial progress. Saves change the in-memory copy only,
 * so the real screens behave as if the save worked, and the copy is thrown
 * away when the page reloads at the end of the lesson.
 *
 * Three layers keep real records safe, and each one alone is enough:
 *   1. fetch, XMLHttpRequest and sendBeacon are replaced, so requests are
 *      answered locally instead of being sent. The CRM's localStorage copies
 *      of its collections are kept in memory too, so the real cached copy in
 *      this browser is never overwritten with dummy data.
 *   2. The crms_tutorial cookie is set for the whole lesson. Cookies ride on
 *      every request the browser makes, however a screen makes it.
 *   3. The server refuses any write that carries that cookie (tutorial.js).
 *
 * Starting and ending a lesson reloads the page, so no real record is on
 * screen during a lesson and no dummy record is left on screen after it.
 */
(function () {
  'use strict';
  var RUN_KEY = 'crms.tutorial.run';
  var COOKIE = 'crms_tutorial';
  function setCookie() { document.cookie = COOKIE + '=1; path=/; SameSite=Lax'; }
  function clearCookie() { document.cookie = COOKIE + '=; path=/; Max-Age=0; SameSite=Lax'; }

  var run = null;
  try { run = JSON.parse(sessionStorage.getItem(RUN_KEY) || 'null'); } catch (e) { run = null; }

  var T = window.CrmsTutorial = {
    RUN_KEY: RUN_KEY,
    COOKIE: COOKIE,
    setCookie: setCookie,
    clearCookie: clearCookie,
    run: run,
    active: !!(run && typeof run.lessonId === 'string'),
    lessons: [],
    fixtures: { store: {}, get: {} },
    routes: [],
    /** What the sandbox saw. Read by the automated lesson test. */
    log: { handled: [], unknown: [], blocked: [], passthrough: [] },
    /** Set by the step engine: judge a request before and after it is answered. */
    hooks: { before: null, after: null },
    realUser: null,
    lesson: function (l) { T.lessons.push(l); },
    route: function (method, path, fn) { T.routes.push({ method: method, path: path, fn: fn }); }
  };

  // A tab that is not running a lesson must never carry the tutorial cookie,
  // or the server would refuse its real saves. It can be left behind when a
  // lesson tab is closed abruptly, so clear it whenever the page starts
  // without a lesson. A lesson tab sets it again every two seconds.
  if (!T.active) { clearCookie(); return; }
  setCookie();
  document.documentElement.classList.add('crms-tutorial');
  // The module screens' dummy answers, recorded from the real server code by
  // scripts/tutorial-capture.js. Loaded only during a lesson, before fixtures.js.
  document.write('<script src="/tutorial/fixtures-captured.js"><\/script>');

  // ── The tutorial account ──────────────────────────────────────────────────
  // The learner's own name and email, with every module open except the
  // administration screens, so anyone can take any lesson. Safe because no
  // request reaches the real server, which still applies the real account.
  var MODULES = ['clients', 'contacts', 'opportunities', 'proposals', 'tenders', 'activities', 'visits',
    'equipment', 'bapteec_bom', 'bapteec_inquiry', 'swec_code', 'trading_performance', 'tender_performance',
    'supplier_po_performance', 'customer_po_performance', 'sourcing_quotation_performance',
    'reports', 'reports_generate', 'reports_manage', 'reports_finalize', 'admin', 'admin_log'];
  var CLOSED = { admin: true, admin_log: true, reports_manage: true, reports_finalize: true };
  T.MODULES = MODULES;
  function tutorialUser(user) {
    var perms = {};
    MODULES.forEach(function (m) { perms[m] = CLOSED[m] ? { view: false, edit: false } : { view: true, edit: true }; });
    var out = {};
    for (var k in user) out[k] = user[k];
    out.perms = perms;
    return out;
  }

  // ── Requests ──────────────────────────────────────────────────────────────
  var PASSTHROUGH = [
    { method: 'GET', path: /^\/api\/auth\/(status|session)$/ },
    { method: 'POST', path: /^\/api\/auth\/(login|logout)$/ },
    { method: 'GET', path: /^\/api\/tutorial\/progress$/ },
    { method: 'POST', path: /^\/api\/tutorial\/progress$/ }
  ];
  var MANAGED = ['lenog_crm_contacts', 'lenog_crm_clients', 'lenog_crm_opps', 'lenog_crm_opps_ctr', 'lenog_crm_proposals',
    'lenog_crm_pro_ctr', 'lenog_crm_visits_v3', 'lenog_crm_visit_counter', 'lenog_crm_entity_owners', 'lenog_crm_tenders',
    'lenog_crm_bb_counters', 'lenog_tenders_v20260824', 'lenog_crm_trading'];
  var MSET = {};
  MANAGED.forEach(function (k) { MSET[k] = true; });

  function parseUrl(url) {
    var u;
    try { u = new URL(String(url), location.href); } catch (e) { return null; }
    if (u.origin !== location.origin || u.pathname.indexOf('/api/') !== 0) return null;
    return u;
  }
  function parseBody(body) {
    if (body == null) return null;
    if (typeof body === 'string') { try { return JSON.parse(body); } catch (e) { return body; } }
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      var o = {};
      body.forEach(function (v, k) { o[k] = v; });
      return o;
    }
    return body;
  }
  function json(status, body) { return { status: status, body: body }; }
  function parsed(v) { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return v; } }

  // The dummy store: the CRM's collections, as /api/store serves them.
  var store = {};
  function seedStore() {
    store = {};
    var s = T.fixtures.store || {};
    for (var k in s) store[k] = typeof s[k] === 'string' ? s[k] : JSON.stringify(s[k]);
  }
  T.storeValue = function (key) { return parsed(store[key]); };

  function handleStore(req) {
    var m;
    if (req.method === 'GET' && req.path === '/api/store') {
      if (!T._seeded) { seedStore(); T._seeded = true; }
      return json(200, { data: store });
    }
    if ((m = req.path.match(/^\/api\/store\/([^/]+)$/))) {
      var key = decodeURIComponent(m[1]);
      if (req.method === 'PUT') {
        var v = req.body && req.body.value;
        store[key] = typeof v === 'string' ? v : JSON.stringify(v == null ? null : v);
        return json(200, { ok: true });
      }
      if (req.method === 'DELETE') { delete store[key]; return { status: 204, body: null }; }
    }
    return null;
  }

  function fixtureGet(req) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return null;
    var g = T.fixtures.get || {};
    var full = req.path + (req.search || '');
    if (Object.prototype.hasOwnProperty.call(g, full)) return json(200, clone(g[full]));
    if (Object.prototype.hasOwnProperty.call(g, req.path)) return json(200, clone(g[req.path]));
    return null;
  }
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

  function answer(req) {
    var before = T.hooks.before && T.hooks.before(req);
    if (before) { T.log.handled.push(req.method + ' ' + req.path + ' (refused by the lesson check)'); return before; }
    var res = null;
    for (var i = 0; i < T.routes.length && !res; i++) {
      var r = T.routes[i];
      if (r.method !== req.method) continue;
      var m = req.path.match(r.path);
      if (m) res = r.fn(req, m, T);
    }
    if (!res) res = handleStore(req);
    if (!res) res = fixtureGet(req);
    if (!res) {
      T.log.unknown.push(req.method + ' ' + req.path + (req.search || ''));
      res = json(req.method === 'GET' ? 404 : 403, { error: 'This part of the CRM is not used in the tutorial. Nothing was saved.' });
    } else {
      T.log.handled.push(req.method + ' ' + req.path);
    }
    if (T.hooks.after) { try { T.hooks.after(req, res); } catch (e) { /* lesson code must not break the screen */ } }
    return res;
  }
  T.answer = answer;

  function isPassthrough(method, path) {
    return PASSTHROUGH.some(function (p) { return p.method === method && p.path.test(path); });
  }
  // Identity calls answer with the real account; the screens get the tutorial one.
  function patchIdentity(path, text) {
    if (!/^\/api\/auth\/(session|login)$/.test(path)) return text;
    try {
      var data = JSON.parse(text);
      if (data && data.user) { T.realUser = data.user; data.user = tutorialUser(data.user); return JSON.stringify(data); }
    } catch (e) { /* not JSON */ }
    return text;
  }

  function headerMap(h) {
    var out = {};
    if (!h) return out;
    if (typeof Headers !== 'undefined' && h instanceof Headers) h.forEach(function (v, k) { out[k.toLowerCase()] = v; });
    else if (Array.isArray(h)) h.forEach(function (p) { out[String(p[0]).toLowerCase()] = p[1]; });
    else for (var k in h) out[k.toLowerCase()] = h[k];
    return out;
  }
  function toRequest(method, u, body, headers) {
    return { method: method, path: u.pathname, search: u.search, query: u.searchParams, body: parseBody(body), headers: headerMap(headers) };
  }

  // ── fetch ─────────────────────────────────────────────────────────────────
  var realFetch = window.fetch.bind(window);
  T.realFetch = realFetch;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' || input instanceof URL ? String(input) : input && input.url;
    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var u = parseUrl(url);
    if (!u) return realFetch(input, init);
    if (isPassthrough(method, u.pathname)) {
      T.log.passthrough.push(method + ' ' + u.pathname);
      return realFetch(input, init).then(function (res) {
        if (!/^\/api\/auth\/(session|login)$/.test(u.pathname)) return res;
        return res.text().then(function (text) {
          return new Response(patchIdentity(u.pathname, text), { status: res.status, headers: res.headers });
        });
      });
    }
    var bodyPromise = init && init.body != null ? Promise.resolve(init.body)
      : (input && typeof input === 'object' && input.text && method !== 'GET' ? input.text() : Promise.resolve(null));
    return bodyPromise.then(function (body) {
      var res = answer(toRequest(method, u, body, (init && init.headers) || (input && input.headers)));
      // Let the screen render between request and answer, as with a real server.
      return new Promise(function (resolve) {
        setTimeout(function () {
          resolve(res.status === 204 || res.body == null
            ? new Response(null, { status: res.status === 200 ? 204 : res.status })
            : new Response(JSON.stringify(res.body), { status: res.status, headers: { 'Content-Type': 'application/json' } }));
        }, 30);
      });
    });
  };

  // ── XMLHttpRequest (the CRM loads its data with synchronous XHR) ──────────
  var RealXHR = window.XMLHttpRequest;
  function FakeXHR() {
    this.readyState = 0; this.status = 0; this.statusText = ''; this.responseText = ''; this.response = '';
    this.responseType = ''; this._headers = {}; this._listeners = {};
    this.onload = null; this.onerror = null; this.onreadystatechange = null; this.onloadend = null;
  }
  FakeXHR.prototype.open = function (method, url, async) {
    this._method = String(method || 'GET').toUpperCase(); this._url = url; this._async = async !== false;
    this._u = parseUrl(url);
    if (!this._u || isPassthrough(this._method, this._u.pathname)) {
      this._real = new RealXHR();
      this._real.open(method, url, this._async);
    }
    this.readyState = 1;
  };
  FakeXHR.prototype.setRequestHeader = function (k, v) { if (this._real) this._real.setRequestHeader(k, v); else this._headers[k] = v; };
  FakeXHR.prototype.getResponseHeader = function (k) {
    if (this._real) return this._real.getResponseHeader(k);
    return /content-type/i.test(k) ? 'application/json' : null;
  };
  FakeXHR.prototype.getAllResponseHeaders = function () { return this._real ? this._real.getAllResponseHeaders() : 'content-type: application/json\r\n'; };
  FakeXHR.prototype.addEventListener = function (type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); };
  FakeXHR.prototype.removeEventListener = function (type, fn) {
    this._listeners[type] = (this._listeners[type] || []).filter(function (f) { return f !== fn; });
  };
  FakeXHR.prototype.abort = function () { if (this._real) this._real.abort(); };
  FakeXHR.prototype._emit = function (type) {
    var ev = { type: type, target: this, currentTarget: this };
    if (typeof this['on' + type] === 'function') this['on' + type](ev);
    (this._listeners[type] || []).forEach(function (fn) { fn.call(this, ev); }, this);
  };
  FakeXHR.prototype._finish = function (status, text) {
    this.readyState = 4; this.status = status; this.statusText = String(status);
    this.responseText = text; this.response = this.responseType === 'json' ? parsed(text) : text;
    this._emit('readystatechange'); this._emit('load'); this._emit('loadend');
  };
  FakeXHR.prototype.send = function (body) {
    var self = this;
    if (this._real) {
      var real = this._real, path = this._u && this._u.pathname;
      if (this._u) T.log.passthrough.push(this._method + ' ' + path);
      var done = function () { self._finish(real.status, path ? patchIdentity(path, real.responseText) : real.responseText); };
      if (!this._async) { real.send(body); done(); return; }
      real.onload = done;
      real.onerror = function () { self.readyState = 4; self._emit('error'); self._emit('loadend'); };
      real.send(body);
      return;
    }
    var res = answer(toRequest(this._method, this._u, body, this._headers));
    var text = res.body == null ? '' : JSON.stringify(res.body);
    if (!this._async) this._finish(res.status, text);
    else setTimeout(function () { self._finish(res.status, text); }, 30);
  };
  window.XMLHttpRequest = FakeXHR;

  if (navigator.sendBeacon) {
    var realBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      if (parseUrl(url)) { T.log.blocked.push('beacon ' + url); return true; }
      return realBeacon(url, data);
    };
  }

  // ── localStorage copies of the CRM collections ────────────────────────────
  // The CRM mirrors its collections into localStorage. During a lesson they
  // live in memory instead, so the real cached copy is never overwritten.
  var memory = {};
  var proto = window.Storage && Storage.prototype;
  if (proto) {
    var get = proto.getItem, set = proto.setItem, remove = proto.removeItem;
    var isLocal = function (s) { try { return s === window.localStorage; } catch (e) { return false; } };
    proto.getItem = function (k) {
      if (isLocal(this) && MSET[k]) return Object.prototype.hasOwnProperty.call(memory, k) ? memory[k] : null;
      return get.call(this, k);
    };
    proto.setItem = function (k, v) {
      if (isLocal(this) && MSET[k]) { memory[k] = String(v); return; }
      return set.call(this, k, v);
    };
    proto.removeItem = function (k) {
      if (isLocal(this) && MSET[k]) { delete memory[k]; return; }
      return remove.call(this, k);
    };
  }

  // Keep the cookie for as long as the lesson tab is open; another tab
  // starting up clears it. Take it away when this tab goes.
  setInterval(setCookie, 2000);
  window.addEventListener('pagehide', clearCookie);
  window.addEventListener('pageshow', setCookie);
})();

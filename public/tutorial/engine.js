/*
 * LENOG CRM tutorial: the step engine and everything the learner sees.
 *
 * Loaded at the end of the page, after the CRM's own scripts. Adds the
 * Tutorial button to the header, the one time "New to CRMS?" card, the lesson
 * picker, and while a lesson runs, the orange frame, the highlight ring and the
 * step card. Lessons are registered by public/tutorial/lessons/*.js.
 *
 * A lesson starts and ends with a page reload (see sandbox.js), so a lesson
 * always begins at step 1 on a fresh copy of the dummy data.
 *
 * Step checks:
 *   next     the learner presses Next (reading only)
 *   view     the learner reaches a screen
 *   dom      something is on screen; polled while the step is open
 *   choice   a question about the screen, answered on the card
 *   request  the screen sends a matching save to the (fake) server; a wrong
 *            save is refused the way the real server refuses one, and the card
 *            lists what is wrong
 * Three wrong attempts show the answer. There is no skip.
 */
(function () {
  'use strict';
  var T = window.CrmsTutorial;
  if (!T) return;
  var USER = window.__LENOG_USER__;
  var LANG_KEY = 'crms.tutorial.lang';
  var WELCOME_KEY = 'crms.tutorial.welcome.dismissed';
  var WRONG_BEFORE_ANSWER = 3;
  T.WRONG_BEFORE_ANSWER = WRONG_BEFORE_ANSWER;

  // ── Language ──────────────────────────────────────────────────────────────
  var lang = 'en';
  try { lang = localStorage.getItem(LANG_KEY) === 'ms' ? 'ms' : 'en'; } catch (e) { /* default */ }
  function tr(t) { if (t == null) return ''; if (typeof t === 'string') return t; return t[lang] || t.en || ''; }
  T.tr = tr;
  var UI = {
    tutorial: { en: 'Tutorial', ms: 'Tutorial' },
    mode: { en: 'Tutorial mode', ms: 'Mod tutorial' },
    modeSub: { en: 'Dummy data · nothing is saved', ms: 'Data contoh · tiada apa disimpan' },
    step: { en: 'Step {n} of {t}', ms: 'Langkah {n} daripada {t}' },
    next: { en: 'Next', ms: 'Seterusnya' },
    hint: { en: 'Show hint', ms: 'Tunjuk petunjuk' },
    takeMe: { en: 'Take me there', ms: 'Bawa saya ke sana' },
    exit: { en: 'Exit tutorial', ms: 'Keluar tutorial' },
    correct: { en: 'Correct', ms: 'Betul' },
    notYet: { en: 'Not quite yet:', ms: 'Belum lagi:' },
    wrongChoice: { en: 'That is not right. Look at the screen again.', ms: 'Itu tidak betul. Lihat skrin sekali lagi.' },
    answer: { en: 'The answer', ms: 'Jawapannya' },
    waiting: { en: 'Waiting for you to do this on the screen', ms: 'Menunggu anda melakukannya pada skrin' },
    complete: { en: 'Lesson complete', ms: 'Pelajaran selesai' },
    completeBody: { en: 'Well done. Nothing you did was saved: every record in this lesson was dummy data.', ms: 'Syabas. Tiada apa yang anda lakukan disimpan: setiap rekod dalam pelajaran ini ialah data contoh.' },
    nextLesson: { en: 'Next lesson', ms: 'Pelajaran seterusnya' },
    allLessons: { en: 'All lessons', ms: 'Semua pelajaran' },
    finish: { en: 'Finish', ms: 'Selesai' },
    pickerTitle: { en: 'CRMS tutorial', ms: 'Tutorial CRMS' },
    pickerSub: { en: 'Hands on lessons on the real screens with dummy data. Nothing you do in a lesson is saved, and every module is open to you while it runs.', ms: 'Pelajaran praktikal pada skrin sebenar dengan data contoh. Tiada apa yang anda lakukan dalam pelajaran disimpan, dan setiap modul dibuka untuk anda semasa ia berjalan.' },
    start: { en: 'Start', ms: 'Mula' },
    again: { en: 'Take again', ms: 'Ulang' },
    minutes: { en: '{m} min', ms: '{m} min' },
    steps: { en: '{s} steps', ms: '{s} langkah' },
    completed: { en: 'Completed {d}', ms: 'Selesai {d}' },
    close: { en: 'Close', ms: 'Tutup' },
    welcomeTitle: { en: 'New to CRMS?', ms: 'Baru menggunakan CRMS?' },
    welcomeBody: { en: 'Take the five minute CRMS Basics lesson. It runs on dummy data, so nothing you do is saved.', ms: 'Ikuti pelajaran Asas CRMS selama lima minit. Ia menggunakan data contoh, jadi tiada apa yang anda lakukan disimpan.' },
    welcomeStart: { en: 'Start CRMS Basics', ms: 'Mula Asas CRMS' },
    notNow: { en: 'Not now', ms: 'Bukan sekarang' },
    minimise: { en: 'Shrink the card', ms: 'Kecilkan kad' },
    expand: { en: 'Show the step', ms: 'Tunjuk langkah' }
  };
  function ui(key, vars) {
    var s = tr(UI[key]);
    for (var k in (vars || {})) s = s.replace('{' + k + '}', vars[k]);
    return s;
  }
  function setLang(next) {
    lang = next === 'ms' ? 'ms' : 'en';
    try { localStorage.setItem(LANG_KEY, lang); } catch (e) { /* ignore */ }
    renderAll();
  }
  T.setLang = setLang;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // Lesson text may mark words **bold**.
  // **bold**, and [label](/tutorial/...) for the lesson's own demo files.
  function rich(t) {
    return esc(tr(t)).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\[([^\]]+)\]\((\/tutorial\/[A-Za-z0-9._\/-]+)\)/g, '<a class="tut-link" href="$2" download><i class="ti ti-download"></i> $1</a>');
  }
  function el(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }

  // ── Progress (the one thing the tutorial saves) ───────────────────────────
  var progress = [];
  function authHeaders(extra) {
    var h = { 'X-User-Email': USER ? USER.email : '' };
    for (var k in (extra || {})) h[k] = extra[k];
    return h;
  }
  function loadProgress() {
    return fetch('/api/tutorial/progress', { headers: authHeaders() })
      .then(function (r) { return r.ok ? r.json() : { progress: [] }; })
      .then(function (d) { progress = (d && d.progress) || []; T.progress = progress; renderAll(); })
      .catch(function () { /* the tutorial works without it */ });
  }
  function markComplete(lessonId) {
    return fetch('/api/tutorial/progress', { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ lessonId: lessonId }) })
      .then(function (r) { T.lastProgressStatus = r.status; return loadProgress(); })
      .catch(function () { /* ignore */ });
  }
  function doneAt(id) {
    for (var i = 0; i < progress.length; i++) if (progress[i].lessonId === id) return progress[i].completedAt;
    return null;
  }

  // ── Start and exit (both reload the page) ─────────────────────────────────
  function startLesson(id) {
    try { sessionStorage.setItem(T.RUN_KEY, JSON.stringify({ lessonId: id })); } catch (e) { return; }
    T.setCookie();
    location.reload();
  }
  function exitLesson() {
    try { sessionStorage.removeItem(T.RUN_KEY); } catch (e) { /* ignore */ }
    T.clearCookie();
    location.reload();
  }
  T.start = startLesson;
  T.exit = exitLesson;
  function findLesson(id) { for (var i = 0; i < T.lessons.length; i++) if (T.lessons[i].id === id) return T.lessons[i]; return null; }

  // ── Header button ─────────────────────────────────────────────────────────
  var button;
  function mountButton() {
    var host = document.querySelector('.app-header .ah-l');
    if (!host || button) return;
    button = el('<button type="button" class="tut-btn" id="tut-start" data-tour="tutorial"><i class="ti ti-school" aria-hidden="true"></i><span></span></button>');
    button.addEventListener('click', function () { openPicker(); });
    host.appendChild(button);
  }
  function renderButton() {
    if (!button) return;
    button.querySelector('span').textContent = ui('tutorial');
    button.title = ui('pickerTitle');
    button.classList.toggle('on', T.active);
  }

  // ── Lesson picker ─────────────────────────────────────────────────────────
  var picker = null;
  function openPicker() { closeWelcome(false); picker = true; renderPicker(); }
  function closePicker() { picker = null; var o = document.getElementById('tut-picker'); if (o) o.remove(); }
  T.openPicker = openPicker;
  function renderPicker() {
    var old = document.getElementById('tut-picker');
    if (old) old.remove();
    if (!picker) return;
    var groups = [], byGroup = {};
    T.lessons.forEach(function (l) {
      var g = tr(l.group);
      if (!byGroup[g]) { byGroup[g] = []; groups.push(g); }
      byGroup[g].push(l);
    });
    var html = '<div class="tut-overlay" id="tut-picker" role="dialog" aria-modal="true" aria-labelledby="tut-picker-title"><div class="tut-picker">' +
      '<div class="tut-picker-head"><div style="flex:1"><h3 id="tut-picker-title"><i class="ti ti-school"></i> ' + esc(ui('pickerTitle')) + '</h3><p>' + esc(ui('pickerSub')) + '</p></div>' +
      langToggle() + '<button class="tut-x" data-act="close" aria-label="' + esc(ui('close')) + '"><i class="ti ti-x"></i></button></div><div class="tut-picker-list">';
    groups.forEach(function (g) {
      html += '<div class="tut-group">' + esc(g) + '</div>';
      byGroup[g].forEach(function (l) {
        var done = doneAt(l.id);
        html += '<div class="tut-lesson" data-lesson="' + esc(l.id) + '"><div class="tut-lesson-main"><div class="tut-lesson-title">' + esc(tr(l.title)) + '</div>' +
          '<div class="tut-lesson-sum">' + esc(tr(l.summary)) + '</div><div class="tut-lesson-meta"><span><i class="ti ti-clock"></i> ' + esc(ui('minutes', { m: l.minutes })) + '</span>' +
          '<span>' + esc(ui('steps', { s: l.steps.length })) + '</span>' +
          (done ? '<span class="tut-done"><i class="ti ti-circle-check"></i>' + esc(ui('completed', { d: new Date(done).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) })) + '</span>' : '') +
          '</div></div><button class="tut-b ' + (done ? '' : 'pri') + '" data-start="' + esc(l.id) + '">' + esc(ui(done ? 'again' : 'start')) + '</button></div>';
      });
    });
    html += '</div></div></div>';
    var node = el(html);
    node.addEventListener('click', function (ev) {
      var t = ev.target.closest('[data-start],[data-act],[data-lang]');
      if (ev.target === node) return closePicker();
      if (!t) return;
      if (t.dataset.start) startLesson(t.dataset.start);
      else if (t.dataset.act === 'close') closePicker();
      else if (t.dataset.lang) setLang(t.dataset.lang);
    });
    node.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closePicker(); });
    document.body.appendChild(node);
    var first = node.querySelector('[data-start]');
    if (first) first.focus();
  }
  function langToggle() {
    return '<div class="tut-lang" role="group" aria-label="Language"><button type="button" data-lang="en" class="' + (lang === 'en' ? 'on' : '') + '">EN</button><button type="button" data-lang="ms" class="' + (lang === 'ms' ? 'on' : '') + '">BM</button></div>';
  }

  // ── First sign in card ────────────────────────────────────────────────────
  var welcomeShown = false;
  function welcomeKey() { return WELCOME_KEY + ':' + (USER ? USER.email : ''); }
  function maybeWelcome() {
    if (T.active || welcomeShown || progress.length) return;
    try { if (localStorage.getItem(welcomeKey())) return; } catch (e) { return; }
    welcomeShown = true;
    renderWelcome();
  }
  function renderWelcome() {
    var old = document.getElementById('tut-welcome');
    if (old) old.remove();
    if (!welcomeShown || T.active || progress.length) return;
    var node = el('<div class="tut-welcome" id="tut-welcome" role="dialog" aria-labelledby="tut-welcome-title"><h4 id="tut-welcome-title"><i class="ti ti-school"></i>' + esc(ui('welcomeTitle')) + '</h4><p>' + esc(ui('welcomeBody')) + '</p>' +
      '<div class="tut-actions">' + langToggle() + '<span class="sp"></span><button class="tut-b" data-act="later">' + esc(ui('notNow')) + '</button><button class="tut-b pri" data-act="basics">' + esc(ui('welcomeStart')) + '</button></div></div>');
    node.addEventListener('click', function (ev) {
      var t = ev.target.closest('[data-act],[data-lang]');
      if (!t) return;
      if (t.dataset.lang) return setLang(t.dataset.lang);
      if (t.dataset.act === 'later') closeWelcome(true);
      if (t.dataset.act === 'basics') startLesson('basics');
    });
    document.body.appendChild(node);
  }
  function closeWelcome(remember) {
    welcomeShown = false;
    if (remember) { try { localStorage.setItem(welcomeKey(), new Date().toISOString()); } catch (e) { /* ignore */ } }
    var old = document.getElementById('tut-welcome');
    if (old) old.remove();
  }

  // ── Running a lesson ──────────────────────────────────────────────────────
  var state = null; // { lesson, index, attempts, errors, hintShown, justPassed, finished, wrongChoice }
  var memory = {};
  var pending = null;
  T.memory = memory;
  // The request the current step has accepted: fixtures answer a recorded save only for it.
  Object.defineProperty(T, 'pendingRequest', { get: function () { return pending; } });

  // A modal <dialog> makes everything outside it inert, so the card and ring
  // move into the top open dialog while one is showing.
  function host() {
    var open = [].slice.call(document.querySelectorAll('dialog[open]')).filter(function (d) {
      try { return d.matches(':modal'); } catch (e) { return true; }
    });
    return open[open.length - 1] || document.body;
  }
  T.host = host;
  function rehome(node) { var h = host(); if (node && node.parentNode !== h) h.appendChild(node); }

  function step() { return state && !state.finished ? state.lesson.steps[state.index] : null; }
  function value(v) { return typeof v === 'function' ? v(memory) : v; }

  function currentView() {
    try { return typeof curModule === 'string' ? curModule : null; } catch (e) { return null; } // eslint-disable-line no-undef
  }
  // A step's place: a view name (opened with nav) or { here(), go() } for screens that are overlays.
  function placeOf(s) {
    var p = value(s.page);
    if (!p) return null;
    if (typeof p === 'string') {
      return {
        here: function () { return currentView() === p && !anyOverlayOpen(); },
        go: function () { closeOverlays(); if (typeof window.nav === 'function') window.nav(p); }
      };
    }
    return p;
  }
  function anyOverlayOpen() {
    return ['tw-overlay', 't-overlay', 'tsr-overlay', 'tp-overlay', 'mmr-overlay'].some(function (id) {
      var o = document.getElementById(id);
      return o && o.style.display && o.style.display !== 'none';
    });
  }
  function closeOverlays() {
    ['closeTradingView', 'closeTenderWinView', 'closeTenderDetail', 'closeVisitDetail'].forEach(function (fn) {
      try { if (typeof window[fn] === 'function') window[fn](); } catch (e) { /* ignore */ }
    });
  }
  T.placeHere = function (s) { var p = placeOf(s); return !p || p.here(); };

  function begin(lesson) {
    state = { lesson: lesson, index: 0, attempts: 0, errors: [], hintShown: false, justPassed: false, finished: false, wrongChoice: false };
    T.state = state;
    if (lesson.start) { try { lesson.start(memory); } catch (e) { /* ignore */ } }
    else if (lesson.startView && typeof window.nav === 'function') window.nav(lesson.startView);
    renderAll();
  }
  function advance() {
    if (!state || state.finished) return;
    if (state.index >= state.lesson.steps.length - 1) {
      state.finished = true; state.errors = []; state.justPassed = false;
      T.completing = markComplete(state.lesson.id);
    } else {
      state.index++; state.attempts = 0; state.errors = []; state.hintShown = false; state.wrongChoice = false; state.justPassed = true;
      var s = step();
      if (s && s.onEnter) { try { s.onEnter(memory); } catch (e) { /* ignore */ } }
      setTimeout(function () { if (state) { state.justPassed = false; renderCard(); } }, 1400);
    }
    renderAll();
    bringIntoView();
  }
  // When the next step points below or above the visible part of the page,
  // scroll it into view (twice: some screens draw their content a moment later).
  function bringIntoView() {
    var at = state && state.index;
    [350, 1200].forEach(function (ms) {
      setTimeout(function () {
        if (!state || state.index !== at || state.finished) return;
        var t = T.target();
        if (!t) return;
        var r = t.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight * 0.65) t.scrollIntoView({ block: r.height > window.innerHeight * 0.6 ? 'start' : 'center' });
      }, ms);
    });
  }
  function wrong(errors) {
    state.attempts++; state.errors = errors; state.justPassed = false;
    renderCard();
  }
  T.next = function () { var s = step(); if (s && s.check.kind === 'next') advance(); };
  T.choose = function (i) {
    var s = step();
    if (!s || s.check.kind !== 'choice') return;
    if (i === s.check.correct) { advance(); return; }
    state.wrongChoice = true;
    wrong(s.check.why ? [s.check.why] : []);
  };

  // Saves: judged before the fake server answers, passed once it has.
  T.hooks.before = function (req) {
    var s = step();
    if (!s || s.check.kind !== 'request') return null;
    var c = s.check;
    if (c.method !== req.method || !c.path.test(req.path)) return null;
    if (c.when && !c.when(req, memory)) return null;
    var errors = (c.validate && c.validate(req, memory)) || [];
    if (errors.length) {
      wrong(errors);
      return { status: 422, body: { error: 'Tutorial check: ' + errors.map(tr).join(' ') } };
    }
    pending = req;
    return null;
  };
  T.hooks.after = function (req, res) {
    if (pending !== req) return;
    pending = null;
    var s = step();
    if (!s || res.status >= 400) return;
    if (s.check.onPass) s.check.onPass(req, res.body, memory);
    advance();
  };

  // Screen and on screen checks are polled while their step is open.
  setInterval(function () {
    var s = step();
    if (!s) return;
    var c = s.check, ok = false;
    try {
      if (c.kind === 'view') ok = placeOf(s) ? placeOf(s).here() : false;
      else if (c.kind === 'dom') ok = !!c.test(memory);
    } catch (e) { ok = false; }
    if (ok) advance();
    else positionRing();
  }, 300);

  // ── Targets ───────────────────────────────────────────────────────────────
  // A CSS selector, or { selector, text, then } for the smallest visible match
  // whose text includes `text`; a list holds alternatives, first one visible wins.
  function visible(node) {
    if (!node || !node.getClientRects().length) return false;
    var cs = getComputedStyle(node);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }
  function resolve(spec) {
    if (!spec) return null;
    if (Array.isArray(spec)) { for (var i = 0; i < spec.length; i++) { var f = resolve(spec[i]); if (f) return f; } return null; }
    if (typeof spec === 'string') {
      var all = document.querySelectorAll(spec);
      for (var j = 0; j < all.length; j++) if (visible(all[j]) && !all[j].closest('.tut-card')) return all[j];
      return null;
    }
    var list = Array.prototype.filter.call(document.querySelectorAll(spec.selector), function (n) {
      return visible(n) && !n.closest('.tut-card') && (!spec.text || (n.textContent || '').toLowerCase().indexOf(spec.text.toLowerCase()) >= 0);
    });
    list.sort(function (a, b) { return (a.textContent || '').length - (b.textContent || '').length; });
    var hit = list[0] || null;
    if (hit && spec.then) {
      var inner = hit.querySelectorAll(spec.then);
      for (var k = 0; k < inner.length; k++) if (visible(inner[k])) return inner[k];
      return null;
    }
    return hit;
  }
  T.resolve = resolve;
  T.target = function () { var s = step(); return s ? resolve(value(s.target)) : null; };

  var ring, frame;
  function positionRing() {
    rehome(document.getElementById('tut-card'));
    var s = step();
    var t = s && s.target ? resolve(value(s.target)) : null;
    if (!t) { if (ring) ring.style.display = 'none'; placeCard({ left: -1, right: -1, top: -1, bottom: -1 }); return; }
    if (!ring) { ring = document.createElement('div'); ring.className = 'tut-ring'; document.body.appendChild(ring); }
    rehome(ring);
    var r = t.getBoundingClientRect();
    placeCard(r);
    ring.style.display = 'block';
    ring.style.left = (r.left - 4) + 'px'; ring.style.top = (r.top - 4) + 'px';
    ring.style.width = (r.width + 8) + 'px'; ring.style.height = (r.height + 8) + 'px';
  }
  // The card moves out of the way of the control it points at: bottom right,
  // else bottom left, else top left.
  var corner = 'br';
  function placeCard(r) {
    var card = document.getElementById('tut-card');
    if (!card) return;
    var w = card.offsetWidth, h = card.offsetHeight, vw = window.innerWidth, vh = window.innerHeight, m = 18;
    var spots = { br: [vw - w - m, vh - h - m], bl: [m, vh - h - m], tl: [m, m] };
    var overlaps = function (k) {
      var x = spots[k][0], y = spots[k][1];
      return !(r.right < x || r.left > x + w || r.bottom < y || r.top > y + h);
    };
    // Side panels open on the right: keep clear of them too.
    var panel = document.querySelector('.client-drawer.open, .opp-drawer.open, .pro-drawer.open, .ten-drawer.open, .vis-drawer.open');
    var pr = panel && panel.getBoundingClientRect();
    var clear = function (k) {
      if (!pr || pr.width < 50) return true;
      var x = spots[k][0];
      return x + w < pr.left || x > pr.right;
    };
    var pick = ['br', 'bl', 'tl'].filter(function (k) { return !overlaps(k) && clear(k); })[0] ||
      ['br', 'bl', 'tl'].filter(function (k) { return !overlaps(k); })[0] || 'br';
    if (pick !== corner) { corner = pick; applyCorner(card); }
  }
  function applyCorner(card) {
    card.style.left = corner === 'br' ? '' : '18px';
    card.style.right = corner === 'br' ? '18px' : 'auto';
    card.style.top = corner === 'tl' ? '18px' : 'auto';
    card.style.bottom = corner === 'tl' ? 'auto' : '18px';
  }
  window.addEventListener('scroll', positionRing, true);
  window.addEventListener('resize', positionRing);

  // ── Step card ─────────────────────────────────────────────────────────────
  var minimised = false;
  function renderCard() {
    var old = document.getElementById('tut-card');
    if (old) old.remove();
    if (!state) return;
    if (!frame) { frame = document.createElement('div'); frame.className = 'tut-frame'; frame.setAttribute('aria-hidden', 'true'); document.body.appendChild(frame); }
    var head = '<div class="tut-card-head"><div class="tut-mode">' + esc(ui('mode')) + '<span>' + esc(ui('modeSub')) + '</span></div>' + langToggle() +
      '<button class="tut-x" data-act="min" aria-label="' + esc(ui(minimised ? 'expand' : 'minimise')) + '" title="' + esc(ui(minimised ? 'expand' : 'minimise')) + '"><i class="ti ti-' + (minimised ? 'arrows-maximize' : 'minus') + '"></i></button></div>';
    var body = '';
    if (minimised) {
      body = '';
    } else if (state.finished) {
      var nextL = nextLesson();
      body = '<div class="tut-card-body"><div class="tut-title"><i class="ti ti-confetti"></i> ' + esc(ui('complete')) + '</div><div class="tut-text">' + esc(ui('completeBody')) + '</div>' +
        '<div class="tut-actions">' + (nextL ? '<button class="tut-b pri" data-start="' + esc(nextL.id) + '">' + esc(ui('nextLesson')) + ': ' + esc(tr(nextL.title)) + '</button>' : '') +
        '<button class="tut-b" data-act="picker">' + esc(ui('allLessons')) + '</button><span class="sp"></span><button class="tut-b" data-act="exit">' + esc(ui('finish')) + '</button></div></div>';
    } else {
      var s = step(), c = s.check, total = state.lesson.steps.length;
      var place = placeOf(s);
      body = '<div class="tut-card-body"><div class="tut-step-no">' + esc(tr(state.lesson.title)) + ' · ' + esc(ui('step', { n: state.index + 1, t: total })) + '</div>' +
        '<div class="tut-progress"><i style="width:' + Math.round(100 * state.index / total) + '%"></i></div>' +
        '<div class="tut-title">' + rich(s.title) + '</div><div class="tut-text">' + rich(s.body) + '</div>';
      if (state.justPassed) body += '<div class="tut-box ok"><i class="ti ti-check"></i> ' + esc(ui('correct')) + '</div>';
      if (state.errors.length || state.wrongChoice) {
        body += '<div class="tut-box err">' + (state.wrongChoice && !state.errors.length ? esc(ui('wrongChoice')) : esc(ui(state.wrongChoice ? 'wrongChoice' : 'notYet')) + '<ul>' + state.errors.map(function (e) { return '<li>' + rich(e) + '</li>'; }).join('') + '</ul>') + '</div>';
      }
      if (state.hintShown && s.hint) body += '<div class="tut-box hint"><i class="ti ti-bulb"></i> ' + rich(s.hint) + '</div>';
      if (state.attempts >= WRONG_BEFORE_ANSWER && s.answer) body += '<div class="tut-box ans"><b>' + esc(ui('answer')) + ':</b> ' + rich(s.answer) + '</div>';
      if (c.kind === 'choice') {
        body += '<div class="tut-choices">' + c.options.map(function (o, i) { return '<button type="button" data-choice="' + i + '">' + rich(o) + '</button>'; }).join('') + '</div>';
      }
      body += '<div class="tut-actions">';
      if (c.kind === 'next') body += '<button class="tut-b pri" data-act="next">' + esc(ui('next')) + ' <i class="ti ti-arrow-right"></i></button>';
      else if (c.kind !== 'choice') body += '<span class="tut-wait"><i class="ti ti-hand-finger"></i>' + esc(ui('waiting')) + '</span>';
      if (place && !place.here()) body += '<button class="tut-b" data-act="go"><i class="ti ti-map-pin"></i>' + esc(ui('takeMe')) + '</button>';
      if (s.hint && !state.hintShown) body += '<button class="tut-b" data-act="hint"><i class="ti ti-bulb"></i>' + esc(ui('hint')) + '</button>';
      body += '<span class="sp"></span><button class="tut-b warn" data-act="exit">' + esc(ui('exit')) + '</button></div></div>';
    }
    var card = el('<div class="tut-card' + (minimised ? ' min' : '') + '" id="tut-card" role="region" aria-live="polite" aria-label="' + esc(ui('mode')) + '">' + head + body + '</div>');
    card.addEventListener('click', function (ev) {
      var t = ev.target.closest('[data-act],[data-lang],[data-choice],[data-start]');
      if (!t) return;
      if (t.dataset.lang) return setLang(t.dataset.lang);
      if (t.dataset.start) return startLesson(t.dataset.start);
      if (t.dataset.choice != null) return T.choose(Number(t.dataset.choice));
      var a = t.dataset.act;
      if (a === 'next') T.next();
      else if (a === 'hint') { state.hintShown = true; renderCard(); }
      else if (a === 'go') { var p = placeOf(step()); if (p) p.go(memory); renderCard(); }
      else if (a === 'exit') exitLesson();
      else if (a === 'picker') openPicker();
      else if (a === 'min') { minimised = !minimised; renderCard(); }
    });
    host().appendChild(card);
    applyCorner(card);
    positionRing();
  }
  function nextLesson() {
    var i = T.lessons.indexOf(state.lesson);
    for (var k = 1; k <= T.lessons.length; k++) {
      var l = T.lessons[(i + k) % T.lessons.length];
      if (l !== state.lesson && !doneAt(l.id)) return l;
    }
    return null;
  }
  // "Take me there" appears and disappears as the learner moves around.
  var lastHere = null;
  setInterval(function () {
    var s = step();
    if (!s || minimised) return;
    var p = placeOf(s), here = !p || p.here();
    if (here !== lastHere) { lastHere = here; renderCard(); }
  }, 500);

  function renderAll() {
    renderButton();
    if (picker) renderPicker();
    renderWelcome();
    renderCard();
  }

  // ── Boot ──────────────────────────────────────────────────────────────────
  function boot() {
    if (!USER) return; // the sign in gate is showing
    mountButton();
    if (T.active) {
      var lesson = findLesson(T.run.lessonId);
      if (!lesson) { exitLesson(); return; }
      begin(lesson);
      loadProgress();
    } else {
      loadProgress().then(maybeWelcome);
      renderAll();
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

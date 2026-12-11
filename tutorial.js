'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// LENOG CRM: server side of the new user tutorial.
//
// While a lesson runs, the browser answers every CRM API call itself from
// dummy data (public/tutorial/sandbox.js) and sets the `crms_tutorial` cookie.
// Cookies ride on every request a browser makes, however a screen makes it,
// so if any request ever slipped past the browser sandbox, the guard below
// refuses it before a route can save anything.
//
// Only writes are refused. Reads stay open because they cannot change a
// record, and they are still limited by the person's real permissions. The
// exceptions are signing in again (the page revalidates its identity on every
// load), signing out, and the learner's own tutorial progress, the one thing
// the tutorial is meant to save.
//
// Progress lives under a reserved kv_store key, like the Portal sign in
// state in admin.js: no schema change, so the pinned production schema hash
// (CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256) stays valid. The key is reserved, so
// /api/store never sends it to a browser and no screen can overwrite it.
// ─────────────────────────────────────────────────────────────────────────────

const TUTORIAL_COOKIE = 'crms_tutorial';
const PROGRESS_KEY = 'lenog_crm_tutorial_progress';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ALLOWED_WRITES = [/^\/api\/tutorial\//, /^\/api\/auth\/(login|logout)$/];
// Lesson ids come from public/tutorial/lessons. Not checked against a list, so
// a new lesson needs no server change, but kept to a plain slug.
const LESSON_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_LESSONS_PER_USER = 200;
const REFUSAL = 'The CRMS tutorial is running in this browser, so nothing can be saved. Exit the tutorial (or close its tab) and try again.';

function hasTutorialCookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === TUTORIAL_COOKIE && part.slice(at + 1).trim() === '1') return true;
  }
  return false;
}

function tutorialWriteGuard(req, res, next) {
  if (SAFE_METHODS.has(req.method) || !hasTutorialCookie(req)) return next();
  const path = String(req.originalUrl || '').split('?')[0];
  if (!path.startsWith('/api/')) return next();
  if (ALLOWED_WRITES.some(p => p.test(path))) return next();
  res.status(403).json({ error: REFUSAL, code: 'CRM_TUTORIAL_ACTIVE' });
}

// Registered after admin.js, so `req.user` is the signed in, active caller.
function installTutorialProgress(app, db) {
  const read = db.prepare('SELECT value FROM kv_store WHERE key = ?');
  const write = db.prepare('INSERT INTO kv_store (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt');
  const readAll = () => {
    try {
      const parsed = JSON.parse((read.get(PROGRESS_KEY) || {}).value || '{}');
      return parsed && typeof parsed.users === 'object' && parsed.users ? parsed.users : {};
    } catch { return {}; }
  };
  const mine = (users, email) => {
    const own = users[email] && typeof users[email] === 'object' ? users[email] : {};
    return Object.entries(own)
      .filter(([id, at]) => LESSON_ID.test(id) && typeof at === 'string')
      .map(([lessonId, completedAt]) => ({ lessonId, completedAt }));
  };
  const record = db.transaction((email, lessonId) => {
    const users = readAll();
    const own = users[email] && typeof users[email] === 'object' ? users[email] : {};
    if (!own[lessonId] && Object.keys(own).length >= MAX_LESSONS_PER_USER) return null;
    const completedAt = new Date().toISOString();
    users[email] = { ...own, [lessonId]: completedAt };
    write.run(PROGRESS_KEY, JSON.stringify({ v: 1, users }), completedAt);
    return { lessonId, completedAt };
  });

  app.get('/api/tutorial/progress', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ progress: mine(readAll(), req.user.email) });
  });
  app.post('/api/tutorial/progress', (req, res) => {
    const lessonId = typeof (req.body && req.body.lessonId) === 'string' ? req.body.lessonId : '';
    if (!LESSON_ID.test(lessonId)) return res.status(400).json({ error: 'A valid lessonId is required' });
    const row = record(req.user.email, lessonId);
    if (!row) return res.status(400).json({ error: 'Too many lessons recorded' });
    res.json(row);
  });
}

module.exports = { TUTORIAL_COOKIE, PROGRESS_KEY, REFUSAL, hasTutorialCookie, tutorialWriteGuard, installTutorialProgress };

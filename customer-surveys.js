'use strict';
// Customer satisfaction survey. Customers answer on the public /survey page
// (no CRM login); staff with the Customer Surveys permission review results.

// Shared with schema-migrations.js: the production schema pin hashes this exact text.
const TABLE_SQL = `CREATE TABLE IF NOT EXISTS customer_survey_responses (
    id TEXT PRIMARY KEY, submitted_at TEXT NOT NULL, entity TEXT NOT NULL,
    overall INTEGER NOT NULL, recommend INTEGER NOT NULL,
    speed INTEGER, accuracy INTEGER, delivery INTEGER, communication INTEGER,
    did_well TEXT NOT NULL, improve TEXT NOT NULL,
    name TEXT NOT NULL, company TEXT NOT NULL, email TEXT NOT NULL
  )`;

// New answers: LSB, LSK or not sure. 'sp' is no longer offered but older
// responses keep it, so it stays readable in reports.
const ENTITIES = ['lsb', 'lsk', 'unsure'];
const REPORT_ENTITIES = ['lsb', 'lsk', 'sp', 'unsure'];
const ENTITY_NAMES = { lsb: 'Lenog Sdn. Bhd.', lsk: 'Lenog (Sarawak) Sdn. Bhd.', sp: 'SP', unsure: 'Not sure' };
const AREAS = ['speed', 'accuracy', 'delivery', 'communication'];
const LIMITS = { did_well: 2000, improve: 2000, name: 120, company: 160, email: 160 };
const PER_SOURCE_PER_HOUR = 5, ALL_PER_HOUR = 120, HOUR = 3600e3, MIN_FILL_MS = 3000;

function fault(status, message) { return Object.assign(new Error(message), { status }); }
const text = (v, max, label) => {
  const s = String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (s.length > max) throw fault(400, `${label} is too long (maximum ${max} characters).`);
  return s;
};
const whole = (v, min, max, label, required) => {
  if (v === '' || v == null) { if (required) throw fault(400, `Please answer: ${label}.`); return null; }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw fault(400, `${label} must be between ${min} and ${max}.`);
  return n;
};

// Validates a public submission. Exported for tests.
function clean(body) {
  if (!body || typeof body !== 'object') throw fault(400, 'Invalid survey response.');
  const entity = String(body.entity || '');
  if (!ENTITIES.includes(entity)) throw fault(400, 'Please choose which Lenog company you worked with.');
  const email = text(body.email, LIMITS.email, 'Email');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fault(400, 'Please enter a valid email address, or leave it empty.');
  return {
    entity,
    overall: whole(body.overall, 1, 5, 'Overall rating', true),
    recommend: whole(body.recommend, 0, 10, 'How likely you are to recommend us', true),
    speed: whole(body.speed, 1, 5, 'Response speed'),
    accuracy: whole(body.accuracy, 1, 5, 'Quotation accuracy'),
    delivery: whole(body.delivery, 1, 5, 'On-time delivery'),
    communication: whole(body.communication, 1, 5, 'Communication'),
    did_well: text(body.did_well, LIMITS.did_well, 'What we do well'),
    improve: text(body.improve, LIMITS.improve, 'What we should improve'),
    name: text(body.name, LIMITS.name, 'Name'),
    company: text(body.company, LIMITS.company, 'Company'),
    email,
  };
}

// Recommend score: % promoters (9–10) minus % detractors (0–6), whole number.
function summarize(rows) {
  const avg = key => { const v = rows.map(r => r[key]).filter(n => n != null); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : null; };
  const promoters = rows.filter(r => r.recommend >= 9).length, detractors = rows.filter(r => r.recommend <= 6).length;
  return {
    count: rows.length, overall: avg('overall'), recommend: avg('recommend'),
    promoters, passives: rows.length - promoters - detractors, detractors,
    nps: rows.length ? Math.round((promoters - detractors) / rows.length * 100) : null,
    areas: Object.fromEntries(AREAS.map(a => [a, avg(a)])),
  };
}

function rateLimiter(now = () => Date.now()) {
  const bySource = new Map(); let all = [];
  return function allow(source) {
    const t = now(), keep = list => list.filter(x => t - x < HOUR);
    all = keep(all);
    const mine = keep(bySource.get(source) || []);
    if (mine.length >= PER_SOURCE_PER_HOUR || all.length >= ALL_PER_HOUR) { bySource.set(source, mine); return false; }
    mine.push(t); all.push(t); bySource.set(source, mine);
    if (bySource.size > 5000) for (const [k, v] of bySource) if (!keep(v).length) bySource.delete(k);
    return true;
  };
}

module.exports = function installCustomerSurveys(app, db, admin, options = {}) {
  // Production opens the verified snapshot read-only at startup and pins its
  // schema, so the table arrives only through the planned migration.
  const tableExists = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='customer_survey_responses'").get();
  if (!tableExists() && !db.pragma('query_only', { simple: true })) db.exec(TABLE_SQL);
  const unavailable = () => fault(503, 'The survey is not available yet. Please try again later.');
  const allow = options.rateLimiter || rateLimiter();
  const source = req => String(req.get('X-Forwarded-For') || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
  const fail = (res, e) => { if (!e.status) console.error('customer-surveys:', e.message); res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong. Please try again.' }); };
  const rows = () => tableExists() ? db.prepare('SELECT * FROM customer_survey_responses ORDER BY submitted_at DESC').all() : [];

  app.get('/survey', (req, res) => res.sendFile(require('node:path').join(__dirname, 'public', 'survey.html')));

  // Public: the only CRM API route that accepts requests without a login.
  app.post('/api/public/survey', (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const body = req.body || {};
      // Bots fill the hidden field or submit instantly; accept quietly, store nothing.
      const started = Number(body.started);
      if (body.website || !Number.isFinite(started) || Date.now() - started < MIN_FILL_MS) return res.json({ ok: true });
      const r = clean(body);
      if (!tableExists()) throw unavailable();
      if (!allow(source(req))) throw fault(429, 'Thank you — we have already received several responses from this connection. Please try again later.');
      db.prepare(`INSERT INTO customer_survey_responses (id,submitted_at,entity,overall,recommend,speed,accuracy,delivery,communication,did_well,improve,name,company,email)
        VALUES (@id,@submitted_at,@entity,@overall,@recommend,@speed,@accuracy,@delivery,@communication,@did_well,@improve,@name,@company,@email)`)
        .run({ ...r, id: require('node:crypto').randomUUID(), submitted_at: new Date().toISOString() });
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  app.get('/api/customer-surveys', admin.requirePerm('customer_surveys', 'view'), (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json({ available: tableExists(), responses: rows(), seenAt: seenBy(req.user.email) }); } catch (e) { fail(res, e); }
  });

  // Per-user "new responses" count for the menu. Each person's last-seen point
  // lives in a reserved kv_store key (no schema change; never sent to browsers).
  const SEEN_KEY = 'lenog_crm_survey_seen';
  const readSeen = () => { try { return JSON.parse(db.prepare('SELECT value FROM kv_store WHERE key=?').get(SEEN_KEY)?.value || '{}').users || {}; } catch { return {}; } };
  const seenBy = email => readSeen()[email] || null;
  app.get('/api/customer-surveys/unseen', admin.requirePerm('customer_surveys', 'view'), (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!tableExists()) return res.json({ count: 0 });
      const since = seenBy(req.user.email);
      const n = since ? db.prepare('SELECT COUNT(*) n FROM customer_survey_responses WHERE submitted_at > ?').get(since).n
        : db.prepare('SELECT COUNT(*) n FROM customer_survey_responses').get().n;
      res.json({ count: n });
    } catch (e) { fail(res, e); }
  });
  app.post('/api/customer-surveys/seen', admin.requirePerm('customer_surveys', 'view'), (req, res) => {
    try {
      if (!tableExists()) return res.json({ ok: true });
      // Marks everything up to the newest stored response, so one arriving
      // while the page loads still counts as new afterwards.
      const latest = db.prepare('SELECT MAX(submitted_at) m FROM customer_survey_responses').get().m;
      const users = readSeen();
      if (latest && users[req.user.email] !== latest && (!users[req.user.email] || latest > users[req.user.email])) {
        users[req.user.email] = latest;
        db.prepare('INSERT INTO kv_store (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updatedAt=excluded.updatedAt')
          .run(SEEN_KEY, JSON.stringify({ v: 1, users }), new Date().toISOString());
      }
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  app.delete('/api/customer-surveys/:id', admin.requirePerm('customer_surveys', 'edit'), (req, res) => {
    try {
      if (!tableExists()) throw unavailable();
      const row = db.prepare('SELECT * FROM customer_survey_responses WHERE id=?').get(String(req.params.id));
      if (!row) throw fault(404, 'Response not found.');
      db.prepare('DELETE FROM customer_survey_responses WHERE id=?').run(row.id);
      admin.log(req.user, 'customer_surveys', 'delete', `Deleted survey response from ${row.company || row.name || 'an anonymous customer'} (${row.submitted_at.slice(0, 10)})`);
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  app.get('/api/customer-surveys/export', admin.requirePerm('customer_surveys', 'view'), async (req, res) => {
    try {
      const ExcelJS = require('exceljs'), wb = new ExcelJS.Workbook(); wb.creator = 'LENOG CRM';
      const list = rows(), s = summarize(list), label = e => ENTITY_NAMES[e] || e;
      const sum = wb.addWorksheet('Summary');
      sum.addRows([['LENOG Customer Survey'], ['Exported', new Date().toISOString()], [], ['Responses', s.count], ['Average overall rating (1–5)', s.overall], ['Recommend score (promoters % − detractors %)', s.nps], ['Promoters (9–10)', s.promoters], ['Passives (7–8)', s.passives], ['Detractors (0–6)', s.detractors],
        ['Response speed (1–5)', s.areas.speed], ['Quotation accuracy (1–5)', s.areas.accuracy], ['On-time delivery (1–5)', s.areas.delivery], ['Communication (1–5)', s.areas.communication], [], ['Company', 'Responses', 'Overall', 'Recommend score'],
        ...REPORT_ENTITIES.filter(e => e !== 'sp' || list.some(r => r.entity === 'sp')).map(e => { const x = summarize(list.filter(r => r.entity === e)); return [label(e), x.count, x.overall, x.nps]; })]);
      sum.getColumn(1).width = 46;
      const ws = wb.addWorksheet('Responses');
      ws.addRow(['Submitted', 'Company worked with', 'Overall (1–5)', 'Recommend (0–10)', 'Response speed', 'Quotation accuracy', 'On-time delivery', 'Communication', 'What we do well', 'What we should improve', 'Name', 'Customer company', 'Email']).font = { bold: true };
      for (const r of list) ws.addRow([r.submitted_at, label(r.entity), r.overall, r.recommend, r.speed, r.accuracy, r.delivery, r.communication, r.did_well, r.improve, r.name, r.company, r.email]);
      ws.columns.forEach((c, i) => { c.width = i === 8 || i === 9 ? 50 : 18; });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="LENOG_customer_survey_${new Date().toISOString().slice(0, 10)}.xlsx"`);
      res.send(Buffer.from(await wb.xlsx.writeBuffer()));
    } catch (e) { fail(res, e); }
  });
};
module.exports.TABLE_SQL = TABLE_SQL;
module.exports.clean = clean;
module.exports.summarize = summarize;
module.exports.rateLimiter = rateLimiter;

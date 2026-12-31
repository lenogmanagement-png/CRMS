// ─────────────────────────────────────────────────────────────────────────────
// LENOG CRM — Admin module (Access control + Activities Log)
//
// Identity: for now a user signs in with their work email, which must exist in
// the Access list. The browser sends it on every API call as `X-User-Email`.
// When LOS integration lands, only `resolveUser()` needs to change (e.g. verify
// an LOS token instead of trusting the header) — everything else stays.
// ─────────────────────────────────────────────────────────────────────────────

// Modules on the Access screen. Each has two checkboxes per user:
//   View — the module is visible and its data is sent to the browser.
//   Edit — may add / edit / delete / import (always implies View).
const MODULES = [
  { id: "clients", label: "Clients", group: "Shared Resources & Pipeline" },
  { id: "contacts", label: "Contacts", group: "Shared Resources & Pipeline" },
  { id: "opportunities", label: "Opportunities", group: "Shared Resources & Pipeline" },
  { id: "proposals", label: "Proposals", group: "Shared Resources & Pipeline" },
  { id: "tenders", label: "Tenders & Trading", group: "Shared Resources & Pipeline" },
  { id: "activities", label: "Activities", group: "Shared Resources & Pipeline", editable: false },
  { id: "visits", label: "Client Visits", group: "Shared Resources & Pipeline" },
  { id: "equipment", label: "Machinery & Equipment", group: "Database Management" },
  { id: "bapteec_bom", label: "BAPTEEC BOM", group: "Database Management" },
  { id: "bapteec_inquiry", label: "BAPTEEC Inquiry", group: "Database Management" },
  { id: "swec_code", label: "SWEC Code", group: "Database Management" },
  { id: "trading_performance", label: "Trading Performance", group: "Analytics" },
  { id: "tender_performance", label: "Tender Performance", group: "Analytics", editable: false },
  { id: "supplier_po_performance", label: "Supplier PO Performance", group: "Analytics" },
  { id: "customer_po_performance", label: "Customer PO Performance", group: "Analytics" },
  { id: "sourcing_quotation_performance", label: "Sourcing & Quotation Performance", group: "Analytics" },
  { id: "customer_surveys", label: "Customer Surveys", group: "Analytics" },
  { id: "reports", label: "View Reports", group: "Reports" },
  { id: "reports_generate", label: "Generate Reports", group: "Reports" },
  { id: "reports_manage", label: "Manage Reports", group: "Reports" },
  { id: "reports_finalize", label: "Finalize Reports", group: "Reports" },
  { id: "admin", label: "User Access", group: "Administration" },
  { id: "admin_log", label: "Activities Log", group: "Administration", editable: false },
];
// Split permissions inherit the former guard only when no explicit key exists.
const SPLIT_PARENT = { activities: "tenders", bapteec_bom: "equipment", bapteec_inquiry: "equipment", swec_code: "equipment", admin_log: "admin" };
const MODULE_IDS = MODULES.map((m) => m.id);
const MODULE_LABEL = Object.fromEntries(MODULES.map((m) => [m.id, m.label]));

// Which module owns each stored collection. `log: false` keys are counters or
// flags that change alongside their collection, so logging them is just noise.
const KEY_MODULE = {
  lenog_crm_contacts: { module: "contacts", noun: "contact" },
  lenog_crm_clients: { module: "clients", noun: "client" },
  lenog_crm_opps: { module: "opportunities", noun: "opportunity" },
  lenog_crm_opps_ctr: { module: "opportunities", log: false },
  lenog_crm_proposals: { module: "proposals", noun: "proposal" },
  lenog_crm_pro_ctr: { module: "proposals", log: false },
  lenog_crm_visits_v3: { module: "visits", noun: "visit" },
  lenog_crm_visit_counter: { module: "visits", log: false },
  lenog_crm_tenders: { module: "tenders", noun: "tender" },
  lenog_crm_bb_counters: { module: "tenders", log: false },
  lenog_tenders_v20260824: { module: "tenders", log: false },
  lenog_crm_entity_owners: { module: "tenders", noun: "BD assignment" },
  lenog_crm_trading: { module: "trading_performance", noun: "trading quote" },
};

// Accepts the stored shape ({view, edit}), or the older single checkbox
// (true = edit; false = view, since everyone could view back then — except
// Admin, which non-admins never saw).
function cleanPerms(p, legacy = true) {
  // Missing Analytics keys on existing accounts inherit exactly the old
  // Tenders & Trading entitlement. Explicit keys always win, including denials.
  const old = p && p.tenders;
  const inherited = old && typeof old === "object"
    ? { view: !!(old.view || old.edit), edit: !!old.edit }
    : { view: true, edit: !!old };
  const result = Object.fromEntries(MODULE_IDS.filter(m => !SPLIT_PARENT[m]).map((m) => {
    const v = p && p[m];
    if (m.endsWith("_performance") && v == null)
      return [m, legacy ? { ...inherited } : { view: false, edit: false }];
    if (m.endsWith("_performance") && typeof v === "boolean")
      return [m, { view: v, edit: v }];
    if (m === "reports" && legacy && v && typeof v === "object" && v.edit == null) {
      const edit = !!v.view && ["admin", "reports_generate", "reports_manage", "reports_finalize"].some(k => p[k] && (typeof p[k] === "object" ? p[k].edit : p[k]));
      return [m, { view: !!v.view, edit }];
    }
    if (v && typeof v === "object") return [m, { view: !!(v.view || v.edit), edit: !!v.edit }];
    // New module: preserve legacy defaults elsewhere, but grant no equipment
    // access to ordinary users. Existing administrators can manage the module
    // without rewriting any stored permissions on startup.
    if (m === "equipment" || m.startsWith("reports") || m === "customer_surveys") {
      const admin = p && p.admin;
      const administrator = admin && typeof admin === "object" ? !!admin.edit : !!admin;
      const allowed = v == null ? administrator : !!v;
      return [m, { view: allowed, edit: allowed }];
    }
    return [m, { view: m === "admin" ? !!v : true, edit: !!v }]; // Admin was never visible by default
  }));
  for (const [id, parent] of Object.entries(SPLIT_PARENT)) {
    const v = p && p[id];
    result[id] = v == null ? (legacy ? { ...result[parent] } : { view: false, edit: false })
      : typeof v === "object" ? { view: !!(v.view || v.edit), edit: !!v.edit } : { view: !!v, edit: !!v };
  }
  return result;
}
const accessLevel = (p) => (p.edit ? "edit" : p.view ? "view" : "none");
const FULL_PERMS = Object.fromEntries(MODULE_IDS.map((m) => [m, { view: true, edit: true }]));

const normEmail = (e) => String(e || "").trim().toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

module.exports = function installAdmin(app, db) {
  // SSO security state lives in the existing kv_store table (no schema
  // change), so it is part of the durable PostgreSQL snapshot: spent launch
  // tokens and revoked sessions stay rejected across restarts and redeploys.
  // Only hashes are stored. Writes happen only on launch and logout, never on
  // ordinary reads, so GET requests do not create snapshot writes.
  const AUTH_STATE_KEY = "lenog_crm_auth_security";
  const authState = {
    get: db.prepare("SELECT value FROM kv_store WHERE key = ?"),
    put: db.prepare("INSERT INTO kv_store (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt"),
  };
  const hashId = (v) => require("node:crypto").createHash("sha256").update(String(v)).digest("base64url");
  const readAuthState = (t) => {
    let st = {};
    try { st = JSON.parse((authState.get.get(AUTH_STATE_KEY) || {}).value || "{}") || {}; } catch {}
    const live = (m) => Object.fromEntries(Object.entries(m && typeof m === "object" ? m : {}).filter(([, exp]) => Number(exp) >= t));
    return { used: live(st.used), revoked: live(st.revoked) };
  };
  const writeAuthState = (st) => authState.put.run(AUTH_STATE_KEY, JSON.stringify({ v: 1, ...st }), new Date().toISOString());
  const ssoStore = {
    consume: db.transaction((jti, exp, t) => {
      const st = readAuthState(t), id = hashId(jti);
      if (st.used[id]) return false;
      st.used[id] = exp; writeAuthState(st); return true;
    }),
    revoke: db.transaction((sid, exp, t) => { const st = readAuthState(t); st.revoked[hashId(sid)] = exp; writeAuthState(st); }),
    isRevoked: (sid, t) => !!readAuthState(t).revoked[hashId(sid)],
  };
  const sso = require("./portal-sso").create(process.env, undefined, ssoStore);
  // Portal account links (docs/crm-sso-contract.md: link by `sub` first, then
  // lowercased email on the first sign-in only; store `sub`). Kept under a
  // reserved kv_store key: no schema change, durable in the snapshot.
  const SSO_LINKS_KEY = "lenog_crm_sso_links";
  const RESERVED_KEYS = new Set([AUTH_STATE_KEY, SSO_LINKS_KEY, require("./proposal-register").RESET, require("./opportunity-register").RESET, "lenog_sourcing_quotation_v1", require("./customer-jobs").KEY, "lenog_crm_survey_seen", require("./tutorial").PROGRESS_KEY]);
  const readLinks = () => { try { return JSON.parse((authState.get.get(SSO_LINKS_KEY) || {}).value || "{}").links || {}; } catch { return {}; } };
  const linkIdentity = db.transaction((sub, email) => {
    const links = readLinks();
    if (links[sub]) return { email: links[sub].email, linked: false };
    // A CRM account already linked to a different Portal identity is never re-linked by email.
    if (Object.entries(links).some(([s, l]) => s !== sub && l.email === email)) return { conflict: true };
    const row = q.getUser.get(email);
    if (!row || !row.active) return { email, linked: false }; // access check below rejects it; nothing stored
    links[sub] = { email, linkedAt: new Date().toISOString() };
    authState.put.run(SSO_LINKS_KEY, JSON.stringify({ v: 1, links }), new Date().toISOString());
    return { email, linked: true };
  });
  const oidc = sso.config.configured && sso.config.oidc
    ? require("./portal-oidc").create(sso.config.oidc, { sessionKey: sso.config.sessionKey })
    : null;
  // Workspace preview only (null in production): see dev-login.js.
  const devLogin = require("./dev-login").create(sso.config);
  const signInPath = devLogin ? devLogin.path : "/api/auth/lenog/login";
  const portalLogoutUrl = () => devLogin ? null : sso.config.logoutUrl || (oidc && oidc.logoutUrl()) || sso.config.portalUrl || null;
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_users (
      email     TEXT PRIMARY KEY,
      name      TEXT NOT NULL,
      perms     TEXT NOT NULL DEFAULT '{}',
      active    INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity_log (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      ts        TEXT NOT NULL,
      email     TEXT,
      name      TEXT,
      module    TEXT,
      action    TEXT NOT NULL,
      summary   TEXT NOT NULL,
      details   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_log_ts ON activity_log(ts);
  `);

  const q = {
    countUsers: db.prepare("SELECT COUNT(*) AS n FROM app_users"),
    getUser: db.prepare("SELECT * FROM app_users WHERE email = ?"),
    allUsers: db.prepare("SELECT * FROM app_users ORDER BY name COLLATE NOCASE"),
    insertUser: db.prepare(
      "INSERT INTO app_users (email, name, perms, active, createdAt, updatedAt) VALUES (@email, @name, @perms, @active, @ts, @ts)"
    ),
    updateUser: db.prepare(
      "UPDATE app_users SET name = @name, perms = @perms, active = @active, updatedAt = @ts WHERE email = @email"
    ),
    deleteUser: db.prepare("DELETE FROM app_users WHERE email = ?"),
    insertLog: db.prepare(
      "INSERT INTO activity_log (ts, email, name, module, action, summary, details) VALUES (@ts, @email, @name, @module, @action, @summary, @details)"
    ),
    getKv: db.prepare("SELECT value FROM kv_store WHERE key = ?"),
  };

  const toUser = (row) =>
    row && {
      email: row.email,
      name: row.name,
      perms: cleanPerms(JSON.parse(row.perms || "{}")),
      active: !!row.active,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };

  const activeAdmins = () =>
    q.allUsers.all().map(toUser).filter((u) => u.active && u.perms.admin.edit);

  function log(user, module, action, summary, details) {
    q.insertLog.run({
      ts: new Date().toISOString(),
      email: user ? user.email : null,
      name: user ? user.name : null,
      module: module || null,
      action,
      summary,
      details: details == null ? null : JSON.stringify(details),
    });
  }

  // The single place that decides who is calling.
  //   legacy: X-User-Email allowlist (unchanged behaviour).
  //   hybrid: a valid Portal session wins; otherwise the legacy header.
  //   portal: only a valid, unexpired, unrevoked Portal session. The header is
  //           never trusted on its own and must match the session if sent.
  // Every path re-reads the account, so disabling a user takes effect at once.
  function resolveUser(req) {
    const header = normEmail(req.get("X-User-Email"));
    if (sso.config.sso) {
      const { session, error } = sso.readSession(req);
      if (session) {
        if (header && header !== session.email) { req.authError = "CRM_SESSION_IDENTITY_MISMATCH"; return null; }
        const u = toUser(q.getUser.get(session.email));
        if (!u || !u.active) { req.authError = "CRM_ACCOUNT_DISABLED"; return null; }
        req.session = session;
        return u;
      }
      if (sso.config.mode === "portal") { req.authError = error || "CRM_PORTAL_SIGN_IN_REQUIRED"; return null; }
      if (error) req.authError = error;
    }
    if (!header) return null;
    const u = toUser(q.getUser.get(header));
    return u && u.active ? u : null;
  }

  const authFailure = (req, res) => {
    const code = req.authError || "CRM_SIGN_IN_REQUIRED";
    const expired = code === "CRM_SESSION_EXPIRED" || code === "CRM_SESSION_REVOKED";
    if (req.authError && req.authError.startsWith("CRM_SESSION")) res.setHeader("Set-Cookie", sso.clearCookie());
    return res.status(401).json({
      error: expired ? "Your session has expired. Sign in again through the LENOG Portal." : "Sign in required",
      code,
      ...(sso.config.sso && (oidc || sso.config.loginUrl) ? { loginUrl: oidc ? signInPath : sso.config.loginUrl } : {}),
    });
  };
  const requireUser = (req, res, next) => {
    const u = resolveUser(req);
    if (!u) return authFailure(req, res);
    // Cookie-authenticated writes must come from this origin (CSRF defence in
    // addition to SameSite=Lax). Header-only legacy calls are unaffected.
    if (req.session && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const origin = req.get("Origin");
      let ok = true;
      if (origin) { try { ok = new URL(origin).host === req.get("Host"); } catch { ok = false; } }
      if (!ok) return res.status(403).json({ error: "Cross-origin request rejected", code: "CRM_ORIGIN_REJECTED" });
    }
    req.user = u;
    next();
  };
  const requirePerm = (module, level = "edit") => (req, res, next) =>
    requireUser(req, res, () => {
      if (!req.user.perms[module][level])
        return res.status(403).json({ error: `No ${level} access to ${MODULE_LABEL[module]}` });
      next();
    });

  // Explicit first-time development setup only. Existing accounts, including
  // inactive administrators and additional password/role columns, are untouched.
  const setupAllowed = !process.env.REPLIT_DEPLOYMENT && process.env.CRM_ALLOW_INITIAL_SETUP === '1';
  const initialAdmins = setupAllowed && q.countUsers.get().n === 0 ? String(process.env.ADMIN_EMAILS || '').split(',').map(normEmail).filter(e => EMAIL_RE.test(e)) : [];
  for (const email of initialAdmins) {
    const ts = new Date().toISOString();
    const perms = JSON.stringify(FULL_PERMS);
    const name = email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    q.insertUser.run({ email, name, perms, active: 1, ts });
    log(null, "admin", "setup", `Built-in administrator ${email} added by explicit first-time setup`);
  }

  // ── Auth ───────────────────────────────────────────────────────────────────
  app.get("/api/auth/status", (req, res) => {
    const info = sso.publicInfo();
    if (info.portal) { info.portal.oidcLogin = oidc ? signInPath : null; if (devLogin) info.portal.name = "preview code"; info.portal.launch = !!(sso.config.configured && sso.config.launchEnabled); }
    res.json({ setupRequired: sso.config.mode !== "portal" && setupAllowed && q.countUsers.get().n === 0, modules: MODULES, ...info });
  });

  // Current Portal session (cookie) → user. Lets a fresh browser start without
  // a remembered email; never accepts the legacy header as proof.
  app.get("/api/auth/session", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!sso.config.sso) return res.status(404).json({ error: "Portal sign-in is not enabled", code: "CRM_SSO_DISABLED" });
    const { session, error } = sso.readSession(req);
    if (!session) { req.authError = error || "CRM_PORTAL_SIGN_IN_REQUIRED"; return authFailure(req, res); }
    const u = toUser(q.getUser.get(session.email));
    if (!u || !u.active) { req.authError = "CRM_ACCOUNT_DISABLED"; return authFailure(req, res); }
    res.json({ user: u, expiresAt: new Date(session.exp * 1000).toISOString(), via: "portal" });
  });

  // ── LENOG Portal launch ────────────────────────────────────────────────────
  // The Portal sends the signed launch token by POST (form field `token`,
  // preferred) or GET ?token=. Only an EXISTING active CRM account with the
  // same normalized email is signed in; nothing is created or modified.
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function launchPage(res, status, title, message) {
    const back = sso.config.portalUrl ? `<p><a href="${esc(sso.config.portalUrl)}">Back to ${esc(sso.config.portalName)}</a></p>` : "";
    res.status(status).set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" })
      .send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LENOG CRM — ${esc(title)}</title><body style="font-family:system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 16px;color:#1a2b26"><h2 style="color:#03715A">${esc(title)}</h2><p>${esc(message)}</p>${back}</body>`);
  }
  const launchBody = require("express").urlencoded({ extended: false, limit: "16kb" });
  function launch(req, res) {
    res.setHeader("Referrer-Policy", "no-referrer");
    if (!sso.config.sso) return launchPage(res, 404, "Portal sign-in not enabled", "This CRM is not configured for LENOG Portal sign-in.");
    if (!sso.config.configured) return launchPage(res, 503, "Portal sign-in unavailable", "Portal sign-in is not fully configured on this CRM. Contact an administrator.");
    if (!sso.config.launchEnabled) return launchPage(res, 404, "Use Portal sign-in", "This CRM signs in through the LENOG Portal sign-in service, not launch links.");
    // Form POST body only by default; a token in the query string is ignored
    // on POST and refused on GET unless CRM_PORTAL_ALLOW_GET_LAUNCH=1.
    if (req.method === "GET" && !sso.config.allowGetLaunch)
      return launchPage(res.set("Allow", "POST"), 405, "Open the CRM from the LENOG Portal", "This sign-in link must be opened from the LENOG Portal.");
    const token = req.method === "POST" ? req.body && req.body.token : req.query.token;
    let identity;
    try { identity = sso.verifyLaunchToken(token); }
    catch (e) {
      console.error("crm:", JSON.stringify({ event: "sso-rejected", code: e.code || "CRM_SSO_ERROR" }));
      return launchPage(res, 401, "Sign-in link not accepted", "This sign-in link is invalid, expired or already used. Open the CRM again from the LENOG Portal.");
    }
    const row = q.getUser.get(identity.email);
    if (!row) return launchPage(res, 403, "No CRM access", "Your LENOG Portal account is not on the CRM access list. Ask a CRM administrator to add you.");
    if (!row.active) return launchPage(res, 403, "CRM access disabled", "Your CRM access has been disabled. Contact a CRM administrator.");
    const user = toUser(row);
    const { cookie } = sso.issueSession(identity);
    log(user, null, "login", `${user.name} signed in via ${sso.config.portalName}`);
    res.setHeader("Set-Cookie", cookie);
    res.setHeader("Cache-Control", "no-store");
    res.redirect(303, sso.safeReturnPath(req.method === "POST" ? req.body && req.body.return_to : req.query.return_to));
  }
  app.post("/api/auth/portal/launch", launchBody, launch);
  app.get("/api/auth/portal/launch", launch);

  // ── LENOG Portal OIDC (authorization code + PKCE) ──────────────────────────
  // With a valid Portal session the IdP returns straight to the callback, so
  // the user sees no CRM or Portal sign-in screen. Failures render a static
  // page (never an automatic redirect), so no redirect loop is possible.
  app.get("/api/auth/lenog/login", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!sso.config.sso || !sso.config.oidc) return launchPage(res, 404, "Portal sign-in not enabled", "This CRM is not configured for LENOG Portal sign-in.");
    if (!oidc) return launchPage(res, 503, "Portal sign-in unavailable", "Portal sign-in is not fully configured on this CRM. Contact an administrator.");
    try {
      const { location, cookie } = await oidc.begin(sso.safeReturnPath(req.query.return_to));
      res.setHeader("Set-Cookie", cookie);
      res.redirect(302, location);
    } catch (e) {
      console.error("crm:", JSON.stringify({ event: "oidc-begin-failed", code: e.code || "CRM_OIDC_ERROR" }));
      launchPage(res, 503, "Portal sign-in unavailable", "The LENOG Portal sign-in service could not be reached. Please try again shortly.");
    }
  });
  app.get("/api/auth/lenog/callback", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (!oidc) return launchPage(res, 404, "Portal sign-in not enabled", "This CRM is not configured for LENOG Portal sign-in.");
    const clear = oidc.clearStateCookie();
    let result;
    try {
      result = await oidc.complete(req);
      if (!ssoStore.consume("oidc-nonce:" + result.nonce, result.identity.exp + 600, Math.floor(Date.now() / 1000))) throw Object.assign(new Error(), { code: "CRM_OIDC_NONCE_REPLAYED" });
    } catch (e) {
      console.error("crm:", JSON.stringify({ event: "oidc-rejected", code: e.code || "CRM_OIDC_ERROR" }));
      res.setHeader("Set-Cookie", clear);
      const pages = {
        CRM_OIDC_ACCESS_DENIED: [403, "No access to LENOG CRM", "Your LENOG Portal account has not been given access to LENOG CRM. Ask a Portal administrator for access."],
        CRM_OIDC_LOGIN_REQUIRED: [401, "Sign in to the LENOG Portal", "Sign in to the LENOG Portal first, then open LENOG CRM from your systems."],
        CRM_OIDC_AUTHORIZATION_DENIED: [401, "Portal sign-in not completed", "The LENOG Portal did not complete sign-in. Open the CRM again from the Portal."],
        CRM_OIDC_CODE_EXPIRED: [401, "Sign-in expired", "This sign-in took too long or was already used. Open LENOG CRM again from the Portal."],
        CRM_OIDC_STATE_EXPIRED: [400, "Sign-in expired", "This sign-in attempt expired. Open LENOG CRM again from the Portal."],
      };
      const [status, title, message] = pages[e.code] || [e.code && e.code.startsWith("CRM_OIDC_STATE") ? 400 : 401, "Sign-in not accepted", "This sign-in attempt is invalid or has expired. Open the CRM again from the LENOG Portal."];
      return launchPage(res, status, title, message);
    }
    const link = linkIdentity(result.identity.sub, result.identity.email);
    const row = link.conflict ? null : q.getUser.get(link.email);
    if (link.conflict || !row || !row.active) {
      res.setHeader("Set-Cookie", clear);
      if (link.conflict) return launchPage(res, 403, "CRM account already linked", "This CRM account is linked to a different LENOG Portal identity. Contact a CRM administrator.");
      return launchPage(res, 403, row ? "CRM access disabled" : "No CRM access", row ? "Your CRM access has been disabled. Contact a CRM administrator." : "Your LENOG Portal account is not on the CRM access list. Ask a CRM administrator to add you.");
    }
    const user = toUser(row);
    // The session names the linked CRM account; roles come only from the CRM.
    const { cookie } = sso.issueSession({ email: user.email, sub: result.identity.sub });
    if (link.linked) log(user, "admin", "update", `${user.name} linked to ${sso.config.portalName} account (first sign-in)`);
    log(user, null, "login", `${user.name} signed in via ${sso.config.portalName}`);
    res.setHeader("Set-Cookie", [cookie, clear]);
    res.redirect(303, sso.safeReturnPath(result.returnTo));
  });

  // ── Workspace preview sign-in (never mounted in production) ────────────────
  if (devLogin) {
    const show = (res, status, view) => res.status(status).set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "same-origin" })
      .send(require("./dev-login").page({ publishedUrl: devLogin.publishedUrl, ...view }));
    app.get(devLogin.path, (req, res) => show(res, 200, { returnTo: sso.safeReturnPath(req.query.return_to) }));
    app.post(devLogin.path, launchBody, (req, res) => {
      const body = req.body || {}, email = normEmail(body.email), returnTo = sso.safeReturnPath(body.return_to);
      const result = devLogin.check(body.code);
      if (result !== "ok") {
        console.error("crm:", JSON.stringify({ event: "dev-login-rejected", code: result }));
        return result === "locked"
          ? show(res, 429, { email, returnTo, error: "Too many wrong codes. Wait 15 minutes or restart the CRM workflow." })
          : show(res, 401, { email, returnTo, error: "That code is not right. Check the Start CRM console or the DEV_LOGIN_CODE secret." });
      }
      const user = email ? toUser(q.getUser.get(email)) : activeAdmins()[0];
      if (!user || !user.active) return show(res, 403, { email, returnTo, error: email ? "That email is not an active account in this preview's CRM." : "This preview has no active administrator. Enter an account email." });
      const { cookie } = sso.issueSession({ email: user.email, sub: null });
      log(user, null, "login", `${user.name} signed in with the preview code`);
      res.setHeader("Set-Cookie", devLogin.frameCookie(cookie));
      res.setHeader("Cache-Control", "no-store");
      res.redirect(303, returnTo);
    });
  }

  // First-run only: the first person to sign in becomes the administrator.
  app.post("/api/auth/setup", (req, res) => {
    if (q.countUsers.get().n > 0) return res.status(409).json({ error: "Setup already completed" });
    if (!setupAllowed || sso.config.mode === "portal") return res.status(403).json({ error: 'First-time setup is not authorized' });
    const email = normEmail(req.body && req.body.email);
    const name = String((req.body && req.body.name) || "").trim();
    if (!name || !EMAIL_RE.test(email)) return res.status(400).json({ error: "Name and a valid work email are required" });
    const perms = JSON.stringify(FULL_PERMS);
    q.insertUser.run({ email, name, perms, active: 1, ts: new Date().toISOString() });
    const user = toUser(q.getUser.get(email));
    log(user, "admin", "setup", `${name} set up the CRM and became administrator`);
    res.json({ user });
  });

  app.post("/api/auth/login", (req, res) => {
    // Portal mode: an email alone proves nothing. Only revalidate an existing
    // Portal session (the page's silent refresh), and only for that identity.
    if (sso.config.mode === "portal") {
      const u = resolveUser(req);
      const asked = normEmail(req.body && req.body.email);
      if (!u || (asked && asked !== u.email)) { if (u) req.authError = "CRM_SESSION_IDENTITY_MISMATCH"; return authFailure(req, res); }
      return res.json({ user: u, via: "portal" });
    }
    const email = normEmail(req.body && req.body.email);
    const row = q.getUser.get(email);
    if (!row) return res.status(401).json({ error: "This email is not on the access list. Ask an administrator to add you." });
    if (!row.active) return res.status(403).json({ error: "Your access has been disabled. Contact an administrator." });
    const user = toUser(row);
    if (!(req.body && req.body.silent)) log(user, null, "login", `${user.name} signed in`);
    res.json({ user });
  });

  app.post("/api/auth/logout", requireUser, (req, res) => {
    log(req.user, null, "logout", `${req.user.name} signed out`);
    if (req.session) { sso.revoke(req.session); res.setHeader("Set-Cookie", devLogin ? [sso.clearCookie(), devLogin.frameCookie(sso.clearCookie())] : sso.clearCookie()); }
    const logoutUrl = sso.config.sso ? portalLogoutUrl() : null;
    res.json({ ok: true, ...(logoutUrl ? { logoutUrl } : {}) });
  });

  // Everything else under /api needs a signed-in user.
  // /public/* holds the customer survey submission only; it never reads CRM data.
  app.use("/api", (req, res, next) => (req.path === "/health" || req.path === "/public/survey" ? next() : requireUser(req, res, next)));

  app.get("/api/activities", requirePerm("activities", "view"), (req, res) => {
    const row = q.getKv.get("lenog_crm_tenders");
    const records = row ? JSON.parse(row.value) : db.prepare("SELECT * FROM tenders ORDER BY id").all();
    res.set("Cache-Control", "no-store").json({ records: records.map(t => ({
      eid: t.eid, bbRef: t.bbRef, client: t.client,
      checklist: Object.fromEntries(["commercial", "technical"].map(type => [type, (t.checklist?.[type] || []).map(item => ({ label: item.label, dueDate: item.dueDate, status: item.status }))]))
    })) });
  });

  // ── Access (users & permissions) ───────────────────────────────────────────
  app.get("/api/admin/users", requirePerm("admin", "view"), (req, res) => {
    res.json({ users: q.allUsers.all().map(toUser), modules: MODULES });
  });

  const permList = (p) =>
    MODULE_IDS.filter((m) => p[m].view).map((m) => `${MODULE_LABEL[m]} (${p[m].edit ? "edit" : "view"})`).join(", ") || "no access";

  app.post("/api/admin/users", requirePerm("admin"), (req, res) => {
    const email = normEmail(req.body.email);
    const name = String(req.body.name || "").trim();
    if (!name || !EMAIL_RE.test(email)) return res.status(400).json({ error: "Name and a valid work email are required" });
    if (q.getUser.get(email)) return res.status(409).json({ error: "A user with this email already exists" });
    const perms = cleanPerms(req.body.perms, false);
    q.insertUser.run({ email, name, perms: JSON.stringify(perms), active: 1, ts: new Date().toISOString() });
    log(req.user, "admin", "create", `Added user ${name} (${email}) — ${permList(perms)}`, { email, perms });
    res.status(201).json({ user: toUser(q.getUser.get(email)) });
  });

  app.put("/api/admin/users/:email", requirePerm("admin"), (req, res) => {
    const email = normEmail(req.params.email);
    const before = toUser(q.getUser.get(email));
    if (!before) return res.status(404).json({ error: "User not found" });
    if (req.body.updatedAt != null && req.body.updatedAt !== before.updatedAt)
      return res.status(409).json({ error: "This user's access changed. Refresh the page before saving your changes." });
    const after = {
      email,
      name: req.body.name != null ? String(req.body.name).trim() || before.name : before.name,
      perms: req.body.perms ? cleanPerms({ ...before.perms, ...req.body.perms }) : before.perms,
      active: req.body.active != null ? !!req.body.active : before.active,
    };
    const losesAdmin = before.active && before.perms.admin.edit && (!after.active || !after.perms.admin.edit);
    if (losesAdmin && activeAdmins().length <= 1)
      return res.status(400).json({ error: "At least one active administrator is required" });

    q.updateUser.run({ email, name: after.name, perms: JSON.stringify({ ...JSON.parse(q.getUser.get(email).perms || "{}"), ...after.perms }), active: after.active ? 1 : 0, ts: new Date().toISOString() });

    const changes = [];
    if (after.name !== before.name) changes.push({ field: "name", from: before.name, to: after.name });
    for (const m of MODULE_IDS)
      if (accessLevel(after.perms[m]) !== accessLevel(before.perms[m]))
        changes.push({ field: MODULE_LABEL[m], from: accessLevel(before.perms[m]), to: accessLevel(after.perms[m]) });
    if (after.active !== before.active) changes.push({ field: "status", from: before.active ? "active" : "disabled", to: after.active ? "active" : "disabled" });
    if (changes.length) {
      const what = changes
        .map((c) => (c.field === "status" ? (after.active ? "enabled" : "disabled") : `${c.field} → ${c.to}`))
        .join(", ");
      log(req.user, "admin", "update", `Changed access for ${after.name}: ${what}`, { email, changes });
    }
    res.json({ user: toUser(q.getUser.get(email)) });
  });

  app.delete("/api/admin/users/:email", requirePerm("admin"), (req, res) => {
    const email = normEmail(req.params.email);
    const before = toUser(q.getUser.get(email));
    if (!before) return res.status(404).json({ error: "User not found" });
    if (email === req.user.email) return res.status(400).json({ error: "You cannot remove yourself" });
    if (before.active && before.perms.admin.edit && activeAdmins().length <= 1)
      return res.status(400).json({ error: "At least one active administrator is required" });
    q.deleteUser.run(email);
    log(req.user, "admin", "delete", `Removed user ${before.name} (${email})`, { email });
    res.status(204).end();
  });

  // ── Activities Log ─────────────────────────────────────────────────────────
  app.get("/api/admin/log", requirePerm("admin_log", "view"), (req, res) => {
    const where = [];
    const args = {};
    if (req.query.module) { where.push("module = @module"); args.module = String(req.query.module); }
    if (req.query.email) { where.push("email = @email"); args.email = normEmail(req.query.email); }
    if (req.query.action) { where.push("action = @action"); args.action = String(req.query.action); }
    if (req.query.q) { where.push("(summary LIKE @q OR name LIKE @q OR email LIKE @q)"); args.q = `%${req.query.q}%`; }
    if (req.query.from) { where.push("ts >= @from"); args.from = String(req.query.from); }
    if (req.query.to) { where.push("ts < @to"); args.to = String(req.query.to); }
    if (req.query.before) { where.push("id < @before"); args.before = Number(req.query.before); }
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const sql = `SELECT * FROM activity_log ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ${limit}`;
    const rows = db.prepare(sql).all(args).map((r) => ({ ...r, details: r.details ? JSON.parse(r.details) : null }));
    res.json({ entries: rows, modules: MODULES });
  });

  // ── Guard + audit for the CRM's stored collections ─────────────────────────
  // Only collections the user may view are sent to the browser.
  const kvAll = db.prepare("SELECT key, value FROM kv_store");
  app.get("/api/store", (req, res) => {
    const data = {};
    for (const row of kvAll.all()) {
      if (RESERVED_KEYS.has(row.key)) continue; // internal security state, never sent to browsers
      const meta = KEY_MODULE[row.key] || { module: "admin" };
      if (req.user.perms[meta.module].view) data[row.key] = require('./demo-record-policy').visibleValue(row.key, row.value);
    }
    res.json({ data });
  });

  // Registered before server.js's own /api/store handlers, so it runs first.
  function storeGuard(req, res, next) {
    const key = req.params.key;
    if (RESERVED_KEYS.has(key)) return res.status(403).json({ error: "This setting cannot be changed here" });
    const meta = KEY_MODULE[key] || { module: "admin", noun: "setting" };
    if (!req.user.perms[meta.module].edit)
      return res.status(403).json({ error: `No edit access to ${MODULE_LABEL[meta.module]}` });
    if (meta.log === false) return next();

    const oldRow = q.getKv.get(key);
    const oldVal = oldRow ? oldRow.value : null;
    let newVal = req.method === "DELETE" ? null : (typeof req.body.value === "string" ? req.body.value : JSON.stringify(req.body.value));
    try {
      newVal = require('./demo-record-policy').preservePending(key, oldVal, newVal);
      if (req.method !== 'DELETE') req.body.value = newVal;
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
    res.on("finish", () => {
      if (res.statusCode >= 300 || oldVal === newVal) return;
      try {
        for (const e of describeChange(meta, oldVal, newVal)) log(req.user, meta.module, e.action, e.summary, e.details);
      } catch (err) {
        console.error("activity log failed:", err.message);
      }
    });
    next();
  }
  app.put("/api/store/:key", storeGuard);
  app.delete("/api/store/:key", storeGuard);

  // Legacy REST routes in server.js (not used by the UI, but keep them honest).
  const legacy = (module, label) => (req, res, next) =>
    requirePerm(module)(req, res, () => {
      res.on("finish", () => {
        if (res.statusCode < 300)
          log(req.user, module, req.method === "POST" ? "create" : req.method === "DELETE" ? "delete" : "update",
            `${req.method === "POST" ? "Added" : req.method === "DELETE" ? "Deleted" : "Edited"} ${label}${req.params.id ? " #" + req.params.id : ""} via API`);
      });
      next();
    });
  app.get(["/api/tenders", "/api/tenders/:id", "/api/deals", "/api/summary"], requirePerm("tenders", "view"));
  app.post("/api/tenders", legacy("tenders", "tender"));
  app.put("/api/tenders/:id", legacy("tenders", "tender"));
  app.delete("/api/tenders/:id", legacy("tenders", "tender"));
  app.post("/api/deals", legacy("tenders", "trading deal"));
  app.delete("/api/deals/:id", legacy("tenders", "trading deal"));

  console.log(`Admin module ready — ${q.countUsers.get().n} user(s) on the access list`);
  return { requirePerm, log };
};

// ── Diffing ──────────────────────────────────────────────────────────────────
const MAX_ROWS_PER_SAVE = 50;

function parse(v) {
  if (v == null) return null;
  try { return JSON.parse(v); } catch { return v; }
}
function itemKey(it, i) {
  if (it && typeof it === "object") for (const k of ["id", "bbRef", "ref", "no"]) if (it[k] != null && it[k] !== "") return k + ":" + it[k];
  return "idx:" + i;
}
function itemLabel(it) {
  if (!it || typeof it !== "object") return String(it);
  const ref = it.bbRef || it.ref || it.no || it.code;
  const name = it.name || it.title || it.itbName || it.client || it.company || it.bdHead;
  if (ref && name) return `${ref} — ${short(name, 70)}`;
  return short(ref || name || (it.id != null ? "#" + it.id : "(untitled)"), 90);
}
function short(v, n = 120) {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s == null ? "" : s.length > n ? s.slice(0, n - 1) + "…" : s;
}
function fieldChanges(a, b) {
  const out = [];
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    const av = a ? a[k] : undefined, bv = b ? b[k] : undefined;
    if (JSON.stringify(av) === JSON.stringify(bv)) continue;
    const scalar = (v) => v == null || typeof v !== "object";
    out.push(scalar(av) && scalar(bv)
      ? { field: k, from: av == null ? "" : short(av), to: bv == null ? "" : short(bv) }
      : { field: k, from: "(changed)", to: "(changed)" });
  }
  return out;
}

function describeChange(meta, oldStr, newStr) {
  const label = MODULE_LABEL[meta.module];
  const noun = meta.noun;
  const a = parse(oldStr), b = parse(newStr);

  if (a == null && b != null) {
    const n = Array.isArray(b) ? b.length : Object.keys(b || {}).length;
    return [{ action: "import", summary: `Initial ${label} data loaded (${n} record${n === 1 ? "" : "s"})` }];
  }
  if (b == null) return [{ action: "delete", summary: `Cleared all ${label} data` }];

  // Object keyed by id (e.g. entity owners: { lsb: {...}, lsk: {...} })
  if (!Array.isArray(a) || !Array.isArray(b)) {
    const ao = a && typeof a === "object" ? a : {}, bo = b && typeof b === "object" ? b : {};
    const out = [];
    for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) {
      if (JSON.stringify(ao[k]) === JSON.stringify(bo[k])) continue;
      const changes = fieldChanges(ao[k], bo[k]);
      out.push({ action: "update", summary: `Edited ${noun} ${k.toUpperCase()}: ${changes.map((c) => c.field).join(", ")}`, details: { changes } });
    }
    return out;
  }

  const am = new Map(a.map((it, i) => [itemKey(it, i), it]));
  const bm = new Map(b.map((it, i) => [itemKey(it, i), it]));
  const out = [];
  for (const [k, it] of bm) {
    if (!am.has(k)) out.push({ action: "create", summary: `Added ${noun} ${itemLabel(it)}`, details: { record: it } });
    else if (JSON.stringify(am.get(k)) !== JSON.stringify(it)) {
      const changes = fieldChanges(am.get(k), it);
      out.push({ action: "update", summary: `Edited ${noun} ${itemLabel(it)}: ${changes.map((c) => c.field).join(", ")}`, details: { changes } });
    }
  }
  for (const [k, it] of am)
    if (!bm.has(k)) out.push({ action: "delete", summary: `Deleted ${noun} ${itemLabel(it)}`, details: { record: it } });

  if (out.length > MAX_ROWS_PER_SAVE) {
    const c = (t) => out.filter((e) => e.action === t).length;
    return [{ action: "import", summary: `Bulk change to ${label}: ${c("create")} added, ${c("update")} edited, ${c("delete")} deleted`,
      details: { items: out.slice(0, 200).map((e) => e.summary) } }];
  }
  return out;
}

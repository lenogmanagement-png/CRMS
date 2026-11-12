# LENOG CRM — LENOG Portal SSO contract (CRM side)

Status: **CRM implementation complete and tested; awaiting Portal values.**
CRM branch: `feature/lenog-portal-crm-integration`. Implementation:
`portal-sso.js`, `admin.js`. Tests: `tests/portal-sso.test.js`.

Values marked **PORTAL** must come from the existing LENOG Portal SSO
infrastructure (the one HRMS, CMS, HSEMS, TMS and SOP use). They were not
available to the CRM workspace and are deliberately not invented here. Never
put secrets in this file, tickets or chat; use Replit Secrets.

## 1. Flow

```
Portal (user already signed in) → user clicks "LENOG CRM"
  → Portal mints a short-lived signed launch token for that user + CRM audience
  → browser auto-submits POST https://lenog-crms.replit.app/api/auth/portal/launch
  → CRM verifies token, finds the EXISTING CRM account by email
  → 303 → / (CRM dashboard, signed in; no second login, no Portal round-trip)
```

Verified in a real browser (cross-site auto-submitted form POST): exactly one
303 redirect, no intermediate sign-in screen, no request back to the Portal.

## 2. Endpoint and delivery

| Item | Value |
| --- | --- |
| Launch URL | `https://lenog-crms.replit.app/api/auth/portal/launch` |
| Preferred method | `POST`, `application/x-www-form-urlencoded`, field `token` (token never appears in URLs, logs or Referer) |
| Query-string tokens | **Refused by default** (`GET` → 405; a `?token=` on `POST` is ignored). `CRM_PORTAL_ALLOW_GET_LAUNCH=1` re-enables `GET ?token=` only if the Portal truly cannot POST — not recommended |
| Optional field | `return_to` — same-origin relative path, e.g. `/`; anything else falls back to `/` |
| Health | `GET /api/ready` → 200 `{"ready":true}` when usable; 503 otherwise |

Portal launch page example (server renders the token; no token in the URL):

```html
<form id="crm" method="post" action="https://lenog-crms.replit.app/api/auth/portal/launch">
  <input type="hidden" name="token" value="{{ launch_token }}">
</form>
<script>document.getElementById('crm').submit()</script>
```

## 3. Token format (JWT, compact JWS)

| Item | Requirement | Value |
| --- | --- | --- |
| `alg` | One of `HS256`, `RS256`, `ES256`; fixed in CRM config, the token header cannot change it; `none` and `crit` rejected | **PORTAL** (use what the existing apps use) |
| Key | HS256: shared secret ≥ 32 bytes, unique to CRM. RS256/ES256: Portal public key (PEM) | **PORTAL** |
| `iss` | Exact string match | **PORTAL** |
| `aud` | String or array containing the CRM audience | Proposed: `lenog-crm` (**PORTAL to confirm**) |
| `exp` | Required; ≤ `iat` + 300 s (configurable 30–900) | — |
| `iat` | Required; not in the future (60 s skew) | — |
| `nbf` | Optional; honoured | — |
| `jti` | Required, unique per launch, ≤ 200 chars; single use (replays rejected, persisted across restarts) | — |
| email | Required, claim name `email` unless configured | **PORTAL** claim name |
| `email_verified` | If present and `false`, rejected | — |
| `sub` | Optional; Portal user id, kept in the CRM session | — |

Asymmetric (`RS256`/`ES256`) is recommended when the Portal already signs for
several apps: the CRM then holds only a public key. If the existing apps use a
shared secret, issue a **CRM-specific** secret, never one shared with another
app.

## 4. Identity mapping and access

- Mapping: token email, trimmed and lower-cased → existing `app_users.email`.
- The CRM **never creates, merges or edits** accounts from SSO. No duplicates.
- Existing CRM per-module permissions are applied unchanged.
- Unknown email → 403 page "No CRM access" with Back to Portal. Disabled CRM
  user → 403. Bad/expired/replayed token → 401 page. No cookie is set on any
  rejection.
- Portal-side access control (who sees the CRM tile) is in addition to, not a
  replacement for, the CRM access list. Both must allow the user.

## 5. CRM session, expiry and logout

- After launch the CRM sets its own `lenog_crm_session` cookie: HMAC-signed,
  `HttpOnly; Secure; SameSite=Lax`, lifetime 8 h (configurable 5 min–24 h).
- The account is re-checked on every request; disabling a user is immediate.
- Expired/revoked session → API 401 `{code:"CRM_SESSION_EXPIRED"|"CRM_SESSION_REVOKED", loginUrl}`;
  the page shows a "Sign in with LENOG Portal" button (no automatic redirect,
  so no redirect loop is possible).
- CRM logout revokes the CRM session and then navigates to the Portal logout
  URL. Portal logout does not reach into the CRM; the CRM session ends at its
  own expiry or CRM logout. If the Portal requires global logout, it must
  provide a back-channel/front-channel logout mechanism (not in this contract).

## 6. CRM configuration (Replit Secrets, production only)

```
CRM_AUTH_MODE=hybrid            # first verification; then portal
CRM_PORTAL_JWT_ALG=<PORTAL>
CRM_PORTAL_JWT_SECRET=<PORTAL, HS256 only>
CRM_PORTAL_JWT_PUBLIC_KEY=<PORTAL, RS256/ES256 only>
CRM_PORTAL_ISSUER=<PORTAL>
CRM_PORTAL_AUDIENCE=<agreed, e.g. lenog-crm>
CRM_PORTAL_EMAIL_CLAIM=<PORTAL, default email>
CRM_PORTAL_URL=<PORTAL home, https>
CRM_PORTAL_LOGIN_URL=<PORTAL, optional>
CRM_PORTAL_LOGOUT_URL=<PORTAL, optional>
CRM_SESSION_SECRET=<generate: ≥32 random bytes, CRM only, ≠ Portal secret>
```

Check with `npm run check:production` (prints codes only).

## 7. Portal registration (Superadmin Portal → Systems)

| Field | Value |
| --- | --- |
| Name | LENOG CRM |
| Category | Sales & Marketing |
| Base URL | `https://lenog-crms.replit.app/` |
| Launch path | `/api/auth/portal/launch` (POST form `token`) |
| Health check | `/api/ready` (expect 200 + `"ready":true`) |
| Audience | agreed value (proposed `lenog-crm`) |
| Initial visibility | **Restricted to named pilot users / disabled** until production DB and SSO are verified |

## 8. Compatibility check for the Portal team

The CRM supports the mechanism above. If the existing Portal infrastructure
works differently, tell the CRM team before configuring — these need a CRM
change, not just values:

- Keys published only via a JWKS URL (CRM currently takes a static PEM).
- Opaque tokens validated by calling a Portal introspection/token-exchange API.
- OIDC authorization-code redirect (CRM would act as an OIDC client).
- Token in a URL fragment, or a shared parent-domain cookie (not possible:
  `replit.app` is a public suffix, so cookies cannot be shared across apps).
- Algorithms other than HS256/RS256/ES256, or encrypted (JWE) tokens.

## 9. Tests the Portal side should run

- Token minted for CRM carries the agreed `iss`, `aud`, `exp − iat ≤ 300`,
  unique `jti`, and the email claim.
- Token minted for another app (different `aud`) is rejected by CRM (401).
- Valid pilot user: Portal → CRM lands on the dashboard without a login screen.
- User without CRM access: blocked by the Portal tile and/or CRM 403.
- Expired token (or re-submitted launch) → CRM 401.
- Existing HRMS/CMS/HSEMS/TMS/SOP launch and auth tests unchanged.

CRM-side equivalents already pass in `tests/portal-sso.test.js`.

## 10. OIDC — the method in use (see `docs/crm-sso-contract.md`)

The LENOG Portal (LOS) is an OIDC provider; its verified contract is
`docs/crm-sso-contract.md`, which supersedes §1–§9 above (the launch-token
method is not used and stays disabled). CRM implementation: `portal-oidc.js`;
tests: `tests/portal-oidc.test.js` (simulated provider mirroring the contract,
plus a real browser).

| Item | CRM value |
| --- | --- |
| Login-start (register in LOS) | `https://lenog-crms.replit.app/api/auth/lenog/login` |
| Callback (register in LOS) | `https://lenog-crms.replit.app/api/auth/lenog/callback` |
| Flow | code + PKCE S256, `state`, `nonce`, query response, RFC 9207 `iss` checked |
| ID token | ES256 via JWKS (rotation on unknown `kid`); `typ` must be `JWT` (access tokens `at+jwt` refused); `iss`, `aud`, `exp`, `iat`, `nonce`, `sub` required |
| Account linking | stored `sub` first; first sign-in links by lowercased email to an existing active CRM user; never creates users or takes roles from the token; an already linked CRM account cannot be re-linked by another `sub` |
| Session / logout | CRM cookie 8 h (max 1 day), `HttpOnly; Secure; SameSite=Lax`; logout ends the CRM session and returns to the Portal home (LOS has no single sign-out) |

Production Secrets (names from the contract, plus the existing session secret):

```
SSO_ISSUER=https://lenog-operating-system.replit.app/api
SSO_CLIENT_ID=<shown once by LOS on registration>
SSO_CLIENT_SECRET=<shown once by LOS on registration>
SSO_REDIRECT_URI=https://lenog-crms.replit.app/api/auth/lenog/callback
SSO_PORTAL_URL=https://lenog-operating-system.replit.app/app
SESSION_SECRET=<existing Replit secret, ≥32 bytes> (or CRM_SESSION_SECRET)
```

Setting `SSO_ISSUER` switches the CRM to Portal-only sign-in. Do **not** set
the `SSO_*` values in the shared development workspace while staff use it
day to day (they would need Portal access); for a dev test use a temporary
`*.replit.dev` callback and `CRM_AUTH_MODE=hybrid`, then remove both.

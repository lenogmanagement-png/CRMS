# LENOG CRM ↔ LOS Portal: verified SSO contract

Send this to the CRM Replit's Claude session. It replaces `handoff-crm-system.md` and `handoff-crm-portal-oidc.md`.

**V** = verified on 2026-11-12 from LOS source and the live published discovery document. **C** = still needs configuration.

## 1. Portal authentication architecture (V)

- **Employees sign in to the Portal** with Clerk, Replit-managed. Clerk is an external service, but only the Portal talks to it. The local `accounts` table is the allowlist, and deleted or reset-required accounts are refused.
- **The Portal itself is the OpenID Connect provider.** There's no other identity service. HRMS, HSEMS, TMS2, ODOS, Project Hub, Ticketing and SOP all use authorization code + PKCE against it. No system gets a token pushed to it, and the Portal can't post tokens.
- **Token introspection: not supported.** There's no introspection, revocation or `end_session` endpoint. Systems verify the ES256 ID token locally against the JWKS.
- **Access check:** at `/oidc/authorize/approve`, the Portal requires a current Portal session and a `system_access` grant for this user and this system. Without both it returns `error=access_denied` (or `login_required` with `prompt=none`). The grant is checked again when the code is redeemed and on every userinfo call. Removing access, deleting the account or resetting its password invalidates outstanding codes and access tokens.
- The Portal's card and Switch System launch also check the grant before navigating (`/api/account/systems/:id/launch`, `/api/navigation/systems/:id/launch`). They only ever send the browser to the registered login-start address.

## 2. Selected method (V)

**Method 1: reuse the Portal's OIDC provider.** The CRM is a confidential OIDC client. No Portal code changes and no new identity system.

## 3. Provider values (V, from the live discovery document)

| Item | Value |
|---|---|
| Issuer | `https://lenog-operating-system.replit.app/api` (exact, no trailing slash) |
| Discovery | `https://lenog-operating-system.replit.app/api/.well-known/openid-configuration` |
| Authorization | `https://lenog-operating-system.replit.app/api/oidc/authorize` |
| Token | `https://lenog-operating-system.replit.app/api/oidc/token` |
| Userinfo | `https://lenog-operating-system.replit.app/api/oidc/userinfo` |
| JWKS | `https://lenog-operating-system.replit.app/api/sso/jwks.json` (currently one EC P-256 key, kid `0f30ec4a-…`; cache it and refetch when you see an unknown kid) |
| Response type and mode | `code`, `query` only (`form_post` is refused). The `iss` parameter is returned on the authorization response. |
| PKCE | `S256`, required |
| Client authentication | `client_secret_basic` or `client_secret_post` |
| Scopes | `openid email profile`. Optionally `los:systems`, which adds `authorized_systems` and `current_system_id` to userinfo only (never to the ID token). |
| Signing | ES256. ID token header `typ: JWT`. Access token `typ: at+jwt` with audience `<issuer>/oidc/userinfo`, so it's not usable as an ID token. |
| Lifetimes | Authorization code 60 s, single use. ID and access tokens 600 s. No refresh tokens. |
| ID token claims | `iss`, `aud` (= CRM client ID), `sub` (permanent Portal account ID), `iat`, `exp`, `nonce`, `email` (lowercase), `email_verified: true`, `name`. **No roles or permissions.** |
| Employee key | Link by `sub` first, then lowercased `email` on the first sign-in only. Store `sub`. |
| Portal URLs | Home `https://lenog-operating-system.replit.app/app`, sign-in `https://lenog-operating-system.replit.app/`, switcher `https://lenog-operating-system.replit.app/switch-system` |
| Logout | No single sign-out. CRM logout ends only the CRM session. Optionally link to the Portal home afterwards. |

## 4. CRM side (C)

| Item | Value |
|---|---|
| Login-start | `https://lenog-crms.replit.app/api/auth/lenog/login` (or the CRM's chosen path; it must match the registry exactly) |
| Callback | `https://lenog-crms.replit.app/api/auth/lenog/callback` (must match exactly) |
| Env vars | `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_REDIRECT_URI`, `SSO_PORTAL_URL` |

Required behaviour:
- Verify signature, `iss`, `aud`, `exp`, `nonce`, state and PKCE with the library.
- Never create a duplicate account. Never take or change roles from the token. Rejected or disabled accounts stay blocked.
- Sessions end at most 1 day after sign-in, with `HttpOnly; Secure; SameSite=Lax` cookies.
- Show clear pages for `access_denied` and for an expired state or code. Never redirect-loop.
- Any page visited without a session goes to the login-start route.
- Never log the code, tokens or secret.
- Keep `POST /api/auth/portal/launch` disabled.

## 5. Registration and secrets (C, done by the owner in published LOS)

1. Superadmin Portal → Systems → **Add**:
   - Name `LENOG CRM` (exact; the card then opens the CRM directly)
   - Login-start and callback addresses as above
   - Description, Details `Category: Sales & Marketing`, and a preview image
2. LOS shows the Client ID and secret once. Enter them **directly as Replit Secrets** in the CRM (`SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`) for the production deployment. Never paste them into chat, code or files.
3. To test from the CRM's dev workspace, add its `*.replit.dev` callback to the same registration temporarily, then remove it.
4. **Access:** tick pilot users only.

## 6. Live acceptance tests (none run yet)

- A pilot user goes from the Portal to LENOG CRM and lands on the dashboard with no login form.
- A user without access gets the CRM's denial page.
- Removing access in LOS blocks the next launch.
- A direct CRM link without a session goes through the Portal.
- A session older than 1 day goes through the Portal again.
- The first sign-in links an existing CRM user by email and keeps their role, and the second sign-in uses the stored `sub`.
- No redirect loop. `/api/ready` returns 200 in production, and the row counts are unchanged.

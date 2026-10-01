# LENOG Group CRM

A branded CRM (tenders, trading deals, contacts, clients, opportunities,
proposals, site visits) served by a small Express + SQLite backend. All data is
now **persisted on the server** and **shared across every browser/device** that
opens the app.

## Run it

```bash
npm install
npm start           # or: node server.js
```

Then open **http://localhost:3000** (Replit maps this automatically; `PORT` is
honoured if set).

## How it works

- **`public/index.html`** — the full CRM UI. On startup it loads all data from
  the backend, and every change it makes is mirrored back to the server.
- **`server.js`** — Express app that:
  - serves the UI from `public/`,
  - exposes a generic **document store** that the UI uses for every module:
    - `GET /api/store` → all collections (`{ data: { <key>: <json-string> } }`)
    - `PUT /api/store/:key` → save one collection (body `{ "value": "<json>" }`)
    - `DELETE /api/store/:key` → remove one collection
  - also keeps the original relational endpoints for tenders/deals/summary
    (`/api/tenders`, `/api/deals`, `/api/summary`, `/api/health`).
- **`crm.db`** — SQLite data file, created next to `server.js` on first run.
  Delete it to start from the embedded seed data again.

### First run / seeding

On the very first load, the browser seeds the server with the app's built-in
sample data (contacts, clients, opportunities, proposals, visits, tenders, and
counters). After that, the server is the source of truth: open the app on any
device and you see the same data, and edits made anywhere are saved for everyone.

If the backend is ever unreachable, the UI falls back to the browser's local
storage so it still works offline; it re-syncs on the next successful load.

## Admin module (Access + Activities Log)

**Sign-in.** Everyone signs in with their work email, which must be on the
access list. The very first person to open a fresh install is asked for their
name and email and becomes the first administrator.

**Admin → Access.** Add users (name + work email). Each module (Clients,
Contacts, Opportunities, Proposals, Tenders & Trading, Client Visits, Admin)
has two boxes per person: **View** (module shows in the menu and its data is
sent to the browser) and **Edit** (may also add/edit/delete/import; ticking
Edit ticks View). Without View the module is hidden and the server withholds
its data; without Edit its buttons are hidden and the server rejects writes
(403). Admin View = can see Access and the log; Admin Edit = can change users.
Untick "Active" to suspend someone. At least one active Admin-Edit user is
always kept, and `ADMIN_EMAILS` (set in `.replit`) are restored as full
administrators on every start.

**Admin → Activities Log.** Every change is recorded server-side: who, when,
module, and what changed (added/edited/deleted record, with field-level
before → after values), plus sign-ins and access changes. Filter by user,
module, action, date or text; export to CSV.

**LOS integration (later).** Identity currently comes from the `X-User-Email`
header the browser sends — fine for an internal tool, but not real
authentication. When LOS is connected, replace `resolveUser()` in `admin.js`
(e.g. verify an LOS token); permissions and logging don't need to change.

## Project layout

```
server.js            backend (API + static hosting + document store)
admin.js             Admin module: sign-in, access rights, activities log
public/index.html    the CRM UI (generated from the branded HTML)
package.json         deps: express, better-sqlite3
.replit              Replit run config
crm.db               SQLite data (created at runtime; safe to delete to reseed)
```

> The original source UI (`LENOG_Group_CRM_Branded_37_10.html`) is kept at the
> repo root for reference. The served copy is `public/index.html`; regenerate it
> from the source if you change the branded file.

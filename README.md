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

## Project layout

```
server.js            backend (API + static hosting + document store)
public/index.html    the CRM UI (generated from the branded HTML)
package.json         deps: express, better-sqlite3
.replit              Replit run config
crm.db               SQLite data (created at runtime; safe to delete to reseed)
```

> The original source UI (`LENOG_Group_CRM_Branded_37_10.html`) is kept at the
> repo root for reference. The served copy is `public/index.html`; regenerate it
> from the source if you change the branded file.

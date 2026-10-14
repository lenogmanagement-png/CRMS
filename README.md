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

## Trading performance uploads

Tenders & Trading → **Trading performance** has two separate Excel uploads:

- **RFx Sales Submitted**: reads the existing submitted-quote template. Required
  headers: Quote No., Type, Categories, Brands, Customer PO, RFQ Title, Client,
  Created Date, Due Date, Customer PO Date. A PO date marks a quote Won;
  otherwise it is Lost. Optional `Value (RM)` and `Quotation Amount` columns
  supply values when available.
- **RFQ Awarded**: reads the awarded template directly, including all the RFx
  columns plus Job No., Quotation Amount, Awarded Amount, and PIC. Quotes are
  marked Won and **Awarded Amount** supplies won trading value. Amounts are
  interpreted as RM and preserved to the cent.

Both sections have their own entity selector, template download, and upload
status. An optional Entity or Company column overrides the selected entity.
Named worksheets are preferred, with the first worksheet used as fallback.
Rows without Quote No. or a valid Created Date are skipped; awarded rows must
also have valid nonnegative Quotation Amount and Awarded Amount values.

Uploads merge automatically by Quote No. (case-insensitive). Re-uploading a
quote updates it rather than adding a duplicate. Existing matched quotes keep
their entity unless an Entity/Company cell explicitly supplies one. RFx
refreshes preserve previously imported award amounts, job numbers, PIC, and
award status, so either upload order works. Records absent from a file remain
saved. Legacy embedded deals without Quote Nos. cannot be matched automatically.

Reporting month/year comes from Created Date. The Trading performance screen
has year, entity, and month filters; the year filter applies to its figures,
charts, monthly breakdown, and quotes. Embedded historical deals without a
year belong to 2026. Trading performance value figures use **Awarded Amount (PO value)**
for won deals, preserving cents. Quotation amounts and records without an
awarded amount contribute no awarded value.

Saved quotes feed the Trading view, dashboard trading figures, key-account
revenue, and Monthly Management Report. Every **Trading quotes** column has
an Excel-style dropdown with search, select-all, and individual checkboxes.
The search field above the table matches quote details, dates, and amounts,
and combines with column filters. **Clear filters** clears both search and
column selections for the selected year/entity/month. The table displays up
to ten rows in its own scroll area, keeps its column headers visible, and
scrolls independently of the page. Created, Due, and PO Date also sort
oldest/newest, with blank dates last. Data is saved in
`lenog_crm_trading`, shared by all users, and changes are recorded by the
existing activity log. Edit access to
Tenders & Trading is required. Sample workbooks are in `sample/`.

## Customer PO masterlist

Trading performance has a separate **Upload Customer PO Masterlist** section below
RFx Sales Submitted and RFQ Awarded. It uses the supplied fourteen-column template,
an LSB/LSK/SP entity selector, file selection or drag-and-drop, worksheet/header-row
selection, and editable column mappings. Customer PO and Client are required.
Optional blank cells never clear existing values; invalid dates or amounts are
reported against their Excel row. Amounts must be nonnegative RM values with up to
two decimal places. Both Excel date systems are supported.

**Validate & preview import** makes no database changes. Exact duplicates are
skipped. Existing records with the same PO number within an entity are possible
matches, not a unique key: they default to Skip. The reviewer may explicitly add
a separate observation or select a specific existing record to update. Job No.
and Quote No. show potential trading matches only; trading/RFQ records and their
reporting are never changed. Multiple POs per quote and multiple quote associations
per PO are supported without imposing uniqueness on these business identifiers.

The confirmation screen shows additions, updates, duplicates, invalid rows and
skips. It requires acknowledgement that Awarded Amount is only an **unconfirmed
proposed Customer PO value in MYR**. Its amount scope (whole PO or allocation) is
also unconfirmed. No Customer PO amounts are aggregated into trading revenue or
profit, preventing double-counting when a PO appears against multiple quotations.
Future profitability analysis must first establish verified PO grouping, amount
scope, tax treatment and Supplier PO allocations.

The backend creates dedicated `customer_po_records`, `customer_po_imports` and
`customer_po_revisions` tables on startup; it does not migrate or rewrite existing
commercial records. Stable record IDs, entity/PO/job/quote associations, amounts
in integer cents, original source cells, mapping/import provenance, and previous
revisions are retained for future reconciliation. Imports run in a transaction
with an activity-log entry. A changed database or expired preview requires another
preview instead of overwriting concurrent edits. Tenders & Trading View permits
reading the PO directory; Edit is required for preview and import.

Implementation: `customer-po.js`, `public/customer-po-model.js` and
`public/customer-po-ui.js`. Restart the backend after installing the code to enable
the new API and tables. Run `npm test` for Customer PO and existing trading checks.

## Trading PO Margin Analysis — awaiting source mappings

A compact section above Trading Quotes displays four summary-card placeholders,
entity/customer/job filters, and Customer PO records excluded from calculations
with their reasons. Its read-only `/api/trading-po-margin` endpoint inspects stored
masterlists without changing records. Successful Customer PO imports trigger a
refresh; the visible screen also reloads persisted sources every 30 seconds.

Margin calculations and comparison bars are deliberately unavailable until the
Supplier PO source, purchasing-cost column, common matching reference, and Customer
PO amount scope are confirmed. No Supplier PO uploader or storage was found in the
current project. Customer PO values are still unconfirmed observations and may
repeat a whole-PO amount across quotations, so summing them would risk double-counting.
The section displays unavailable values as dashes rather than zero margins. It
does not yet calculate margins or classify Supplier PO unmatched records.

## Equipment Management — page foundation

The main sidebar has **Equipment Management** between Delivery and Analytics:
**Machinery & Equipment Rental Rate** and **Equipment Rental Cost Register**.
Both pages follow the existing CRM styling and navigation, with searchable table
layouts and independent All/LSB/LSK/SP entity selections. Table columns are
provisional until the equipment workbook formats are approved.

Admin → Access includes Equipment Management View/Edit checkboxes. Ordinary
users have no equipment access by default; existing Admin-Edit users receive
equipment access when no explicit equipment permission is saved. Explicit
equipment permissions take precedence. View exposes both directories; Edit also
shows their inactive upload placeholders. Edit implies View. The existing
modules' permission defaults are preserved, and no permission migration runs.
Entity selections follow the CRM's existing filtering behavior; they do not
introduce company-specific authorization restrictions.

Excel selection is disabled, dropped files are ignored, and no equipment import
or write endpoints exist. The authenticated, View-protected GET endpoints
`/api/equipment/rates` and `/api/equipment/costs` validate the entity selector and
return empty directories. This foundation creates no equipment tables and changes
no commercial records. Equipment persistence and workbook imports await approval.

Implementation: `equipment.js`, `public/equipment-ui.js`, `public/equipment.css`,
and navigation/permission integration in `public/index.html` and `admin.js`.
Restart the backend to enable the new routes. `npm test` includes isolated
equipment permission, entity validation, and record-preservation checks.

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

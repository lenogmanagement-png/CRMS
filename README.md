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

## Supplier PO masterlist

Trading performance contains **Upload Supplier PO Masterlist** directly below the
Customer PO uploader. It uses the existing Tenders & Trading View/Edit permission
and supports Excel selection or drag-and-drop, worksheet/header selection,
editable mappings, read-only validation/preview and explicit import confirmation.
The supplied `Sheet1` workbook has headers in row 2: #, Supplier, Customer, RFx No.,
Customer PO No., PO No., Amount and Approval Date. The selected upload entity is
stored without inferring an entity from a customer or reference.

Original typed values and all selected-sheet source row cells are retained with
the import. Currency codes and decimal amounts are parsed separately, preserving
original precision without MYR conversion, SST adjustment or rounding. Missing
names/references, combined PO bundles, foreign or unspecified currency and
conflicting observations are flagged. PO status, amount scope and tax treatment
remain unverified. Incomplete references are retained for review; malformed
amounts/dates cannot become saved observations, but their original rows remain
in the confirmed import's source snapshot.

Exact observations are deduplicated within a workbook and against saved data;
the display # column is not an identity. Differing observations for a saved PO
default to Skip. Editors can explicitly add a separate observation or update a
previewed target, preserving blank fields and archiving the previous source and
values. Confirmation is transactional, owned by the previewing user, detects
stale previews and is safe to retry. Nothing is inferred as active or superseded.

The searchable Supplier PO directory supports entity filtering and per-record
source/version history. `/api/supplier-pos` provides retrieval, preview, import,
cancel, history and import-source endpoints; storage is confined to
`supplier_po_records`, `supplier_po_imports` and `supplier_po_revisions`, plus the
existing import audit log. The Customer PO, RFx and RFQ uploaders remain unchanged.
Run `npm test` for source-workbook, storage, update, permission and preservation
checks. `scripts/test-supplier-po-browser.js` uses Playwright and an isolated
database for the complete browser flow (`PLAYWRIGHT_MODULE` and `CHROMIUM_PATH`
can select external installations).

## Trading PO Margin Analysis — awaiting source mappings

A compact section above Trading Quotes displays four summary-card placeholders,
entity/customer/job filters, and Customer PO records excluded from calculations
with their reasons. Its read-only `/api/trading-po-margin` endpoint inspects stored
masterlists without changing records. Successful Customer PO imports trigger a
refresh; the visible screen also reloads persisted sources every 30 seconds.

Margin calculations and comparison bars are deliberately unavailable until the
Supplier PO source, purchasing-cost column, common matching reference, and Customer
PO amount scope are confirmed. Supplier PO observations now have an uploader and
storage, but active status, costs and allocations remain unverified. Customer PO
values are still unconfirmed observations and may
repeat a whole-PO amount across quotations, so summing them would risk double-counting.
The section displays unavailable values as dashes rather than zero margins. It
does not yet calculate margins or classify Supplier PO unmatched records.

## Equipment Management

The **Equipment Management** sidebar section contains only **Machinery &
Equipment Rental Rate** between Delivery and Analytics. It uses the existing
Equipment Management View/Edit permission. Ordinary users have no access
by default; administrators can assign View or Edit. Existing permission defaults
for other modules are preserved.

### Machinery & Equipment Rental Rate imports

Editors can select or drag-and-drop an updated `.xlsx` workbook directly into the
CRM, validate it, review the preview, then confirm saving. The expected worksheet
is `Equipment`, with No., Description, UOM, Quantity and Total headers followed
by five Cost (RM)/Supplier pairs. Header positions are detected, and all four
charge types in the reference workbook are recognized: mobilisation/demobilisation,
daily (24 hrs/day), weekly (7 days/week), and monthly (30 days/month). The header-only
`Equipment Rental Cost Header` worksheet is retained in the original file but does
not supply rental-rate quotations. Workbooks may be at most 10 MB compressed and 40 MB
expanded; the Equipment sheet may contain at most 5,000 rows and 100 columns.

The directory supports text search combined with supplier, charge-type and
availability filters. A supplier filter selects equipment lines while retaining
all quotations on each line for comparison. Filters remain selected on refresh;
they never change the saved rates or the lowest-price calculation.

Rates are shared across LSB, LSK and SP. Source RM0 values remain stored but are
unavailable for price comparison. Only positive rates contribute to the lowest
supplier quotation; ties show all lowest suppliers. Blank prices also mean
unavailable; an existing known price is retained when an updated source leaves it
blank. Missing items or supplier quotations are never deleted by an import.
Amounts use integer RM cents. Quantity and the original Total cells are preserved;
the importer does not infer totals or multiply quoted prices by quantities.

Matching uses equipment description without the charge suffix, charge type, UOM,
and supplier, normalized for Unicode, whitespace, and case. Neither the repeated
No. column nor supplier slot positions identify records. Exact repeated quotations
are skipped; conflicting prices or quantities for the same identity block
confirmation. Preview lowest prices include saved quotations retained by blank or
omitted source prices. A changed
supplier price appends a version, including when it returns to an earlier price.
Unchanged reuploads create no new price versions. Each confirmed upload remains in
import history, with the complete original workbook downloadable byte-for-byte,
its hash, importing user, upload timestamp, and result summary. Effective dates use
the upload date (UTC), separately from upload and confirmation timestamps.

The formulas actually used in the supplied workbook are recalculated server-side.
The limited evaluator supports arithmetic, same-sheet cell references, parentheses,
and SUM/MIN/MAX with explicit arguments. Unsupported formulas, cycles, invalid
amounts and unknown charge types are reported in preview and block confirmation;
stale cached results are not silently used. Original formulas and cached values,
including shared formulas and Excel's zero-inclusive Lowest result, remain retained.

View permits directory retrieval, import history, source downloads and supplier
version history. Edit is required for preview, cancel and confirm. Previews expire
after 15 minutes, belong to their uploading user and detect concurrent rate changes.
Confirmation is transactional, audited, and safe to retry with the same preview
without saving another import. No records are written during preview.

Storage is confined to `equipment_rate_items`, `equipment_rate_versions` and
`equipment_rate_imports`; existing commercial records are not migrated or seeded.
Implementation: `equipment-rate-workbook.js`, `equipment-rates.js`, and
`public/equipment-rates-ui.js`, using ExcelJS for workbook reading. Run `npm test`
for reference-workbook, permission, duplicate, history and regression checks.
The optional `scripts/test-equipment-rates-browser.js` exercises the actual CRM
upload controls against an isolated in-memory database. Run it with Playwright
available, or set `PLAYWRIGHT_MODULE` to an external Playwright installation;
`CHROMIUM_PATH` optionally selects an installed Chromium executable. It covers
drag-and-drop, confirmation, validation, search, repeat uploads, price history,
combined filters, reload persistence, viewer permissions and the absence of the
removed Cost Register. `tests/equipment-rates-runtime.test.js` runs the complete CRM in two
successive server processes against a temporary database copy, verifies that
price changes and historical revisions survive restart, and compares unrelated
CRM tables and user permissions before and after. The source database is read
only for a consistent SQLite backup; test prices are confined to that copy.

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

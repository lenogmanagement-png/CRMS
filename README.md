# LENOG Group CRM

A branded CRM (tenders, trading deals, contacts, clients, opportunities,
proposals, site visits) served by a small Express + SQLite backend. All data is
now **persisted on the server** and **shared across every browser/device** that
opens the app.

## Run it

```bash
npm install
npm start           # health listener plus the CRM application
```

Then open **http://localhost:5000** (Replit maps this automatically; `PORT` is
honoured if set).

## Publish on Replit

The deployment configuration in `.replit` separates build preparation from
runtime startup:

```text
Build: npm ci --omit=dev --no-audit --no-fund && npm run build
Run:   npm start
Port:  5000 internally, 80 externally
```

`npm run build` validates server/browser JavaScript, inline application scripts,
runtime dependencies and the native SQLite binding. It does not open `crm.db`,
start the server or connect to PostgreSQL. Dependencies install during the build
so runtime startup can open its health-check port immediately through `start.js`.
Use the existing Node.js 20 environment for both phases. Production persistence
uses only `DATABASE_URL`. Any nonempty production `CRM_SNAPSHOT_DATABASE_URL`
is rejected before connecting. Development may still use that override. Production
requires the verified connection/dataset pins documented below and an existing,
populated PostgreSQL snapshot. Retain provider TLS requirements.

`start.js` opens the public listener before starting a worker that owns the CRM,
SQLite and PostgreSQL restore/synchronization. This keeps synchronous database
or module initialization from blocking health responses. `GET`/`HEAD /` return
200 immediately during startup, with an automatic browser refresh; once ready,
they serve the cached CRM HTML without database or per-request filesystem work.
`/api/health` is a database-independent liveness endpoint. `/api/ready` returns
503 until the real application and persistence initialization have completed,
then 200. Persistence health is checked in the background every two seconds;
failed or stale checks make readiness false and block CRM APIs with 503. The
health endpoint uses cached state and never waits for PostgreSQL. Required
persistence startup failures retain HTTP liveness with an explicit unavailable
state and 503 readiness; they require a restart after configuration/data repair.
Unexpected worker crashes still terminate the process. Other routes are streamed
to the worker once ready, preserving authentication, uploads and exports.
Shutdown drains requests, waits for queued persistence work, flushes pending
changes and closes PostgreSQL and SQLite. Flush failures or shutdown timeouts
exit unsuccessfully instead of reporting a successful shutdown.

Readiness also requires a responsive worker and a successful read-only SQLite
probe. In development as well as production, probes run every two seconds; a
worker heartbeat older than twelve seconds makes `/api/ready` return 503. The
`database` field reports probe health. `/api/health` remains a liveness check;
neither liveness nor the startup page's HTTP 200 proves CRM availability.
SQLite busy/locked and storage errors return safe JSON without driver messages,
with transient errors mapped to 503. The proxy has a 60-second inactivity timeout
(`CRM_PROXY_IDLE_TIMEOUT_MS` can override it, minimum 100ms); streamed responses
remain active while data moves. A timed-out mutation is never retried
automatically and may already have committed: check the record before retrying.
Structured `crm:` logs include service errors, authentication service failures,
timeouts, database probe errors, shutdown and a threshold event for every five
5xx responses in a sixty-second counting window. They omit identity, request
bodies, record paths and query values. Process crashes continue to log and exit;
these logs detect termination but do not provide an external restart supervisor.

Saved browser identity survives temporary login 5xx responses and is revalidated
on refresh; 401/403 still clear it and block access. By default authentication uses
an email allowlist, local storage and `X-User-Email`, not signed server sessions.
`CRM_AUTH_MODE=portal` switches to LENOG Portal SSO with signed, expiring,
revocable sessions (see "LENOG Portal single sign-on" below); no accounts or
permissions are rewritten.

### Stability regression and monitoring

`npm test` includes isolated access, static assets, four-user concurrency,
repeated login/logout, SQLite locking, committed-write crash recovery and restart
tests. Write and failure simulations use a temporary consistent backup of
`crm.db`; every source table is hashed to verify preservation. Run browser
coverage using an existing external Playwright installation (no new runtime
dependency):

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright-core CHROMIUM_PATH=/repl/tools/bin/chromium npm test
npm run build
```

Browser coverage includes clean login for existing users, dashboard/module
navigation, reload persistence, logout/login, simulated 503/401 login responses
and offline/online recovery. Without `PLAYWRIGHT_MODULE`, that browser subtest is
explicitly skipped. Production migration rehearsals retain their separate
verified-backup opt-in. No test restarts the shared development process.
Startup/backend changes and cached homepage changes need the next approved
development restart; editing files does not update the already-running worker.

Recommended monitoring (configuration only; no service enabled by these checks):

| Signal | Recommended check and alert |
| --- | --- |
| Development public URL | Check exact current hostname `/` and `/api/ready` every 60 seconds during expected working hours; 15-second timeout; alert after 3 consecutive failures and record recovery. Require CRM HTML on `/`, and HTTP 200 plus JSON `ok:true`, `ready:true` on readiness. |
| Production URL | Independently check `https://lenog-crms.replit.app/` and `/api/ready` every 60 seconds; 30-second timeout for cold startup; alert after 3 consecutive failures. Keep production recovery separate. |
| Repeated HTTP errors | Alert on `http-5xx-threshold` (5 errors/60 seconds), or a sustained 5xx rate over 5% with at least 20 requests in 5 minutes. Include 500/502/503/504 and platform errors. |
| Authentication service errors | Alert on `http-service-error` with `category:auth` and 5xx; distinguish service failure from expected access denials (401/403). Never log or store sign-in identities in monitoring. |
| Worker/database/process failure | Alert on persistent readiness failure, `database-probe-failed`, `upstream-timeout`, startup failure, unexpected worker exit or a missing external heartbeat. Correlate CPU, memory and request latency with logs. |

Replit's [Monitoring](https://docs.replit.com/features/publishing/monitoring-a-deployment)
supports published-app uptime, HTTP statuses, latency, resources and logs.
[Monitoring Agent](https://docs.replit.com/features/publishing/monitoring-agent)
can alert on errors and latency; recommend monitoring alerts and production
email notifications at High severity and above, with Auto-fix and Auto-republish
off. Exact custom thresholds above are recommendations for a compatible
external checker/log monitor, not claimed Replit UI controls. Uptime checks
require a paid plan; assess existing entitlement before enabling anything.
An external `/api/ready` check is needed because a root-only check can report
success while initialization or the backend is unavailable.

[Development URLs](https://docs.replit.com/core-concepts/project-editor/app-setup/development-urls)
are temporary, depend on the active workspace and may change. Private preview
and collaborator access may prevent external monitors from reaching the app;
preserve access controls and use supported scoped development access tokens
where needed. A stopped/sleeping workspace cannot provide dependable employee
uptime, and a monitor cannot guarantee keeping it awake. No monitoring,
production settings, preview privacy or deployment type is changed here.

Run and publishing both use `npm start`. Running `node server.js` also delegates
to the health listener before loading dependencies or initializing the database.
Importing `server.js` still exports the app and database for isolated server tests.
Restart after changing `public/index.html` so the cached homepage is refreshed.
`tests/deployment-health.test.js` reproduces a six-second synchronous startup,
pending database restore (including direct `node server.js` startup), blocked CRM
requests, binary request forwarding and startup failures without accessing the
workspace or production databases.

### Running on Autoscale

Production stays on Autoscale. Autoscale gives the instance CPU only while a
request is open and the database (Neon) closes idle sessions after 5 minutes,
so the CRM is built to cope with being paused at any moment:

1. A request that arrives while the CRM is starting, or while it re-checks its
   database after an idle spell, waits up to `CRM_REQUEST_HOLD_MS` (25000 in
   production, 0 in the workspace) and is then served. An answer of 503 at once
   would close the only window in which the instance has CPU to finish starting.
2. Startup database errors that retrying can fix (timeouts, dropped
   connections, a previous instance still holding the writer lock) are retried
   in the same process with backoff up to 30 seconds. They no longer exit and
   restart, which on Autoscale repeated the whole slow start in a loop for
   hours (14 December, 8:40 PM to 8:10 AM). Integrity and configuration errors
   still stay blocked for repair.
3. Database timeouts are wall-clock, and a paused instance cannot keep up with
   them: connecting allows `CRM_DB_CONNECT_TIMEOUT_MS` (30000) and the snapshot
   download and upload allow `CRM_DB_DATA_TIMEOUT_MS` (120000). The old 6 second
   query limit on the 14 MB snapshot was the `CRM_PERSISTENCE_ERROR` in the logs.
4. A writer session closed by the database is reclaimed in place when the
   durable snapshot version is unchanged (`writer-reclaimed` in the logs). If
   the snapshot moved on while this process held unsaved changes it is fenced
   and restarts after `CRM_FENCED_RESTART_MS`.
5. A new instance takes over the writer lock from a session that has run no
   query for `CRM_STALE_WRITER_SECONDS` (60): that instance is paused or gone,
   since a live one checks every 2 seconds (`stale-writer-taken-over`). Every
   snapshot write is a compare-and-swap on the version, and a change is only
   acknowledged after it reached PostgreSQL, so nothing acknowledged is lost.
6. A person who opens a CRM link (for example from the Portal) while it starts
   sees a page that continues by itself instead of raw JSON.
7. Timeouts and dropped connections are logged with their own codes:
   `CRM_DATABASE_CONNECT_TIMEOUT`, `CRM_DATABASE_QUERY_TIMEOUT`,
   `CRM_DATABASE_CONNECTION_LOST`.

`node scripts/rehearse-autoscale.js <frozen-sqlite> [app-folder]` replays this on
a throwaway PostgreSQL cluster: it pauses the CRM whenever no request is open,
closes the writer session while it is idle, and reports how long a person
waits. It needs `initdb` and `pg_ctl` on PATH and must not run as root.

If publishing fails, retain the first error from Publishing → Logs, including
the phase and command. A successful local build does not verify production
Secrets, database connectivity or Replit's publish/promotion step.

### Production snapshot recovery safeguards

Persistence is required whenever `REPLIT_DEPLOYMENT` is set or `CRM_PERSIST=1`.
A missing URL never silently disables durability in production. Production
never runs the one-time recovery initializer, even if an approval is configured. Development
normally continues using local SQLite with persistence disabled.

Unapproved startup never creates `crm_snapshot`, inserts its first row, or falls
back to bundled SQLite when the snapshot is missing. It requires an existing
`public.crm_snapshot` row with `id=1`, a positive bigint version and a valid,
populated CRM SQLite image. Integrity and core-table checks run before touching
the local database. A consistent local backup, including committed WAL changes,
is saved under a private `crm-before-restore-*` directory before replacement.
These backups are ignored by Git; they are recovery artifacts, not deployment
storage. Container-local backups must be exported before discarding a container.

Snapshot updates use the existing advisory lock plus a version-checked UPDATE,
never an upsert. Missing, rolled-back or conflicting snapshots stop persistence
instead of recreating or overwriting the authoritative row. Newer schemas are
rejected when an older worker cannot preserve their tables/columns. Local API
operations are serialized while holding the cross-instance lock. Mutation
responses finish only after their snapshot flush succeeds; streamed responses
are aborted on flush failure. This favors data safety over API concurrency.
Pending edits remain in the working SQLite copy when a flush fails. Preserve
that working copy before restarting an affected instance if edits are pending.

PostgreSQL is the authoritative durable snapshot store, not a native relational
port of the CRM. Business SQL, JSON operations and transactions still run in the
restored SQLite working copy. A completed mutation response is withheld until
its changed image is committed to PostgreSQL. Do not acknowledge an unflushed
local edit as durable. Timeouts/unacknowledged requests can be ambiguous; there
is no exactly-once HTTP retry guarantee.

Production now permits one active writer per database, enforced by a lifetime
PostgreSQL advisory lock. A second instance remains unready with
`CRM_PRODUCTION_INSTANCE_ALREADY_ACTIVE`. All production persistence uses the
same lease-owning physical connection; backend identity is checked and writes
are fenced by backend PID and snapshot version. Loss of that session permanently
fences the old process (`CRM_PRODUCTION_LEASE_LOST`) until a controlled restart
restores the latest committed image. It cannot silently reclaim ownership.
Synchronous commits are enabled, and fsync/synchronous-commit settings must be
verified before readiness. Use a DIRECT database endpoint; known pooler endpoints
are rejected. Transaction-pooling proxies are unsupported.

Configure one production instance and drain/stop the old writer before starting
its replacement. A rolling deployment with overlapping writers intentionally
leaves the newcomer unready; restart it after the old lease is released. This
policy protects data and can require a maintenance interval. It is not a tested
multi-writer or zero-downtime scaling architecture.

Logs identify the configured variable, provider classification, hostname,
connection/restoration state, snapshot version and failure code. Driver error
messages, SQL parameter values, usernames, passwords and connection URLs are
not logged. `/api/ready` exposes persistence state/error codes, not credentials.

Read-only metadata inventory (no CRM record values):

```sh
node scripts/audit-persistence.js
node scripts/audit-persistence.js --postgres
```

The first command inspects local database files and WAL/SHM metadata, with
integrity checks, table/collection counts, timestamps, schema hashes and SQLite
PRAGMA versions. The second additionally inspects the configured PostgreSQL
snapshot using a read-only connection/transaction. Neither imports the server or
invokes restoration. Optional directory arguments select other accessible
locations. Cache, browser and agent-state directories are excluded by default.

The 10 November 2026 inventory found:

| Source | Integrity | Tables / SQLite schema_version | Relevant differences |
| --- | --- | --- | --- |
| Workspace `crm.db` plus `crm.db-wal` (86,552 bytes) and `crm.db-shm` | OK | 35 / 50 | 3 users; 1,869 trading entries; 55 tender collection entries; 0 opportunities; latest collection update 5 November, user update 10 November |
| `backups/crm-before-tender-new-only-2026-10-26T08-37-50-193Z.db` | OK | 30 / 1 | 3 users; 1,869 trading entries; 45 tender collection entries; 10 opportunities; latest user update 26 October |
| `backups/equipment-rates-2026-10-15T00-35-41-393Z/equipment-rates.sqlite` | OK | 4 / 4 | Module-only archive: 92 rate items and 124 versions; not a complete CRM backup |
| Git release `d7fcd73a`, 6 November; build `d4842fef-4700-4cf8-805c-749d92b37b3d` | OK | 35 / 50 | 3 users; 57 activity rows; 55 tender entries; 0 opportunities; 1,869 trading entries |
| Git release `01dfd6d9`, 29 October; build `061b426d-c2a4-49fe-95b6-e9b90b6d513d` | OK | 32 / 45 | 3 users; 55 activity rows; 55 tender entries; 10 opportunities; 1,869 trading entries |
| Workspace Helium `heliumdb` | Read-only connection succeeded | No application tables | No `public.crm_snapshot` table |

All three SQLite files have `user_version=0`; `schema_version` is SQLite's
schema-change counter, not an application migration version. A newer file is not
necessarily a superset of an older backup. Do not merge or choose these sources
solely by timestamp. No additional CRM database/dump was found in accessible
temporary directories; production container files and settings were not exposed
to this workspace. Seventeen historical published SQLite/WAL bundles from
1 October through 6 November were also compared using isolated temporary copies;
all passed integrity checks. Their table counts range from 3 to 35. These release
artifacts do not establish the latest production runtime state. Workspace activity
has 61 rows, versus 57 in the latest recorded publish bundle.

### Verified production connection and startup

Production is fail-closed. Configure these values only after an explicitly
approved import into a verified production database (never workspace `helium`):

| Variable | Required identity |
| --- | --- |
| `DATABASE_URL` | Production endpoint with provider TLS parameters |
| `CRM_EXPECTED_PRODUCTION_HOST` | Exact reviewed URL hostname |
| `CRM_EXPECTED_PRODUCTION_PORT` | Reviewed port; defaults to `5432` |
| `CRM_EXPECTED_PRODUCTION_DATABASE` | Exact database name, checked through PostgreSQL |
| `CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256` | Approved initialization image hash recorded in `public.crm_recovery_receipts` |
| `CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256` | Approved SQLite schema fingerprint from `validateSnapshot` |

`CRM_SNAPSHOT_DATABASE_URL` must be absent in production. Routing overrides in
URL query parameters are also rejected. Missing pins, a wrong endpoint/database,
a missing or mismatched receipt, the development host `helium` or database
`heliumdb`, and a wrong schema leave readiness at 503 before application startup.
The initialization image hash is the permanent dataset receipt; legitimate later
snapshots have new bytes and versions. At version 1, snapshot bytes must match
that receipt exactly. Database identity is rechecked during persistence probes
and requests. Driver failures log codes only.

New tables reach production only through a planned migration in
`schema-migrations.js`. Each migration has a `from` schema fingerprint (the old
pin) and a `to` fingerprint (the new pin). When the pin is `to` and the restored
snapshot is exactly `from`, startup adds the listed tables to the local working
copy only. It verifies that the result matches `to`, that every existing table's
rows are unchanged, and that the new tables hold only the expected rows. On any
mismatch, it discards the migrated copy and starts on the original. The next
saved change uploads the new tables. To rehearse a migration against a frozen
copy of live data, run `node scripts/rehearse-schema-migration.js <snapshot.db>`.
It uses an isolated PostgreSQL.

Keep `CRM_RECOVERY_APPROVED_SHA256` unset in production. Production startup never
creates a table, initializes a missing row, or falls back to bundled SQLite,
even if recovery approval was inherited. A separately authorized one-time import
must create the snapshot and matching receipt before deployment. The older frozen
`deployment-recovery/selected.sqlite` is not automatically selected or approved.
The platform's copy-development-data option cannot copy independent SQLite CRM
records from an empty PostgreSQL database.

`server.js` refuses production imports until persistence has restored a verified
snapshot. SQLite initialization runs in query-only mode; missing tables, schema
changes and missing signing configuration fail rather than being seeded. Existing
administrator rows are never rewritten. `persist.attach()` compares the full
schema and every table's record counts/row fingerprints with the restored image,
and does not write a new snapshot merely for restarting the application. Explicit
future schema changes require a separately rehearsed migration and updated pin.

Snapshot validation stages bytes in a private temporary directory, opens the file
read-only and checks integrity, foreign keys, core schema, table counts and row
fingerprints, plus byte checksums. This supports WAL-mode serialized images;
SQLite journal headers are never patched. The original source is never opened
for writing by validation.

Run isolated safety tests and the production build:

```sh
node --test tests/snapshot-validation.test.js tests/admin-startup.test.js tests/persistence-safety.test.js
npm run build
```

For all 35 application tables, point the optional integration test at an approved
frozen backup, never the live workspace database. It creates only a disposable
localhost PostgreSQL cluster and temporary application copy, boots without any
bundled SQLite file, verifies startup/restart equality and failure cases, and
checks that the source backup checksum is unchanged:

```sh
LENOG_MIGRATION_REHEARSAL_SOURCE=/absolute/path/to/verified-backup.sqlite node --test tests/production-migration.test.js
LENOG_MIGRATION_REHEARSAL_SOURCE=/absolute/path/to/verified-backup.sqlite node --test tests/production-durability.test.js
```

The durability test sends real authenticated CRUD requests against an isolated
copy, checks PostgreSQL before acknowledging the test result, kills application
processes, redeploys into fresh directories, terminates the writer session,
crashes/restarts PostgreSQL, and verifies original records/permissions/attachments
plus new audit entries. Both integration tests must actually run, without skips,
before accepting a release.

Prepare an offline migration manifest without opening any database connection:

```sh
node scripts/migrate-snapshot.js --source /absolute/path/to/frozen-backup.sqlite --output /absolute/path/to/new-plan.json
```

This tool does not provision databases. Only a later explicitly approved
`--execute` invocation can import into an already-provisioned, pinned, empty
destination. It requires the approved source checksum and a connection supplied
through an explicitly named environment variable; it never reads workspace
`DATABASE_URL` implicitly. It refuses the live workspace source, nonempty WAL,
wrong identity, nonempty destinations and checksum mismatches. The one-time
transaction reads back/validates bytes before COMMIT, then independently verifies
the committed image and emits the required runtime pins. Existing targets and
reports are never overwritten. If a connection fails during COMMIT, inspect the
target; do not blindly retry an import.

Before publishing, run the offline preflight with the candidate production
environment loaded: `npm run check:production`. It evaluates the settings as a
published deployment would (database URL shape and identity pins, forbidden
recovery/setup/override flags, `CRM_AUTH_MODE=portal` and every Portal SSO
value, deployment target) and prints only codes, never values. It opens no
database and makes no network connection. Exit code 0 means no blocking codes.

**Replit-managed production database caution.** Replit publishing generates
SQL to make the production schema match development. The workspace development
database is empty, so a Replit-managed production database holding
`crm_snapshot`/`crm_recovery_receipts` could be proposed for `DROP TABLE` on a
later publish. Prefer a dedicated external managed PostgreSQL (direct endpoint),
which Replit's publish migrations do not manage, or review every generated
publishing statement and refuse any drop.

Before manual publishing approval, reconcile historical records, export and test
an off-platform backup, verify the actual production target/receipt, and require
healthy `/api/ready`, existing-user/permission checks, record/attachment checks
and a controlled restart. A successful local test is not production verification.
Keep the existing `https://lenog-crms.replit.app/` domain and deployment binding.

Replit reference: [development and production databases](https://docs.replit.com/features/data-and-storage/development-and-production)
and [publishing database changes](https://docs.replit.com/features/data-and-storage/publish-database-changes).

`tests/persistence-safety.test.js` uses synthetic SQLite records and a disposable
PostgreSQL cluster under the OS temporary directory. It never reads inherited
database credentials. It covers rejected initialization, invalid snapshots,
restoration/backups, exact bigint versions, conflicts, outages, API readiness,
mutation acknowledgement, process restarts, shutdown failures, approved first
provisioning, recovery receipts, and refusal of unapproved/altered artifacts. PostgreSQL
`initdb`/`pg_ctl` binaries are required for these integration cases.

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

Detailed quotation records supersede legacy monthly summary records for the same
entity, Created Date year, and month. This reporting rule applies before period
filters and prevents counting both sources. Stored records remain intact; legacy
periods without detailed quotations remain available. The dashboard discloses
historical records still in scope and won quotations missing awarded amounts.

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

## Customer PO masterlist (retired)

The separate Customer PO masterlist upload was removed on 2026-11-26. It held
the same data as RFQ Awarded uploads. PO Margin Analysis now reads the sales side
from Trading Performance confirmed won quotations (latest revision of each quote;
the old monthly register is excluded). Margin reviews attach to the Trading record
ID, which survives re-uploads. Existing `customer_po_records`, `customer_po_imports`
and `customer_po_revisions` tables are left untouched and are no longer read.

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

## Trading PO Margin Analysis

The dashboard opens in **Estimated Margin (Provisional)** using the Customer and
Supplier PO records already stored in the CRM. Entity and Customer filters remain
available. **Customer PO Number** replaces Job: type in its search field, then
choose a stored number or **All Customer POs**. Choices are unique by normalized
PO number and entity; observations sharing that number are reconciled together,
not silently picked or counted twice. Filters and selections survive refreshes
while still applicable. Job and quotation references remain available for matching.

For a specific PO, eligible sales are counted once and all reliably matched
Supplier PO costs are summed. Estimated gross profit is sales minus supplier costs.
All Customer POs sums only eligible matched groups, and its weighted margin is
**total profit ÷ total sales × 100**, rather than an average of PO percentages.
The four cards, doughnut, comparison bars, review lists and exclusions update
with the filters and after PO imports or refreshes.

Provisional estimates use stored MYR amounts without requiring a new upload or
financial review. The Customer import's MYR default and whole PO amount scope
are explicit assumptions; tax, final status and cost completeness remain
unconfirmed. Supplier currency must explicitly be MYR, or have a valid reviewed
conversion. Missing amounts, non-cent source precision, unconverted currencies,
stale/held reviews, bundles/shared allocations, duplicate/revision families and
overlapping sales observations are excluded with reasons. Financial checks list
what is still needed to verify an estimate; an estimate never verifies a source.
Reviewed values use their confirmed net amounts and tax/conversion decisions.
Switch to **Verified Margin** for the existing complete, verified calculation.
Matched rows distinguish Provisional and Verified groups.

Matching uses exact normalized Customer PO, Job No. or quotation references
within the same entity. It accepts one unambiguous Customer PO destination,
checks other populated references and customer names for conflicts, and counts
each distinct supplier observation once. Multiple Supplier POs can contribute to
one sales total. An unresolved potential supplier cost blocks its related sales
group. Missing costs are unavailable, never assumed zero.

The doughnut compares eligible supplier costs with estimated gross profit.
Losses and zero sales retain their actual amounts with a neutral ring;
zero-sales margin percentage is unavailable. No eligible groups displays an
explicit empty state and dashes rather than invented zero values.

The provisional financial review lists separate final-amount, currency, tax,
active-status, whole-PO/allocation and foreign-exchange checks for every matched
group. Its filter-aware table counts affected groups and states the minimum
information needed. These counts overlap; exact source-specific reasons remain
in the existing matched and excluded lists. A review label alone cannot replace
explicit amount and active-status confirmation. Source observations and the
Verified Margin calculation are unchanged.

Reference matching alone does not resolve financial uncertainty. Provisional
results do not certify completeness of the supplier cost set. The API exposes
stored-amount estimates under `estimated`; the stricter legacy `provisional`
response and existing verified fields remain available. Confirmed imports refresh
immediately; other sessions are refreshed every 30 seconds while visible and on
window focus. No source records are rewritten by any margin view.

The dashboard above Trading Quotes retrieves stored Customer and Supplier PO
observations after either confirmed import, and refreshes every 30 seconds while
visible. Entity, customer and Customer PO filters apply to the verified comparison groups,
summary cards, sales/cost bars, source-review list and excluded observations.
The cards report eligible Customer PO sales, Supplier PO costs, estimated gross
profit (sales minus costs) and gross margin percentage. Overall percentage uses
aggregate eligible sales and costs; zero sales have no percentage. Unavailable
comparisons display dashes, while real verified zero values and losses remain valid.

Imports never imply financial verification. Editors review each observation's
active/final status, amount, source currency, identified SST, references and scope,
then preview and confirm the result. Foreign amounts require a documented MYR
exchange rate and date. MYR needs no conversion; identified included SST is
subtracted before conversion. Decimal arithmetic preserves source precision;
each reviewed net PO value is rounded once to MYR cents for reporting, as stated
in the confirmation preview. Original import observations are never rewritten.
Customer currency is not inferred from the legacy MYR default or a customer name.

Customer sales require confirmed PO totals or distinct nonoverlapping allocations
and explicit allocation of combined PO references. Each supplier observation must
have verified same-entity links based on matching PO/quote references, a verified
job, or a documented manual reference. Multiple supplier POs can contribute to one
customer group. Shared costs require MYR allocations that sum exactly to the net
supplier value, so they cannot be counted twice. Overlapping sales totals and
supplier revision/duplicate families remain excluded until explicitly resolved.
Cancelled, duplicate and superseded decisions require recorded evidence.

A customer group enters the calculation only when its related supplier costs are
resolved and its complete cost set is confirmed. New related sources invalidate
that confirmation; changes to an imported observation invalidate its review and
linked source bindings. No highest revision, latest date, exchange rate, tax basis
or allocation is guessed. Unmatched, ambiguous, unverified, stale and excluded
records are listed separately with reasons. Import-level exact duplicate skips
are shown without including their values in totals.

Reviews and append-only evidence/history persist in `trading_po_margin_reviews`
and `trading_po_margin_review_history`, separate from source PO tables. Tenders &
Trading View permits the dashboard/history; Edit permits review previews and
confirmations. Reviews are transactional, audited, source-bound, safe to retry and
reject stale or concurrent changes. The RFx and RFQ uploaders and their reporting
remain unchanged.

Run `npm test` for calculations, matching, currencies/SST, allocations, duplicates,
permissions, source preservation and full server-restart persistence. The optional
`scripts/test-trading-po-margin-browser.js` uses both supplied Excel files and an
isolated database for imports, manual verification, chart/cards, filters,
automatic refresh, source-change exclusion and reconfirmation. The Customer PO
uploader's existing two-decimal validation still flags workbook rows 61 and 115;
they are not silently rounded or included. `PLAYWRIGHT_MODULE` and `CHROMIUM_PATH`
can select external browser-test installations.

## Equipment Management

The **Equipment Management** sidebar section contains only **Machinery &
Equipment Rental Rate** between Delivery and Analytics. It uses the existing
Equipment Management View/Edit permission. Ordinary users have no access
by default; administrators can assign View or Edit. Existing permission defaults
for other modules are preserved.

### Machinery & Equipment Rental Rate imports

Editors can select or drag-and-drop an updated `.xlsx` workbook directly into the
CRM, validate it, review the preview, then confirm saving. The preferred worksheet
is `Equipment Rental Cost Header`, with No., Supplier Name, Equipment Description,
UOM, Mob & Demob (RM), Daily Rental (RM), Weekly Rental (RM), and Monthly Rental (RM).
The longer rate headings in the supplied template are also accepted. A populated
second worksheet takes precedence. If it is empty, the existing `Equipment`
worksheet remains supported, with No., Description, UOM, Quantity and Total headers
followed by five Cost (RM)/Supplier pairs. Header positions are detected, and all four
charge types in the reference workbook are recognized: mobilisation/demobilisation,
daily (24 hrs/day), weekly (7 days/week), and monthly (30 days/month).
Workbooks may be at most 10 MB compressed and 40 MB expanded; each imported sheet
may contain at most 5,000 rows and 100 columns.

The table displays one supplier/equipment/UOM row with the four rates, projecting
existing versioned quotations without migrating or deleting records. Editors can
use **+ Add Equipment**, then **Save** or **Cancel**. **Edit** opens the same form
for rate changes; supplier, equipment and UOM remain read-only identity fields on
existing records. Adding an existing normalized identity updates its rates instead
of duplicating it. Manual saves and imports use the same three tables and quotation
keys. Blank manual prices explicitly mean not quoted; blank import prices retain
existing prices. Manual changes are atomic, validated server-side and attributed
to the authenticated user in version history and the activity log. Stale edits and
previews are rejected. Unchanged saves add no revisions. Manual change batches are
retained in the import table with sourceType=manual and an empty workbook blob;
the downloadable workbook list contains Excel imports only.

The directory supports text search combined with supplier, charge-type and
availability filters. Supplier filters select supplier rows; charge-type filters
select the period used for availability. Lowest available rates are calculated
for each equipment/UOM/period across all suppliers and marked in the table,
including ties. Filters remain selected on refresh;
they never change the saved rates or the lowest-price calculation.
Saves refresh the table immediately; active views also synchronize on focus and
every 30 seconds.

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
version history. Edit is required for manual creation, editing, preview, cancel and confirm. Previews expire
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
manual Save/Cancel and editing, both Excel layouts, drag-and-drop, confirmation,
validation, search, repeat uploads, actor-attributed price history,
combined filters, reload persistence, viewer permissions and the absence of the
removed Cost Register. `tests/equipment-rates-runtime.test.js` runs the complete CRM in two
successive server processes against a temporary database copy, verifies that
price changes and historical revisions survive restart, and compares unrelated
CRM tables and user permissions before and after. The source database is read
only for a consistent SQLite backup; test prices are confined to that copy.

## Admin module (Access + Activities Log)

**Sign-in.** Everyone signs in with their work email, which must be on the
access list. The very first person to open a fresh install is asked for their
name and email only when `CRM_ALLOW_INITIAL_SETUP=1` explicitly authorizes a
first-time non-production setup. Production setup is disabled.

**Admin → Access.** Add users (name + work email). Each module (Clients,
Contacts, Opportunities, Proposals, Tenders & Trading, Client Visits, Admin)
has two boxes per person: **View** (module shows in the menu and its data is
sent to the browser) and **Edit** (may also add/edit/delete/import; ticking
Edit ticks View). Without View the module is hidden and the server withholds
its data; without Edit its buttons are hidden and the server rejects writes
(403). Admin View = can see Access and the log; Admin Edit = can change users.
Untick "Active" to suspend someone. At least one active Admin-Edit user is
always kept. `ADMIN_EMAILS` is used only for an explicitly authorized first-time
non-production setup with an empty users table. Routine startup never creates,
reactivates or changes existing administrators, permissions or timestamps.

**Admin → Activities Log.** Every change is recorded server-side: who, when,
module, and what changed (added/edited/deleted record, with field-level
before → after values), plus sign-ins and access changes. Filter by user,
module, action, date or text; export to CSV.

**LENOG Portal OIDC (in use).** The Portal (LOS) is the OIDC provider; the
verified contract is `docs/crm-sso-contract.md`. Production Secrets:
`SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_REDIRECT_URI`
(`https://lenog-crms.replit.app/api/auth/lenog/callback`), `SSO_PORTAL_URL`,
plus `SESSION_SECRET`. Setting `SSO_ISSUER` implies Portal-only sign-in. The
Portal card opens `/api/auth/lenog/login`; `portal-oidc.js` handles code +
PKCE, state, nonce, `iss`, ES256/JWKS and `sub`-first account linking.

**Replit workspace preview.** The Portal only returns people to the registered
callback, which is the published CRM, so Portal sign-in cannot finish in the
preview. There the CRM shows its own sign-in page instead (`dev-login.js`,
`/api/auth/dev/login`): enter the preview code and, optionally, the email of an
existing active account (empty means the first administrator). The code is the
`DEV_LOGIN_CODE` Secret (8 characters or more); without it, a new code is
printed in the Start CRM console at every start. It is off whenever
`REPLIT_DEPLOYMENT` or `CRM_PERSIST=1` is set, `NODE_ENV=production`, or
`REPLIT_DEV_DOMAIN` is missing, so the published CRM has Portal sign-in only.

**LENOG Portal single sign-on.** `portal-sso.js` verifies a short-lived JWT
launch token signed by the LENOG Portal and links it to the **existing** CRM
account with the same normalized email. SSO never creates, merges or edits
accounts, permissions or tables (the production snapshot pins the schema hash).
The CRM then issues its own HMAC-signed `lenog_crm_session` cookie (HttpOnly,
Secure, SameSite=Lax, fixed lifetime). Every request re-reads the account, so
disabling a user in Admin → Access takes effect immediately.

| `CRM_AUTH_MODE` | Behaviour |
| --- | --- |
| `legacy` (default/unset) | Unchanged: email allowlist + `X-User-Email`. SSO routes return 404. |
| `hybrid` | Portal sessions accepted; the legacy email sign-in still works (transition/testing only — the header is still trusted). |
| `portal` | Portal SSO only. A bare `X-User-Email` header, email-only sign-in and first-time setup are rejected; a header that differs from the session is rejected. |

Configuration (secrets via Replit Secrets, never committed):

| Variable | Required | Meaning |
| --- | --- | --- |
| `CRM_PORTAL_ISSUER` | yes | Exact `iss` claim the Portal signs. |
| `CRM_PORTAL_AUDIENCE` | yes | Exact `aud` value identifying this CRM. |
| `CRM_PORTAL_JWT_ALG` | yes | `HS256`, `RS256` or `ES256`. Fixed here; the token header cannot change it. |
| `CRM_PORTAL_JWT_SECRET` | HS256 | Shared signing secret, ≥32 bytes. |
| `CRM_PORTAL_JWT_PUBLIC_KEY` | RS256/ES256 | Portal public key (PEM; `\n` escapes allowed). |
| `CRM_SESSION_SECRET` | yes | CRM session signing secret, ≥32 bytes, unique to the CRM. |
| `CRM_PORTAL_URL` | yes | Portal home (Back to Portal link). HTTPS. |
| `CRM_PORTAL_LOGIN_URL` / `CRM_PORTAL_LOGOUT_URL` | no | Default to `CRM_PORTAL_URL`. |
| `CRM_PORTAL_NAME` | no | Display name (default `LENOG Portal`). |
| `CRM_PORTAL_EMAIL_CLAIM` | no | Claim holding the email (default `email`). |
| `CRM_PORTAL_TOKEN_MAX_AGE_SECONDS` | no | Max launch-token lifetime, 30–900 (default 300). |
| `CRM_SESSION_TTL_SECONDS` | no | CRM session lifetime, 300–86400 (default 28800 = 8 h). |

Launch contract: the Portal sends the user to
`POST /api/auth/portal/launch` (form field `token`), optionally with a
same-origin relative `return_to`. Tokens in URLs are refused (`GET` → 405)
unless `CRM_PORTAL_ALLOW_GET_LAUNCH=1` is explicitly set. Required claims: `iss`, `aud`, `exp`, `iat`, `jti` (single use),
and the email claim; `nbf` and `sub` are honoured if present and
`email_verified:false` is rejected. Unknown or disabled accounts get 403 with a
Back to Portal link. Expired/revoked sessions return 401 with
`code: CRM_SESSION_EXPIRED|CRM_SESSION_REVOKED` and `loginUrl`; the page returns
to the Portal sign-in screen. Logout revokes the session and redirects to the
Portal logout URL. Spent launch-token ids and revoked sessions are stored as
SHA-256 hashes under the reserved `kv_store` key `lenog_crm_auth_security`
(no schema change), pruned at expiry, so they are part of the durable
PostgreSQL snapshot and survive restarts and redeploys. The production
single-writer lease means a second instance never serves traffic, so no
separate shared cache is needed. That key is never sent to browsers and
`/api/store` refuses to change it. Cookie-authenticated writes from another `Origin` are
rejected. Misconfiguration fails closed (logged as `auth-configuration`
problem codes) and never falls back to legacy sign-in in `portal` mode.
`tests/portal-sso.test.js` covers verification, sessions, routing, browser
flow and database preservation.

## New user tutorial

Anyone signed in can press **Tutorial** in the top bar (beside Home) to take hands on lessons on the real screens with dummy data. A one time "New to CRMS?" card offers the first lesson. Eight lessons: CRMS Basics; Clients and contacts; Opportunities and proposals; Tenders, activities and client visits; Equipment rates, BOM, inquiries and SWEC codes; Trading performance and PO margin; Supplier PO, customer PO and sourcing; Management reports. Every step waits until the learner does it right; three wrong tries show the answer. English and Bahasa Melayu.

Nothing in a lesson is saved. Three layers, each enough on its own:

1. `public/tutorial/sandbox.js` (first script on the page) answers every `/api` call in the browser from dummy data while a lesson runs; the CRM's localStorage copies stay in memory.
2. The lesson tab carries the `crms_tutorial` cookie.
3. `tutorial.js` refuses any write that carries that cookie (403 `CRM_TUTORIAL_ACTIVE`), so a second tab cannot save while a lesson is open.

The only thing stored is lesson completion, per user, in the reserved `kv_store` key `lenog_crm_tutorial_progress` (no new table, so the pinned production schema is unchanged; never sent to browsers).

Files: `public/tutorial/` (sandbox, step engine, styles, `lessons/`), `fixtures.js` (hand written DEMO collections) and `fixtures-captured.js` (module screens recorded from the real server code). After changing a module screen or its API, rerun the recording and the lesson test:

```bash
node scripts/tutorial-capture.js            # rewrites public/tutorial/fixtures-captured.js and the demo workbook
node --test tests/tutorial-lessons.test.js  # plays every lesson in Chromium; skipped without playwright-core
```

The lesson test needs `playwright-core` and Chromium (`CHROMIUM_PATH`). `TUTORIAL_SHOTS=<folder>` saves a screenshot of every step.

## Project layout

```
server.js            backend (API + static hosting + document store)
admin.js             Admin module: sign-in, access rights, activities log
portal-sso.js        LENOG Portal SSO: launch-token verification, CRM sessions
portal-oidc.js       LENOG Portal (LOS) OIDC client: code + PKCE, ES256/JWKS
public/index.html    the CRM UI (generated from the branded HTML)
package.json         deps: express, better-sqlite3
.replit              Replit run config
crm.db               SQLite data (created at runtime; safe to delete to reseed)
```

> The original source UI (`LENOG_Group_CRM_Branded_37_10.html`) is kept at the
> repo root for reference. The served copy is `public/index.html`; regenerate it
> from the source if you change the branded file.

### Supplier PO Performance (Analytics)

Analytics navigation is ordered Trading Performance, Tender Performance, Supplier
PO Performance, Customer PO Performance, Sourcing & Quotation Performance, then
Reports. Supplier PO Performance retains the existing CRM
visual design and Tenders & Trading view/edit permissions. It owns a separate
monitoring dashboard, Excel upload workflow, APIs and reporting model.

Only the Supplier PO Monitoring Excel masterlist populates this dashboard. Drop
an .xlsx workbook (maximum 10 MB) containing the exact `PO Monitoring Report`
worksheet, with up to 10,000 data rows and 100 columns. Clear standard headers,
explicit delivery states and dates are recognized on the first drop. For the
standard workbook without an entity column, select LSB, LSK or SP in the dropdown
beside the upload box. Valid records import and refresh the existing KPI cards, donut,
Procurement PIC chart and table immediately, without a mapping/verification form.
Filters, search and pagination remain available.

Reusable rules persist in `po_monitoring_formats`, including their source
headers/context, mappings, date format, status meanings and entity rules. Standard
recognition is recorded separately from human clarification; recognizing a date
column does not verify a delivery commitment. Earlier monitoring imports with
saved verification evidence can still supply their already-confirmed rules.
No rules are inferred from financial workbooks. `Supplier PO Date` maps to PO
Date and `Expected Date` maps to expected delivery date. Existing verified delivery
meanings are reused across compatible standard header variants.

Selected entities are saved per user and workbook format in
`po_monitoring_entity_preferences`. Reloading restores the last choice; a format
can recall its own entity even after another format was used. Explicitly changing
the dropdown overrides that remembered choice for this upload. Selecting another
entity reuses compatible mappings and creates or updates only that entity’s POs.
Dropping a file before selecting an entity waits beside the upload control,
without opening the rules form. Entity choices are saved only on successful
imports or recognized duplicates.

If essential column meanings or the source entity are unclear, the uploader asks
only for that clarification. Known controls remain hidden and the answer is
remembered. Critical identity issues (missing/invalid PO references, repeated PO
identities, unverified entities, or conflicting saved supplier/customer identities)
block only the affected rows. Other rows import immediately. Rejected row numbers
and reasons remain visible beside the upload and in the retained import source.
The browser uses `/api/supplier-po-performance/upload` and
`/api/supplier-po-performance/review`; inspect/preview/import remain compatible.

Incomplete rows import with searchable review flags. Missing Procurement PIC is
`Unassigned`; missing PO dates display blank. Missing supplier/customer values
retain saved names where available. Unknown delivery meanings display `Unknown`
without guessing. Invalid or ambiguous dates remain blank or retain saved dates,
with the original source cells kept in history. Date columns may be absent.
Conflicting uploads cannot overwrite verified PO or expected delivery dates:
the saved date is retained and the row is flagged for review. Overdue uses the
valid Expected Date currently stored in the monitoring masterlist, regardless of
its verification flags; original source cells and review flags remain unchanged.
Automatically reading a date does not verify its delivery commitment. Formula
cells still require verified pasted values before the workbook can be read.

Repeated workbook contents are recognized through their source values and
applicable rules. A repeated import does not append another import/history batch
or replay older statuses over newer updates. Earlier manual import evidence is
also recognized without rewriting that history. All changed imports keep previous
record versions and source cells. An unchanged upload refreshes the dashboard
without creating redundant records or batches.

Monitoring records, imports and revision history are stored independently in
`po_monitoring_records`, `po_monitoring_imports` and `po_monitoring_revisions`.
These tables contain delivery data and source evidence, with no financial foreign
keys or dependencies. The module never reads or writes the financial Supplier PO
Masterlist, Customer PO masterlist, financial imports or margin reviews. It never
uses either financial uploader and emits only its own
`crm-po-monitoring-imported` browser event. Financial edits cannot invalidate a
monitoring preview or change monitoring reports. Existing financial modules and
calculations are unchanged. No financial records are copied into monitoring.

The delivery donut splits Outstanding POs into **Outstanding within time frame**
(Expected Date today or later), **Outstanding past time frame** (1–30 days late)
and **Critical** (more than 30 days late), using the dashboard's UTC date. Outstanding
POs without a valid Expected Date appear as a separate slice only when present.
Selecting one of these legend items filters the records table to those POs.

KPIs, the delivery donut, Procurement PIC comparison and searchable, paginated
records share Entity, Procurement PIC, Supplier, Customer, Delivery State and
inclusive PO Date filters. Supplier fulfilment is shown through the Supplier
filter, delivery counts and PO details. Overdue displays **Yes** when Expected Date
is strictly before the current UTC date and Delivery State is Outstanding or
Partially Delivered. A valid date with a known state otherwise displays **No**;
a missing/invalid Expected Date or unknown Delivery State displays **Unknown**.
The Overdue POs KPI counts distinct entity/PO identities marked Yes across the
filtered selection, including all table pages. Unknown rows do not hide known
overdue counts. Outstanding and Overdue remain separate calculations. Fully
Delivered POs cannot be overdue. Approval
Date is never used as PO Date or an expected date; PO Date filters exclude undated
POs.

Preview tokens expire after 15 minutes and belong to the uploader. Commit runs
atomically, checks monitoring revisions, prevents duplicate identities through a
unique constraint, retains source cells/mappings/evidence and previous versions,
and supports idempotent retries. Independent audit endpoints are
`/api/supplier-po-performance/imports`, `/imports/:id/source` and
`/records/:id/history` under the same API prefix, all with existing view access.

The requested `Supplier PO_monitoring_20261019094339.xlsx` was not present during
implementation. Its exact headers, status vocabulary, expected-date semantics,
entity mapping and whole-PO versus line-item scope require verification against
the actual workbook before importing. Monitoring starts empty until that upload.

Validation: `npm test`. Optional isolated browser coverage:
`PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_PATH=/path/to/chromium node scripts/test-supplier-po-performance-browser.js`.

Development verification (19 October 2026): isolated tests cover saved format
rules, automatic add/update flows, repeated and historical workbook replay,
retained dates, compatible rule extensions, source evidence, reload/persistence,
entity columns and ambiguous fixed entities, changed formats, unknown statuses,
ambiguous/invalid dates, required fields, duplicate identities, atomic rollback,
permissions and preservation of financial records/margin output. Chromium browser
coverage exercises the complete drag/drop-to-dashboard flow after one review,
file selection, changed-format/status review, cancellation, duplicate detection,
KPI/chart agreement, PIC and other filters, search, pagination, error recovery and
phone layouts. All tests import into isolated databases. No live monitoring
import or publication has been performed.
Current validation includes first-drop automatic recognition, targeted-only
clarifications, rule reuse, optional date columns, Yes/No/Unknown overdue values and filtered numeric overdue totals
and preservation of previously verified dates. The complete drag/drop-to-dashboard
workflow is exercised in Chromium; live CRM records are never used for test imports.
Verification covers the actual seven header labels, verified status reuse,
per-format/per-user entity choices, entity switching, optional-date mapping
upgrades, duplicate prevention and full dashboard refresh in Chromium. The development backend was safely reloaded.
All regression imports use isolated databases; live CRM records and financial
uploader/margin code are preserved.
The entity-dropdown update passed all 111 automated tests and the complete
Chromium workflow, including verified seven-column imports without a rules form,
entity switching, remembered choices after reload, duplicate prevention and
dashboard refresh. The development backend was safely reloaded. Public-page
checks confirmed the adjacent LSB/LSK/SP dropdown and local waiting behavior when
no entity is selected. No diagnostic records were saved, and all existing rows
across the 21 pre-existing tables remained unchanged. Nothing was published.

Production workbook acceptance remains pending: the actual
`Supplier PO_monitoring_20261019094339.xlsx` is still absent from the accessible
workspace. Its columns, PIC names, status vocabulary, expected-date evidence and
entity mappings have not been pre-verified or inferred from financial workbooks.
A clear standard workbook imports automatically on its first drop. Only essential
ambiguities require clarification; the actual production workbook has not been
pre-verified using synthetic fixtures.

### Customer PO Performance (Analytics)

**Customer PO Performance** uses the same dashboard components, filters, cards,
donut, stacked bars, pagination, KPI drill-down, and responsive shell. Its
read-only `GET /api/customer-po-performance` endpoint reads the existing
`customer_po_records` masterlist; it creates no tables or copies and does not
read Supplier PO monitoring data. Both new Analytics views use the existing
Tenders & Trading View permission and the CRM's `nav(view)` routing convention:
`customer-po-performance` and `sourcing-quotation-performance`.

The Customer dashboard filters by All Entities/LSB/LSK/SP, PO year, PIC, client,
category, value coverage, PO Date range, and search. Cards show distinct PO
reference groups, recorded MYR award value, average recorded value, customers,
and records needing review. Charts show entity distribution, top customers by
recorded value, monthly recorded values, and category distribution. Values are
provisional source award amounts, not verified revenue. Repeated and combined
PO references are excluded from value totals; missing, invalid, conflicting, or
non-MYR amounts are not silently replaced with quotation amounts. Combined
references remain one reference group, and missing or placeholder PO references
are excluded from counts. Date filters use PO Date, never quote-created dates.
Changes in the existing masterlist appear on navigation, Refresh data, focus,
or the existing Customer PO import event. Supplier PO Performance is unchanged.

### Sourcing & Quotation Performance (Analytics)

**Sourcing & Quotation Performance** is a reserved page with the existing layout
and a "Module under development" message. It has no charts, KPIs, sample data,
or analytics requests. Verification runs against isolated records with
`node --test tests/customer-po-performance.test.js` and
`PLAYWRIGHT_MODULE=/path/to/playwright-core node scripts/test-customer-po-performance-browser.js`.

## Database Management — BAPTEEC BOM Summary

The sidebar and permission display name is now **Database Management**. Its stored permission key remains `equipment`; existing users retain exactly the same View/Edit access. Machinery & Equipment Rental Rate remains under this section with its existing routes and data unchanged. BOM records are shared across all entities and stored on the server, not in browser storage.

Open **Database Management → BAPTEEC BOM Summary**, drop an `.xlsx` file (up to 10 MB). Valid workbooks import automatically after validation when there are no manual-change conflicts, and the dashboard refreshes immediately. Invalid rows block saving and show row-specific errors. The result shows added, updated, skipped (unchanged plus duplicates), and rejected counts. A transient save failure retains a **Retry import** button using the same retry-safe token. The reference workbook is `bapteec-bom-reference/BOM Summary 13.08.26.xlsx`: worksheet `BOM`, headers on row 3, data from row 4. Its 936 records contain 55 unique serial numbers, 9 drawings, 18 materials, and 21 component names. Automated tests use temporary database copies. The reference workbook has also been imported through the actual Replit Dev App upload box and uploaded again to verify duplicate prevention; the development masterlist contains 936 items and retains both import-history entries. Startup does not automatically seed or replace your masterlist.

- Expected headers: No., Serial No., Drawing No., TAG No., Model No., Part Name, Part No., Materials, Remark.
- Matching key: Serial No. + Drawing No. + Model No. + Part Name + Part No. Case and whitespace are normalized; punctuation is preserved. No. is a display value. TAG No. and Remark may be blank. Serial, Drawing, Model, Part Name, Part No., and Materials are required.
- A matching Excel record updates No., TAG, Materials, or Remark and retains prior versions. If the item has manual revisions and the workbook differs, import pauses for a side-by-side conflict review. Choose **Keep manual changes** (the default) or **Replace with Excel values** for each conflict, then choose **Import with selected choices**. Cancel saves nothing from that workbook; unreviewed conflicts are also blocked by the API. Blank optional values can clear those fields, with the previous values retained in revision history. An identity-field change creates a separate record; omitted records remain untouched.
- Exact duplicate components within a workbook are skipped (ignoring No.); conflicting duplicates block the entire import. Reimporting unchanged records adds no component copies or revisions and retains an import-history entry.
- Previews expire after 15 minutes, belong to their uploader, and cannot be confirmed if another import changed records in the meantime. Confirmations are transactional and retry-safe. Formula/error cells, missing headers, invalid required fields, oversized text, and sheets with more than 20,000 rows are rejected before saving.
- Import history retains the uploader, timestamp, counts, and original workbook download. Each changed component has a revision history with its source import and row. The additive `bapteec_bom_records`, `bapteec_bom_imports`, and `bapteec_bom_revisions` tables do not modify rental or PO tables.

The four dashboard metrics and component distribution chart follow the current search and filters. Records support all-field search, six quick filters (including blank TAG), and 50-row pagination. Active shared views refresh every 30 seconds and on window focus; **Refresh** is also available.

Validation: `npm test` includes the real-workbook import/update/preservation tests. Optional browser workflow: `PLAYWRIGHT_MODULE=/path/to/playwright CHROMIUM_PATH=/path/to/chromium node scripts/test-bapteec-bom-browser.js`. This uses a temporary copy of the CRM database and never imports test rows into the working masterlist. No publishing step is part of this change.

### Manual BOM Add and Edit

Users with Database Management Edit permission can choose **+ Add BOM Item** above the records table or **Edit** beside any record. Both use a form with the same nine workbook fields and Save/Cancel buttons. Serial, Drawing, Model, Part Name, Part No., and Materials are required; No., TAG and Remark may be blank. View-only users have no Add/Edit controls, and the server rejects their write requests.

Manual records and workbook records share the existing database and five-field matching key. Adding a duplicate or editing an identity into another item's key is rejected. Editing identity fields updates that item's identity and preserves the prior version; a later workbook using the old identity is a separate item under the matching rules. Omitted records remain preserved. Save checks the form's original version to reject stale edits, records the author and timestamp in revision/activity history, and refreshes the KPI cards, chart, filter options, and searched records. The saved row is revealed on its table page when it matches the active search and filters. Cancel creates no data changes. Manual change events have no workbook attachment and appear in component revision history; Excel import history retains its original workbook-only meaning.

Manual revisions continue to trigger conflict review for differing future Excel values, even after a prior conflict has been explicitly resolved. Import previews also become stale if a record changes during review. Normal conflict-free Excel uploads still import automatically. Manual browser checks run in the disposable database used by `scripts/test-bapteec-bom-browser.js`, covering Add/Edit/Cancel, duplicates, author history, View permissions, dashboard/filter updates, and Excel conflict Cancel/Keep/Replace paths.

### SWEC Code (Database Management)

**Database Management → SWEC Code** contains two sections: a status chart and a
register with Supplier Code, Entity, Service, MOO, Application Status, Valid Until, and
Action (SWEC Code Status). Clicking any row, or pressing Enter/Space on its
supplier-code button, expands the manufacturer/supplier, requirements, application
date, remarks, original workbook action, and source-row details. Search includes
the expanded fields; chart buttons, the status selector, and the MOO selector filter the register.
The Entity selector between Search and MOO defaults to **All Entities**, with
**LSB**, **LSK**, and **SP** options. It combines with search, MOO, and status;
assigned entities use the CRM's existing entity badges.
The MOO selector lists saved values plus Not provided for blank entries, combines
with search and status, and retains its selection on refresh. Clear filters resets
all four controls. Entity selection also remains selected on refresh.
The chart summarizes the selected entity, independently of search, MOO, and status.
All Entities includes unassigned records. Records paginate at 50 rows.

The reference is `sample/LENOG SDN BHD -SWEC Application & Renewal (29.10.2026).xlsx`,
worksheet `LENOG -SWEC Details (MOO)`. Its 228 service entries include 223 supplier
codes and five entries without a code. The second worksheet repeats the same
services without MOO values and is not imported again. Formula dates use their
saved Excel results. Blank formatted rows are excluded; notes in the extra
unlabelled column are preserved. `swec-reference/records.json` is the extracted
reference, checked against the workbook by the tests. It is used only as a test
fixture; startup does not seed `swec_code_records`.

### Multi-entity SWEC data (PLMS Masterlist migration)

`swec-reference/SWEC-Masterlist-LSB-LSK-SP.xlsx` is the user's SWEC Masterlist
workbook. `swec-registry.js` reads the **Full PLMS List** tab (1,136 codes, 1,880
Code + MOO rows) and the **LSB / LSK / SP** tabs (approved Code + MOO per company,
licence expiry in D3). The **All Entities** tab is a formula view and is not imported.
The data is stored in `swec_master` (Code), `swec_moo` (Code + MOO),
`swec_licences` (one expiry per company) and `swec_registrations`
(unique Company + Code + MOO; status Active / Not Active / Pending / Rejected).

Agreed merge rules for the existing 228 CRM entries (all LSB): entries on the LSB
tab become Active and keep their CRM details; the workbook's MOO wins (21121100P is
Dealer); the other 22 (including the 5 without a code) become Not Active; LSB tab
rows without a MOO are skipped and listed. Each migrated entry gets a Migration
Remark: "Active SWEC – on LSB tab" (206), "Not Active – not on LSB tab" (22), or
"New – from LSB tab" (24241400S). Existing remarks are kept.

Editors see **SWEC Masterlist migration – review** on the SWEC Code page
(`GET /api/swec-code/migration`, Excel at `/migration/report.xlsx`). Nothing is
saved until they tick the approval and press **Load into CRM**
(`POST /migration/apply` with the report hash). Loading is one transaction,
`INSERT OR IGNORE` only, so a reload changes nothing. `swec_code_records` is never
modified; **Switch back to the original SWEC list** (`POST /migration/source`)
is the rollback. After loading, the page, Create/Update and the Excel import use
the new tables, and duplicates are checked on Entity + Code + MOO.
Tests: `node --test tests/swec-registry.test.js`. Users with Database Management Edit permission can use **+ Create SWEC Code**
or the **Update SWEC Code** button in each row. The form saves the main fields
and expanded application details; Supplier Code, Entity, and Service are required for new
entries. Existing reference entries without a supplier code can still be updated.
Supplier codes must be unique (ignoring case and surrounding spaces). Cancel
discards changes. Updates check a record version to prevent overwriting a newer
save by another user. Saving refreshes the chart and shows the saved row expanded.
An idempotent startup migration adds a nullable `entity` column to
`swec_code_records`, constrained to `lsb`, `lsk`, or `sp`, without rewriting existing
JSON documents. Existing records and reference imports remain **Unassigned**
until manually assigned; no entity is inferred from the workbook filename.
Unassigned records can still be updated without an assignment, while new records
require an entity. Assignments are saved by the API to SQLite and included in
the published app's durable database snapshot.

The **Import SWEC Code Data** card is at the bottom of the page, below the
register and pagination. It accepts `.xlsx`, `.xls`, and `.csv` through the
existing Excel reader (up to 10 MB and 5,000 data rows). **Download Excel Template**
provides Supplier Code, Entity, Service, MOO, Application Status, Valid Until,
and Remarks, with Entity validation for LSB, LSK, and SP. Remarks maps to
Application Remarks. Dates accept Excel dates, YYYY-MM-DD, or DD/MM/YYYY.
For workbooks with multiple worksheets, select the sheet to preview.

Selecting a file only validates and previews it. Invalid rows are highlighted
and excluded from saving. Duplicate identity follows the register's Supplier
Code rule, ignoring case: **Skip Existing** is the default; **Update Existing**
requires explicit selection and changes only columns provided in the file.
Repeated codes within a file are skipped after the first valid row. Confirming
requires checking the review box and clicking **Confirm Import**; **Cancel Import**
discards the preview without changing registrations. Results show Created,
Updated, Skipped, and Failed, with a downloadable CSV error report for invalid
rows. Imported rows use `swec_code_records` and refresh the existing register,
filters, and entity status cards. Validity updates use the existing renewal
history and audit log behavior.

The import API uses the existing equipment permissions: template download is
View; `/api/swec-code/import/preview`, `/confirm`, and cancellation are Edit.
Previews and import receipts are kept in `swec_code_imports` in the same database,
so confirmation and retries work after a restart or across deployment instances.
Previews expire after 30 minutes. A change to any SWEC registration after preview
blocks confirmation until the user previews again; replaying a completed
confirmation returns its receipt without repeating writes. No existing SWEC
registration is changed by setup. Import verification uses isolated databases:
`node --test tests/swec-code-import.test.js` and
`PLAYWRIGHT_MODULE=/path/to/playwright-core node scripts/test-swec-code-import-browser.js`.

Changing any existing Validity Date (including adding or clearing a date) records
the save date in Malaysia time as **Latest Renewal Date** in the expanded details.
Other edits and unchanged saves preserve that date; creation and reference loading
do not invent a renewal. Earlier validity changes, their dates and authors are
retained on the record. All create/update operations are recorded in Activities
Log. Periodic refresh pauses while the form is open.

Status uses calendar days in Malaysia time: **Valid** above 30 days,
**Expiring Soon** at 5–30 days, **At Risk** at 1–4 days, and **Expired** at
zero days or overdue. Missing validity dates have a separate **Pending Submission**
status with the helper text **SWEC Code submission pending**. Workbook Action
formulas are retained only as source details; the visible status follows these rules. The 29 October 2026 reference has 206 Valid entries
and 22 without validity dates. The active view refreshes every 30 seconds.

`GET /api/swec-code` requires the existing Database Management (`equipment`) View
permission. `POST /api/swec-code/records` and `PUT /api/swec-code/records/:id` require
Edit permission; renewal dates and authors are assigned by the server. Implementation: `swec-code.js`, `public/swec-code-model.js`,
`public/swec-code-ui.js`, and `public/swec-code.css`. `npm test` covers thresholds,
Malaysia midnight, source fidelity, permissions and startup preservation. Browser
verification uses an isolated database:
`PLAYWRIGHT_MODULE=/path/to/playwright-core node scripts/test-swec-code-browser.js`.

### BAPTEEC Inquiry (Database Management)

**BAPTEEC Inquiry**, below BAPTEEC BOM, uses the existing Database Management
View/Edit permissions. Excel and manual Add/Edit share the dedicated
`bapteec_inquiry_*` tables; no other module's data or permission definition is
changed. Restart the local backend after installing the new route registration.

Drop an `.xlsx` file of at most 10 MB with the **BAPTEEC Listing** worksheet and
headers on **row 9**. The importer recognizes these eight columns by header,
regardless of order or yellow formatting: Enquiry Number, Material No, Item Name,
Item Part / Name, Model Number, Part Number, Cost, Price Submitted. Other columns
and worksheets are ignored. Enquiry Number and Item Name are required. Other
fields may be blank, including unknown pricing; zero remains a known amount.
Prices must be nonnegative plain values with at most two decimal places. Selected
formula/error cells are rejected. Invalid rows prevent the batch from saving.

Items match by the six text fields, normalized for case and whitespace. Different
parts under the same enquiry remain separate items. Exact duplicate rows are
skipped; competing values for the same identity require an explicit source-row
choice. The reference has 182 populated rows, 169 item identities, nine exact
repeats and four identities with competing prices. It is used in isolated tests;
those four source choices are never silently inferred. Excel identity changes add
items; use Edit to correct a saved identity. Previous manual identities remain
aliases so older workbooks cannot bypass manual-change protection.

Safe imports update automatically. Any differing manually maintained item opens
a comparison with **Keep saved values** as the default; replacement requires an
explicit choice. Omitted items remain saved. All item versions retain the author,
time, eight values and Excel row or manual source. Import history retains the
selected eight-field source snapshots and choices. Preview ownership, expiry,
optimistic concurrency and transactional audit logging protect writes.

Search, the five field filters, KPI counts, chart and paginated records update
together. Items with Pricing means both amounts are present, including zero.
Financial comparisons remain unavailable until an editor confirms one currency,
amount basis and matching tax basis for all current records. RM workbook
formatting alone is not confirmation. With whole item-line totals, Estimated
Price–Cost Spread sums submitted price minus cost only for fully priced items;
incomplete items are reported as excluded. This is an estimate, not realized
profit. Per-unit prices can be charted individually but are never summed into
financial totals without quantities. The chart shows up to 50 fully priced items
from the current filters. Any changed item requires basis confirmation again;
duplicate uploads and no-change saves retain it. Confirmations are audited.

The Inquiry workspace follows the BOM design with Overview cards, Pricing Insights,
an Inquiry Register and a row-click Record Details drawer. Statuses are derived
from existing values: missing both amounts is **Incomplete**; missing only Cost
is **Pending Cost**; missing only Submitted Price is **Pending Submitted Price**.
Items with both amounts are **Basis Unconfirmed** until the current financial
basis is confirmed, then **Complete**. No status field is persisted and zero is
valid pricing. Pricing completion is amount coverage, independently of basis.

Cards, the status donut legend and the top-six inquiry bars filter the register.
The existing five field filters and search compose with Pricing Status; active
chips remove individual filters. Sorting supports original order, Inquiry Number,
Item Name, pricing attention and recent updates. Existing columns, pagination,
Add/Edit, protected imports and History remain available. Submitted Value, Cost
and Estimated Price–Cost Spread cover fully priced items on a confirmed line-total
basis only. Per-unit data supports item comparisons without totals.

The drawer supports mouse or Enter/Space row selection, Escape/Close, the existing
Edit form and revision History, including real authors, timestamps and expandable
version snapshots. The read API additionally exposes existing `createdAt` and
`updatedAt` metadata; no schema migration is required. Inquiry has no stored
remarks field, and the drawer states that rather than inventing remarks. The
collection remains shared across entities; no artificial entity or inquiry-date
fields are introduced. Browsing, filtering, sorting and opening details are read-only.

`tests/bapteec-inquiry-workspace.test.js` covers derived statuses, blank/zero
amounts, filter composition, sorting and financial gating. The expanded browser
workflow checks clickable visuals, chips, the keyboard-accessible drawer,
Edit/History, per-unit restrictions, mobile layout and existing import protections.
`tests/bapteec-inquiry-runtime.test.js` verifies the actual `start.js` deployment
entry point across process restarts with an isolated database and production
persistence disabled. Live Replit publication still requires the hosting controls.

Implementation: `bapteec-inquiry.js`, `public/bapteec-inquiry-model.js`,
`public/bapteec-inquiry-ui.js`, `public/bapteec-inquiry.css`. `npm test` covers the
reference workbook, imports, Add/Edit, duplicate prevention, history, conflicts,
permissions, rollback, amount precision and financial gating. For the browser
workflow, run `PLAYWRIGHT_MODULE=/path/to/playwright-core node
scripts/test-bapteec-inquiry-browser.js`; `CHROMIUM_PATH` can select a browser.
All browser writes and financial confirmations use an isolated in-memory database.

## Reports V1 (Analytics → Reports)

Report Generator creates unsaved Biweekly or Monthly Commercial Performance
previews from the existing `lenog_crm_trading` source. Trading Performance and
Reports share `public/trading-performance-model.js` for awarded value, won-deal
counts, averages and customer ranking. No Tender, Supplier PO, Customer PO or
Sourcing & Quotation Performance source is connected.

Periods follow Created Date: 1–15 and 16–month-end, or a calendar month. The
previous comparison and six-period trend use those same calendar boundaries.
Legacy month-only records follow the dashboard's month/year rules in Monthly
reports; Biweekly reports explicitly exclude them because no day can be known.
PO counts retain the dashboard's **Deals won** meaning (won quote records),
with report labels **No. of POs** and **Average PO Value** and an explicit count
basis note. Original month-only register rows store awarded value in RM millions
in `value`; imported quotes use `awardedAmount` in RM. Missing imported awards
never fall back to quotation values.

Gross margin and margin % reuse the **Estimated Margin (Provisional)** panel
inside Trading Performance, via the shared `trading-po-margin-source.js` reader
and existing financial eligibility calculation. The reader evaluates the full
source before filtering, preserving ambiguity and overlapping-cost safeguards.
The margin cohort is dated by Customer PO Created Date and filtered by the same
entity and reporting period. Margin % uses the eligible groups' sales denominator;
it must not be interpreted as profit on all trading quote-register value. Reports
show the eligible group count, eligible sales and provisional basis. No eligible
margin groups means unavailable, rather than assuming missing costs are zero.
The separate Customer PO / Supplier PO Performance modules remain unconnected.

Generate writes no database records. Save as Draft stores the server-generated
preview, remarks, authorship and sync time in `commercial_reports`. Previews
expire after one hour; regenerate an expired preview before saving. Signed,
stateless preview receipts use a deployment-wide key initialized alongside the
report schema in `commercial_report_config`, so preview/save works across
restarts and instances without saving any preview records. Saved reports use the
CRM's existing durable SQLite/Postgres snapshot mechanism.

Drafts reopen using their saved values. Refresh Data is explicit and preserves
remarks; it never runs automatically on reopening. Concurrent edits require the
current report version. Finalize requires confirmation, records the finalizer
and time, and permanently locks both analytics and remarks through these APIs.
There is no reopen function in V1. Final views and PDF/Excel downloads use the
stored snapshot, even after source records change. PDF includes the trend chart
and report sections without CRM navigation; Excel includes six structured sheets.

Access uses the existing Admin → Access View/Edit structure with four new
entries. Grant **View Reports → View** to readers. For generators, managers and
finalizers, additionally grant **Edit** on **Generate Reports**, **Manage Reports**
and **Finalize Reports**, respectively. These capabilities are independent;
Super Admin retains access. Other module permissions are unchanged.

Implementation: `reports.js`, `reports-model.js`, `reports-export.js`,
`public/reports-ui.js`, `public/reports.css` and the shared Trading model.
The existing deployment startup creates the new table without rewriting source
records. Restart the backend after installing these files and republish through
the existing Replit deployment workflow to make them available in production.

Validation: `npm test` includes report period boundaries, all entity filters,
dashboard parity, rankings, permission checks, drafts, remarks, refresh,
concurrent edits, final locking, historical source-change protection, PDF/Excel
content and reopening a persistent database. The isolated browser workflow is:

```sh
PLAYWRIGHT_MODULE=/path/to/playwright-core node scripts/test-reports-browser.js
```

`CHROMIUM_PATH` selects Chromium. Optional `REPORT_CHART_BUNDLE` supplies a local
copy of the existing Chart.js 4.4.0 bundle to verify canvas rendering without
external requests. The browser script checks both report types, all entities,
history, remarks, refresh, confirmation, final locking, downloads, reload and
responsive layout. All its writes use an isolated in-memory database. Published
deployment verification requires republishing through the hosting controls;
local tests do not publish the app.

### Reports data integration verification

`trading-analytics.js` reads the existing saved trading collection and the
existing Trading PO Margin source; it stores no analytics copy. The dashboard
refreshes its source through `/api/trading-analytics?mode=records`, and both
views use `public/trading-performance-model.js` for value, counts, customers and
filtering. Explicit-offset timestamps are converted to Asia/Kuala_Lumpur before
comparing inclusive date-only boundaries. The margin panel retains its selected
year/month on manual and periodic refresh. Empty report selections include an
explanation and suggest another period/entity; month-only records are never
allocated to a half-month by guessing dates.

Run `node --test tests/reports-integration.test.js` for legacy-value, missing-award,
Malaysia boundary and weighted-margin regression cases. For rendered comparisons
against real stored data, run:

```sh
PLAYWRIGHT_MODULE=/path/to/playwright-core REPORT_CHART_BUNDLE=/path/to/chart.umd.min.js node scripts/verify-reports-trading-parity.js
```

This verifier opens the working database read-only, makes a temporary backup,
and compares Trading Performance with generated Reports there. It checks January
and August 2026, all entities, KPI values, eligible margins, customer ranking,
contributions and previous-period values, plus both biweekly halves and genuine
empty selections. Source hashes must remain unchanged. Existing Final report
snapshots are never recalculated by integration changes; generate a new preview
or explicitly refresh an existing Draft to pick up the corrected calculation.

### Report period availability guidance

The generator keeps the selected month and waits for **Generate Report**; opening
Reports never creates an automatic zero-valued preview or changes a manually
selected period. A small indicator under Reporting Month & Year checks source
record availability for the chosen entity. The expandable **Available Trading
Data** helper groups actual months by year and identifies monthly-only historical
records. Empty months remain selectable and reportable.

`GET /api/reports/availability?entity=all|lsb|lsk|sp` returns only record counts and
period labels, using the same report date filtering. It does not calculate or
change financial values. Source records include lost quotes as activity, so an
available month does not necessarily have awarded value. Metadata requests use
View Reports access and make no database writes.

Empty previews name their exact period and entity. If the other standardized
half contains dated source records, the preview identifies that period. Biweekly
selections with month-only historical records show the exact-date limitation even
when some dated activity is present, and recommend Monthly Report for the complete
historical total. Availability guidance stored in report snapshots remains
historical; opening a saved report does not recalculate its financial snapshot.
The browser workflow covers these states and confirms that manual selections and
all existing draft/final/export behavior are preserved.

### Multi-section Reports (snapshot schema 3)

Reports now extends the existing generator, permissions, signed previews, Draft/Final
lifecycle and export routes with three selectable sections: Trading Performance,
Tender Performance and Supplier PO Performance. All are selected initially and at
least one is required. `snapshot.selectedSections` defines the included sections;
`snapshot.sections` contains each section's calculated metrics, comparison, trend,
presentation tables/charts, source notes and assessment date. The executive summary
is generated from those selected results and stored with the snapshot. A missing
or empty section does not prevent the others from rendering or exporting.

Trading retains `public/trading-performance-model.js` and its existing margin source.
Tender reads the same `tender-import.readState` collection as the tender register,
including its existing legacy-table fallback. Its former inline KPI calculations
now live in `public/tender-performance-model.js`, used by both Tender Analytics and
Reports. Report periods group tenders by Closing Date; submission/award timestamps
and historical status transitions are unavailable. Registered, submitted, awarded,
evaluation, preparation, no-bid/withdrawn and awarded/submitted win rate are supported.
Tender monetary values and a distinct lost metric are deliberately omitted.

Supplier PO reads the existing monitoring records and reuses
`SupplierPOPerformance.records`, `filter` and `summarize`. Reporting filters by PO
Date and shows distinct POs, delivery states and overdue counts. Overdue assessment
uses the generation day's UTC date, saved in the snapshot; it does not reconstruct
past delivery status. PO amounts, averages and on-time rates are unsupported by
this monitoring module and are omitted. Undated records are excluded from dated
periods and disclosed in section notes.

New Excel exports contain Report Summary, one worksheet per selected section, and
Management Remarks. PDF follows the same report order and includes section charts.
Both use the saved snapshot for saved reports. Existing schema 1/2 reports retain
their original stored values, preview rendering and export structure. No database
rewrite or historical snapshot migration is needed; the legacy `source` database
column remains compatible with its original CHECK constraint. The snapshot is the
authoritative source for multi-section identity. Refreshing an old Draft explicitly
preserves its Trading-only selection; Final reports remain locked.

Validation includes `tests/reports-multisection.test.js` (section combinations,
entity/period parity, empty/unavailable sources, permissions inherited from the
existing route tests, snapshot persistence and exports), `tests/reports-runtime.test.js`
(the actual `start.js` entry point across full process restarts), and the expanded
`scripts/test-reports-browser.js` (selection, charts, history, lifecycle, downloads,
reload and responsive layouts). All test writes use isolated databases. The runtime
test disables production persistence and does not connect to the production database.
Replit publication and live deployment verification still require the project's
hosting controls; a local startup test does not verify a published release.

### Business data cleanup (12 November 2026)

Normal startup and browser initialization do not seed business collections.
Clients, contacts, opportunities, proposals, tenders, visits and trading records
load from the authenticated server store. Empty arrays and objects replace stale
browser caches; failed initial store requests show an error and block mirrored
writes until a successful refresh. SWEC reference records also require explicit
entry/import; existing registrations are preserved.

`demo-record-policy.js` excludes only the five exact, user-confirmed prototype
proposal copies from `/api/store` responses. It retains those records when an
unrelated proposal is saved, and rejects collection deletion or reference
replacement that would remove them before approval. Edited or ambiguous records
remain visible. The exact proposed deletions and dependency inventory are in
`cleanup-review/proposals-pending-approval.json`, retained as the original review
manifest. The subsequent explicit approval was executed for all five exact copies;
see `cleanup-review/approved-removal-final-report.json` for backup and verification
evidence. No other business records were deleted. Any future approved deletion
must first take a consistent SQLite backup
including committed WAL data, revalidate exact records and dependencies against
the current authoritative database, and retain all other elements and audit logs.
`cleanup-review/ambiguous-records.json` contains retained review candidates;
prototype origin alone is not confirmation that a company/contact is fictional.

Historical HTML, reference workbooks, recovery artifacts and verified backups
remain intact. The approved development restart has loaded the cleaned homepage
and backend. Live API and browser verification passed after refresh, logout/login
and a second restart. These changes have not been published to production.

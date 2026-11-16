# Analytics access control: implementation and pre-deployment report

Status: implemented locally; not deployed.

This report records the initial Analytics security enhancement. The Access matrix was subsequently replaced by the focused editor described in [User & Access Management](user-access-management.md); use that report for the current interface, expanded permission catalog and latest validation.

## Behavior

Admin → Access retains user creation, search, activation, removal, existing permissions and activity logging. Each user now has an expandable **Analytics Permissions** section containing independent View and Edit settings for Trading Performance, Tender Performance, Supplier PO Performance, Customer PO Performance, Sourcing & Quotation Performance and Reports. Enabling Edit enables View; disabling View disables Edit. The server also normalizes submitted permissions to enforce this invariant.

Sidebar entries and page navigation use the individual permissions. Each Analytics API uses the corresponding permission. Trading quotation storage, Customer/Supplier PO imports and margin reviews belong to Trading Performance; they now require its View/Edit permission. Operational Tenders entry, imports and unrelated CRM permissions retain their existing guards. Tender Performance has a separate read endpoint so users can view its dashboard without operational Tenders access. Customer PO Performance and Tender Performance currently expose no editing operations; their Edit settings are independently stored for consistency.

Reports require Reports View for reads/exports and Reports Edit plus the existing Generate/Manage/Finalize permission for the respective action. Existing administrator handling for those action capabilities remains, but does not override explicit Reports or Analytics module denials. Source-module View is required for every included section. An omitted section selection defaults to authorized modules only; an explicit unauthorized selection returns 403 before loading source data.

Saved report history omits reports containing any restricted section. Direct retrieval, PDF/Excel exports, refresh, remarks updates and finalization also reject these reports with 403. Entire snapshots are denied instead of partially redacted, since summaries, remarks and executive cards can contain information from multiple sections. Legacy Trading-only snapshots require Trading Performance View. Signed preview receipts are rechecked against current module permissions whenever saved or exported, including after access revocation. Trading availability requires Trading Performance View. Legacy frontend management/performance report drawers also check Reports and their included Analytics permissions.

## Database and compatibility

No tables, columns or indexes are added by this change. No bulk data migration, user deletion or startup rewrite is performed.

New permission keys in the existing `app_users.perms` JSON:

- `trading_performance`
- `tender_performance`
- `supplier_po_performance`
- `customer_po_performance`
- `sourcing_quotation_performance`

`reports` remains the sixth Analytics module, and `reports_generate`, `reports_manage`, `reports_finalize` remain separate action permissions.

For existing accounts missing the five new keys, permission normalization inherits the effective legacy Tenders & Trading View/Edit entitlement, including the application's old boolean/default rules. Explicit new permissions, including denials, take priority. An older Reports object with View and no Edit field inherits Edit only when the account already has a reporting action capability; an explicit Edit setting is respected. New users receive no performance-module access unless explicitly assigned. The next authorized access update stores the normalized keys. Partial permission updates preserve other modules and unknown pre-existing permission keys.

Report snapshots, business records, authentication/SSO code and existing account identity fields are unchanged. The tracked `crm.db-shm` and `crm.db-wal` already had local changes before implementation; they are not deployment artifacts for this feature. Tests use isolated databases.

## Affected files

| Files | Changes |
| --- | --- |
| `admin.js` | Module definitions, legacy normalization, Trading storage guard, safe partial updates and preservation of unrelated permission keys. |
| `server.js` | Trading API permission and dedicated Tender Performance read endpoint. |
| `reports.js` | Report action and section authorization across reads, history, writes, previews, receipt reuse and exports. |
| `customer-po-performance.js`, `supplier-po-performance.js`, `sourcing-quotation.js` | Independent performance-module API guards. |
| `customer-po.js`, `supplier-po.js`, `trading-po-margin.js` | Trading Performance guards for embedded PO sources, imports and review operations. |
| `public/index.html` | Per-user Analytics section, independent sidebar/navigation and upload guards, dedicated Tender data loading, legacy report protection and Trading cache ownership. |
| `public/customer-po-performance-ui.js`, `public/supplier-po-performance-ui.js`, `public/sourcing-quotation-ui.js` | Individual module View/Edit checks. |
| `public/customer-po-ui.js`, `public/supplier-po-ui.js`, `public/trading-po-margin-ui.js` | Trading Performance checks for embedded tools. |
| `public/reports-ui.js` | Reports Edit/action checks, authorized section choices and restricted availability handling. |
| `tests/analytics-access.test.js` | Migration/preservation, independent API guards, report section security and revocation regression tests. |
| `tests/customer-po-performance.test.js`, `tests/demo-cleanup.test.js` | Update expected permission and browser fixture for independent Analytics access. |
| `scripts/test-reports-consolidated-browser.js` | Make report-status polling tolerate asynchronous preview rendering. |
| `scripts/test-analytics-access-browser.js` | Isolated browser verification of visibility, navigation, report sections, view-only controls and Admin View/Edit dependency. |
| `docs/analytics-access-control.md` | This implementation, database and validation report. |

## Validation

- `npm test`: **305 tests, 300 passed, 0 failed, 5 skipped**. The default suite skips three browser-dependent tests unless Playwright is configured and two production durability rehearsals that require an approved frozen database backup.
- `npm run build`: passed JavaScript/inline-script syntax, runtime dependencies and SQLite native binding validation.
- `git diff --check`: passed.
- Additional Portal SSO/OIDC run with Playwright and `CHROMIUM_PATH=/repl/tools/bin/chromium`: **32 passed, 0 failed, 0 skipped**, including both Portal browser flows. An initial attempt without an explicit executable path failed to launch the browser; rerunning with the installed Chromium resolved it.
- Additional stability run with Playwright: all six parent/subtests passed, including browser login/navigation/reload/logout/outage recovery, access guards, concurrent requests, SQLite lock recovery and crash/restart preservation. Thus all three browser cases skipped by the default full suite were exercised separately.
- `node --test tests/analytics-access.test.js`: all three security regression scenarios passed (also included in the full suite).
- `scripts/test-analytics-access-browser.js` with Chromium: passed independent sidebar visibility, blocked navigation/API, Trading view-only uploads, authorized report sections, Tender access without operational access, six-module Admin UI and View/Edit dependency checks.
- `scripts/test-reports-consolidated-browser.js` with Chromium: passed five-section previews/charts, dashboard parity, period/entity/section updates, saved history, PDF/Excel downloads, responsive layout, chart fallback and viewer permissions. A pre-existing asynchronous status-polling race was corrected in the browser script.

Browser tests use isolated in-memory databases, Chromium and a local copy of the existing Chart.js CDN asset; no production data is used. Production-only database durability rehearsals remain unrun because an approved frozen production backup was not supplied. No deployment was performed.

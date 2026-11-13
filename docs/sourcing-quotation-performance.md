# Sourcing & Quotation Performance

Implemented only in Analytics → Sourcing & Quotation Performance. Sidebar order, Home / Portal navigation and the other analytics modules retain their existing behavior.

## Operational use

The development database contains the authorized initial reference import: 123 quotations. The page reads the CRM database; opening it does not read the workbook. Published deployments are never seeded automatically.

Users with **Tenders & Trading → View** can view the dashboard, quotation details, completed import history, before/after audits and filtered exports. **Edit** is required for upload, preview and confirmation. The existing legacy / Portal authentication and CSRF guards remain in effect. The source workbook contains no entity field; this is the existing shared analytics dataset. No entity is inferred and no quotations are copied into other CRM modules.

1. Open **Upload / Update Excel** and browse or drop one `.xlsx` file, at most 10 MB.
2. Review row totals, new / updated / unchanged counts, invalid rows and warnings. The preview includes before/after values and pagination.
3. Correct invalid data, including duplicate quotation numbers. Warnings may be reviewed and accepted.
4. Click **Confirm Import**. All changes and their audit entry are committed in one transaction. The dashboard reloads from the database.

The private supplied reference workbook can also be previewed using the initial-reference button. Future uploads need no filesystem replacement. Pending previews belong to their uploader, expire after 15 minutes and must be repeated if another import changes the dataset. Completed confirmation retries return the previous result.

## Reference inspection

File: `reference_files/sourcing_quotation/Executive_Dashboard_Total_RFx_Submission_2026-11-11_153403.xlsx`

SHA-256: `a4f2ac712f7443263a9b526e965cf291927fb263706443c58186e2fa299a183e`

One worksheet, **Total RFx Submission**, with a header row and 123 data rows. All 11 expected headers were verified. Quotation numbers are text and unique. Reference numbers mix text and safe integers; one reference appears on two separate quotations. Dates in the reference are day/month/year strings; the parser also supports ISO dates, native Excel dates and Excel serial dates, including the 1904 date system.

| Measure | Verified result |
| --- | ---: |
| Total RFx | 123 |
| RFQ | 77 |
| Punchout | 46 |
| Submitted | 34 |
| In Progress | 36 |
| Not Submitted | 52 |
| Pending | 1 |
| Submission rate | 27.6% |
| Unassigned PIC | 9 |
| Blank categories | 13 |
| Blank brands | 119 |
| Past-due open on Malaysia date 2026-11-13 | 63 |

Nine unassigned PIC warnings, one repeated-reference warning and one inconsistent-date warning produce 11 warnings and zero invalid rows. Quotation `QT-2610_3039_R1` has a Due Date earlier than its Created Date. It is retained and flagged. Customer spellings and currency-specific names remain distinct. PICs, categories, customers and reporting years come from database values.

Actual submission timestamps, quotation amounts and entity ownership are absent. The dashboard does not infer these values or claim on-time performance. Created Date trends are labeled **RFx volume**, never actual submissions.

## Storage and mapping

No schema migrations or new tables. The existing SQLite `kv_store` collection `lenog_sourcing_quotation_v1` stores an independent dataset, version, records and import history. The existing PostgreSQL snapshot persistence captures it without changing production schema identity. The collection is reserved against generic store writes/deletes and is excluded from generic store reads; access uses the authenticated RFx APIs.

| Excel | Record field |
| --- | --- |
| Quotation No | `quotation_no` |
| Type | `rfx_type` |
| Categories | `categories` |
| Brands | `brands` |
| Reference No | `reference_no` |
| Title | `title` |
| Customer | `customer` |
| Created Date | `created_date` |
| Due Date | `due_date` |
| PIC | `pic` |
| Status | `status` |

Original source values are retained in `raw`. Operational dates are ISO strings or null; recognized types and statuses use canonical casing. Other supplied names are preserved. The comparison key trims and case-folds the complete quotation identifier, retaining revision suffixes. Identifiers themselves preserve incoming spelling and whitespace. Any duplicate comparison key inside an upload blocks confirmation. Reference numbers are never used as unique keys. Existing quotations absent from an upload remain intact.

Each completed import stores filename, uploader, timestamp, hash, counts and full before/after values for meaningful changes. The dashboard lists the latest 100 completed imports. Invalid uploads remain unsaved and show their errors in the preview. Import rollback is not included; use a corrected workbook and review its differences before confirming.

## Analytics and exports

Eight executive KPIs, daily/weekly/monthly creation trends, status counts and percentages, PIC workload bars and metrics, top-customer bars and metrics, type comparisons, deadline priorities and the eleven-field register use the same filtered record set. Filters cover date basis, year, month, range, customer, PIC, type, status, category and global search. Status, customer, PIC and trend selections drill into those filters. Tables support sorting, pagination and quotation details.

Deadlines compare calendar dates in **Asia/Kuala_Lumpur**. Past due means Due Date is earlier than today and status is not Submitted. Due within 3 / 7 days excludes today; the 7-day count includes the 3-day count. Missing dates cannot contribute to deadline counts. The priority list shows the first 20 matching open deadlines, with a separate list selector. Exported records include every matching register page.

Excel exports include all 11 fields, a frozen styled header and autofilters. Formula-leading values are escaped. PDF exports include the logo, reporting date, selected filters, eight KPIs, status chart, PIC/customer tables, volume summary, deadline priorities and page numbers. Both are generated directly by this module, under View permission.

Server validation covers archive/file size, supported headers, table ambiguity, cell types, formulas/errors/merged cells, required fields, supported types/statuses, strict dates, identifier safety and duplicate quotation numbers. Reference files and uploads are never served from a public static directory. No uploaded file is stored publicly.

## Development initialization and backup

`node scripts/import-sourcing-reference-dev.js` performs a read-only workbook preview. `--confirm` explicitly authorizes one initial import into an empty local development dataset. The helper refuses production or enabled durable persistence, refuses an existing dataset, backs up SQLite first, and verifies unrelated records are unchanged inside the transaction. It is never run during startup, build or deployment. Its audit identity is `system:development-reference`.

The initial development import backup is under `backups/sourcing-quotation-2026-11-13T00-56-43-922Z/`; that private directory is ignored by Git. Published imports must use the normal authenticated preview and confirmation workflow. The original workbook was not changed.

## Verification

- `node --test tests/sourcing-quotation.test.js`: reference reconciliation, strict dates and Malaysia rollover, raw values and revisions, atomic/idempotent imports, status updates, missing-record retention, stale/foreign/cancelled previews, invalid headers/dates/formulas/duplicates, permissions and direct-store protection, all filters/trends/groups/deadlines, safe Excel and real PDF exports.
- `tests/sourcing-quotation-runtime.test.js`: full CRM startup/restart in a temporary database; import survival without any reference folder; unrelated-table fingerprints and SQLite integrity.
- `PLAYWRIGHT_MODULE=<installed playwright-core> node scripts/test-sourcing-quotation-browser.js`: isolated browser tests of initial/repeated upload, actual drag/drop, preview and confirmation, all filters and chart drilldowns, sorting/pagination/details/history, downloads, responsive layouts and view/edit restrictions.
- Existing Customer PO browser checks verify independent data, unchanged Supplier PO behavior, permissions and mobile navigation with the new Sourcing workspace present.
- Existing runtime test fixtures now copy the new server module. No other module's production business logic changed.
- `npm run build` validates runtime JavaScript, inline application scripts, dependencies and the SQLite native binding without database writes.

Final full test run: **292 passed, 0 failed, 2 skipped** out of 294 tests, with browser-capable Portal/SSO and stability checks enabled. The two skipped tests require an approved frozen PostgreSQL rehearsal source. Both the dedicated Sourcing browser script and the existing Customer PO browser script passed. The deployment build and Git whitespace checks passed.

A read-only check of `https://lenog-crms.replit.app/` on 2026-11-13 found HTTP **503** at `/api/ready`, `/sourcing-quotation-ui.js` and `/api/sourcing-quotation`. Readiness reports **CRM_PRODUCTION_DATABASE_UNVERIFIED**, with production persistence unavailable. This prevents published runtime verification. Production persistence configuration and live records were not changed. Actual remote deployment and live PostgreSQL durability/redeployment verification still require the configured production target and an approved frozen rehearsal source. Build and isolated runtime verification do not constitute a published deployment.

## Files

Core: `sourcing-quotation.js`, `public/sourcing-quotation-model.js`, `public/sourcing-quotation-ui.js`, `public/sourcing-quotation.css`.

Wiring/security: `server.js`, `public/index.html`, `admin.js`, `.gitignore`.

Development and verification: `scripts/import-sourcing-reference-dev.js`, `scripts/test-sourcing-quotation-browser.js`, `tests/sourcing-quotation.test.js`, `tests/sourcing-quotation-runtime.test.js`; fixture updates in the existing equipment/margin runtime tests and Customer PO browser script. The stability regression now verifies that the reserved RFx collection is absent from generic store responses.

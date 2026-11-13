# Consolidated management reporting

The existing **Analytics → Reports** page now consolidates all five analytics areas. Individual analytics pages, sidebar order, Overview Dashboard, the Home/Portal link and business source records are unchanged.

## Workflow

Select Biweekly or Monthly, All Entities / LSB / LSK / SP, month/year, the applicable half-month, and any combination of the five sections. These are the entities currently supported by the CRM source models; no new entity identifiers were invented.

Generate Report creates an unsaved, signed preview without database writes. Preview Report brings that preview into view. Unsaved previews update automatically after report inputs or section selections change. PDF/Excel actions are disabled while an updated selection is pending. Saved snapshots require explicit generation of a new preview for a new period; changing the form never rewrites a saved report.

The preview contains metadata, concise computed highlights, headline KPI cards, navigation to the included sections, collapsible section blocks, charts, detailed KPI cards, summary tables and management remarks. Charts have tooltips/legends through the existing Chart.js library, plus native charts when the external library is unavailable. Native multi-series charts also support legend toggles. The layout supports desktop and narrow screens.

Save as Draft retains the report in history. Existing draft remarks, explicit Refresh Data, optimistic version checks, finalization and locked Final snapshots remain available. History includes the report title/type, sections, entity, period, creator, dates, status and preview/PDF/Excel actions. Historical version 2 and 3 snapshots remain readable and exportable without rewriting their stored JSON. New previews use snapshot version 4.

## Sources and reporting dates

| Section | Operational source / shared model | Period basis |
| --- | --- | --- |
| Trading | `trading-analytics.js`, `lenog_crm_trading`, `public/trading-performance-model.js`; existing provisional margin service | Created Date; full-month historical rows eligible only for Monthly |
| Tender | `tender-import.readState(db)`, `public/tender-performance-model.js` | Closing Date |
| Supplier PO | `po_monitoring_records`, `public/supplier-po-performance-model.js` | PO Date |
| Customer PO | `customer_po_records`, `public/customer-po-performance-model.js` | PO Date |
| Sourcing & Quotation | Protected `lenog_sourcing_quotation_v1` collection, `sourcing-quotation.read(db)`, `public/sourcing-quotation-model.js` | Created Date |

Monthly is the complete calendar month; Biweekly is inclusive 1–15 or 16–last day, including leap-year month ends. Prior-period comparisons retain the existing previous-half/previous-month semantics.

Trading win/loss counts and win rate reuse the dashboard's shared totals. Awarded trading value and average use the existing won quote record basis; these are not distinct Customer PO references. Provisional margin retains its eligible matched-PO denominator and cannot be read as verified profit.

Customer PO values reuse the dashboard's distinct `(entity, reference)` grouping, MYR checks, repeated/combined-reference exclusions, safe amount arithmetic, review flags and usable-value denominator. The report converts minor units to MYR only for display/export.

Supplier overdue status uses the current UTC assessment date, exactly matching that dashboard. RFx deadlines use the current Malaysia date, exactly matching that dashboard. Both assessment dates are stored with the snapshot and clearly labeled. Historical status transitions and actual submission timestamps are unavailable; the report does not infer historical/on-time performance. RFx volume is labeled Created, with RFQ/Punchout weekly series inside the selected period.

**RFx has no verified entity assignment.** All Entities reports include it. Specific-entity reports mark it unavailable, produce no RFx KPI cards and do not read the unscoped RFx source. No quotation is assigned to an entity from its customer name or identifier.

Missing dates cannot be allocated to a period. Each source can independently show empty/unavailable data while the other sections remain usable. Trading availability guidance remains specifically labeled Trading; its absence does not block reports containing the other modules. Unknown source exceptions do not expose SQL/error details.

## Executive metrics and highlights

- Trading: awarded value, won/lost quote counts, dashboard win rate, average won value, top client and existing provisional margin metrics; value trend, won/lost chart and tables.
- Tender: registered, submitted, awarded, evaluation/preparation, no bid/withdrawn, dashboard win rate; ITB distribution and submission-by-entity charts, including all supplied submission states such as Not yet.
- Supplier PO: distinct POs, delivery states, overdue; delivery donut, procurement PIC comparison/table and overdue priorities.
- Customer PO: references, recorded MYR value/average, distinct customers, review count; entity donut, top-value customers and review reasons.
- RFx: all eight dashboard KPIs; RFQ/Punchout created-volume chart, status donut, PIC workload and deadline summaries/priorities.

Headline cards select three relevant metrics per available section. Highlights describe actual source metrics, prior-period trading value changes when the prior denominator is usable, top-client contribution, overdue follow-up, review counts and RFx workload concentration. Empty or unavailable sources are described explicitly. Values across unrelated financial modules are not added together.

## Exports

Both saved and unsaved reports support direct PDF/Excel downloads from Reports.

PDF includes the LENOG logo, report title/type/entity/period, generated/creator metadata, executive overview/highlights, included sections, all datasets in multi-series charts, status donuts, summary tables, notes, remarks and page numbers. Footers do not create extra blank pages.

Excel includes Report Summary, a sheet for each selected module, and Management Remarks. Sheets carry period/entity context and the summarized tables/chart series. Sheet names follow Excel's 31-character limit. Formula-leading strings are escaped in all report versions; numeric amounts remain numeric. Saved exports use frozen values rather than regenerated sources.

## Permissions and storage

Existing Report View / Generate / Manage / Finalize permissions and administrator behavior are unchanged. Reports continues to use its dedicated permissions. Viewers can reopen/download saved reports but cannot generate or modify them. Preview receipts remain signed, uploader-bound and expiring; submitted client snapshots cannot replace server-calculated figures. Entity filters use the source models' existing entity scope; unscoped RFx data is excluded from entity-specific reports.

No database migration, new tables or source-data synchronization. Existing `commercial_reports` and `commercial_report_config` tables hold the snapshot/history. The legacy database source-column constraint remains intact; selected sections and snapshot version are stored inside the signed snapshot. Reporting never modifies operational source records. All test mutations use isolated databases.

## Files changed for this enhancement

- `reports-model.js`: five shared source adapters, metrics/charts/tables, highlights and schema-version-4 snapshot descriptors.
- `reports.js`: Customer PO / RFx database loaders and preview creator metadata.
- `reports-export.js`: consolidated summary, chart rendering, branding, safe Excel cells and footer pagination.
- `public/reports-ui.js`, `public/reports.css`: generator controls, dynamic previews, executive KPIs, collapsible navigation, charts/fallback, history labels and safeguards against stale actions.
- `public/index.html`: Reports subtitle only.
- `tests/reports-consolidated.test.js`, `scripts/test-reports-consolidated-browser.js`: new five-source tests.
- Existing Reports model/API/runtime/browser test expectations now include the default five-section selection and seven-sheet export.

Prior production-blocker diagnostic changes in `scripts/check-production-config.js`, its test and `docs/production-blocker-resolution.md` belong to the preceding task and were preserved.

## Verification

- Reports-focused suite: 16 passed. Covers period boundaries/leap year, each supported entity and source selection, exact parity with all five shared source models, actual 123-row RFx reference reconciliation, source failure/empty handling, read-only preview, snapshots/history, legacy compatibility, signed receipts, permissions, PDF and Excel (including formula injection protection).
- Full suite with disposable production migration/durability rehearsals and browser-capable authentication checks: **305 passed, 0 failed, 0 skipped**.
- Existing Reports browser workflow passed with the real Chart.js bundle: sections/availability, both report types, all entities, remarks/drafts/refresh/finalization/history, downloads and responsive layout.
- New consolidated browser workflow passed with real Chart.js and without it: all five sections, two-series RFx chart, source metrics, automatic input changes, RFx entity safety, section collapse/navigation, downloads/history, responsive layout, fallback legend toggles and viewer permissions.
- A read-only local runtime preview against the actual CRM database returned all five available sections in approximately 1.7 seconds, including all 123 RFx; its signed receipt was 46.5 KB and its Excel export had seven sheets. Saved report count remained zero before and after the check.
- Build and whitespace checks passed. Test exports were generated and PDF text inspected for all five modules and page numbering.

Production publishing is not part of this change. The previously diagnosed `CRM_PRODUCTION_DATABASE_UNVERIFIED` blocker requires the approved production initialization/configuration procedure; these local/build checks do not establish production readiness. Report history intentionally stores explicitly saved drafts/finals; unsaved auto-updating previews are not inserted automatically. Sections with missing date/entity provenance remain explicitly unavailable rather than being assigned invented dates/entities.

# LENOG CRM — production source inventory

Generated 2026-11-12T02:14:13.914Z from the frozen capture of live `crm.db` taken at 2026-11-12T02-13-11Z UTC.
Counts and checksums only (no record contents). Private files stay in the git-ignored folder
`backups/production-recovery-2026-11-12T02-13-11Z-candidate/`.

| File | SHA-256 |
| --- | --- |
| capture (`lenog-crm-2026-11-12T02-13-11Z.sqlite`) | `a3325a06f64c3490d734a49d2e2966a9de6bac3596a58544b73450572b065209` |
| **migration source** (`lenog-crm-with-archive-2026-11-12T02-13-11Z.sqlite`) | `7de84cec5adc67e866551b7dfbb9f5cbacc841620f3160477df797ed3a10834f` |

Integrity `ok`, foreign-key violations 0, declared foreign keys 8. Restore test: restored copy identical to source and to live `crm.db`.

## Business collections (kv_store)

| Collection | Records |
| --- | --- |
| Customers / clients | 10 |
| Contacts | 8 |
| Opportunities (live) | 1 |
| Proposals | 0 |
| Trading quotations | 2389 |
| Tenders | 55 |
| Client visits | 12 |

Users: 4 (4 active, 3 administrators); permissions carried unchanged.

## Historical archive (`crm_historical_archive`, read-only)

| Kind | Records |
| --- | --- |
| equipment-rate:imports | 2 |
| equipment-rate:items | 92 |
| equipment-rate:versions | 124 |
| opportunity | 10 |
| opportunity-draft | 1 |

Archived opportunities keep their original IDs and statuses and are not in the live opportunities collection; archived equipment rates are not in the live rate tables.

## All tables

| Table | Rows | Foreign keys |
| --- | --- | --- |
| activity_log | 119 |  |
| app_users | 4 |  |
| bapteec_bom_imports | 5 |  |
| bapteec_bom_records | 936 |  |
| bapteec_bom_revisions | 936 | import_id→bapteec_bom_imports.id, record_id→bapteec_bom_records.id |
| bapteec_inquiry_imports | 1 |  |
| bapteec_inquiry_keys | 169 | record_id→bapteec_inquiry_records.id |
| bapteec_inquiry_records | 169 |  |
| bapteec_inquiry_revisions | 169 | record_id→bapteec_inquiry_records.id |
| bapteec_inquiry_settings | 0 |  |
| commercial_report_config | 1 |  |
| commercial_reports | 0 |  |
| crm_historical_archive | 229 |  |
| customer_po_imports | 2 |  |
| customer_po_records | 306 |  |
| customer_po_revisions | 0 |  |
| equipment_rate_imports | 0 |  |
| equipment_rate_items | 0 |  |
| equipment_rate_versions | 0 | import_id→equipment_rate_imports.id, item_id→equipment_rate_items.id |
| kv_store | 13 |  |
| po_monitoring_entity_preferences | 2 |  |
| po_monitoring_formats | 2 |  |
| po_monitoring_imports | 2 |  |
| po_monitoring_records | 802 |  |
| po_monitoring_revisions | 0 | record_id→po_monitoring_records.id |
| supplier_po_imports | 1 |  |
| supplier_po_records | 588 |  |
| supplier_po_revisions | 0 | record_id→supplier_po_records.id |
| swec_code_imports | 0 |  |
| swec_code_records | 228 |  |
| swec_code_sources | 1 |  |
| tender_masterlist_imports | 1 |  |
| tenders | 45 |  |
| trading_deals | 1869 |  |
| trading_po_margin_review_history | 0 |  |
| trading_po_margin_reviews | 0 |  |

---
name: Trading reporting periods
description: User-approved date basis for won trading deals and incremental award imports.
---
Won deals and awarded trading value use Customer PO Date, not Created Date. Non-won quotation activity continues to use Created Date. Missing PO dates are undated, not silently reassigned.

**Why:** The user confirmed January should contain 18 deals totalling RM 141,067.81 in the November 23 awarded workbook; this matches Customer PO Date, not Created Date.

**How to apply:** Apply the same period basis to month/year/range filters and reporting breakdowns. Company filters still apply; the confirmed January example is LSB, not all companies.

PO Margin Analysis also uses Customer PO Date for its year/month/week/range filters, not the source Created Date.

**Why:** The user approved aligning margin periods after November appeared empty under the older Created Date basis.

**How to apply:** Keep margin year options and supplier-period attribution on the same PO-date basis. Missing PO dates remain available in all-period views but are excluded from dated filters; this does not refresh the separate PO source uploads.

Weekly trading filters use fixed days within the selected month: 1–7, 8–14, 15–21, 22–28, and 29–month end, plus All weeks.

**Why:** The user selected fixed date ranges rather than Monday–Sunday calendar weeks.

**How to apply:** Keep the same reporting date basis as monthly filters. Do not assign undated or month-only historical records to an arbitrary week.

RFQ uploads update existing quotation line items and add new ones; absent quotations are retained.

**Why:** The user explicitly requested incremental updates rather than replacement snapshots.

**How to apply:** Do not remove prior awards merely because a newer workbook omits them.

User-entered remarks on Trading Quotes, Customer PO Records and Supplier PO Records must survive subsequent Excel uploads.

**Why:** The user explicitly requested that remarks remain on the specific line item even when a new workbook is uploaded.

**How to apply:** Keep remarks separate from imported values and preserve stable record identity when updating or revising a line. A deliberately separate PO observation is a new record, not permission to copy another record's remarks.

An R1 suffix means a revision of the existing quote, not another deal; a revision replaces the original.

**Why:** The user explicitly explained that revised quotes should be treated as replacements.

**How to apply:** Match trailing revision suffixes to the original quotation, retain the highest numeric revision when older files are uploaded, and never add revision values together.

Only confirmed awarded records count as won deals; a quotation marked Won solely because it has a PO date must not count without an awarded amount. Keep it in the quotation register.

**Why:** The user approved excluding the extra RFx-only quotation that inflated November's count from 13 to 14 without affecting value.

**How to apply:** Use the same qualification for totals, monthly charts, client counts and averages. Explicit zero awarded amounts remain valid; preserve historical monthly awarded-value records.

Lost quotation line items have no customer PO; their Customer PO fields should appear empty.

**Why:** The user explicitly stated lost line items do not have a PO.

**How to apply:** Show blank Customer PO and PO Date fields for lost quotations, including table filters and search; do not destructively erase imported source values merely to enforce presentation.

Excel reconciliation must compare actual selected workbook rows, not reconstruct an old workbook from today's merged CRM records.

**Why:** Incremental uploads retain absent quotations and overwrite changed fields, so the merged register cannot faithfully reconstruct a previous file. The first comparison is read-only and session-only; it does not imply saved import history.

**How to apply:** Preserve distinct workbook and CRM inputs, disclose assumed company when the workbook lacks an Entity column, and explain out-of-period counterparts without counting them in scoped totals.

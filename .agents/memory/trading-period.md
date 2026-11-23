---
name: Trading reporting periods
description: User-approved date basis for won trading deals and incremental award imports.
---
Won deals and awarded trading value use Customer PO Date, not Created Date. Non-won quotation activity continues to use Created Date. Missing PO dates are undated, not silently reassigned.

**Why:** The user confirmed January should contain 18 deals totalling RM 141,067.81 in the November 23 awarded workbook; this matches Customer PO Date, not Created Date.

**How to apply:** Apply the same period basis to month/year/range filters and reporting breakdowns. Company filters still apply; the confirmed January example is LSB, not all companies.

RFQ uploads update existing quotation line items and add new ones; absent quotations are retained.

**Why:** The user explicitly requested incremental updates rather than replacement snapshots.

**How to apply:** Do not remove prior awards merely because a newer workbook omits them.

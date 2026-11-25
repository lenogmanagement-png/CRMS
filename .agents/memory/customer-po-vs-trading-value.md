---
name: Customer PO vs Trading value
description: Customer PO Performance is sourced from Trading won deals (user approved 2026-11-25), plus the value rules the user confirmed.
---
Customer PO Performance and its report section read Trading Performance's confirmed won deals (the RFQ Awarded uploads). They no longer read the separate Customer PO list. That list is still kept, because PO Margin Analysis and remarks depend on it.

**Why:** The user wants the two pages to always tally after one RFQ Awarded upload.

**How to apply:**
- Any won deal without a usable PO number (TBC, In Progress, or blank) is its own row, marked "PO number pending", and is counted in the total. The user said TBC or In Progress is written in the PO column when there is no PO yet.
- Line items sharing one PO are added together.
- A cell listing several POs is counted once.
- Only the latest quote revision counts.
- If the totals differ, check Trading for duplicate revisions. The LSB RM 12,836 R2/R4 duplicates are fixed by the 25 Nov RFQ Awarded upload.

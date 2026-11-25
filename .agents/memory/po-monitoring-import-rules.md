---
name: PO monitoring import rules
description: User-approved rules for how PO monitoring Excel uploads reconcile with Supplier PO Performance (2026-11-25).
---
Approved by the user on 2026-11-25 so the dashboard tallies with the PO monitoring Excel:
- Each upload is the current list for its entity. POs missing from it are archived (hidden from counts, kept with remarks) and restored if they reappear. A file that would archive more than 25% of an entity's POs is treated as partial and archives nothing.
- The export is per line item: lines sharing a Supplier PO No. combine into one PO (all delivered = Fully Delivered; mixed = Partially Delivered).
- A "-R1"/"-R2" suffix marks a revision of the same PO (user rule, 2026-11-25). Only the highest revision counts. A new revision takes over the earlier record, keeping its remarks, follow-up and manual delivery updates. Older revisions are archived, and saved dates are not protected against the revision's new dates.
- Lines with no Supplier PO No. are "awaiting supplier PO" and are not counted as POs.
- LSB and LSK exports have identical headers. Use the PO prefix to pick the entity: SKPO- means LSK and PO-YYMM_ means LSB. Never trust a remembered entity over the prefix.

**Why:** A remembered LSB preference saved an LSK file under LSB. Also, retaining superseded or revised POs made totals drift away from the Excel.

**How to apply:** Workbooks whose contents were already imported are still skipped as duplicates, which protects newer data from stale files. To re-apply new rules to such a file, use the explicit inspect/preview/import path.

---
name: Supplier PO accountability periods
description: Date-window and follow-up semantics for supplier delivery accountability.
---
Supplier PO ageing and upcoming-delivery windows use the dashboard's UTC as-of date. Upcoming windows include today through seven or fourteen days ahead; they overlap and must not be added together.

**Why:** This keeps the new accountability counts consistent with the existing overdue reporting clock and makes the inclusive boundaries explicit instead of allowing browser timezone differences.

**How to apply:** Keep window labels explicit, exclude Delivered and Cancelled POs, and keep missing dates or unknown delivery states out of dated counts rather than treating them as on time.

Follow-up scheduling is a human action, separate from imported delivery dates.

**Why:** A new monitoring workbook must not erase a procurement follow-up commitment.

**How to apply:** Retain saved follow-up dates during imports; only an explicit user edit or clear should change them.

Supplier PO Records and the PIC follow-up list share remarks for the same monitoring PO. Remarks must remain after new Excel uploads.

**Why:** The user requested persistent line-item remarks in both tables; they are two views of the same PO, not independent records.

**How to apply:** Keep a single remark history per monitoring record, retain it when imported fields change, and do not copy it to a different entity or a genuinely new PO.

---
name: Customer PO delivery status
description: How Customer PO Performance derives delivered, pending and late statuses (user requested 2026-11-25).
---
Sales wanted each Customer PO's delivery status (delivered, pending or late) shown under Customer PO Performance.

**How it works:** Customer PO, then the Supplier PO listing (its Customer PO No. column) or the delivery tracking workbook's own Customer PO No column (located by saved header), then Supplier PO delivery tracking. Supplier POs are matched with any -R revision suffix removed, within the same entity.

**Statuses:**
- Late means a supplier PO is currently overdue.
- Delivered late means the PO is complete, but an actual delivery date came after the due date.

**Why:** No customer-side file has due dates. The supplier tracker is the only source for lateness.

**How to apply:**
- A "Not linked" Customer PO means the Supplier PO listing is missing that Customer PO number. Fix the source data rather than inventing matches.
- Never expose supplier amounts through this API.
- On 2026-11-25 the user also mentioned merging the Customer PO data into the trading database. That was left unresolved, so confirm the scope before changing data sources.

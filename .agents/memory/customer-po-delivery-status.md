---
name: Customer PO delivery status
description: Customer job deadlines versus supplier tracking and award amounts.
---
On 2026-12-17 the user approved Total PO Receive for operational performance, separate from RFQ Awarded for sales and Supplier PO Masterlist for costs. Treat Order Delivery Date as the deadline, not the actual delivery date.

**Why:** The customer export can have several jobs per customer order, several lines per job, or pending order references. A missing supplier link does not establish whether a customer job is complete. No actual completion date is available to measure historical on-time performance.

**How to apply:** Count by entity and job; mixed statuses stay open. Use the following supplier rules only for the separate supplier breakdown.

For award reconciliation, the user approved matching the same entity and job first by Customer Order, then by Customer RFQ No. Job number alone is review-only.

**Why:** Trading's Customer PO field can actually contain a customer RFQ reference. Total PO Receive owns the actual order number; never substitute the RFQ reference for it.

**How it works:** Customer PO, then the Supplier PO listing (its Customer PO No. column) or the delivery tracking workbook's own Customer PO No column (located by saved header), then Supplier PO delivery tracking. Supplier POs are matched with any -R revision suffix removed, within the same entity.

**Statuses:**
- Late means a supplier PO is currently overdue.
- Delivered late means the PO is complete, but an actual delivery date came after the due date.

- A "Not linked" Customer PO means the Supplier PO listing is missing that Customer PO number. Fix the source data rather than inventing matches.
- Never expose supplier amounts through this API.

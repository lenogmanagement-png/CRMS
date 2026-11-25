---
name: Customer PO vs Trading value gap
description: Why Customer PO Performance totals are lower than Trading Performance won value (explained to user 2026-11-25).
---
Trading Performance counts every confirmed won line item at its awarded amount. Customer PO Performance sums only single, unambiguous PO numbers, and excludes:
- combined POs ("A & B")
- POs repeated across lines
- placeholder POs (TBC, IN PROGRESS)
- the old monthly-register deals (SP RM 33,000)

Some trading rows carry a quote/RFQ reference in the Customer PO field, while the Customer PO list has the real PO number.

**Why:** The exclusions were an original design choice ("provisional" values). The user noticed the totals don't tally.

**How to apply:** If the user wants them to tally, count combined POs once at full value and sum repeated PO lines, rather than excluding them. Confirm with the user before changing.

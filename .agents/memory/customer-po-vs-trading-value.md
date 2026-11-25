---
name: Customer PO vs Trading value
description: Rules the user approved (2026-11-25) so Customer PO Performance value tallies with Trading Performance won value.
---
The user said "TBC" or "In Progress" is written in the PO number column when there is no PO number yet, and these awards must be counted in the total. Each such line is its own record, marked "PO number pending".

The following rules were approved so the totals tally:
- Line items sharing one PO are added together.
- A cell listing several POs is counted once at full value.
- Only the latest quote revision (_R#) counts.

**Why:** The user wants Customer PO Performance to tally with Trading Performance.

**How to apply:**
- Remaining gap as of 2026-11-25: the trading register still holds both R2 and R4 of two LSB quotes (RM 12,836 double-counted there). SP RM 33,000 comes from the old monthly register, which has no PO.
- Fixing the trading side was offered but not done.

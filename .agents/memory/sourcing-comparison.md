---
name: Sourcing comparison scope
description: User-defined reporting unit and submission comparison scope.
---
Count sourcing versus quotation submission per quotation, not per sourcing line item. Do not include submission date.

**Why:** The user said reporting is usually per quotation and explicitly excluded submission date.

**How to apply:** Match the two uploaded report types by entity and quotation number. Completed sourcing marked explicitly Not Submitted is outstanding; an absent submission record is a missing match, not evidence of non-submission.

The user confirmed on 2026-12-17 that “the current uploaded items are for LSB.” This covers the reviewed sourcing and submission imports and associated remarks, not future uploads.

**Why:** Ownership was confirmed for that set only. Keep conflicts for review rather than overwriting existing LSB records.

Maintain the previous PIC workload & performance section alongside the comparison.

**Why:** The user explicitly requested retaining it.

**How to apply:** Monthly comparisons group by sourcing completion date and report current submission status, not submissions during the month. The user approved this approach with no submission date; changing an ageing reporting date must not imply historical submission status.

Use the existing PIC workload & performance table for clickable counts, not a separate outstanding-work section. Attribute counts to the active view's PIC: sourcing PIC in sourcing/comparison, submission PIC in submission. Blank ownership is Unassigned.

**Why:** The user requested clickable counts in the existing table shown in their screenshot instead of a new section. The two reports can name different people.

**How to apply:** Drilldowns must show exactly the filtered records counted in the clicked cell. Missing matches are review items, never inferred submission failures.

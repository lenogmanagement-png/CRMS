---
name: CEO/CCO executive report
description: Definitions and layout rules for the Reports executive summary (sales, new customers, workload)
---
- Reports answer three questions for the CEO/CCO: is sales improving, are there new customers, enough people for workload. No targets — compare with last period and the 6 prior periods' average.
- New customer = first-ever confirmed won quote (per report entity scope) falls in the period; names normalised (dots/commas/spacing, SDN BHD, trailing currency tags like "(USD)").
- Sourcing RFx history starts Nov 2026: when no RFx exists before the period, do NOT list "first-time quote requests" or prior-period workload comparisons (everything would look new).
- Snapshots with `executive` render the CEO PDF layout; older saved snapshots must keep the previous layout untouched.
- Weekly reports (user-approved): Monday–Sunday, same sections as monthly, compare with previous week + 6-week average; month-only legacy Trading rows excluded like biweekly.
- Supplier PO / Customer PO remain selectable but are unchecked by default.
- scripts/test-reports*-browser.js were already broken before this work (missing customer_po_records table / hidden nav).
**Why:** user-approved plan; saved/Final reports are historical records.
**How to apply:** any change to executive definitions should update the notes text in the snapshot and the Excel rows together.

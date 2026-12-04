---
name: Customer survey
description: Public no-login survey page and its CRM results page; auth exemption and HTML placement gotchas.
---
- The public survey submit endpoint is the ONLY /api path exempted from sign-in (alongside /health). Keep it write-only; never return CRM data from it.
**Why:** the user approved customers answering via a public link without login (2026-12-04).
**How to apply:** any future public endpoint must be explicitly exempted in the admin guard and must not read business data.

- New `.view` sections must not be placed right after the Client Visits view in index.html. That view's markup is unbalanced, so the browser nests the following section inside it and the section stays hidden.
**Why:** this happened to the survey page and was found with a Playwright parent check.
**How to apply:** insert new views next to the analytics views (for example before Sourcing vs Quotation) and verify the parent is `#ca`.

- The survey table reached production through a planned migration with a new schema pin. The rehearsal script now exercises the survey flow, so adapt it for the next migration.

- The user chose only a menu count for new responses, not email alerts (2026-12-04). Each person's last-seen point is stored in a reserved kv_store key, so no schema change was needed.

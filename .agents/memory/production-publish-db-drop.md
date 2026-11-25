---
name: Publish schema sync vs production snapshot tables
description: Why the dev Postgres must hold empty crm_snapshot / crm_recovery_receipts tables (found 2026-11-25).
---
The production CRM data lives in Neon in two tables: public.crm_snapshot and public.crm_recovery_receipts. During publishing, Replit makes the production schema match the development database. On 2026-11-23 01:34 UTC, a publish ran a 2-statement migration against a dev database that had no tables. This left production with no CRM tables, and the 2026-11-20 import was gone.

**Why:** The app keeps working data in SQLite. Postgres only holds the snapshot, and nothing in development created those tables.

**How to apply:** Keep both tables (empty) in the development DATABASE_URL so publish diffs are empty. Never accept an orange data-loss warning on publish for these tables. Production recovery is point-in-time restore in the Database pane, to before the drop.

---
name: Publish schema sync vs production snapshot tables
description: Why the dev Postgres must hold empty crm_snapshot / crm_recovery_receipts tables (found 2026-11-25).
---
The production CRM data lives in Neon in two tables: public.crm_snapshot and public.crm_recovery_receipts. During publishing, Replit makes the production schema match the development database. On 2026-11-23 01:34 UTC, a publish ran a 2-statement migration against a dev database that had no tables. This left production with no CRM tables, and the 2026-11-20 import was gone.

**Why:** The app keeps working data in SQLite. Postgres only holds the snapshot, and nothing in development created those tables.

**How to apply:** Keep both tables (empty) in the development DATABASE_URL so publish diffs are empty. Never accept an orange data-loss warning on publish for these tables. Production recovery is point-in-time restore in the Database pane, to before the drop.

## Production outages on Autoscale (2026-11-27)
Published site repeatedly went down with "CRM is temporarily unavailable" / login 401. Logs showed the startup restore taking minutes (Autoscale throttles CPU when no request is running), the long-lived Neon writer session dropping (57P01, EPIPE, lease lost), and the restarted instance then staying blocked on CRM_PERSISTENCE_ERROR forever.
**Why:** the single-writer lease design needs one always-on instance; Autoscale scales to zero, throttles CPU and can run two instances.
**How to apply:** transient startup failures now trigger a self-restart; recommend Reserved VM for this app. Check deployment logs for "startup blocked" first when the live site is down.

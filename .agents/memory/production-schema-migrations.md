---
name: Production schema changes need a planned migration
description: Why new SQLite tables silently never reach the live CRM, and how to add them safely.
---
Production pins the SQLite schema fingerprint (CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256 in .replit [userenv.production]) and opens the restored snapshot query_only during startup, so module initializers that CREATE TABLE are skipped there. A feature with a new table works in dev but fails live with "database update is required" (this happened to trading record remarks and the SWEC registry tables, found 2026-12-02).

**Why:** the pin and query_only are deliberate guards against accidental startup data changes.

**How to apply:** any feature that adds or alters a table must add an entry to the planned-migration list. Compute `to` by applying it to a fresh copy of the live snapshot, update the pin to `to`, and run the rehearsal script against that copy before the user publishes. Afterwards, verify live through the read-only snapshot.

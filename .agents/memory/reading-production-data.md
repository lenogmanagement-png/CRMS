---
name: Reading production CRM data
description: How to inspect live (published) CRM data read-only for reconciliation checks.
---
The LENOG_MIGRATION_DATABASE_URL secret points at the production Neon database. Its public.crm_snapshot row (id=1) holds the whole live SQLite file as bytea. To check live numbers, SELECT the data in a read-only session (SET default_transaction_read_only=on), write it to /tmp, and open it with better-sqlite3 readonly. Never take advisory locks or write.
**Why:** the published app is behind company SSO, so its pages can't be viewed directly, and the dev crm.db is an old copy.
**How to apply:** for any "live number looks wrong" question, compare against this snapshot, not the dev db. Trading uploads record their filename in each record's rfqSource, which shows which upload is current per entity.

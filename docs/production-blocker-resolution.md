# Production blocker investigation — 2026-11-13

Status: **not resolved in the published deployment; production is not ready.** No production data, schema, secrets, authentication configuration or deployment settings were modified.

## Confirmed root cause

The published `/api/ready` response reports `CRM_PRODUCTION_DATABASE_UNVERIFIED`. In `persistence-config.js`, this guard fires **before any PostgreSQL connection** when one or more required production identity/snapshot pins are missing or malformed:

- `CRM_EXPECTED_PRODUCTION_HOST`
- `CRM_EXPECTED_PRODUCTION_DATABASE`
- `CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256`
- `CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256`

`CRM_EXPECTED_PRODUCTION_PORT` defaults to 5432 and should be explicitly set for the reviewed target. The production secret store cannot be read from the tools available in this session, so the exact missing subset cannot be confirmed remotely. The error proves the required set is incomplete or malformed; it does not establish a network connection failure.

A read-only inspection using the existing `LENOG_MIGRATION_DATABASE_URL` verified the intended Neon production endpoint. Its host matches the host reported by the published application. **The database exists but has zero user relations.** Neither `public.crm_snapshot` nor `public.crm_recovery_receipts` exists. Supplying pins alone would therefore lead to another startup failure. An approved initial dataset must first be initialized, or the deployment must be pointed to the correct already-populated production database if this is the wrong destination.

The workspace's `DATABASE_URL` selects the separate development database (`replit-helium`), not production. Replacing production `DATABASE_URL` with that value would violate the existing data protections.

## Read-only production database findings

Command executed:

```sh
node scripts/inspect-production-target.js --phase pre \
  --connection-env LENOG_MIGRATION_DATABASE_URL \
  --expected-host ep-divine-recipe-aollze0y.c-2.ap-southeast-1.aws.neon.tech \
  --expected-port 5432 --expected-database neondb
```

| Check | Result |
| --- | --- |
| Connection from workspace using production migration credential | Passed |
| Host and database identity | Matches inspected intended target |
| PostgreSQL version | 16.16 |
| Client transport | TLS 1.3, certificate verified |
| Read-only transaction | Confirmed |
| Durability | Verified Neon safekeepers / synchronous commit |
| Existing user relations | 0 |
| Existing snapshot / receipt | Absent |
| Connection from the deployed process | Not exercised; startup guard blocks before connection |

The deployed connection string's database component and runtime-role grants cannot be inspected through public readiness. The available migration credential establishes reachability from the workspace, not successful authentication from the deployed process.

## Environment comparison — names and state only

| Variable | Workspace | Published deployment |
| --- | --- | --- |
| `DATABASE_URL` | Set, development Helium | Set, valid PostgreSQL URL; Neon host visible in readiness |
| `LENOG_MIGRATION_DATABASE_URL` | Available for explicit inspection | Not inspected; must not be deployed |
| Five `CRM_EXPECTED_PRODUCTION_*` variables | Absent | Required set missing/malformed; individual values unavailable |
| `CRM_SNAPSHOT_DATABASE_URL` | Absent | Absent according to public readiness |
| `CRM_RECOVERY_APPROVED_SHA256`, `CRM_ALLOW_INITIAL_SETUP` | Absent | Not inspectable; must remain absent |
| `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_REDIRECT_URI`, `SSO_PORTAL_URL` | Absent | Not inspectable |
| `SESSION_SECRET` | Available through explicit Secrets CLI injection | Not inspectable |
| `CRM_SESSION_SECRET`, `CRM_AUTH_MODE` | Absent | Not inspectable |
| `REPLIT_DEPLOYMENT` | Not set | Production mode confirmed by readiness |

No secret values were printed or written to this report. Workspace absence does not imply production absence.

## Safe code changes

`scripts/check-production-config.js` now reports `databaseVariableChecks` and `invalidDatabaseVariables`: variable names plus presence/format results only. A regression test verifies missing and malformed pins are identified and values are never exposed. Runtime guards and business logic are unchanged. No schema migration was applied.

The RFx module itself requires no schema migration: it uses the existing SQLite `kv_store` collection. The uninitialized PostgreSQL destination instead needs the existing two-table snapshot persistence initialization, carrying a reviewed full CRM dataset. Creating an empty CRM or importing only 123 RFx rows would not preserve the other CRM modules and users.

## Access limits

The local Replit CLI supports reading secret names, retrieving a selected secret into a child process, and identity utilities. It provides no deployment secret update, publishing or production restart command. Integration discovery found Replit is not connected in this session; no deployment-management integration was available. No unsupported internal API or identity-token workaround was used.

## Exact operator steps to finish

1. **Confirm the authoritative CRM dataset and destination.** If a populated production database or production backup should already exist, locate and inspect it first. Otherwise explicitly approve the full frozen dataset to initialize this empty destination. Do not automatically copy current development data. Existing 2026-11-12 captures are stale and must not be treated as current approvals. If the active workspace is chosen as the authoritative source, schedule a write-freeze window, capture it consistently, inspect all tables/users/permissions/attachments, approve its SHA-256, and verify an off-platform recovery copy. Keep historical-archive inclusion an explicit dataset decision.
2. **Verify recovery and compatibility.** Confirm provider backups/PITR, retain the approved frozen file and checksum, and run a restore rehearsal in a disposable database. The source must contain all existing CRM tables and users. The source's approved SHA-256 is different from its schema SHA-256; never invent either pin.
3. **Reinspect the target immediately before any initialization.** Use the read-only command above. If it is no longer empty, stop and reconcile; do not reset, delete or overwrite its tables. Check that the deployment's actual `DATABASE_URL` names this reviewed host, port, database and intended runtime role.
4. **Only after explicit source approval**, use the existing guarded one-time initializer. In the commands below, replace placeholders with the approved source and its checksum; these commands were **not executed against production**:

   ```sh
   replit secrets exec --keys LENOG_MIGRATION_DATABASE_URL -- \
     node scripts/migrate-snapshot.js --execute \
     --source <APPROVED_FROZEN_SQLITE_FILE> --approved-sha256 <APPROVED_SHA256> \
     --connection-env LENOG_MIGRATION_DATABASE_URL \
     --expected-host ep-divine-recipe-aollze0y.c-2.ap-southeast-1.aws.neon.tech \
     --expected-port 5432 --expected-database neondb \
     --output <NEW_PRIVATE_MIGRATION_REPORT_FILE>
   ```

   The initializer refuses a nonempty destination, verifies the source checksum, and writes the snapshot and receipt transactionally. If its connection drops near commit, inspect first; do not blindly retry.

   ```sh
   replit secrets exec --keys LENOG_MIGRATION_DATABASE_URL -- \
     node scripts/inspect-production-target.js --phase post \
     --connection-env LENOG_MIGRATION_DATABASE_URL \
     --expected-host ep-divine-recipe-aollze0y.c-2.ap-southeast-1.aws.neon.tech \
     --expected-port 5432 --expected-database neondb \
     --source <APPROVED_FROZEN_SQLITE_FILE> --approved-sha256 <APPROVED_SHA256>
   ```

   Require exit 0, matching receipt/schema, version 1 and zero table differences. Keep the migration report private. Use its exact `runtimePins` values in the next step. Remove `LENOG_MIGRATION_DATABASE_URL` from workspace Secrets after successful post-inspection and **before republishing**; verify it is absent from deployment secrets. Deployment secrets can sync from workspace on publish, so leaving a migration credential in workspace is not sufficient isolation. Do not revoke a credential shared with the runtime role blindly.

5. **Replit → Publishing → Adjust settings → Deployment secrets** (called Production app secrets in some views). Keep the reviewed production `DATABASE_URL`. Set all five pins from the verified report:

   ```text
   CRM_EXPECTED_PRODUCTION_HOST
   CRM_EXPECTED_PRODUCTION_PORT
   CRM_EXPECTED_PRODUCTION_DATABASE
   CRM_EXPECTED_PRODUCTION_SNAPSHOT_SHA256
   CRM_EXPECTED_PRODUCTION_SCHEMA_SHA256
   ```

   Check the existing Portal registration and production-only secrets without changing account mappings:

   ```text
   SSO_ISSUER
   SSO_CLIENT_ID
   SSO_CLIENT_SECRET
   SSO_REDIRECT_URI=https://lenog-crms.replit.app/api/auth/lenog/callback
   SSO_PORTAL_URL
   SESSION_SECRET (or supported CRM_SESSION_SECRET)
   ```

   Retrieve the registered client credentials from the Portal operator; do not generate a replacement client or session key blindly. `SSO_ISSUER` implies Portal-only auth; `CRM_AUTH_MODE=portal` may be explicit. Do not add `CRM_SNAPSHOT_DATABASE_URL`, `CRM_RECOVERY_APPROVED_SHA256`, `CRM_ALLOW_INITIAL_SETUP`, `LENOG_MIGRATION_DATABASE_URL`, or `CRM_PERSIST=0` to production.

6. **Run `npm run check:production` with the candidate production environment loaded securely.** It must exit 0. Running it against the development `DATABASE_URL` is expected to fail. Review the current `cloudrun`/Autoscale setting: the existing SQLite/snapshot architecture requires one continuously running writer; use the reviewed single-instance Reserved VM configuration. The worker lease rejects overlapping writers. This infrastructure setting and any cost change must be confirmed in Replit; `.replit` was not changed here.
7. **Republish / restart through Publishing**, retaining the existing domain and Portal Home link. Existing commands are build `npm ci --omit=dev --no-audit --no-fund && npm run build`, run `npm start`, port 5000. Inspect generated database migrations and cancel any proposed removal of `crm_snapshot` or `crm_recovery_receipts`. Do not enable automatic development-data copying or schema-reset options.
8. **Verify the actual published app before declaring readiness.** `/api/ready` must return 200 with healthy database/persistence; `/` must contain the CRM HTML, not the plain-text unavailable message. Check real Portal login, account/role restrictions, sidebar links, other modules and their counts, RFx KPIs, Excel/PDF downloads, and upload preview validation. Use a disposable database clone for committing import changes; production previews must remain uncommitted. Compare record counts/fingerprints to the approved source and verify a controlled production restart. If RFx was deliberately excluded from the approved initial dataset, import its workbook through the authorized preview/confirm flow separately.

Relevant operator references: [Replit Publishing and deployment secrets](https://docs.replit.com/features/publishing/overview), [deployment types](https://docs.replit.com/features/publishing/deployment-types). Existing project-specific migration and rollback details remain in `docs/production-migration-readiness.md`.

## Verification status

Published probes on 2026-11-13:

| Endpoint / function | Result |
| --- | --- |
| `/` | HTTP 200, plain-text unavailable placeholder; CRM not loaded |
| `/api/ready` | HTTP 503, `CRM_PRODUCTION_DATABASE_UNVERIFIED` |
| `/api/auth/status` | HTTP 503; real login blocked |
| Sidebar / RFx dashboard / KPI / upload / exports / other modules | Blocked by startup; not verified in production |
| Intended production DB read-only identity/TLS/durability/emptiness | Passed |

Final local verification: **302 tests passed, 0 failed, 0 skipped**. This run enabled the previously skipped production migration/durability rehearsals using a private consistent SQLite copy **only in disposable local PostgreSQL clusters**. It exercised production startup/restart, crash durability, single-writer fencing, role restrictions, Portal/SSO, existing modules and RFx parser/import/export logic. The dedicated Sourcing browser script also passed drag/drop, preview/confirmation, filtering/KPIs, details/history, Excel/PDF downloads and view/edit restrictions. Build and Git whitespace checks passed. No deployed restart was performed because deployment controls and candidate production secrets were unavailable.

Final published URL recheck at **2026-11-13 01:10:57 UTC**: root remained HTTP 200 with a plain-text unavailable placeholder; readiness, auth status, RFx KPI retrieval, both exports and Tenders returned HTTP 503. Published login/navigation/upload and business operation verification remain blocked. Production is **not ready**. Disposable PostgreSQL clusters and private temporary SQLite copies were used for all mutation tests; the real production endpoint received read-only inspection only.

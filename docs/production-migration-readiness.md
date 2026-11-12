# LENOG CRM — production migration readiness (prepared 2026-11-12)

Status: **source prepared and verified; NOT migrated.** No production database
exists yet, nothing has been imported, published or reconfigured. This file
holds no record contents or secrets. Detailed procedure, roles and grants:
`backups/production-recovery-2026-11-10T07-46-36Z-readiness/CONTROLLED-PRODUCTION-MIGRATION.txt`.

## 0. Live-use finding

The workspace (development) CRM is in active business use: at 01:29–01:30
UTC on 2026-11-12 an access-listed user imported trading quotes (1,869 →
2,389; 1 import, 26 updates, 2 creates audited). Any capture is therefore
stale as soon as staff edit again. A short, announced write freeze is
mandatory before the final capture, and edits must not continue in the
workspace after cutover (or they will be missing from production).

## 1. Sources (private, git-ignored, workspace only)

Folder: `backups/production-recovery-2026-11-12T01-38-16Z-candidate/` (current). The earlier
`…00-58-21Z-candidate/` is retained but **stale** (see §0).

| File | SHA-256 | Purpose |
| --- | --- | --- |
| `lenog-crm-2026-11-12T01-38-16Z.sqlite` | `cac5fbd9310b0383ff7d3579fbbcc563a21802a3297b56267b7c2de106eb671c` | Consistent copy of live `crm.db` at 01:38 UTC (identical content) |
| `lenog-crm-with-archive-2026-11-12T01-38-16Z.sqlite` | `e3c10dd110b11e84b8f6af782a5de8b1d414ec26e60d6554036cc2eaf3908d1a` | **Recommended migration source** (pending freeze/recapture): the copy + `crm_historical_archive` |
| `*.sha256`, `*.manifest.json`, `offline-manifest*.json`, `source-inventory.json` | — | Checksums, build manifest, offline import plans, cross-source inventory |

Other preserved copies (unchanged): pre-proposal-removal backup
`backups/proposal-cleanup-2026-11-12T00-30-08-540303Z/`, 11-10 readiness and
recovery bundles, 10-26 archive, 10-15 equipment-rate archive.

## 2. What the recommended source contains

Live application data (35 tables, identical to `crm.db`; all IDs, statuses,
relationships and audit rows unchanged): clients 10, contacts 8,
opportunities 1 (OPP-022), proposals 0, tenders 55 (legacy table 45),
trading quotations 2,389 (legacy trading_deals table 1,869), visits 12, customer POs 278,
supplier POs 588, PO monitoring 749, BAPTEEC BOM 936 / inquiry 169,
SWEC codes 228, users 4 (4 active, 3 admin, permissions unchanged), audit 116.

Historical archive (`crm_historical_archive`, 229 rows, read-only records):

| Kind | Rows | Source |
| --- | --- | --- |
| opportunity | 10 (OPP-006, 008, 009, 011, 014, 015, 016, 018, 019, 020) | 10-26 archive |
| opportunity-draft | 1 (OPP-021) | preserved draft |
| equipment-rate imports / items / versions | 2 / 92 / 124 | 10-15 equipment archive |

Each row keeps the original identifier, status and full record JSON (with a
per-row SHA-256), source file and source checksum; workbook BLOBs are stored
byte-for-byte. Archived opportunities are **not** in the live opportunities
collection and archived rates are **not** in the live rate tables, so nothing
historical becomes active. There is no UI for the archive yet; it is queryable
by administrators in the database.

Deliberately not re-added: 5 dummy proposals PRO-2025-029/035/039/043/047
(removal approved 2026-11-12; pre-removal backup retained). The equipment
archive's 2 audit rows are already in live `activity_log` (IDs 38, 42).

## 3. Verification performed (workspace, simulated production)

- Integrity `ok`, 0 foreign-key violations (8 declared), CRM snapshot validator accepts.
- Independent field-by-field comparison of all 229 archive rows against the
  11-10 reconciliation list: all match; workbook BLOBs byte-identical.
- All 35 base tables hash-identical to live `crm.db`.
- Restore test (SQLite online backup → fresh file): identical, table by table.
- Production rehearsals on isolated disposable PostgreSQL (crash, redeploy,
  reconnection, single-writer handover, restart): 10/10 on the 01:38
  archive-inclusive source (and on the earlier sources).
- Offline import plan generated (`PLANNED`, no database created).

Not yet performed (requires the real destination): actual import, read-only
verification of the committed production image, production `/api/ready`.

## 4. Approvals required before migration

1. Freeze CRM edits, recapture, rebuild with
   `scripts/build-archive-migration-source.js`, and approve that final file by
   its SHA-256. The 01:38 file above is only valid if no edits happen after it.
2. Off-platform copy: download the source + `.sha256`, verify, restore once.
3. Destination provisioned and identified (below).

## 5. Replit / database configuration (manual, may incur cost — needs approval)

Not possible from the workspace: there is no Replit CLI/API for provisioning,
deployment type or production secrets here.

1. **Database.** Recommended: a dedicated external managed PostgreSQL 16 with a
   direct (non-pooled) TLS endpoint, point-in-time restore, separate migration
   and runtime roles, database name e.g. `lenog_crm_production`. Replit's
   publish step does not manage external databases. If a Replit-managed
   production database is used instead, review every publish-time SQL
   statement and refuse any `DROP` (the development database is empty, so a
   schema diff could target the snapshot tables).
2. **Import** (runbook steps 8–10): `node scripts/migrate-snapshot.js --execute
   --source <final approved file> --approved-sha256 <its SHA-256> --connection-env
   LENOG_MIGRATION_DATABASE_URL --expected-host … --expected-port …
   --expected-database lenog_crm_production --output <new report>`. Refuses
   non-empty targets; never creates databases.
3. **Production secrets** (Deployments → production only): `DATABASE_URL`
   (runtime role), `CRM_EXPECTED_PRODUCTION_HOST/PORT/DATABASE/SNAPSHOT_SHA256/SCHEMA_SHA256`
   from the import report; Portal SSO: `SSO_ISSUER`, `SSO_CLIENT_ID`,
   `SSO_CLIENT_SECRET`, `SSO_REDIRECT_URI`, `SSO_PORTAL_URL`, `SESSION_SECRET`
   (see `docs/crm-sso-contract.md`). Must be absent: `CRM_SNAPSHOT_DATABASE_URL`,
   `CRM_RECOVERY_APPROVED_SHA256`, `CRM_ALLOW_INITIAL_SETUP`, `CRM_PORTAL_ALLOW_GET_LAUNCH`.
4. **Deployment type.** Current: `cloudrun` (Autoscale). Required: one always-on
   instance (Reserved VM) — the CRM allows exactly one writer. Keep the same
   project and `https://lenog-crms.replit.app/`. Build `npm ci --omit=dev
   --no-audit --no-fund && npm run build`, run `npm start`, port 5000.
5. `npm run check:production` with the production values must exit 0.

## 6. Cutover and verification

Freeze edits → final capture if anything changed → import → read-only verify →
set secrets → publish (approved) → `/api/ready` 200 → check users/permissions,
counts above, customer/supplier POs, quotations, tenders, workbook downloads →
fresh-container restart → Portal pilot launch → `CRM_AUTH_MODE=portal`.

## 7. Rollback

- Before live writes: stop the new deployment; keep the destination and logs;
  revert configuration. The workspace `crm.db` and all backups stay untouched.
- After live writes: freeze/drain; export the **latest** production snapshot
  first; prefer a code-only rollback against that latest data. Never restore
  the 11-12 source over newer records. If needed, restore/PITR into a separate
  recovery database, reconcile, and get approval before switching.
- Keep the public URL unchanged throughout.

# LENOG CRM — production database readiness and migration procedure

Status (2026-11-12): **source captured and verified; destination not
provisioned; NOT migrated, NOT published.** Inventory and checksums:
`docs/production-database-inventory.md`. Background on roles, grants and
rollback: `backups/production-recovery-2026-11-10T07-46-36Z-readiness/CONTROLLED-PRODUCTION-MIGRATION.txt`.
This file holds no record contents or secrets.

## 0. Live-use finding (blocking)

The workspace (development) CRM is in daily business use. On 2026-11-12
staff imported trading quotes (01:29–01:30 UTC; 1,869 → 2,389) and customer
PO / PO-monitoring data (01:43–02:00 UTC; 278 → 306 and 749 → 802). Every
capture goes stale at the next edit. An **announced write freeze** is
mandatory for the final capture, and after cutover staff must work only in
production (later workspace edits would not reach production).

## 1. Architecture (unchanged)

The CRM runs on SQLite inside the container; one PostgreSQL row
(`public.crm_snapshot`) holds the durable image, with an initialization
receipt (`public.crm_recovery_receipts`). Production refuses to start without
a verified snapshot, refuses the development database (`helium`/`heliumdb`),
pooled endpoints and routing overrides, and allows one writer at a time.

## 2. Current source (private, git-ignored)

Folder `backups/production-recovery-2026-11-12T02-13-11Z-candidate/`:

| File | SHA-256 |
| --- | --- |
| `lenog-crm-2026-11-12T02-13-11Z.sqlite` (capture of live `crm.db`) | `a3325a06f64c3490d734a49d2e2966a9de6bac3596a58544b73450572b065209` |
| `lenog-crm-with-archive-2026-11-12T02-13-11Z.sqlite` (**migration source**) | `7de84cec5adc67e866551b7dfbb9f5cbacc841620f3160477df797ed3a10834f` |

Valid only while no CRM edits happen after 02:13 UTC; otherwise recapture
(§5 step 2). Earlier candidates (00:58, 01:38) are retained and stale; they
contain no records missing from the current capture. Other preserved copies:
pre-proposal-removal backup, 11-10 readiness/recovery bundles, 10-26 archive,
10-15 equipment-rate archive.

Contents: all 35 application tables identical to live `crm.db` (IDs,
statuses, relationships, users/permissions, audit unchanged) plus the
read-only `crm_historical_archive` (229 rows: 10 historical opportunities
OPP-006…020 and the OPP-021 draft with original statuses; equipment-rate
archive 2 imports / 92 items / 124 versions, BLOBs byte-for-byte). Nothing
archived is placed in live collections or tables. Not re-added: 5 dummy
proposals removed with approval on 11-12 (backup retained).

## 3. Verification performed (workspace / isolated — not production)

- Capture identical to live `crm.db` table by table; integrity `ok`; 0 FK
  violations (8 declared); restore into a fresh file identical.
- Archive rows match the 11-10 reconciliation list field by field; BLOBs
  byte-identical; CRM snapshot validator accepts the file (37 tables).
- **Full procedure dry run on isolated, disposable PostgreSQL 16** with the
  real migration source: pre-inspection (empty, durable; only TLS flagged —
  the local fixture has no TLS) → approved `--execute` import →
  post-inspection (version 1, 37 tables, 0 table differences, committed image
  = approved SHA-256) → repeat import refused (`CRM_MIGRATION_TARGET_NOT_EMPTY`).
- Production rehearsals (crash, redeploy, reconnection, single-writer
  handover, restart) on isolated PostgreSQL with this source: pass.
- `scripts/inspect-production-target.js` refuses the workspace
  `DATABASE_URL` (`CRM_DEVELOPMENT_DATABASE_FORBIDDEN`) **without connecting**.

Not performed: anything against a real production database (none exists).

## 4. Approvals required

1. Dataset: live data + the 229 archived historical records; dummy proposals stay removed.
2. Write-freeze window and owner.
3. Final migration source approved by its SHA-256 (after §5 step 2).
4. Off-platform backup verified (downloaded, checksum checked, restored once).
5. Destination provisioned and identified (host, port, database), with backup/PITR; cost approved.
6. Single always-on instance (Reserved VM); cost approved.
7. Manual publishing approval.

## 5. Exact procedure (operator; each step only after its approval)

1. **Provision** (Replit UI or external provider console — not possible from
   the workspace): an EMPTY dedicated PostgreSQL 16 database
   `lenog_crm_production`, **direct TLS endpoint** (not a pooler), PITR/backups
   on, separate migration and runtime roles (runtime: CONNECT, USAGE,
   SELECT/UPDATE on `crm_snapshot`, SELECT on `crm_recovery_receipts`).
   Recommended: an external managed provider — Replit's publish step
   generates SQL to make a Replit-managed production schema match the (empty)
   development database and could propose dropping the snapshot tables. If a
   Replit-managed database is used, refuse every generated `DROP`.
2. **Freeze and capture** (≈2 minutes, workspace shell):
   ```sh
   TS=$(date -u +%Y-%m-%dT%H-%M-%SZ); D=backups/production-recovery-$TS-final; mkdir -m 700 $D
   node -e 'const D=require("better-sqlite3");const s=new D("crm.db",{readonly:true});s.backup(process.argv[1]).then(()=>{s.close();const b=new D(process.argv[1]);b.pragma("journal_mode = DELETE");b.close()})' $D/lenog-crm-$TS.sqlite
   H=backups/production-recovery-2026-11-10T07-46-36Z-readiness/historical
   node scripts/build-archive-migration-source.js --base $D/lenog-crm-$TS.sqlite \
     --opportunities backups/crm-before-tender-new-only-2026-10-26T08-37-50-193Z.db \
     --equipment backups/equipment-rates-2026-10-15T00-35-41-393Z/equipment-rates.sqlite \
     --draft $H/OPP-021-preserved.json --output $PWD/$D/lenog-crm-with-archive-$TS.sqlite
   (cd $D && sha256sum *.sqlite > SHA256SUMS && cat SHA256SUMS)
   ```
   Approve the `-with-archive-` file by its SHA-256. Download it with
   `SHA256SUMS` off-platform; verify and restore once.
3. **Pre-inspect** (read-only). Supply the migration role only in this shell:
   `export LENOG_MIGRATION_DATABASE_URL=…` (never in `DATABASE_URL`, files or chat).
   ```sh
   node scripts/inspect-production-target.js --phase pre --connection-env LENOG_MIGRATION_DATABASE_URL \
     --expected-host <host> --expected-port <port> --expected-database lenog_crm_production
   ```
   Must exit 0 (empty, TLS, durable, identity matches).
4. **Import** (once):
   ```sh
   node scripts/migrate-snapshot.js --execute --source <approved file> --approved-sha256 <sha> \
     --connection-env LENOG_MIGRATION_DATABASE_URL --expected-host <host> --expected-port <port> \
     --expected-database lenog_crm_production --output <new report path>
   ```
   Stdout shows `status` only; the **report file** holds `destinationSHA256`
   and `runtimePins`. If the connection drops near COMMIT, run step 5 — never
   retry blindly (the tool refuses non-empty targets).
5. **Post-inspect** (read-only): as step 3 with `--phase post --source
   <approved file> --approved-sha256 <sha>`. Must exit 0: version 1, receipt
   present, committed image = approved SHA-256, 0 table differences.
6. **Clean up**: `unset LENOG_MIGRATION_DATABASE_URL`; revoke or rotate the
   migration role's password; keep the report file private.
7. **Production Secrets** (Deployments, production only):
   - `DATABASE_URL` = runtime role, direct TLS endpoint
   - `CRM_EXPECTED_PRODUCTION_HOST`, `_PORT`, `_DATABASE`, `_SNAPSHOT_SHA256`, `_SCHEMA_SHA256` = `runtimePins` from the report
   - SSO: `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_REDIRECT_URI`, `SSO_PORTAL_URL`, `SESSION_SECRET` (`docs/crm-sso-contract.md`)
   - Must be **absent**: `CRM_SNAPSHOT_DATABASE_URL`, `CRM_RECOVERY_APPROVED_SHA256`,
     `CRM_ALLOW_INITIAL_SETUP`, `CRM_PERSIST=0`, `CRM_PORTAL_ALLOW_GET_LAUNCH`, `LENOG_MIGRATION_DATABASE_URL`
   - Leave the workspace (development) `DATABASE_URL` unchanged.
8. **Deployment**: single always-on instance (Reserved VM), same project and
   URL `https://lenog-crms.replit.app/`; build `npm ci --omit=dev --no-audit
   --no-fund && npm run build`; run `npm start`; port 5000; health `/api/ready`.
   `npm run check:production` with the production values must exit 0.
9. **Publish** (approved), then verify: `/api/ready` 200 with healthy
   persistence; counts in `docs/production-database-inventory.md`;
   users/permissions; customer/supplier POs, quotations, tenders, workbook
   downloads; a controlled restart; LOS pilot sign-in (contract §6).
10. End the freeze **in production only**; announce that the workspace CRM is
    no longer the working system.

## 5b. Replit-managed production database (provisioned 2026-11-12)

Replit created the production database at publish. It is Replit-managed
PostgreSQL on a Neon **direct** endpoint
(`ep-divine-recipe-aollze0y.c-2.ap-southeast-1.aws.neon.tech`), separate from
the development database (`helium`/`heliumdb`), and its `DATABASE_URL` is
injected into the deployment automatically. The published CRM now stops at
`CRM_PRODUCTION_DATABASE_UNVERIFIED` (identity pins not yet set) — correct.

1. Make the connection available to the workspace **for the migration only**:
   Secrets → add `LENOG_MIGRATION_DATABASE_URL` = the production `DATABASE_URL`
   (copy from Publishing → Production app secrets). Never paste it into chat or files.
2. Read-only identity and emptiness check (value never printed):
   ```sh
   replit secrets exec --keys LENOG_MIGRATION_DATABASE_URL -- node scripts/inspect-production-target.js \
     --phase pre --connection-env LENOG_MIGRATION_DATABASE_URL \
     --expected-host ep-divine-recipe-aollze0y.c-2.ap-southeast-1.aws.neon.tech --expected-port <port> --expected-database <name>
   ```
3. After Step 1 approvals: import and post-inspect the same way (§5 steps 4–5),
   then **delete** `LENOG_MIGRATION_DATABASE_URL` from workspace Secrets.
4. Production app secrets: add the 5 `CRM_EXPECTED_PRODUCTION_*` pins from the
   import report (keep Replit's `DATABASE_URL`), plus `SSO_*`.
5. Verified 2026-11-12 (read-only pre-inspection, exit 0): database `neondb`,
   port 5432, PostgreSQL 16.15, 0 relations; client TLS 1.3 with the
   certificate verified for the host (Neon's proxy terminates TLS, so the
   server-side `pg_stat_ssl` shows false); durability mode `neon-safekeepers`
   (`fsync=off` by Neon design, `synchronous_commit=on`,
   `synchronous_standby_names=walproposer`, `neon.safekeepers` set). Any other
   `fsync=off` server is still refused. Pins: `CRM_EXPECTED_PRODUCTION_HOST=`
   the host above, `_PORT=5432`, `_DATABASE=neondb`.
6. The Replit-provided credential is the database owner (no separate runtime
   role) — an accepted deviation from the least-privilege plan.
7. **Every publish:** read "Generated migrations to apply to production
   database". Development has no tables, so any statement touching
   `crm_snapshot` or `crm_recovery_receipts` (e.g. `DROP TABLE`) must be
   **cancelled** — approving it deletes the CRM data and cannot be recalled.

## 6. Rollback

- Before live writes: stop the new deployment, keep the destination and
  logs, revert configuration. Workspace `crm.db` and all backups untouched.
- After live writes: freeze/drain; export the **latest** production snapshot
  first; prefer a code-only rollback against that latest data. Never restore
  an older capture over newer records. If needed, restore/PITR into a
  separate recovery database, reconcile, approve, then switch.
- The public URL stays unchanged throughout.

Equipment-only recovery backup

Verified before deletion: {"equipment_rate_items":92,"equipment_rate_imports":2,"equipment_rate_versions":124,"equipment_activity_log":2}
SHA-256: ec9e5f6f071a15d0646e3245872a091d0ff2dd082e9f6783b378ddaa7c196764

Keep this folder private. It includes supplier quotations, original workbooks and revision actors.
To recover: stop equipment writes and back up current equipment data first. Verify the SQLite file SHA-256 against manifest.json.
Run from the CRM workspace: sqlite3 -bail crm.db < backups/equipment-rates-2026-10-15T00-35-41-393Z/restore.sql
The equipment tables must be empty; if new records exist, reconcile them before restoring. Do not delete or replace the shared database.
restore.sql restores only the three equipment tables. The shared activity_log was not deleted; equipment_activity_log is an archival copy only.
If the folder moves, update the ATTACH path in restore.sql.

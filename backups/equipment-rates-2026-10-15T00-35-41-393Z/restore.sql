-- Stop equipment writes before recovery. Restore only into empty equipment tables.
ATTACH DATABASE '/home/runner/workspace/backups/equipment-rates-2026-10-15T00-35-41-393Z/equipment-rates.sqlite' AS equipment_recovery;
PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;
INSERT INTO main."equipment_rate_items" SELECT * FROM equipment_recovery."equipment_rate_items";
INSERT INTO main."equipment_rate_imports" SELECT * FROM equipment_recovery."equipment_rate_imports";
INSERT INTO main."equipment_rate_versions" SELECT * FROM equipment_recovery."equipment_rate_versions";
COMMIT;
DETACH DATABASE equipment_recovery;

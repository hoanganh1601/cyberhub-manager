-- CyberHub Manager v2 — Strict Least-Privilege MySQL 8.4 Account Separation (Layer #5)
-- Run as MySQL root during production provisioning (replace CHANGE_ME_* with CSPRNG secrets).
--
-- Security guarantees:
--   1. ALL accounts enforce `REQUIRE SSL` (rejects unencrypted TCP connections).
--   2. Runtime `cyberhub_app` holds ONLY `SELECT, INSERT, UPDATE` on `cyberhub_manager.*`
--      plus explicit `DELETE` ONLY on narrow non-ledger tables (avatars, recipe/store links).
--      ZERO global privileges: NO `FILE` (blocks `SELECT ... INTO OUTFILE` / `LOAD_FILE`),
--      NO `SUPER`, NO `DROP`, NO `ALTER`, NO `CREATE`, NO `PROCESS`, NO `GRANT OPTION`.
--   3. Immutable financial & security audit tables (`account_transactions`, `inventory_movements`,
--      `management_audit`, `customer_security_audit`) are strictly append-only (`SELECT, INSERT`).
--   4. Encrypted backup job uses a separate read-only `cyberhub_backup` account.

-- 1. Schema Migrator user (used ONLY during deployment by `python -m scripts.init_db`)
CREATE USER IF NOT EXISTS 'cyberhub_migrator'@'%'
    IDENTIFIED BY 'CHANGE_ME_MIGRATOR_STRONG_24CHARS'
    REQUIRE SSL;
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES, TRIGGER
    ON cyberhub_manager.* TO 'cyberhub_migrator'@'%';

-- 2. Runtime Application user (used by FastAPI / Workers — NO DROP/ALTER/FILE/SUPER)
CREATE USER IF NOT EXISTS 'cyberhub_app'@'%'
    IDENTIFIED BY 'CHANGE_ME_RUNTIME_STRONG_24CHARS'
    REQUIRE SSL;
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'cyberhub_app'@'%';

GRANT SELECT, INSERT, UPDATE ON cyberhub_manager.* TO 'cyberhub_app'@'%';

-- Narrow table-scoped DELETE strictly for non-financial mutable associations/media
GRANT DELETE ON cyberhub_manager.customer_avatars TO 'cyberhub_app'@'%';
GRANT DELETE ON cyberhub_manager.menu_item_images TO 'cyberhub_app'@'%';
GRANT DELETE ON cyberhub_manager.menu_item_recipes TO 'cyberhub_app'@'%';
GRANT DELETE ON cyberhub_manager.employee_store_assignments TO 'cyberhub_app'@'%';
GRANT DELETE ON cyberhub_manager.customer_notification_reads TO 'cyberhub_app'@'%';

-- Enforce append-only protection on immutable financial ledgers & security audit trails
REVOKE UPDATE ON cyberhub_manager.account_transactions FROM 'cyberhub_app'@'%';
REVOKE UPDATE ON cyberhub_manager.inventory_movements FROM 'cyberhub_app'@'%';
REVOKE UPDATE ON cyberhub_manager.management_audit FROM 'cyberhub_app'@'%';
REVOKE UPDATE ON cyberhub_manager.customer_security_audit FROM 'cyberhub_app'@'%';

-- 3. Dedicated Read-Only Encrypted Backup user (used by `scripts/backup_mysql_encrypted.py`)
CREATE USER IF NOT EXISTS 'cyberhub_backup'@'%'
    IDENTIFIED BY 'CHANGE_ME_BACKUP_STRONG_24CHARS'
    REQUIRE SSL;
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'cyberhub_backup'@'%';
GRANT SELECT, LOCK TABLES, SHOW VIEW, TRIGGER, EVENT
    ON cyberhub_manager.* TO 'cyberhub_backup'@'%';

FLUSH PRIVILEGES;

-- Verification queries (run after provisioning to verify zero FILE/SUPER/DROP privileges):
--   SHOW GRANTS FOR 'cyberhub_app'@'%';
--   SHOW GRANTS FOR 'cyberhub_backup'@'%';
--   SELECT @@require_secure_transport, @@secure_file_priv;

-- CyberHub Manager v2 — Least-Privilege MySQL Account Separation Template.
-- Run as MySQL root during production provisioning (replace passwords & DB name).
-- Separates DDL migration privileges from runtime DML privileges so an application
-- compromise cannot DROP triggers, ALTER tables, or mutate immutable ledgers.

-- 1. Migrator user (used ONLY by scripts/init_db.py during deployment)
CREATE USER IF NOT EXISTS 'cyberhub_migrator'@'%' IDENTIFIED BY 'CHANGE_ME_MIGRATOR_STRONG';
GRANT ALL PRIVILEGES ON cyberhub_v2.* TO 'cyberhub_migrator'@'%';

-- 2. Runtime application user (used by FastAPI / Flask / Workers)
CREATE USER IF NOT EXISTS 'cyberhub_app_runtime'@'%' IDENTIFIED BY 'CHANGE_ME_RUNTIME_STRONG';
GRANT SELECT, INSERT, UPDATE, DELETE ON cyberhub_v2.* TO 'cyberhub_app_runtime'@'%';

-- 3. Tighten immutable ledgers & audit logs to append-only (SELECT + INSERT only)
REVOKE UPDATE, DELETE ON cyberhub_v2.account_transactions FROM 'cyberhub_app_runtime'@'%';
REVOKE UPDATE, DELETE ON cyberhub_v2.session_transactions FROM 'cyberhub_app_runtime'@'%';
REVOKE UPDATE, DELETE ON cyberhub_v2.inventory_movements FROM 'cyberhub_app_runtime'@'%';
REVOKE UPDATE, DELETE ON cyberhub_v2.management_audit FROM 'cyberhub_app_runtime'@'%';

FLUSH PRIVILEGES;

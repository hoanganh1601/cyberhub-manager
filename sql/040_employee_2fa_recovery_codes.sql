-- 040_employee_2fa_recovery_codes.sql
-- Store salted SHA-256 hashes of one-time 2FA recovery codes (JSON array)
-- so privileged staff can recover access safely if their authenticator device is lost.

ALTER TABLE employees
    ADD COLUMN totp_recovery_hashes TEXT NULL AFTER totp_enabled_at;

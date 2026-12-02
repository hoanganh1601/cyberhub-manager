-- 038_p2_security_2fa_and_privacy_consent.sql
-- Add encrypted RFC 6238 TOTP 2FA columns for privileged employees and
-- Decree 13/2023/ND-CP privacy consent tracking for customer accounts.

ALTER TABLE employees
    ADD COLUMN totp_secret VARCHAR(255) NULL AFTER must_change_password,
    ADD COLUMN totp_enabled BOOLEAN NOT NULL DEFAULT FALSE AFTER totp_secret,
    ADD COLUMN totp_enabled_at DATETIME NULL AFTER totp_enabled;

ALTER TABLE customers
    ADD COLUMN privacy_consent_version VARCHAR(32) NULL AFTER status,
    ADD COLUMN privacy_consent_at DATETIME NULL AFTER privacy_consent_version;

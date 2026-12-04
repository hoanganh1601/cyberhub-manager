-- 039_encrypt_customer_pii_and_blind_indexes.sql
-- Upgrade customers.phone and customers.email to store AES-256-CTR + HMAC-SHA256
-- authenticated ciphertext (`enc:v1:...`), backed by non-reversible HMAC-SHA256
-- blind indexes (`phone_hash`, `email_hash`) for global uniqueness & exact lookup
-- and `phone_last4` for fast counter lookup without storing plaintext PII in SQL.

ALTER TABLE customers
    DROP CHECK chk_customers_phone_format,
    DROP INDEX uq_customers_phone,
    DROP INDEX uq_customers_email,
    MODIFY COLUMN phone VARCHAR(255) NOT NULL,
    MODIFY COLUMN email VARCHAR(512) NULL,
    ADD COLUMN phone_hash CHAR(64) NULL AFTER phone,
    ADD COLUMN phone_last4 CHAR(4) NULL AFTER phone_hash,
    ADD COLUMN email_hash CHAR(64) NULL AFTER email,
    ADD CONSTRAINT uq_customers_phone_hash UNIQUE (phone_hash),
    ADD CONSTRAINT uq_customers_email_hash UNIQUE (email_hash),
    ADD INDEX idx_customers_phone_last4 (phone_last4),
    ADD CONSTRAINT chk_customers_phone_value
        CHECK (phone LIKE 'enc:v1:%' OR REGEXP_LIKE(phone, '^0[0-9]{9}$', 'c'));

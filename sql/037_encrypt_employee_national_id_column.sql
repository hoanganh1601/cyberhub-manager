-- 037_encrypt_employee_national_id_column.sql
-- Expand `employee_profiles.national_id` from VARCHAR(20) to VARCHAR(255) to store
-- application-layer AES-256-CTR + HMAC-SHA256 authenticated ciphertext (`enc:v1:...`).
-- Legacy plaintext values remain transparently readable and are upgraded on next save.

ALTER TABLE employee_profiles
    MODIFY COLUMN national_id VARCHAR(255) NULL;

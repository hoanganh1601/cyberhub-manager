-- Migration 033: Rotating refresh token sessions for Dual Auth (Web Cookie + Mobile Bearer JWT).
-- Split into two explicit tables (employee_refresh_tokens & customer_refresh_tokens) so every
-- principal reference is protected by a real FOREIGN KEY (strict 3NF, zero polymorphic FKs).

SET NAMES utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE TABLE employee_refresh_tokens (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    employee_id BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    token_family_id CHAR(36) NOT NULL,
    auth_version BIGINT UNSIGNED NOT NULL DEFAULT 0,
    client_type VARCHAR(16) NOT NULL DEFAULT 'WEB',
    device_label VARCHAR(120) NOT NULL DEFAULT '',
    expires_at DATETIME NOT NULL,
    rotated_at DATETIME NULL,
    revoked_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT pk_employee_refresh_tokens PRIMARY KEY (id),
    CONSTRAINT uq_emp_refresh_token_hash UNIQUE (token_hash),
    CONSTRAINT fk_emp_refresh_employee
        FOREIGN KEY (employee_id) REFERENCES employees (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT chk_emp_refresh_client_type CHECK (client_type IN ('WEB', 'MOBILE')),
    CONSTRAINT chk_emp_refresh_hash_len CHECK (CHAR_LENGTH(token_hash) = 64),
    CONSTRAINT chk_emp_refresh_family_len CHECK (CHAR_LENGTH(token_family_id) = 36),
    CONSTRAINT chk_emp_refresh_expiry CHECK (expires_at > created_at)
) ENGINE=InnoDB
  DEFAULT CHARACTER SET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX idx_emp_refresh_employee ON employee_refresh_tokens (employee_id, revoked_at);
CREATE INDEX idx_emp_refresh_family ON employee_refresh_tokens (token_family_id);
CREATE INDEX idx_emp_refresh_expires ON employee_refresh_tokens (expires_at);

CREATE TABLE customer_refresh_tokens (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    account_id BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    token_family_id CHAR(36) NOT NULL,
    auth_version BIGINT UNSIGNED NOT NULL DEFAULT 0,
    client_type VARCHAR(16) NOT NULL DEFAULT 'WEB',
    device_label VARCHAR(120) NOT NULL DEFAULT '',
    expires_at DATETIME NOT NULL,
    rotated_at DATETIME NULL,
    revoked_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT pk_customer_refresh_tokens PRIMARY KEY (id),
    CONSTRAINT uq_cus_refresh_token_hash UNIQUE (token_hash),
    CONSTRAINT fk_cus_refresh_account
        FOREIGN KEY (account_id) REFERENCES accounts (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT chk_cus_refresh_client_type CHECK (client_type IN ('WEB', 'MOBILE')),
    CONSTRAINT chk_cus_refresh_hash_len CHECK (CHAR_LENGTH(token_hash) = 64),
    CONSTRAINT chk_cus_refresh_family_len CHECK (CHAR_LENGTH(token_family_id) = 36),
    CONSTRAINT chk_cus_refresh_expiry CHECK (expires_at > created_at)
) ENGINE=InnoDB
  DEFAULT CHARACTER SET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX idx_cus_refresh_account ON customer_refresh_tokens (account_id, revoked_at);
CREATE INDEX idx_cus_refresh_family ON customer_refresh_tokens (token_family_id);
CREATE INDEX idx_cus_refresh_expires ON customer_refresh_tokens (expires_at);

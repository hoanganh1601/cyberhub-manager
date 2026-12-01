-- CyberHub v2: Dynamic NAPAS VietQR Payment Accounts, Payment Intents & Idempotent Bank Webhooks.
-- Target database: MySQL 8.4 (InnoDB, utf8mb4, strict 3NF).

SET NAMES utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------------
-- 1. store_payment_accounts: 1-to-1 public VietQR receiving bank config per store
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS store_payment_accounts (
    store_id BIGINT UNSIGNED NOT NULL,
    bank_bin VARCHAR(10) NOT NULL,
    bank_short_name VARCHAR(24) NOT NULL,
    bank_name VARCHAR(100) NOT NULL,
    account_number VARCHAR(32) NOT NULL,
    account_holder VARCHAR(100) NOT NULL,
    transfer_prefix VARCHAR(16) NOT NULL DEFAULT 'CYBERHUB',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    updated_by BIGINT UNSIGNED NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    CONSTRAINT pk_store_payment_accounts PRIMARY KEY (store_id),
    CONSTRAINT fk_store_payment_accounts_store
        FOREIGN KEY (store_id) REFERENCES stores (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_store_payment_accounts_employee
        FOREIGN KEY (updated_by) REFERENCES employees (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,

    CONSTRAINT chk_spa_bank_bin CHECK (bank_bin REGEXP '^[0-9]{6,10}$'),
    CONSTRAINT chk_spa_account_number CHECK (CHAR_LENGTH(TRIM(account_number)) BETWEEN 4 AND 32),
    CONSTRAINT chk_spa_account_holder CHECK (CHAR_LENGTH(TRIM(account_holder)) BETWEEN 2 AND 100),
    CONSTRAINT chk_spa_transfer_prefix CHECK (transfer_prefix REGEXP '^[A-Z0-9]{2,16}$'),
    CONSTRAINT chk_spa_is_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB
  DEFAULT CHARACTER SET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------------
-- 2. payment_intents: VietQR transfer payment intents with immutable bank snapshot
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_intents (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    code VARCHAR(24) NOT NULL,
    store_id BIGINT UNSIGNED NOT NULL,
    purpose VARCHAR(20) NOT NULL,
    customer_id BIGINT UNSIGNED NULL,
    account_id BIGINT UNSIGNED NULL,
    pos_order_id BIGINT UNSIGNED NULL,
    created_by_employee_id BIGINT UNSIGNED NULL,
    expected_amount BIGINT UNSIGNED NOT NULL,
    received_amount BIGINT UNSIGNED NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    bank_bin VARCHAR(10) NOT NULL,
    bank_short_name VARCHAR(24) NOT NULL,
    bank_name VARCHAR(100) NOT NULL,
    account_number VARCHAR(32) NOT NULL,
    account_holder VARCHAR(100) NOT NULL,
    transfer_content VARCHAR(64) NOT NULL,
    qr_payload TEXT NOT NULL,
    settled_via VARCHAR(24) NULL,
    external_tx_id VARCHAR(120) NULL,
    settled_by_employee_id BIGINT UNSIGNED NULL,
    expires_at DATETIME NOT NULL,
    paid_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    CONSTRAINT pk_payment_intents PRIMARY KEY (id),
    CONSTRAINT uq_payment_intents_code UNIQUE (code),
    INDEX idx_payment_intents_store_status (store_id, status, created_at),
    INDEX idx_payment_intents_account_status (account_id, status, created_at),
    INDEX idx_payment_intents_order_status (pos_order_id, status),
    INDEX idx_payment_intents_expires (status, expires_at),

    CONSTRAINT fk_payment_intents_store
        FOREIGN KEY (store_id) REFERENCES stores (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_payment_intents_customer
        FOREIGN KEY (customer_id) REFERENCES customers (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_payment_intents_account
        FOREIGN KEY (account_id) REFERENCES accounts (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_payment_intents_pos_order
        FOREIGN KEY (pos_order_id) REFERENCES menu_orders (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_payment_intents_created_by
        FOREIGN KEY (created_by_employee_id) REFERENCES employees (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_payment_intents_settled_by
        FOREIGN KEY (settled_by_employee_id) REFERENCES employees (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,

    CONSTRAINT chk_pi_purpose CHECK (purpose IN ('TOP_UP', 'POS_ORDER')),
    CONSTRAINT chk_pi_status CHECK (status IN ('PENDING', 'PAID', 'UNDERPAID', 'EXPIRED', 'CANCELLED')),
    CONSTRAINT chk_pi_expected_amount CHECK (expected_amount > 0),
    CONSTRAINT chk_pi_target CHECK (
        (purpose = 'TOP_UP' AND customer_id IS NOT NULL AND account_id IS NOT NULL AND pos_order_id IS NULL)
        OR (purpose = 'POS_ORDER' AND pos_order_id IS NOT NULL)
    )
) ENGINE=InnoDB
  DEFAULT CHARACTER SET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------------
-- 3. payment_webhook_events: immutable idempotency & audit ledger for webhooks
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_webhook_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    provider VARCHAR(24) NOT NULL,
    external_tx_id VARCHAR(120) NOT NULL,
    intent_id BIGINT UNSIGNED NULL,
    matched_code VARCHAR(24) NULL,
    amount BIGINT UNSIGNED NOT NULL,
    transfer_content VARCHAR(255) NOT NULL DEFAULT '',
    account_number VARCHAR(32) NOT NULL DEFAULT '',
    outcome VARCHAR(24) NOT NULL,
    raw_payload JSON NOT NULL,
    received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT pk_payment_webhook_events PRIMARY KEY (id),
    CONSTRAINT uq_payment_webhook_provider_tx UNIQUE (provider, external_tx_id),
    INDEX idx_payment_webhook_intent (intent_id, received_at),

    CONSTRAINT fk_payment_webhook_intent
        FOREIGN KEY (intent_id) REFERENCES payment_intents (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,

    CONSTRAINT chk_pwe_provider CHECK (provider IN ('SEPAY', 'PAYOS', 'GENERIC', 'DEMO')),
    CONSTRAINT chk_pwe_outcome CHECK (
        outcome IN ('SETTLED', 'DUPLICATE', 'UNDERPAID', 'UNMATCHED', 'EXPIRED', 'ALREADY_PAID')
    )
) ENGINE=InnoDB
  DEFAULT CHARACTER SET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

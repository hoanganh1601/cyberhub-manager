-- CyberHub v2 Stage 2:
-- 1. Multi-rate machine transfer history (`session_segments`) with per-segment rate snapshots.
-- 2. Maker-Checker invoice refunds (`invoice_refunds`) with strict Separation of Duties (SoD).
-- 3. Immutable `INVOICE_REFUND` ledger transaction support on `account_transactions`.

SET NAMES utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------------
-- 1. Extend account_transactions CHECK constraints for INVOICE_REFUND
-- ---------------------------------------------------------------------------
ALTER TABLE account_transactions
    DROP CHECK chk_account_transactions_type,
    DROP CHECK chk_account_transactions_amount,
    DROP CHECK chk_account_transactions_type_method;

ALTER TABLE account_transactions
    ADD CONSTRAINT chk_account_transactions_type CHECK (
        type IN (
            'TOP_UP',
            'PROMOTION',
            'USAGE_PAYMENT',
            'DEBT_SETTLEMENT',
            'INVOICE_REFUND'
        )
    ),
    ADD CONSTRAINT chk_account_transactions_amount CHECK (
        (
            type IN (
                'TOP_UP',
                'PROMOTION',
                'DEBT_SETTLEMENT',
                'INVOICE_REFUND'
            )
            AND amount > 0
        )
        OR (
            type = 'USAGE_PAYMENT'
            AND amount < 0
        )
    ),
    ADD CONSTRAINT chk_account_transactions_type_method CHECK (
        (
            type IN ('TOP_UP', 'DEBT_SETTLEMENT')
            AND method IN ('CASH', 'TRANSFER')
        )
        OR (
            type IN ('USAGE_PAYMENT', 'INVOICE_REFUND')
            AND method = 'ACCOUNT_BALANCE'
        )
        OR (
            type = 'PROMOTION'
            AND method = 'PROMOTION'
        )
    );

-- ---------------------------------------------------------------------------
-- 2. session_segments: closed pricing segments when a customer transfers PCs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS session_segments (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    session_id BIGINT UNSIGNED NOT NULL,
    seq_no INT UNSIGNED NOT NULL,
    machine_id BIGINT UNSIGNED NOT NULL,
    hourly_rate BIGINT NOT NULL,
    started_at DATETIME NOT NULL,
    ended_at DATETIME NOT NULL,
    billed_minutes INT UNSIGNED NOT NULL,
    segment_cost BIGINT NOT NULL,
    transferred_by BIGINT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT pk_session_segments PRIMARY KEY (id),
    CONSTRAINT uq_session_segments_seq UNIQUE (session_id, seq_no),
    INDEX idx_session_segments_machine (machine_id, started_at),

    CONSTRAINT fk_session_segments_session
        FOREIGN KEY (session_id) REFERENCES usage_sessions (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_session_segments_machine
        FOREIGN KEY (machine_id) REFERENCES machines (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_session_segments_employee
        FOREIGN KEY (transferred_by) REFERENCES employees (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,

    CONSTRAINT chk_session_segments_seq CHECK (seq_no >= 1),
    CONSTRAINT chk_session_segments_rate CHECK (hourly_rate > 0),
    CONSTRAINT chk_session_segments_time CHECK (ended_at >= started_at),
    CONSTRAINT chk_session_segments_cost CHECK (segment_cost >= 0)
) ENGINE=InnoDB
  DEFAULT CHARACTER SET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

DROP TRIGGER IF EXISTS trg_session_segments_bi;
CREATE TRIGGER trg_session_segments_bi
BEFORE INSERT ON session_segments
FOR EACH ROW
BEGIN
    DECLARE v_session_store BIGINT UNSIGNED;
    DECLARE v_segment_store BIGINT UNSIGNED;

    SELECT m.store_id INTO v_session_store
    FROM usage_sessions AS u
    JOIN machines AS m ON m.id = u.machine_id
    WHERE u.id = NEW.session_id;

    SELECT store_id INTO v_segment_store
    FROM machines
    WHERE id = NEW.machine_id;

    IF v_session_store IS NULL OR v_segment_store IS NULL OR v_session_store <> v_segment_store THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Session segment machine must belong to the session store';
    END IF;
END;

DROP TRIGGER IF EXISTS trg_session_segments_bu;
CREATE TRIGGER trg_session_segments_bu
BEFORE UPDATE ON session_segments
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Closed session segments are immutable';
END;

-- ---------------------------------------------------------------------------
-- 3. invoice_refunds: Maker-Checker approval workflow with SoD guard
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoice_refunds (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    code VARCHAR(24) NOT NULL,
    invoice_id BIGINT UNSIGNED NOT NULL,
    store_id BIGINT UNSIGNED NOT NULL,
    customer_id BIGINT UNSIGNED NOT NULL,
    amount BIGINT NOT NULL,
    refund_method VARCHAR(20) NOT NULL,
    reason VARCHAR(255) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    requested_by BIGINT UNSIGNED NOT NULL,
    requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_by BIGINT UNSIGNED NULL,
    decided_at DATETIME NULL,
    decision_note VARCHAR(255) NULL,
    refund_transaction_id BIGINT UNSIGNED NULL,

    active_invoice_id BIGINT UNSIGNED
        GENERATED ALWAYS AS (
            CASE
                WHEN status IN ('PENDING', 'APPROVED') THEN invoice_id
                ELSE NULL
            END
        ) STORED,

    CONSTRAINT pk_invoice_refunds PRIMARY KEY (id),
    CONSTRAINT uq_invoice_refunds_code UNIQUE (code),
    CONSTRAINT uq_invoice_refunds_active_invoice UNIQUE (active_invoice_id),
    INDEX idx_invoice_refunds_store_status (store_id, status, requested_at),

    CONSTRAINT fk_invoice_refunds_invoice
        FOREIGN KEY (invoice_id) REFERENCES invoices (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_invoice_refunds_store
        FOREIGN KEY (store_id) REFERENCES stores (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_invoice_refunds_customer
        FOREIGN KEY (customer_id) REFERENCES customers (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_invoice_refunds_requester
        FOREIGN KEY (requested_by) REFERENCES employees (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_invoice_refunds_decider
        FOREIGN KEY (decided_by) REFERENCES employees (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_invoice_refunds_tx
        FOREIGN KEY (refund_transaction_id) REFERENCES account_transactions (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,

    CONSTRAINT chk_invoice_refunds_amount CHECK (amount > 0),
    CONSTRAINT chk_invoice_refunds_method CHECK (refund_method IN ('WALLET', 'CASH', 'TRANSFER')),
    CONSTRAINT chk_invoice_refunds_reason CHECK (CHAR_LENGTH(TRIM(reason)) >= 5),
    CONSTRAINT chk_invoice_refunds_status CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    CONSTRAINT chk_invoice_refunds_sod CHECK (decided_by IS NULL OR decided_by <> requested_by),
    CONSTRAINT chk_invoice_refunds_lifecycle CHECK (
        (
            status = 'PENDING'
            AND decided_by IS NULL
            AND decided_at IS NULL
            AND refund_transaction_id IS NULL
        )
        OR (
            status = 'APPROVED'
            AND decided_by IS NOT NULL
            AND decided_at IS NOT NULL
            AND decided_at >= requested_at
            AND (
                (refund_method = 'WALLET' AND refund_transaction_id IS NOT NULL)
                OR (refund_method IN ('CASH', 'TRANSFER') AND refund_transaction_id IS NULL)
            )
        )
        OR (
            status = 'REJECTED'
            AND decided_by IS NOT NULL
            AND decided_at IS NOT NULL
            AND decided_at >= requested_at
            AND refund_transaction_id IS NULL
        )
    )
) ENGINE=InnoDB
  DEFAULT CHARACTER SET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

DROP TRIGGER IF EXISTS trg_invoice_refunds_bi;
CREATE TRIGGER trg_invoice_refunds_bi
BEFORE INSERT ON invoice_refunds
FOR EACH ROW
BEGIN
    DECLARE v_inv_store BIGINT UNSIGNED;
    DECLARE v_inv_customer BIGINT UNSIGNED;
    DECLARE v_inv_cost BIGINT;

    SELECT store_id, customer_id, usage_cost
      INTO v_inv_store, v_inv_customer, v_inv_cost
    FROM invoices
    WHERE id = NEW.invoice_id;

    IF v_inv_store IS NULL OR v_inv_store <> NEW.store_id OR v_inv_customer <> NEW.customer_id THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Refund store and customer must match invoice';
    END IF;

    IF NEW.amount > v_inv_cost THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Refund amount cannot exceed invoice usage_cost';
    END IF;
END;

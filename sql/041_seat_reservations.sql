-- CyberHub v2: Seat Reservation (VIP / Couple / Super-VIP / Standard) with Deposit & Auto-Expiry.
-- Target database: MySQL 8.4 (InnoDB, utf8mb4, strict 3NF).

SET NAMES utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS seat_reservations (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    code VARCHAR(24) NOT NULL,
    store_id BIGINT UNSIGNED NOT NULL,
    machine_id BIGINT UNSIGNED NOT NULL,
    customer_id BIGINT UNSIGNED NOT NULL,
    account_id BIGINT UNSIGNED NOT NULL,
    room_type VARCHAR(16) NOT NULL DEFAULT 'STANDARD',
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING_DEPOSIT',
    deposit_amount BIGINT UNSIGNED NOT NULL,
    deposit_method VARCHAR(16) NOT NULL DEFAULT 'WALLET',
    payment_intent_id BIGINT UNSIGNED NULL,
    hold_minutes INT UNSIGNED NOT NULL DEFAULT 30,
    reserved_for_at DATETIME NOT NULL,
    expires_at DATETIME NOT NULL,
    checked_in_session_id BIGINT UNSIGNED NULL,
    note VARCHAR(255) NULL,
    created_by_employee_id BIGINT UNSIGNED NULL,
    cancelled_by_employee_id BIGINT UNSIGNED NULL,
    cancel_reason VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    -- Engine-enforced single active reservation per workstation (zero double-booking race condition)
    active_machine_slot BIGINT UNSIGNED GENERATED ALWAYS AS (
        CASE WHEN status IN ('PENDING_DEPOSIT', 'CONFIRMED') THEN machine_id ELSE NULL END
    ) STORED,

    CONSTRAINT pk_seat_reservations PRIMARY KEY (id),
    CONSTRAINT uq_seat_reservations_code UNIQUE (code),
    CONSTRAINT uq_seat_reservations_active_machine UNIQUE (active_machine_slot),
    INDEX idx_seat_reservations_store_status (store_id, status, expires_at),
    INDEX idx_seat_reservations_customer (customer_id, status, created_at),
    INDEX idx_seat_reservations_payment_intent (payment_intent_id),
    INDEX idx_seat_reservations_expires (status, expires_at),

    CONSTRAINT fk_seat_reservations_store
        FOREIGN KEY (store_id) REFERENCES stores (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_seat_reservations_machine
        FOREIGN KEY (machine_id) REFERENCES machines (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_seat_reservations_customer
        FOREIGN KEY (customer_id) REFERENCES customers (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_seat_reservations_account
        FOREIGN KEY (account_id) REFERENCES accounts (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_seat_reservations_payment_intent
        FOREIGN KEY (payment_intent_id) REFERENCES payment_intents (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_seat_reservations_session
        FOREIGN KEY (checked_in_session_id) REFERENCES usage_sessions (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_seat_reservations_created_by
        FOREIGN KEY (created_by_employee_id) REFERENCES employees (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,
    CONSTRAINT fk_seat_reservations_cancelled_by
        FOREIGN KEY (cancelled_by_employee_id) REFERENCES employees (id)
        ON UPDATE RESTRICT ON DELETE RESTRICT,

    CONSTRAINT chk_sr_room_type CHECK (room_type IN ('STANDARD', 'VIP', 'COUPLE', 'SUPER_VIP')),
    CONSTRAINT chk_sr_status CHECK (status IN ('PENDING_DEPOSIT', 'CONFIRMED', 'CHECKED_IN', 'CANCELLED', 'EXPIRED')),
    CONSTRAINT chk_sr_deposit_amount CHECK (deposit_amount >= 10000),
    CONSTRAINT chk_sr_deposit_method CHECK (deposit_method IN ('WALLET', 'VIETQR')),
    CONSTRAINT chk_sr_hold_minutes CHECK (hold_minutes BETWEEN 15 AND 120)
) ENGINE=InnoDB
  DEFAULT CHARACTER SET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

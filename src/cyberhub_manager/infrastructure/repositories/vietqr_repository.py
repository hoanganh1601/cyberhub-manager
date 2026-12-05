"""MySQL persistence repository for Dynamic NAPAS VietQR accounts, intents, and webhook ledger."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from mysql.connector import IntegrityError
from mysql.connector.pooling import PooledMySQLConnection

from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import Role


class MySqlVietQrRepository:
    """Data-access layer for `store_payment_accounts`, `payment_intents`, and `payment_webhook_events`."""

    def get_store_account(
        self,
        conn: PooledMySQLConnection,
        store_id: int,
    ) -> dict[str, Any] | None:
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                "SELECT * FROM store_payment_accounts WHERE store_id = %s",
                (store_id,),
            )
            return cur.fetchone()
        finally:
            cur.close()

    def upsert_store_account(
        self,
        conn: PooledMySQLConnection,
        *,
        store_id: int,
        bank_bin: str,
        bank_short_name: str,
        bank_name: str,
        account_number: str,
        account_holder: str,
        transfer_prefix: str,
        is_active: bool,
        updated_by: int | None,
    ) -> dict[str, Any]:
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                """
                INSERT INTO store_payment_accounts (
                    store_id, bank_bin, bank_short_name, bank_name,
                    account_number, account_holder, transfer_prefix,
                    is_active, updated_by
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                    bank_bin = VALUES(bank_bin),
                    bank_short_name = VALUES(bank_short_name),
                    bank_name = VALUES(bank_name),
                    account_number = VALUES(account_number),
                    account_holder = VALUES(account_holder),
                    transfer_prefix = VALUES(transfer_prefix),
                    is_active = VALUES(is_active),
                    updated_by = VALUES(updated_by)
                """,
                (
                    store_id,
                    bank_bin,
                    bank_short_name,
                    bank_name,
                    account_number,
                    account_holder,
                    transfer_prefix,
                    1 if is_active else 0,
                    updated_by,
                ),
            )
            cur.execute(
                "SELECT * FROM store_payment_accounts WHERE store_id = %s",
                (store_id,),
            )
            return cur.fetchone()
        finally:
            cur.close()

    def cancel_pending_pos_intents(
        self,
        conn: PooledMySQLConnection,
        pos_order_id: int,
    ) -> None:
        cur = conn.cursor()
        try:
            cur.execute(
                "UPDATE payment_intents SET status = 'CANCELLED' WHERE pos_order_id = %s AND status = 'PENDING'",
                (pos_order_id,),
            )
        finally:
            cur.close()

    def insert_intent(
        self,
        conn: PooledMySQLConnection,
        *,
        code: str,
        store_id: int,
        purpose: str,
        customer_id: int | None,
        account_id: int | None,
        pos_order_id: int | None,
        created_by_employee_id: int | None,
        expected_amount: int,
        bank_bin: str,
        bank_short_name: str,
        bank_name: str,
        account_number: str,
        account_holder: str,
        transfer_content: str,
        qr_payload: str,
        expires_at: datetime,
    ) -> int:
        naive_exp = expires_at.astimezone(timezone.utc).replace(tzinfo=None)
        cur = conn.cursor()
        try:
            cur.execute(
                """
                INSERT INTO payment_intents (
                    code, store_id, purpose, customer_id, account_id, pos_order_id,
                    created_by_employee_id, expected_amount, bank_bin, bank_short_name,
                    bank_name, account_number, account_holder, transfer_content,
                    qr_payload, expires_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    code,
                    store_id,
                    purpose,
                    customer_id,
                    account_id,
                    pos_order_id,
                    created_by_employee_id,
                    expected_amount,
                    bank_bin,
                    bank_short_name,
                    bank_name,
                    account_number,
                    account_holder,
                    transfer_content,
                    qr_payload,
                    naive_exp,
                ),
            )
            return int(cur.lastrowid)
        finally:
            cur.close()

    def fetch_intent_row(
        self,
        conn: PooledMySQLConnection,
        intent_id: int,
        *,
        for_update: bool = False,
    ) -> dict[str, Any] | None:
        suffix = " FOR UPDATE" if for_update else ""
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                f"""
                SELECT pi.*, c.full_name AS customer_name, mo.code AS pos_order_code
                FROM payment_intents AS pi
                LEFT JOIN customers AS c ON c.id = pi.customer_id
                LEFT JOIN menu_orders AS mo ON mo.id = pi.pos_order_id
                WHERE pi.id = %s{suffix}
                """,
                (intent_id,),
            )
            return cur.fetchone()
        finally:
            cur.close()

    def fetch_intent_row_by_code(
        self,
        conn: PooledMySQLConnection,
        code: str,
        *,
        for_update: bool = False,
    ) -> dict[str, Any] | None:
        suffix = " FOR UPDATE" if for_update else ""
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                f"""
                SELECT pi.*, c.full_name AS customer_name, mo.code AS pos_order_code
                FROM payment_intents AS pi
                LEFT JOIN customers AS c ON c.id = pi.customer_id
                LEFT JOIN menu_orders AS mo ON mo.id = pi.pos_order_id
                WHERE pi.code = %s{suffix}
                """,
                (code,),
            )
            return cur.fetchone()
        finally:
            cur.close()

    def list_intent_rows(
        self,
        conn: PooledMySQLConnection,
        *,
        store_id: int | None,
        account_id: int | None,
        limit: int,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if store_id is not None:
            clauses.append("pi.store_id = %s")
            params.append(store_id)
        if account_id is not None:
            clauses.append("pi.account_id = %s")
            params.append(account_id)
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(max(1, min(100, limit)))
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                f"""
                SELECT pi.*, c.full_name AS customer_name, mo.code AS pos_order_code
                FROM payment_intents AS pi
                LEFT JOIN customers AS c ON c.id = pi.customer_id
                LEFT JOIN menu_orders AS mo ON mo.id = pi.pos_order_id
                {where_sql}
                ORDER BY pi.created_at DESC
                LIMIT %s
                """,
                tuple(params),
            )
            return list(cur.fetchall())
        finally:
            cur.close()

    def mark_intent_expired(
        self,
        conn: PooledMySQLConnection,
        intent_id: int,
        *,
        only_if_pending: bool = False,
    ) -> None:
        sql = (
            "UPDATE payment_intents SET status = 'EXPIRED' WHERE id = %s AND status = 'PENDING'"
            if only_if_pending
            else "UPDATE payment_intents SET status = 'EXPIRED' WHERE id = %s"
        )
        cur = conn.cursor()
        try:
            cur.execute(sql, (intent_id,))
        finally:
            cur.close()

    def mark_intent_cancelled(self, conn: PooledMySQLConnection, intent_id: int) -> None:
        cur = conn.cursor()
        try:
            cur.execute("UPDATE payment_intents SET status = 'CANCELLED' WHERE id = %s", (intent_id,))
        finally:
            cur.close()

    def mark_intent_paid_manual(
        self,
        conn: PooledMySQLConnection,
        *,
        intent_id: int,
        settled_by_employee_id: int,
        paid_at: datetime,
    ) -> None:
        naive_paid = paid_at.astimezone(timezone.utc).replace(tzinfo=None)
        cur = conn.cursor()
        try:
            cur.execute(
                """
                UPDATE payment_intents
                SET status = 'PAID',
                    received_amount = expected_amount,
                    settled_via = 'MANUAL_STAFF',
                    settled_by_employee_id = %s,
                    paid_at = %s
                WHERE id = %s
                """,
                (settled_by_employee_id, naive_paid, intent_id),
            )
        finally:
            cur.close()

    def mark_intent_paid_webhook(
        self,
        conn: PooledMySQLConnection,
        *,
        intent_id: int,
        received_amount: int,
        settled_via: str,
        external_tx_id: str,
        settled_by_employee_id: int,
        paid_at: datetime,
    ) -> None:
        naive_paid = paid_at.astimezone(timezone.utc).replace(tzinfo=None)
        cur = conn.cursor()
        try:
            cur.execute(
                """
                UPDATE payment_intents
                SET status = 'PAID',
                    received_amount = %s,
                    settled_via = %s,
                    external_tx_id = %s,
                    settled_by_employee_id = %s,
                    paid_at = %s
                WHERE id = %s
                """,
                (received_amount, settled_via, external_tx_id, settled_by_employee_id, naive_paid, intent_id),
            )
        finally:
            cur.close()

    def mark_intent_underpaid(
        self,
        conn: PooledMySQLConnection,
        *,
        intent_id: int,
        received_amount: int,
        external_tx_id: str,
    ) -> None:
        cur = conn.cursor()
        try:
            cur.execute(
                """
                UPDATE payment_intents
                SET status = 'UNDERPAID', received_amount = %s, external_tx_id = %s
                WHERE id = %s
                """,
                (received_amount, external_tx_id, intent_id),
            )
        finally:
            cur.close()

    def has_webhook_event(
        self,
        conn: PooledMySQLConnection,
        *,
        provider: str,
        external_tx_id: str,
    ) -> bool:
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                "SELECT id FROM payment_webhook_events WHERE provider = %s AND external_tx_id = %s",
                (provider, external_tx_id),
            )
            return cur.fetchone() is not None
        finally:
            cur.close()

    def insert_webhook_event(
        self,
        conn: PooledMySQLConnection,
        *,
        provider: str,
        external_tx_id: str,
        intent_id: int | None,
        matched_code: str | None,
        amount: int,
        transfer_content: str,
        account_number: str,
        outcome: str,
        raw_json: str,
    ) -> bool:
        """Insert idempotency audit row; returns False when a duplicate unique key raced."""
        cur = conn.cursor()
        try:
            cur.execute(
                """
                INSERT INTO payment_webhook_events (
                    provider, external_tx_id, intent_id, matched_code,
                    amount, transfer_content, account_number, outcome, raw_payload
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    provider,
                    external_tx_id,
                    intent_id,
                    matched_code,
                    amount,
                    transfer_content,
                    account_number,
                    outcome,
                    raw_json,
                ),
            )
            return True
        except IntegrityError:
            return False
        finally:
            cur.close()

    def resolve_store_cashier(
        self,
        conn: PooledMySQLConnection,
        store_id: int,
        preferred_employee_id: int | None,
    ) -> EmployeeSession | None:
        """Resolve an active cashier/manager/director for webhook settlement (3NF `employee_profiles` join)."""
        cur = conn.cursor(dictionary=True)
        try:
            if preferred_employee_id:
                cur.execute(
                    """
                    SELECT e.id, p.code, p.full_name, e.username, e.role, e.auth_version,
                           s.id AS store_id, s.code AS store_code, s.name AS store_name
                    FROM employees AS e
                    JOIN employee_profiles AS p ON p.id = e.profile_id
                    JOIN stores AS s ON s.id = %s
                    WHERE e.id = %s
                      AND e.status = 'ACTIVE'
                      AND p.employment_status = 'ACTIVE'
                      AND s.status = 'ACTIVE'
                    """,
                    (store_id, preferred_employee_id),
                )
                row = cur.fetchone()
                if row:
                    return self._row_to_employee_session(row)

            cur.execute(
                """
                SELECT e.id, p.code, p.full_name, e.username, e.role, e.auth_version,
                       s.id AS store_id, s.code AS store_code, s.name AS store_name
                FROM employees AS e
                JOIN employee_profiles AS p ON p.id = e.profile_id
                JOIN stores AS s ON s.id = %s
                WHERE e.status = 'ACTIVE'
                  AND p.employment_status = 'ACTIVE'
                  AND s.status = 'ACTIVE'
                  AND (
                      (p.home_store_id = %s AND e.role IN ('STAFF', 'MANAGER'))
                      OR EXISTS (
                          SELECT 1 FROM employee_store_assignments AS esa
                          WHERE esa.employee_id = e.id AND esa.store_id = %s
                      )
                      OR e.role = 'DIRECTOR'
                  )
                ORDER BY FIELD(e.role, 'STAFF', 'MANAGER', 'DIRECTOR'), e.id ASC
                LIMIT 1
                """,
                (store_id, store_id, store_id),
            )
            row = cur.fetchone()
            return self._row_to_employee_session(row) if row else None
        finally:
            cur.close()

    @staticmethod
    def _row_to_employee_session(row: dict[str, Any]) -> EmployeeSession:
        return EmployeeSession(
            employee_id=int(row["id"]),
            employee_code=str(row["code"]),
            full_name=str(row["full_name"]),
            username=str(row["username"]),
            store_id=int(row["store_id"]),
            store_code=str(row["store_code"]),
            store_name=str(row["store_name"]),
            role=Role(str(row["role"])),
            auth_version=int(row.get("auth_version") or 0),
        )

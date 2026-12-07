"""MySQL repository for Seat Reservations (`seat_reservations`).

Pure infrastructure SQL layer — zero business logic or HTTP concerns.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any


class MySqlSeatReservationRepository:
    """Parameterized MySQL persistence for `seat_reservations`."""

    _SELECT_BASE = """
        SELECT r.id, r.code, r.store_id, r.machine_id, m.code AS machine_code, m.name AS machine_name,
               r.customer_id, r.account_id, c.full_name AS customer_name,
               r.room_type, r.status, r.deposit_amount, r.deposit_method, r.payment_intent_id,
               r.hold_minutes, r.reserved_for_at, r.expires_at, r.checked_in_session_id,
               r.note, r.created_by_employee_id, r.cancelled_by_employee_id, r.cancel_reason,
               r.created_at, r.updated_at
        FROM seat_reservations r
        JOIN machines m ON m.id = r.machine_id
        JOIN customers c ON c.id = r.customer_id
    """

    def insert(
        self,
        conn: Any,
        *,
        code: str,
        store_id: int,
        machine_id: int,
        customer_id: int,
        account_id: int,
        room_type: str,
        status: str,
        deposit_amount: int,
        deposit_method: str,
        payment_intent_id: int | None,
        hold_minutes: int,
        reserved_for_at_utc: datetime,
        expires_at_utc: datetime,
        note: str | None,
        created_by_employee_id: int | None,
    ) -> int:
        cur = conn.cursor()
        try:
            cur.execute(
                """
                INSERT INTO seat_reservations
                    (code, store_id, machine_id, customer_id, account_id, room_type, status,
                     deposit_amount, deposit_method, payment_intent_id, hold_minutes,
                     reserved_for_at, expires_at, note, created_by_employee_id)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    code,
                    int(store_id),
                    int(machine_id),
                    int(customer_id),
                    int(account_id),
                    room_type,
                    status,
                    int(deposit_amount),
                    deposit_method,
                    int(payment_intent_id) if payment_intent_id is not None else None,
                    int(hold_minutes),
                    reserved_for_at_utc,
                    expires_at_utc,
                    note,
                    int(created_by_employee_id) if created_by_employee_id is not None else None,
                ),
            )
            return int(cur.lastrowid)
        finally:
            cur.close()

    def get_by_id(self, conn: Any, reservation_id: int, *, for_update: bool = False) -> dict[str, Any] | None:
        cur = conn.cursor(dictionary=True)
        try:
            suffix = " FOR UPDATE" if for_update else ""
            cur.execute(
                f"{self._SELECT_BASE} WHERE r.id = %s{suffix}",
                (int(reservation_id),),
            )
            return cur.fetchone()
        finally:
            cur.close()

    def get_by_payment_intent(
        self, conn: Any, payment_intent_id: int, *, for_update: bool = False
    ) -> dict[str, Any] | None:
        cur = conn.cursor(dictionary=True)
        try:
            suffix = " FOR UPDATE" if for_update else ""
            cur.execute(
                f"{self._SELECT_BASE} WHERE r.payment_intent_id = %s{suffix}",
                (int(payment_intent_id),),
            )
            return cur.fetchone()
        finally:
            cur.close()

    def count_active_for_customer(self, conn: Any, customer_id: int, store_id: int) -> int:
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT COUNT(*)
                FROM seat_reservations
                WHERE customer_id = %s AND store_id = %s
                  AND status IN ('PENDING_DEPOSIT', 'CONFIRMED')
                """,
                (int(customer_id), int(store_id)),
            )
            row = cur.fetchone()
            return int(row[0]) if row else 0
        finally:
            cur.close()

    def sum_confirmed_deposits_for_customer(
        self,
        conn: Any,
        customer_id: int,
        *,
        exclude_reservation_id: int | None = None,
    ) -> int:
        """Sum active CONFIRMED reservation deposits escrowed against a customer's wallet."""
        cur = conn.cursor()
        try:
            if exclude_reservation_id is not None:
                cur.execute(
                    """
                    SELECT COALESCE(SUM(deposit_amount), 0)
                    FROM seat_reservations
                    WHERE customer_id = %s
                      AND status = 'CONFIRMED'
                      AND id != %s
                    """,
                    (int(customer_id), int(exclude_reservation_id)),
                )
            else:
                cur.execute(
                    """
                    SELECT COALESCE(SUM(deposit_amount), 0)
                    FROM seat_reservations
                    WHERE customer_id = %s
                      AND status = 'CONFIRMED'
                    """,
                    (int(customer_id),),
                )
            row = cur.fetchone()
            return int(row[0] or 0) if row else 0
        finally:
            cur.close()

    def lock_customer_account(self, conn: Any, customer_id: int) -> dict[str, Any] | None:
        """Lock customer + account rows FOR UPDATE to serialize concurrent wallet escrow reservations."""
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                """
                SELECT c.id AS customer_id,
                       c.full_name,
                       c.status AS customer_status,
                       a.id AS account_id,
                       a.status AS account_status,
                       a.balance,
                       a.bonus_balance
                FROM customers AS c
                JOIN accounts AS a ON a.customer_id = c.id
                WHERE c.id = %s
                FOR UPDATE
                """,
                (int(customer_id),),
            )
            return cur.fetchone()
        finally:
            cur.close()

    def list_active_sessions_for_customer(self, conn: Any, customer_id: int) -> list[dict[str, Any]]:
        """Return currently running usage sessions for live usage cost reservation deduction."""
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                """
                SELECT id, started_at, hourly_rate
                FROM usage_sessions
                WHERE customer_id = %s AND status = 'ACTIVE'
                """,
                (int(customer_id),),
            )
            return list(cur.fetchall())
        finally:
            cur.close()

    def get_active_for_machine(self, conn: Any, machine_id: int) -> dict[str, Any] | None:
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                f"{self._SELECT_BASE} WHERE r.machine_id = %s AND r.status IN ('PENDING_DEPOSIT', 'CONFIRMED') LIMIT 1",
                (int(machine_id),),
            )
            return cur.fetchone()
        finally:
            cur.close()

    def list_by_store(
        self, conn: Any, store_id: int, *, active_only: bool = False, limit: int = 100
    ) -> list[dict[str, Any]]:
        cur = conn.cursor(dictionary=True)
        try:
            cond = "AND r.status IN ('PENDING_DEPOSIT', 'CONFIRMED')" if active_only else ""
            cur.execute(
                f"{self._SELECT_BASE} WHERE r.store_id = %s {cond} ORDER BY r.created_at DESC LIMIT %s",
                (int(store_id), int(limit)),
            )
            return list(cur.fetchall())
        finally:
            cur.close()

    def list_by_customer(self, conn: Any, customer_id: int, *, limit: int = 30) -> list[dict[str, Any]]:
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                f"{self._SELECT_BASE} WHERE r.customer_id = %s ORDER BY r.created_at DESC LIMIT %s",
                (int(customer_id), int(limit)),
            )
            return list(cur.fetchall())
        finally:
            cur.close()

    def mark_confirmed(self, conn: Any, reservation_id: int) -> None:
        cur = conn.cursor()
        try:
            cur.execute(
                "UPDATE seat_reservations SET status = 'CONFIRMED' WHERE id = %s AND status = 'PENDING_DEPOSIT'",
                (int(reservation_id),),
            )
        finally:
            cur.close()

    def mark_checked_in(self, conn: Any, reservation_id: int, session_id: int) -> None:
        cur = conn.cursor()
        try:
            cur.execute(
                """
                UPDATE seat_reservations
                SET status = 'CHECKED_IN', checked_in_session_id = %s
                WHERE id = %s AND status = 'CONFIRMED'
                """,
                (int(session_id), int(reservation_id)),
            )
        finally:
            cur.close()

    def mark_cancelled(
        self,
        conn: Any,
        reservation_id: int,
        *,
        cancelled_by_employee_id: int | None,
        cancel_reason: str | None,
    ) -> None:
        cur = conn.cursor()
        try:
            cur.execute(
                """
                UPDATE seat_reservations
                SET status = 'CANCELLED', cancelled_by_employee_id = %s, cancel_reason = %s
                WHERE id = %s AND status IN ('PENDING_DEPOSIT', 'CONFIRMED')
                """,
                (
                    int(cancelled_by_employee_id) if cancelled_by_employee_id is not None else None,
                    cancel_reason,
                    int(reservation_id),
                ),
            )
        finally:
            cur.close()

    def select_overdue(self, conn: Any, now_utc: datetime) -> list[dict[str, Any]]:
        cur = conn.cursor(dictionary=True)
        try:
            cur.execute(
                f"""
                {self._SELECT_BASE}
                WHERE r.status IN ('PENDING_DEPOSIT', 'CONFIRMED')
                  AND r.expires_at <= %s
                FOR UPDATE
                """,
                (now_utc,),
            )
            return list(cur.fetchall())
        finally:
            cur.close()

    def mark_expired_batch(self, conn: Any, ids: list[int]) -> int:
        if not ids:
            return 0
        placeholders = ", ".join(["%s"] * len(ids))
        cur = conn.cursor()
        try:
            cur.execute(
                f"""
                UPDATE seat_reservations
                SET status = 'EXPIRED',
                    cancel_reason = COALESCE(cancel_reason, 'Tự động giải phóng do hết thời hạn giữ chỗ')
                WHERE id IN ({placeholders})
                  AND status IN ('PENDING_DEPOSIT', 'CONFIRMED')
                """,
                tuple(int(i) for i in ids),
            )
            return int(cur.rowcount)
        finally:
            cur.close()

"""Persistence for Maker-Checker invoice refund requests (migration 034_session_segments_and_invoice_refunds)."""

from __future__ import annotations

from datetime import datetime, timezone
from threading import RLock
from typing import Any

from cyberhub_manager.domain.dtos import InvoiceRefundSummary
from cyberhub_manager.domain.enums import RefundMethod, RefundStatus


def _to_utc(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def _from_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


_SELECT_SUMMARY = """
    SELECT r.id AS refund_id, r.code AS refund_code,
           r.invoice_id, i.code AS invoice_code,
           r.store_id, r.customer_id, c.full_name AS customer_name,
           r.amount, r.refund_method, r.reason, r.status,
           r.requested_by, req_p.full_name AS requested_by_name, r.requested_at,
           r.decided_by, dec_p.full_name AS decided_by_name, r.decided_at,
           r.decision_note, r.refund_transaction_id
    FROM invoice_refunds AS r
    JOIN invoices AS i ON i.id = r.invoice_id
    JOIN customers AS c ON c.id = r.customer_id
    JOIN employees AS req_e ON req_e.id = r.requested_by
    JOIN employee_profiles AS req_p ON req_p.id = req_e.profile_id
    LEFT JOIN employees AS dec_e ON dec_e.id = r.decided_by
    LEFT JOIN employee_profiles AS dec_p ON dec_p.id = dec_e.profile_id
"""


def _row_to_dto(row: dict[str, Any]) -> InvoiceRefundSummary:
    return InvoiceRefundSummary(
        refund_id=int(row["refund_id"]),
        refund_code=str(row["refund_code"]),
        invoice_id=int(row["invoice_id"]),
        invoice_code=str(row["invoice_code"]),
        store_id=int(row["store_id"]),
        customer_id=int(row["customer_id"]),
        customer_name=str(row["customer_name"]),
        amount=int(row["amount"]),
        refund_method=RefundMethod(row["refund_method"]),
        reason=str(row["reason"]),
        status=RefundStatus(row["status"]),
        requested_by=int(row["requested_by"]),
        requested_by_name=str(row["requested_by_name"]),
        requested_at=_from_utc(row["requested_at"]),  # type: ignore[arg-type]
        decided_by=int(row["decided_by"]) if row["decided_by"] is not None else None,
        decided_by_name=str(row["decided_by_name"]) if row["decided_by_name"] is not None else None,
        decided_at=_from_utc(row["decided_at"]),
        decision_note=str(row["decision_note"]) if row["decision_note"] is not None else None,
        refund_transaction_id=(
            int(row["refund_transaction_id"]) if row["refund_transaction_id"] is not None else None
        ),
    )


class InvoiceRefundRepository:
    """MySQL repository for Maker-Checker invoice refund workflows."""

    def create(
        self,
        conn: Any,
        *,
        code: str,
        invoice_id: int,
        store_id: int,
        customer_id: int,
        amount: int,
        refund_method: RefundMethod,
        reason: str,
        requested_by: int,
        requested_at: datetime,
    ) -> int:
        cursor = conn.cursor()
        try:
            cursor.execute(
                """
                INSERT INTO invoice_refunds
                    (code, invoice_id, store_id, customer_id, amount,
                     refund_method, reason, status, requested_by, requested_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, 'PENDING', %s, %s)
                """,
                (
                    code,
                    invoice_id,
                    store_id,
                    customer_id,
                    amount,
                    refund_method.value,
                    reason,
                    requested_by,
                    _to_utc(requested_at),
                ),
            )
            return int(cursor.lastrowid)
        finally:
            cursor.close()

    def get_by_id(
        self,
        conn: Any,
        refund_id: int,
        *,
        for_update: bool = False,
    ) -> InvoiceRefundSummary | None:
        query = f"{_SELECT_SUMMARY} WHERE r.id = %s"
        if for_update:
            query += " FOR UPDATE"
        cursor = conn.cursor(dictionary=True)
        try:
            cursor.execute(query, (refund_id,))
            row = cursor.fetchone()
        finally:
            cursor.close()
        return None if row is None else _row_to_dto(row)

    def has_active_for_invoice(self, conn: Any, invoice_id: int) -> bool:
        cursor = conn.cursor()
        try:
            cursor.execute(
                """
                SELECT 1
                FROM invoice_refunds
                WHERE invoice_id = %s AND status IN ('PENDING', 'APPROVED')
                LIMIT 1
                """,
                (invoice_id,),
            )
            return cursor.fetchone() is not None
        finally:
            cursor.close()

    def list_by_store(
        self,
        conn: Any,
        store_id: int,
        *,
        status: RefundStatus | None = None,
    ) -> list[InvoiceRefundSummary]:
        conds = ["r.store_id = %s"]
        params: list[Any] = [store_id]
        if status is not None:
            conds.append("r.status = %s")
            params.append(status.value)
        query = f"{_SELECT_SUMMARY} WHERE {' AND '.join(conds)} ORDER BY r.requested_at DESC, r.id DESC"
        cursor = conn.cursor(dictionary=True)
        try:
            cursor.execute(query, params)
            rows = cursor.fetchall()
        finally:
            cursor.close()
        return [_row_to_dto(row) for row in rows]

    def decide(
        self,
        conn: Any,
        *,
        refund_id: int,
        status: RefundStatus,
        decided_by: int,
        decided_at: datetime,
        decision_note: str | None,
        refund_transaction_id: int | None,
    ) -> bool:
        cursor = conn.cursor()
        try:
            cursor.execute(
                """
                UPDATE invoice_refunds
                SET status = %s,
                    decided_by = %s,
                    decided_at = %s,
                    decision_note = %s,
                    refund_transaction_id = %s
                WHERE id = %s AND status = 'PENDING'
                """,
                (
                    status.value,
                    decided_by,
                    _to_utc(decided_at),
                    decision_note,
                    refund_transaction_id,
                    refund_id,
                ),
            )
            return cursor.rowcount == 1
        finally:
            cursor.close()


class MemoryInvoiceRefundRepository:
    """Thread-safe in-memory invoice refund store for demo mode and unit tests."""

    def __init__(self, data: Any) -> None:
        self._data = data
        self._lock = RLock()
        self._records: dict[int, InvoiceRefundSummary] = {}
        self._seq = 0

    def create(
        self,
        _conn: Any,
        *,
        code: str,
        invoice_id: int,
        store_id: int,
        customer_id: int,
        amount: int,
        refund_method: RefundMethod,
        reason: str,
        requested_by: int,
        requested_at: datetime,
    ) -> int:
        with self._lock:
            self._seq += 1
            invoice = self._data.get_invoice(invoice_id)
            customer = self._data.get_customer(customer_id)
            requester = self._data.get_employee(requested_by)
            self._records[self._seq] = InvoiceRefundSummary(
                refund_id=self._seq,
                refund_code=code,
                invoice_id=invoice_id,
                invoice_code=invoice.code,
                store_id=store_id,
                customer_id=customer_id,
                customer_name=customer.full_name,
                amount=amount,
                refund_method=refund_method,
                reason=reason,
                status=RefundStatus.PENDING,
                requested_by=requested_by,
                requested_by_name=requester.full_name,
                requested_at=requested_at,
            )
            return self._seq

    def get_by_id(
        self, _conn: Any, refund_id: int, *, for_update: bool = False
    ) -> InvoiceRefundSummary | None:
        with self._lock:
            return self._records.get(refund_id)

    def has_active_for_invoice(self, _conn: Any, invoice_id: int) -> bool:
        with self._lock:
            return any(
                r.invoice_id == invoice_id and r.status in (RefundStatus.PENDING, RefundStatus.APPROVED)
                for r in self._records.values()
            )

    def list_by_store(
        self, _conn: Any, store_id: int, *, status: RefundStatus | None = None
    ) -> list[InvoiceRefundSummary]:
        with self._lock:
            items = [
                r
                for r in self._records.values()
                if r.store_id == store_id and (status is None or r.status == status)
            ]
            items.sort(key=lambda r: (r.requested_at, r.refund_id), reverse=True)
            return items

    def decide(
        self,
        _conn: Any,
        *,
        refund_id: int,
        status: RefundStatus,
        decided_by: int,
        decided_at: datetime,
        decision_note: str | None,
        refund_transaction_id: int | None,
    ) -> bool:
        with self._lock:
            existing = self._records.get(refund_id)
            if existing is None or existing.status != RefundStatus.PENDING:
                return False
            decider = self._data.get_employee(decided_by)
            self._records[refund_id] = InvoiceRefundSummary(
                refund_id=existing.refund_id,
                refund_code=existing.refund_code,
                invoice_id=existing.invoice_id,
                invoice_code=existing.invoice_code,
                store_id=existing.store_id,
                customer_id=existing.customer_id,
                customer_name=existing.customer_name,
                amount=existing.amount,
                refund_method=existing.refund_method,
                reason=existing.reason,
                status=status,
                requested_by=existing.requested_by,
                requested_by_name=existing.requested_by_name,
                requested_at=existing.requested_at,
                decided_by=decided_by,
                decided_by_name=decider.full_name,
                decided_at=decided_at,
                decision_note=decision_note,
                refund_transaction_id=refund_transaction_id,
            )
            return True

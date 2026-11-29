"""Application service for Maker-Checker invoice refunds."""

from __future__ import annotations

from collections.abc import Callable
from contextlib import AbstractContextManager, nullcontext
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any
from uuid import uuid4

from cyberhub_manager.application.services.access import operating_actor
from cyberhub_manager.application.services.service_runtime import errors, retry_on_transient
from cyberhub_manager.domain.dtos import EmployeeSession, InvoiceRefundSummary
from cyberhub_manager.domain.enums import (
    InvoiceStatus,
    PaymentMethod,
    RefundMethod,
    RefundStatus,
    TransactionType,
)
from cyberhub_manager.domain.exceptions import (
    ConflictError,
    NotFoundError,
    PermissionDeniedError,
    ValidationError,
)
from cyberhub_manager.domain.identifiers import new_transaction_code
from cyberhub_manager.domain.models import AccountTransaction
from cyberhub_manager.domain.policies import Permission, business_manager, can, chain_director
from cyberhub_manager.infrastructure.repositories.invoice_refund_repository import (
    InvoiceRefundRepository,
    MemoryInvoiceRefundRepository,
)

if TYPE_CHECKING:
    from cyberhub_manager.infrastructure.repositories.account_repository import AccountRepository
    from cyberhub_manager.infrastructure.repositories.auth_repository import AuthRepository
    from cyberhub_manager.infrastructure.repositories.customer_repository import CustomerRepository
    from cyberhub_manager.infrastructure.repositories.invoice_repository import InvoiceRepository

ActorProvider = Callable[[], EmployeeSession | None]

REFUND_REQUEST_AUDIT = "INVOICE_REFUND_REQUEST"
REFUND_APPROVE_AUDIT = "INVOICE_REFUND_APPROVE"
REFUND_REJECT_AUDIT = "INVOICE_REFUND_REJECT"


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _is_positive_id(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _new_refund_code() -> str:
    return "RF-" + uuid4().hex[:14].upper()


class InvoiceRefundService:
    """Maker-Checker invoice refund workflow supporting both MySQL and in-memory demo."""

    def __init__(
        self,
        *,
        refund_repo: InvoiceRefundRepository | MemoryInvoiceRefundRepository | None = None,
        invoice_repo: InvoiceRepository | None = None,
        account_repo: AccountRepository | None = None,
        customer_repo: CustomerRepository | None = None,
        auth_repo: AuthRepository | None = None,
        audit_repo: Any | None = None,
        actor_provider: ActorProvider | None = None,
        transaction_factory: Callable[[], AbstractContextManager[Any]] | None = None,
        clock: Callable[[], datetime] = _utc_now,
        shift_service: Any | None = None,
        memory_data: Any | None = None,
        memory_mgmt_repo: Any | None = None,
    ) -> None:
        self._memory = memory_data is not None
        self._data = memory_data
        self._mgmt_repo = memory_mgmt_repo
        if self._memory:
            self._refunds = refund_repo or MemoryInvoiceRefundRepository(memory_data)
            self._invoices = invoice_repo
            self._accounts = account_repo
            self._customers = customer_repo
            self._auth = auth_repo
            self._audit = audit_repo or memory_mgmt_repo
        else:
            from cyberhub_manager.infrastructure.repositories.account_repository import AccountRepository
            from cyberhub_manager.infrastructure.repositories.auth_repository import AuthRepository
            from cyberhub_manager.infrastructure.repositories.customer_repository import CustomerRepository
            from cyberhub_manager.infrastructure.repositories.invoice_repository import InvoiceRepository
            from cyberhub_manager.infrastructure.repositories.management_repository import ManagementRepository

            self._refunds = refund_repo or InvoiceRefundRepository()
            self._invoices = invoice_repo or InvoiceRepository()
            self._accounts = account_repo or AccountRepository()
            self._customers = customer_repo or CustomerRepository()
            self._auth = auth_repo or AuthRepository()
            self._audit = audit_repo or ManagementRepository()
        self._actor_provider = actor_provider
        self._clock = clock
        self._shifts = shift_service
        if transaction_factory is not None:
            self._transaction = transaction_factory
        elif self._memory:
            self._transaction = memory_mgmt_repo.transaction if memory_mgmt_repo else (lambda: nullcontext(None))
        else:
            from cyberhub_manager.infrastructure.database.transaction import transaction

            self._transaction = transaction

    def _require_actor(self, conn: Any, requested: EmployeeSession) -> EmployeeSession:
        if not isinstance(requested, EmployeeSession) or not _is_positive_id(requested.employee_id):
            raise PermissionDeniedError()
        if self._memory:
            if self._mgmt_repo is not None:
                return self._mgmt_repo.resolve_actor(requested)
            return requested
        logged = self._actor_provider() if self._actor_provider else None
        if (
            not isinstance(logged, EmployeeSession)
            or logged.employee_id != requested.employee_id
            or logged.store_id != requested.store_id
        ):
            raise PermissionDeniedError()
        current = operating_actor(conn, self._auth, logged)
        if current.role != requested.role or current.store_id != requested.store_id:
            raise PermissionDeniedError()
        return current

    def list_refunds(
        self,
        actor: EmployeeSession,
        *,
        status: RefundStatus | None = None,
    ) -> list[InvoiceRefundSummary]:
        if status is not None and not isinstance(status, RefundStatus):
            raise ValidationError(field_errors={"status": "Trạng thái hoàn tiền không hợp lệ"})
        with self._context() as conn:
            current = self._require_actor(conn, actor)
            if not (can(current.role, Permission.EXPORT_INVOICE) or can(current.role, Permission.VIEW_REVENUE)):
                raise PermissionDeniedError()
            return self._refunds.list_by_store(conn, current.store_id, status=status)

    @retry_on_transient
    def request_refund(
        self,
        invoice_id: int,
        amount: int,
        refund_method: RefundMethod,
        reason: str,
        actor: EmployeeSession,
    ) -> InvoiceRefundSummary:
        errors: dict[str, str] = {}
        if not _is_positive_id(invoice_id):
            errors["invoice_id"] = "Mã hóa đơn không hợp lệ"
        if isinstance(amount, bool) or not isinstance(amount, int) or amount <= 0:
            errors["amount"] = "Số tiền hoàn phải là số nguyên dương"
        if not isinstance(refund_method, RefundMethod):
            errors["refund_method"] = "Phương thức hoàn tiền không hợp lệ"
        clean_reason = reason.strip() if isinstance(reason, str) else ""
        if len(clean_reason) < 5 or len(clean_reason) > 255:
            errors["reason"] = "Lý do hoàn tiền phải từ 5 đến 255 ký tự"
        if errors:
            raise ValidationError(field_errors=errors)

        now = self._clock().astimezone(timezone.utc).replace(microsecond=0)
        with self._context() as conn:
            current = self._require_actor(conn, actor)
            if not (can(current.role, Permission.OPERATE) or business_manager(current.role)):
                raise PermissionDeniedError()

            invoice = (
                self._data.get_invoice(invoice_id)
                if self._memory
                else self._invoices.get_by_id(conn, invoice_id, for_update=True)
            )
            if invoice is None:
                raise NotFoundError("Không tìm thấy hóa đơn")
            if invoice.store_id != current.store_id:
                raise PermissionDeniedError("Bạn chỉ được thao tác hóa đơn của cơ sở hiện tại")
            if invoice.status != InvoiceStatus.PAID:
                raise ConflictError("Chỉ có thể yêu cầu hoàn tiền cho hóa đơn ở trạng thái PAID")
            if amount > invoice.usage_cost:
                raise ValidationError(
                    field_errors={"amount": "Số tiền hoàn không được vượt quá giá trị hóa đơn"}
                )
            if self._refunds.has_active_for_invoice(conn, invoice.id):
                raise ConflictError("Hóa đơn này đã có yêu cầu hoàn tiền đang chờ duyệt hoặc đã duyệt")

            refund_id = self._refunds.create(
                conn,
                code=_new_refund_code(),
                invoice_id=invoice.id,
                store_id=invoice.store_id,
                customer_id=invoice.customer_id,
                amount=amount,
                refund_method=refund_method,
                reason=clean_reason,
                requested_by=current.employee_id,
                requested_at=now,
            )
            if self._audit is not None and not self._memory:
                self._audit.audit(conn, current, REFUND_REQUEST_AUDIT, refund_id)
            elif self._memory and self._mgmt_repo is not None:
                self._mgmt_repo.audit(conn, current, REFUND_REQUEST_AUDIT, refund_id)

            created = self._refunds.get_by_id(conn, refund_id)
            assert created is not None
            return created

    @retry_on_transient
    def decide_refund(
        self,
        refund_id: int,
        *,
        approve: bool,
        decision_note: str = "",
        actor: EmployeeSession,
    ) -> InvoiceRefundSummary:
        if not _is_positive_id(refund_id):
            raise NotFoundError("Không tìm thấy yêu cầu hoàn tiền")
        if type(approve) is not bool:
            raise ValidationError(field_errors={"approve": "Quyết định duyệt không hợp lệ"})
        clean_note = decision_note.strip() if isinstance(decision_note, str) else ""
        if not approve and len(clean_note) < 3:
            raise ValidationError(
                field_errors={"decision_note": "Vui lòng nhập lý do từ chối (tối thiểu 3 ký tự)"}
            )
        if len(clean_note) > 255:
            raise ValidationError(field_errors={"decision_note": "Ghi chú tối đa 255 ký tự"})

        now = self._clock().astimezone(timezone.utc).replace(microsecond=0)
        with self._context() as conn:
            current = self._require_actor(conn, actor)
            if not (business_manager(current.role) or chain_director(current.role)):
                raise PermissionDeniedError("Chỉ Quản lý hoặc Giám đốc mới được duyệt hoàn tiền")

            refund = self._refunds.get_by_id(conn, refund_id, for_update=True)
            if refund is None:
                raise NotFoundError("Không tìm thấy yêu cầu hoàn tiền")
            if refund.store_id != current.store_id:
                raise PermissionDeniedError("Bạn chỉ được duyệt yêu cầu hoàn tiền của cơ sở hiện tại")
            if refund.status != RefundStatus.PENDING:
                raise ConflictError("Yêu cầu hoàn tiền này đã được xử lý trước đó")
            if refund.requested_by == current.employee_id:
                raise PermissionDeniedError(
                    "Người duyệt hoàn tiền phải khác người tạo yêu cầu (nguyên tắc Maker-Checker)"
                )

            if not approve:
                self._refunds.decide(
                    conn,
                    refund_id=refund.refund_id,
                    status=RefundStatus.REJECTED,
                    decided_by=current.employee_id,
                    decided_at=now,
                    decision_note=clean_note or None,
                    refund_transaction_id=None,
                )
                self._record_audit(conn, current, REFUND_REJECT_AUDIT, refund.refund_id)
                updated = self._refunds.get_by_id(conn, refund.refund_id)
                assert updated is not None
                return updated

            # APPROVE path: void invoice + credit wallet (or record cash disbursement) atomically
            refund_tx_id: int | None = None
            if self._memory:
                invoice = self._data.get_invoice(refund.invoice_id)
                if invoice.status != InvoiceStatus.PAID:
                    raise ConflictError("Hóa đơn không còn ở trạng thái PAID")
                invoice.void()
                if refund.refund_method == RefundMethod.WALLET:
                    customer = self._data.get_customer(refund.customer_id)
                    account = customer.account
                    account.credit(refund.amount)
                    tx_id = self._data.next_id("transaction")
                    tx = AccountTransaction(
                        id=tx_id,
                        code=self._data.make_code("transaction", tx_id),
                        account_id=account.id,
                        employee_id=current.employee_id,
                        session_id=None,
                        type=TransactionType.INVOICE_REFUND,
                        amount=refund.amount,
                        method=PaymentMethod.ACCOUNT_BALANCE,
                        created_at=now,
                    )
                    self._data.transactions[tx_id] = tx
                    self._data.transaction_stores[tx_id] = refund.store_id
                    refund_tx_id = tx_id
            else:
                invoice = self._invoices.get_by_id(conn, refund.invoice_id, for_update=True)
                if invoice is None:
                    raise NotFoundError("Không tìm thấy hóa đơn")
                if invoice.status != InvoiceStatus.PAID:
                    raise ConflictError("Hóa đơn không còn ở trạng thái PAID")
                if not self._invoices.void(conn, invoice.id):
                    raise ConflictError("Hóa đơn đã bị hủy")
                if refund.refund_method == RefundMethod.WALLET:
                    customer = self._customers.get_by_id(conn, refund.customer_id)
                    if customer is None:
                        raise NotFoundError("Không tìm thấy khách hàng")
                    account = self._accounts.get_by_id(conn, customer.account.id, for_update=True)
                    if account is None:
                        raise NotFoundError("Không tìm thấy ví khách hàng")
                    self._accounts.credit_balance(conn, account.id, refund.amount)
                    refund_tx_id = self._accounts.insert_refund_transaction(
                        conn,
                        code=new_transaction_code(),
                        account_id=account.id,
                        employee_id=current.employee_id,
                        amount=refund.amount,
                        store_id=refund.store_id,
                    )
                elif self._shifts is not None:
                    self._shifts.record_system_entry(
                        conn,
                        current,
                        kind="DISBURSEMENT",
                        payment_method=refund.refund_method.value,
                        amount=refund.amount,
                        source_type="INVOICE_REFUND",
                        source_id=refund.refund_id,
                        note=f"Hoàn tiền hóa đơn {refund.invoice_code}",
                    )

            self._refunds.decide(
                conn,
                refund_id=refund.refund_id,
                status=RefundStatus.APPROVED,
                decided_by=current.employee_id,
                decided_at=now,
                decision_note=clean_note or None,
                refund_transaction_id=refund_tx_id,
            )
            self._record_audit(conn, current, REFUND_APPROVE_AUDIT, refund.refund_id)
            updated = self._refunds.get_by_id(conn, refund.refund_id)
            assert updated is not None
            return updated

    def _record_audit(self, conn: Any, actor: EmployeeSession, action: str, target_id: int) -> None:
        if self._audit is not None:
            self._audit.audit(conn, actor, action, target_id)

    def _context(self):
        if self._memory:
            return self._transaction()
        from contextlib import ExitStack

        class _DbCtx:
            def __init__(self, tx_factory):
                self._tx_factory = tx_factory
                self._stack = ExitStack()

            def __enter__(self):
                self._stack.enter_context(errors(memory=False))
                return self._stack.enter_context(self._tx_factory())

            def __exit__(self, exc_type, exc, tb):
                return self._stack.__exit__(exc_type, exc, tb)

        return _DbCtx(self._transaction)

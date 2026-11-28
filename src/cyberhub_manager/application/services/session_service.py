"""LI-06/LI-07 — Linh: SessionService mở phiên và checkout máy.

Service chỉ làm việc qua repository và database.transaction.transaction();
UI không gọi repository hay SQL trực tiếp.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from cyberhub_manager.infrastructure.database.transaction import transaction
from cyberhub_manager.application.services.access import operating_actor
from cyberhub_manager.domain.dtos import (
    CheckoutPreview,
    CheckoutResult,
    EmployeeSession,
    InvoiceDetail,
    InvoiceSummary,
    OpenSessionPreview,
    SessionSegmentSummary,
    SessionSummary,
    TransferMachineResult,
    UnsettledPosOrderSummary,
)
from cyberhub_manager.domain.enums import (
    AccountStatus,
    CustomerStatus,
    MachineStatus,
    PaymentMethod,
    Role,
    SessionStatus,
)
from cyberhub_manager.domain.exceptions import (
    ConflictError,
    InsufficientBalanceError,
    NotFoundError,
    PermissionDeniedError,
    ServiceUnavailableError,
    SettlementRequiredError,
    ValidationError,
)
from cyberhub_manager.domain.models import (
    Account,
    Customer,
    Machine,
    UsageSession,
    estimate_play_minutes,
    minimum_balance,
    MINIMUM_SESSION_MINUTES,
)
from cyberhub_manager.infrastructure.repositories.account_repository import AccountRepository
from cyberhub_manager.infrastructure.repositories.auth_repository import AuthRepository
from cyberhub_manager.infrastructure.repositories.customer_repository import CustomerRepository
from cyberhub_manager.infrastructure.repositories.invoice_repository import InvoiceRepository
from cyberhub_manager.infrastructure.repositories.machine_repository import MachineRepository
from cyberhub_manager.infrastructure.repositories.management_repository import ManagementRepository
from cyberhub_manager.infrastructure.repositories.session_repository import SessionRepository
from cyberhub_manager.infrastructure.db_errors import retry_on_transient, translate_db_errors
from cyberhub_manager.domain.identifiers import new_transaction_code
from cyberhub_manager.domain.policies import Permission, can, separated_rbac, chain_director
from cyberhub_manager.domain.usage_models import calculate_segment_charge

ActorProvider = Callable[[], EmployeeSession | None]

# STAFF, MANAGER và ADMIN đều được mở phiên và checkout trong cửa hàng của mình.
SESSION_ROLES = frozenset({Role.STAFF, Role.MANAGER, Role.ADMIN})

# "SS-" + 17 ký tự hex = 20 ký tự, vừa cột usage_sessions.code VARCHAR(20).
SESSION_CODE_PREFIX = "SS-"
SESSION_CODE_HEX_LENGTH = 17

# "INV-" + 16 ký tự hex = 20 ký tự, vừa cột invoices.code VARCHAR(20).
INVOICE_CODE_PREFIX = "INV-"
INVOICE_CODE_HEX_LENGTH = 16

# P0 chỉ nhận tiền bù bằng tiền mặt hoặc chuyển khoản.
SETTLEMENT_METHODS = frozenset({PaymentMethod.CASH, PaymentMethod.TRANSFER})

MACHINE_BUSY = "Máy đang được sử dụng"
CUSTOMER_BUSY = "Khách hàng đang có phiên khác"
WRONG_STORE = "Bạn chỉ được thao tác dữ liệu của cửa hàng hiện tại"
MACHINE_NOT_FOUND = "Không tìm thấy máy"
CUSTOMER_NOT_FOUND = "Không tìm thấy khách hàng"
MACHINE_ARCHIVED = "Máy đã ngừng sử dụng"
MACHINE_MAINTENANCE = "Máy đang bảo trì"
CUSTOMER_INACTIVE = "Khách hàng đã ngừng hoạt động"
ACCOUNT_LOCKED = "Tài khoản khách hàng đã bị khóa"
NOT_ENOUGH_BALANCE = f"Số dư chưa đủ cho {MINIMUM_SESSION_MINUTES} phút sử dụng"
NO_ACTIVE_SESSION = "Máy không có phiên đang hoạt động"
SESSION_HAS_POS_ORDERS = "Không thể hủy phiên đã phát sinh đơn gọi món chưa hủy"
SESSION_HAS_UNSETTLED_POS = "Phiên còn đơn đồ ăn/nước chưa thanh toán. Vui lòng tất toán hoặc hủy đơn POS trước khi checkout."
SESSION_CANCEL_AUDIT = "SESSION_CANCEL"
SESSION_TRANSFER_AUDIT = "SESSION_TRANSFER"
TRANSFER_SAME_MACHINE = "Máy đích phải khác máy đang sử dụng"
CURRENT_TIME_INVALID = "Thời gian tính phí phải có timezone"
ALREADY_CHECKED_OUT = "Phiên này đã được checkout"
BALANCE_CHANGED = "Số dư tài khoản vừa thay đổi, vui lòng xem lại"
SETTLEMENT_INVALID = "Tiền bù phải là số nguyên không âm"
SETTLEMENT_NOT_ENOUGH = "Tiền bù chưa đủ để số dư không âm"
SETTLEMENT_EXCESS = "Tiền bù phải bằng đúng số tiền còn thiếu"
METHOD_INVALID = "Phương thức chỉ được là tiền mặt hoặc chuyển khoản"
METHOD_NOT_ALLOWED = "Không chọn phương thức khi không có tiền bù"

# Lưới an toàn cuối của unique index: hai phiên ACTIVE (SES-03), mỗi phiên một hóa đơn (INV-01).
_DUPLICATES = {
    "uq_usage_sessions_active_machine": ("machine_id", MACHINE_BUSY),
    "uq_usage_sessions_active_customer": ("customer_id", CUSTOMER_BUSY),
    "uq_active_usage_machine": ("machine_id", MACHINE_BUSY),
    "uq_active_usage_customer": ("customer_id", CUSTOMER_BUSY),
    "uq_invoices_session": ("machine_id", ALREADY_CHECKED_OUT),
}


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _is_positive_id(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _conflict(field: str, message: str) -> ConflictError:
    """field_errors giúp UI biết đánh dấu ô khách hay ô máy."""

    return ConflictError(message, field_errors={field: message})


def new_session_code() -> str:
    return SESSION_CODE_PREFIX + uuid4().hex[:SESSION_CODE_HEX_LENGTH]


def new_invoice_code() -> str:
    return INVOICE_CODE_PREFIX + uuid4().hex[:INVOICE_CODE_HEX_LENGTH]


def _validate_settlement_input(
    settlement_amount: int, method: PaymentMethod | None
) -> PaymentMethod | None:
    """Kiểm tra dữ liệu UI gửi lên; đủ hay thiếu tiền bù xét sau khi tính phí."""

    if (
        isinstance(settlement_amount, bool)
        or not isinstance(settlement_amount, int)
        or settlement_amount < 0
    ):
        raise ValidationError(field_errors={"settlement_amount": SETTLEMENT_INVALID})
    if settlement_amount == 0:
        if method is not None:
            raise ValidationError(field_errors={"method": METHOD_NOT_ALLOWED})
        return None

    if (
        not isinstance(method, PaymentMethod)
        or method not in SETTLEMENT_METHODS
    ):
        raise ValidationError(
            field_errors={"method": METHOD_INVALID}
        )

    return method


def _check_settlement_amount(
    preview: CheckoutPreview,
    settlement_amount: int,
) -> None:
    """Require settlement to equal the current outstanding amount."""

    required = preview.settlement_required

    if settlement_amount < required:
        raise SettlementRequiredError(
            field_errors={
                "settlement_amount": SETTLEMENT_NOT_ENOUGH,
            },
            details={
                "settlement_required": required,
                "usage_cost": preview.usage_cost,
                "balance_before": preview.balance_before,
            },
        )

    if settlement_amount > required:
        raise ValidationError(
            field_errors={
                "settlement_amount": SETTLEMENT_EXCESS,
            }
        )


def _session_summary(
    session: UsageSession, customer: Customer, machine: Machine
) -> SessionSummary:
    return SessionSummary(
        session_id=session.id,
        session_code=session.code,
        customer_id=customer.id,
        customer_code=customer.code,
        customer_name=customer.full_name,
        machine_id=machine.id,
        machine_code=machine.code,
        machine_name=machine.name,
        started_at=session.started_at,
        hourly_rate=session.hourly_rate,
        status=session.status,
    )


def _build_checkout_preview(
    session: UsageSession,
    customer: Customer,
    machine: Machine,
    balance: int,
    at: datetime,
    bonus_balance: int = 0,
    closed_segments: list[SessionSegmentSummary] | None = None,
    unsettled_pos_orders: list[UnsettledPosOrderSummary] | None = None,
) -> CheckoutPreview:
    """SES-07, SES-08 + Stage 2 multi-segment & unified POS guard.

    preview_checkout và complete_checkout dùng chung để hai bên không lệch số.
    """

    segments = list(closed_segments or [])
    pos_orders = tuple(unsettled_pos_orders or ())
    pos_total = sum(order.total_amount for order in pos_orders)

    if segments:
        tail_start = segments[-1].ended_at
        effective_at = max(at, tail_start)
        tail_minutes, tail_cost = calculate_segment_charge(
            tail_start, effective_at, session.hourly_rate, allow_zero_minutes=True
        )
        all_segments = tuple(
            [
                *segments,
                SessionSegmentSummary(
                    seq_no=len(segments) + 1,
                    machine_id=machine.id,
                    machine_code=machine.code,
                    machine_name=machine.name,
                    hourly_rate=session.hourly_rate,
                    started_at=tail_start,
                    ended_at=effective_at,
                    billed_minutes=tail_minutes,
                    segment_cost=tail_cost,
                ),
            ]
        )
        billed_minutes = max(1, sum(seg.billed_minutes for seg in all_segments))
        cost = sum(seg.segment_cost for seg in all_segments)
        elapsed = session.elapsed_seconds(effective_at)
    else:
        billed_minutes = session.calculate_billed_minutes(at)
        cost = session.calculate_cost(at)
        elapsed = session.elapsed_seconds(at)
        all_segments = ()

    projected = balance - cost
    can_checkout = len(pos_orders) == 0
    blocked_reason = (
        None
        if can_checkout
        else f"Còn {len(pos_orders)} đơn POS chưa thanh toán (tổng {pos_total:,} ₫). Vui lòng tất toán trước khi checkout."
    )
    return CheckoutPreview(
        session=_session_summary(session, customer, machine),
        calculated_at=at,
        elapsed_seconds=elapsed,
        billed_minutes=billed_minutes,
        usage_cost=cost,
        balance_before=balance,
        projected_balance=projected,
        # Số dư dự kiến âm chỉ báo số tiền cần bù; không tự kết thúc phiên.
        settlement_required=max(0, -projected),
        bonus_balance=bonus_balance,
        bonus_used=min(bonus_balance, cost),
        segments=all_segments,
        unsettled_pos_orders=pos_orders,
        unsettled_pos_total=pos_total,
        can_checkout=can_checkout,
        blocked_reason=blocked_reason,
    )


class SessionService:
    """Triển khai SessionServiceProtocol trên MySQL."""

    def __init__(
        self,
        machine_repo: MachineRepository | None = None,
        session_repo: SessionRepository | None = None,
        customer_repo: CustomerRepository | None = None,
        account_repo: AccountRepository | None = None,
        auth_repo: AuthRepository | None = None,
        invoice_repo: InvoiceRepository | None = None,
        audit_repo: Any | None = None,
        actor_provider: ActorProvider | None = None,
        transaction_factory: Callable[[], AbstractContextManager[Any]] = transaction,
        clock: Callable[[], datetime] = _utc_now,
        shift_service=None,
    ) -> None:
        self._machines = machine_repo or MachineRepository()
        self._sessions = session_repo or SessionRepository()
        self._customers = customer_repo or CustomerRepository()
        self._accounts = account_repo or AccountRepository()
        self._auth = auth_repo or AuthRepository()
        self._invoices = invoice_repo or InvoiceRepository()
        self._audit = audit_repo or ManagementRepository()
        # Không có provider thì không có phiên đăng nhập, mọi thao tác bị từ chối.
        self._actor_provider = actor_provider
        self._transaction = transaction_factory
        self._clock = clock
        self._shifts = shift_service

    def preview_open(
        self,
        customer_id: int,
        machine_id: int,
        actor: EmployeeSession,
    ) -> OpenSessionPreview:
        with self._database() as conn:
            current = self._require_actor(conn, actor)
            customer, account, machine = self._check_can_open(
                conn, current, customer_id, machine_id
            )

        balance = account.balance
        rate = machine.hourly_rate
        required = minimum_balance(rate)
        can_open = balance >= required
        return OpenSessionPreview(
            customer_id=customer.id,
            machine_id=machine.id,
            balance=balance,
            hourly_rate=rate,
            minimum_balance=required,
            estimated_minutes=estimate_play_minutes(balance, rate),
            can_open=can_open,
            blocked_reason=None if can_open else NOT_ENOUGH_BALANCE,
            as_of=self._clock(),
        )

    @retry_on_transient
    def open_session(
        self,
        customer_id: int,
        machine_id: int,
        actor: EmployeeSession,
    ) -> SessionSummary:
        with self._database() as conn:
            current = self._require_actor(conn, actor)
            customer, account, machine = self._check_can_open(
                conn, current, customer_id, machine_id, lock=True
            )

            required = minimum_balance(machine.hourly_rate)
            if account.balance < required:
                raise InsufficientBalanceError(
                    NOT_ENOUGH_BALANCE,
                    details={
                        "balance": account.balance,
                        "minimum_balance": required,
                        "required_top_up": required - account.balance,
                    },
                )

            # Cột DATETIME không lưu phần giây lẻ; bỏ trước để giá trị trả về khớp DB.
            started_at = self._clock().replace(microsecond=0)
            code = new_session_code()
            session_id = self._sessions.create(
                conn,
                code=code,
                customer_id=customer.id,
                machine_id=machine.id,
                opened_by=current.employee_id,
                started_at=started_at,
                # SES-02: chụp đơn giá lúc mở; đổi giá máy sau đó không ảnh hưởng phiên.
                hourly_rate=machine.hourly_rate,
            )
            if not self._machines.mark_in_use(conn, machine.id):
                # Raise trong transaction để rollback cả phiên vừa insert.
                raise _conflict("machine_id", MACHINE_BUSY)

        return SessionSummary(
            session_id=session_id,
            session_code=code,
            customer_id=customer.id,
            customer_code=customer.code,
            customer_name=customer.full_name,
            machine_id=machine.id,
            machine_code=machine.code,
            machine_name=machine.name,
            started_at=started_at,
            hourly_rate=machine.hourly_rate,
            status=SessionStatus.ACTIVE,
        )

    def preview_checkout(
        self,
        machine_id: int,
        current_time: datetime,
    ) -> CheckoutPreview:
        if not isinstance(current_time, datetime) or current_time.utcoffset() is None:
            raise ValidationError(field_errors={"current_time": CURRENT_TIME_INVALID})
        at = current_time.astimezone(timezone.utc)

        with self._database() as conn:
            # Contract không nhận actor: dùng chính người đang đăng nhập.
            logged_in = self._actor_provider() if self._actor_provider else None
            current = self._require_actor(conn, logged_in)
            machine, session, customer = self._get_active_session(
                conn, current, machine_id
            )
            segments = (
                self._sessions.list_segments(conn, session.id)
                if hasattr(self._sessions, "list_segments")
                else []
            )
            unsettled_pos = (
                self._sessions.list_unsettled_pos_orders(conn, session.id)
                if hasattr(self._sessions, "list_unsettled_pos_orders")
                else []
            )

        return _build_checkout_preview(
            session,
            customer,
            machine,
            customer.account.balance,
            at,
            customer.account.bonus_balance,
            closed_segments=segments,
            unsettled_pos_orders=unsettled_pos,
        )

    @retry_on_transient
    def complete_checkout(
        self,
        machine_id: int,
        actor: EmployeeSession,
        settlement_amount: int,
        method: PaymentMethod | None,
    ) -> CheckoutResult:
        method = _validate_settlement_input(settlement_amount, method)

        with self._database() as conn:
            current = self._require_actor(conn, actor)
            machine, session, customer, account = self._lock_for_checkout(
                conn, current, machine_id
            )
            unsettled_pos = (
                self._sessions.list_unsettled_pos_orders(conn, session.id)
                if hasattr(self._sessions, "list_unsettled_pos_orders")
                else []
            )
            if unsettled_pos:
                raise _conflict("machine_id", SESSION_HAS_UNSETTLED_POS)

            segments = (
                self._sessions.list_segments(conn, session.id)
                if hasattr(self._sessions, "list_segments")
                else []
            )
            floor_time = segments[-1].ended_at if segments else session.started_at
            # Tính lại bằng giờ server và số dư đã khóa; không tin số liệu từ UI.
            ended_at = max(self._clock().replace(microsecond=0), floor_time)
            preview = _build_checkout_preview(
                session,
                customer,
                machine,
                account.balance,
                ended_at,
                account.bonus_balance,
                closed_segments=segments,
                unsettled_pos_orders=unsettled_pos,
            )
            _check_settlement_amount(preview, settlement_amount)
            if segments:
                cost = session.complete_with_cost(
                    current.employee_id, ended_at, preview.usage_cost
                )
            else:
                cost = session.complete(current.employee_id, ended_at)

            # Cộng tiền bù trước để lệnh trừ phí không bao giờ làm số dư âm.
            if settlement_amount:
                self._accounts.credit_balance(conn, account.id, settlement_amount)
                settlement_id = self._accounts.insert_debt_settlement_transaction(
                    conn,
                    code=new_transaction_code(),
                    account_id=account.id,
                    employee_id=current.employee_id,
                    session_id=session.id,
                    settlement_amount=settlement_amount,
                    method=method,
                    store_id=current.store_id,
                )
                account.credit(settlement_amount)
                if self._shifts is not None:
                    self._shifts.record_system_entry(
                        conn, current, kind="RECEIPT", payment_method=method.value,
                        amount=settlement_amount, source_type="SESSION_SETTLEMENT",
                        source_id=settlement_id, note="Thu tiền bù phiên máy",
                    )
            if not self._accounts.debit_balance(conn, account.id, cost):
                raise ConflictError(BALANCE_CHANGED)
            account.debit(cost)
            usage_transaction_id = self._accounts.insert_usage_payment_transaction(
                conn,
                code=new_transaction_code(),
                account_id=account.id,
                employee_id=current.employee_id,
                session_id=session.id,
                usage_cost=cost,
                store_id=current.store_id,
            )

            if not self._sessions.complete(conn, session):
                raise _conflict("machine_id", ALREADY_CHECKED_OUT)
            if not self._machines.mark_available(conn, machine.id):
                raise _conflict("machine_id", NO_ACTIVE_SESSION)

            invoice_id = self._invoices.create(
                conn,
                code=new_invoice_code(),
                session_id=session.id,
                customer_id=customer.id,
                employee_id=current.employee_id,
                store_id=machine.store_id,
                usage_cost=cost,
                settlement_amount=settlement_amount,
                **({"bonus_used":preview.bonus_used} if preview.bonus_used else {}),
            )
            # Đọc lại để created_at đúng giờ MySQL ghi.
            invoice = self._invoices.get_by_id(conn, invoice_id)
            if invoice is None:
                raise ServiceUnavailableError()

        summary = InvoiceSummary(
            invoice_id=invoice.id,
            invoice_code=invoice.code,
            session_id=session.id,
            customer_id=customer.id,
            customer_name=customer.full_name,
            employee_id=current.employee_id,
            employee_name=current.full_name,
            store_id=invoice.store_id,
            store_name=current.store_name,
            usage_cost=invoice.usage_cost,
            settlement_amount=invoice.settlement_amount,
            total_amount=invoice.total_amount,
            status=invoice.status,
            created_at=invoice.created_at,
            bonus_used=preview.bonus_used,
        )
        return CheckoutResult(
            invoice=InvoiceDetail(
                invoice=summary,
                session=_session_summary(session, customer, machine),
                ended_at=ended_at,
                billed_minutes=preview.billed_minutes,
            ),
            balance_after=account.balance,
            bonus_used=preview.bonus_used,
            bonus_balance_after=account.bonus_balance,
        )

    @retry_on_transient
    def cancel_session(
        self,
        machine_id: int,
        actor: EmployeeSession,
    ) -> SessionSummary:
        with self._database() as conn:
            current = self._require_actor(conn, actor)
            machine, session, customer, _account = self._lock_for_checkout(
                conn, current, machine_id
            )
            if self._sessions.has_open_pos_orders(conn, session.id):
                raise _conflict("machine_id", SESSION_HAS_POS_ORDERS)

            ended_at = max(self._clock().replace(microsecond=0), session.started_at)
            session.cancel(current.employee_id, ended_at)
            if not self._sessions.cancel(conn, session):
                raise _conflict("machine_id", NO_ACTIVE_SESSION)
            if not self._machines.mark_available(conn, machine.id):
                raise _conflict("machine_id", NO_ACTIVE_SESSION)
            self._audit.audit(conn, current, SESSION_CANCEL_AUDIT, session.id)

        return _session_summary(session, customer, machine)

    @retry_on_transient
    def transfer_machine(
        self,
        source_machine_id: int,
        target_machine_id: int,
        actor: EmployeeSession,
    ) -> TransferMachineResult:
        """Move an ACTIVE session to an AVAILABLE machine in the same store, preserving per-segment pricing."""
        if not _is_positive_id(source_machine_id) or not _is_positive_id(target_machine_id):
            raise ValidationError(field_errors={"target_machine_id": "Vui lòng chọn máy hợp lệ"})
        if source_machine_id == target_machine_id:
            raise ValidationError(field_errors={"target_machine_id": TRANSFER_SAME_MACHINE})

        with self._database() as conn:
            current = self._require_actor(conn, actor)
            # Deadlock-free deterministic locking order: always lock smaller machine_id first.
            first_id, second_id = sorted((source_machine_id, target_machine_id))
            first = self._get_machine(conn, first_id, for_update=True)
            second = self._get_machine(conn, second_id, for_update=True)
            src = first if first.id == source_machine_id else second
            dst = second if first.id == source_machine_id else first

            if src.store_id != current.store_id or dst.store_id != current.store_id:
                raise PermissionDeniedError(WRONG_STORE)
            if not dst.is_active:
                raise _conflict("target_machine_id", MACHINE_ARCHIVED)
            if dst.status == MachineStatus.MAINTENANCE:
                raise _conflict("target_machine_id", MACHINE_MAINTENANCE)
            if dst.status != MachineStatus.AVAILABLE:
                raise _conflict("target_machine_id", MACHINE_BUSY)
            if self._sessions.get_active_by_machine(conn, dst.id, for_update=True) is not None:
                raise _conflict("target_machine_id", MACHINE_BUSY)

            session = self._sessions.get_active_by_machine(conn, src.id, for_update=True)
            if session is None or src.status != MachineStatus.IN_USE:
                raise _conflict("machine_id", NO_ACTIVE_SESSION)

            customer = self._get_customer(conn, session.customer_id)
            prior_segments = self._sessions.list_segments(conn, session.id)
            seg_start = prior_segments[-1].ended_at if prior_segments else session.started_at
            now = max(self._clock().replace(microsecond=0), seg_start)
            seg_minutes, seg_cost = calculate_segment_charge(
                seg_start, now, session.hourly_rate, allow_zero_minutes=True
            )
            seq_no = len(prior_segments) + 1
            self._sessions.insert_segment(
                conn,
                session_id=session.id,
                seq_no=seq_no,
                machine_id=src.id,
                hourly_rate=session.hourly_rate,
                started_at=seg_start,
                ended_at=now,
                billed_minutes=seg_minutes,
                segment_cost=seg_cost,
                transferred_by=current.employee_id,
            )
            if not self._sessions.transfer_machine(
                conn,
                session_id=session.id,
                from_machine_id=src.id,
                to_machine_id=dst.id,
                new_hourly_rate=dst.hourly_rate,
            ):
                raise _conflict("machine_id", NO_ACTIVE_SESSION)
            if not self._machines.mark_available(conn, src.id):
                raise _conflict("machine_id", NO_ACTIVE_SESSION)
            if not self._machines.mark_in_use(conn, dst.id):
                raise _conflict("target_machine_id", MACHINE_BUSY)

            session.transfer_to(dst.id, dst.hourly_rate)
            self._audit.audit(conn, current, SESSION_TRANSFER_AUDIT, session.id)
            all_segments = tuple(self._sessions.list_segments(conn, session.id))
            closed_segment = all_segments[-1]

        return TransferMachineResult(
            session=_session_summary(session, customer, dst),
            from_machine_id=src.id,
            from_machine_code=src.code,
            to_machine_id=dst.id,
            to_machine_code=dst.code,
            closed_segment=closed_segment,
            segments=all_segments,
        )

    def _require_actor(
        self, conn: Any, requested_actor: EmployeeSession
    ) -> EmployeeSession:
        """Đọc lại actor từ DB; không tin role/store do caller truyền vào."""

        actor = self._actor_provider() if self._actor_provider else None
        if (
            not isinstance(actor, EmployeeSession)
            or not _is_positive_id(actor.employee_id)
            or not _is_positive_id(actor.store_id)
        ):
            raise PermissionDeniedError()

        # actor truyền vào phải đúng là người đang đăng nhập.
        if (
            not isinstance(requested_actor, EmployeeSession)
            or requested_actor.employee_id != actor.employee_id
            or requested_actor.store_id != actor.store_id
        ):
            raise PermissionDeniedError()

        current = operating_actor(conn,self._auth,actor)
        # Role lấy từ DB; actor khai role khác DB (vd. STAFF tự nhận MANAGER) bị từ chối.
        if (requested_actor.role != current.role or current.role not in SESSION_ROLES
                or not can(current.role, Permission.OPERATE)):
            raise PermissionDeniedError()
        return current

    def _check_can_open(
        self,
        conn: Any,
        current: EmployeeSession,
        customer_id: int,
        machine_id: int,
        *,
        lock: bool = False,
    ) -> tuple[Customer, Account, Machine]:
        """Mọi điều kiện mở phiên trừ số dư; vi phạm thì raise exception.

        lock=True (open_session) khóa máy, account và phiên bằng FOR UPDATE.
        """
        machine = self._get_machine(conn, machine_id, for_update=lock)
        if machine.store_id != current.store_id:
            raise PermissionDeniedError(WRONG_STORE)
        if not machine.is_active:
            raise _conflict("machine_id", MACHINE_ARCHIVED)
        if machine.status == MachineStatus.MAINTENANCE:
            raise _conflict("machine_id", MACHINE_MAINTENANCE)
        if machine.status != MachineStatus.AVAILABLE:
            raise _conflict("machine_id", MACHINE_BUSY)

        customer = self._get_customer(conn, customer_id)
        if (separated_rbac() and not chain_director(current.role)
                and not self._customers.has_store_link(conn, customer_id, current.store_id)):
            raise NotFoundError(CUSTOMER_NOT_FOUND)
        if customer.status != CustomerStatus.ACTIVE:
            raise _conflict("customer_id", CUSTOMER_INACTIVE)
        # Khi mở phiên, khóa dòng account để số dư không đổi giữa lúc kiểm tra và insert.
        account = (
            self._accounts.get_by_id(conn, customer.account.id, for_update=True)
            if lock
            else customer.account
        )
        if account is None:
            raise NotFoundError(CUSTOMER_NOT_FOUND)
        if account.status != AccountStatus.ACTIVE:
            raise _conflict("customer_id", ACCOUNT_LOCKED)

        if self._sessions.get_active_by_machine(conn, machine.id, for_update=lock) is not None:
            raise _conflict("machine_id", MACHINE_BUSY)
        if self._sessions.get_active_by_customer(conn, customer.id, for_update=lock) is not None:
            raise _conflict("customer_id", CUSTOMER_BUSY)
        return customer, account, machine

    def _get_active_session(
        self, conn: Any, current: EmployeeSession, machine_id: int
    ) -> tuple[Machine, UsageSession, Customer]:
        """Máy thuộc cửa hàng hiện tại và đang có phiên ACTIVE; không khóa dữ liệu."""

        machine = self._get_machine(conn, machine_id)
        if machine.store_id != current.store_id:
            raise PermissionDeniedError(WRONG_STORE)
        session = self._sessions.get_active_by_machine(conn, machine.id)
        if session is None or machine.status != MachineStatus.IN_USE:
            raise _conflict("machine_id", NO_ACTIVE_SESSION)
        return machine, session, self._get_customer(conn, session.customer_id)

    def _lock_for_checkout(
        self, conn: Any, current: EmployeeSession, machine_id: int
    ) -> tuple[Machine, UsageSession, Customer, Account]:
        """Khóa máy -> account -> phiên (cùng thứ tự mở phiên) rồi kiểm tra lại."""

        machine = self._get_machine(conn, machine_id, for_update=True)
        if machine.store_id != current.store_id:
            raise PermissionDeniedError(WRONG_STORE)
        # Đọc thường để biết cần khóa account của khách nào.
        session = self._sessions.get_active_by_machine(conn, machine.id)
        if session is None or machine.status != MachineStatus.IN_USE:
            raise _conflict("machine_id", NO_ACTIVE_SESSION)
        customer = self._get_customer(conn, session.customer_id)
        account = self._accounts.get_by_id(conn, customer.account.id, for_update=True)
        locked = self._sessions.get_active_by_machine(conn, machine.id, for_update=True)
        # Phiên đã bị checkout hoặc đổi giữa lúc đọc và lúc khóa thì dừng lại.
        if account is None or locked is None or locked.id != session.id:
            raise _conflict("machine_id", NO_ACTIVE_SESSION)
        return machine, locked, customer, account

    def _get_machine(
        self, conn: Any, machine_id: int, *, for_update: bool = False
    ) -> Machine:
        if _is_positive_id(machine_id):
            machine = self._machines.get_by_id(conn, machine_id, for_update=for_update)
            if machine is not None:
                return machine
        raise NotFoundError(MACHINE_NOT_FOUND)

    def _get_customer(self, conn: Any, customer_id: int) -> Customer:
        if _is_positive_id(customer_id):
            customer = self._customers.get_by_id(conn, customer_id)
            if customer is not None:
                return customer
        raise NotFoundError(CUSTOMER_NOT_FOUND)

    @contextmanager
    def _database(self) -> Iterator[Any]:
        """Mở transaction và đổi lỗi MySQL thành lỗi nghiệp vụ theo contract."""

        with translate_db_errors(duplicates=_DUPLICATES):
            with self._transaction() as conn:
                yield conn

"""DTO dùng chung giữa service và UI."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime

from cyberhub_manager.domain.enums import (
    AccountStatus,
    CustomerStatus,
    InvoiceStatus,
    MachineArchiveAction,
    MachineStatus,
    PaymentMethod,
    RefundMethod,
    RefundStatus,
    Role,
    SessionStatus,
    TransactionType,
)


@dataclass(frozen=True)
class EmployeeSession:
    employee_id: int
    employee_code: str
    full_name: str
    username: str
    store_id: int
    store_code: str
    store_name: str
    role: Role
    auth_version: int = 0
    credential_update_required: bool = False


@dataclass(frozen=True)
class CustomerSummary:
    customer_id: int
    customer_code: str
    full_name: str
    phone: str
    account_id: int
    username: str
    balance: int
    customer_status: CustomerStatus
    account_status: AccountStatus
    bonus_balance: int = 0

    @property
    def cash_balance(self) -> int:
        return self.balance - self.bonus_balance


@dataclass(frozen=True)
class SessionSummary:
    session_id: int
    session_code: str
    customer_id: int
    customer_code: str
    customer_name: str
    machine_id: int
    machine_code: str
    machine_name: str
    started_at: datetime
    hourly_rate: int
    status: SessionStatus


@dataclass(frozen=True)
class SessionSegmentSummary:
    seq_no: int
    machine_id: int
    machine_code: str
    machine_name: str
    hourly_rate: int
    started_at: datetime
    ended_at: datetime
    billed_minutes: int
    segment_cost: int


@dataclass(frozen=True)
class UnsettledPosOrderSummary:
    order_id: int
    order_code: str
    status: str
    total_amount: int
    created_at: datetime


@dataclass(frozen=True)
class TransferMachineResult:
    session: SessionSummary
    from_machine_id: int
    from_machine_code: str
    to_machine_id: int
    to_machine_code: str
    closed_segment: SessionSegmentSummary
    segments: tuple[SessionSegmentSummary, ...] = ()


@dataclass(frozen=True)
class ActiveSessionSummary:
    session: SessionSummary
    account_balance: int
    elapsed_seconds: int
    estimated_cost: int
    projected_balance: int
    as_of: datetime
    segments_count: int = 0
    estimated_remaining_minutes: int = 0


@dataclass(frozen=True)
class MachineSummary:
    machine_id: int
    machine_code: str
    store_id: int
    name: str
    status: MachineStatus
    hourly_rate: int
    is_active: bool
    updated_at: datetime
    active_session: ActiveSessionSummary | None


@dataclass(frozen=True)
class TransactionSummary:
    transaction_id: int
    transaction_code: str
    account_id: int
    session_id: int | None
    type: TransactionType
    amount: int
    method: PaymentMethod
    employee_id: int
    employee_name: str
    created_at: datetime


@dataclass(frozen=True)
class TopUpResult:
    customer_id: int
    account_id: int
    balance_before: int
    balance_after: int
    transaction: TransactionSummary
    bonus_amount: int = 0
    bonus_balance_after: int = 0
    bonus_transaction: TransactionSummary | None = None


@dataclass(frozen=True)
class OpenSessionPreview:
    customer_id: int
    machine_id: int
    balance: int
    hourly_rate: int
    minimum_balance: int
    estimated_minutes: int
    can_open: bool
    blocked_reason: str | None
    as_of: datetime


@dataclass(frozen=True)
class CheckoutPreview:
    session: SessionSummary
    calculated_at: datetime
    elapsed_seconds: int
    billed_minutes: int
    usage_cost: int
    balance_before: int
    projected_balance: int
    settlement_required: int
    bonus_balance: int = 0
    bonus_used: int = 0
    segments: tuple[SessionSegmentSummary, ...] = ()
    unsettled_pos_orders: tuple[UnsettledPosOrderSummary, ...] = ()
    unsettled_pos_total: int = 0
    can_checkout: bool = True
    blocked_reason: str | None = None


@dataclass(frozen=True)
class InvoiceSummary:
    invoice_id: int
    invoice_code: str
    session_id: int
    customer_id: int
    customer_name: str
    employee_id: int
    employee_name: str
    store_id: int
    store_name: str
    usage_cost: int
    settlement_amount: int
    total_amount: int
    status: InvoiceStatus
    created_at: datetime
    bonus_used: int = 0


@dataclass(frozen=True)
class InvoiceDetail:
    invoice: InvoiceSummary
    session: SessionSummary
    ended_at: datetime
    billed_minutes: int


@dataclass(frozen=True)
class CheckoutResult:
    invoice: InvoiceDetail
    balance_after: int
    bonus_used: int = 0
    bonus_balance_after: int = 0


@dataclass(frozen=True)
class DailyRevenue:
    date: date
    invoice_count: int
    revenue: int


@dataclass(frozen=True)
class MachineArchiveResult:
    machine_id: int
    action: MachineArchiveAction


@dataclass(frozen=True)
class InvoiceFilters:
    date_from: date | None = None
    date_to: date | None = None
    keyword: str = ""
    customer_id: int | None = None
    status: InvoiceStatus | None = None


@dataclass(frozen=True)
class InvoiceRefundSummary:
    refund_id: int
    refund_code: str
    invoice_id: int
    invoice_code: str
    store_id: int
    customer_id: int
    customer_name: str
    amount: int
    refund_method: RefundMethod
    reason: str
    status: RefundStatus
    requested_by: int
    requested_by_name: str
    requested_at: datetime
    decided_by: int | None = None
    decided_by_name: str | None = None
    decided_at: datetime | None = None
    decision_note: str | None = None
    refund_transaction_id: int | None = None

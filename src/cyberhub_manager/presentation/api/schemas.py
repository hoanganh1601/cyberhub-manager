"""Strict Pydantic v2 schemas for OpenAPI 3.1 contract generation (Web + Mobile)."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class ApiModel(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


# ---------------------------------------------------------------------------
# Errors & Health
# ---------------------------------------------------------------------------
class ApiErrorBody(ApiModel):
    code: str
    message: str
    field_errors: dict[str, str] = Field(default_factory=dict)
    details: dict[str, Any] = Field(default_factory=dict)
    request_id: str


class ApiErrorResponse(ApiModel):
    error: ApiErrorBody


class HealthLiveResponse(ApiModel):
    status: Literal["ok"] = "ok"
    service: str = "cyberhub-api-v1"
    mode: Literal["demo", "mysql"]


class HealthReadyResponse(ApiModel):
    status: Literal["ready", "degraded"]
    mode: Literal["demo", "mysql"]
    rbac_policy: Literal["legacy", "separated"]
    redis_configured: bool
    database_ok: bool


# ---------------------------------------------------------------------------
# Auth & Session (Dual-Mode: Web HttpOnly Cookie + Mobile Bearer JWT)
# ---------------------------------------------------------------------------
class EmployeeSessionDTO(ApiModel):
    employee_id: int
    employee_code: str
    full_name: str
    username: str
    role: str
    store_id: int
    store_name: str
    auth_version: int = 0
    credential_update_required: bool = False


class CustomerSessionDTO(ApiModel):
    customer_id: int
    account_id: int
    username: str
    full_name: str
    auth_version: int = 0


class SessionStateResponse(ApiModel):
    actor: EmployeeSessionDTO | None = None
    customer: CustomerSessionDTO | None = None
    permissions: list[str] = Field(default_factory=list)
    csrf_token: str
    mode: Literal["demo", "mysql"]
    rbac_policy: Literal["legacy", "separated"]
    email_verification_enabled: bool = False
    today: date


class LoginRequest(ApiModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)
    kind: Literal["staff", "customer"] = "staff"
    client_type: Literal["WEB", "MOBILE"] = "WEB"
    device_label: str = Field(default="", max_length=120)


class AuthTokenResponse(ApiModel):
    actor: EmployeeSessionDTO | None = None
    customer: CustomerSessionDTO | None = None
    permissions: list[str] = Field(default_factory=list)
    csrf_token: str | None = None
    access_token: str | None = None
    refresh_token: str | None = None
    token_type: Literal["Bearer"] = "Bearer"
    expires_in_seconds: int
    mode: Literal["demo", "mysql"]
    rbac_policy: Literal["legacy", "separated"]
    today: date


class RefreshRequest(ApiModel):
    refresh_token: str | None = None
    device_label: str = Field(default="", max_length=120)


class RegisterCustomerRequest(ApiModel):
    full_name: str = Field(min_length=2, max_length=100)
    phone: str = Field(min_length=10, max_length=15)
    username: str = Field(min_length=4, max_length=30)
    password: str = Field(min_length=6, max_length=72)
    confirmation: str = Field(min_length=6, max_length=72)
    client_type: Literal["WEB", "MOBILE"] = "WEB"
    device_label: str = Field(default="", max_length=120)


class ChangeEmployeePasswordRequest(ApiModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=72)
    confirm_password: str = Field(min_length=8, max_length=72)


class LogoutResponse(ApiModel):
    logged_out: bool = True
    csrf_token: str


# ---------------------------------------------------------------------------
# Stores, Machines, Sessions
# ---------------------------------------------------------------------------
class StoreDTO(ApiModel):
    id: int
    code: str
    name: str
    address: str
    status: str


class SwitchStoreRequest(ApiModel):
    store_id: int = Field(ge=1)


class SessionSummaryDTO(ApiModel):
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
    status: str


class ActiveSessionEstimateDTO(ApiModel):
    session: SessionSummaryDTO
    elapsed_seconds: int
    estimated_cost: int
    account_balance: int
    projected_balance: int
    bonus_balance: int = 0


class MachineDTO(ApiModel):
    machine_id: int
    machine_code: str
    name: str
    store_id: int
    hourly_rate: int
    status: str
    is_active: bool
    room_type: str = "STANDARD"
    active_session: ActiveSessionEstimateDTO | None = None


class MachineCountsDTO(ApiModel):
    total: int
    available: int
    in_use: int
    maintenance: int
    online_customers: int


class MachineListResponse(ApiModel):
    store_id: int
    counts: MachineCountsDTO
    items: list[MachineDTO]


class OpenSessionPreviewRequest(ApiModel):
    customer_id: int = Field(ge=1)


class OpenSessionPreviewDTO(ApiModel):
    customer_id: int
    machine_id: int
    balance: int
    hourly_rate: int
    minimum_balance: int
    estimated_minutes: int
    can_open: bool
    blocked_reason: str | None = None
    as_of: datetime


class OpenSessionRequest(ApiModel):
    customer_id: int = Field(ge=1)


class CheckoutPreviewDTO(ApiModel):
    session: SessionSummaryDTO
    calculated_at: datetime
    elapsed_seconds: int
    billed_minutes: int
    usage_cost: int
    balance_before: int
    projected_balance: int
    settlement_required: int
    bonus_balance: int = 0
    bonus_used: int = 0


class CheckoutRequest(ApiModel):
    settlement_amount: int = Field(default=0, ge=0)
    method: Literal["CASH", "TRANSFER"] | None = None


class MaintenanceToggleRequest(ApiModel):
    enabled: bool


# ---------------------------------------------------------------------------
# Customers, Wallet, Invoices, Revenue
# ---------------------------------------------------------------------------
class CustomerDTO(ApiModel):
    customer_id: int
    customer_code: str
    full_name: str
    phone: str
    customer_status: str
    account_id: int
    account_code: str
    username: str
    balance: int
    account_status: str
    bonus_balance: int = 0
    cash_balance: int = 0


class TransactionDTO(ApiModel):
    transaction_id: int
    transaction_code: str
    type: str
    amount: int
    method: str
    employee_name: str
    created_at: datetime


class TopUpPreviewRequest(ApiModel):
    amount: int = Field(ge=1, le=100_000_000)


class TopUpQuoteDTO(ApiModel):
    amount: int
    bonus_amount: int
    total_credit: int
    promotion_code: str | None = None
    promotion_name: str | None = None


class TopUpRequest(ApiModel):
    amount: int = Field(ge=1, le=100_000_000)
    method: Literal["CASH", "TRANSFER"]


class TopUpResultDTO(ApiModel):
    customer_id: int
    account_id: int
    balance_before: int
    balance_after: int
    bonus_amount: int = 0
    bonus_balance_after: int = 0
    transaction: TransactionDTO


class InvoiceSummaryDTO(ApiModel):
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
    status: str
    created_at: datetime
    bonus_used: int = 0


class InvoiceDetailDTO(ApiModel):
    invoice: InvoiceSummaryDTO
    session: SessionSummaryDTO
    ended_at: datetime
    billed_minutes: int


class CheckoutResultDTO(ApiModel):
    invoice: InvoiceDetailDTO
    balance_after: int
    bonus_used: int = 0
    bonus_balance_after: int = 0


class DailyRevenueDTO(ApiModel):
    date: date
    invoice_count: int
    revenue: int


class RevenueResponse(ApiModel):
    store_id: int
    date_from: date
    date_to: date
    total_revenue: int
    total_invoices: int
    days: list[DailyRevenueDTO]


# ---------------------------------------------------------------------------
# SSE Real-Time Event Contract
# ---------------------------------------------------------------------------
class DomainEventDTO(ApiModel):
    id: str
    channel: str
    event: str
    payload: dict[str, Any]
    created_at: str

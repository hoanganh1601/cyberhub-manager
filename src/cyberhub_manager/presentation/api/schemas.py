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
    totp_code: str | None = Field(default=None, max_length=24)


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
    password: str = Field(min_length=8, max_length=72)
    confirmation: str = Field(min_length=8, max_length=72)
    privacy_consent: bool = True
    client_type: Literal["WEB", "MOBILE"] = "WEB"
    device_label: str = Field(default="", max_length=120)


class ChangeEmployeePasswordRequest(ApiModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=72)
    confirm_password: str = Field(min_length=8, max_length=72)


class SelfEmployeeProfileDTO(ApiModel):
    id: int
    employee_id: int
    code: str
    username: str
    role: str
    home_store_id: int
    home_store_code: str
    home_store_name: str
    full_name: str
    employment_status: Literal["ACTIVE", "INACTIVE"] = "ACTIVE"
    job_title: str | None = None
    employment_type: Literal["FULL_TIME", "PART_TIME", "PROBATION"] = "FULL_TIME"
    primary_shift: Literal["MORNING", "AFTERNOON", "NIGHT", "ROTATING"] = "ROTATING"
    hire_date: str | None = None
    date_of_birth: str | None = None
    gender: Literal["MALE", "FEMALE", "OTHER"] | None = None
    national_id_masked: str | None = None
    has_national_id: bool = False
    phone: str | None = None
    email: str | None = None
    address: str | None = None
    emergency_contact_name: str | None = None
    emergency_contact_phone: str | None = None
    credential_update_required: bool = False


class UpdateSelfEmployeeProfileRequest(ApiModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True, extra="forbid")

    phone: str | None = Field(default=None, max_length=20)
    email: str | None = Field(default=None, max_length=120)
    address: str | None = Field(default=None, max_length=255)
    emergency_contact_name: str | None = Field(default=None, max_length=100)
    emergency_contact_phone: str | None = Field(default=None, max_length=20)


class LogoutResponse(ApiModel):
    logged_out: bool = True
    csrf_token: str


class ActiveSessionDeviceDTO(ApiModel):
    session_id: str
    client_type: str
    device_label: str
    created_at: str
    expires_at: str
    is_current: bool = False


class RevokeSessionsResponse(ApiModel):
    revoked_count: int


class TwoFactorStatusDTO(ApiModel):
    enabled: bool
    supported: bool
    recommended: bool = False
    required: bool = False
    recovery_codes_remaining: int = 0
    recovery_codes: list[str] | None = None
    enabled_at: str | None = None


class TwoFactorSetupRequest(ApiModel):
    current_password: str = Field(min_length=1, max_length=128)


class TwoFactorSetupDTO(ApiModel):
    secret: str
    otpauth_uri: str
    qr_size: int
    qr_path: str


class TwoFactorCodeRequest(ApiModel):
    code: str = Field(min_length=6, max_length=12)


class TwoFactorDisableRequest(ApiModel):
    current_password: str = Field(min_length=1, max_length=128)
    code: str = Field(min_length=6, max_length=12)


class AuditLogEntryDTO(ApiModel):
    id: int
    employee_id: int
    actor_name: str
    actor_username: str
    actor_role: str
    store_id: int
    store_name: str
    action: str
    action_label: str
    severity: Literal["HIGH", "MEDIUM", "INFO"] = "INFO"
    entity_id: int
    created_at: str


class AuditAnomalyDTO(ApiModel):
    code: str
    severity: Literal["HIGH", "MEDIUM", "INFO"] = "HIGH"
    message: str


class AuditLogListResponse(ApiModel):
    items: list[AuditLogEntryDTO] = Field(default_factory=list)
    anomalies: list[AuditAnomalyDTO] = Field(default_factory=list)
    summary: dict[str, int] = Field(default_factory=dict)
    scope: Literal["CHAIN", "STORE", "IAM_ONLY"] = "CHAIN"


class CustomerPrivacyStatusDTO(ApiModel):
    version: str
    consented_at: str | None = None
    regulation: str = "Nghị định 13/2023/NĐ-CP"


class CloseCustomerAccountRequest(ApiModel):
    current_password: str = Field(min_length=1, max_length=128)
    confirmation_text: str = Field(min_length=3, max_length=40)


class CloseCustomerAccountResponse(ApiModel):
    anonymized: bool = True
    customer_id: int
    closed_at: str
    csrf_token: str


class CustomerEmailAddressRequest(ApiModel):
    email: str = Field(min_length=3, max_length=254)


class CustomerEmailTokenPasswordRequest(ApiModel):
    token: str = Field(min_length=16, max_length=128)
    password: str = Field(min_length=8, max_length=72)
    confirmation: str = Field(min_length=8, max_length=72)


class RegisterCustomerCounterEmailRequest(ApiModel):
    full_name: str = Field(min_length=2, max_length=100)
    phone: str = Field(min_length=10, max_length=15)
    email: str = Field(min_length=3, max_length=254)
    username: str = Field(min_length=4, max_length=30)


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
    segments_count: int = 0
    estimated_remaining_minutes: int = 0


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


class SessionSegmentDTO(ApiModel):
    seq_no: int
    machine_id: int
    machine_code: str
    machine_name: str
    hourly_rate: int
    started_at: datetime
    ended_at: datetime
    billed_minutes: int
    segment_cost: int


class UnsettledPosOrderDTO(ApiModel):
    order_id: int
    order_code: str
    status: str
    total_amount: int
    created_at: datetime


class TransferMachineRequest(ApiModel):
    target_machine_id: int = Field(ge=1)


class TransferMachineResultDTO(ApiModel):
    session: SessionSummaryDTO
    from_machine_id: int
    from_machine_code: str
    to_machine_id: int
    to_machine_code: str
    closed_segment: SessionSegmentDTO
    segments: list[SessionSegmentDTO] = Field(default_factory=list)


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
    segments: list[SessionSegmentDTO] = Field(default_factory=list)
    unsettled_pos_orders: list[UnsettledPosOrderDTO] = Field(default_factory=list)
    unsettled_pos_total: int = 0
    can_checkout: bool = True
    blocked_reason: str | None = None


class CheckoutRequest(ApiModel):
    settlement_amount: int = Field(default=0, ge=0)
    method: Literal["CASH", "TRANSFER"] | None = None


class MaintenanceToggleRequest(ApiModel):
    enabled: bool


class CreateMachineRequest(ApiModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=100)
    hourly_rate: int = Field(ge=1000, le=10_000_000)
    room_type: Literal["STANDARD", "VIP", "COUPLE", "SUPER_VIP"] = "STANDARD"


class UpdateMachineRequest(ApiModel):
    name: str = Field(min_length=1, max_length=100)
    hourly_rate: int = Field(ge=1000, le=10_000_000)
    room_type: Literal["STANDARD", "VIP", "COUPLE", "SUPER_VIP"] | None = None


class SetMachineRoomRequest(ApiModel):
    room_type: Literal["STANDARD", "VIP", "COUPLE", "SUPER_VIP"]


class MachineArchiveResultDTO(ApiModel):
    machine_id: int
    action: str


class InvoiceRefundDTO(ApiModel):
    refund_id: int
    refund_code: str
    invoice_id: int
    invoice_code: str
    store_id: int
    customer_id: int
    customer_name: str
    amount: int
    refund_method: Literal["WALLET", "CASH", "TRANSFER"]
    reason: str
    status: Literal["PENDING", "APPROVED", "REJECTED"]
    requested_by: int
    requested_by_name: str
    requested_at: datetime
    decided_by: int | None = None
    decided_by_name: str | None = None
    decided_at: datetime | None = None
    decision_note: str | None = None
    refund_transaction_id: int | None = None


class CreateRefundRequest(ApiModel):
    amount: int = Field(ge=1)
    refund_method: Literal["WALLET", "CASH", "TRANSFER"] = "WALLET"
    reason: str = Field(min_length=5, max_length=255)


class DecideRefundRequest(ApiModel):
    approve: bool
    decision_note: str = Field(default="", max_length=255)


# ---------------------------------------------------------------------------
# Customers, Wallet, Invoices, Revenue
# ---------------------------------------------------------------------------
class CustomerDTO(ApiModel):
    customer_id: int
    customer_code: str
    full_name: str
    phone: str
    phone_masked: bool = False
    customer_status: str
    account_id: int
    account_code: str
    username: str
    balance: int
    account_status: str
    bonus_balance: int = 0
    cash_balance: int = 0


class CustomerPhoneRevealDTO(ApiModel):
    customer_id: int
    phone: str


class CreateCustomerRequest(ApiModel):
    full_name: str = Field(min_length=2, max_length=100)
    phone: str = Field(min_length=10, max_length=15)
    username: str = Field(min_length=4, max_length=30)
    password: str = Field(min_length=8, max_length=72)


class UpdateCustomerRequest(ApiModel):
    full_name: str = Field(min_length=2, max_length=100)
    phone: str = Field(min_length=10, max_length=15)


class SetCustomerStatusRequest(ApiModel):
    status: Literal["ACTIVE", "INACTIVE"]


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
    invoice_count: int = 0
    machine_revenue: int = 0
    menu_order_count: int = 0
    menu_revenue: int = 0
    refund_count: int = 0
    revenue: int = 0


class TopMachineMetricDTO(ApiModel):
    machine_code: str
    machine_name: str
    session_count: int
    billed_minutes: int
    revenue: int


class PeakHourMetricDTO(ApiModel):
    hour: int
    invoice_count: int
    revenue: int


class TopMenuItemMetricDTO(ApiModel):
    item_name: str
    quantity: int
    revenue: int


class RevenueResponse(ApiModel):
    store_id: int
    date_from: date
    date_to: date
    total_revenue: int
    machine_revenue: int = 0
    menu_revenue: int = 0
    total_invoices: int
    menu_order_count: int = 0
    refund_count: int = 0
    previous_total_revenue: int = 0
    change_percent: float | None = None
    days: list[DailyRevenueDTO]
    top_machines: list[TopMachineMetricDTO] = Field(default_factory=list)
    peak_hours: list[PeakHourMetricDTO] = Field(default_factory=list)
    top_menu_items: list[TopMenuItemMetricDTO] = Field(default_factory=list)


class ForecastDayDTO(ApiModel):
    day: date
    predicted_revenue: float
    predicted_customers: int
    predicted_sessions: int
    room_sessions: dict[str, int] = Field(default_factory=dict)
    room_revenue: dict[str, float] = Field(default_factory=dict)


class ForecastRoomSummaryDTO(ApiModel):
    room_type: str
    sessions: int
    revenue: float
    average_revenue_per_session: float


class ForecastSummaryDTO(ApiModel):
    total_revenue: float
    average_daily_revenue: float
    total_customers: int
    average_daily_customers: float
    total_sessions: int
    average_daily_sessions: float
    peak_customer_day: date
    peak_customer_count: int
    peak_revenue_day: date
    peak_revenue: float


class ForecastPlanningDTO(ApiModel):
    revenue_target: float
    busy_days: list[date] = Field(default_factory=list)
    suggested_extra_staff: int
    estimated_drinks: int
    estimated_meals: int
    room_focus: str
    room_focus_revenue: float
    note: str


class ForecastingDashboardResponse(ApiModel):
    horizon_days: int
    source: str
    is_simulated: bool
    trained_at: str | None = None
    forecast_from: date
    forecast_to: date
    is_stale: bool
    selected_models: dict[str, Any] = Field(default_factory=dict)
    metrics: dict[str, Any] = Field(default_factory=dict)
    predictions: list[ForecastDayDTO]
    summary: ForecastSummaryDTO
    room_types: list[ForecastRoomSummaryDTO]
    planning: ForecastPlanningDTO


# ---------------------------------------------------------------------------
# POS Kitchen & Customer Gaming Portal DTOs: POS F&B, Kitchen Display System (KDS), Promotions, Reversals & Vouchers
# ---------------------------------------------------------------------------
class MenuCategoryDTO(ApiModel):
    id: int
    store_id: int
    page: Literal["FOOD", "DRINK"]
    name: str
    sort_order: int
    is_active: bool


class SaveMenuCategoryRequest(ApiModel):
    page: Literal["FOOD", "DRINK"]
    name: str = Field(min_length=1, max_length=60)
    sort_order: int = Field(default=0, ge=0, le=9999)
    is_active: bool = True


class MenuItemDTO(ApiModel):
    id: int
    store_id: int
    category_id: int
    name: str
    description: str
    price: int
    sort_order: int
    is_visible: bool
    is_available: bool
    image_version: str | None = None
    updated_at: datetime | None = None


class SaveMenuItemRequest(ApiModel):
    category_id: int = Field(ge=1)
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=200)
    price: int = Field(ge=1000, le=10_000_000)
    sort_order: int = Field(default=0, ge=0, le=9999)
    is_visible: bool = True
    is_available: bool = True


class SetMenuItemAvailabilityRequest(ApiModel):
    available: bool


class MenuItemChangeDTO(ApiModel):
    item_id: int
    employee_id: int
    employee_name: str
    field: str
    old_value: str | None = None
    new_value: str | None = None
    created_at: datetime


class PosMenuManageResponse(ApiModel):
    store_id: int
    can_manage: bool
    can_set_availability: bool
    can_prepare: bool
    can_serve: bool
    can_cancel: bool
    can_collect_payment: bool
    categories: list[MenuCategoryDTO]
    items: list[MenuItemDTO]


class MenuOrderLineDTO(ApiModel):
    item_id: int
    item_name: str
    unit_price: int
    quantity: int
    amount: int


class MenuOrderDTO(ApiModel):
    id: int
    code: str
    store_id: int
    account_id: int
    customer_name: str
    machine_code: str
    status: str
    total_amount: int
    discount_amount: int = 0
    net_amount: int
    promotion_code: str | None = None
    note: str = ""
    lines: list[MenuOrderLineDTO]
    created_at: datetime
    handled_by: int | None = None
    payment_method: str | None = None
    paid_at: datetime | None = None
    paid_by: int | None = None
    cancel_reason: str | None = None
    reservation_expires_at: datetime | None = None


class UpdatePosOrderStatusRequest(ApiModel):
    status: Literal["PREPARING", "SERVED", "CANCELLED"]
    reason: str | None = Field(default=None, max_length=255)


class PayPosOrderRequest(ApiModel):
    method: Literal["CASH", "TRANSFER"]


class PosPromotionDTO(ApiModel):
    id: int
    store_id: int
    code: str
    kind: Literal["BOGO", "PLAY_DRINK", "TIER_PERCENT"]
    item_id: int | None = None
    value: int
    minimum_tier: str | None = None
    starts_at: datetime
    ends_at: datetime
    is_active: bool


class SavePosPromotionRequest(ApiModel):
    promotion_id: int | None = Field(default=None, ge=1)
    code: str = Field(min_length=3, max_length=30)
    kind: Literal["BOGO", "PLAY_DRINK", "TIER_PERCENT"]
    item_id: int | None = Field(default=None, ge=1)
    value: int = Field(ge=1, le=1_000_000)
    minimum_tier: Literal["BRONZE", "SILVER", "GOLD", "PLATINUM"] | None = None
    starts_at: datetime
    ends_at: datetime
    is_active: bool = True


class PosReversalDTO(ApiModel):
    id: int
    order_id: int
    store_id: int
    requested_by: int
    reason: str
    disposition: Literal["RESTOCK", "WASTE"]
    status: Literal["PENDING", "APPROVED", "REJECTED"]
    refund_amount: int = 0
    refund_method: str | None = None
    refund_reference: str | None = None
    decided_by: int | None = None
    decided_at: datetime | None = None


class RequestPosReversalRequest(ApiModel):
    reason: str = Field(min_length=5, max_length=255)
    disposition: Literal["RESTOCK", "WASTE"] = "WASTE"


class DecidePosReversalRequest(ApiModel):
    approve: bool
    refund_confirmed: bool = False
    refund_method: Literal["CASH", "TRANSFER"] | None = None
    refund_reference: str | None = Field(default=None, max_length=100)


class VoucherViewDTO(ApiModel):
    id: int
    code: str
    name: str
    reward_type: str
    value: int
    min_order_amount: int
    store_name: str | None = None
    state: str
    source: str
    issued_at: datetime
    expires_at: datetime
    used_at: datetime | None = None
    customer_id: int
    customer_name: str


class PosVoucherLookupResponse(ApiModel):
    voucher: VoucherViewDTO
    applies_here: bool
    orders: list[MenuOrderDTO] = Field(default_factory=list)


class PosVoucherRedeemRequest(ApiModel):
    code: str = Field(min_length=4, max_length=24)
    customer_id: int = Field(ge=1)
    order_id: int | None = Field(default=None, ge=1)


class PosVoucherRedeemResultDTO(ApiModel):
    voucher_code: str
    reward_type: str
    discount: int = 0
    bonus_credited: int = 0
    points_granted: int = 0


# ---------------------------------------------------------------------------
# POS Kitchen & Customer Gaming Portal DTOs: Customer Gaming Portal (/api/v1/portal/*)
# ---------------------------------------------------------------------------
class PortalWalletDTO(ApiModel):
    balance: int
    bonus_balance: int = 0
    cash_balance: int = 0


class PortalActiveSessionDTO(ApiModel):
    id: int
    code: str
    machine_code: str
    machine_name: str
    store_id: int
    store_name: str
    hourly_rate: int
    started_at: datetime
    elapsed_seconds: int
    estimated_cost: int
    projected_balance: int
    remaining_minutes: int


class PortalChartPointDTO(ApiModel):
    day: date
    spent: int
    topped_up: int


class PortalStoreBriefDTO(ApiModel):
    id: int
    name: str
    address: str | None = None


class PortalPromotionDTO(ApiModel):
    id: int
    code: str
    name: str
    store_id: int | None = None
    minimum_amount: int
    bonus_percent: int
    starts_at: datetime
    ends_at: datetime
    minimum_tier: str = "BRONZE"
    minimum_points: int = 0


class PortalLoyaltyTierDTO(ApiModel):
    tier: str
    minimum_spend: int


class PortalLoyaltySummaryDTO(ApiModel):
    points: int
    eligible_spend: int
    tier: str
    next_tier: str | None = None
    next_spend: int | None = None
    remaining_spend: int = 0
    progress_percent: int = 0
    enabled: bool = True
    unit_amount: int = 10000
    rule_version: int = 1
    tiers: list[PortalLoyaltyTierDTO] = Field(default_factory=list)


class PortalDashboardResponse(ApiModel):
    profile: CustomerSessionDTO
    wallet: PortalWalletDTO
    account_status: str
    as_of: datetime
    timezone: str
    date_from: date
    date_to: date
    days: int
    totals: dict[str, int]
    chart: list[PortalChartPointDTO]
    active_sessions: list[PortalActiveSessionDTO]
    stores: list[PortalStoreBriefDTO]
    store_id: int | None = None
    promotions: list[PortalPromotionDTO]
    member: PortalLoyaltySummaryDTO
    avatar_version: str | None = None


class PortalRoomAvailabilityItemDTO(ApiModel):
    room_type: str
    available: int
    in_use: int = 0
    maintenance: int = 0
    total: int
    min_rate: int | None = None
    max_rate: int | None = None


class PortalAvailabilityResponse(ApiModel):
    store_id: int
    store_name: str
    rooms: list[PortalRoomAvailabilityItemDTO]
    as_of: datetime
    next_update_at: datetime
    refresh_seconds: int


class PortalHistoryResponse(ApiModel):
    kind: Literal["transactions", "invoices", "sessions"]
    items: list[dict[str, Any]]
    total: int
    page: int
    page_size: int


class PortalUsageAnalysisResponse(ApiModel):
    usage_seconds: int
    sessions: int
    machines: int
    average_seconds: int
    longest_seconds: int
    daily: list[dict[str, Any]]
    hours: list[dict[str, Any]]
    weekdays: list[dict[str, Any]]
    stores: list[dict[str, Any]]
    peak_day: dict[str, Any] | None = None
    as_of: datetime
    date_from: date
    date_to: date
    days: int
    timezone: str


class PortalMemberResponse(PortalLoyaltySummaryDTO):
    history: dict[str, Any]


class PortalNotificationDTO(ApiModel):
    key: str
    kind: str
    code: str | None = None
    name: str | None = None
    amount: int | None = None
    bonus_percent: int | None = None
    store_name: str | None = None
    remaining_minutes: int | None = None
    created_at: datetime
    ends_at: datetime | None = None
    severity: Literal["info", "success", "warning"]
    read: bool


class PortalNotificationsResponse(ApiModel):
    items: list[PortalNotificationDTO]
    unread: int
    limit: int
    days: int
    as_of: datetime


class MarkNotificationsReadRequest(ApiModel):
    keys: list[str] = Field(min_length=1, max_length=50)


class MarkNotificationsReadResponse(ApiModel):
    marked: int


class PortalPromotionQuoteRequest(ApiModel):
    store_id: int = Field(ge=1)
    amount: int = Field(ge=1, le=100_000_000)


class PortalPromotionQuoteResponse(ApiModel):
    amount: int
    bonus_amount: int
    credited_total: int
    promotion: PortalPromotionDTO | None = None
    next_tier: PortalPromotionDTO | None = None
    amount_to_next: int = 0
    as_of: datetime
    store_id: int


class PortalMenuCategoryGroupDTO(ApiModel):
    category: MenuCategoryDTO
    items: list[MenuItemDTO]


class PortalMenuPageDTO(ApiModel):
    page: Literal["FOOD", "DRINK"]
    categories: list[PortalMenuCategoryGroupDTO]


class PortalActiveSessionRefDTO(ApiModel):
    machine_code: str
    store_id: int


class PortalMenuResponse(ApiModel):
    store_id: int
    store_name: str
    stores: list[PortalStoreBriefDTO]
    pages: list[PortalMenuPageDTO]
    session: PortalActiveSessionRefDTO | None = None
    can_order: bool
    orders: list[MenuOrderDTO]


class PlaceOrderLineRequest(ApiModel):
    item_id: int = Field(ge=1)
    quantity: int = Field(ge=1, le=20)


class PlacePortalOrderRequest(ApiModel):
    lines: list[PlaceOrderLineRequest] = Field(min_length=1, max_length=20)
    note: str = Field(default="", max_length=200)


class PortalVouchersResponse(ApiModel):
    items: list[VoucherViewDTO]
    active: int
    as_of: datetime


class GameCatalogEntryDTO(ApiModel):
    code: str
    name: str
    active: bool
    featured: bool
    sponsored: bool
    reward_mode: str


class GamePrizeDTO(ApiModel):
    index: int
    label: str
    coins: int


class GameConfigDTO(ApiModel):
    name: str
    is_active: bool
    daily_limit: int
    min_interval_seconds: int
    prizes: list[GamePrizeDTO]


class GameWalletDTO(ApiModel):
    balance: int
    is_locked: bool
    locked_reason: str | None = None


class GameSessionDTO(ApiModel):
    id: int
    prize_index: int
    prize_label: str
    coins: int
    played_on: date
    created_at: datetime


class CoinLedgerEntryDTO(ApiModel):
    id: int
    delta: int
    reason: str
    ref: str
    balance_after: int
    voucher_id: int | None = None
    created_at: datetime


class CoinShopItemDTO(ApiModel):
    id: int
    name: str
    reward_type: str
    value: int
    coin_cost: int
    valid_days: int
    store_name: str | None = None


class PortalGameResponse(ApiModel):
    catalog: list[GameCatalogEntryDTO]
    game: GameConfigDTO
    wallet: GameWalletDTO
    spins_left: int
    bonus_spins: int
    history: list[GameSessionDTO]
    ledger: list[CoinLedgerEntryDTO]
    shop: list[CoinShopItemDTO]
    as_of: datetime


class GameLeaderboardEntryDTO(ApiModel):
    rank: int | None = None
    display_name: str
    username: str
    coins_earned: int
    sessions: int
    best_prize: int
    current_balance: int
    is_me: bool = False


class PortalGameLeaderboardResponse(ApiModel):
    period: Literal["week", "all"]
    items: list[GameLeaderboardEntryDTO]
    me: GameLeaderboardEntryDTO
    as_of: datetime


class GameSpinResultDTO(ApiModel):
    session_id: int
    prize_index: int
    label: str
    coins: int
    balance: int
    spins_left: int


class RedeemCoinRewardRequest(ApiModel):
    catalog_id: int = Field(ge=1)
    request_key: str = Field(min_length=8, max_length=64)


class RedeemCoinRewardResultDTO(ApiModel):
    voucher: VoucherViewDTO
    balance: int
    replayed: bool


class PortalAdsStatusResponse(ApiModel):
    enabled: bool
    mode: str
    daily_cap: int
    remaining: int
    reward_type: str
    reward_amount: int


class AdCreativeBriefDTO(ApiModel):
    title: str
    body: str
    cta: str


class AdStartResultDTO(ApiModel):
    token: str
    provider: str
    duration_seconds: int
    creative: AdCreativeBriefDTO
    reward_type: str
    reward_amount: int


class AdCompleteRequest(ApiModel):
    token: str = Field(min_length=32, max_length=32)


class AdCompleteResultDTO(ApiModel):
    reward_type: str
    reward_amount: int
    coin_balance: int


class PortalProfileDTO(ApiModel):
    customer_id: int
    customer_code: str
    account_id: int
    account_code: str
    username: str
    full_name: str
    phone: str
    status: str


class UpdatePortalProfileRequest(ApiModel):
    full_name: str = Field(min_length=2, max_length=100)
    phone: str = Field(min_length=10, max_length=15)
    current_password: str = Field(min_length=1, max_length=128)


class ChangePortalPasswordRequest(ApiModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=72)
    confirmation: str = Field(min_length=8, max_length=72)


class AvatarUpdateResponse(ApiModel):
    avatar_version: str | None = None


# ---------------------------------------------------------------------------
# Back-Office Administration & AI Assistant DTOs: Full Back-Office Administration & Gemini AI Assistant
# ---------------------------------------------------------------------------
class SaveStoreRequest(ApiModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=100)
    address: str = Field(min_length=1, max_length=255)
    status: Literal["ACTIVE", "INACTIVE"] = "ACTIVE"


class EmployeeDTO(ApiModel):
    id: int
    code: str
    store_id: int
    full_name: str
    username: str
    role: str
    status: str
    credential_update_required: bool = False
    issued_temporary_password: str | None = None


class EmployeeCredentialSuggestionDTO(ApiModel):
    username: str
    temporary_password: str
    full_name: str
    profile_code: str | None = None


class SaveEmployeeRequest(ApiModel):
    store_id: int = Field(ge=1)
    full_name: str = Field(min_length=2, max_length=100)
    username: str = Field(default="", max_length=30)
    role: Literal["STAFF", "KITCHEN", "INVENTORY", "MANAGER", "DIRECTOR", "ADMIN"] = "STAFF"
    status: Literal["ACTIVE", "INACTIVE", "LOCKED"] = "ACTIVE"
    password: str = Field(default="", max_length=72)
    profile_id: int | None = Field(default=None, ge=1)


class ResetEmployeePasswordRequest(ApiModel):
    temporary_password: str = Field(default="", max_length=72)


class SetStoreAssignmentRequest(ApiModel):
    store_id: int = Field(ge=1)
    enabled: bool


class SaveEmployeeProfileRequest(ApiModel):
    store_id: int = Field(ge=1)
    full_name: str = Field(min_length=2, max_length=100)
    employment_status: Literal["ACTIVE", "INACTIVE"] = "ACTIVE"
    phone: str | None = Field(default=None, max_length=20)
    email: str | None = Field(default=None, max_length=120)
    national_id: str | None = Field(default=None, max_length=20)
    date_of_birth: str | None = Field(default=None, max_length=20)
    gender: Literal["MALE", "FEMALE", "OTHER"] | None = None
    job_title: str | None = Field(default=None, max_length=80)
    recommended_role: Literal["STAFF", "KITCHEN", "INVENTORY", "MANAGER", "DIRECTOR", "ADMIN"] = "STAFF"
    employment_type: Literal["FULL_TIME", "PART_TIME", "PROBATION"] = "FULL_TIME"
    primary_shift: Literal["MORNING", "AFTERNOON", "NIGHT", "ROTATING"] = "ROTATING"
    hire_date: str | None = Field(default=None, max_length=20)
    address: str | None = Field(default=None, max_length=255)
    emergency_contact_name: str | None = Field(default=None, max_length=100)
    emergency_contact_phone: str | None = Field(default=None, max_length=20)
    hr_notes: str | None = Field(default=None, max_length=500)


class TopUpPromotionDTO(ApiModel):
    id: int
    code: str
    name: str
    store_id: int | None = None
    minimum_amount: int
    bonus_percent: int
    starts_at: datetime
    ends_at: datetime
    is_active: bool = True
    minimum_tier: str = "BRONZE"
    minimum_points: int = 0
    target_customer_id: int | None = None


class SaveTopUpPromotionRequest(ApiModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=100)
    store_id: int | None = Field(default=None, ge=1)
    minimum_amount: int = Field(ge=1, le=100_000_000)
    bonus_percent: int = Field(ge=0, le=100)
    starts_at: datetime
    ends_at: datetime
    is_active: bool = True
    minimum_tier: Literal["BRONZE", "SILVER", "GOLD", "PLATINUM"] = "BRONZE"
    minimum_points: int = Field(default=0, ge=0)
    target_customer_id: int | None = Field(default=None, ge=1)


class LoyaltySettingsDTO(ApiModel):
    enabled: bool = True
    unit_amount: int = Field(ge=1, le=100_000_000)
    silver_spend: int = Field(ge=1)
    gold_spend: int = Field(ge=2)
    platinum_spend: int = Field(ge=3)
    version: int = Field(ge=1)


class SaveRewardCatalogRequest(ApiModel):
    code: str = Field(min_length=2, max_length=20)
    name: str = Field(min_length=1, max_length=80)
    reward_type: Literal["FOOD_DISCOUNT", "FREE_DRINK", "PLAYTIME_CREDIT", "MEMBER_POINTS"]
    value: int = Field(ge=1)
    min_order_amount: int = Field(default=0, ge=0)
    valid_days: int = Field(default=30, ge=1, le=365)
    coin_cost: int | None = Field(default=None, ge=1)
    is_active: bool = True
    all_stores: bool = False


class IssueManualVoucherRequest(ApiModel):
    catalog_id: int = Field(ge=1)
    customer_id: int = Field(ge=1)


class RevokeVoucherRequest(ApiModel):
    reason: str = Field(min_length=3, max_length=200)


class SaveGamePrizeItem(ApiModel):
    label: str = Field(min_length=1, max_length=40)
    coins: int = Field(ge=0, le=1000)
    weight: int = Field(ge=1, le=1000)


class SaveGameConfigRequest(ApiModel):
    is_active: bool = True
    daily_limit: int = Field(ge=1, le=20)
    min_interval_seconds: int = Field(ge=1, le=60)
    prizes: list[SaveGamePrizeItem] = Field(min_length=2, max_length=12)


class SetGameWalletLockRequest(ApiModel):
    locked: bool
    reason: str = Field(default="", max_length=200)


class SaveAdSettingsRequest(ApiModel):
    enabled: bool = True
    mode: Literal["HOUSE", "NETWORK"] = "HOUSE"
    daily_cap: int = Field(ge=1, le=10)
    reward_type: Literal["EXTRA_SPIN", "COINS"] = "EXTRA_SPIN"
    reward_amount: int = Field(ge=1, le=100)


class SaveAdCreativeRequest(ApiModel):
    code: str = Field(min_length=2, max_length=20)
    title: str = Field(min_length=1, max_length=80)
    body: str = Field(min_length=1, max_length=300)
    cta: str = Field(default="", max_length=40)
    duration_seconds: int = Field(default=15, ge=5, le=60)
    is_active: bool = True


class CreateIngredientRequest(ApiModel):
    name: str = Field(min_length=1, max_length=100)
    unit: Literal["g", "ml", "each"]
    reorder_point: int = Field(default=0, ge=0)


class ReceiveIngredientRequest(ApiModel):
    quantity: int = Field(ge=1)
    reference_code: str = Field(min_length=1, max_length=60)
    request_id: str = Field(min_length=32, max_length=64)
    note: str = Field(default="", max_length=255)


class MoveIngredientRequest(ApiModel):
    kind: Literal["ISSUE", "RETURN"]
    quantity: int = Field(ge=1)
    reference_code: str = Field(min_length=1, max_length=60)
    request_id: str = Field(min_length=32, max_length=64)
    note: str = Field(min_length=1, max_length=255)


class ProposeInventoryCountRequest(ApiModel):
    counted_on_hand: int = Field(ge=0)
    reason: str = Field(min_length=1, max_length=255)
    request_id: str = Field(min_length=32, max_length=64)


class DecideInventoryCountRequest(ApiModel):
    approve: bool


class RecipePartInput(ApiModel):
    ingredient_id: int = Field(ge=1)
    quantity_per_unit: int = Field(ge=1, le=1_000_000_000)


class SaveItemRecipeRequest(ApiModel):
    track_stock: bool = True
    parts: list[RecipePartInput] = Field(default_factory=list, max_length=30)


class OpenShiftRequest(ApiModel):
    opening_cash: int = Field(ge=0, le=1_000_000_000)


class ShiftEntryRequest(ApiModel):
    kind: Literal["EXPENSE", "REFUND", "CASH_DROP", "ADJUSTMENT_IN", "ADJUSTMENT_OUT"]
    payment_method: Literal["CASH", "TRANSFER"] = "CASH"
    amount: int = Field(ge=1, le=1_000_000_000)
    note: str = Field(min_length=1, max_length=255)


class CloseShiftRequest(ApiModel):
    counted_cash: int = Field(ge=0, le=1_000_000_000)


class ReviewShiftRequest(ApiModel):
    note: str = Field(min_length=1, max_length=255)


class ReportIncidentRequest(ApiModel):
    machine_id: int = Field(ge=1)
    severity: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"] = "MEDIUM"
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(min_length=1, max_length=1000)


class IncidentPartItem(ApiModel):
    name: str = Field(min_length=1, max_length=120)
    quantity: int = Field(ge=1, le=1000)
    unit_cost: int = Field(ge=0, le=1_000_000_000)


class TransitionIncidentRequest(ApiModel):
    status: Literal["ASSIGNED", "IN_PROGRESS", "COMPLETED", "VERIFIED", "CANCELLED"]
    assigned_to: int | None = Field(default=None, ge=1)
    note: str = Field(default="", max_length=500)
    resolution: str | None = Field(default=None, max_length=1000)
    labor_cost: int = Field(default=0, ge=0)
    parts: list[IncidentPartItem] = Field(default_factory=list)


class SaveSupplierRequest(ApiModel):
    code: str = Field(min_length=1, max_length=24)
    name: str = Field(min_length=1, max_length=120)
    payment_terms_days: int = Field(default=0, ge=0, le=365)
    phone: str = Field(default="", max_length=20)
    email: str = Field(default="", max_length=120)
    address: str = Field(default="", max_length=255)
    is_active: bool = True


class PurchaseLineInput(ApiModel):
    ingredient_id: int = Field(ge=1)
    quantity: int = Field(ge=1)
    unit_cost: int | None = Field(default=None, ge=0)


class CreatePurchaseRequestPayload(ApiModel):
    reason: str = Field(min_length=1, max_length=255)
    lines: list[PurchaseLineInput] = Field(min_length=1, max_length=50)


class DecidePurchaseRequestPayload(ApiModel):
    approve: bool


class CreatePurchaseOrderPayload(ApiModel):
    request_id: int = Field(ge=1)
    supplier_id: int = Field(ge=1)
    expected_at: str | None = None
    lines: list[PurchaseLineInput] = Field(min_length=1, max_length=50)


class ReceiveLineInput(ApiModel):
    ingredient_id: int = Field(ge=1)
    accepted_quantity: int = Field(default=0, ge=0)
    damaged_quantity: int = Field(default=0, ge=0)
    missing_quantity: int = Field(default=0, ge=0)


class ReceivePurchaseOrderPayload(ApiModel):
    request_id: str = Field(min_length=32, max_length=64)
    note: str = Field(default="", max_length=255)
    lines: list[ReceiveLineInput] = Field(min_length=1, max_length=50)


class ApprovePayablePayload(ApiModel):
    note: str = Field(min_length=1, max_length=255)


class PayPayablePayload(ApiModel):
    method: Literal["CASH", "TRANSFER"] = "TRANSFER"


class SaveCommercialPartnerPayload(ApiModel):
    code: str = Field(min_length=3, max_length=24)
    name: str = Field(min_length=1, max_length=120)
    partner_type: Literal["GAME", "AD_NETWORK", "BOTH"] = "BOTH"
    status: Literal["ACTIVE", "SUSPENDED", "TERMINATED"] = "ACTIVE"
    callback_secret_ref: str = Field(min_length=20, max_length=80)
    contact_name: str = Field(default="", max_length=100)
    contact_email: str = Field(default="", max_length=120)


class CreateCommercialContractPayload(ApiModel):
    partner_id: int = Field(ge=1)
    code: str = Field(min_length=3, max_length=24)
    revenue_model: Literal["CPM", "CPC", "CPA", "FIXED"] = "FIXED"
    rate_amount: int = Field(ge=0)
    starts_on: date
    ends_on: date


class CreateCommercialCampaignPayload(ApiModel):
    contract_id: int = Field(ge=1)
    code: str = Field(min_length=3, max_length=24)
    name: str = Field(min_length=1, max_length=120)
    kind: Literal["AD", "GAME"] = "AD"
    starts_at: datetime
    ends_at: datetime
    budget_amount: int | None = Field(default=None, ge=0)
    reward_type: Literal["NONE", "COINS", "VOUCHER", "EXTRA_SPIN"] = "NONE"
    reward_amount: int = Field(default=0, ge=0)


class SetCampaignStatusPayload(ApiModel):
    status: Literal["ACTIVE", "PAUSED", "ENDED"]


class CreateCommercialPlacementPayload(ApiModel):
    campaign_id: int = Field(ge=1)
    store_id: int | None = Field(default=None, ge=1)
    code: str = Field(min_length=3, max_length=32)
    placement_type: Literal["AD", "GAME"] = "GAME"
    surface: Literal["PORTAL_BANNER", "REWARDED_AD", "GAME_CENTER"] = "GAME_CENTER"
    embed_url: str | None = Field(default=None, max_length=500)


class LaunchCommercialGameRequest(ApiModel):
    store_id: int = Field(ge=1)


class RecordCommercialClientEventRequest(ApiModel):
    placement_code: str = Field(min_length=3, max_length=32)
    store_id: int = Field(ge=1)
    event_type: Literal["IMPRESSION", "START", "CLICK"] = "START"
    event_key: str = Field(min_length=8, max_length=80)


class CommercialGameCallbackPayload(ApiModel):
    token: str = Field(min_length=32, max_length=100)
    provider_event_id: str = Field(min_length=8, max_length=100)
    outcome: Literal["complete"] = "complete"


class CommercialPartnerEventCallbackPayload(ApiModel):
    placement_code: str = Field(min_length=3, max_length=32)
    provider_event_id: str = Field(min_length=8, max_length=100)
    event_type: Literal["IMPRESSION", "START", "CLICK"]


class GenerateSettlementPayload(ApiModel):
    contract_id: int = Field(ge=1)
    period_start: date
    period_end: date
    adjustment_amount: int = 0
    adjustment_reason: str | None = Field(default=None, max_length=255)


class AssistantHistoryTurnDTO(ApiModel):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=1000)


class AssistantChatRequest(ApiModel):
    question: str = Field(min_length=1, max_length=2000)
    mode: Literal["analytics", "knowledge"] = "analytics"
    days: Literal[7, 30, 90] = 30
    history: list[AssistantHistoryTurnDTO] = Field(default_factory=list, max_length=10)


class PortalAssistantChatRequest(ApiModel):
    question: str = Field(min_length=1, max_length=1000)
    history: list[AssistantHistoryTurnDTO] = Field(default_factory=list, max_length=10)


class AssistantCitationDTO(ApiModel):
    id: str
    title: str
    section: str
    chunk_id: str | None = None


class AssistantChatResponse(ApiModel):
    answer: str
    mode: str
    provider: str
    model: str
    grounded: bool
    citations: list[AssistantCitationDTO]
    chunk_ids: list[str] = Field(default_factory=list)
    top_score: float | None = None
    retrieval_mode: str = "lexical_only"
    context: dict[str, Any]
    generated_at: datetime


class AssistantFeedbackRequest(ApiModel):
    helpful: bool
    chunk_ids: list[str] = Field(default_factory=list, max_length=10)
    top_score: float | None = Field(default=None, ge=0.0, le=1.0)
    provider: str = Field(default="", max_length=64)
    mode: Literal["analytics", "knowledge"] = "knowledge"


class AssistantFeedbackResponse(ApiModel):
    recorded: bool
    total_feedback: int
    helpful_rate: float | None = None


class AssistantFeedbackSummaryResponse(ApiModel):
    total_feedback: int
    helpful_count: int
    unhelpful_count: int
    helpful_rate: float | None = None
    flagged_chunks: list[dict[str, Any]] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# SSE Real-Time Event Contract
# ---------------------------------------------------------------------------
class DomainEventDTO(ApiModel):
    id: str
    channel: str
    event: str
    payload: dict[str, Any]
    created_at: str


# ---------------------------------------------------------------------------
# Seat Reservations & Role-Scoped 3D Spatial Floor Blueprint
# ---------------------------------------------------------------------------
class SeatReservationDTO(ApiModel):
    id: int
    code: str
    store_id: int
    machine_id: int
    machine_code: str
    machine_name: str
    customer_id: int | None = None
    customer_name: str | None = None
    room_type: str
    status: Literal["PENDING_DEPOSIT", "CONFIRMED", "CHECKED_IN", "CANCELLED", "EXPIRED"]
    deposit_amount: int
    deposit_method: Literal["WALLET", "VIETQR"]
    payment_intent_id: int | None = None
    hold_minutes: int
    reserved_for_at: datetime
    expires_at: datetime
    checked_in_session_id: int | None = None
    note: str | None = None
    cancel_reason: str | None = None
    is_mine: bool = False
    booking_scope: Literal["SINGLE_SEAT", "ESPORT_ROOM"] = "SINGLE_SEAT"
    covered_machine_codes: list[str] = Field(default_factory=list)
    created_at: datetime


class CreatePortalReservationRequest(ApiModel):
    store_id: int = Field(default=1, gt=0)
    machine_id: int = Field(gt=0)
    deposit_method: Literal["WALLET", "VIETQR"] = "WALLET"
    hold_minutes: int = Field(default=15, ge=5, le=15)
    note: str | None = Field(default=None, max_length=255)


class CreateStaffReservationRequest(ApiModel):
    machine_id: int = Field(gt=0)
    customer_id: int = Field(gt=0)
    hold_minutes: int = Field(default=15, ge=5, le=15)
    note: str | None = Field(default=None, max_length=255)


class CancelReservationRequest(ApiModel):
    reason: str | None = Field(default=None, max_length=255)


class CreateReservationResultDTO(ApiModel):
    reservation: SeatReservationDTO
    payment_intent: dict[str, Any] | None = None


class Floor3DMachineSpecDTO(ApiModel):
    cpu: str
    gpu: str
    monitor: str
    ram: str
    peripherals: str


class Floor3DMachineDTO(ApiModel):
    machine_id: int
    machine_code: str
    name: str
    room_type: str
    sub_zone: str = "STANDARD_A"
    tier_label: str = ""
    zone_image: str = "/zones/standard.jpg"
    hourly_rate: int
    recommended_deposit: int
    booking_scope: Literal["SINGLE_SEAT", "ESPORT_ROOM"] = "SINGLE_SEAT"
    bundle_seat_count: int = 1
    bundle_machine_codes: list[str] = Field(default_factory=list)
    status: Literal["AVAILABLE", "IN_USE", "MAINTENANCE", "RESERVED"]
    raw_status: str
    is_active: bool = True
    specs: Floor3DMachineSpecDTO
    active_session: dict[str, Any] | None = None
    reservation: SeatReservationDTO | None = None
    active_pos_orders: int = 0


class Floor3DKitchenSummaryDTO(ApiModel):
    open_orders: int = 0
    new_orders: int = 0
    preparing_orders: int = 0
    served_orders: int = 0
    active_machine_codes: list[str] = Field(default_factory=list)


class Floor3DInventorySummaryDTO(ApiModel):
    total_ingredients: int = 0
    low_stock_count: int = 0
    low_stock_items: list[dict[str, Any]] = Field(default_factory=list)


class Floor3DBackOfHouseDTO(ApiModel):
    kitchen: Floor3DKitchenSummaryDTO | None = None
    inventory: Floor3DInventorySummaryDTO | None = None


class Floor3DSnapshotResponse(ApiModel):
    store_id: int
    store_name: str
    viewer_role: str
    visible_rooms: list[str]
    counts: dict[str, int]
    machines: list[Floor3DMachineDTO]
    back_of_house: Floor3DBackOfHouseDTO
    my_reservations: list[SeatReservationDTO] = Field(default_factory=list)
    generated_at: datetime

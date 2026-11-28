"""Core operational REST v1 endpoints backed by shared Application Services + SSE events."""

from __future__ import annotations

import csv
from datetime import date, datetime, timedelta, timezone
from io import StringIO
import os
from pathlib import Path
import secrets

from fastapi import APIRouter, Depends, Query, Response

from cyberhub_manager.application.events import publish_customer_event, publish_store_event
from cyberhub_manager.application.services.forecasting.dashboard import ForecastDashboardService
from cyberhub_manager.application.services.invoice_export import invoice_csv, invoice_html
from cyberhub_manager.domain.dtos import EmployeeSession, InvoiceFilters
from cyberhub_manager.domain.enums import (
    CustomerStatus,
    InvoiceStatus,
    MachineStatus,
    PaymentMethod,
    RefundMethod,
    RefundStatus,
)
from cyberhub_manager.domain.exceptions import NotFoundError, PermissionDeniedError, ValidationError
from cyberhub_manager.domain.policies import CustomerSession, Permission, permissions_for
from cyberhub_manager.presentation.api.dependencies import (
    AuthContext,
    get_runtime,
    optional_auth_context,
    require_customer,
    require_employee,
    require_permission,
    set_auth_cookies,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    ActiveSessionEstimateDTO,
    AuthTokenResponse,
    CheckoutPreviewDTO,
    CheckoutRequest,
    CheckoutResultDTO,
    CreateCustomerRequest,
    CreateMachineRequest,
    CreateRefundRequest,
    CustomerDTO,
    DailyRevenueDTO,
    DecideRefundRequest,
    EmployeeSessionDTO,
    ForecastingDashboardResponse,
    InvoiceDetailDTO,
    InvoiceRefundDTO,
    InvoiceSummaryDTO,
    MachineArchiveResultDTO,
    MachineCountsDTO,
    MachineDTO,
    MachineListResponse,
    MaintenanceToggleRequest,
    OpenSessionPreviewDTO,
    OpenSessionPreviewRequest,
    OpenSessionRequest,
    PeakHourMetricDTO,
    RevenueResponse,
    SessionSummaryDTO,
    SetCustomerStatusRequest,
    SetMachineRoomRequest,
    StoreDTO,
    SwitchStoreRequest,
    TopMachineMetricDTO,
    TopMenuItemMetricDTO,
    TopUpPreviewRequest,
    TopUpQuoteDTO,
    TopUpRequest,
    TopUpResultDTO,
    TransactionDTO,
    TransferMachineRequest,
    TransferMachineResultDTO,
    UpdateCustomerRequest,
    UpdateMachineRequest,
)

VN_TZ = timezone(timedelta(hours=7))

router = APIRouter(prefix="/api/v1", tags=["operations"])


def _vn_today() -> date:
    return datetime.now(VN_TZ).date()


def _machine_dto(machine, room_map: dict[int, str]) -> MachineDTO:
    active = None
    if machine.active_session is not None:
        est = machine.active_session
        active = ActiveSessionEstimateDTO(
            session=SessionSummaryDTO.model_validate(est.session),
            elapsed_seconds=est.elapsed_seconds,
            estimated_cost=est.estimated_cost,
            account_balance=est.account_balance,
            projected_balance=est.projected_balance,
            bonus_balance=getattr(est, "bonus_balance", 0),
            segments_count=getattr(est, "segments_count", 0),
            estimated_remaining_minutes=getattr(est, "estimated_remaining_minutes", 0),
        )
    return MachineDTO(
        machine_id=machine.machine_id,
        machine_code=machine.machine_code,
        name=machine.name,
        store_id=machine.store_id,
        hourly_rate=machine.hourly_rate,
        status=str(machine.status),
        is_active=machine.is_active,
        room_type=room_map.get(machine.machine_id, getattr(machine, "room_type", "STANDARD")),
        active_session=active,
    )


def _customer_dto(item) -> CustomerDTO:
    bonus = getattr(item, "bonus_balance", 0)
    return CustomerDTO(
        customer_id=item.customer_id,
        customer_code=item.customer_code,
        full_name=item.full_name,
        phone=item.phone,
        customer_status=str(item.customer_status),
        account_id=item.account_id,
        account_code=getattr(item, "account_code", f"TK{item.account_id:03d}"),
        username=item.username,
        balance=item.balance,
        account_status=str(item.account_status),
        bonus_balance=bonus,
        cash_balance=max(0, item.balance - bonus),
    )


# ---------------------------------------------------------------------------
# Stores
# ---------------------------------------------------------------------------
@router.get("/stores", response_model=list[StoreDTO], summary="List stores visible to current staff")
def list_stores(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[StoreDTO]:
    items = runtime.services.management.list_stores(actor)
    return [
        StoreDTO(id=s.id, code=s.code, name=s.name, address=s.address, status=str(s.status))
        for s in items
    ]


@router.post("/stores/switch", response_model=AuthTokenResponse, summary="Switch active operating store")
def switch_store(
    payload: SwitchStoreRequest,
    response: Response,
    actor: EmployeeSession = Depends(require_employee),
    auth: AuthContext = Depends(optional_auth_context),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AuthTokenResponse:
    switched = runtime.services.management.switch_store(actor, payload.store_id)
    pair = runtime.auth_sessions.issue_for_employee(switched, client_type=auth.client_type)
    csrf = secrets.token_urlsafe(32)
    if auth.client_type == "WEB":
        set_auth_cookies(
            response,
            access_token=pair.access_token,
            refresh_token=pair.refresh_token,
            csrf_token=csrf,
            runtime=runtime,
        )
    return AuthTokenResponse(
        actor=EmployeeSessionDTO(
            employee_id=switched.employee_id,
            employee_code=switched.employee_code,
            full_name=switched.full_name,
            username=switched.username,
            role=str(switched.role),
            store_id=switched.store_id,
            store_name=switched.store_name,
            auth_version=switched.auth_version,
            credential_update_required=switched.credential_update_required,
        ),
        permissions=sorted(str(p) for p in permissions_for(switched.role)),
        csrf_token=csrf if auth.client_type == "WEB" else None,
        access_token=pair.access_token if auth.client_type == "MOBILE" else None,
        refresh_token=pair.refresh_token if auth.client_type == "MOBILE" else None,
        expires_in_seconds=pair.expires_in_seconds,
        mode=runtime.settings.mode,  # type: ignore[arg-type]
        rbac_policy=runtime.settings.rbac_policy,  # type: ignore[arg-type]
        today=_vn_today(),
    )


# ---------------------------------------------------------------------------
# Machines & Sessions (with real-time SSE broadcasts)
# ---------------------------------------------------------------------------
@router.get("/machines", response_model=MachineListResponse, summary="List workstations & live session status")
def list_machines(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MachineListResponse:
    machines = runtime.services.machines.list_machines(actor.store_id)
    room_map: dict[int, str] = {}
    if hasattr(runtime.services.management, "list_machine_rooms"):
        try:
            for item in runtime.services.management.list_machine_rooms(actor):
                room_map[int(item["machine_id"])] = str(item.get("room_type", "STANDARD"))
        except Exception:  # noqa: BLE001
            room_map = {}

    dtos = [_machine_dto(m, room_map) for m in machines]
    available = sum(1 for m in machines if m.status == MachineStatus.AVAILABLE)
    in_use = sum(1 for m in machines if m.status == MachineStatus.IN_USE)
    maintenance = sum(1 for m in machines if m.status == MachineStatus.MAINTENANCE)
    return MachineListResponse(
        store_id=actor.store_id,
        counts=MachineCountsDTO(
            total=len(machines),
            available=available,
            in_use=in_use,
            maintenance=maintenance,
            online_customers=in_use,
        ),
        items=dtos,
    )


@router.post(
    "/machines/{machine_id}/open-preview",
    response_model=OpenSessionPreviewDTO,
    summary="Preview balance eligibility before opening a session",
)
def preview_open_session(
    machine_id: int,
    payload: OpenSessionPreviewRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> OpenSessionPreviewDTO:
    preview = runtime.services.sessions.preview_open(payload.customer_id, machine_id, actor)
    return OpenSessionPreviewDTO.model_validate(preview)


@router.post(
    "/machines/{machine_id}/open",
    response_model=SessionSummaryDTO,
    summary="Open a new usage session on an available workstation",
)
def open_session(
    machine_id: int,
    payload: OpenSessionRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> SessionSummaryDTO:
    session_summary = runtime.services.sessions.open_session(payload.customer_id, machine_id, actor)
    dto = SessionSummaryDTO.model_validate(session_summary)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "session.opened",
        {
            "machine_id": dto.machine_id,
            "machine_code": dto.machine_code,
            "session_id": dto.session_id,
            "customer_name": dto.customer_name,
        },
    )
    return dto


@router.get(
    "/machines/{machine_id}/checkout-preview",
    response_model=CheckoutPreviewDTO,
    summary="Calculate live checkout charges and required settlement",
)
def preview_checkout(
    machine_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CheckoutPreviewDTO:
    preview = runtime.services.sessions.preview_checkout(machine_id, runtime.utc_now())
    return CheckoutPreviewDTO.model_validate(preview)


@router.post(
    "/machines/{machine_id}/checkout",
    response_model=CheckoutResultDTO,
    summary="Complete session checkout, settle balance, and issue invoice",
)
def complete_checkout(
    machine_id: int,
    payload: CheckoutRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CheckoutResultDTO:
    method = PaymentMethod(payload.method) if payload.method else None
    result = runtime.services.sessions.complete_checkout(
        machine_id, actor, payload.settlement_amount, method
    )
    dto = CheckoutResultDTO.model_validate(result)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "session.checked_out",
        {
            "machine_id": machine_id,
            "invoice_id": dto.invoice.invoice.invoice_id,
            "invoice_code": dto.invoice.invoice.invoice_code,
            "total_amount": dto.invoice.invoice.total_amount,
        },
    )
    return dto


@router.post(
    "/machines/{machine_id}/cancel",
    response_model=SessionSummaryDTO,
    summary="Cancel an active session (blocked if open POS orders exist)",
)
def cancel_session(
    machine_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> SessionSummaryDTO:
    cancelled = runtime.services.sessions.cancel_session(machine_id, actor)
    dto = SessionSummaryDTO.model_validate(cancelled)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "session.cancelled",
        {
            "machine_id": dto.machine_id,
            "machine_code": dto.machine_code,
            "session_id": dto.session_id,
        },
    )
    return dto


@router.post(
    "/machines/{machine_id}/maintenance",
    response_model=dict,
    summary="Toggle machine maintenance status",
)
def toggle_maintenance(
    machine_id: int,
    payload: MaintenanceToggleRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MACHINES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    updated = runtime.services.machines.set_maintenance(machine_id, payload.enabled, actor)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "machine.updated",
        {
            "machine_id": updated.id,
            "machine_code": updated.code,
            "status": str(updated.status),
        },
    )
    return {"machine_id": updated.id, "machine_code": updated.code, "status": str(updated.status)}


@router.post(
    "/machines/{machine_id}/transfer",
    response_model=TransferMachineResultDTO,
    summary="Transfer active session to another available machine preserving per-segment pricing",
)
def transfer_machine(
    machine_id: int,
    payload: TransferMachineRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TransferMachineResultDTO:
    result = runtime.services.sessions.transfer_machine(
        machine_id, payload.target_machine_id, actor
    )
    dto = TransferMachineResultDTO.model_validate(result)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "session.transferred",
        {
            "session_id": dto.session.session_id,
            "from_machine_id": dto.from_machine_id,
            "from_machine_code": dto.from_machine_code,
            "to_machine_id": dto.to_machine_id,
            "to_machine_code": dto.to_machine_code,
            "customer_name": dto.session.customer_name,
        },
    )
    return dto


@router.post(
    "/machines",
    response_model=MachineDTO,
    status_code=201,
    summary="Create a new workstation and assign its room category",
)
def create_machine(
    payload: CreateMachineRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MACHINES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MachineDTO:
    created = runtime.services.machines.create_machine(
        payload.code, actor.store_id, payload.name, payload.hourly_rate, actor
    )
    if payload.room_type != "STANDARD" and hasattr(runtime.services.management, "set_machine_room"):
        runtime.services.management.set_machine_room(actor, created.id, payload.room_type)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "machine.updated",
        {"machine_id": created.id, "machine_code": created.code, "status": str(created.status)},
    )
    return MachineDTO(
        machine_id=created.id,
        machine_code=created.code,
        name=created.name,
        store_id=created.store_id,
        hourly_rate=created.hourly_rate,
        status=str(created.status),
        is_active=created.is_active,
        room_type=payload.room_type,
        active_session=None,
    )


@router.patch(
    "/machines/{machine_id}",
    response_model=MachineDTO,
    summary="Update workstation name, hourly rate, and optional room category",
)
def update_machine(
    machine_id: int,
    payload: UpdateMachineRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MACHINES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MachineDTO:
    updated = runtime.services.machines.update_machine(
        machine_id, payload.name, payload.hourly_rate, actor
    )
    room_type = "STANDARD"
    if payload.room_type is not None and hasattr(runtime.services.management, "set_machine_room"):
        runtime.services.management.set_machine_room(actor, updated.id, payload.room_type)
        room_type = payload.room_type
    elif hasattr(runtime.services.management, "list_machine_rooms"):
        for item in runtime.services.management.list_machine_rooms(actor):
            if int(item["machine_id"]) == updated.id:
                room_type = str(item.get("room_type", "STANDARD"))
                break
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "machine.updated",
        {"machine_id": updated.id, "machine_code": updated.code, "status": str(updated.status)},
    )
    return MachineDTO(
        machine_id=updated.id,
        machine_code=updated.code,
        name=updated.name,
        store_id=updated.store_id,
        hourly_rate=updated.hourly_rate,
        status=str(updated.status),
        is_active=updated.is_active,
        room_type=room_type,
        active_session=None,
    )


@router.patch(
    "/machines/{machine_id}/room-type",
    response_model=dict,
    summary="Change workstation room category",
)
def set_machine_room(
    machine_id: int,
    payload: SetMachineRoomRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MACHINES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    res = runtime.services.management.set_machine_room(actor, machine_id, payload.room_type)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "machine.updated",
        {"machine_id": machine_id, "room_type": payload.room_type},
    )
    return res


@router.post(
    "/machines/{machine_id}/archive",
    response_model=MachineArchiveResultDTO,
    summary="Archive or delete an idle workstation",
)
def archive_machine(
    machine_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MACHINES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MachineArchiveResultDTO:
    res = runtime.services.machines.archive_machine(machine_id, actor)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "machine.updated",
        {"machine_id": machine_id, "action": str(res.action)},
    )
    return MachineArchiveResultDTO(machine_id=res.machine_id, action=str(res.action))


def _customer_entity_dto(customer) -> CustomerDTO:
    account = customer.account
    bonus = getattr(account, "bonus_balance", 0)
    return CustomerDTO(
        customer_id=customer.id,
        customer_code=customer.code,
        full_name=customer.full_name,
        phone=customer.phone,
        customer_status=str(customer.status),
        account_id=account.id,
        account_code=account.code,
        username=account.username,
        balance=account.balance,
        account_status=str(account.status),
        bonus_balance=bonus,
        cash_balance=max(0, account.balance - bonus),
    )


def _safe_csv_cell(value: object) -> str:
    text = str(value)
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text


# ---------------------------------------------------------------------------
# Customers & Wallet
# ---------------------------------------------------------------------------
@router.get("/customers", response_model=list[CustomerDTO], summary="Search customers")
def list_customers(
    q: str = Query(default="", max_length=100),
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[CustomerDTO]:
    items = runtime.services.customers.search_customers(q.strip())
    return [_customer_dto(c) for c in items]


@router.post(
    "/customers",
    response_model=CustomerDTO,
    status_code=201,
    summary="Create a new customer and prepaid wallet account",
)
def create_customer(
    payload: CreateCustomerRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.CREATE_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CustomerDTO:
    created = runtime.services.customers.create_customer(
        payload.full_name, payload.phone, payload.username, payload.password
    )
    dto = _customer_entity_dto(created)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "customer.updated",
        {"customer_id": dto.customer_id, "customer_code": dto.customer_code, "action": "CREATED"},
    )
    return dto


@router.patch(
    "/customers/{customer_id}",
    response_model=CustomerDTO,
    summary="Update customer profile name and phone",
)
def update_customer(
    customer_id: int,
    payload: UpdateCustomerRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.EDIT_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CustomerDTO:
    updated = runtime.services.customers.update_customer(
        customer_id, payload.full_name, payload.phone
    )
    dto = _customer_entity_dto(updated)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "customer.updated",
        {"customer_id": dto.customer_id, "customer_code": dto.customer_code, "action": "UPDATED"},
    )
    return dto


@router.post(
    "/customers/{customer_id}/status",
    response_model=CustomerDTO,
    summary="Lock or unlock customer account (ACTIVE / INACTIVE)",
)
def set_customer_status(
    customer_id: int,
    payload: SetCustomerStatusRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.LOCK_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CustomerDTO:
    updated = runtime.services.customers.set_customer_status(
        customer_id, CustomerStatus(payload.status), actor
    )
    dto = _customer_entity_dto(updated)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "customer.updated",
        {"customer_id": dto.customer_id, "status": dto.customer_status, "action": "STATUS_CHANGED"},
    )
    return dto


@router.get("/customers/{customer_id}/transactions", response_model=list[TransactionDTO], summary="Customer wallet history")
def customer_transactions(
    customer_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[TransactionDTO]:
    history = runtime.services.wallet.get_history(customer_id)
    return [TransactionDTO.model_validate(tx) for tx in history]


@router.post("/customers/{customer_id}/topup-preview", response_model=TopUpQuoteDTO, summary="Quote top-up promotion bonus")
def preview_top_up(
    customer_id: int,
    payload: TopUpPreviewRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE_WALLET)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TopUpQuoteDTO:
    quote = runtime.services.wallet.preview_top_up(customer_id, payload.amount, actor.employee_id)
    promo = getattr(quote, "promotion", None)
    return TopUpQuoteDTO(
        amount=quote.amount,
        bonus_amount=quote.bonus_amount,
        total_credit=quote.amount + quote.bonus_amount,
        promotion_code=promo.code if promo else None,
        promotion_name=promo.name if promo else None,
    )


@router.post("/customers/{customer_id}/topup", response_model=TopUpResultDTO, summary="Top up customer prepaid wallet")
def top_up_customer(
    customer_id: int,
    payload: TopUpRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE_WALLET)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TopUpResultDTO:
    result = runtime.services.wallet.top_up(
        customer_id, payload.amount, PaymentMethod(payload.method), actor.employee_id
    )
    dto = TopUpResultDTO.model_validate(result)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "wallet.topped_up",
        {
            "customer_id": dto.customer_id,
            "account_id": dto.account_id,
            "amount": payload.amount,
            "bonus_amount": dto.bonus_amount,
            "balance_after": dto.balance_after,
        },
    )
    publish_customer_event(
        runtime.broker,
        dto.account_id,
        "wallet.updated",
        {"balance": dto.balance_after, "bonus_balance": dto.bonus_balance_after},
    )
    return dto


# ---------------------------------------------------------------------------
# Invoices & Revenue
# ---------------------------------------------------------------------------
@router.get("/invoices", response_model=list[InvoiceSummaryDTO], summary="List store invoices")
def list_invoices(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    keyword: str = Query(default="", max_length=100),
    status_filter: str | None = Query(default=None, alias="status"),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[InvoiceSummaryDTO]:
    status_enum = InvoiceStatus(status_filter) if status_filter in ("PAID", "VOID") else None
    filters = InvoiceFilters(
        date_from=date_from,
        date_to=date_to,
        keyword=keyword.strip(),
        status=status_enum,
    )
    items = runtime.services.reports.list_invoices(actor.store_id, filters)
    return [InvoiceSummaryDTO.model_validate(inv) for inv in items]


@router.get("/invoices/export-csv", summary="Export filtered store invoices as CSV")
def export_invoices_csv(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    keyword: str = Query(default="", max_length=100),
    status_filter: str | None = Query(default=None, alias="status"),
    actor: EmployeeSession = Depends(require_permission(Permission.EXPORT_INVOICE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> Response:
    status_enum = InvoiceStatus(status_filter) if status_filter in ("PAID", "VOID") else None
    filters = InvoiceFilters(
        date_from=date_from,
        date_to=date_to,
        keyword=keyword.strip(),
        status=status_enum,
    )
    items = runtime.services.reports.list_invoices(actor.store_id, filters)
    out = StringIO(newline="")
    writer = csv.writer(out)
    writer.writerow(
        [
            "invoice_code",
            "store_name",
            "customer_name",
            "employee_name",
            "status",
            "usage_cost_vnd",
            "bonus_used_vnd",
            "settlement_vnd",
            "total_amount_vnd",
            "created_at",
        ]
    )
    for inv in items:
        writer.writerow(
            [
                _safe_csv_cell(inv.invoice_code),
                _safe_csv_cell(inv.store_name),
                _safe_csv_cell(inv.customer_name),
                _safe_csv_cell(inv.employee_name),
                str(inv.status),
                inv.usage_cost,
                inv.bonus_used,
                inv.settlement_amount,
                inv.total_amount,
                inv.created_at.isoformat(),
            ]
        )
    return Response(
        content="\ufeff" + out.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="cyberhub_invoices.csv"'},
    )


@router.get("/invoices/{invoice_id}", response_model=InvoiceDetailDTO, summary="Get invoice detail")
def get_invoice(
    invoice_id: int,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> InvoiceDetailDTO:
    detail = runtime.services.reports.get_invoice(invoice_id)
    if detail.invoice.store_id != actor.store_id:
        raise PermissionDeniedError()
    return InvoiceDetailDTO.model_validate(detail)


@router.get("/invoices/{invoice_id}/export", summary="Export single invoice receipt as printable HTML or CSV")
def export_single_invoice(
    invoice_id: int,
    export_format: str = Query(default="html", alias="format"),
    language: str = Query(default="vi"),
    actor: EmployeeSession = Depends(require_permission(Permission.EXPORT_INVOICE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> Response:
    if export_format not in ("html", "csv"):
        raise ValidationError(field_errors={"format": "Chỉ hỗ trợ định dạng html hoặc csv"})
    detail = runtime.services.reports.get_invoice(invoice_id)
    if detail.invoice.store_id != actor.store_id:
        raise PermissionDeniedError()
    code = detail.invoice.invoice_code
    if export_format == "csv":
        return Response(
            content=invoice_csv(detail),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{code}.csv"'},
        )
    return Response(
        content=invoice_html(detail, language="en" if language == "en" else "vi"),
        media_type="text/html; charset=utf-8",
        headers={"Content-Disposition": f'inline; filename="{code}.html"'},
    )


@router.post("/invoices/{invoice_id}/void", response_model=InvoiceDetailDTO, summary="Void a paid invoice (business manager only)")
def void_invoice(
    invoice_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_REVENUE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> InvoiceDetailDTO:
    voided = runtime.services.reports.void_invoice(invoice_id, actor)
    dto = InvoiceDetailDTO.model_validate(voided)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "invoice.voided",
        {
            "invoice_id": dto.invoice.invoice_id,
            "invoice_code": dto.invoice.invoice_code,
        },
    )
    return dto


@router.get("/refunds", response_model=list[InvoiceRefundDTO], summary="List Maker-Checker invoice refund requests")
def list_refunds(
    status_filter: str | None = Query(default=None, alias="status"),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[InvoiceRefundDTO]:
    status_enum = (
        RefundStatus(status_filter)
        if status_filter in ("PENDING", "APPROVED", "REJECTED")
        else None
    )
    items = runtime.services.refunds.list_refunds(actor, status=status_enum)
    return [InvoiceRefundDTO.model_validate(item) for item in items]


@router.post(
    "/invoices/{invoice_id}/refunds",
    response_model=InvoiceRefundDTO,
    status_code=201,
    summary="Submit a Maker-Checker refund request for a PAID invoice",
)
def request_invoice_refund(
    invoice_id: int,
    payload: CreateRefundRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> InvoiceRefundDTO:
    created = runtime.services.refunds.request_refund(
        invoice_id,
        payload.amount,
        RefundMethod(payload.refund_method),
        payload.reason,
        actor,
    )
    dto = InvoiceRefundDTO.model_validate(created)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "refund.requested",
        {
            "refund_id": dto.refund_id,
            "refund_code": dto.refund_code,
            "invoice_code": dto.invoice_code,
            "amount": dto.amount,
        },
    )
    return dto


@router.post(
    "/refunds/{refund_id}/decide",
    response_model=InvoiceRefundDTO,
    summary="Approve or reject a pending invoice refund (Checker must differ from Maker)",
)
def decide_invoice_refund(
    refund_id: int,
    payload: DecideRefundRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> InvoiceRefundDTO:
    decided = runtime.services.refunds.decide_refund(
        refund_id,
        approve=payload.approve,
        decision_note=payload.decision_note,
        actor=actor,
    )
    dto = InvoiceRefundDTO.model_validate(decided)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "refund.decided",
        {
            "refund_id": dto.refund_id,
            "refund_code": dto.refund_code,
            "invoice_code": dto.invoice_code,
            "status": dto.status,
            "amount": dto.amount,
        },
    )
    if dto.status == "APPROVED":
        publish_store_event(
            runtime.broker,
            actor.store_id,
            "invoice.voided",
            {"invoice_id": dto.invoice_id, "invoice_code": dto.invoice_code},
        )
    return dto


@router.get("/revenue", response_model=RevenueResponse, summary="Combined daily machine + POS revenue with period comparison")
def daily_revenue(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_REVENUE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> RevenueResponse:
    end = date_to or _vn_today()
    start = date_from or (end - timedelta(days=29))
    if start > end or (end - start).days > 3660:
        raise ValidationError(field_errors={"date_to": "Chọn khoảng ngày hợp lệ, tối đa 10 năm"})

    machine_days = runtime.services.reports.daily_revenue(actor.store_id, start, end)
    pos_data: dict = {"days": [], "top_items": []}
    if getattr(runtime.services, "menu", None) is not None and hasattr(runtime.services.menu, "paid_revenue"):
        try:
            pos_data = runtime.services.menu.paid_revenue(actor, start, end)
        except Exception:  # noqa: BLE001
            pos_data = {"days": [], "top_items": []}

    by_day: dict[date, dict] = {
        d.date: {
            "date": d.date,
            "invoice_count": d.invoice_count,
            "machine_revenue": d.revenue,
            "menu_order_count": 0,
            "menu_revenue": 0,
            "refund_count": 0,
            "revenue": d.revenue,
        }
        for d in machine_days
    }
    for item in pos_data.get("days", []):
        row = by_day.setdefault(
            item["date"],
            {
                "date": item["date"],
                "invoice_count": 0,
                "machine_revenue": 0,
                "menu_order_count": 0,
                "menu_revenue": 0,
                "refund_count": 0,
                "revenue": 0,
            },
        )
        row["menu_order_count"] = int(item.get("order_count", 0))
        row["menu_revenue"] = int(item.get("revenue", 0))
        row["refund_count"] = int(item.get("refund_count", 0))
        row["revenue"] += int(item.get("revenue", 0))

    combined_dtos = [DailyRevenueDTO(**by_day[k]) for k in sorted(by_day)]
    machine_total = sum(d.machine_revenue for d in combined_dtos)
    menu_total = sum(d.menu_revenue for d in combined_dtos)
    total_revenue = machine_total + menu_total

    # Previous period comparison (same number of days immediately preceding `start`)
    period_days = (end - start).days + 1
    prev_end = start - timedelta(days=1)
    prev_start = prev_end - timedelta(days=period_days - 1)
    prev_machine = sum(
        d.revenue for d in runtime.services.reports.daily_revenue(actor.store_id, prev_start, prev_end)
    )
    prev_menu = 0
    if getattr(runtime.services, "menu", None) is not None and hasattr(runtime.services.menu, "paid_revenue"):
        try:
            prev_pos = runtime.services.menu.paid_revenue(actor, prev_start, prev_end)
            prev_menu = sum(int(x.get("revenue", 0)) for x in prev_pos.get("days", []))
        except Exception:  # noqa: BLE001
            prev_menu = 0
    previous_total = prev_machine + prev_menu
    change_percent = (
        None if previous_total == 0 else round((total_revenue - previous_total) * 100.0 / previous_total, 1)
    )

    # Top machines & peak hours (reuse assistant_analytics when standard 7/30/90 window)
    top_machines: list[TopMachineMetricDTO] = []
    peak_hours: list[PeakHourMetricDTO] = []
    if (end - start).days in (6, 29, 89) and hasattr(runtime.services.reports, "assistant_analytics"):
        try:
            snap = runtime.services.reports.assistant_analytics(actor, (actor.store_id,), start, end)
            if snap.get("stores"):
                st = snap["stores"][0]
                top_machines = [TopMachineMetricDTO(**m) for m in st.get("top_machines", [])]
                peak_hours = [PeakHourMetricDTO(**h) for h in st.get("peak_hours", [])]
        except Exception:  # noqa: BLE001
            top_machines, peak_hours = [], []

    top_menu_items = [
        TopMenuItemMetricDTO(
            item_name=str(it.get("item_name") or it.get("name") or ""),
            quantity=int(it.get("quantity", 0)),
            revenue=int(it.get("revenue", 0)),
        )
        for it in pos_data.get("top_items", [])
    ]

    return RevenueResponse(
        store_id=actor.store_id,
        date_from=start,
        date_to=end,
        total_revenue=total_revenue,
        machine_revenue=machine_total,
        menu_revenue=menu_total,
        total_invoices=sum(d.invoice_count for d in combined_dtos),
        menu_order_count=sum(d.menu_order_count for d in combined_dtos),
        refund_count=sum(d.refund_count for d in combined_dtos),
        previous_total_revenue=previous_total,
        change_percent=change_percent,
        days=combined_dtos,
        top_machines=top_machines,
        peak_hours=peak_hours,
        top_menu_items=top_menu_items,
    )


@router.get(
    "/forecasting",
    response_model=ForecastingDashboardResponse,
    summary="ML revenue, customer & room-type forecasting dashboard (7 or 30 days)",
)
def forecasting_dashboard(
    days: int = Query(default=7),
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_REVENUE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> ForecastingDashboardResponse:
    project_root = Path(__file__).resolve().parents[4]
    output_dir = Path(os.getenv("CYBERHUB_FORECAST_DIR", str(project_root / "runtime" / "forecasting")))
    svc = ForecastDashboardService(output_dir)
    try:
        data = svc.dashboard(horizon_days=days, store_id=actor.store_id)
    except NotFoundError:
        if runtime.demo:
            data = svc.demo_dashboard(horizon_days=days, store_id=actor.store_id)
        else:
            raise
    return ForecastingDashboardResponse.model_validate(data)


# ---------------------------------------------------------------------------
# Customer Self-Service Portal Snapshot (Web + Mobile ready)
# ---------------------------------------------------------------------------
@router.get("/portal/dashboard", response_model=dict, summary="Customer self-service dashboard snapshot")
def portal_dashboard(
    days: int = Query(default=30),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return runtime.services.portal.dashboard(customer, days=days)

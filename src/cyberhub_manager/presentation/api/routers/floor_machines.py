"""Floor workstations, active store switching, and usage session lifecycle REST v1 router."""

from __future__ import annotations

import secrets

from fastapi import APIRouter, Depends, Request, Response

from cyberhub_manager.application.events import publish_store_event
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import MachineStatus, PaymentMethod
from cyberhub_manager.domain.exceptions import PermissionDeniedError
from cyberhub_manager.domain.models import estimate_play_minutes
from cyberhub_manager.domain.policies import Permission, can, permissions_for
from cyberhub_manager.presentation.api.dependencies import (
    REFRESH_COOKIE,
    AuthContext,
    get_runtime,
    optional_auth_context,
    require_employee,
    require_permission,
    set_auth_cookies,
)
from cyberhub_manager.presentation.api.routers._serializers import machine_to_dto, vn_today
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    AuthTokenResponse,
    CheckoutPreviewDTO,
    CheckoutRequest,
    CheckoutResultDTO,
    CreateMachineRequest,
    EmployeeSessionDTO,
    MachineArchiveResultDTO,
    MachineCountsDTO,
    MachineDTO,
    MachineListResponse,
    MaintenanceToggleRequest,
    OpenSessionPreviewDTO,
    OpenSessionPreviewRequest,
    OpenSessionRequest,
    SessionSummaryDTO,
    SetMachineRoomRequest,
    StoreDTO,
    SwitchStoreRequest,
    TransferMachineRequest,
    TransferMachineResultDTO,
    UpdateMachineRequest,
)

router = APIRouter(prefix="/api/v1", tags=["floor-machines"])


def _guard_machine_reservation(
    runtime: ApiRuntime, store_id: int, machine_id: int, *, action_label: str
) -> None:
    """Block counter operations that would overwrite an actively reserved seat (incl. 10-seat Esport buyout)."""
    reservations = getattr(runtime, "reservations", None)
    if reservations is not None:
        reservations.assert_machine_not_reserved(store_id, machine_id, action_label=action_label)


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
    request: Request,
    response: Response,
    actor: EmployeeSession = Depends(require_employee),
    auth: AuthContext = Depends(optional_auth_context),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AuthTokenResponse:
    switched = runtime.services.management.switch_store(actor, payload.store_id)
    device_label = request.headers.get("User-Agent", "")[:120]
    pair = runtime.auth_sessions.issue_for_employee(
        switched, client_type=auth.client_type, device_label=device_label
    )
    # Revoke the previous session family immediately so the old store-scoped token cannot replay
    # and switching stores never bloats the active sessions list (other devices remain unaffected).
    if auth.session_id and auth.session_id != pair.claims.session_id:
        runtime.auth_sessions.revoke_session("EMPLOYEE", actor.employee_id, auth.session_id)
    else:
        old_refresh = request.cookies.get(REFRESH_COOKIE)
        if old_refresh:
            runtime.auth_sessions.revoke_refresh(old_refresh)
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
        today=vn_today(),
    )


@router.get("/machines", response_model=MachineListResponse, summary="List workstations & live session status")
def list_machines(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MachineListResponse:
    if not (can(actor.role, Permission.OPERATE) or can(actor.role, Permission.VIEW_REVENUE)):
        raise PermissionDeniedError()
    machines = runtime.services.machines.list_machines(actor.store_id)
    room_map: dict[int, str] = {}
    if hasattr(runtime.services.management, "list_machine_rooms"):
        try:
            for item in runtime.services.management.list_machine_rooms(actor):
                room_map[int(item["machine_id"])] = str(item.get("room_type", "STANDARD"))
        except Exception:  # noqa: BLE001
            room_map = {}

    dtos = [machine_to_dto(m, room_map) for m in machines]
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
    _guard_machine_reservation(runtime, actor.store_id, machine_id, action_label="mở phiên mới")
    preview = runtime.services.sessions.preview_open(payload.customer_id, machine_id, actor)
    dto = OpenSessionPreviewDTO.model_validate(preview)
    reservations = getattr(runtime, "reservations", None)
    if reservations is not None:
        held = reservations.held_deposit_for_customer(payload.customer_id)
        if held > 0:
            free_balance = dto.balance - held
            can_open_after_hold = dto.can_open and free_balance >= dto.minimum_balance
            blocked = dto.blocked_reason
            if not can_open_after_hold and not blocked:
                blocked = (
                    f"Số dư khả dụng ({max(0, free_balance):,} ₫) sau khi trừ tiền cọc giữ chỗ "
                    f"đang phong tỏa ({held:,} ₫) chưa đủ mở máy (cần tối thiểu {dto.minimum_balance:,} ₫)"
                )
            dto = dto.model_copy(
                update={
                    "balance": free_balance,
                    "estimated_minutes": estimate_play_minutes(max(0, free_balance), dto.hourly_rate),
                    "can_open": can_open_after_hold,
                    "blocked_reason": blocked,
                }
            )
    return dto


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
    _guard_machine_reservation(runtime, actor.store_id, machine_id, action_label="mở phiên mới")
    reservations = getattr(runtime, "reservations", None)
    if reservations is not None:
        held = reservations.held_deposit_for_customer(payload.customer_id)
        if held > 0:
            preview = runtime.services.sessions.preview_open(payload.customer_id, machine_id, actor)
            reservations.assert_customer_free_balance_for_session(
                payload.customer_id,
                balance=preview.balance,
                minimum_required=preview.minimum_balance,
            )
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
    if payload.enabled:
        _guard_machine_reservation(runtime, actor.store_id, machine_id, action_label="bật chế độ bảo trì")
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
    _guard_machine_reservation(
        runtime, actor.store_id, payload.target_machine_id, action_label="chuyển sang máy đích"
    )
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
    if payload.room_type is not None:
        _guard_machine_reservation(runtime, actor.store_id, machine_id, action_label="đổi loại phòng máy")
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
    _guard_machine_reservation(runtime, actor.store_id, machine_id, action_label="đổi loại phòng máy")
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
    _guard_machine_reservation(runtime, actor.store_id, machine_id, action_label="ẩn / ngừng sử dụng máy")
    res = runtime.services.machines.archive_machine(machine_id, actor)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "machine.updated",
        {"machine_id": machine_id, "action": str(res.action)},
    )
    return MachineArchiveResultDTO(machine_id=res.machine_id, action=str(res.action))

"""Seat Reservation & Role-Scoped 3D Spatial Floor Blueprint REST v1 router."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Body, Depends, Query

from cyberhub_manager.application.events import publish_customer_event, publish_store_event
from cyberhub_manager.application.services.seat_reservation_service import SeatReservationRecord
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import MachineStatus, Role
from cyberhub_manager.domain.exceptions import PermissionDeniedError
from cyberhub_manager.domain.policies import CustomerSession, Permission, can
from cyberhub_manager.presentation.api.dependencies import (
    AuthContext,
    get_runtime,
    require_any_authenticated,
    require_customer,
    require_employee,
)
from cyberhub_manager.presentation.api.routers._serializers import (
    json_safe,
    machine_to_dto,
)
from cyberhub_manager.presentation.api.routers.vietqr_payments import serialize_payment_intent
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    CancelReservationRequest,
    CreatePortalReservationRequest,
    CreateReservationResultDTO,
    CreateStaffReservationRequest,
    Floor3DBackOfHouseDTO,
    Floor3DInventorySummaryDTO,
    Floor3DKitchenSummaryDTO,
    Floor3DMachineDTO,
    Floor3DMachineSpecDTO,
    Floor3DSnapshotResponse,
    SeatReservationDTO,
    SessionSummaryDTO,
)

router = APIRouter(prefix="/api/v1", tags=["floor-3d-reservations"])

_SUB_ZONE_PROFILES: dict[str, tuple[str, str, Floor3DMachineSpecDTO]] = {
    "STANDARD_A": (
        "Standard 180Hz · RTX 4060",
        "/zones/standard.jpg",
        Floor3DMachineSpecDTO(
            cpu="Intel Core i5-14400F (10C/16T)",
            gpu="NVIDIA RTX 4060 8GB GDDR6",
            monitor="27\" IPS 180Hz Full HD · 0.5ms",
            ram="32GB DDR5 5600MHz",
            peripherals="Bàn phím cơ Hot-swap · Chuột Esports 8K · Tai nghe 7.1",
        ),
    ),
    "FPS_PRO": (
        "FPS Pro 240Hz · RTX 4060 Ti",
        "/zones/standard.jpg",
        Floor3DMachineSpecDTO(
            cpu="Intel Core i5-14600KF (5.3GHz)",
            gpu="NVIDIA RTX 4060 Ti 16GB",
            monitor="25\" Fast-IPS 240Hz · DyAc",
            ram="32GB DDR5 6000MHz",
            peripherals="Phím từ Rapid-Trigger 8KHz · Chuột siêu nhẹ 49g · Pad Control",
        ),
    ),
    "VIP_A": (
        "VIP Glass Suite A · RTX 4070 Super",
        "/zones/vip.jpg",
        Floor3DMachineSpecDTO(
            cpu="Intel Core i7-14700K",
            gpu="NVIDIA RTX 4070 Super 12GB",
            monitor="27\" Fast-IPS 240Hz 2K QHD",
            ram="32GB DDR5 6000MHz",
            peripherals="Phòng kính cách âm · Ghế công thái học · Tai nghe chống ồn",
        ),
    ),
    "VIP_OLED": (
        "VIP OLED Suite B · RTX 5070",
        "/zones/vip.jpg",
        Floor3DMachineSpecDTO(
            cpu="Intel Core Ultra 7 265K",
            gpu="NVIDIA RTX 5070 12GB GDDR7",
            monitor="27\" QHD OLED 240Hz · 0.03ms",
            ram="32GB DDR5 6400MHz",
            peripherals="Phòng kính OLED · Ghế da Nappa ngả 160° · Chuột không dây Pro",
        ),
    ),
    "VIP_SCRIM": (
        "VIP Scrim 360Hz · RTX 5070 Ti",
        "/zones/vip.jpg",
        Floor3DMachineSpecDTO(
            cpu="AMD Ryzen 7 9800X3D (3D V-Cache)",
            gpu="NVIDIA RTX 5070 Ti 16GB GDDR7",
            monitor="27\" Fast-IPS 360Hz Esports",
            ram="32GB DDR5 6400MHz CL30",
            peripherals="Phòng Scrim đội 4 người · Wooting HE · HyperX Cloud III Wireless",
        ),
    ),
    "COUPLE_POD": (
        "Couple Pod · RTX 4070 Ti Super",
        "/zones/couple.jpg",
        Floor3DMachineSpecDTO(
            cpu="Intel Core i7-14700K",
            gpu="NVIDIA RTX 4070 Ti Super 16GB",
            monitor="27\" OLED 240Hz · Cabin kính đôi",
            ram="32GB DDR5 6000MHz",
            peripherals="Cabin kính riêng tư cách âm · Ghế Sofa Lounge đôi · Ánh sáng dịu ấm",
        ),
    ),
    "COUPLE_LUX": (
        "Couple 4K Cinema Pod · RTX 5070 Ti",
        "/zones/couple.jpg",
        Floor3DMachineSpecDTO(
            cpu="Intel Core Ultra 7 265K",
            gpu="NVIDIA RTX 5070 Ti 16GB GDDR7",
            monitor="32\" 4K OLED 240Hz · Dual-Mode",
            ram="64GB DDR5 6400MHz",
            peripherals="Cabin Cinema đôi cao cấp · Sofa ngả điện · Loa Soundbar Dolby",
        ),
    ),
    "SUPER_VIP_SUITE": (
        "Super VIP Suite · RTX 4080 Super",
        "/zones/super-vip.jpg",
        Floor3DMachineSpecDTO(
            cpu="AMD Ryzen 7 9800X3D",
            gpu="NVIDIA RTX 4080 Super 16GB",
            monitor="27\" ZOWIE 400Hz DyAc2 / OLED",
            ram="64GB DDR5 6400MHz",
            peripherals="Phòng Pro Suite riêng · Sofa tiếp khách · Tiêu âm gỗ óc chó",
        ),
    ),
    "ESPORT_STAGE": (
        "Esport Stage 5v5 · RTX 5080 540Hz",
        "/zones/esport-stage.jpg",
        Floor3DMachineSpecDTO(
            cpu="AMD Ryzen 7 9800X3D (5.4GHz)",
            gpu="NVIDIA RTX 5080 16GB GDDR7",
            monitor="24.5\" BenQ ZOWIE 540Hz Tournament",
            ram="64GB DDR5 6400MHz CL30",
            peripherals="Sân khấu thi đấu đối kháng · Đèn Truss giải đấu · Bàn đấu chuẩn LAN",
        ),
    ),
    "STREAMER_STUDIO": (
        "Streamer Pro Studio · RTX 5090",
        "/zones/streamer-studio.jpg",
        Floor3DMachineSpecDTO(
            cpu="AMD Ryzen 9 9950X3D (16C/32T)",
            gpu="NVIDIA RTX 5090 32GB GDDR7",
            monitor="32\" 4K OLED 240Hz + 27\" Phụ dọc",
            ram="96GB DDR5 6400MHz",
            peripherals="Phòng cách âm Studio · Micro Shure SM7B · Sony A7IV · Elgato Keylight",
        ),
    ),
}


def _resolve_machine_profile(
    machine_code: str,
    name: str,
    room_type: str,
    hourly_rate: int,
) -> tuple[str, str, str, Floor3DMachineSpecDTO]:
    """Resolve specialty sub-zone, display tier, studio render image & 2025–2026 hardware specs."""
    code_up = machine_code.upper()
    name_low = name.lower()

    if room_type == "SUPER_VIP":
        if "streamer" in name_low or "5090" in name_low or hourly_rate >= 50_000 or code_up in ("PC47", "PC48", "HD31", "HD32"):
            sub_zone = "STREAMER_STUDIO"
        elif (
            "stage" in name_low
            or "esport" in name_low
            or "5v5" in name_low
            or "540" in name_low
            or hourly_rate >= 38_000
            or code_up in (
                "PC37", "PC38", "PC39", "PC40", "PC41",
                "PC42", "PC43", "PC44", "PC45", "PC46",
                "HD21", "HD22", "HD23", "HD24", "HD25",
                "HD26", "HD27", "HD28", "HD29", "HD30",
            )
        ):
            sub_zone = "ESPORT_STAGE"
        else:
            sub_zone = "SUPER_VIP_SUITE"
    elif room_type == "COUPLE":
        if "4k" in name_low or "cinema" in name_low or "5070" in name_low or hourly_rate >= 27_000 or code_up in ("PC33", "PC34", "PC35", "PC36", "HD19", "HD20"):
            sub_zone = "COUPLE_LUX"
        else:
            sub_zone = "COUPLE_POD"
    elif room_type == "VIP":
        if "scrim" in name_low or "360" in name_low or hourly_rate >= 24_000 or code_up in ("PC29", "PC30", "PC31", "PC32", "HD15", "HD16"):
            sub_zone = "VIP_SCRIM"
        elif "oled" in name_low or "5070" in name_low or hourly_rate >= 22_000 or code_up in ("PC13", "PC14", "PC15", "PC16", "HD13", "HD14"):
            sub_zone = "VIP_OLED"
        else:
            sub_zone = "VIP_A"
    else:
        if "fps" in name_low or "240" in name_low or "4060 ti" in name_low or hourly_rate >= 13_000 or code_up in ("PC21", "PC22", "PC23", "PC24", "PC25", "PC26", "PC27", "PC28", "HD05", "HD06", "HD07", "HD08"):
            sub_zone = "FPS_PRO"
        else:
            sub_zone = "STANDARD_A"

    tier_label, zone_image, specs = _SUB_ZONE_PROFILES[sub_zone]
    return sub_zone, tier_label, zone_image, specs

_ROLE_VISIBLE_ROOMS: dict[str, list[str]] = {
    "CUSTOMER": ["STANDARD", "VIP", "COUPLE", "SUPER_VIP"],
    "KITCHEN": ["STANDARD", "VIP", "COUPLE", "SUPER_VIP", "KITCHEN"],
    "INVENTORY": ["KITCHEN", "INVENTORY"],
    "STAFF": ["STANDARD", "VIP", "COUPLE", "SUPER_VIP", "RECEPTION", "KITCHEN"],
    "MANAGER": ["STANDARD", "VIP", "COUPLE", "SUPER_VIP", "RECEPTION", "KITCHEN", "INVENTORY"],
    "DIRECTOR": ["STANDARD", "VIP", "COUPLE", "SUPER_VIP", "RECEPTION", "KITCHEN", "INVENTORY"],
}


def _serialize_reservation(
    rec: SeatReservationRecord,
    *,
    viewer_customer_id: int | None = None,
    include_customer_pii: bool = False,
) -> SeatReservationDTO:
    is_mine = viewer_customer_id is not None and rec.customer_id == viewer_customer_id
    show_pii = include_customer_pii or is_mine
    return SeatReservationDTO(
        id=rec.id,
        code=rec.code,
        store_id=rec.store_id,
        machine_id=rec.machine_id,
        machine_code=rec.machine_code,
        machine_name=rec.machine_name,
        customer_id=rec.customer_id if show_pii else None,
        customer_name=rec.customer_name if show_pii else None,
        room_type=rec.room_type,
        status=rec.status,  # type: ignore[arg-type]
        deposit_amount=rec.deposit_amount,
        deposit_method=rec.deposit_method,  # type: ignore[arg-type]
        payment_intent_id=rec.payment_intent_id if show_pii else None,
        hold_minutes=rec.hold_minutes,
        reserved_for_at=rec.reserved_for_at,
        expires_at=rec.expires_at,
        checked_in_session_id=rec.checked_in_session_id,
        note=rec.note if show_pii else None,
        cancel_reason=rec.cancel_reason if show_pii else None,
        is_mine=is_mine,
        booking_scope=rec.booking_scope,  # type: ignore[arg-type]
        covered_machine_codes=list(rec.covered_machine_codes or (rec.machine_code,)),
        created_at=rec.created_at,
    )


def _publish_reservation_event(
    runtime: ApiRuntime, event_name: str, rec: SeatReservationRecord
) -> None:
    payload = {
        "reservation_id": rec.id,
        "code": rec.code,
        "machine_id": rec.machine_id,
        "machine_code": rec.machine_code,
        "room_type": rec.room_type,
        "status": rec.status,
        "deposit_amount": rec.deposit_amount,
        "expires_at": rec.expires_at.isoformat(),
    }
    publish_store_event(runtime.broker, rec.store_id, event_name, payload)
    publish_customer_event(runtime.broker, rec.account_id, event_name, payload)


def _resolve_room_map(runtime: ApiRuntime, store_id: int, actor: EmployeeSession | None) -> dict[int, str]:
    room_map: dict[int, str] = {}
    if actor is not None and hasattr(runtime.services.management, "list_machine_rooms"):
        try:
            for item in runtime.services.management.list_machine_rooms(actor):
                room_map[int(item["machine_id"])] = str(item.get("room_type", "STANDARD"))
        except Exception:  # noqa: BLE001
            pass
    if not room_map:
        mgmt_repo = getattr(getattr(runtime.services, "management", None), "_repo", None)
        if mgmt_repo is not None and hasattr(mgmt_repo, "room_types"):
            for mid, rtype in mgmt_repo.room_types.items():
                room_map[int(mid)] = str(rtype)
    return room_map


def _resolve_store_name(runtime: ApiRuntime, store_id: int, actor: EmployeeSession | None) -> str:
    if actor is not None and actor.store_id == store_id:
        return actor.store_name
    data = getattr(getattr(runtime.services, "customers", None), "_data", None)
    if data is not None and hasattr(data, "stores"):
        st = data.stores.get(store_id)
        if st is not None:
            return str(st.name)
    return f"CyberHub Cơ sở #{store_id}"


@router.get(
    "/floor-3d/snapshot",
    response_model=Floor3DSnapshotResponse,
    summary="Role-scoped real-time 3D architectural floor snapshot (4 zones + RBAC back-of-house)",
)
def floor_3d_snapshot(
    store_id: int | None = Query(default=None, gt=0),
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> Floor3DSnapshotResponse:
    actor = auth.actor
    customer = auth.customer
    if actor is not None:
        if actor.role == Role.ADMIN:
            raise PermissionDeniedError("Tài khoản ADMIN không truy cập sơ đồ vận hành phòng máy 3D.")
        viewer_role = str(actor.role)
        target_store_id = actor.store_id
        can_see_customer_pii = can(actor.role, Permission.OPERATE) or can(actor.role, Permission.VIEW_REVENUE)
    else:
        assert customer is not None
        viewer_role = "CUSTOMER"
        target_store_id = store_id or 1
        can_see_customer_pii = False

    visible_rooms = list(_ROLE_VISIBLE_ROOMS.get(viewer_role, _ROLE_VISIBLE_ROOMS["CUSTOMER"]))
    show_machine_zones = any(z in visible_rooms for z in ("STANDARD", "VIP", "COUPLE", "SUPER_VIP"))

    # Release overdue holds & fetch active reservations for this store
    active_res_by_machine = runtime.reservations.list_active_by_store(target_store_id)

    # Open POS orders per machine (for KITCHEN, STAFF, MANAGER, DIRECTOR)
    pos_orders_by_machine: dict[str, int] = {}
    kitchen_summary: Floor3DKitchenSummaryDTO | None = None
    if actor is not None and "KITCHEN" in visible_rooms and runtime.services.menu is not None:
        try:
            if can(actor.role, Permission.POS_VIEW_ORDERS):
                orders = runtime.services.menu.list_orders(actor, status="ALL")
                new_cnt = 0
                prep_cnt = 0
                served_cnt = 0
                active_codes: set[str] = set()
                for o in orders:
                    st = str(o.status)
                    if st in ("NEW", "PREPARING", "SERVED"):
                        mc = str(getattr(o, "machine_code", "") or "")
                        if mc:
                            pos_orders_by_machine[mc] = pos_orders_by_machine.get(mc, 0) + 1
                            active_codes.add(mc)
                        if st == "NEW":
                            new_cnt += 1
                        elif st == "PREPARING":
                            prep_cnt += 1
                        elif st == "SERVED":
                            served_cnt += 1
                kitchen_summary = Floor3DKitchenSummaryDTO(
                    open_orders=new_cnt + prep_cnt + served_cnt,
                    new_orders=new_cnt,
                    preparing_orders=prep_cnt,
                    served_orders=served_cnt,
                    active_machine_codes=sorted(active_codes),
                )
            else:
                kitchen_summary = Floor3DKitchenSummaryDTO()
        except Exception:  # noqa: BLE001
            kitchen_summary = Floor3DKitchenSummaryDTO()

    # Inventory room summary (ONLY for INVENTORY, MANAGER, DIRECTOR)
    inventory_summary: Floor3DInventorySummaryDTO | None = None
    if actor is not None and "INVENTORY" in visible_rooms and runtime.services.menu is not None:
        try:
            if can(actor.role, Permission.INVENTORY_VIEW):
                inv = runtime.services.menu.inventory_overview(actor)
                ingredients = inv.get("ingredients", [])
                low_items = []
                for ing in ingredients:
                    avail = int(ing.get("available", ing.get("on_hand", 0)))
                    reorder = int(ing.get("reorder_point", 0))
                    if reorder > 0 and avail <= reorder:
                        low_items.append(
                            {
                                "name": ing["name"],
                                "available": avail,
                                "reorder_point": reorder,
                                "unit": ing["unit"],
                            }
                        )
                inventory_summary = Floor3DInventorySummaryDTO(
                    total_ingredients=len(ingredients),
                    low_stock_count=len(low_items),
                    low_stock_items=low_items[:8],
                )
        except Exception:  # noqa: BLE001
            inventory_summary = Floor3DInventorySummaryDTO()

    machine_dtos: list[Floor3DMachineDTO] = []
    counts = {"total": 0, "available": 0, "in_use": 0, "reserved": 0, "maintenance": 0}
    if show_machine_zones:
        machines = runtime.services.machines.list_machines(target_store_id)
        room_map = _resolve_room_map(runtime, target_store_id, actor)

        for m in machines:
            if not getattr(m, "is_active", True):
                continue
            dto = machine_to_dto(m, room_map)
            mid = int(dto.machine_id)
            room_type = dto.room_type
            if room_type == "STANDARD":
                rate = int(dto.hourly_rate)
                if rate >= 30_000:
                    room_type = "SUPER_VIP"
                elif rate >= 24_000:
                    room_type = "COUPLE"
                elif rate >= 18_000:
                    room_type = "VIP"
            raw_status = str(dto.status)
            res = active_res_by_machine.get(mid)
            if raw_status == "AVAILABLE" and res is not None:
                effective_status = "RESERVED"
            elif raw_status in ("AVAILABLE", "IN_USE", "MAINTENANCE"):
                effective_status = raw_status
            else:
                effective_status = "AVAILABLE"

            counts["total"] += 1
            counts[effective_status.lower()] = counts.get(effective_status.lower(), 0) + 1

            sess_dto = None
            if dto.active_session is not None:
                if can_see_customer_pii:
                    sess_dto = json_safe(dto.active_session.model_dump())
                elif customer is not None and dto.active_session.session.customer_id == customer.customer_id:
                    sess_dto = json_safe(dto.active_session.model_dump())

            sub_zone, tier_label, zone_image, specs = _resolve_machine_profile(
                dto.machine_code,
                dto.name,
                room_type,
                int(dto.hourly_rate),
            )
            rec_deposit, b_scope, b_codes = runtime.reservations.recommended_deposit_for_machine(
                target_store_id,
                dto.machine_code,
                dto.name,
                room_type,
                int(dto.hourly_rate),
            )
            machine_dtos.append(
                Floor3DMachineDTO(
                    machine_id=mid,
                    machine_code=dto.machine_code,
                    name=dto.name,
                    room_type=room_type,
                    sub_zone=sub_zone,
                    tier_label=tier_label,
                    zone_image=zone_image,
                    hourly_rate=int(dto.hourly_rate),
                    recommended_deposit=rec_deposit,
                    booking_scope=b_scope,  # type: ignore[arg-type]
                    bundle_seat_count=len(b_codes),
                    bundle_machine_codes=b_codes,
                    status=effective_status,  # type: ignore[arg-type]
                    raw_status=raw_status,
                    is_active=True,
                    specs=specs,
                    active_session=sess_dto,
                    reservation=(
                        _serialize_reservation(
                            res,
                            viewer_customer_id=customer.customer_id if customer else None,
                            include_customer_pii=can_see_customer_pii,
                        )
                        if res is not None
                        else None
                    ),
                    active_pos_orders=pos_orders_by_machine.get(dto.machine_code, 0),
                )
            )

    my_reservations = (
        [
            _serialize_reservation(r, viewer_customer_id=customer.customer_id)
            for r in runtime.reservations.list_for_customer(customer.customer_id, limit=15)
        ]
        if customer is not None
        else []
    )

    return Floor3DSnapshotResponse(
        store_id=target_store_id,
        store_name=_resolve_store_name(runtime, target_store_id, actor),
        viewer_role=viewer_role,
        visible_rooms=visible_rooms,
        counts=counts,
        machines=machine_dtos,
        back_of_house=Floor3DBackOfHouseDTO(
            kitchen=kitchen_summary,
            inventory=inventory_summary,
        ),
        my_reservations=my_reservations,
        generated_at=datetime.now(timezone.utc),
    )


@router.get(
    "/portal/reservations",
    response_model=list[SeatReservationDTO],
    summary="List current customer's active and recent seat reservations",
)
def list_portal_reservations(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[SeatReservationDTO]:
    items = runtime.reservations.list_for_customer(customer.customer_id, limit=25)
    return [_serialize_reservation(r, viewer_customer_id=customer.customer_id) for r in items]


@router.post(
    "/portal/reservations",
    response_model=CreateReservationResultDTO,
    summary="Reserve a VIP / Couple / Super-VIP / Standard seat with Wallet or VietQR deposit",
)
def create_portal_reservation(
    payload: CreatePortalReservationRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CreateReservationResultDTO:
    rec, intent = runtime.reservations.create_for_customer(
        customer,
        store_id=payload.store_id,
        machine_id=payload.machine_id,
        deposit_method=payload.deposit_method,
        hold_minutes=payload.hold_minutes,
        note=payload.note,
    )
    _publish_reservation_event(runtime, "reservation.created", rec)
    return CreateReservationResultDTO(
        reservation=_serialize_reservation(rec, viewer_customer_id=customer.customer_id),
        payment_intent=(
            serialize_payment_intent(intent, demo_mode=runtime.demo) if intent is not None else None
        ),
    )


@router.post(
    "/portal/reservations/{reservation_id}/cancel",
    response_model=SeatReservationDTO,
    summary="Cancel customer's own seat reservation and immediately release the machine",
)
def cancel_portal_reservation(
    reservation_id: int,
    payload: CancelReservationRequest = Body(default_factory=CancelReservationRequest),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> SeatReservationDTO:
    rec = runtime.reservations.cancel_by_customer(customer, reservation_id, reason=payload.reason)
    _publish_reservation_event(runtime, "reservation.cancelled", rec)
    return _serialize_reservation(rec, viewer_customer_id=customer.customer_id)


@router.get(
    "/reservations",
    response_model=list[SeatReservationDTO],
    summary="List store seat reservations for staff/managers",
)
def list_store_reservations(
    active_only: bool = Query(default=False),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[SeatReservationDTO]:
    if not (can(actor.role, Permission.OPERATE) or can(actor.role, Permission.VIEW_REVENUE)):
        raise PermissionDeniedError()
    items = runtime.reservations.list_for_store(actor.store_id, active_only=active_only, limit=60)
    return [_serialize_reservation(r, include_customer_pii=True) for r in items]


@router.post(
    "/reservations",
    response_model=SeatReservationDTO,
    summary="Staff creates a confirmed seat reservation on behalf of a customer",
)
def create_staff_reservation(
    payload: CreateStaffReservationRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> SeatReservationDTO:
    rec = runtime.reservations.create_for_staff(
        actor,
        machine_id=payload.machine_id,
        customer_id=payload.customer_id,
        hold_minutes=payload.hold_minutes,
        note=payload.note,
    )
    _publish_reservation_event(runtime, "reservation.created", rec)
    return _serialize_reservation(rec, include_customer_pii=True)


@router.post(
    "/reservations/{reservation_id}/check-in",
    response_model=dict[str, Any],
    summary="Check in a confirmed seat reservation and open a live session on the reserved PC",
)
def check_in_reservation(
    reservation_id: int,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict[str, Any]:
    rec, session_summary = runtime.reservations.check_in_by_staff(actor, reservation_id)
    _publish_reservation_event(runtime, "reservation.checked_in", rec)
    publish_store_event(
        runtime.broker,
        rec.store_id,
        "session.opened",
        {
            "machine_id": rec.machine_id,
            "machine_code": rec.machine_code,
            "customer_name": rec.customer_name,
            "reservation_code": rec.code,
        },
    )
    return json_safe(
        {
            "reservation": _serialize_reservation(rec, include_customer_pii=True).model_dump(),
            "session": SessionSummaryDTO.model_validate(session_summary).model_dump(),
        }
    )


@router.post(
    "/reservations/{reservation_id}/cancel",
    response_model=SeatReservationDTO,
    summary="Staff cancels a seat reservation and frees the workstation",
)
def cancel_staff_reservation(
    reservation_id: int,
    payload: CancelReservationRequest = Body(default_factory=CancelReservationRequest),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> SeatReservationDTO:
    rec = runtime.reservations.cancel_by_staff(actor, reservation_id, reason=payload.reason)
    _publish_reservation_event(runtime, "reservation.cancelled", rec)
    return _serialize_reservation(rec, include_customer_pii=True)

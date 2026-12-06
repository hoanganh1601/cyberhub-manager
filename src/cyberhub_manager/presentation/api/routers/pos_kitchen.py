"""Staff POS F&B, Kitchen Display System (KDS), Menu Catalog, Promotions & Reversals REST v1 router."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request, Response

from cyberhub_manager.application.events import publish_customer_event, publish_store_event
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.exceptions import ValidationError
from cyberhub_manager.domain.policies import Permission
from cyberhub_manager.presentation.api.dependencies import (
    get_runtime,
    require_any_permission,
    require_permission,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    DecidePosReversalRequest,
    MenuCategoryDTO,
    MenuItemChangeDTO,
    MenuItemDTO,
    MenuOrderDTO,
    MenuOrderLineDTO,
    PayPosOrderRequest,
    PosMenuManageResponse,
    PosPromotionDTO,
    PosReversalDTO,
    PosVoucherLookupResponse,
    PosVoucherRedeemRequest,
    PosVoucherRedeemResultDTO,
    RequestPosReversalRequest,
    SaveMenuCategoryRequest,
    SaveMenuItemRequest,
    SavePosPromotionRequest,
    SetMenuItemAvailabilityRequest,
    UpdatePosOrderStatusRequest,
    VoucherViewDTO,
)

MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024

router = APIRouter(prefix="/api/v1/pos", tags=["pos"])


def _category_dto(cat) -> MenuCategoryDTO:
    return MenuCategoryDTO(
        id=cat.id,
        store_id=cat.store_id,
        page=str(cat.page),  # type: ignore[arg-type]
        name=cat.name,
        sort_order=cat.sort_order,
        is_active=cat.is_active,
    )


def _item_dto(item) -> MenuItemDTO:
    return MenuItemDTO(
        id=item.id,
        store_id=item.store_id,
        category_id=item.category_id,
        name=item.name,
        description=item.description,
        price=item.price,
        sort_order=item.sort_order,
        is_visible=item.is_visible,
        is_available=item.is_available,
        image_version=item.image_version,
        updated_at=item.updated_at,
    )


def serialize_menu_order(order) -> MenuOrderDTO:
    lines = [
        MenuOrderLineDTO(
            item_id=line.item_id,
            item_name=line.item_name,
            unit_price=line.unit_price,
            quantity=line.quantity,
            amount=line.amount,
        )
        for line in order.lines
    ]
    discount = int(getattr(order, "discount_amount", 0) or 0)
    total = int(order.total_amount)
    return MenuOrderDTO(
        id=order.id,
        code=order.code,
        store_id=order.store_id,
        account_id=order.account_id,
        customer_name=order.customer_name,
        machine_code=order.machine_code,
        status=str(order.status),
        total_amount=total,
        discount_amount=discount,
        net_amount=max(0, total - discount),
        promotion_code=getattr(order, "promotion_code", None),
        note=order.note or "",
        lines=lines,
        created_at=order.created_at,
        handled_by=order.handled_by,
        payment_method=str(order.payment_method) if order.payment_method else None,
        paid_at=order.paid_at,
        paid_by=order.paid_by,
        cancel_reason=order.cancel_reason,
        reservation_expires_at=order.reservation_expires_at,
    )


def serialize_voucher_view(view: dict) -> VoucherViewDTO:
    return VoucherViewDTO(
        id=view["id"],
        code=view["code"],
        name=view["name"],
        reward_type=str(view["reward_type"]),
        value=int(view["value"]),
        min_order_amount=int(view["min_order_amount"]),
        store_name=view.get("store_name"),
        state=str(view["state"]),
        source=str(view["source"]),
        issued_at=view["issued_at"],
        expires_at=view["expires_at"],
        used_at=view.get("used_at"),
        customer_id=int(view["customer_id"]),
        customer_name=str(view["customer_name"]),
    )


# ---------------------------------------------------------------------------
# Menu Catalog Management
# ---------------------------------------------------------------------------
@router.get("/menu", response_model=PosMenuManageResponse, summary="List full store POS menu & staff capabilities")
def manage_menu(
    actor: EmployeeSession = Depends(require_permission(Permission.POS_VIEW_ORDERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PosMenuManageResponse:
    data = runtime.services.menu.manage_menu(actor)
    return PosMenuManageResponse(
        store_id=data["store_id"],
        can_manage=data["can_manage"],
        can_set_availability=data["can_set_availability"],
        can_prepare=data["can_prepare"],
        can_serve=data["can_serve"],
        can_cancel=data["can_cancel"],
        can_collect_payment=data["can_collect_payment"],
        categories=[_category_dto(c) for c in data["categories"]],
        items=[_item_dto(i) for i in data["items"]],
    )


@router.post("/categories", response_model=MenuCategoryDTO, status_code=201, summary="Create a POS menu category")
def create_category(
    payload: SaveMenuCategoryRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MENU)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MenuCategoryDTO:
    cat = runtime.services.menu.save_category(
        actor,
        None,
        page=payload.page,
        name=payload.name,
        sort_order=payload.sort_order,
        is_active=payload.is_active,
    )
    dto = _category_dto(cat)
    publish_store_event(runtime.broker, actor.store_id, "pos.menu_updated", {"category_id": dto.id})
    return dto


@router.patch("/categories/{category_id}", response_model=MenuCategoryDTO, summary="Update a POS menu category")
def update_category(
    category_id: int,
    payload: SaveMenuCategoryRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MENU)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MenuCategoryDTO:
    cat = runtime.services.menu.save_category(
        actor,
        category_id,
        page=payload.page,
        name=payload.name,
        sort_order=payload.sort_order,
        is_active=payload.is_active,
    )
    dto = _category_dto(cat)
    publish_store_event(runtime.broker, actor.store_id, "pos.menu_updated", {"category_id": dto.id})
    return dto


@router.post("/items", response_model=MenuItemDTO, status_code=201, summary="Create a POS menu item")
def create_item(
    payload: SaveMenuItemRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MENU)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MenuItemDTO:
    item = runtime.services.menu.save_item(
        actor,
        None,
        category_id=payload.category_id,
        name=payload.name,
        description=payload.description,
        price=payload.price,
        sort_order=payload.sort_order,
        is_visible=payload.is_visible,
        is_available=payload.is_available,
    )
    dto = _item_dto(item)
    publish_store_event(runtime.broker, actor.store_id, "pos.menu_updated", {"item_id": dto.id})
    return dto


@router.patch("/items/{item_id}", response_model=MenuItemDTO, summary="Update a POS menu item")
def update_item(
    item_id: int,
    payload: SaveMenuItemRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MENU)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MenuItemDTO:
    item = runtime.services.menu.save_item(
        actor,
        item_id,
        category_id=payload.category_id,
        name=payload.name,
        description=payload.description,
        price=payload.price,
        sort_order=payload.sort_order,
        is_visible=payload.is_visible,
        is_available=payload.is_available,
    )
    dto = _item_dto(item)
    publish_store_event(runtime.broker, actor.store_id, "pos.menu_updated", {"item_id": dto.id})
    return dto


@router.post(
    "/items/{item_id}/availability",
    response_model=MenuItemDTO,
    summary="Quick-toggle item availability (in-stock / sold-out) for Kitchen & Staff",
)
def set_item_availability(
    item_id: int,
    payload: SetMenuItemAvailabilityRequest,
    actor: EmployeeSession = Depends(require_any_permission(Permission.OPERATE, Permission.POS_PREPARE_ORDERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MenuItemDTO:
    item = runtime.services.menu.set_item_available(actor, item_id, payload.available)
    dto = _item_dto(item)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "pos.menu_updated",
        {"item_id": dto.id, "item_name": dto.name, "is_available": dto.is_available},
    )
    return dto


@router.get("/items/{item_id}/image", summary="Download menu item image (staff & kitchen)")
def get_item_image(
    item_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.POS_VIEW_ORDERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> Response:
    data = runtime.services.menu.item_image(actor, item_id)
    return Response(content=data, media_type="image/webp", headers={"Cache-Control": "private, max-age=3600"})


@router.post("/items/{item_id}/image", response_model=MenuItemDTO, summary="Upload menu item image (raw image bytes)")
async def upload_item_image(
    item_id: int,
    request: Request,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MENU)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MenuItemDTO:
    content = await request.body()
    if not content or len(content) > MAX_IMAGE_UPLOAD_BYTES:
        raise ValidationError(field_errors={"image": "Ảnh phải có dung lượng từ 1 byte đến 5 MB"})
    item = runtime.services.menu.upload_item_image(actor, item_id, content)
    dto = _item_dto(item)
    publish_store_event(runtime.broker, actor.store_id, "pos.menu_updated", {"item_id": dto.id})
    return dto


@router.get("/items/{item_id}/history", response_model=list[MenuItemChangeDTO], summary="Audit history of menu item edits")
def get_item_history(
    item_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MENU)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[MenuItemChangeDTO]:
    changes = runtime.services.menu.item_history(actor, item_id)
    return [
        MenuItemChangeDTO(
            item_id=c.item_id,
            employee_id=c.employee_id,
            employee_name=c.employee_name,
            field=str(c.field),
            old_value=c.old_value,
            new_value=c.new_value,
            created_at=c.created_at,
        )
        for c in changes
    ]


# ---------------------------------------------------------------------------
# Kitchen Display System (KDS) & Order Lifecycle (Real-time SSE)
# ---------------------------------------------------------------------------
@router.get("/orders", response_model=list[MenuOrderDTO], summary="List store POS / KDS orders")
def list_pos_orders(
    status_filter: str = Query(default="ALL", alias="status"),
    actor: EmployeeSession = Depends(require_permission(Permission.POS_VIEW_ORDERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[MenuOrderDTO]:
    orders = runtime.services.menu.list_orders(actor, status=status_filter)
    return [serialize_menu_order(o) for o in orders]


@router.post(
    "/orders/{order_id}/status",
    response_model=MenuOrderDTO,
    summary="Advance KDS order status (PREPARING, SERVED, CANCELLED) with dual SSE broadcast",
)
def update_pos_order_status(
    order_id: int,
    payload: UpdatePosOrderStatusRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.POS_VIEW_ORDERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MenuOrderDTO:
    updated = runtime.services.menu.finish_order(
        actor,
        order_id,
        payload.status,
        reason=payload.reason,
    )
    dto = serialize_menu_order(updated)
    event_payload = {
        "order_id": dto.id,
        "order_code": dto.code,
        "machine_code": dto.machine_code,
        "customer_name": dto.customer_name,
        "status": dto.status,
        "net_amount": dto.net_amount,
        "cancel_reason": dto.cancel_reason,
    }
    publish_store_event(runtime.broker, actor.store_id, "pos.order_updated", event_payload)
    publish_customer_event(runtime.broker, dto.account_id, "pos.order_updated", event_payload)
    return dto


@router.post(
    "/orders/{order_id}/pay",
    response_model=MenuOrderDTO,
    summary="Collect counter payment for a SERVED POS order (CASH / TRANSFER)",
)
def pay_pos_order(
    order_id: int,
    payload: PayPosOrderRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.POS_COLLECT_PAYMENT)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MenuOrderDTO:
    updated = runtime.services.menu.pay_order(actor, order_id, payload.method)
    dto = serialize_menu_order(updated)
    event_payload = {
        "order_id": dto.id,
        "order_code": dto.code,
        "machine_code": dto.machine_code,
        "customer_name": dto.customer_name,
        "status": dto.status,
        "payment_method": dto.payment_method,
        "net_amount": dto.net_amount,
    }
    publish_store_event(runtime.broker, actor.store_id, "pos.order_paid", event_payload)
    publish_customer_event(runtime.broker, dto.account_id, "pos.order_paid", event_payload)
    return dto


# ---------------------------------------------------------------------------
# POS Promotions
# ---------------------------------------------------------------------------
@router.get("/promotions", response_model=list[PosPromotionDTO], summary="List store POS F&B promotions")
def list_pos_promotions(
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MENU)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[PosPromotionDTO]:
    promos = runtime.services.menu.list_promotions(actor)
    return [PosPromotionDTO.model_validate(p) for p in promos]


@router.post("/promotions", response_model=PosPromotionDTO, summary="Create or update a POS F&B promotion")
def save_pos_promotion(
    payload: SavePosPromotionRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_MENU)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PosPromotionDTO:
    saved = runtime.services.menu.save_promotion(
        actor,
        promotion_id=payload.promotion_id,
        code=payload.code,
        kind=payload.kind,
        item_id=payload.item_id,
        value=payload.value,
        minimum_tier=payload.minimum_tier,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        is_active=payload.is_active,
    )
    return PosPromotionDTO.model_validate(saved)


# ---------------------------------------------------------------------------
# POS Reversals (Maker-Checker SoD)
# ---------------------------------------------------------------------------
@router.get("/reversals", response_model=list[PosReversalDTO], summary="List POS order reversal/refund requests")
def list_pos_reversals(
    status_filter: str = Query(default="PENDING", alias="status"),
    actor: EmployeeSession = Depends(require_permission(Permission.POS_REQUEST_REVERSAL)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[PosReversalDTO]:
    rows = runtime.services.menu.list_reversals(actor, status=status_filter)
    return [PosReversalDTO.model_validate(r) for r in rows]


@router.post(
    "/orders/{order_id}/reversals",
    response_model=PosReversalDTO,
    status_code=201,
    summary="Request Maker-Checker reversal/refund for a SERVED or PAID POS order",
)
def request_pos_reversal(
    order_id: int,
    payload: RequestPosReversalRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.POS_REQUEST_REVERSAL)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PosReversalDTO:
    created = runtime.services.menu.request_reversal(
        actor,
        order_id,
        reason=payload.reason,
        disposition=payload.disposition,
    )
    dto = PosReversalDTO.model_validate(created)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "pos.reversal_requested",
        {"reversal_id": dto.id, "order_id": dto.order_id, "disposition": dto.disposition},
    )
    return dto


@router.post(
    "/orders/{order_id}/reversals/decide",
    response_model=PosReversalDTO,
    summary="Approve or reject a pending POS reversal (Checker must differ from Maker)",
)
def decide_pos_reversal(
    order_id: int,
    payload: DecidePosReversalRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.POS_APPROVE_REVERSAL)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PosReversalDTO:
    decided = runtime.services.menu.decide_reversal(
        actor,
        order_id,
        approve=payload.approve,
        refund_confirmed=payload.refund_confirmed,
        refund_method=payload.refund_method,
        refund_reference=payload.refund_reference,
    )
    dto = PosReversalDTO.model_validate(decided)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "pos.reversal_decided",
        {
            "reversal_id": dto.id,
            "order_id": dto.order_id,
            "status": dto.status,
            "refund_amount": dto.refund_amount,
        },
    )
    return dto


# ---------------------------------------------------------------------------
# Counter Voucher Lookup & Redemption (integrates with POS orders)
# ---------------------------------------------------------------------------
@router.get(
    "/vouchers/lookup",
    response_model=PosVoucherLookupResponse,
    summary="Preview customer voucher eligibility and applicable POS orders",
)
def lookup_voucher(
    code: str = Query(min_length=4, max_length=24),
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PosVoucherLookupResponse:
    res = runtime.services.vouchers.lookup(actor, code)
    return PosVoucherLookupResponse(
        voucher=serialize_voucher_view(res["voucher"]),
        applies_here=bool(res["applies_here"]),
        orders=[serialize_menu_order(o) for o in res.get("orders", [])],
    )


@router.post(
    "/vouchers/redeem",
    response_model=PosVoucherRedeemResultDTO,
    summary="Redeem a customer voucher at the counter (food discount, playtime credit, or points)",
)
def redeem_voucher(
    payload: PosVoucherRedeemRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PosVoucherRedeemResultDTO:
    res = runtime.services.vouchers.redeem(
        actor,
        payload.code,
        payload.customer_id,
        payload.order_id,
    )
    dto = PosVoucherRedeemResultDTO(
        voucher_code=res.voucher.code,
        reward_type=str(res.reward_type),
        discount=res.discount,
        bonus_credited=res.bonus_credited,
        points_granted=res.points_granted,
    )
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "voucher.redeemed",
        {
            "voucher_code": dto.voucher_code,
            "reward_type": dto.reward_type,
            "discount": dto.discount,
            "bonus_credited": dto.bonus_credited,
            "order_id": payload.order_id,
        },
    )
    publish_customer_event(
        runtime.broker,
        res.voucher.account_id,
        "voucher.redeemed",
        {
            "voucher_code": dto.voucher_code,
            "reward_type": dto.reward_type,
            "discount": dto.discount,
            "bonus_credited": dto.bonus_credited,
            "points_granted": dto.points_granted,
        },
    )
    return dto

"""Stage 5 Full Back-Office Administration & Gemini AI Assistant REST v1 router."""

from __future__ import annotations

from dataclasses import asdict, is_dataclass
from datetime import date, datetime
from enum import Enum
from typing import Any

from fastapi import APIRouter, Depends, Query

from cyberhub_manager.application.events import publish_store_event
from cyberhub_manager.application.services.assistant_facade import AssistantFacadeService
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.exceptions import ServiceUnavailableError
from cyberhub_manager.domain.loyalty import LoyaltySettings
from cyberhub_manager.domain.policies import Permission, Promotion
from cyberhub_manager.presentation.api.dependencies import (
    get_runtime,
    require_employee,
    require_permission,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    ApprovePayablePayload,
    AssistantChatRequest,
    AssistantChatResponse,
    CloseShiftRequest,
    CreateCommercialCampaignPayload,
    CreateCommercialContractPayload,
    CreateIngredientRequest,
    CreatePurchaseOrderPayload,
    CreatePurchaseRequestPayload,
    DecideInventoryCountRequest,
    DecidePurchaseRequestPayload,
    EmployeeDTO,
    GenerateSettlementPayload,
    IssueManualVoucherRequest,
    LoyaltySettingsDTO,
    MoveIngredientRequest,
    OpenShiftRequest,
    PayPayablePayload,
    ProposeInventoryCountRequest,
    ReceiveIngredientRequest,
    ReceivePurchaseOrderPayload,
    ReportIncidentRequest,
    ResetEmployeePasswordRequest,
    ReviewShiftRequest,
    RevokeVoucherRequest,
    SaveAdCreativeRequest,
    SaveAdSettingsRequest,
    SaveCommercialPartnerPayload,
    SaveEmployeeProfileRequest,
    SaveEmployeeRequest,
    SaveGameConfigRequest,
    SaveRewardCatalogRequest,
    SaveStoreRequest,
    SaveSupplierRequest,
    SaveTopUpPromotionRequest,
    SetCampaignStatusPayload,
    SetGameWalletLockRequest,
    ShiftEntryRequest,
    StoreDTO,
    TopUpPromotionDTO,
    TransitionIncidentRequest,
)

router = APIRouter(prefix="/api/v1/backoffice", tags=["backoffice"])
_assistant = AssistantFacadeService()


def _json_safe(value: Any) -> Any:
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if is_dataclass(value) and not isinstance(value, type):
        return _json_safe(asdict(value))
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(v) for v in value]
    return value


def _require_service(svc: Any, name: str):
    if svc is None:
        raise ServiceUnavailableError(f"Dịch vụ {name} hiện không khả dụng")
    return svc


# ---------------------------------------------------------------------------
# 1. Stores Administration
# ---------------------------------------------------------------------------
@router.post("/stores", response_model=StoreDTO, status_code=201, summary="Create a store branch")
def create_store(
    payload: SaveStoreRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_STORES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> StoreDTO:
    res = runtime.services.management.save_store(
        actor, None, payload.code, payload.name, payload.address, payload.status
    )
    return StoreDTO(id=res.id, code=res.code, name=res.name, address=res.address, status=str(res.status))


@router.patch("/stores/{store_id}", response_model=StoreDTO, summary="Update store details or status")
def update_store(
    store_id: int,
    payload: SaveStoreRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_STORES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> StoreDTO:
    res = runtime.services.management.save_store(
        actor, store_id, payload.code, payload.name, payload.address, payload.status
    )
    return StoreDTO(id=res.id, code=res.code, name=res.name, address=res.address, status=str(res.status))


# ---------------------------------------------------------------------------
# 2. Employees HR & Credentials
# ---------------------------------------------------------------------------
@router.get("/employees", response_model=list[EmployeeDTO], summary="List staff accounts")
def list_employees(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[EmployeeDTO]:
    items = runtime.services.management.list_employees(actor)
    return [EmployeeDTO.model_validate(e) for e in items]


@router.post("/employees", response_model=EmployeeDTO, status_code=201, summary="Create employee account")
def create_employee(
    payload: SaveEmployeeRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> EmployeeDTO:
    created = runtime.services.management.save_employee(
        actor,
        None,
        payload.store_id,
        payload.full_name,
        payload.username,
        payload.role,
        payload.status,
        payload.password,
        payload.profile_id,
    )
    return EmployeeDTO.model_validate(created)


@router.patch("/employees/{employee_id}", response_model=EmployeeDTO, summary="Update employee profile or status")
def update_employee(
    employee_id: int,
    payload: SaveEmployeeRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> EmployeeDTO:
    updated = runtime.services.management.save_employee(
        actor,
        employee_id,
        payload.store_id,
        payload.full_name,
        payload.username,
        payload.role,
        payload.status,
        "",
    )
    if payload.status != "ACTIVE":
        runtime.auth_sessions.revoke_all("EMPLOYEE", employee_id)
    return EmployeeDTO.model_validate(updated)


@router.post("/employees/{employee_id}/reset-password", response_model=EmployeeDTO, summary="Reset employee password & revoke sessions (ADMIN)")
def reset_employee_password(
    employee_id: int,
    payload: ResetEmployeePasswordRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_EMPLOYEE_CREDENTIALS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> EmployeeDTO:
    updated = runtime.services.management.reset_employee_password(
        actor, employee_id, payload.temporary_password
    )
    runtime.auth_sessions.revoke_all("EMPLOYEE", employee_id)
    return EmployeeDTO.model_validate(updated)


@router.get("/employee-profiles", response_model=list[dict], summary="List HR employee profiles")
def list_employee_profiles(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[dict]:
    return _json_safe(runtime.services.management.list_employee_profiles(actor))


@router.post("/employee-profiles", response_model=dict, status_code=201, summary="Create HR employee profile")
def create_employee_profile(
    payload: SaveEmployeeProfileRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_EMPLOYEES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(
        runtime.services.management.save_employee_profile(
            actor, None, payload.store_id, payload.full_name, payload.employment_status
        )
    )


@router.patch("/employee-profiles/{profile_id}", response_model=dict, summary="Update HR employee profile")
def update_employee_profile(
    profile_id: int,
    payload: SaveEmployeeProfileRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_EMPLOYEES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(
        runtime.services.management.save_employee_profile(
            actor, profile_id, payload.store_id, payload.full_name, payload.employment_status
        )
    )


# ---------------------------------------------------------------------------
# 3. Top-Up Promotions & Loyalty Settings
# ---------------------------------------------------------------------------
@router.get("/promotions", response_model=list[TopUpPromotionDTO], summary="List wallet top-up promotions")
def list_topup_promotions(
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_PROMOTIONS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[TopUpPromotionDTO]:
    items = runtime.services.management.list_promotions(actor)
    return [TopUpPromotionDTO.model_validate(p) for p in items]


@router.post("/promotions", response_model=TopUpPromotionDTO, status_code=201, summary="Create wallet top-up promotion")
def create_topup_promotion(
    payload: SaveTopUpPromotionRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_PROMOTIONS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TopUpPromotionDTO:
    policy = Promotion(
        id=0,
        code=payload.code,
        name=payload.name,
        store_id=payload.store_id,
        minimum_amount=payload.minimum_amount,
        bonus_percent=payload.bonus_percent,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        is_active=payload.is_active,
        minimum_tier=payload.minimum_tier,
        minimum_points=payload.minimum_points,
        target_customer_id=payload.target_customer_id,
    )
    saved = runtime.services.management.save_promotion(actor, policy)
    return TopUpPromotionDTO.model_validate(saved)


@router.patch("/promotions/{promotion_id}", response_model=TopUpPromotionDTO, summary="Update wallet top-up promotion")
def update_topup_promotion(
    promotion_id: int,
    payload: SaveTopUpPromotionRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_PROMOTIONS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TopUpPromotionDTO:
    policy = Promotion(
        id=promotion_id,
        code=payload.code,
        name=payload.name,
        store_id=payload.store_id,
        minimum_amount=payload.minimum_amount,
        bonus_percent=payload.bonus_percent,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        is_active=payload.is_active,
        minimum_tier=payload.minimum_tier,
        minimum_points=payload.minimum_points,
        target_customer_id=payload.target_customer_id,
    )
    saved = runtime.services.management.save_promotion(actor, policy)
    return TopUpPromotionDTO.model_validate(saved)


@router.get("/loyalty", response_model=LoyaltySettingsDTO, summary="Get loyalty tier & earning thresholds")
def get_loyalty_settings(
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_PROMOTIONS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> LoyaltySettingsDTO:
    s = runtime.services.management.loyalty_settings(actor)
    return LoyaltySettingsDTO.model_validate(s)


@router.put("/loyalty", response_model=LoyaltySettingsDTO, summary="Update loyalty tier settings (optimistic lock)")
def update_loyalty_settings(
    payload: LoyaltySettingsDTO,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_PROMOTIONS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> LoyaltySettingsDTO:
    saved = runtime.services.management.update_loyalty_settings(
        actor,
        LoyaltySettings(
            enabled=payload.enabled,
            unit_amount=payload.unit_amount,
            silver_spend=payload.silver_spend,
            gold_spend=payload.gold_spend,
            platinum_spend=payload.platinum_spend,
            version=payload.version,
        ),
    )
    return LoyaltySettingsDTO.model_validate(saved)


# ---------------------------------------------------------------------------
# 4. Rewards, Vouchers, Lucky Wheel & Rewarded Ads Admin
# ---------------------------------------------------------------------------
@router.get("/vouchers", response_model=dict, summary="Voucher catalog & redemption audit overview")
def voucher_admin_overview(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.vouchers.overview(actor))


@router.post("/vouchers/catalog", response_model=dict, status_code=201, summary="Create voucher reward catalog item")
def create_reward_catalog(
    payload: SaveRewardCatalogRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.vouchers.save_reward(actor, None, **payload.model_dump()))


@router.patch("/vouchers/catalog/{catalog_id}", response_model=dict, summary="Update voucher reward catalog item")
def update_reward_catalog(
    catalog_id: int,
    payload: SaveRewardCatalogRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.vouchers.save_reward(actor, catalog_id, **payload.model_dump()))


@router.post("/vouchers/issue", response_model=dict, status_code=201, summary="Manually issue a voucher to a customer")
def issue_manual_voucher(
    payload: IssueManualVoucherRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.vouchers.issue_voucher(actor, payload.catalog_id, payload.customer_id))


@router.post("/vouchers/{voucher_id}/revoke", response_model=dict, summary="Revoke an unused voucher")
def revoke_voucher(
    voucher_id: int,
    payload: RevokeVoucherRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.vouchers.revoke(actor, voucher_id, payload.reason))


@router.get("/game", response_model=dict, summary="Lucky Wheel config, statistics & locked wallets")
def game_admin_overview(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.games.manage(actor))


@router.put("/game", response_model=dict, summary="Save Lucky Wheel configuration (chain director)")
def save_game_config(
    payload: SaveGameConfigRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(
        runtime.services.games.save_game(
            actor,
            is_active=payload.is_active,
            daily_limit=payload.daily_limit,
            min_interval_seconds=payload.min_interval_seconds,
            prizes=[p.model_dump() for p in payload.prizes],
        )
    )


@router.post("/game/wallets/{account_id}/lock", response_model=dict, summary="Lock or unlock customer game coin wallet")
def set_game_wallet_lock(
    account_id: int,
    payload: SetGameWalletLockRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.games.set_wallet_lock(actor, account_id, payload.locked, payload.reason))


@router.get("/ads", response_model=dict, summary="Rewarded Ads settings, creatives & daily stats")
def ads_admin_overview(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.ads.overview(actor))


@router.put("/ads/settings", response_model=dict, summary="Update Rewarded Ads settings")
def save_ad_settings(
    payload: SaveAdSettingsRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.ads.save_settings(actor, **payload.model_dump()))


@router.post("/ads/creatives", response_model=dict, status_code=201, summary="Create house ad creative")
def create_ad_creative(
    payload: SaveAdCreativeRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.ads.save_creative(actor, None, **payload.model_dump()))


@router.patch("/ads/creatives/{creative_id}", response_model=dict, summary="Update house ad creative")
def update_ad_creative(
    creative_id: int,
    payload: SaveAdCreativeRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.ads.save_creative(actor, creative_id, **payload.model_dump()))


# ---------------------------------------------------------------------------
# 5. Inventory & Stock Counts
# ---------------------------------------------------------------------------
@router.get("/inventory", response_model=dict, summary="Store ingredient stock, movements, counts & recipes")
def inventory_overview(
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.menu.inventory_overview(actor))


@router.post("/inventory/ingredients", response_model=dict, status_code=201, summary="Add store ingredient")
def add_ingredient(
    payload: CreateIngredientRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_CONFIGURE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.menu.add_ingredient(actor, **payload.model_dump()))


@router.post("/inventory/ingredients/{ingredient_id}/receive", response_model=dict, summary="Receive stock into inventory (idempotent UUID)")
def receive_ingredient(
    ingredient_id: int,
    payload: ReceiveIngredientRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_RECEIVE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.menu.receive_ingredient(actor, ingredient_id, **payload.model_dump()))


@router.post("/inventory/ingredients/{ingredient_id}/move", response_model=dict, summary="Manual stock issue or return")
def move_ingredient(
    ingredient_id: int,
    payload: MoveIngredientRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_ISSUE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.menu.move_ingredient(actor, ingredient_id, **payload.model_dump()))


@router.post("/inventory/ingredients/{ingredient_id}/counts", response_model=dict, status_code=201, summary="Propose physical stock count adjustment")
def propose_inventory_count(
    ingredient_id: int,
    payload: ProposeInventoryCountRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_COUNT)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.menu.propose_inventory_count(actor, ingredient_id, **payload.model_dump()))


@router.post("/inventory/counts/{count_id}/decide", response_model=dict, summary="Approve or reject stock count (Maker-Checker SoD)")
def decide_inventory_count(
    count_id: int,
    payload: DecideInventoryCountRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_APPROVE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _json_safe(runtime.services.menu.decide_inventory_count(actor, count_id, approve=payload.approve))


# ---------------------------------------------------------------------------
# 6. Cash Shifts & Till Reconciliation
# ---------------------------------------------------------------------------
@router.get("/shifts", response_model=dict, summary="Cash shifts overview & active shift ledger")
def shifts_overview(
    actor: EmployeeSession = Depends(require_permission(Permission.SHIFT_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.shifts, "Ca thu ngân")
    return _json_safe(svc.overview(actor))


@router.post("/shifts/open", response_model=dict, status_code=201, summary="Open a new cashier shift")
def open_shift(
    payload: OpenShiftRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.SHIFT_OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.shifts, "Ca thu ngân")
    return _json_safe(svc.open_shift(actor, payload.opening_cash))


@router.post("/shifts/entries", response_model=dict, status_code=201, summary="Record cash shift expense, drop, refund, or adjustment")
def add_shift_entry(
    payload: ShiftEntryRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.SHIFT_OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.shifts, "Ca thu ngân")
    return _json_safe(svc.add_entry(actor, **payload.model_dump()))


@router.post("/shifts/close", response_model=dict, summary="Submit cash count & close active shift")
def close_shift(
    payload: CloseShiftRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.SHIFT_OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.shifts, "Ca thu ngân")
    return _json_safe(svc.submit_close(actor, payload.counted_cash))


@router.post("/shifts/{shift_id}/review", response_model=dict, summary="Manager review of shift variance (Maker-Checker SoD)")
def review_shift(
    shift_id: int,
    payload: ReviewShiftRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.SHIFT_REVIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.shifts, "Ca thu ngân")
    return _json_safe(svc.review(actor, shift_id, payload.note))


# ---------------------------------------------------------------------------
# 7. Maintenance Incidents
# ---------------------------------------------------------------------------
@router.get("/maintenance", response_model=dict, summary="List hardware maintenance incidents & store machines")
def maintenance_overview(
    status_filter: str | None = Query(default=None, alias="status"),
    actor: EmployeeSession = Depends(require_permission(Permission.MAINTENANCE_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.maintenance, "Bảo trì")
    return _json_safe(svc.overview(actor, status=status_filter))


@router.post("/maintenance/incidents", response_model=dict, status_code=201, summary="Report a machine maintenance incident")
def report_incident(
    payload: ReportIncidentRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MAINTENANCE_REPORT)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.maintenance, "Bảo trì")
    created = svc.report(actor, **payload.model_dump())
    publish_store_event(runtime.broker, actor.store_id, "machine.updated", {"incident_code": created["code"]})
    return _json_safe(created)


@router.post("/maintenance/incidents/{incident_id}/transition", response_model=dict, summary="Transition maintenance incident workflow")
def transition_incident(
    incident_id: int,
    payload: TransitionIncidentRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MAINTENANCE_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.maintenance, "Bảo trì")
    updated = svc.transition(
        actor,
        incident_id,
        status=payload.status,
        assigned_to=payload.assigned_to,
        note=payload.note,
        resolution=payload.resolution,
        labor_cost=payload.labor_cost,
        parts=[p.model_dump() for p in payload.parts],
    )
    publish_store_event(runtime.broker, actor.store_id, "machine.updated", {"incident_id": incident_id})
    return _json_safe(updated)


# ---------------------------------------------------------------------------
# 8. Procurement & Suppliers
# ---------------------------------------------------------------------------
@router.get("/procurement", response_model=dict, summary="Suppliers, purchase requests, orders & payables")
def procurement_overview(
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.procurement, "Mua hàng")
    return _json_safe(svc.overview(actor))


@router.post("/procurement/suppliers", response_model=dict, status_code=201, summary="Create supplier")
def create_supplier(
    payload: SaveSupplierRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_MANAGE_SUPPLIERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.procurement, "Mua hàng")
    return _json_safe(svc.save_supplier(actor, None, **payload.model_dump()))


@router.patch("/procurement/suppliers/{supplier_id}", response_model=dict, summary="Update supplier")
def update_supplier(
    supplier_id: int,
    payload: SaveSupplierRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_MANAGE_SUPPLIERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.procurement, "Mua hàng")
    return _json_safe(svc.save_supplier(actor, supplier_id, **payload.model_dump()))


@router.post("/procurement/requests", response_model=dict, status_code=201, summary="Create purchase request")
def create_purchase_request(
    payload: CreatePurchaseRequestPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_REQUEST)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.procurement, "Mua hàng")
    return _json_safe(
        svc.create_request(
            actor,
            reason=payload.reason,
            lines=[{"ingredient_id": ln.ingredient_id, "quantity": ln.quantity} for ln in payload.lines],
        )
    )


@router.post("/procurement/requests/{request_id}/decide", response_model=dict, summary="Approve or reject purchase request (Maker-Checker SoD)")
def decide_purchase_request(
    request_id: int,
    payload: DecidePurchaseRequestPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_APPROVE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.procurement, "Mua hàng")
    return _json_safe(svc.decide_request(actor, request_id, payload.approve))


@router.post("/procurement/orders", response_model=dict, status_code=201, summary="Issue purchase order from approved request")
def create_purchase_order(
    payload: CreatePurchaseOrderPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_APPROVE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.procurement, "Mua hàng")
    return _json_safe(
        svc.create_order(
            actor,
            request_id=payload.request_id,
            supplier_id=payload.supplier_id,
            expected_at=payload.expected_at,
            lines=[
                {"ingredient_id": ln.ingredient_id, "quantity": ln.quantity, "unit_cost": ln.unit_cost or 0}
                for ln in payload.lines
            ],
        )
    )


@router.post("/procurement/orders/{order_id}/receive", response_model=dict, summary="Receive goods against purchase order")
def receive_purchase_order(
    order_id: int,
    payload: ReceivePurchaseOrderPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_RECEIVE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.procurement, "Mua hàng")
    return _json_safe(
        svc.receive(
            actor,
            order_id,
            request_id=payload.request_id,
            note=payload.note,
            lines=[ln.model_dump() for ln in payload.lines],
        )
    )


@router.post("/procurement/payables/{payable_id}/approve", response_model=dict, summary="Approve supplier payable")
def approve_payable(
    payable_id: int,
    payload: ApprovePayablePayload,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_APPROVE_PAYMENT)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.procurement, "Mua hàng")
    return _json_safe(svc.approve_payable(actor, payable_id, payload.note))


@router.post("/procurement/payables/{payable_id}/pay", response_model=dict, summary="Pay supplier payable")
def pay_payable(
    payable_id: int,
    payload: PayPayablePayload,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_PAY)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.procurement, "Mua hàng")
    return _json_safe(svc.pay_payable(actor, payable_id, payload.method))


# ---------------------------------------------------------------------------
# 9. Commercial Partners, Contracts, Campaigns & Settlements
# ---------------------------------------------------------------------------
@router.get("/commercial", response_model=dict, summary="Commercial partners, contracts, campaigns & settlements")
def commercial_overview(
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.commercial, "Đối tác thương mại")
    return _json_safe(svc.overview(actor))


@router.post("/commercial/partners", response_model=dict, status_code=201, summary="Create commercial partner")
def create_commercial_partner(
    payload: SaveCommercialPartnerPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.commercial, "Đối tác thương mại")
    return _json_safe(svc.save_partner(actor, None, **payload.model_dump()))


@router.patch("/commercial/partners/{partner_id}", response_model=dict, summary="Update commercial partner")
def update_commercial_partner(
    partner_id: int,
    payload: SaveCommercialPartnerPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.commercial, "Đối tác thương mại")
    return _json_safe(svc.save_partner(actor, partner_id, **payload.model_dump()))


@router.post("/commercial/contracts", response_model=dict, status_code=201, summary="Create commercial contract")
def create_commercial_contract(
    payload: CreateCommercialContractPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.commercial, "Đối tác thương mại")
    return _json_safe(svc.create_contract(actor, **payload.model_dump()))


@router.post("/commercial/contracts/{contract_id}/activate", response_model=dict, summary="Activate commercial contract (Maker-Checker SoD)")
def activate_commercial_contract(
    contract_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.commercial, "Đối tác thương mại")
    return _json_safe(svc.activate_contract(actor, contract_id))


@router.post("/commercial/campaigns", response_model=dict, status_code=201, summary="Create commercial campaign")
def create_commercial_campaign(
    payload: CreateCommercialCampaignPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.commercial, "Đối tác thương mại")
    return _json_safe(svc.create_campaign(actor, **payload.model_dump()))


@router.post("/commercial/campaigns/{campaign_id}/status", response_model=dict, summary="Set commercial campaign status")
def set_commercial_campaign_status(
    campaign_id: int,
    payload: SetCampaignStatusPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.commercial, "Đối tác thương mại")
    return _json_safe(svc.set_campaign_status(actor, campaign_id, payload.status))


@router.post("/commercial/settlements", response_model=dict, status_code=201, summary="Generate commercial settlement statement")
def generate_commercial_settlement(
    payload: GenerateSettlementPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_RECONCILE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.commercial, "Đối tác thương mại")
    return _json_safe(svc.generate_settlement(actor, **payload.model_dump()))


@router.post("/commercial/settlements/{settlement_id}/approve", response_model=dict, summary="Approve commercial settlement (Maker-Checker SoD)")
def approve_commercial_settlement(
    settlement_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_RECONCILE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = _require_service(runtime.services.commercial, "Đối tác thương mại")
    return _json_safe(svc.approve_settlement(actor, settlement_id))


# ---------------------------------------------------------------------------
# 10. Gemini AI Business Assistant (Role-scoped, zero PII)
# ---------------------------------------------------------------------------
@router.get("/assistant/context", response_model=dict, summary="Live role-scoped operational telemetry context for AI Assistant")
def assistant_context(
    days: int = Query(default=30),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _assistant.collect_context(actor, services=runtime.services, days=days)


@router.post("/assistant/chat", response_model=AssistantChatResponse, summary="Ask Gemini AI Assistant grounded in live store metrics")
def assistant_chat(
    payload: AssistantChatRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AssistantChatResponse:
    res = _assistant.ask(
        actor,
        question=payload.question,
        mode=payload.mode,
        days=payload.days,
        services=runtime.services,
    )
    return AssistantChatResponse.model_validate(res)

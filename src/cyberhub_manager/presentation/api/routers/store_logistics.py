"""Store logistics REST v1 router: inventory, cash shifts, maintenance, procurement & commercial partners."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from cyberhub_manager.application.events import publish_store_event
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.policies import Permission
from cyberhub_manager.presentation.api.dependencies import get_runtime, require_permission
from cyberhub_manager.presentation.api.routers._serializers import json_safe, require_service
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    ApprovePayablePayload,
    CloseShiftRequest,
    CreateCommercialCampaignPayload,
    CreateCommercialContractPayload,
    CreateCommercialPlacementPayload,
    CreateIngredientRequest,
    CreatePurchaseOrderPayload,
    CreatePurchaseRequestPayload,
    DecideInventoryCountRequest,
    DecidePurchaseRequestPayload,
    GenerateSettlementPayload,
    MoveIngredientRequest,
    OpenShiftRequest,
    PayPayablePayload,
    ProposeInventoryCountRequest,
    ReceiveIngredientRequest,
    ReceivePurchaseOrderPayload,
    ReportIncidentRequest,
    ReviewShiftRequest,
    SaveCommercialPartnerPayload,
    SaveItemRecipeRequest,
    SaveSupplierRequest,
    SetCampaignStatusPayload,
    ShiftEntryRequest,
    TransitionIncidentRequest,
)

router = APIRouter(prefix="/api/v1/backoffice", tags=["store-logistics"])


# ---------------------------------------------------------------------------
# Inventory & Stock Counts
# ---------------------------------------------------------------------------
@router.get("/inventory", response_model=dict, summary="Store ingredient stock, movements, counts & recipes")
def inventory_overview(
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.menu.inventory_overview(actor))


@router.post("/inventory/ingredients", response_model=dict, status_code=201, summary="Add store ingredient")
def add_ingredient(
    payload: CreateIngredientRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_CONFIGURE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.menu.add_ingredient(actor, **payload.model_dump()))


@router.post("/inventory/ingredients/{ingredient_id}/receive", response_model=dict, summary="Receive stock into inventory (idempotent UUID)")
def receive_ingredient(
    ingredient_id: int,
    payload: ReceiveIngredientRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_RECEIVE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.menu.receive_ingredient(actor, ingredient_id, **payload.model_dump()))


@router.post("/inventory/ingredients/{ingredient_id}/move", response_model=dict, summary="Manual stock issue or return")
def move_ingredient(
    ingredient_id: int,
    payload: MoveIngredientRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_ISSUE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.menu.move_ingredient(actor, ingredient_id, **payload.model_dump()))


@router.post("/inventory/ingredients/{ingredient_id}/counts", response_model=dict, status_code=201, summary="Propose physical stock count adjustment")
def propose_inventory_count(
    ingredient_id: int,
    payload: ProposeInventoryCountRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_COUNT)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.menu.propose_inventory_count(actor, ingredient_id, **payload.model_dump()))


@router.post("/inventory/counts/{count_id}/decide", response_model=dict, summary="Approve or reject stock count (Maker-Checker SoD)")
def decide_inventory_count(
    count_id: int,
    payload: DecideInventoryCountRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_APPROVE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.menu.decide_inventory_count(actor, count_id, approve=payload.approve))


@router.put("/inventory/items/{item_id}/recipe", response_model=dict, summary="Configure POS menu item Recipe BOM & automatic stock deduction")
def save_item_recipe(
    item_id: int,
    payload: SaveItemRecipeRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.INVENTORY_CONFIGURE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(
        runtime.services.menu.set_item_recipe(
            actor,
            item_id,
            parts=[part.model_dump() for part in payload.parts],
            track_stock=payload.track_stock,
        )
    )


# ---------------------------------------------------------------------------
# Cash Shifts & Till Reconciliation
# ---------------------------------------------------------------------------
@router.get("/shifts", response_model=dict, summary="Cash shifts overview & active shift ledger")
def shifts_overview(
    actor: EmployeeSession = Depends(require_permission(Permission.SHIFT_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.shifts, "Ca thu ngân")
    return json_safe(svc.overview(actor))


@router.post("/shifts/open", response_model=dict, status_code=201, summary="Open a new cashier shift")
def open_shift(
    payload: OpenShiftRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.SHIFT_OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.shifts, "Ca thu ngân")
    return json_safe(svc.open_shift(actor, payload.opening_cash))


@router.post("/shifts/entries", response_model=dict, status_code=201, summary="Record cash shift expense, drop, refund, or adjustment")
def add_shift_entry(
    payload: ShiftEntryRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.SHIFT_OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.shifts, "Ca thu ngân")
    return json_safe(svc.add_entry(actor, **payload.model_dump()))


@router.post("/shifts/close", response_model=dict, summary="Submit cash count & close active shift")
def close_shift(
    payload: CloseShiftRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.SHIFT_OPERATE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.shifts, "Ca thu ngân")
    return json_safe(svc.submit_close(actor, payload.counted_cash))


@router.post("/shifts/{shift_id}/review", response_model=dict, summary="Manager review of shift variance (Maker-Checker SoD)")
def review_shift(
    shift_id: int,
    payload: ReviewShiftRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.SHIFT_REVIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.shifts, "Ca thu ngân")
    return json_safe(svc.review(actor, shift_id, payload.note))


# ---------------------------------------------------------------------------
# Hardware Maintenance Incidents
# ---------------------------------------------------------------------------
@router.get("/maintenance", response_model=dict, summary="List hardware maintenance incidents & store machines")
def maintenance_overview(
    status_filter: str | None = Query(default=None, alias="status"),
    actor: EmployeeSession = Depends(require_permission(Permission.MAINTENANCE_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.maintenance, "Bảo trì")
    return json_safe(svc.overview(actor, status=status_filter))


@router.post("/maintenance/incidents", response_model=dict, status_code=201, summary="Report a machine maintenance incident")
def report_incident(
    payload: ReportIncidentRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MAINTENANCE_REPORT)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.maintenance, "Bảo trì")
    created = svc.report(actor, **payload.model_dump())
    publish_store_event(runtime.broker, actor.store_id, "machine.updated", {"incident_code": created["code"]})
    return json_safe(created)


@router.post("/maintenance/incidents/{incident_id}/transition", response_model=dict, summary="Transition maintenance incident workflow")
def transition_incident(
    incident_id: int,
    payload: TransitionIncidentRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MAINTENANCE_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.maintenance, "Bảo trì")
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
    return json_safe(updated)


# ---------------------------------------------------------------------------
# Procurement & Suppliers
# ---------------------------------------------------------------------------
@router.get("/procurement", response_model=dict, summary="Suppliers, purchase requests, orders & payables")
def procurement_overview(
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.procurement, "Mua hàng")
    return json_safe(svc.overview(actor))


@router.post("/procurement/suppliers", response_model=dict, status_code=201, summary="Create supplier")
def create_supplier(
    payload: SaveSupplierRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_MANAGE_SUPPLIERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.procurement, "Mua hàng")
    return json_safe(svc.save_supplier(actor, None, **payload.model_dump()))


@router.patch("/procurement/suppliers/{supplier_id}", response_model=dict, summary="Update supplier")
def update_supplier(
    supplier_id: int,
    payload: SaveSupplierRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_MANAGE_SUPPLIERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.procurement, "Mua hàng")
    return json_safe(svc.save_supplier(actor, supplier_id, **payload.model_dump()))


@router.post("/procurement/requests", response_model=dict, status_code=201, summary="Create purchase request")
def create_purchase_request(
    payload: CreatePurchaseRequestPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_REQUEST)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.procurement, "Mua hàng")
    return json_safe(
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
    svc = require_service(runtime.services.procurement, "Mua hàng")
    return json_safe(svc.decide_request(actor, request_id, payload.approve))


@router.post("/procurement/orders", response_model=dict, status_code=201, summary="Issue purchase order from approved request")
def create_purchase_order(
    payload: CreatePurchaseOrderPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_APPROVE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.procurement, "Mua hàng")
    return json_safe(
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
    svc = require_service(runtime.services.procurement, "Mua hàng")
    return json_safe(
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
    svc = require_service(runtime.services.procurement, "Mua hàng")
    return json_safe(svc.approve_payable(actor, payable_id, payload.note))


@router.post("/procurement/payables/{payable_id}/pay", response_model=dict, summary="Pay supplier payable")
def pay_payable(
    payable_id: int,
    payload: PayPayablePayload,
    actor: EmployeeSession = Depends(require_permission(Permission.PROCUREMENT_PAY)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.procurement, "Mua hàng")
    return json_safe(svc.pay_payable(actor, payable_id, payload.method))


# ---------------------------------------------------------------------------
# Commercial Partners, Contracts, Campaigns & Settlements
# ---------------------------------------------------------------------------
@router.get("/commercial", response_model=dict, summary="Commercial partners, contracts, campaigns & settlements")
def commercial_overview(
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_VIEW)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.overview(actor))


@router.post("/commercial/partners", response_model=dict, status_code=201, summary="Create commercial partner")
def create_commercial_partner(
    payload: SaveCommercialPartnerPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.save_partner(actor, None, **payload.model_dump()))


@router.patch("/commercial/partners/{partner_id}", response_model=dict, summary="Update commercial partner")
def update_commercial_partner(
    partner_id: int,
    payload: SaveCommercialPartnerPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.save_partner(actor, partner_id, **payload.model_dump()))


@router.post("/commercial/contracts", response_model=dict, status_code=201, summary="Create commercial contract")
def create_commercial_contract(
    payload: CreateCommercialContractPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.create_contract(actor, **payload.model_dump()))


@router.post("/commercial/contracts/{contract_id}/activate", response_model=dict, summary="Activate commercial contract (Maker-Checker SoD)")
def activate_commercial_contract(
    contract_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.activate_contract(actor, contract_id))


@router.post("/commercial/campaigns", response_model=dict, status_code=201, summary="Create commercial campaign")
def create_commercial_campaign(
    payload: CreateCommercialCampaignPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.create_campaign(actor, **payload.model_dump()))


@router.post("/commercial/campaigns/{campaign_id}/status", response_model=dict, summary="Set commercial campaign status")
def set_commercial_campaign_status(
    campaign_id: int,
    payload: SetCampaignStatusPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.set_campaign_status(actor, campaign_id, payload.status))


@router.post("/commercial/placements", response_model=dict, status_code=201, summary="Create sandboxed commercial iframe placement")
def create_commercial_placement(
    payload: CreateCommercialPlacementPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_MANAGE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.create_placement(actor, **payload.model_dump()))


@router.post("/commercial/settlements", response_model=dict, status_code=201, summary="Generate commercial settlement statement")
def generate_commercial_settlement(
    payload: GenerateSettlementPayload,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_RECONCILE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.generate_settlement(actor, **payload.model_dump()))


@router.post("/commercial/settlements/{settlement_id}/approve", response_model=dict, summary="Approve commercial settlement (Maker-Checker SoD)")
def approve_commercial_settlement(
    settlement_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.COMMERCIAL_RECONCILE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.approve_settlement(actor, settlement_id))

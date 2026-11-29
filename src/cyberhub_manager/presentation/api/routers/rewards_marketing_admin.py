"""Rewards catalog, manual vouchers, Lucky Wheel game config, and Rewarded Ads admin REST v1 router."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.policies import Permission
from cyberhub_manager.presentation.api.dependencies import (
    get_runtime,
    require_employee,
    require_permission,
)
from cyberhub_manager.presentation.api.routers._serializers import json_safe
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    IssueManualVoucherRequest,
    RevokeVoucherRequest,
    SaveAdCreativeRequest,
    SaveAdSettingsRequest,
    SaveGameConfigRequest,
    SaveRewardCatalogRequest,
    SetGameWalletLockRequest,
)

router = APIRouter(prefix="/api/v1/backoffice", tags=["rewards-marketing-admin"])


@router.get("/vouchers", response_model=dict, summary="Voucher catalog & redemption audit overview")
def voucher_admin_overview(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.vouchers.overview(actor))


@router.post("/vouchers/catalog", response_model=dict, status_code=201, summary="Create voucher reward catalog item")
def create_reward_catalog(
    payload: SaveRewardCatalogRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.vouchers.save_reward(actor, None, **payload.model_dump()))


@router.patch("/vouchers/catalog/{catalog_id}", response_model=dict, summary="Update voucher reward catalog item")
def update_reward_catalog(
    catalog_id: int,
    payload: SaveRewardCatalogRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.vouchers.save_reward(actor, catalog_id, **payload.model_dump()))


@router.post("/vouchers/issue", response_model=dict, status_code=201, summary="Manually issue a voucher to a customer")
def issue_manual_voucher(
    payload: IssueManualVoucherRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.vouchers.issue_voucher(actor, payload.catalog_id, payload.customer_id))


@router.post("/vouchers/{voucher_id}/revoke", response_model=dict, summary="Revoke an unused voucher")
def revoke_voucher(
    voucher_id: int,
    payload: RevokeVoucherRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.vouchers.revoke(actor, voucher_id, payload.reason))


@router.get("/game", response_model=dict, summary="Lucky Wheel config, statistics & locked wallets")
def game_admin_overview(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.games.manage(actor))


@router.put("/game", response_model=dict, summary="Save Lucky Wheel configuration (chain director)")
def save_game_config(
    payload: SaveGameConfigRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(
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
    return json_safe(runtime.services.games.set_wallet_lock(actor, account_id, payload.locked, payload.reason))


@router.get("/ads", response_model=dict, summary="Rewarded Ads settings, creatives & daily stats")
def ads_admin_overview(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.ads.overview(actor))


@router.put("/ads/settings", response_model=dict, summary="Update Rewarded Ads settings")
def save_ad_settings(
    payload: SaveAdSettingsRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.ads.save_settings(actor, **payload.model_dump()))


@router.post("/ads/creatives", response_model=dict, status_code=201, summary="Create house ad creative")
def create_ad_creative(
    payload: SaveAdCreativeRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.ads.save_creative(actor, None, **payload.model_dump()))


@router.patch("/ads/creatives/{creative_id}", response_model=dict, summary="Update house ad creative")
def update_ad_creative(
    creative_id: int,
    payload: SaveAdCreativeRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_REWARDS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return json_safe(runtime.services.ads.save_creative(actor, creative_id, **payload.model_dump()))

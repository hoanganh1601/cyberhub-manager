"""Public HMAC-SHA256 Server-to-Server (SSV) Webhooks for Commercial Partners & Ad Networks."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, Query

from cyberhub_manager.presentation.api.dependencies import get_runtime
from cyberhub_manager.presentation.api.routers._serializers import json_safe, require_service
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    CommercialGameCallbackPayload,
    CommercialPartnerEventCallbackPayload,
)

router = APIRouter(prefix="/api/v1/webhooks", tags=["webhooks"])


@router.post(
    "/commercial/game-callback",
    response_model=dict,
    summary="Signed SSV callback confirming partner game completion & queuing reward grant",
)
def commercial_game_callback(
    payload: CommercialGameCallbackPayload,
    x_cyberhub_signature: str = Header(default="", alias="X-CyberHub-Signature"),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    result = svc.verify_game_callback(
        payload.token,
        payload.provider_event_id,
        payload.outcome,
        x_cyberhub_signature[:128],
    )
    return json_safe({"ok": True, **result})


@router.post(
    "/commercial/event-callback",
    response_model=dict,
    summary="Signed SSV callback for verified impression/start/click billing events",
)
def commercial_partner_event_callback(
    payload: CommercialPartnerEventCallbackPayload,
    x_cyberhub_signature: str = Header(default="", alias="X-CyberHub-Signature"),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    result = svc.verify_partner_event_callback(
        payload.placement_code,
        payload.provider_event_id,
        payload.event_type,
        x_cyberhub_signature[:128],
    )
    return json_safe({"ok": True, **result})


@router.get(
    "/ads/callback",
    response_model=dict,
    summary="Signed SSV callback from external Rewarded Ad network",
)
def ads_network_callback(
    token: str = Query(default="", max_length=64),
    txn: str = Query(default="", max_length=100),
    sig: str = Query(default="", max_length=128),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    result = runtime.services.ads.verify_network_callback(token, txn, sig)
    return json_safe({"ok": True, "reward_type": result["reward_type"], "reward_amount": result["reward_amount"]})

"""Public HMAC-SHA256 Server-to-Server (SSV) Webhooks for Commercial Partners & Ad Networks."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request

from cyberhub_manager.presentation.api.dependencies import get_runtime
from cyberhub_manager.presentation.api.routers._serializers import json_safe, require_service
from cyberhub_manager.presentation.api.routers.vietqr_payments import (
    publish_vietqr_events,
    serialize_payment_intent,
)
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


@router.post(
    "/vietqr",
    response_model=dict,
    summary="Signed VietQR bank credit webhook (SePay / PayOS / Generic HMAC-SHA256)",
)
async def vietqr_bank_webhook(
    request: Request,
    authorization: str = Header(default="", alias="Authorization"),
    x_cyberhub_signature: str = Header(default="", alias="X-CyberHub-Signature"),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    raw_body = await request.body()
    if not runtime.vietqr.verify_webhook_auth(
        authorization=authorization,
        signature=x_cyberhub_signature,
        raw_body=raw_body,
    ):
        raise HTTPException(
            status_code=401,
            detail={
                "code": "INVALID_WEBHOOK_SIGNATURE",
                "message": "Chữ ký hoặc API Key Webhook VietQR không hợp lệ.",
            },
        )

    try:
        body = await request.json()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_JSON", "message": "Payload JSON webhook không hợp lệ."},
        ) from exc

    if not isinstance(body, dict):
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_JSON", "message": "Payload webhook phải là JSON object."},
        )

    # Normalize SePay, PayOS, and Generic webhook schemas into a single canonical call
    if "transferAmount" in body:
        # SePay schema: ignore outgoing transfers (`transferType == "out"`)
        if str(body.get("transferType", "in")).lower() != "in":
            return json_safe({"ok": True, "outcome": "IGNORED_OUTGOING"})
        provider = "SEPAY"
        external_tx_id = str(body.get("referenceCode") or body.get("id") or "")
        amount = int(body.get("transferAmount") or 0)
        content = str(body.get("content") or body.get("description") or "")
        account_number = str(body.get("accountNumber") or "")
    elif isinstance(body.get("data"), dict) and "amount" in body["data"]:
        # PayOS schema
        data_obj = body["data"]
        provider = "PAYOS"
        external_tx_id = str(data_obj.get("reference") or data_obj.get("paymentLinkId") or body.get("code") or "")
        amount = int(data_obj.get("amount") or 0)
        content = str(data_obj.get("description") or "")
        account_number = str(data_obj.get("accountNumber") or "")
    else:
        # Generic CyberHub schema
        provider = str(body.get("provider") or "GENERIC")
        external_tx_id = str(body.get("external_tx_id") or body.get("reference_code") or body.get("id") or "")
        amount = int(body.get("amount") or 0)
        content = str(body.get("content") or body.get("transfer_content") or body.get("description") or "")
        account_number = str(body.get("account_number") or "")

    result = runtime.vietqr.process_webhook(
        provider=provider,
        external_tx_id=external_tx_id,
        amount=amount,
        transfer_content=content,
        account_number=account_number,
        raw_payload=body,
    )
    if result.intent is not None and result.outcome in ("SETTLED", "UNDERPAID"):
        publish_vietqr_events(runtime, result.intent, result.settlement_meta)

    return json_safe(
        {
            "ok": True,
            "outcome": result.outcome,
            "provider": result.provider,
            "external_tx_id": result.external_tx_id,
            "matched_code": result.matched_code,
            "intent": (
                serialize_payment_intent(result.intent, demo_mode=runtime.demo)
                if result.intent is not None
                else None
            ),
            "settlement": result.settlement_meta,
        }
    )

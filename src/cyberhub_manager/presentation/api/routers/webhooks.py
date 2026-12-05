"""Public HMAC-SHA256 Server-to-Server (SSV) Webhooks for Commercial Partners & Ad Networks."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status

from cyberhub_manager.domain.exceptions import PermissionDeniedError
from cyberhub_manager.presentation.api.dependencies import get_runtime, resolve_client_ip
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


def _enforce_webhook_rate_limit(request: Request, runtime: ApiRuntime, endpoint: str) -> str:
    ip = resolve_client_ip(request, runtime)
    if not runtime.settings.rate_limit_enabled:
        return ip
    decision = runtime.rate_limiter.check(
        f"webhook:req:{endpoint}:{ip}",
        limit=runtime.settings.webhook_rate_limit_attempts,
        window_seconds=runtime.settings.webhook_rate_limit_window_seconds,
    )
    if not decision.allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "code": "WEBHOOK_RATE_LIMITED",
                "message": "Quá nhiều yêu cầu webhook từ địa chỉ IP này. Vui lòng thử lại sau.",
            },
            headers={"Retry-After": str(decision.retry_after_seconds)},
        )
    return ip


def _record_invalid_webhook_signature(runtime: ApiRuntime, ip: str, endpoint: str) -> None:
    if not runtime.settings.rate_limit_enabled:
        return
    decision = runtime.rate_limiter.check(
        f"webhook:bad_sig:{ip}",
        limit=runtime.settings.webhook_invalid_sig_limit,
        window_seconds=600,
    )
    if not decision.allowed:
        runtime.security_alerts.emit(
            code="WEBHOOK_AUTH_FAILED_BURST",
            client_ip=ip,
            details={"endpoint": endpoint, "retry_after_seconds": decision.retry_after_seconds},
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "code": "WEBHOOK_RATE_LIMITED",
                "message": "Phát hiện quá nhiều chữ ký webhook không hợp lệ. IP tạm thời bị chặn.",
            },
            headers={"Retry-After": str(decision.retry_after_seconds)},
        )


@router.post(
    "/commercial/game-callback",
    response_model=dict,
    summary="Signed SSV callback confirming partner game completion & queuing reward grant",
)
def commercial_game_callback(
    payload: CommercialGameCallbackPayload,
    request: Request,
    x_cyberhub_signature: str = Header(default="", alias="X-CyberHub-Signature"),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    ip = _enforce_webhook_rate_limit(request, runtime, "commercial_game")
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    try:
        result = svc.verify_game_callback(
            payload.token,
            payload.provider_event_id,
            payload.outcome,
            x_cyberhub_signature[:128],
        )
    except PermissionDeniedError:
        _record_invalid_webhook_signature(runtime, ip, "commercial_game")
        raise
    return json_safe({"ok": True, **result})


@router.post(
    "/commercial/event-callback",
    response_model=dict,
    summary="Signed SSV callback for verified impression/start/click billing events",
)
def commercial_partner_event_callback(
    payload: CommercialPartnerEventCallbackPayload,
    request: Request,
    x_cyberhub_signature: str = Header(default="", alias="X-CyberHub-Signature"),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    ip = _enforce_webhook_rate_limit(request, runtime, "commercial_event")
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    try:
        result = svc.verify_partner_event_callback(
            payload.placement_code,
            payload.provider_event_id,
            payload.event_type,
            x_cyberhub_signature[:128],
        )
    except PermissionDeniedError:
        _record_invalid_webhook_signature(runtime, ip, "commercial_event")
        raise
    return json_safe({"ok": True, **result})


@router.get(
    "/ads/callback",
    response_model=dict,
    summary="Signed SSV callback from external Rewarded Ad network",
)
def ads_network_callback(
    request: Request,
    token: str = Query(default="", max_length=64),
    txn: str = Query(default="", max_length=100),
    sig: str = Query(default="", max_length=128),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    ip = _enforce_webhook_rate_limit(request, runtime, "ads_callback")
    try:
        result = runtime.services.ads.verify_network_callback(token, txn, sig)
    except PermissionDeniedError:
        _record_invalid_webhook_signature(runtime, ip, "ads_callback")
        raise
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
    ip = _enforce_webhook_rate_limit(request, runtime, "vietqr")
    raw_body = await request.body()
    if not runtime.vietqr.verify_webhook_auth(
        authorization=authorization,
        signature=x_cyberhub_signature,
        raw_body=raw_body,
    ):
        _record_invalid_webhook_signature(runtime, ip, "vietqr")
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

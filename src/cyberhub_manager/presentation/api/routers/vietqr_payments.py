"""Dynamic NAPAS VietQR bank configuration, payment intents, manual fallback & Demo webhook simulator."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Body, Depends, Query
from pydantic import BaseModel, Field

from cyberhub_manager.application.events import publish_customer_event, publish_store_event
from cyberhub_manager.application.services.vietqr_payment_service import (
    PaymentIntentRecord,
    StorePaymentAccount,
)
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import Role
from cyberhub_manager.domain.exceptions import PermissionDeniedError, ValidationError
from cyberhub_manager.domain.policies import Permission, permissions_for
from cyberhub_manager.presentation.api.dependencies import (
    AuthContext,
    get_runtime,
    require_any_authenticated,
    require_employee,
)
from cyberhub_manager.presentation.api.routers._serializers import (
    json_safe,
    record_security_audit,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime

router = APIRouter(prefix="/api/v1/payments", tags=["vietqr-payments"])


class SaveStorePaymentAccountRequest(BaseModel):
    store_id: int = Field(gt=0)
    bank_bin: str = Field(min_length=6, max_length=10)
    account_number: str = Field(min_length=4, max_length=32)
    account_holder: str = Field(min_length=2, max_length=100)
    transfer_prefix: str = Field(default="CYBERHUB", min_length=2, max_length=16)
    is_active: bool = True


class CreatePaymentIntentRequest(BaseModel):
    purpose: Literal["TOP_UP", "POS_ORDER"]
    amount: int | None = Field(default=None, ge=10_000, le=50_000_000)
    customer_id: int | None = Field(default=None, gt=0)
    pos_order_id: int | None = Field(default=None, gt=0)
    store_id: int | None = Field(default=None, gt=0)
    ttl_minutes: int = Field(default=15, ge=5, le=60)


class SimulateWebhookRequest(BaseModel):
    amount: int | None = Field(default=None, ge=1, le=50_000_000)
    external_tx_id: str | None = Field(default=None, max_length=120)


def serialize_store_account(acc: StorePaymentAccount | None, *, store_id: int, demo_mode: bool) -> dict[str, Any]:
    if acc is None:
        return {
            "configured": False,
            "store_id": store_id,
            "bank_bin": "",
            "bank_short_name": "",
            "bank_name": "",
            "account_number": "",
            "account_holder": "",
            "transfer_prefix": "CYBERHUB",
            "is_active": False,
            "updated_at": None,
            "demo_mode": demo_mode,
        }
    return json_safe(
        {
            "configured": True,
            "store_id": acc.store_id,
            "bank_bin": acc.bank_bin,
            "bank_short_name": acc.bank_short_name,
            "bank_name": acc.bank_name,
            "account_number": acc.account_number,
            "account_holder": acc.account_holder,
            "transfer_prefix": acc.transfer_prefix,
            "is_active": acc.is_active,
            "updated_by": acc.updated_by,
            "updated_at": acc.updated_at,
            "demo_mode": demo_mode,
        }
    )


def serialize_payment_intent(intent: PaymentIntentRecord, *, demo_mode: bool) -> dict[str, Any]:
    return json_safe(
        {
            "id": intent.id,
            "code": intent.code,
            "store_id": intent.store_id,
            "purpose": intent.purpose,
            "customer_id": intent.customer_id,
            "account_id": intent.account_id,
            "customer_name": intent.customer_name,
            "pos_order_id": intent.pos_order_id,
            "pos_order_code": intent.pos_order_code,
            "expected_amount": intent.expected_amount,
            "received_amount": intent.received_amount,
            "status": intent.status,
            "bank_bin": intent.bank_bin,
            "bank_short_name": intent.bank_short_name,
            "bank_name": intent.bank_name,
            "account_number": intent.account_number,
            "account_holder": intent.account_holder,
            "transfer_content": intent.transfer_content,
            "qr_payload": intent.qr_payload,
            "qr_size": intent.qr_size,
            "qr_path": intent.qr_path,
            "settled_via": intent.settled_via,
            "external_tx_id": intent.external_tx_id,
            "expires_at": intent.expires_at,
            "paid_at": intent.paid_at,
            "created_at": intent.created_at,
            "updated_at": intent.updated_at,
            "demo_mode": demo_mode,
        }
    )


def publish_vietqr_events(
    runtime: ApiRuntime,
    intent: PaymentIntentRecord,
    settlement_meta: dict[str, Any] | None = None,
) -> None:
    """Broadcast RBAC-scoped SSE updates to both store cashiers and the owning customer."""
    meta = settlement_meta or {}
    intent_payload = {
        "intent_id": intent.id,
        "code": intent.code,
        "purpose": intent.purpose,
        "status": intent.status,
        "expected_amount": intent.expected_amount,
        "received_amount": intent.received_amount,
        "settled_via": intent.settled_via,
        "customer_id": intent.customer_id,
        "account_id": intent.account_id,
        "customer_name": intent.customer_name,
        "pos_order_id": intent.pos_order_id,
        "pos_order_code": intent.pos_order_code,
        **{k: v for k, v in meta.items() if k in ("bonus_amount", "balance_after", "transaction_code")},
    }
    publish_store_event(runtime.broker, intent.store_id, "payment.intent_updated", intent_payload)
    if intent.account_id:
        publish_customer_event(runtime.broker, intent.account_id, "payment.intent_updated", intent_payload)

    if intent.status == "PAID":
        # Auto-confirm any seat reservation awaiting this VietQR deposit
        if hasattr(runtime, "reservations") and runtime.reservations is not None:
            try:
                confirmed_res = runtime.reservations.on_payment_intent_settled(intent.id)
                if confirmed_res is not None:
                    res_payload = {
                        "reservation_id": confirmed_res.id,
                        "code": confirmed_res.code,
                        "machine_id": confirmed_res.machine_id,
                        "machine_code": confirmed_res.machine_code,
                        "room_type": confirmed_res.room_type,
                        "status": confirmed_res.status,
                        "expires_at": confirmed_res.expires_at.isoformat(),
                    }
                    publish_store_event(runtime.broker, confirmed_res.store_id, "reservation.updated", res_payload)
                    publish_customer_event(runtime.broker, confirmed_res.account_id, "reservation.updated", res_payload)
            except Exception:  # noqa: BLE001
                pass
        if intent.purpose == "TOP_UP":
            wallet_payload = {
                "customer_id": intent.customer_id,
                "account_id": intent.account_id,
                "amount": intent.expected_amount,
                "bonus_amount": meta.get("bonus_amount", 0),
                "balance_after": meta.get("balance_after"),
                "method": "TRANSFER",
                "vietqr_code": intent.code,
            }
            publish_store_event(runtime.broker, intent.store_id, "wallet.topped_up", wallet_payload)
            if intent.account_id:
                publish_customer_event(runtime.broker, intent.account_id, "wallet.updated", wallet_payload)
        elif intent.purpose == "POS_ORDER":
            pos_payload = {
                "order_id": intent.pos_order_id,
                "code": intent.pos_order_code,
                "machine_code": meta.get("machine_code", ""),
                "payment_method": "TRANSFER",
                "net_amount": intent.expected_amount,
                "vietqr_code": intent.code,
            }
            publish_store_event(runtime.broker, intent.store_id, "pos.order_paid", pos_payload)
            if intent.account_id:
                publish_customer_event(runtime.broker, intent.account_id, "pos.order_paid", pos_payload)


@router.get("/banks", summary="List Vietnamese NAPAS 247 banks supported for VietQR")
def list_vietqr_banks(
    _auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[dict[str, str]]:
    return runtime.vietqr.list_banks()


@router.get("/store-account", summary="Get active VietQR receiving bank configuration for a store")
def get_store_payment_account(
    store_id: int | None = Query(default=None, gt=0),
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict[str, Any]:
    if auth.actor is not None:
        target_store = store_id or auth.actor.store_id
        if auth.actor.role != Role.DIRECTOR and target_store != auth.actor.store_id:
            perms = permissions_for(auth.actor.role)
            if Permission.MANAGE_STORES not in perms:
                target_store = auth.actor.store_id
    else:
        target_store = store_id or 1
    acc = runtime.vietqr.get_store_account(target_store)
    return serialize_store_account(acc, store_id=target_store, demo_mode=runtime.demo)


@router.put("/store-account", summary="Configure or update a store's VietQR receiving bank account")
def save_store_payment_account(
    payload: SaveStorePaymentAccountRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict[str, Any]:
    acc = runtime.vietqr.upsert_store_account(
        actor,
        payload.store_id,
        bank_bin=payload.bank_bin,
        account_number=payload.account_number,
        account_holder=payload.account_holder,
        transfer_prefix=payload.transfer_prefix,
        is_active=payload.is_active,
    )
    record_security_audit(runtime, actor, "VIETQR_BANK_ACCOUNT_UPDATE", acc.store_id)
    return serialize_store_account(acc, store_id=acc.store_id, demo_mode=runtime.demo)


@router.post("/intents", status_code=201, summary="Create a dynamic NAPAS VietQR payment intent")
def create_payment_intent(
    payload: CreatePaymentIntentRequest,
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict[str, Any]:
    if auth.actor is not None:
        actor = auth.actor
        perms = permissions_for(actor.role)
        if payload.purpose == "TOP_UP":
            if Permission.OPERATE_WALLET not in perms:
                raise PermissionDeniedError("Bạn không có quyền tạo mã VietQR nạp ví hội viên")
            if payload.customer_id is None or payload.amount is None:
                raise ValidationError("Vui lòng chọn hội viên và nhập số tiền nạp")
            customer = runtime.services.customers.get_customer(payload.customer_id)
            intent = runtime.vietqr.create_topup_intent(
                store_id=actor.store_id,
                customer_id=customer.id,
                account_id=customer.account.id,
                customer_name=customer.full_name,
                amount=payload.amount,
                created_by_employee_id=actor.employee_id,
                ttl_minutes=payload.ttl_minutes,
            )
            return serialize_payment_intent(intent, demo_mode=runtime.demo)

        # POS_ORDER
        if Permission.POS_COLLECT_PAYMENT not in perms:
            raise PermissionDeniedError("Bạn không có quyền tạo mã VietQR thu tiền POS")
        if payload.pos_order_id is None:
            raise ValidationError("Thiếu mã đơn hàng POS")
        intent = runtime.vietqr.create_pos_order_intent(
            actor=actor,
            order_id=payload.pos_order_id,
            ttl_minutes=payload.ttl_minutes,
        )
        return serialize_payment_intent(intent, demo_mode=runtime.demo)

    # Customer self-service TOP_UP from Customer Gaming Portal
    assert auth.customer is not None
    if payload.purpose != "TOP_UP":
        raise PermissionDeniedError("Hội viên chỉ có thể tạo mã VietQR nạp ví cho chính mình")
    if payload.amount is None:
        raise ValidationError("Vui lòng nhập số tiền nạp từ 10.000 VND")

    target_store = payload.store_id or 1
    intent = runtime.vietqr.create_topup_intent(
        store_id=target_store,
        customer_id=auth.customer.customer_id,
        account_id=auth.customer.account_id,
        customer_name=auth.customer.full_name,
        amount=payload.amount,
        created_by_employee_id=None,
        ttl_minutes=payload.ttl_minutes,
    )
    return serialize_payment_intent(intent, demo_mode=runtime.demo)


_STAFF_PAYMENT_PERMS = frozenset(
    {Permission.OPERATE_WALLET, Permission.POS_COLLECT_PAYMENT, Permission.VIEW_REVENUE}
)


def _require_staff_intent_access(actor: EmployeeSession, intent: PaymentIntentRecord) -> None:
    perms = permissions_for(actor.role)
    if not (perms & _STAFF_PAYMENT_PERMS):
        raise PermissionDeniedError("Vai trò của bạn không có quyền xem giao dịch VietQR")
    if actor.role != Role.DIRECTOR and actor.store_id != intent.store_id:
        raise PermissionDeniedError("Giao dịch VietQR không thuộc cơ sở của bạn")


@router.get("/intents", summary="List recent VietQR payment intents for current store or customer")
def list_payment_intents(
    limit: int = Query(default=25, ge=1, le=100),
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[dict[str, Any]]:
    if auth.actor is not None:
        perms = permissions_for(auth.actor.role)
        if not (perms & _STAFF_PAYMENT_PERMS):
            raise PermissionDeniedError("Bạn không có quyền xem danh sách giao dịch VietQR")
        items = runtime.vietqr.list_intents(store_id=auth.actor.store_id, limit=limit)
    else:
        assert auth.customer is not None
        items = runtime.vietqr.list_intents(account_id=auth.customer.account_id, limit=limit)
    return [serialize_payment_intent(it, demo_mode=runtime.demo) for it in items]


@router.get("/intents/{intent_id}", summary="Get current status & QR data of a VietQR payment intent")
def get_payment_intent(
    intent_id: int,
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict[str, Any]:
    intent = runtime.vietqr.get_intent(intent_id)
    if auth.actor is not None:
        _require_staff_intent_access(auth.actor, intent)
    else:
        assert auth.customer is not None
        if intent.account_id != auth.customer.account_id:
            raise PermissionDeniedError("Bạn không có quyền xem giao dịch VietQR này")
    return serialize_payment_intent(intent, demo_mode=runtime.demo)


@router.post(
    "/intents/{intent_id}/confirm-manual",
    summary="Cashier manual confirmation fallback after visually verifying bank transfer",
)
def confirm_payment_intent_manual(
    intent_id: int,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict[str, Any]:
    intent, meta = runtime.vietqr.confirm_manual(intent_id, actor=actor)
    publish_vietqr_events(runtime, intent, meta)
    return json_safe(
        {
            "intent": serialize_payment_intent(intent, demo_mode=runtime.demo),
            "settlement": meta,
        }
    )


@router.post("/intents/{intent_id}/cancel", summary="Cancel a pending VietQR payment intent")
def cancel_payment_intent(
    intent_id: int,
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict[str, Any]:
    intent = runtime.vietqr.cancel_intent(
        intent_id,
        actor=auth.actor,
        customer_account_id=auth.customer.account_id if auth.customer else None,
    )
    publish_vietqr_events(runtime, intent)
    return serialize_payment_intent(intent, demo_mode=runtime.demo)


@router.post(
    "/intents/{intent_id}/simulate-webhook",
    summary="Demo-only bank webhook simulator (disabled in production MySQL mode)",
)
def simulate_vietqr_webhook(
    intent_id: int,
    payload: SimulateWebhookRequest = Body(default_factory=SimulateWebhookRequest),
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict[str, Any]:
    if not runtime.demo:
        raise PermissionDeniedError("Giả lập ngân hàng báo có chỉ được bật trong chế độ DEMO")
    # Ensure caller can actually access this intent
    intent = runtime.vietqr.get_intent(intent_id)
    if auth.actor is not None:
        _require_staff_intent_access(auth.actor, intent)
    else:
        assert auth.customer is not None
        if intent.account_id != auth.customer.account_id:
            raise PermissionDeniedError("Bạn không có quyền thao tác giao dịch VietQR này")

    result = runtime.vietqr.simulate_demo_webhook(
        intent_id,
        amount=payload.amount,
        external_tx_id=payload.external_tx_id,
    )
    if result.intent is not None and result.outcome in ("SETTLED", "UNDERPAID"):
        publish_vietqr_events(runtime, result.intent, result.settlement_meta)
    return json_safe(
        {
            "ok": True,
            "outcome": result.outcome,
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

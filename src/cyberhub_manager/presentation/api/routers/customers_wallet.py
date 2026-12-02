"""Customer accounts, profile lifecycle, and prepaid wallet operations REST v1 router."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from cyberhub_manager.application.events import publish_customer_event, publish_store_event
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import CustomerStatus, PaymentMethod
from cyberhub_manager.domain.policies import Permission, can, chain_director
from cyberhub_manager.presentation.api.dependencies import get_runtime, require_permission
from cyberhub_manager.presentation.api.routers._serializers import (
    customer_entity_to_dto,
    customer_summary_to_dto,
    json_safe,
    record_security_audit,
    require_service,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    CreateCustomerRequest,
    CustomerDTO,
    CustomerPhoneRevealDTO,
    RegisterCustomerCounterEmailRequest,
    SetCustomerStatusRequest,
    TopUpPreviewRequest,
    TopUpQuoteDTO,
    TopUpRequest,
    TopUpResultDTO,
    TransactionDTO,
    UpdateCustomerRequest,
)

router = APIRouter(prefix="/api/v1", tags=["customers-wallet"])


def _can_see_full_customer_phone(actor: EmployeeSession) -> bool:
    return (
        chain_director(actor.role)
        or can(actor.role, Permission.LOCK_CUSTOMERS)
        or can(actor.role, Permission.MANAGE_STORES)
    )


@router.get("/customers", response_model=list[CustomerDTO], summary="Search customers")
def list_customers(
    q: str = Query(default="", max_length=100),
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[CustomerDTO]:
    keyword = q.strip()
    items = runtime.services.customers.search_customers(keyword)
    full_access = _can_see_full_customer_phone(actor)
    return [
        customer_summary_to_dto(
            c,
            mask_phone=not (full_access or (keyword and keyword == str(c.phone))),
        )
        for c in items
    ]


@router.post(
    "/customers/{customer_id}/reveal-phone",
    response_model=CustomerPhoneRevealDTO,
    summary="Reveal a customer's full phone number with mandatory audit log",
)
def reveal_customer_phone(
    customer_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CustomerPhoneRevealDTO:
    customer = runtime.services.customers.get_customer(customer_id)
    record_security_audit(runtime, actor, "CUSTOMER_PHONE_REVEAL", customer.id)
    return CustomerPhoneRevealDTO(customer_id=customer.id, phone=customer.phone)


@router.post(
    "/customers",
    response_model=CustomerDTO,
    status_code=201,
    summary="Create a new customer and prepaid wallet account",
)
def create_customer(
    payload: CreateCustomerRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.CREATE_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CustomerDTO:
    created = runtime.services.customers.create_customer(
        payload.full_name, payload.phone, payload.username, payload.password
    )
    dto = customer_entity_to_dto(created)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "customer.updated",
        {"customer_id": dto.customer_id, "customer_code": dto.customer_code, "action": "CREATED"},
    )
    return dto


@router.post(
    "/customers/register-email",
    response_model=dict,
    status_code=201,
    summary="Register customer at counter with outbox email activation link (MySQL + SMTP)",
)
def register_customer_at_counter_email(
    payload: RegisterCustomerCounterEmailRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.CREATE_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.customer_email, "Đăng ký hội viên kèm Email kích hoạt")
    created = svc.register_at_counter(payload.full_name, payload.phone, payload.email, payload.username)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "customer.updated",
        {"customer_id": created["customer_id"], "action": "COUNTER_EMAIL_REGISTERED"},
    )
    return json_safe(created)


@router.patch(
    "/customers/{customer_id}",
    response_model=CustomerDTO,
    summary="Update customer profile name and phone",
)
def update_customer(
    customer_id: int,
    payload: UpdateCustomerRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.EDIT_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CustomerDTO:
    target_phone = payload.phone
    if "*" in target_phone:
        existing = runtime.services.customers.get_customer(customer_id)
        target_phone = existing.phone
    updated = runtime.services.customers.update_customer(
        customer_id, payload.full_name, target_phone
    )
    record_security_audit(runtime, actor, "CUSTOMER_UPDATE", updated.id)
    dto = customer_entity_to_dto(updated, mask_phone=not _can_see_full_customer_phone(actor))
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "customer.updated",
        {"customer_id": dto.customer_id, "customer_code": dto.customer_code, "action": "UPDATED"},
    )
    return dto


@router.post(
    "/customers/{customer_id}/status",
    response_model=CustomerDTO,
    summary="Lock or unlock customer account (ACTIVE / INACTIVE)",
)
def set_customer_status(
    customer_id: int,
    payload: SetCustomerStatusRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.LOCK_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CustomerDTO:
    updated = runtime.services.customers.set_customer_status(
        customer_id, CustomerStatus(payload.status), actor
    )
    record_security_audit(runtime, actor, "CUSTOMER_STATUS_CHANGE", updated.id)
    dto = customer_entity_to_dto(updated)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "customer.updated",
        {"customer_id": dto.customer_id, "status": dto.customer_status, "action": "STATUS_CHANGED"},
    )
    return dto


@router.get("/customers/{customer_id}/transactions", response_model=list[TransactionDTO], summary="Customer wallet history")
def customer_transactions(
    customer_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_CUSTOMERS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[TransactionDTO]:
    history = runtime.services.wallet.get_history(customer_id)
    return [TransactionDTO.model_validate(tx) for tx in history]


@router.post("/customers/{customer_id}/topup-preview", response_model=TopUpQuoteDTO, summary="Quote top-up promotion bonus")
def preview_top_up(
    customer_id: int,
    payload: TopUpPreviewRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE_WALLET)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TopUpQuoteDTO:
    quote = runtime.services.wallet.preview_top_up(customer_id, payload.amount, actor.employee_id)
    promo = getattr(quote, "promotion", None)
    return TopUpQuoteDTO(
        amount=quote.amount,
        bonus_amount=quote.bonus_amount,
        total_credit=quote.amount + quote.bonus_amount,
        promotion_code=promo.code if promo else None,
        promotion_name=promo.name if promo else None,
    )


@router.post("/customers/{customer_id}/topup", response_model=TopUpResultDTO, summary="Top up customer prepaid wallet")
def top_up_customer(
    customer_id: int,
    payload: TopUpRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.OPERATE_WALLET)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TopUpResultDTO:
    result = runtime.services.wallet.top_up(
        customer_id, payload.amount, PaymentMethod(payload.method), actor.employee_id
    )
    dto = TopUpResultDTO.model_validate(result)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "wallet.topped_up",
        {
            "customer_id": dto.customer_id,
            "account_id": dto.account_id,
            "amount": payload.amount,
            "bonus_amount": dto.bonus_amount,
            "balance_after": dto.balance_after,
        },
    )
    publish_customer_event(
        runtime.broker,
        dto.account_id,
        "wallet.updated",
        {"balance": dto.balance_after, "bonus_balance": dto.bonus_balance_after},
    )
    return dto

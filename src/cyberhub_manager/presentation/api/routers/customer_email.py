"""Public Customer Email Activation & Password Recovery REST v1 router."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status

from cyberhub_manager.domain.exceptions import ValidationError
from cyberhub_manager.presentation.api.dependencies import get_runtime, resolve_client_ip
from cyberhub_manager.presentation.api.routers._serializers import json_safe, require_service
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    CustomerEmailAddressRequest,
    CustomerEmailTokenPasswordRequest,
)

router = APIRouter(prefix="/api/v1/customer-email", tags=["customer-email"])


def _enforce_email_rate_limit(runtime: ApiRuntime, request: Request, action: str) -> None:
    if not runtime.settings.rate_limit_enabled:
        return
    ip = resolve_client_ip(request, runtime)
    decision = runtime.rate_limiter.check(
        f"email:{action}:{ip}",
        limit=10,
        window_seconds=600,
    )
    if not decision.allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "code": "RATE_LIMITED",
                "message": "Bạn thao tác quá nhiều lần. Vui lòng thử lại sau ít phút.",
            },
            headers={"Retry-After": str(decision.retry_after_seconds)},
        )


@router.post("/activate", response_model=dict, summary="Activate counter-registered customer account via email token")
def activate_customer_email(
    payload: CustomerEmailTokenPasswordRequest,
    request: Request,
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    _enforce_email_rate_limit(runtime, request, "activate")
    if payload.password != payload.confirmation:
        raise ValidationError(field_errors={"confirmation": "Mật khẩu xác nhận không khớp"})
    svc = require_service(runtime.services.customer_email, "Xác thực Email hội viên")
    return json_safe(svc.activate(payload.token, payload.password))


@router.post("/request-reset", response_model=dict, summary="Request customer password reset email (enumeration-safe)")
def request_customer_reset(
    payload: CustomerEmailAddressRequest,
    request: Request,
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    _enforce_email_rate_limit(runtime, request, "request_reset")
    svc = require_service(runtime.services.customer_email, "Khôi phục mật khẩu qua Email")
    return json_safe(svc.request_reset(payload.email))


@router.post("/resend", response_model=dict, summary="Resend customer account activation email (enumeration-safe)")
def resend_customer_activation(
    payload: CustomerEmailAddressRequest,
    request: Request,
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    _enforce_email_rate_limit(runtime, request, "resend")
    svc = require_service(runtime.services.customer_email, "Gửi lại Email kích hoạt")
    return json_safe(svc.resend_activation(payload.email))


@router.post("/reset", response_model=dict, summary="Complete customer password reset with one-time email token")
def reset_customer_password(
    payload: CustomerEmailTokenPasswordRequest,
    request: Request,
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    _enforce_email_rate_limit(runtime, request, "reset")
    if payload.password != payload.confirmation:
        raise ValidationError(field_errors={"confirmation": "Mật khẩu xác nhận không khớp"})
    svc = require_service(runtime.services.customer_email, "Đặt lại mật khẩu hội viên")
    return json_safe(svc.reset_password(payload.token, payload.password))

"""Dual-Mode Authentication routes (Web HttpOnly Cookie + CSRF, Mobile Bearer JWT)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.exceptions import AuthenticationError, ValidationError
from cyberhub_manager.domain.policies import CustomerSession, permissions_for
from cyberhub_manager.presentation.api.dependencies import (
    REFRESH_COOKIE,
    AuthContext,
    clear_auth_cookies,
    ensure_csrf_cookie,
    get_runtime,
    optional_auth_context,
    require_employee,
    set_auth_cookies,
    verify_csrf_if_cookie,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    AuthTokenResponse,
    ChangeEmployeePasswordRequest,
    CustomerSessionDTO,
    EmployeeSessionDTO,
    LoginRequest,
    LogoutResponse,
    RefreshRequest,
    RegisterCustomerRequest,
    SelfEmployeeProfileDTO,
    SessionStateResponse,
    UpdateSelfEmployeeProfileRequest,
)

VN_TZ = timezone(timedelta(hours=7))

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _vn_today():
    return datetime.now(VN_TZ).date()


def _to_employee_dto(actor: EmployeeSession) -> EmployeeSessionDTO:
    return EmployeeSessionDTO(
        employee_id=actor.employee_id,
        employee_code=actor.employee_code,
        full_name=actor.full_name,
        username=actor.username,
        role=str(actor.role),
        store_id=actor.store_id,
        store_name=actor.store_name,
        auth_version=actor.auth_version,
        credential_update_required=actor.credential_update_required,
    )


def _to_customer_dto(customer: CustomerSession) -> CustomerSessionDTO:
    return CustomerSessionDTO(
        customer_id=customer.customer_id,
        account_id=customer.account_id,
        username=customer.username,
        full_name=customer.full_name,
        auth_version=customer.auth_version,
    )


def _enforce_rate_limit(
    runtime: ApiRuntime,
    *,
    key: str,
    limit: int,
    window_seconds: int,
    message: str,
) -> None:
    if not runtime.settings.rate_limit_enabled:
        return
    decision = runtime.rate_limiter.check(key, limit=limit, window_seconds=window_seconds)
    if not decision.allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"code": "RATE_LIMITED", "message": message},
            headers={"Retry-After": str(decision.retry_after_seconds)},
        )


@router.get("/session", response_model=SessionStateResponse, summary="Inspect active session & CSRF token")
def get_session_state(
    request: Request,
    response: Response,
    auth: AuthContext = Depends(optional_auth_context),
    runtime: ApiRuntime = Depends(get_runtime),
) -> SessionStateResponse:
    csrf = ensure_csrf_cookie(request, response, runtime)
    perms = sorted(str(p) for p in permissions_for(auth.actor.role)) if auth.actor else []
    return SessionStateResponse(
        actor=_to_employee_dto(auth.actor) if auth.actor else None,
        customer=_to_customer_dto(auth.customer) if auth.customer else None,
        permissions=perms,
        csrf_token=csrf,
        mode=runtime.settings.mode,  # type: ignore[arg-type]
        rbac_policy=runtime.settings.rbac_policy,  # type: ignore[arg-type]
        email_verification_enabled=runtime.settings.email_verification_enabled,
        today=_vn_today(),
    )


@router.post("/login", response_model=AuthTokenResponse, summary="Sign in (Web Cookie or Mobile Bearer JWT)")
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    runtime: ApiRuntime = Depends(get_runtime),
) -> AuthTokenResponse:
    ip = _client_ip(request)
    username_key = payload.username.strip().lower()
    _enforce_rate_limit(
        runtime,
        key=f"login:ip:{ip}",
        limit=runtime.settings.login_rate_limit_attempts,
        window_seconds=runtime.settings.login_rate_limit_window_seconds,
        message="Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau ít phút.",
    )
    _enforce_rate_limit(
        runtime,
        key=f"login:user:{payload.kind}:{username_key}",
        limit=runtime.settings.login_rate_limit_attempts,
        window_seconds=runtime.settings.login_rate_limit_window_seconds,
        message="Tài khoản thử đăng nhập quá nhiều lần. Vui lòng thử lại sau ít phút.",
    )

    device_label = payload.device_label or request.headers.get("User-Agent", "")[:120]
    csrf = secrets.token_urlsafe(32)

    if payload.kind == "customer":
        customer = runtime.services.portal.login(payload.username, payload.password)
        pair = runtime.auth_sessions.issue_for_customer(
            customer,
            client_type=payload.client_type,
            device_label=device_label,
        )
        runtime.rate_limiter.reset(f"login:ip:{ip}")
        runtime.rate_limiter.reset(f"login:user:customer:{username_key}")
        if payload.client_type == "WEB":
            set_auth_cookies(
                response,
                access_token=pair.access_token,
                refresh_token=pair.refresh_token,
                csrf_token=csrf,
                runtime=runtime,
            )
        return AuthTokenResponse(
            customer=_to_customer_dto(customer),
            permissions=[],
            csrf_token=csrf if payload.client_type == "WEB" else None,
            access_token=pair.access_token if payload.client_type == "MOBILE" else None,
            refresh_token=pair.refresh_token if payload.client_type == "MOBILE" else None,
            expires_in_seconds=pair.expires_in_seconds,
            mode=runtime.settings.mode,  # type: ignore[arg-type]
            rbac_policy=runtime.settings.rbac_policy,  # type: ignore[arg-type]
            today=_vn_today(),
        )

    actor = runtime.services.auth.login(payload.username, payload.password)
    pair = runtime.auth_sessions.issue_for_employee(
        actor,
        client_type=payload.client_type,
        device_label=device_label,
    )
    runtime.rate_limiter.reset(f"login:ip:{ip}")
    runtime.rate_limiter.reset(f"login:user:staff:{username_key}")
    if payload.client_type == "WEB":
        set_auth_cookies(
            response,
            access_token=pair.access_token,
            refresh_token=pair.refresh_token,
            csrf_token=csrf,
            runtime=runtime,
        )
    return AuthTokenResponse(
        actor=_to_employee_dto(actor),
        permissions=sorted(str(p) for p in permissions_for(actor.role)),
        csrf_token=csrf if payload.client_type == "WEB" else None,
        access_token=pair.access_token if payload.client_type == "MOBILE" else None,
        refresh_token=pair.refresh_token if payload.client_type == "MOBILE" else None,
        expires_in_seconds=pair.expires_in_seconds,
        mode=runtime.settings.mode,  # type: ignore[arg-type]
        rbac_policy=runtime.settings.rbac_policy,  # type: ignore[arg-type]
        today=_vn_today(),
    )


@router.post(
    "/register",
    response_model=AuthTokenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Public customer self-registration (rate limited)",
)
def register_customer(
    payload: RegisterCustomerRequest,
    request: Request,
    response: Response,
    runtime: ApiRuntime = Depends(get_runtime),
) -> AuthTokenResponse:
    ip = _client_ip(request)
    _enforce_rate_limit(
        runtime,
        key=f"register:ip:{ip}",
        limit=runtime.settings.register_rate_limit_attempts,
        window_seconds=runtime.settings.register_rate_limit_window_seconds,
        message="Đăng ký quá nhiều lần từ địa chỉ này. Vui lòng thử lại sau.",
    )
    if payload.password != payload.confirmation:
        raise ValidationError(field_errors={"confirmation": "Xác nhận mật khẩu không khớp"})

    runtime.services.customers.register_customer(
        payload.full_name, payload.phone, payload.username, payload.password
    )
    customer = runtime.services.portal.login(payload.username, payload.password)
    device_label = payload.device_label or request.headers.get("User-Agent", "")[:120]
    pair = runtime.auth_sessions.issue_for_customer(
        customer,
        client_type=payload.client_type,
        device_label=device_label,
    )
    csrf = secrets.token_urlsafe(32)
    if payload.client_type == "WEB":
        set_auth_cookies(
            response,
            access_token=pair.access_token,
            refresh_token=pair.refresh_token,
            csrf_token=csrf,
            runtime=runtime,
        )
    return AuthTokenResponse(
        customer=_to_customer_dto(customer),
        permissions=[],
        csrf_token=csrf if payload.client_type == "WEB" else None,
        access_token=pair.access_token if payload.client_type == "MOBILE" else None,
        refresh_token=pair.refresh_token if payload.client_type == "MOBILE" else None,
        expires_in_seconds=pair.expires_in_seconds,
        mode=runtime.settings.mode,  # type: ignore[arg-type]
        rbac_policy=runtime.settings.rbac_policy,  # type: ignore[arg-type]
        today=_vn_today(),
    )


@router.post("/refresh", response_model=AuthTokenResponse, summary="Rotate refresh token & issue new access token")
def refresh_tokens(
    payload: RefreshRequest,
    request: Request,
    response: Response,
    runtime: ApiRuntime = Depends(get_runtime),
) -> AuthTokenResponse:
    cookie_refresh = request.cookies.get(REFRESH_COOKIE)
    using_cookie = payload.refresh_token is None and cookie_refresh is not None
    raw_token = cookie_refresh if using_cookie else payload.refresh_token
    if using_cookie:
        verify_csrf_if_cookie(request, "cookie")
    if not raw_token:
        raise AuthenticationError("Thiếu refresh token. Vui lòng đăng nhập lại.")

    device_label = payload.device_label or request.headers.get("User-Agent", "")[:120]
    rotated = runtime.auth_sessions.rotate_refresh(raw_token, device_label=device_label)
    csrf = secrets.token_urlsafe(32)

    if rotated.principal_type == "EMPLOYEE":
        actor = runtime.resolve_employee(rotated.principal_id, rotated.auth_version, None)
        if actor is None:
            runtime.auth_sessions.revoke_refresh(rotated.new_refresh_token)
            raise AuthenticationError("Tài khoản đã thay đổi quyền hoặc bị khóa. Vui lòng đăng nhập lại.")
        access_token, expires_in, _ = runtime.auth_sessions.issue_access_for_employee(
            actor, client_type=rotated.client_type
        )
        if rotated.client_type == "WEB":
            set_auth_cookies(
                response,
                access_token=access_token,
                refresh_token=rotated.new_refresh_token,
                csrf_token=csrf,
                runtime=runtime,
            )
        return AuthTokenResponse(
            actor=_to_employee_dto(actor),
            permissions=sorted(str(p) for p in permissions_for(actor.role)),
            csrf_token=csrf if rotated.client_type == "WEB" else None,
            access_token=access_token if rotated.client_type == "MOBILE" else None,
            refresh_token=rotated.new_refresh_token if rotated.client_type == "MOBILE" else None,
            expires_in_seconds=expires_in,
            mode=runtime.settings.mode,  # type: ignore[arg-type]
            rbac_policy=runtime.settings.rbac_policy,  # type: ignore[arg-type]
            today=_vn_today(),
        )

    # CUSTOMER refresh
    customer = runtime.services.portal.resolve_account(
        rotated.principal_id, rotated.auth_version
    )
    if customer is None:
        runtime.auth_sessions.revoke_refresh(rotated.new_refresh_token)
        raise AuthenticationError("Tài khoản khách hàng đã bị khóa hoặc thay đổi mật khẩu.")
    access_token, expires_in, _ = runtime.auth_sessions.issue_access_for_customer(
        customer, client_type=rotated.client_type
    )
    if rotated.client_type == "WEB":
        set_auth_cookies(
            response,
            access_token=access_token,
            refresh_token=rotated.new_refresh_token,
            csrf_token=csrf,
            runtime=runtime,
        )
    return AuthTokenResponse(
        customer=_to_customer_dto(customer),
        permissions=[],
        csrf_token=csrf if rotated.client_type == "WEB" else None,
        access_token=access_token if rotated.client_type == "MOBILE" else None,
        refresh_token=rotated.new_refresh_token if rotated.client_type == "MOBILE" else None,
        expires_in_seconds=expires_in,
        mode=runtime.settings.mode,  # type: ignore[arg-type]
        rbac_policy=runtime.settings.rbac_policy,  # type: ignore[arg-type]
        today=_vn_today(),
    )


@router.post("/logout", response_model=LogoutResponse, summary="Revoke refresh session and clear cookies")
def logout(
    payload: RefreshRequest | None = None,
    request: Request = None,  # type: ignore[assignment]
    response: Response = None,  # type: ignore[assignment]
    auth: AuthContext = Depends(optional_auth_context),
    runtime: ApiRuntime = Depends(get_runtime),
) -> LogoutResponse:
    if auth.auth_scheme == "cookie":
        verify_csrf_if_cookie(request, "cookie")
    raw_refresh = (payload.refresh_token if payload else None) or request.cookies.get(REFRESH_COOKIE)
    runtime.auth_sessions.revoke_refresh(raw_refresh)
    new_csrf = clear_auth_cookies(response, runtime)
    return LogoutResponse(logged_out=True, csrf_token=new_csrf)


@router.post("/password", response_model=AuthTokenResponse, summary="Change current employee password")
def change_employee_password(
    payload: ChangeEmployeePasswordRequest,
    request: Request,
    response: Response,
    actor: EmployeeSession = Depends(require_employee),
    auth: AuthContext = Depends(optional_auth_context),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AuthTokenResponse:
    if payload.new_password != payload.confirm_password:
        raise ValidationError(field_errors={"confirm_password": "Mật khẩu xác nhận không khớp"})
    updated = runtime.services.auth.change_password(
        actor, payload.current_password, payload.new_password
    )
    runtime.auth_sessions.revoke_all("EMPLOYEE", updated.employee_id)
    device_label = request.headers.get("User-Agent", "")[:120]
    pair = runtime.auth_sessions.issue_for_employee(
        updated, client_type=auth.client_type, device_label=device_label
    )
    csrf = secrets.token_urlsafe(32)
    if auth.client_type == "WEB":
        set_auth_cookies(
            response,
            access_token=pair.access_token,
            refresh_token=pair.refresh_token,
            csrf_token=csrf,
            runtime=runtime,
        )
    return AuthTokenResponse(
        actor=_to_employee_dto(updated),
        permissions=sorted(str(p) for p in permissions_for(updated.role)),
        csrf_token=csrf if auth.client_type == "WEB" else None,
        access_token=pair.access_token if auth.client_type == "MOBILE" else None,
        refresh_token=pair.refresh_token if auth.client_type == "MOBILE" else None,
        expires_in_seconds=pair.expires_in_seconds,
        mode=runtime.settings.mode,  # type: ignore[arg-type]
        rbac_policy=runtime.settings.rbac_policy,  # type: ignore[arg-type]
        today=_vn_today(),
    )


@router.get(
    "/me/profile",
    response_model=SelfEmployeeProfileDTO,
    summary="View current employee's own HR profile (self-service, without internal HR notes)",
)
def get_my_employee_profile(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> SelfEmployeeProfileDTO:
    data = runtime.services.management.get_own_profile(actor)
    return SelfEmployeeProfileDTO.model_validate(data)


@router.patch(
    "/me/profile",
    response_model=SelfEmployeeProfileDTO,
    summary="Self-update current employee's personal contact & emergency contact details",
)
def update_my_employee_profile(
    payload: UpdateSelfEmployeeProfileRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> SelfEmployeeProfileDTO:
    data = runtime.services.management.update_own_profile(actor, payload.model_dump())
    return SelfEmployeeProfileDTO.model_validate(data)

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
    enforce_backoffice_ip_allowlist,
    ensure_csrf_cookie,
    get_runtime,
    optional_auth_context,
    require_any_authenticated,
    require_employee,
    resolve_client_ip,
    set_auth_cookies,
    verify_csrf_if_cookie,
)
from cyberhub_manager.presentation.api.routers._serializers import record_security_audit
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    ActiveSessionDeviceDTO,
    AuthTokenResponse,
    ChangeEmployeePasswordRequest,
    CustomerSessionDTO,
    EmployeeSessionDTO,
    LoginRequest,
    LogoutResponse,
    RefreshRequest,
    RegisterCustomerRequest,
    RevokeSessionsResponse,
    SelfEmployeeProfileDTO,
    SessionStateResponse,
    TwoFactorCodeRequest,
    TwoFactorDisableRequest,
    TwoFactorSetupDTO,
    TwoFactorSetupRequest,
    TwoFactorStatusDTO,
    UpdateSelfEmployeeProfileRequest,
)

VN_TZ = timezone(timedelta(hours=7))

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _client_ip(request: Request, runtime: ApiRuntime) -> str:
    return resolve_client_ip(request, runtime)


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
    client_ip: str | None = None,
) -> None:
    if not runtime.settings.rate_limit_enabled:
        return
    decision = runtime.rate_limiter.check(key, limit=limit, window_seconds=window_seconds)
    if not decision.allowed:
        if key.startswith("login:"):
            runtime.security_alerts.emit(
                code="LOGIN_BRUTE_FORCE_BLOCKED",
                client_ip=client_ip,
                details={"bucket": key, "retry_after_seconds": decision.retry_after_seconds},
            )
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
    ip = _client_ip(request, runtime)
    username_key = payload.username.strip().lower()
    _enforce_rate_limit(
        runtime,
        key=f"login:ip:{ip}",
        limit=runtime.settings.login_rate_limit_attempts,
        window_seconds=runtime.settings.login_rate_limit_window_seconds,
        message="Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau ít phút.",
        client_ip=ip,
    )
    _enforce_rate_limit(
        runtime,
        key=f"login:user:{payload.kind}:{username_key}",
        limit=runtime.settings.login_rate_limit_attempts,
        window_seconds=runtime.settings.login_rate_limit_window_seconds,
        message="Tài khoản thử đăng nhập quá nhiều lần. Vui lòng thử lại sau ít phút.",
        client_ip=ip,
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

    enforce_backoffice_ip_allowlist(request, runtime)
    actor = runtime.services.auth.login(payload.username, payload.password)
    used_recovery = runtime.security_p2.verify_employee_login_2fa(actor, payload.totp_code)
    if used_recovery:
        record_security_audit(runtime, actor, "EMPLOYEE_2FA_RECOVERY_CODE_USED", actor.employee_id)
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
    ip = _client_ip(request, runtime)
    _enforce_rate_limit(
        runtime,
        key=f"register:ip:{ip}",
        limit=runtime.settings.register_rate_limit_attempts,
        window_seconds=runtime.settings.register_rate_limit_window_seconds,
        message="Đăng ký quá nhiều lần từ địa chỉ này. Vui lòng thử lại sau.",
    )
    if not payload.privacy_consent:
        raise ValidationError(
            field_errors={
                "privacy_consent": "Vui lòng đồng ý với Chính sách Bảo mật & Nghị định 13/2023/NĐ-CP để tạo tài khoản."
            }
        )
    if payload.password != payload.confirmation:
        raise ValidationError(field_errors={"confirmation": "Xác nhận mật khẩu không khớp"})

    created_customer = runtime.services.customers.register_customer(
        payload.full_name, payload.phone, payload.username, payload.password
    )
    runtime.security_p2.record_customer_consent(created_customer.id)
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
        enforce_backoffice_ip_allowlist(request, runtime, actor=actor)
        access_token, expires_in, _ = runtime.auth_sessions.issue_access_for_employee(
            actor, client_type=rotated.client_type, session_id=rotated.token_family_id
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
        customer, client_type=rotated.client_type, session_id=rotated.token_family_id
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
    if auth.session_id:
        if auth.actor is not None:
            runtime.auth_sessions.revoke_session("EMPLOYEE", auth.actor.employee_id, auth.session_id)
        elif auth.customer is not None:
            runtime.auth_sessions.revoke_session("CUSTOMER", auth.customer.account_id, auth.session_id)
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


# ---------------------------------------------------------------------------
# Active Login Sessions & Device Management (Both Staff & Customers)
# ---------------------------------------------------------------------------
@router.get(
    "/sessions",
    response_model=list[ActiveSessionDeviceDTO],
    summary="List active login sessions & devices for the current employee or customer",
)
def list_active_sessions(
    request: Request,
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[ActiveSessionDeviceDTO]:
    current_refresh = request.cookies.get(REFRESH_COOKIE)
    if auth.actor is not None:
        items = runtime.auth_sessions.list_active_sessions(
            "EMPLOYEE",
            auth.actor.employee_id,
            current_refresh_token=current_refresh,
            current_session_id=auth.session_id,
        )
    else:
        assert auth.customer is not None
        items = runtime.auth_sessions.list_active_sessions(
            "CUSTOMER",
            auth.customer.account_id,
            current_refresh_token=current_refresh,
            current_session_id=auth.session_id,
        )
    return [ActiveSessionDeviceDTO.model_validate(item) for item in items]


@router.delete(
    "/sessions/{session_id}",
    response_model=RevokeSessionsResponse,
    summary="Revoke a single device login session owned by the current principal",
)
def revoke_single_session(
    session_id: str,
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> RevokeSessionsResponse:
    if auth.actor is not None:
        ok = runtime.auth_sessions.revoke_session("EMPLOYEE", auth.actor.employee_id, session_id)
    else:
        assert auth.customer is not None
        ok = runtime.auth_sessions.revoke_session("CUSTOMER", auth.customer.account_id, session_id)
    return RevokeSessionsResponse(revoked_count=1 if ok else 0)


@router.post(
    "/sessions/revoke-others",
    response_model=RevokeSessionsResponse,
    summary="Sign out all other devices/sessions except the current active browser session",
)
def revoke_other_sessions(
    request: Request,
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> RevokeSessionsResponse:
    current_refresh = request.cookies.get(REFRESH_COOKIE)
    if auth.actor is not None:
        revoked = runtime.auth_sessions.revoke_other_sessions(
            "EMPLOYEE",
            auth.actor.employee_id,
            current_refresh_token=current_refresh,
            current_session_id=auth.session_id,
        )
        record_security_audit(runtime, auth.actor, "AUTH_REVOKE_OTHER_SESSIONS", auth.actor.employee_id)
    else:
        assert auth.customer is not None
        revoked = runtime.auth_sessions.revoke_other_sessions(
            "CUSTOMER",
            auth.customer.account_id,
            current_refresh_token=current_refresh,
            current_session_id=auth.session_id,
        )
    return RevokeSessionsResponse(revoked_count=revoked)


# ---------------------------------------------------------------------------
# Employee 2FA (RFC 6238 TOTP for ADMIN / DIRECTOR / MANAGER)
# ---------------------------------------------------------------------------
@router.get("/2fa/status", response_model=TwoFactorStatusDTO, summary="Inspect 2FA status for current employee")
def get_2fa_status(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TwoFactorStatusDTO:
    return TwoFactorStatusDTO.model_validate(
        runtime.security_p2.get_2fa_status(
            actor, require_privileged_2fa=runtime.settings.require_privileged_2fa
        )
    )


@router.post("/2fa/setup", response_model=TwoFactorSetupDTO, summary="Start TOTP 2FA enrollment and generate QR")
def setup_2fa(
    payload: TwoFactorSetupRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TwoFactorSetupDTO:
    return TwoFactorSetupDTO.model_validate(
        runtime.security_p2.begin_2fa_setup(actor, payload.current_password)
    )


@router.post("/2fa/enable", response_model=TwoFactorStatusDTO, summary="Verify 6-digit OTP and activate 2FA")
def enable_2fa(
    payload: TwoFactorCodeRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TwoFactorStatusDTO:
    res = runtime.security_p2.enable_2fa(actor, payload.code)
    record_security_audit(runtime, actor, "EMPLOYEE_2FA_ENABLED", actor.employee_id)
    return TwoFactorStatusDTO.model_validate(res)


@router.post("/2fa/disable", response_model=TwoFactorStatusDTO, summary="Verify password + OTP and disable 2FA")
def disable_2fa(
    payload: TwoFactorDisableRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TwoFactorStatusDTO:
    res = runtime.security_p2.disable_2fa(actor, payload.current_password, payload.code)
    record_security_audit(runtime, actor, "EMPLOYEE_2FA_DISABLED", actor.employee_id)
    return TwoFactorStatusDTO.model_validate(res)

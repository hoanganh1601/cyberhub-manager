"""FastAPI Dual-Auth dependencies (Web HttpOnly Cookie + CSRF, Mobile Bearer JWT)."""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass
from hmac import compare_digest
import ipaddress
import re
import secrets

import anyio
from fastapi import Depends, Request, Response

from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import Role
from cyberhub_manager.domain.exceptions import AuthenticationError, PermissionDeniedError
from cyberhub_manager.domain.policies import CustomerSession, Permission, can
from cyberhub_manager.presentation.api.runtime import (
    ApiRuntime,
    reset_current_actor,
    reset_current_customer,
    set_current_actor,
    set_current_customer,
)

ACCESS_COOKIE = "cyberhub_access"
REFRESH_COOKIE = "cyberhub_refresh"
CSRF_COOKIE = "cyberhub_csrf"
CSRF_HEADER = "X-CSRF-Token"

_SEPARATED_ADMIN_ALLOWED: tuple[tuple[str, str], ...] = (
    ("GET", r"^/api/v1/auth/session$"),
    ("POST", r"^/api/v1/auth/logout$"),
    ("POST", r"^/api/v1/auth/refresh$"),
    ("POST", r"^/api/v1/auth/password$"),
    ("GET", r"^/api/v1/auth/me/profile$"),
    ("PATCH", r"^/api/v1/auth/me/profile$"),
    ("GET", r"^/api/v1/auth/sessions$"),
    ("DELETE", r"^/api/v1/auth/sessions/[A-Za-z0-9-]+$"),
    ("POST", r"^/api/v1/auth/sessions/revoke-others$"),
    ("GET", r"^/api/v1/auth/2fa/status$"),
    ("POST", r"^/api/v1/auth/2fa/setup$"),
    ("POST", r"^/api/v1/auth/2fa/enable$"),
    ("POST", r"^/api/v1/auth/2fa/disable$"),
    ("GET", r"^/api/v1/stores$"),
    ("GET", r"^/api/v1/events/stream$"),
    ("GET", r"^/api/v1/backoffice/employees$"),
    ("GET", r"^/api/v1/backoffice/employees/suggest-credentials$"),
    ("POST", r"^/api/v1/backoffice/employees$"),
    ("PATCH", r"^/api/v1/backoffice/employees/\d+$"),
    ("POST", r"^/api/v1/backoffice/employees/\d+/reset-password$"),
    ("POST", r"^/api/v1/backoffice/employees/\d+/reset-2fa$"),
    ("GET", r"^/api/v1/backoffice/employees/\d+/store-assignments$"),
    ("POST", r"^/api/v1/backoffice/employees/\d+/store-assignments$"),
    ("GET", r"^/api/v1/backoffice/employee-profiles$"),
    ("GET", r"^/api/v1/backoffice/audit-logs$"),
    ("GET", r"^/api/v1/backoffice/assistant/context$"),
    ("POST", r"^/api/v1/backoffice/assistant/chat$"),
    ("POST", r"^/api/v1/backoffice/assistant/feedback$"),
    ("GET", r"^/api/v1/backoffice/assistant/feedback/summary$"),
)


def _ip_in_trusted_proxies(ip_str: str, trusted: tuple[str, ...]) -> bool:
    if not trusted or not ip_str:
        return False
    try:
        addr = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    for entry in trusted:
        if entry == "*":
            return True
        try:
            if "/" in entry:
                if addr in ipaddress.ip_network(entry, strict=False):
                    return True
            elif addr == ipaddress.ip_address(entry):
                return True
        except ValueError:
            continue
    return False


def resolve_client_ip(request: Request, runtime: ApiRuntime) -> str:
    """Resolve real client IP safely, honoring X-Forwarded-For ONLY from explicitly trusted proxies."""
    peer = (request.client.host if request.client else "").strip() or "unknown"
    trusted = runtime.settings.trusted_proxies
    if not trusted or not _ip_in_trusted_proxies(peer, trusted):
        return peer
    xff = request.headers.get("X-Forwarded-For", "")
    if not xff:
        return peer
    hops = [part.strip() for part in xff.split(",") if part.strip()]
    # Walk right-to-left (closest proxy first) and return the first hop outside trusted proxies.
    for hop in reversed(hops):
        if not _ip_in_trusted_proxies(hop, trusted):
            return hop
    return hops[0] if hops else peer


@dataclass(frozen=True, slots=True)
class AuthContext:
    actor: EmployeeSession | None
    customer: CustomerSession | None
    auth_scheme: str | None  # "cookie" | "bearer" | None
    client_type: str  # "WEB" | "MOBILE"
    session_id: str | None = None


def get_runtime(request: Request) -> ApiRuntime:
    return request.app.state.runtime


def ensure_csrf_cookie(request: Request, response: Response, runtime: ApiRuntime) -> str:
    token = request.cookies.get(CSRF_COOKIE)
    if not token or len(token) < 24:
        token = secrets.token_urlsafe(32)
        response.set_cookie(
            key=CSRF_COOKIE,
            value=token,
            httponly=False,  # Readable by JS to mirror in X-CSRF-Token header (Double Submit)
            samesite="lax",
            secure=runtime.settings.cookie_secure,
            path="/",
            max_age=runtime.settings.refresh_ttl_days * 86400,
        )
    return token


def set_auth_cookies(
    response: Response,
    *,
    access_token: str,
    refresh_token: str,
    csrf_token: str,
    runtime: ApiRuntime,
) -> None:
    secure = runtime.settings.cookie_secure
    response.set_cookie(
        key=ACCESS_COOKIE,
        value=access_token,
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/",
        max_age=runtime.settings.access_ttl_minutes * 60,
    )
    response.set_cookie(
        key=REFRESH_COOKIE,
        value=refresh_token,
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/api/v1/auth",
        max_age=runtime.settings.refresh_ttl_days * 86400,
    )
    response.set_cookie(
        key=CSRF_COOKIE,
        value=csrf_token,
        httponly=False,
        samesite="lax",
        secure=secure,
        path="/",
        max_age=runtime.settings.refresh_ttl_days * 86400,
    )


def clear_auth_cookies(response: Response, runtime: ApiRuntime) -> str:
    new_csrf = secrets.token_urlsafe(32)
    response.delete_cookie(ACCESS_COOKIE, path="/")
    response.delete_cookie(REFRESH_COOKIE, path="/api/v1/auth")
    response.set_cookie(
        key=CSRF_COOKIE,
        value=new_csrf,
        httponly=False,
        samesite="lax",
        secure=runtime.settings.cookie_secure,
        path="/",
        max_age=runtime.settings.refresh_ttl_days * 86400,
    )
    return new_csrf


def _extract_token(request: Request) -> tuple[str | None, str | None]:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
        if token:
            return token, "bearer"
    cookie_token = request.cookies.get(ACCESS_COOKIE)
    if cookie_token:
        return cookie_token, "cookie"
    return None, None


def verify_csrf_if_cookie(request: Request, auth_scheme: str | None) -> None:
    """Enforce double-submit CSRF verification for cookie-based mutations."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    if auth_scheme == "bearer":
        return  # Bearer tokens are explicitly attached by JS/Mobile, not sent ambiently.
    cookie_csrf = request.cookies.get(CSRF_COOKIE, "")
    header_csrf = request.headers.get(CSRF_HEADER, "")
    if not cookie_csrf or not header_csrf or not compare_digest(cookie_csrf, header_csrf):
        raise PermissionDeniedError("Phiên thao tác không hợp lệ (CSRF). Vui lòng tải lại trang.")


async def optional_auth_context(
    request: Request,
    runtime: ApiRuntime = Depends(get_runtime),
) -> AsyncIterator[AuthContext]:
    token, scheme = _extract_token(request)
    actor: EmployeeSession | None = None
    customer: CustomerSession | None = None
    client_type = "MOBILE" if scheme == "bearer" else "WEB"
    session_id: str | None = None

    if token:
        claims = runtime.auth_sessions.verify_access(token)
        if claims is not None:
            session_active = await anyio.to_thread.run_sync(
                runtime.auth_sessions.is_session_active,
                claims.principal_type,
                claims.principal_id,
                claims.session_id,
            )
            if session_active:
                client_type = claims.client_type
                session_id = claims.session_id
                if claims.principal_type == "EMPLOYEE":
                    actor = await anyio.to_thread.run_sync(
                        runtime.resolve_employee,
                        claims.principal_id,
                        claims.auth_version,
                        claims.store_id,
                    )
                elif claims.principal_type == "CUSTOMER" and claims.customer_id is not None:
                    customer = await anyio.to_thread.run_sync(
                        runtime.resolve_customer,
                        claims.customer_id,
                        claims.principal_id,
                        claims.auth_version,
                    )

    actor_tok = set_current_actor(actor)
    customer_tok = set_current_customer(customer)
    try:
        yield AuthContext(
            actor=actor,
            customer=customer,
            auth_scheme=scheme,
            client_type=client_type,
            session_id=session_id,
        )
    finally:
        reset_current_actor(actor_tok)
        reset_current_customer(customer_tok)


_TWO_FACTOR_ENROLLMENT_ALLOWLIST: frozenset[str] = frozenset(
    {
        "/api/v1/auth/session",
        "/api/v1/auth/logout",
        "/api/v1/auth/refresh",
        "/api/v1/auth/password",
        "/api/v1/auth/me/profile",
        "/api/v1/auth/2fa/status",
        "/api/v1/auth/2fa/setup",
        "/api/v1/auth/2fa/enable",
    }
)


def enforce_backoffice_ip_allowlist(
    request: Request,
    runtime: ApiRuntime,
    *,
    actor: EmployeeSession | None = None,
) -> None:
    """Zero-Trust Backoffice IP/VPN Allowlist check (allows public customer portal, restricts staff/admin)."""
    allowed_cidrs = runtime.settings.backoffice_allowed_ips
    if not allowed_cidrs:
        return
    if request.url.path == "/api/v1/auth/logout":
        return
    client_ip = resolve_client_ip(request, runtime)
    if _ip_in_trusted_proxies(client_ip, allowed_cidrs):
        return
    if actor is not None:
        from cyberhub_manager.presentation.api.routers._serializers import record_security_audit

        record_security_audit(runtime, actor, "BACKOFFICE_IP_BLOCKED", actor.employee_id)
    err = PermissionDeniedError(
        "Truy cập Backoffice bị từ chối: địa chỉ IP của bạn không thuộc mạng nội bộ quán (VLAN 20) hoặc VPN quản trị được cấp phép."
    )
    err.code = "BACKOFFICE_IP_DENIED"  # type: ignore[misc]
    raise err


def _enforce_employee_session_guards(
    request: Request,
    actor: EmployeeSession,
    runtime: ApiRuntime,
) -> None:
    enforce_backoffice_ip_allowlist(request, runtime, actor=actor)
    if (
        actor.credential_update_required
        and request.url.path not in ("/api/v1/auth/session", "/api/v1/auth/logout", "/api/v1/auth/password")
    ):
        raise PermissionDeniedError("Bạn phải đổi mật khẩu tạm trước khi tiếp tục.")
    if (
        runtime.settings.require_privileged_2fa
        and runtime.security_p2.role_supports_2fa(actor.role)
        and not runtime.security_p2.is_2fa_enabled(actor.employee_id)
        and request.url.path not in _TWO_FACTOR_ENROLLMENT_ALLOWLIST
    ):
        err = PermissionDeniedError(
            "Chính sách Zero-Trust yêu cầu tài khoản Quản trị/Giám đốc/Quản lý phải bật xác thực 2 lớp (2FA) trước khi thao tác hệ thống."
        )
        err.code = "TWO_FACTOR_REQUIRED"  # type: ignore[misc]
        raise err
    if runtime.settings.rbac_policy == "separated" and actor.role == Role.ADMIN:
        allowed = any(
            request.method == method and re.match(pattern, request.url.path)
            for method, pattern in _SEPARATED_ADMIN_ALLOWED
        )
        if not allowed:
            raise PermissionDeniedError()


def require_employee(
    request: Request,
    auth: AuthContext = Depends(optional_auth_context),
    runtime: ApiRuntime = Depends(get_runtime),
) -> EmployeeSession:
    if auth.actor is None:
        raise AuthenticationError("Vui lòng đăng nhập lại.")
    verify_csrf_if_cookie(request, auth.auth_scheme)
    _enforce_employee_session_guards(request, auth.actor, runtime)
    return auth.actor


def require_customer(
    request: Request,
    auth: AuthContext = Depends(optional_auth_context),
) -> CustomerSession:
    if auth.customer is None:
        raise AuthenticationError("Vui lòng đăng nhập cổng khách hàng.")
    verify_csrf_if_cookie(request, auth.auth_scheme)
    return auth.customer


def require_any_authenticated(
    request: Request,
    auth: AuthContext = Depends(optional_auth_context),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AuthContext:
    if auth.actor is None and auth.customer is None:
        raise AuthenticationError("Vui lòng đăng nhập lại.")
    verify_csrf_if_cookie(request, auth.auth_scheme)
    if auth.actor is not None:
        _enforce_employee_session_guards(request, auth.actor, runtime)
    return auth


def require_permission(permission: Permission):
    def _guard(actor: EmployeeSession = Depends(require_employee)) -> EmployeeSession:
        if not can(actor.role, permission):
            raise PermissionDeniedError()
        return actor

    return _guard


def require_any_permission(*permissions: Permission):
    def _guard(actor: EmployeeSession = Depends(require_employee)) -> EmployeeSession:
        if not any(can(actor.role, perm) for perm in permissions):
            raise PermissionDeniedError()
        return actor

    return _guard

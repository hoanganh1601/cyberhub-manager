"""FastAPI v1 application factory with security headers, CORS, and structured error mapping."""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from cyberhub_manager.domain.exceptions import ApplicationError
from cyberhub_manager.domain.policies import reset_rbac_policy_override, set_rbac_policy_override
from cyberhub_manager.presentation.api.config import load_api_settings
from cyberhub_manager.presentation.api.routers import (
    ai_assistant,
    auth,
    billing_refunds,
    customer_email,
    customer_portal,
    customers_wallet,
    floor_machines,
    health,
    organization_admin,
    pos_kitchen,
    realtime_events,
    revenue_forecasting,
    rewards_marketing_admin,
    store_logistics,
    webhooks,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime

logger = logging.getLogger(__name__)

_ERROR_STATUS_MAP = {
    "AUTH_INVALID_CREDENTIALS": 401,
    "PERMISSION_DENIED": 403,
    "NOT_FOUND": 404,
    "CONFLICT": 409,
    "SETTLEMENT_REQUIRED": 409,
    "INSUFFICIENT_BALANCE": 409,
    "SERVICE_UNAVAILABLE": 503,
    "VALIDATION_ERROR": 422,
}


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "unknown")


class _SecurityAndTracingMiddleware:
    """Pure ASGI middleware (zero buffering for SSE streams) adding request IDs, RBAC context and security headers."""

    def __init__(self, app: Any, *, rbac_policy: str = "separated") -> None:
        self.app = app
        self.rbac_policy = rbac_policy

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        req_headers = dict(scope.get("headers") or ())
        raw_req_id = req_headers.get(b"x-request-id")
        req_id = raw_req_id.decode("latin-1") if raw_req_id else uuid4().hex[:16]
        scope.setdefault("state", {})["request_id"] = req_id
        path: str = scope.get("path", "")

        async def send_with_headers(message: dict[str, Any]) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or ())
                existing = {k.lower() for k, _ in headers}
                headers.append((b"x-request-id", req_id.encode("latin-1")))
                headers.append((b"x-content-type-options", b"nosniff"))
                headers.append((b"x-frame-options", b"DENY"))
                headers.append((b"referrer-policy", b"same-origin"))
                if path.startswith("/api/") and b"cache-control" not in existing:
                    headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": headers}
            await send(message)

        policy_tok = set_rbac_policy_override(self.rbac_policy)
        try:
            await self.app(scope, receive, send_with_headers)
        finally:
            reset_rbac_policy_override(policy_tok)


def create_api_app(settings_overrides: dict[str, Any] | None = None) -> FastAPI:
    settings = load_api_settings(settings_overrides)
    runtime = ApiRuntime(settings)

    app = FastAPI(
        title="CyberHub Manager API",
        version="2.0.0-alpha.1",
        description=(
            "Production-grade REST + SSE API for CyberHub Manager (Web & Mobile-Ready). "
            "Supports Web HttpOnly Cookie + CSRF double-submit and Mobile Bearer JWT + Rotating Refresh Tokens."
        ),
        openapi_url="/api/v1/openapi.json",
        docs_url="/api/v1/docs",
        redoc_url="/api/v1/redoc",
    )
    app.state.runtime = runtime

    app.add_middleware(_SecurityAndTracingMiddleware, rbac_policy=settings.rbac_policy)
    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(settings.cors_origins),
            allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type", "X-CSRF-Token", "X-Language", "Last-Event-ID"],
            expose_headers=["X-Request-ID", "Retry-After"],
        )

    @app.exception_handler(ApplicationError)
    async def handle_application_error(request: Request, exc: ApplicationError) -> JSONResponse:
        code = _ERROR_STATUS_MAP.get(exc.code, 422)
        safe_details = {
            k: v
            for k, v in exc.details.items()
            if k in {"settlement_required", "usage_cost", "balance_before", "minimum_balance", "required_top_up"}
        }
        return JSONResponse(
            status_code=code,
            content={
                "error": {
                    "code": exc.code,
                    "message": exc.message,
                    "field_errors": dict(exc.field_errors),
                    "details": safe_details,
                    "request_id": _request_id(request),
                }
            },
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        field_errors: dict[str, str] = {}
        for err in exc.errors():
            loc = [str(part) for part in err.get("loc", ()) if part not in ("body", "query", "path")]
            key = ".".join(loc) or "request"
            field_errors[key] = str(err.get("msg", "Giá trị không hợp lệ"))
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Dữ liệu đầu vào không hợp lệ.",
                    "field_errors": field_errors,
                    "details": {},
                    "request_id": _request_id(request),
                }
            },
        )

    @app.exception_handler(HTTPException)
    async def handle_http_exception(request: Request, exc: HTTPException) -> JSONResponse:
        if isinstance(exc.detail, dict):
            code = str(exc.detail.get("code", f"HTTP_{exc.status_code}"))
            message = str(exc.detail.get("message", "Yêu cầu không hợp lệ."))
        else:
            code = f"HTTP_{exc.status_code}"
            message = str(exc.detail or "Yêu cầu không hợp lệ.")
        return JSONResponse(
            status_code=exc.status_code,
            headers=exc.headers,
            content={
                "error": {
                    "code": code,
                    "message": message,
                    "field_errors": {},
                    "details": {},
                    "request_id": _request_id(request),
                }
            },
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled FastAPI exception request_id=%s", _request_id(request))
        return JSONResponse(
            status_code=500,
            content={
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "Không thể xử lý yêu cầu. Vui lòng thử lại.",
                    "field_errors": {},
                    "details": {},
                    "request_id": _request_id(request),
                }
            },
        )

    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(customer_email.router)
    app.include_router(floor_machines.router)
    app.include_router(customers_wallet.router)
    app.include_router(billing_refunds.router)
    app.include_router(revenue_forecasting.router)
    app.include_router(pos_kitchen.router)
    app.include_router(customer_portal.router)
    app.include_router(organization_admin.router)
    app.include_router(rewards_marketing_admin.router)
    app.include_router(store_logistics.router)
    app.include_router(ai_assistant.router)
    app.include_router(realtime_events.router)
    app.include_router(webhooks.router)

    # Single-container production mode (Railway / Render): serve built React SPA if CYBERHUB_SPA_DIST is configured.
    spa_dir_env = os.getenv("CYBERHUB_SPA_DIST", "").strip()
    if spa_dir_env:
        spa_root = Path(spa_dir_env).resolve()
        index_html = spa_root / "index.html"
        if index_html.is_file():
            assets_dir = spa_root / "assets"
            if assets_dir.is_dir():
                app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="spa-assets")

            @app.get("/{full_path:path}", include_in_schema=False)
            def serve_spa(full_path: str):
                candidate = (spa_root / full_path).resolve()
                if full_path and candidate.is_file() and spa_root in candidate.parents:
                    return FileResponse(str(candidate))
                return FileResponse(str(index_html))

    return app

"""Real-time Server-Sent Events (SSE) stream scoped by store/customer and filtered by RBAC permissions."""

from __future__ import annotations

import asyncio
import json
from typing import Any, AsyncIterator

import anyio
from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import StreamingResponse

from cyberhub_manager.domain.policies import Permission, permissions_for
from cyberhub_manager.presentation.api.dependencies import (
    AuthContext,
    get_runtime,
    require_any_authenticated,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime

router = APIRouter(prefix="/api/v1/events", tags=["realtime"])

_FLOOR_PERMS = frozenset({Permission.OPERATE, Permission.VIEW_REVENUE})
_CUSTOMER_WALLET_PERMS = frozenset({Permission.VIEW_CUSTOMERS, Permission.OPERATE_WALLET})
_BILLING_PERMS = frozenset({Permission.OPERATE, Permission.EXPORT_INVOICE, Permission.VIEW_REVENUE})
_POS_KDS_PERMS = frozenset({Permission.POS_VIEW_ORDERS})
_POS_PAYMENT_PERMS = frozenset({Permission.POS_COLLECT_PAYMENT, Permission.VIEW_REVENUE})
_POS_REVERSAL_PERMS = frozenset({Permission.POS_REQUEST_REVERSAL, Permission.POS_APPROVE_REVERSAL})
_VOUCHER_PERMS = frozenset({Permission.OPERATE, Permission.POS_COLLECT_PAYMENT, Permission.MANAGE_REWARDS})
_MAINTENANCE_PERMS = frozenset({Permission.MAINTENANCE_VIEW})
_INVENTORY_PERMS = frozenset({Permission.INVENTORY_VIEW})

_ALL_REALTIME_PERMS = (
    _FLOOR_PERMS
    | _CUSTOMER_WALLET_PERMS
    | _BILLING_PERMS
    | _POS_KDS_PERMS
    | _POS_PAYMENT_PERMS
    | _POS_REVERSAL_PERMS
    | _VOUCHER_PERMS
    | _MAINTENANCE_PERMS
    | _INVENTORY_PERMS
)

_EXACT_EVENT_PERMS: dict[str, frozenset[Permission]] = {
    "session.opened": _FLOOR_PERMS,
    "session.transferred": _FLOOR_PERMS,
    "session.checked_out": _FLOOR_PERMS,
    "session.cancelled": _FLOOR_PERMS,
    "customer.updated": _CUSTOMER_WALLET_PERMS,
    "wallet.topped_up": _CUSTOMER_WALLET_PERMS,
    "wallet.updated": _CUSTOMER_WALLET_PERMS,
    "invoice.voided": _BILLING_PERMS,
    "refund.requested": _BILLING_PERMS,
    "refund.decided": _BILLING_PERMS,
    "pos.order_created": _POS_KDS_PERMS,
    "pos.order_updated": _POS_KDS_PERMS,
    "pos.menu_updated": _POS_KDS_PERMS,
    "pos.order_paid": _POS_PAYMENT_PERMS,
    "pos.reversal_requested": _POS_REVERSAL_PERMS,
    "pos.reversal_decided": _POS_REVERSAL_PERMS,
    "voucher.redeemed": _VOUCHER_PERMS,
    "payment.intent_updated": _CUSTOMER_WALLET_PERMS | _POS_PAYMENT_PERMS,
}


def staff_has_realtime_scope(perms: frozenset[Permission]) -> bool:
    """Return True if the staff role holds at least one operational realtime subscription scope."""
    return bool(perms & _ALL_REALTIME_PERMS)


def staff_can_receive_event(
    perms: frozenset[Permission],
    event: str,
    payload: dict[str, Any] | None = None,
) -> bool:
    """Fail-closed RBAC filter deciding whether a staff SSE subscriber may receive a store event."""
    if not perms:
        return False
    if event == "machine.updated":
        if perms & _FLOOR_PERMS:
            return True
        if (perms & _MAINTENANCE_PERMS) and isinstance(payload, dict) and (
            "incident_id" in payload or "incident_code" in payload
        ):
            return True
        return False
    if event.startswith("maintenance."):
        return bool(perms & _MAINTENANCE_PERMS)
    if event.startswith("inventory."):
        return bool(perms & _INVENTORY_PERMS)
    required = _EXACT_EVENT_PERMS.get(event)
    if required is None:
        return False
    return bool(perms & required)


def _is_stream_principal_still_valid(auth: AuthContext, runtime: ApiRuntime) -> bool:
    """Re-verify that an open SSE stream's principal and session family remain active and authorized."""
    if auth.actor is not None:
        if not runtime.auth_sessions.is_session_active(
            "EMPLOYEE", auth.actor.employee_id, auth.session_id
        ):
            return False
        current = runtime.resolve_employee(
            auth.actor.employee_id, auth.actor.auth_version, auth.actor.store_id
        )
        if current is None:
            return False
        if (
            current.role != auth.actor.role
            or current.store_id != auth.actor.store_id
            or current.credential_update_required
        ):
            return False
        if (
            runtime.settings.require_privileged_2fa
            and runtime.security_p2.role_supports_2fa(current.role)
            and not runtime.security_p2.is_2fa_enabled(current.employee_id)
        ):
            return False
        return True

    if auth.customer is not None:
        if not runtime.auth_sessions.is_session_active(
            "CUSTOMER", auth.customer.account_id, auth.session_id
        ):
            return False
        current_cust = runtime.resolve_customer(
            auth.customer.customer_id, auth.customer.account_id, auth.customer.auth_version
        )
        return current_cust is not None

    return False


def _revoked_sse_frame() -> str:
    payload = json.dumps(
        {
            "reason": "SESSION_REVOKED",
            "message": "Phiên đăng nhập đã bị thu hồi hoặc hết hiệu lực.",
        },
        ensure_ascii=False,
    )
    return f"event: stream.revoked\ndata: {payload}\n\n"


@router.get(
    "/stream",
    summary="Real-time SSE event stream (RBAC-filtered, supports Last-Event-ID replay & Web/Mobile auth)",
    responses={
        200: {
            "description": "Server-Sent Events stream (`text/event-stream`)",
            "content": {"text/event-stream": {}},
        }
    },
)
async def event_stream(
    request: Request,
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    auth: AuthContext = Depends(require_any_authenticated),
    runtime: ApiRuntime = Depends(get_runtime),
) -> StreamingResponse:
    staff_perms: frozenset[Permission] | None = None
    if auth.actor is not None:
        # Freeze RBAC permissions at connection open (honors active separated/legacy policy).
        staff_perms = permissions_for(auth.actor.role)
        channels: tuple[str, ...] = (
            (f"store:{auth.actor.store_id}",) if staff_has_realtime_scope(staff_perms) else ()
        )
    else:
        assert auth.customer is not None
        channels = (f"customer:{auth.customer.account_id}",)

    async def generator() -> AsyncIterator[str]:
        connected_payload = json.dumps(
            {
                "channels": list(channels),
                "mode": runtime.settings.mode,
                "scoped": staff_perms is not None,
            },
            ensure_ascii=False,
        )
        yield f"event: stream.connected\ndata: {connected_payload}\n\n"
        if not channels:
            # Separated ADMIN (credential-only) stays cleanly connected for heartbeats with zero business event access.
            while not await request.is_disconnected():
                await asyncio.sleep(runtime.settings.sse_heartbeat_seconds)
                if await request.is_disconnected():
                    break
                still_valid = await anyio.to_thread.run_sync(
                    _is_stream_principal_still_valid, auth, runtime
                )
                if not still_valid:
                    yield _revoked_sse_frame()
                    return
                yield ": ping\n\n"
            return

        async for item in runtime.broker.subscribe(
            channels,
            last_event_id=last_event_id,
            heartbeat_seconds=runtime.settings.sse_heartbeat_seconds,
        ):
            if await request.is_disconnected():
                break
            still_valid = await anyio.to_thread.run_sync(
                _is_stream_principal_still_valid, auth, runtime
            )
            if not still_valid:
                yield _revoked_sse_frame()
                return
            if item is None:
                yield ": ping\n\n"
            elif staff_perms is not None and not staff_can_receive_event(staff_perms, item.event, item.payload):
                continue
            else:
                yield item.to_sse()

    return StreamingResponse(
        generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )

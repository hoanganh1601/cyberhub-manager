"""Real-time Server-Sent Events (SSE) stream scoped by store or customer account."""

from __future__ import annotations

import json
from typing import AsyncIterator

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import StreamingResponse

from cyberhub_manager.presentation.api.dependencies import (
    AuthContext,
    get_runtime,
    require_any_authenticated,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime

router = APIRouter(prefix="/api/v1/events", tags=["realtime"])


@router.get(
    "/stream",
    summary="Real-time SSE event stream (supports Last-Event-ID replay & Web/Mobile auth)",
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
    if auth.actor is not None:
        channels = (f"store:{auth.actor.store_id}",)
    else:
        assert auth.customer is not None
        channels = (f"customer:{auth.customer.account_id}",)

    async def generator() -> AsyncIterator[str]:
        connected_payload = json.dumps(
            {"channels": list(channels), "mode": runtime.settings.mode},
            ensure_ascii=False,
        )
        yield f"event: stream.connected\ndata: {connected_payload}\n\n"
        async for item in runtime.broker.subscribe(
            channels,
            last_event_id=last_event_id,
            heartbeat_seconds=runtime.settings.sse_heartbeat_seconds,
        ):
            if await request.is_disconnected():
                break
            if item is None:
                yield ": ping\n\n"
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

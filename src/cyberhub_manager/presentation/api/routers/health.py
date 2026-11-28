"""Liveness and readiness probes for container orchestrators and reverse proxies."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response, status

from cyberhub_manager.presentation.api.dependencies import get_runtime
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import HealthLiveResponse, HealthReadyResponse

router = APIRouter(tags=["health"])


@router.get("/healthz/live", response_model=HealthLiveResponse, summary="Liveness probe")
def health_live(runtime: ApiRuntime = Depends(get_runtime)) -> HealthLiveResponse:
    return HealthLiveResponse(mode=runtime.settings.mode)  # type: ignore[arg-type]


@router.get("/healthz/ready", response_model=HealthReadyResponse, summary="Readiness probe")
def health_ready(
    response: Response,
    runtime: ApiRuntime = Depends(get_runtime),
) -> HealthReadyResponse:
    db_ok = runtime.check_database_ready()
    if not db_ok:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return HealthReadyResponse(
        status="ready" if db_ok else "degraded",
        mode=runtime.settings.mode,  # type: ignore[arg-type]
        rbac_policy=runtime.settings.rbac_policy,  # type: ignore[arg-type]
        redis_configured=bool(runtime.settings.redis_url),
        database_ok=db_ok,
    )

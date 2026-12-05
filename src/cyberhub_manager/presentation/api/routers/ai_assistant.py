"""Gemini AI Executive Assistant REST v1 router (RBAC-scoped telemetry, zero PII)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status

from cyberhub_manager.application.services.ai_assistant_service import AiAssistantService
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import Role
from cyberhub_manager.domain.exceptions import PermissionDeniedError
from cyberhub_manager.domain.policies import separated_rbac
from cyberhub_manager.presentation.api.dependencies import get_runtime, require_employee
from cyberhub_manager.presentation.api.routers._serializers import record_security_audit
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import AssistantChatRequest, AssistantChatResponse

router = APIRouter(prefix="/api/v1/backoffice", tags=["ai-assistant"])
_assistant = AiAssistantService()


def _require_operational_assistant_actor(actor: EmployeeSession) -> None:
    if separated_rbac() and actor.role == Role.ADMIN:
        raise PermissionDeniedError(
            "Tài khoản ADMIN (chế độ tách quyền bảo mật) chỉ quản lý tài khoản & phân quyền, không truy cập Trợ lý vận hành."
        )


@router.get("/assistant/context", response_model=dict, summary="Live role-scoped operational telemetry context for AI Assistant")
def assistant_context(
    days: int = Query(default=30),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    _require_operational_assistant_actor(actor)
    return _assistant.collect_context(actor, services=runtime.services, days=days)


@router.post("/assistant/chat", response_model=AssistantChatResponse, summary="Ask Gemini AI Assistant grounded in live store metrics")
def assistant_chat(
    payload: AssistantChatRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AssistantChatResponse:
    _require_operational_assistant_actor(actor)
    if runtime.settings.rate_limit_enabled:
        decision = runtime.rate_limiter.check(
            f"ai:chat:emp:{actor.employee_id}",
            limit=runtime.settings.ai_chat_rate_limit_attempts,
            window_seconds=runtime.settings.ai_chat_rate_limit_window_seconds,
        )
        if not decision.allowed:
            record_security_audit(
                runtime,
                actor,
                "AI_ASSISTANT_RATE_LIMITED",
                actor.store_id,
                details={"retry_after_seconds": decision.retry_after_seconds},
            )
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "code": "AI_RATE_LIMITED",
                    "message": "Bạn đã đạt giới hạn tần suất hỏi Trợ lý Gemini AI. Vui lòng thử lại sau ít phút.",
                },
                headers={"Retry-After": str(decision.retry_after_seconds)},
            )
    res = _assistant.ask(
        actor,
        question=payload.question,
        mode=payload.mode,
        days=payload.days,
        services=runtime.services,
    )
    return AssistantChatResponse.model_validate(res)

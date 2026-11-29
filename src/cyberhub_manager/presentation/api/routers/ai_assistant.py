"""Gemini AI Executive Assistant REST v1 router (RBAC-scoped telemetry, zero PII)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from cyberhub_manager.application.services.ai_assistant_service import AiAssistantService
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.presentation.api.dependencies import get_runtime, require_employee
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import AssistantChatRequest, AssistantChatResponse

router = APIRouter(prefix="/api/v1/backoffice", tags=["ai-assistant"])
_assistant = AiAssistantService()


@router.get("/assistant/context", response_model=dict, summary="Live role-scoped operational telemetry context for AI Assistant")
def assistant_context(
    days: int = Query(default=30),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    return _assistant.collect_context(actor, services=runtime.services, days=days)


@router.post("/assistant/chat", response_model=AssistantChatResponse, summary="Ask Gemini AI Assistant grounded in live store metrics")
def assistant_chat(
    payload: AssistantChatRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AssistantChatResponse:
    res = _assistant.ask(
        actor,
        question=payload.question,
        mode=payload.mode,
        days=payload.days,
        services=runtime.services,
    )
    return AssistantChatResponse.model_validate(res)

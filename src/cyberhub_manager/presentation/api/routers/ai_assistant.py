"""Gemini AI Executive & Customer Portal Assistant REST v1 router (RBAC-scoped, Hybrid RRF, zero PII)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status

from cyberhub_manager.application.services.ai_assistant_service import AiAssistantService
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import Role
from cyberhub_manager.domain.exceptions import PermissionDeniedError
from cyberhub_manager.domain.policies import CustomerSession, separated_rbac
from cyberhub_manager.presentation.api.dependencies import get_runtime, require_customer, require_employee
from cyberhub_manager.presentation.api.routers._serializers import record_security_audit
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    AssistantChatRequest,
    AssistantChatResponse,
    AssistantFeedbackRequest,
    AssistantFeedbackResponse,
    AssistantFeedbackSummaryResponse,
    PortalAssistantChatRequest,
)

router = APIRouter(prefix="/api/v1/backoffice", tags=["ai-assistant"])
portal_router = APIRouter(prefix="/api/v1/portal", tags=["ai-assistant"])
_assistant = AiAssistantService()


def _enforce_admin_knowledge_only(actor: EmployeeSession, *, mode: str) -> None:
    if separated_rbac() and actor.role == Role.ADMIN and mode != "knowledge":
        raise PermissionDeniedError(
            "Tài khoản ADMIN (chế độ tách quyền bảo mật) chỉ được dùng Trợ lý ở chế độ tri thức quản trị (knowledge), không truy cập phân tích doanh thu."
        )


@router.get("/assistant/context", response_model=dict, summary="Live role-scoped operational telemetry context for AI Assistant")
def assistant_context(
    days: int = Query(default=30),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    # Under separated RBAC, ADMIN receives a zero-telemetry knowledge-only context.
    return _assistant.collect_context(actor, services=runtime.services, days=days)


@router.post("/assistant/chat", response_model=AssistantChatResponse, summary="Ask Gemini AI Assistant grounded in live store metrics or approved KB")
def assistant_chat(
    payload: AssistantChatRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AssistantChatResponse:
    _enforce_admin_knowledge_only(actor, mode=payload.mode)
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
        history=payload.history,
    )
    return AssistantChatResponse.model_validate(res)


@router.post(
    "/assistant/feedback",
    response_model=AssistantFeedbackResponse,
    summary="Submit zero-PII thumbs-up/thumbs-down feedback for an AI Assistant answer",
)
def assistant_feedback(
    payload: AssistantFeedbackRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AssistantFeedbackResponse:
    result = _assistant.record_feedback(
        helpful=payload.helpful,
        chunk_ids=payload.chunk_ids,
        top_score=payload.top_score,
        provider=payload.provider,
        mode=payload.mode,
        audience=str(actor.role),
    )
    record_security_audit(
        runtime,
        actor,
        "AI_ASSISTANT_FEEDBACK",
        actor.store_id,
        details={
            "helpful": payload.helpful,
            "chunk_ids": payload.chunk_ids[:10],
            "top_score": payload.top_score,
            "provider": payload.provider,
            "mode": payload.mode,
        },
    )
    return AssistantFeedbackResponse.model_validate(result)


@router.get(
    "/assistant/feedback/summary",
    response_model=AssistantFeedbackSummaryResponse,
    summary="Zero-PII feedback telemetry summary for knowledge-base optimization",
)
def assistant_feedback_summary(
    actor: EmployeeSession = Depends(require_employee),
) -> AssistantFeedbackSummaryResponse:
    if actor.role not in (Role.ADMIN, Role.MANAGER, Role.DIRECTOR):
        raise PermissionDeniedError("Chỉ ADMIN, MANAGER hoặc DIRECTOR mới được xem thống kê đánh giá Trợ lý AI.")
    return AssistantFeedbackSummaryResponse.model_validate(_assistant.feedback_summary())


@portal_router.post(
    "/assistant/chat",
    response_model=AssistantChatResponse,
    summary="Customer Portal AI Assistant (strictly CUSTOMER KB audience, multi-turn, zero PII)",
)
def portal_assistant_chat(
    payload: PortalAssistantChatRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AssistantChatResponse:
    if runtime.settings.rate_limit_enabled:
        decision = runtime.rate_limiter.check(
            f"ai:chat:cust:{customer.customer_id}",
            limit=runtime.settings.portal_ai_chat_rate_limit_attempts,
            window_seconds=runtime.settings.portal_ai_chat_rate_limit_window_seconds,
        )
        if not decision.allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "code": "PORTAL_AI_RATE_LIMITED",
                    "message": "Bạn đã đạt giới hạn tần suất hỏi Trợ lý AI. Vui lòng thử lại sau ít phút.",
                },
                headers={"Retry-After": str(decision.retry_after_seconds)},
            )
    res = _assistant.ask_customer(
        customer.customer_id,
        question=payload.question,
        history=payload.history,
    )
    return AssistantChatResponse.model_validate(res)


@portal_router.post(
    "/assistant/feedback",
    response_model=AssistantFeedbackResponse,
    summary="Submit zero-PII thumbs-up/thumbs-down feedback from Customer Portal AI widget",
)
def portal_assistant_feedback(
    payload: AssistantFeedbackRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AssistantFeedbackResponse:
    if runtime.settings.rate_limit_enabled:
        decision = runtime.rate_limiter.check(
            f"ai:feedback:cust:{customer.customer_id}",
            limit=30,
            window_seconds=600,
        )
        if not decision.allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "code": "PORTAL_AI_FEEDBACK_RATE_LIMITED",
                    "message": "Bạn gửi đánh giá quá nhanh. Vui lòng thử lại sau ít phút.",
                },
                headers={"Retry-After": str(decision.retry_after_seconds)},
            )
    result = _assistant.record_feedback(
        helpful=payload.helpful,
        chunk_ids=payload.chunk_ids,
        top_score=payload.top_score,
        provider=payload.provider,
        mode="knowledge",
        audience="CUSTOMER",
    )
    return AssistantFeedbackResponse.model_validate(result)

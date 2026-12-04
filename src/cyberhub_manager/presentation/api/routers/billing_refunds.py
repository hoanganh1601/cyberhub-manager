"""Invoices, receipt exports, voiding, and Maker-Checker refund workflow REST v1 router."""

from __future__ import annotations

import csv
from datetime import date, datetime, timezone
from io import StringIO

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from cyberhub_manager.application.events import publish_store_event
from cyberhub_manager.application.services.invoice_export import invoice_csv, invoice_html
from cyberhub_manager.domain.dtos import EmployeeSession, InvoiceFilters
from cyberhub_manager.domain.enums import InvoiceStatus, RefundMethod, RefundStatus
from cyberhub_manager.domain.exceptions import PermissionDeniedError, ValidationError
from cyberhub_manager.domain.policies import Permission, can
from cyberhub_manager.presentation.api.dependencies import (
    get_runtime,
    require_employee,
    require_permission,
)
from cyberhub_manager.presentation.api.routers._serializers import (
    record_security_audit,
    safe_csv_cell,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    CreateRefundRequest,
    DecideRefundRequest,
    InvoiceDetailDTO,
    InvoiceRefundDTO,
    InvoiceSummaryDTO,
)

router = APIRouter(prefix="/api/v1", tags=["billing-refunds"])


def _require_invoice_read(actor: EmployeeSession) -> None:
    if not (
        can(actor.role, Permission.OPERATE)
        or can(actor.role, Permission.EXPORT_INVOICE)
        or can(actor.role, Permission.VIEW_REVENUE)
    ):
        raise PermissionDeniedError()


@router.get("/invoices", response_model=list[InvoiceSummaryDTO], summary="List store invoices")
def list_invoices(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    keyword: str = Query(default="", max_length=100),
    status_filter: str | None = Query(default=None, alias="status"),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[InvoiceSummaryDTO]:
    _require_invoice_read(actor)
    status_enum = InvoiceStatus(status_filter) if status_filter in ("PAID", "VOID") else None
    filters = InvoiceFilters(
        date_from=date_from,
        date_to=date_to,
        keyword=keyword.strip(),
        status=status_enum,
    )
    items = runtime.services.reports.list_invoices(actor.store_id, filters)
    return [InvoiceSummaryDTO.model_validate(inv) for inv in items]


@router.get("/invoices/export-csv", summary="Export filtered store invoices as CSV")
def export_invoices_csv(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    keyword: str = Query(default="", max_length=100),
    status_filter: str | None = Query(default=None, alias="status"),
    actor: EmployeeSession = Depends(require_permission(Permission.EXPORT_INVOICE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> Response:
    if runtime.settings.rate_limit_enabled:
        decision = runtime.rate_limiter.check(
            f"dlp:invoice_export:emp:{actor.employee_id}",
            limit=runtime.settings.invoice_export_rate_limit_attempts,
            window_seconds=runtime.settings.invoice_export_rate_limit_window_seconds,
        )
        if not decision.allowed:
            record_security_audit(runtime, actor, "INVOICE_EXPORT_RATE_LIMITED", actor.store_id)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "code": "DLP_EXPORT_LIMIT",
                    "message": "Bạn đã đạt giới hạn xuất file hóa đơn CSV trong khoảng thời gian cho phép.",
                },
                headers={"Retry-After": str(decision.retry_after_seconds)},
            )
    status_enum = InvoiceStatus(status_filter) if status_filter in ("PAID", "VOID") else None
    filters = InvoiceFilters(
        date_from=date_from,
        date_to=date_to,
        keyword=keyword.strip(),
        status=status_enum,
    )
    items = runtime.services.reports.list_invoices(actor.store_id, filters)
    out = StringIO(newline="")
    writer = csv.writer(out)
    writer.writerow(
        [
            "invoice_code",
            "store_name",
            "customer_name",
            "employee_name",
            "status",
            "usage_cost_vnd",
            "bonus_used_vnd",
            "settlement_vnd",
            "total_amount_vnd",
            "created_at",
        ]
    )
    for inv in items:
        writer.writerow(
            [
                safe_csv_cell(inv.invoice_code),
                safe_csv_cell(inv.store_name),
                safe_csv_cell(inv.customer_name),
                safe_csv_cell(inv.employee_name),
                str(inv.status),
                inv.usage_cost,
                inv.bonus_used,
                inv.settlement_amount,
                inv.total_amount,
                inv.created_at.isoformat(),
            ]
        )
    record_security_audit(runtime, actor, "INVOICE_EXPORT_CSV", actor.store_id)
    exported_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    return Response(
        content="\ufeff" + out.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="cyberhub_invoices.csv"',
            "X-CyberHub-Exported-By": f"employee#{actor.employee_id}",
            "X-CyberHub-Exported-At": exported_at,
        },
    )


@router.get("/invoices/{invoice_id}", response_model=InvoiceDetailDTO, summary="Get invoice detail")
def get_invoice(
    invoice_id: int,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> InvoiceDetailDTO:
    _require_invoice_read(actor)
    detail = runtime.services.reports.get_invoice(invoice_id)
    if detail.invoice.store_id != actor.store_id:
        raise PermissionDeniedError()
    return InvoiceDetailDTO.model_validate(detail)


@router.get("/invoices/{invoice_id}/export", summary="Export single invoice receipt as printable HTML or CSV")
def export_single_invoice(
    invoice_id: int,
    export_format: str = Query(default="html", alias="format"),
    language: str = Query(default="vi"),
    actor: EmployeeSession = Depends(require_permission(Permission.EXPORT_INVOICE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> Response:
    if export_format not in ("html", "csv"):
        raise ValidationError(field_errors={"format": "Chỉ hỗ trợ định dạng html hoặc csv"})
    detail = runtime.services.reports.get_invoice(invoice_id)
    if detail.invoice.store_id != actor.store_id:
        raise PermissionDeniedError()
    code = detail.invoice.invoice_code
    if export_format == "csv":
        return Response(
            content=invoice_csv(detail),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{code}.csv"'},
        )
    return Response(
        content=invoice_html(detail, language="en" if language == "en" else "vi"),
        media_type="text/html; charset=utf-8",
        headers={"Content-Disposition": f'inline; filename="{code}.html"'},
    )


@router.post("/invoices/{invoice_id}/void", response_model=InvoiceDetailDTO, summary="Void a paid invoice (business manager only)")
def void_invoice(
    invoice_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_REVENUE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> InvoiceDetailDTO:
    voided = runtime.services.reports.void_invoice(invoice_id, actor)
    dto = InvoiceDetailDTO.model_validate(voided)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "invoice.voided",
        {
            "invoice_id": dto.invoice.invoice_id,
            "invoice_code": dto.invoice.invoice_code,
        },
    )
    return dto


@router.get("/refunds", response_model=list[InvoiceRefundDTO], summary="List Maker-Checker invoice refund requests")
def list_refunds(
    status_filter: str | None = Query(default=None, alias="status"),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[InvoiceRefundDTO]:
    status_enum = (
        RefundStatus(status_filter)
        if status_filter in ("PENDING", "APPROVED", "REJECTED")
        else None
    )
    items = runtime.services.refunds.list_refunds(actor, status=status_enum)
    return [InvoiceRefundDTO.model_validate(item) for item in items]


@router.post(
    "/invoices/{invoice_id}/refunds",
    response_model=InvoiceRefundDTO,
    status_code=201,
    summary="Submit a Maker-Checker refund request for a PAID invoice",
)
def request_invoice_refund(
    invoice_id: int,
    payload: CreateRefundRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> InvoiceRefundDTO:
    created = runtime.services.refunds.request_refund(
        invoice_id,
        payload.amount,
        RefundMethod(payload.refund_method),
        payload.reason,
        actor,
    )
    dto = InvoiceRefundDTO.model_validate(created)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "refund.requested",
        {
            "refund_id": dto.refund_id,
            "refund_code": dto.refund_code,
            "invoice_code": dto.invoice_code,
            "amount": dto.amount,
        },
    )
    return dto


@router.post(
    "/refunds/{refund_id}/decide",
    response_model=InvoiceRefundDTO,
    summary="Approve or reject a pending invoice refund (Checker must differ from Maker)",
)
def decide_invoice_refund(
    refund_id: int,
    payload: DecideRefundRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> InvoiceRefundDTO:
    decided = runtime.services.refunds.decide_refund(
        refund_id,
        approve=payload.approve,
        decision_note=payload.decision_note,
        actor=actor,
    )
    dto = InvoiceRefundDTO.model_validate(decided)
    publish_store_event(
        runtime.broker,
        actor.store_id,
        "refund.decided",
        {
            "refund_id": dto.refund_id,
            "refund_code": dto.refund_code,
            "invoice_code": dto.invoice_code,
            "status": dto.status,
            "amount": dto.amount,
        },
    )
    if dto.status == "APPROVED":
        publish_store_event(
            runtime.broker,
            actor.store_id,
            "invoice.voided",
            {"invoice_id": dto.invoice_id, "invoice_code": dto.invoice_code},
        )
    return dto

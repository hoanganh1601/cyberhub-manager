"""Combined daily revenue reporting and ML demand/revenue forecasting REST v1 router."""

from __future__ import annotations

from datetime import date, timedelta
import os
from pathlib import Path

from fastapi import APIRouter, Depends, Query

from cyberhub_manager.application.services.forecasting.dashboard import ForecastDashboardService
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.exceptions import NotFoundError, ValidationError
from cyberhub_manager.domain.policies import Permission
from cyberhub_manager.presentation.api.dependencies import get_runtime, require_permission
from cyberhub_manager.presentation.api.routers._serializers import vn_today
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    DailyRevenueDTO,
    ForecastingDashboardResponse,
    PeakHourMetricDTO,
    RevenueResponse,
    TopMachineMetricDTO,
    TopMenuItemMetricDTO,
)

router = APIRouter(prefix="/api/v1", tags=["revenue-forecasting"])


@router.get("/revenue", response_model=RevenueResponse, summary="Combined daily machine + POS revenue with period comparison")
def daily_revenue(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_REVENUE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> RevenueResponse:
    end = date_to or vn_today()
    start = date_from or (end - timedelta(days=29))
    if start > end or (end - start).days > 3660:
        raise ValidationError(field_errors={"date_to": "Chọn khoảng ngày hợp lệ, tối đa 10 năm"})

    machine_days = runtime.services.reports.daily_revenue(actor.store_id, start, end)
    pos_data: dict = {"days": [], "top_items": []}
    if getattr(runtime.services, "menu", None) is not None and hasattr(runtime.services.menu, "paid_revenue"):
        try:
            pos_data = runtime.services.menu.paid_revenue(actor, start, end)
        except Exception:  # noqa: BLE001
            pos_data = {"days": [], "top_items": []}

    by_day: dict[date, dict] = {
        d.date: {
            "date": d.date,
            "invoice_count": d.invoice_count,
            "machine_revenue": d.revenue,
            "menu_order_count": 0,
            "menu_revenue": 0,
            "refund_count": 0,
            "revenue": d.revenue,
        }
        for d in machine_days
    }
    for item in pos_data.get("days", []):
        row = by_day.setdefault(
            item["date"],
            {
                "date": item["date"],
                "invoice_count": 0,
                "machine_revenue": 0,
                "menu_order_count": 0,
                "menu_revenue": 0,
                "refund_count": 0,
                "revenue": 0,
            },
        )
        row["menu_order_count"] = int(item.get("order_count", 0))
        row["menu_revenue"] = int(item.get("revenue", 0))
        row["refund_count"] = int(item.get("refund_count", 0))
        row["revenue"] += int(item.get("revenue", 0))

    combined_dtos = [DailyRevenueDTO(**by_day[k]) for k in sorted(by_day)]
    machine_total = sum(d.machine_revenue for d in combined_dtos)
    menu_total = sum(d.menu_revenue for d in combined_dtos)
    total_revenue = machine_total + menu_total

    period_days = (end - start).days + 1
    prev_end = start - timedelta(days=1)
    prev_start = prev_end - timedelta(days=period_days - 1)
    prev_machine = sum(
        d.revenue for d in runtime.services.reports.daily_revenue(actor.store_id, prev_start, prev_end)
    )
    prev_menu = 0
    if getattr(runtime.services, "menu", None) is not None and hasattr(runtime.services.menu, "paid_revenue"):
        try:
            prev_pos = runtime.services.menu.paid_revenue(actor, prev_start, prev_end)
            prev_menu = sum(int(x.get("revenue", 0)) for x in prev_pos.get("days", []))
        except Exception:  # noqa: BLE001
            prev_menu = 0
    previous_total = prev_machine + prev_menu
    change_percent = (
        None if previous_total == 0 else round((total_revenue - previous_total) * 100.0 / previous_total, 1)
    )

    top_machines: list[TopMachineMetricDTO] = []
    peak_hours: list[PeakHourMetricDTO] = []
    if (end - start).days in (6, 29, 89) and hasattr(runtime.services.reports, "assistant_analytics"):
        try:
            snap = runtime.services.reports.assistant_analytics(actor, (actor.store_id,), start, end)
            if snap.get("stores"):
                st = snap["stores"][0]
                top_machines = [TopMachineMetricDTO(**m) for m in st.get("top_machines", [])]
                peak_hours = [PeakHourMetricDTO(**h) for h in st.get("peak_hours", [])]
        except Exception:  # noqa: BLE001
            top_machines, peak_hours = [], []

    top_menu_items = [
        TopMenuItemMetricDTO(
            item_name=str(it.get("item_name") or it.get("name") or ""),
            quantity=int(it.get("quantity", 0)),
            revenue=int(it.get("revenue", 0)),
        )
        for it in pos_data.get("top_items", [])
    ]

    return RevenueResponse(
        store_id=actor.store_id,
        date_from=start,
        date_to=end,
        total_revenue=total_revenue,
        machine_revenue=machine_total,
        menu_revenue=menu_total,
        total_invoices=sum(d.invoice_count for d in combined_dtos),
        menu_order_count=sum(d.menu_order_count for d in combined_dtos),
        refund_count=sum(d.refund_count for d in combined_dtos),
        previous_total_revenue=previous_total,
        change_percent=change_percent,
        days=combined_dtos,
        top_machines=top_machines,
        peak_hours=peak_hours,
        top_menu_items=top_menu_items,
    )


@router.get(
    "/forecasting",
    response_model=ForecastingDashboardResponse,
    summary="ML revenue, customer & room-type forecasting dashboard (7 or 30 days)",
)
def forecasting_dashboard(
    days: int = Query(default=7),
    actor: EmployeeSession = Depends(require_permission(Permission.VIEW_REVENUE)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> ForecastingDashboardResponse:
    project_root = Path(__file__).resolve().parents[4]
    output_dir = Path(os.getenv("CYBERHUB_FORECAST_DIR", str(project_root / "runtime" / "forecasting")))
    svc = ForecastDashboardService(output_dir)
    try:
        data = svc.dashboard(horizon_days=days, store_id=actor.store_id)
    except NotFoundError:
        if runtime.demo:
            data = svc.demo_dashboard(horizon_days=days, store_id=actor.store_id)
        else:
            raise
    return ForecastingDashboardResponse.model_validate(data)

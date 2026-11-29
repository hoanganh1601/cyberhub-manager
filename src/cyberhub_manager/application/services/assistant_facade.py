"""Application-layer AI Assistant facade (Gemini REST when configured + grounded live telemetry engine)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import os
from typing import Any

from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import MachineStatus
from cyberhub_manager.domain.exceptions import PermissionDeniedError, ValidationError
from cyberhub_manager.domain.policies import Permission, can, chain_director
from cyberhub_manager.infrastructure.ai.gemini import DEFAULT_LLM_MODEL, GeminiTransport

VN_TZ = timezone(timedelta(hours=7))


def _vnd(value: int | float) -> str:
    return f"{int(round(value)):,}".replace(",", ".") + " ₫"


class AssistantFacadeService:
    """Role-scoped operational & executive AI assistant (no SQL, no PII, no write side effects)."""

    def collect_context(
        self,
        actor: EmployeeSession,
        *,
        services: Any,
        days: int = 30,
    ) -> dict[str, Any]:
        if days not in (7, 30, 90):
            raise ValidationError(field_errors={"days": "Chọn kỳ 7, 30 hoặc 90 ngày"})

        today = datetime.now(VN_TZ).date()
        date_from = today - timedelta(days=days - 1)
        can_revenue = can(actor.role, Permission.VIEW_REVENUE)

        # Store list visible to actor
        stores = services.management.list_stores(actor) if services.management else []
        active_store_ids = (
            tuple(s.id for s in stores if s.status == "ACTIVE")
            if chain_director(actor.role) and stores
            else (actor.store_id,)
        )

        # Machine telemetry
        machines = services.machines.list_machines(actor.store_id)
        total_machines = len(machines)
        in_use = sum(1 for m in machines if m.status == MachineStatus.IN_USE)
        maint = sum(1 for m in machines if m.status == MachineStatus.MAINTENANCE)
        avail = sum(1 for m in machines if m.status == MachineStatus.AVAILABLE)
        utilization_pct = round(in_use * 100.0 / total_machines, 1) if total_machines else 0.0

        # Revenue & Top machines (only if VIEW_REVENUE)
        revenue_block: dict[str, Any] | None = None
        if can_revenue and hasattr(services.reports, "assistant_analytics"):
            try:
                snap = services.reports.assistant_analytics(actor, active_store_ids, date_from, today)
                revenue_block = {
                    "total_revenue": int(snap.get("total_revenue", 0)),
                    "invoice_count": int(snap.get("invoice_count", 0)),
                    "stores": [
                        {
                            "store_name": s.get("store_name"),
                            "total_revenue": int(s.get("total_revenue", 0)),
                            "invoice_count": int(s.get("invoice_count", 0)),
                            "change_percent": s.get("change_percent"),
                            "top_machines": s.get("top_machines", [])[:5],
                            "peak_hours": s.get("peak_hours", [])[:5],
                        }
                        for s in snap.get("stores", [])
                    ],
                }
            except Exception:  # noqa: BLE001
                revenue_block = None

        # POS F&B summary
        pos_open_orders = 0
        pos_revenue = 0
        if services.menu is not None and can(actor.role, Permission.POS_VIEW_ORDERS):
            try:
                orders = services.menu.list_orders(actor, status="ALL")
                pos_open_orders = sum(1 for o in orders if str(o.status) in ("NEW", "PREPARING", "SERVED"))
                pos_revenue = sum(
                    max(0, o.total_amount - o.discount_amount)
                    for o in orders
                    if str(o.status) == "PAID"
                )
            except Exception:  # noqa: BLE001
                pass

        # Low-stock ingredients
        low_stock_items: list[dict[str, Any]] = []
        if services.menu is not None and can(actor.role, Permission.INVENTORY_VIEW):
            try:
                inv = services.menu.inventory_overview(actor)
                for ing in inv.get("ingredients", []):
                    avail_qty = int(ing.get("available", ing.get("on_hand", 0)))
                    reorder = int(ing.get("reorder_point", 0))
                    if reorder > 0 and avail_qty <= reorder:
                        low_stock_items.append(
                            {
                                "name": ing["name"],
                                "available": avail_qty,
                                "reorder_point": reorder,
                                "unit": ing["unit"],
                            }
                        )
            except Exception:  # noqa: BLE001
                pass

        # Open maintenance incidents
        open_incidents: list[dict[str, Any]] = []
        if services.maintenance is not None and can(actor.role, Permission.MAINTENANCE_VIEW):
            try:
                m_ov = services.maintenance.overview(actor)
                for inc in m_ov.get("incidents", []):
                    if inc.get("status") not in ("VERIFIED", "CANCELLED"):
                        open_incidents.append(
                            {
                                "code": inc["code"],
                                "machine_code": inc.get("machine_code", ""),
                                "severity": inc["severity"],
                                "status": inc["status"],
                                "title": inc["title"],
                            }
                        )
            except Exception:  # noqa: BLE001
                pass

        # Active shift summary
        shift_status = "UNKNOWN"
        if services.shifts is not None and can(actor.role, Permission.SHIFT_VIEW):
            try:
                s_ov = services.shifts.overview(actor)
                shift_status = "OPEN" if s_ov.get("active") else "CLOSED"
            except Exception:  # noqa: BLE001
                pass

        return {
            "store_id": actor.store_id,
            "store_name": actor.store_name,
            "role": str(actor.role),
            "days": days,
            "date_from": date_from.isoformat(),
            "date_to": today.isoformat(),
            "gemini_configured": bool(os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")),
            "gemini_model": os.getenv("CYBERHUB_GEMINI_MODEL", DEFAULT_LLM_MODEL),
            "machines": {
                "total": total_machines,
                "in_use": in_use,
                "available": avail,
                "maintenance": maint,
                "utilization_percent": utilization_pct,
            },
            "revenue": revenue_block,
            "pos": {
                "open_orders": pos_open_orders,
                "paid_revenue": pos_revenue,
            },
            "inventory_alerts": low_stock_items,
            "maintenance_open": open_incidents,
            "shift_status": shift_status,
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }

    def ask(
        self,
        actor: EmployeeSession,
        *,
        question: str,
        mode: str = "analytics",
        days: int = 30,
        services: Any,
    ) -> dict[str, Any]:
        clean_q = question.strip() if isinstance(question, str) else ""
        if not 1 <= len(clean_q) <= 2000:
            raise ValidationError(field_errors={"question": "Nhập câu hỏi từ 1 đến 2.000 ký tự"})
        if mode not in ("analytics", "knowledge"):
            raise ValidationError(field_errors={"mode": "Chọn chế độ analytics hoặc knowledge"})
        if mode == "analytics" and not can(actor.role, Permission.VIEW_REVENUE):
            raise PermissionDeniedError("Vai trò hiện tại chỉ được hỏi ở chế độ vận hành (knowledge)")

        ctx = self.collect_context(actor, services=services, days=days)
        citations = [
            {
                "id": "S1",
                "title": f"Telemetry dàn máy & POS · {actor.store_name}",
                "section": f"Kỳ {days} ngày ({ctx['date_from']} → {ctx['date_to']})",
            },
            {
                "id": "S2",
                "title": "Cảnh báo Kho nguyên liệu, Ca thu ngân & Bảo trì",
                "section": "Dữ liệu lọc theo quyền RBAC hiện hành",
            },
        ]

        api_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
        model = os.getenv("CYBERHUB_GEMINI_MODEL", DEFAULT_LLM_MODEL)
        if api_key:
            try:
                answer = self._ask_gemini(api_key, model, clean_q, ctx)
                return {
                    "answer": answer,
                    "mode": mode,
                    "provider": "gemini",
                    "model": model,
                    "grounded": True,
                    "citations": citations,
                    "context": ctx,
                    "generated_at": datetime.now(timezone.utc),
                }
            except Exception:  # noqa: BLE001
                # Fall back cleanly to grounded local telemetry engine if quota/network fails
                pass

        answer = self._grounded_local_answer(clean_q, ctx)
        return {
            "answer": answer,
            "mode": mode,
            "provider": "live_telemetry_engine",
            "model": "cyberhub-grounded-analyzer-v2",
            "grounded": True,
            "citations": citations,
            "context": ctx,
            "generated_at": datetime.now(timezone.utc),
        }

    def _ask_gemini(self, api_key: str, model: str, question: str, ctx: dict[str, Any]) -> str:
        transport = GeminiTransport(api_key, timeout=20)
        system_prompt = (
            "Bạn là Trợ lý Quản trị CyberHub Manager v2. Trả lời bằng tiếng Việt ngắn gọn, "
            "chính xác, có cấu trúc gạch đầu dòng rõ ràng, CHỈ dựa trên số liệu JSON được cấp bên dưới. "
            "Không bịa số liệu, không đề cập thông tin cá nhân khách hàng. Cuối mỗi ý chính gắn nguồn [S1] hoặc [S2]."
        )
        user_payload = f"Số liệu hiện tại (JSON):\n{json.dumps(ctx, ensure_ascii=False)}\n\nCâu hỏi quản trị:\n{question}"
        res = transport.post(
            model,
            "generateContent",
            {
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"role": "user", "parts": [{"text": user_payload}]}],
                "generationConfig": {"temperature": 0.2, "maxOutputTokens": 700},
            },
        )
        candidates = res.get("candidates") or []
        parts = candidates[0].get("content", {}).get("parts", []) if candidates else []
        text = "".join(str(p.get("text", "")) for p in parts).strip()
        if not text:
            raise ValueError("empty gemini response")
        return text

    @staticmethod
    def _grounded_local_answer(question: str, ctx: dict[str, Any]) -> str:
        q = question.lower()
        m = ctx["machines"]
        rev = ctx["revenue"]
        pos = ctx["pos"]
        low_stock = ctx["inventory_alerts"]
        incidents = ctx["maintenance_open"]
        lines: list[str] = []

        ask_rev = any(k in q for k in ("doanh thu", "lãi", "tiền", "top", "giờ cao điểm", "hiệu suất", "tổng quan", "báo cáo"))
        ask_stock = any(k in q for k in ("kho", "nguyên liệu", "nhập hàng", "tồn", "hết", "pos", "bếp"))
        ask_maint = any(k in q for k in ("bảo trì", "sự cố", "hỏng", "máy", "phòng", "công suất"))

        if not (ask_rev or ask_stock or ask_maint):
            ask_rev = ask_stock = ask_maint = True

        lines.append(
            f"**Tình hình vận hành tại {ctx['store_name']}** (kỳ {ctx['days']} ngày: {ctx['date_from']} → {ctx['date_to']}):"
        )

        if ask_maint or True:
            lines.append(
                f"- **Công suất dàn máy:** Đang chơi **{m['in_use']}/{m['total']} máy** ({m['utilization_percent']}%), "
                f"sẵn sàng {m['available']} máy, bảo trì {m['maintenance']} máy [S1]."
            )

        if ask_rev and rev is not None:
            lines.append(
                f"- **Doanh thu giờ máy ({ctx['days']} ngày):** **{_vnd(rev['total_revenue'])}** từ {rev['invoice_count']} hóa đơn đã thu; "
                f"doanh thu POS đã quyết toán ghi nhận **{_vnd(pos['paid_revenue'])}** ({pos['open_orders']} đơn đang xử lý tại bếp) [S1]."
            )
            if rev.get("stores"):
                st = rev["stores"][0]
                if st.get("top_machines"):
                    top3 = ", ".join(
                        f"{tm['machine_code']} ({_vnd(tm['revenue'])})" for tm in st["top_machines"][:3]
                    )
                    lines.append(f"- **Top máy tạo doanh thu cao nhất:** {top3} [S1].")
                if st.get("peak_hours"):
                    peak = max(st["peak_hours"], key=lambda h: h.get("revenue", 0))
                    lines.append(
                        f"- **Khung giờ vàng:** {int(peak['hour']):02d}:00–{(int(peak['hour']) + 1) % 24:02d}:00 "
                        f"với {_vnd(peak['revenue'])} ({peak['invoice_count']} hóa đơn) — nên ưu tiên trực bếp & kỹ thuật khung giờ này [S1]."
                    )

        if ask_stock:
            if low_stock:
                alert_txt = ", ".join(
                    f"{i['name']} (còn {i['available']} {i['unit']} / ngưỡng {i['reorder_point']})"
                    for i in low_stock[:5]
                )
                lines.append(f"- **Cảnh báo tồn kho sắp chạm ngưỡng:** {alert_txt} — đề xuất tạo phiếu Đề nghị mua hàng sớm [S2].")
            else:
                lines.append("- **Tồn kho nguyên liệu:** Mọi mặt hàng hiện đang ở mức an toàn trên ngưỡng đặt lại [S2].")

        if ask_maint:
            if incidents:
                inc_txt = "; ".join(
                    f"{i['code']} ({i['machine_code']}: {i['title']} — {i['severity']})"
                    for i in incidents[:4]
                )
                lines.append(f"- **Sự cố bảo trì đang mở ({len(incidents)}):** {inc_txt} [S2].")
            else:
                lines.append("- **Bảo trì thiết bị:** Không có sự cố nào đang tồn đọng [S2].")

        lines.append(
            f"- **Ca thu ngân:** Trạng thái ca hiện tại của bạn là **{ctx['shift_status']}** [S2]."
        )
        return "\n".join(lines)

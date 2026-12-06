"""Application-layer AI Assistant facade (Conversational Router + Knowledge-Base RAG + Live Telemetry + Gemini REST)."""

from __future__ import annotations

from collections import deque
from collections.abc import Sequence
from datetime import datetime, timedelta, timezone
import json
import os
import re
from threading import RLock
from typing import Any

from cyberhub_manager.application.ai.chunking import MarkdownChunker
from cyberhub_manager.application.ai.lexical import LexicalEmbeddingProvider
from cyberhub_manager.application.ai.query_understanding import (
    detect_conversational_intent,
    explain_abbreviations_in_query,
    normalized_words,
    resolve_follow_up_query,
    select_focused_answer_lines,
    strip_leading_greeting,
)
from cyberhub_manager.application.ai.retrieval import HybridRRFKnowledgeRetriever, KnowledgeRetriever
from cyberhub_manager.domain.ai.models import AIAccessContext, KnowledgeChunk, Role as AIRole
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import MachineStatus, Role
from cyberhub_manager.domain.exceptions import PermissionDeniedError, ValidationError
from cyberhub_manager.domain.policies import Permission, can, chain_director, separated_rbac
from cyberhub_manager.infrastructure.ai.documents import KnowledgeDocumentLoader
from cyberhub_manager.infrastructure.ai.gemini import (
    DEFAULT_EMBEDDING_MODEL,
    DEFAULT_LLM_MODEL,
    GeminiEmbeddingProvider,
    GeminiTransport,
)

VN_TZ = timezone(timedelta(hours=7))

# Minimum offline lexical similarity for a Knowledge Base chunk to ground an answer cleanly.
_KB_MIN_SIMILARITY = 0.20

# Unambiguous multi-word operational telemetry phrases (accent-stripped).
# Standalone time modifiers ("hom nay", "tuan nay", "hien tai") are intentionally EXCLUDED so
# off-topic queries like "thoi tiet hom nay" or "gia vang hom nay" are rejected cleanly.
_LIVE_TELEMETRY_PHRASES: frozenset[str] = frozenset({
    "doanh thu", "loi nhuan", "thu chi", "top may", "gio cao diem", "khung gio vang",
    "khung gio", "hieu suat", "tong quan", "tong hop", "bao cao", "tinh hinh",
    "van hanh", "ton kho", "nguyen lieu", "sap het", "can dat hang", "nhap hang",
    "canh bao kho", "bao tri", "su co", "dang mo", "ca thu ngan", "ca hien tai",
    "ca truc", "ca cao diem", "dang choi", "cong suat", "phong may", "dan may",
    "may tram", "so may", "bao nhieu may", "may dang", "may nao", "may hong",
    "don pos", "don bep", "bep pos", "don dang", "ban duoc", "bao nhieu tien",
    "cua hang", "co so", "chi nhanh", "hoa don",
})

# Whole-word operational signals (matched against exact token set, avoiding substring traps).
_LIVE_TELEMETRY_WORDS: frozenset[str] = frozenset({
    "dt", "bc", "kpi", "pos", "kds", "bt", "sc",
})

# Diacritic-sensitive Vietnamese words that distinguish domain intent from everyday homographs
# (e.g. "máy" != "mấy", "quán" != "liên quan", "kho" != "khó", "bếp" != "bẹp", "lãi" != "lại").
_LIVE_TELEMETRY_ACCENTED_WORDS: frozenset[str] = frozenset({
    "máy", "quán", "kho", "bếp", "lãi",
})

# Strong indicators that a question is asking about current live store numbers/status
# rather than static documentation/definitions.
_EXPLICIT_LIVE_STATUS_MARKERS: frozenset[str] = frozenset({
    "hom nay", "hom qua", "today", "yesterday", "hien tai", "luc nay", "den gio",
    "tuan nay", "tuan qua", "thang nay", "7 ngay", "30 ngay", "90 ngay",
    "dang mo", "dang choi", "dang xu ly", "sap het", "can dat hang", "cham nguong",
    "khung gio vang", "gio cao diem", "top may", "tong hop", "tong quan", "tinh hinh",
    "cong suat", "hieu suat", "toi uu", "bao nhieu may", "ban duoc", "dat bao nhieu",
})

# Strong indicators that a question is asking for static policy / procedure / glossary knowledge.
# Domain anchor terms & phrases used to verify that a marginal KB lexical overlap is genuinely
# about CyberHub Manager (preventing generic collisions like "giá vàng hôm nay bao nhiêu?" -> "đơn giá / hạng Vàng").
_DOMAIN_ANCHOR_WORDS: frozenset[str] = frozenset({
    "cyberhub", "vietqr", "napas", "sepay", "payos", "pos", "fnb", "kds", "bom",
    "dlp", "pii", "nd13", "rbac", "sod", "sse", "ssv", "2fa", "totp", "otp",
    "voucher", "topup", "refund", "void", "checkout", "session", "invoice", "wallet",
    "balance", "password", "privacy", "loyalty", "avatar", "webhook", "vpn", "whitelist",
    "admin", "manager", "director", "staff", "kitchen", "inventory", "customer",
    "pc", "pr", "po", "grn", "ncc", "sdt", "cccd", "cmnd", "ck", "qr", "vqr",
    "hd", "tt", "km", "ctkm", "rf", "vc", "mk", "pw", "pwd", "tk", "kh", "hv",
    "nv", "ql", "gd", "dt", "bc", "bt", "sc", "kpi", "cn", "cs", "net", "cyber",
})

_DOMAIN_ANCHOR_PHRASES: frozenset[str] = frozenset({
    "doanh thu", "hoa don", "mo may", "doi may", "ket thuc", "phien choi", "may tram",
    "phong may", "dan may", "gio may", "so du", "nap tien", "nap vi", "hoan tien",
    "hoan hd", "huy hoa don", "thanh toan", "tien bu", "lam tron", "khuyen mai",
    "uu dai", "hoi vien", "khach hang", "thanh vien", "tich diem", "hang thanh vien",
    "hang bac", "hang vang", "hang kim cuong", "diem thanh vien", "xu game", "game center",
    "tai khoan", "mat khau", "xoa tai khoan", "an danh", "quyen rieng tu", "nghi dinh",
    "so dien thoai", "can cuoc", "phan quyen", "tach nhiem vu", "maker checker",
    "nhan vien", "quan ly", "giam doc", "thu ngan", "thu kho", "ca thu ngan",
    "ca truc", "dong ca", "mo ca", "ton kho", "nguyen lieu", "nhap kho", "xuat kho",
    "kiem ke", "nha cung cap", "de nghi mua", "don dat hang", "phieu nhap", "dinh luong",
    "cong thuc", "mon an", "goi mon", "don bep", "don pos", "man hinh bep", "bao tri",
    "su co", "thiet bi", "co so", "chi nhanh", "cua hang", "cong suat", "khung gio vang",
    "gio cao diem", "top may", "hieu suat", "bao cao", "van hanh", "quy trinh",
    "chinh sach", "viet tat", "doi tac", "hop dong", "quang cao", "xac thuc", "ma khoi phuc",
    "dang xuat", "thiet bi la", "chuyen khoan", "ngan hang", "thu hoi", "audit",
})

_OFF_TOPIC_EXTERNAL_PHRASES: frozenset[str] = frozenset({
    "gia vang", "gia xang", "gia dau", "gia dat", "gia nha", "gia usd", "gia do",
    "thoi tiet", "co mua khong", "bao nhiet doi", "ty gia", "chung khoan", "co phieu",
    "bitcoin", "crypto", "xo so", "vietlott", "bong da", "world cup", "ngoai hang",
    "tu vi", "boi toan", "phong thuy", "tinh yeu", "bai tho", "viet tho", "bai van",
    "viet van", "nau an", "tich phan", "luong tu", "thu may", "may gio roi", "lich am",
})


# Strong indicators that a question is asking for static policy / procedure / glossary knowledge.
_KB_POLICY_MARKERS: frozenset[str] = frozenset({
    "quy trinh", "chinh sach", "dieu kien", "viet tat", "la gi", "la viet tat",
    "huong dan", "han muc", "toi da", "toi thieu", "maker checker", "vietqr",
    "dlp", "2fa", "totp", "nd13", "nghi dinh", "rbac", "sod", "bom", "ssv", "sse",
    "pii", "cccd", "voucher", "diem thanh vien", "hang thanh vien", "void",
    "hoan tien", "hoan hd", "doi may", "nap vi", "nap tien", "mat khau", "xoa tai khoan",
})


def _vnd(value: int | float) -> str:
    return f"{int(round(value)):,}".replace(",", ".") + " ₫"


def _to_vn_date(dt: datetime | None):
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(VN_TZ).date()


def _kb_role_for(role: Role | str) -> AIRole:
    """Map operational roles onto KB document audiences without escalating into ADMIN-only docs."""
    if role == Role.DIRECTOR or str(role) == "DIRECTOR":
        return "MANAGER"
    role_str = str(role).upper()
    if role_str in ("CUSTOMER", "STAFF", "KITCHEN", "INVENTORY", "MANAGER", "ADMIN"):
        return role_str  # type: ignore[return-value]
    return "STAFF"


def _normalize_history(history: Sequence[Any] | None, *, max_messages: int = 10) -> list[tuple[str, str]]:
    """Sanitize up to the last 5 user/assistant turns into bounded `(role, text)` tuples."""
    if not history:
        return []
    cleaned: list[tuple[str, str]] = []
    for item in history[-max_messages:]:
        if isinstance(item, dict):
            role = str(item.get("role", "")).strip().lower()
            text = str(item.get("text", "")).strip()
        else:
            role = str(getattr(item, "role", "")).strip().lower()
            text = str(getattr(item, "text", "")).strip()
        if role in ("user", "assistant") and text:
            cleaned.append((role, text[:600]))
    return cleaned


def _format_history_block(history_pairs: Sequence[tuple[str, str]]) -> str:
    if not history_pairs:
        return ""
    lines = [
        f"- {'Người dùng' if r == 'user' else 'Trợ lý'}: {t}"
        for r, t in history_pairs[-6:]
    ]
    return "\nNgữ cảnh hội thoại gần nhất (tối đa 3–5 lượt, không chứa PII):\n" + "\n".join(lines) + "\n"


class _LocalKnowledgeRagCache:
    """Thread-safe lazy Hybrid RRF (Lexical + optional Gemini Dense) RAG index over `docs/knowledge-base/`."""

    def __init__(self) -> None:
        self._lock = RLock()
        self._retriever: HybridRRFKnowledgeRetriever | None = None
        self._dense_api_key: str = ""

    def _ensure_retriever(self) -> HybridRRFKnowledgeRetriever | None:
        api_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
        want_dense = bool(api_key) and os.getenv("CYBERHUB_AI_HYBRID_RRF", "true").strip().lower() != "false"
        with self._lock:
            if self._retriever is not None and (not want_dense or self._dense_api_key == api_key):
                return self._retriever
            try:
                documents = KnowledgeDocumentLoader().load()
                if not documents:
                    return None
                chunks = [chunk for doc in documents for chunk in MarkdownChunker().split(doc)]
                if not chunks:
                    return None
                lexical_provider = LexicalEmbeddingProvider([chunk.content for chunk in chunks])
                lexical_retriever = KnowledgeRetriever(lexical_provider)
                dense_retriever: KnowledgeRetriever | None = None
                if want_dense:
                    try:
                        embed_model = os.getenv("CYBERHUB_GEMINI_EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL)
                        dense_provider = GeminiEmbeddingProvider(
                            GeminiTransport(api_key, timeout=15),
                            model=embed_model,
                        )
                        dense_retriever = KnowledgeRetriever(dense_provider)
                    except Exception:  # noqa: BLE001
                        dense_retriever = None
                hybrid = HybridRRFKnowledgeRetriever(lexical_retriever, dense_retriever)
                hybrid.rebuild(documents)
                self._retriever = hybrid
                self._dense_api_key = api_key if hybrid.dense_enabled else ""
                return hybrid
            except Exception:  # noqa: BLE001
                return None

    def retrieve(
        self,
        question: str,
        *,
        role: Role | str,
        actor_id: int,
        store_id: int,
        limit: int = 3,
    ) -> tuple[list[KnowledgeChunk], float, str]:
        retriever = self._ensure_retriever()
        if retriever is None:
            return [], 0.0, "lexical_only"
        access = AIAccessContext(
            actor_id=max(1, int(actor_id)),
            role=_kb_role_for(role),
            store_ids=(max(1, int(store_id)),),
            language="vi",
        )
        search_q = strip_leading_greeting(question)
        matches, retrieval_mode = retriever.search_scored_hybrid(
            question=search_q, access=access, limit=limit,
        )
        if not matches:
            return [], 0.0, retrieval_mode
        top_score = matches[0].score
        accepted = [m.chunk for m in matches if m.score >= _KB_MIN_SIMILARITY]
        return accepted, top_score, retrieval_mode


class AssistantFeedbackTracker:
    """Zero-PII feedback telemetry tracker storing only chunk_ids, scores, and 👍/👎 votes."""

    def __init__(self, *, max_events: int = 1000) -> None:
        self._lock = RLock()
        self._events: deque[dict[str, Any]] = deque(maxlen=max_events)
        self._chunk_votes: dict[str, dict[str, int]] = {}
        self._helpful_total = 0
        self._unhelpful_total = 0

    def record(
        self,
        *,
        helpful: bool,
        chunk_ids: Sequence[str],
        top_score: float | None,
        provider: str,
        mode: str,
        audience: str,
    ) -> dict[str, Any]:
        safe_chunks = tuple(str(cid).strip()[:120] for cid in chunk_ids if str(cid).strip())[:10]
        safe_score = round(float(top_score), 4) if top_score is not None else None
        event = {
            "helpful": bool(helpful),
            "chunk_ids": safe_chunks,
            "top_score": safe_score,
            "provider": str(provider or "")[:64],
            "mode": str(mode or "knowledge")[:32],
            "audience": str(audience or "STAFF")[:24],
            "recorded_at": datetime.now(timezone.utc).isoformat(),
        }
        with self._lock:
            self._events.append(event)
            if helpful:
                self._helpful_total += 1
            else:
                self._unhelpful_total += 1
            for cid in safe_chunks:
                stats = self._chunk_votes.setdefault(cid, {"helpful": 0, "unhelpful": 0})
                if helpful:
                    stats["helpful"] += 1
                else:
                    stats["unhelpful"] += 1
            total = self._helpful_total + self._unhelpful_total
            rate = round(self._helpful_total / total, 4) if total else None
        return {
            "recorded": True,
            "total_feedback": total,
            "helpful_rate": rate,
        }

    def summary(self, *, top_flagged: int = 10) -> dict[str, Any]:
        with self._lock:
            total = self._helpful_total + self._unhelpful_total
            rate = round(self._helpful_total / total, 4) if total else None
            flagged = [
                {
                    "chunk_id": cid,
                    "helpful": counts["helpful"],
                    "unhelpful": counts["unhelpful"],
                }
                for cid, counts in self._chunk_votes.items()
                if counts["unhelpful"] > 0
            ]
            flagged.sort(key=lambda item: (-item["unhelpful"], item["helpful"], item["chunk_id"]))
            return {
                "total_feedback": total,
                "helpful_count": self._helpful_total,
                "unhelpful_count": self._unhelpful_total,
                "helpful_rate": rate,
                "flagged_chunks": flagged[:top_flagged],
            }


_KB_CACHE = _LocalKnowledgeRagCache()
_FEEDBACK_TRACKER = AssistantFeedbackTracker()


class AiAssistantService:
    """Role-scoped operational, knowledge RAG & executive AI assistant (no SQL, no PII, no write side effects)."""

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
        yesterday = today - timedelta(days=1)
        last7_start = today - timedelta(days=6)
        date_from = today - timedelta(days=days - 1)
        gemini_configured = bool(os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY"))

        # Separated ADMIN strictly uses pure knowledge-only mode (zero store/revenue telemetry!).
        if separated_rbac() and actor.role == Role.ADMIN:
            return {
                "store_id": actor.store_id,
                "store_name": actor.store_name,
                "role": str(actor.role),
                "knowledge_only": True,
                "days": days,
                "date_from": date_from.isoformat(),
                "date_to": today.isoformat(),
                "today_date": today.isoformat(),
                "yesterday_date": yesterday.isoformat(),
                "gemini_configured": gemini_configured,
                "hybrid_rrf_enabled": gemini_configured and os.getenv("CYBERHUB_AI_HYBRID_RRF", "true").strip().lower() != "false",
                "gemini_model": os.getenv("CYBERHUB_GEMINI_MODEL", DEFAULT_LLM_MODEL),
                "machines": None,
                "revenue": None,
                "today_summary": None,
                "pos": None,
                "inventory_alerts": [],
                "maintenance_open": [],
                "shift_status": "RESTRICTED",
                "generated_at": datetime.now(timezone.utc).isoformat(),
            }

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

        # Revenue & Top machines (only if VIEW_REVENUE) — includes exact Today / Yesterday / 7d slices
        revenue_block: dict[str, Any] | None = None
        today_usage_revenue = 0
        today_usage_invoices = 0
        yesterday_usage_revenue = 0
        yesterday_usage_invoices = 0
        last7_usage_revenue = 0
        last7_usage_invoices = 0
        if can_revenue and hasattr(services.reports, "assistant_analytics"):
            try:
                snap = services.reports.assistant_analytics(actor, active_store_ids, date_from, today)
                store_summaries: list[dict[str, Any]] = []
                for s in snap.get("stores", []):
                    daily_rows = s.get("daily") or []
                    st_today_rev = 0
                    st_today_cnt = 0
                    for row in daily_rows:
                        d_val = row.get("date")
                        d_iso = d_val.isoformat() if hasattr(d_val, "isoformat") else str(d_val)
                        rev_val = int(row.get("revenue", 0))
                        cnt_val = int(row.get("invoice_count", 0))
                        if d_iso == today.isoformat():
                            st_today_rev += rev_val
                            st_today_cnt += cnt_val
                            today_usage_revenue += rev_val
                            today_usage_invoices += cnt_val
                        if d_iso == yesterday.isoformat():
                            yesterday_usage_revenue += rev_val
                            yesterday_usage_invoices += cnt_val
                        if d_iso >= last7_start.isoformat() and d_iso <= today.isoformat():
                            last7_usage_revenue += rev_val
                            last7_usage_invoices += cnt_val
                    store_summaries.append(
                        {
                            "store_name": s.get("store_name"),
                            "total_revenue": int(s.get("total_revenue", 0)),
                            "invoice_count": int(s.get("invoice_count", 0)),
                            "today_revenue": st_today_rev,
                            "today_invoice_count": st_today_cnt,
                            "change_percent": s.get("change_percent"),
                            "top_machines": s.get("top_machines", [])[:5],
                            "peak_hours": s.get("peak_hours", [])[:5],
                        }
                    )
                revenue_block = {
                    "total_revenue": int(snap.get("total_revenue", 0)),
                    "invoice_count": int(snap.get("invoice_count", 0)),
                    "today_revenue": today_usage_revenue,
                    "today_invoice_count": today_usage_invoices,
                    "yesterday_revenue": yesterday_usage_revenue,
                    "yesterday_invoice_count": yesterday_usage_invoices,
                    "last_7_days_revenue": last7_usage_revenue,
                    "last_7_days_invoice_count": last7_usage_invoices,
                    "stores": store_summaries,
                }
            except Exception:  # noqa: BLE001
                revenue_block = None

        # POS F&B summary (exact Today / Yesterday / Period breakdown in Asia/Ho_Chi_Minh)
        pos_open_orders = 0
        pos_revenue = 0
        pos_paid_orders = 0
        pos_today_revenue = 0
        pos_today_orders = 0
        pos_yesterday_revenue = 0
        pos_yesterday_orders = 0
        if services.menu is not None and can(actor.role, Permission.POS_VIEW_ORDERS):
            try:
                orders = services.menu.list_orders(actor, status="ALL")
                pos_open_orders = sum(1 for o in orders if str(o.status) in ("NEW", "PREPARING", "SERVED"))
                for o in orders:
                    if str(o.status) != "PAID":
                        continue
                    net = max(0, int(o.total_amount) - int(o.discount_amount))
                    order_day = _to_vn_date(getattr(o, "paid_at", None) or getattr(o, "created_at", None))
                    if order_day is None or date_from <= order_day <= today:
                        pos_revenue += net
                        pos_paid_orders += 1
                    if order_day == today:
                        pos_today_revenue += net
                        pos_today_orders += 1
                    elif order_day == yesterday:
                        pos_yesterday_revenue += net
                        pos_yesterday_orders += 1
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
            "today_date": today.isoformat(),
            "yesterday_date": yesterday.isoformat(),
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
            "today_summary": {
                "date": today.isoformat(),
                "usage_revenue": today_usage_revenue if revenue_block is not None else None,
                "invoice_count": today_usage_invoices if revenue_block is not None else None,
                "pos_paid_revenue": pos_today_revenue,
                "pos_paid_orders": pos_today_orders,
                "combined_revenue": (today_usage_revenue + pos_today_revenue) if revenue_block is not None else None,
            },
            "pos": {
                "open_orders": pos_open_orders,
                "paid_revenue": pos_revenue,
                "paid_orders": pos_paid_orders,
                "today_paid_revenue": pos_today_revenue,
                "today_paid_orders": pos_today_orders,
                "yesterday_paid_revenue": pos_yesterday_revenue,
                "yesterday_paid_orders": pos_yesterday_orders,
            },
            "inventory_alerts": low_stock_items,
            "maintenance_open": open_incidents,
            "shift_status": shift_status,
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }

    @staticmethod
    def _accented_words(question: str) -> set[str]:
        return set(re.findall(r"[^\W_]+", question.casefold()))

    @classmethod
    def _wants_live_telemetry(cls, question: str) -> bool:
        norm_words = normalized_words(question, drop_stopwords=False)
        norm = " ".join(norm_words)
        word_set = set(norm_words)
        accented = cls._accented_words(question)
        return (
            any(phrase in norm for phrase in _LIVE_TELEMETRY_PHRASES)
            or bool(word_set & _LIVE_TELEMETRY_WORDS)
            or bool(accented & _LIVE_TELEMETRY_ACCENTED_WORDS)
        )

    @classmethod
    def _has_domain_anchor(cls, question: str) -> bool:
        norm_words = normalized_words(question, drop_stopwords=False)
        norm = " ".join(norm_words)
        word_set = set(norm_words)
        accented = cls._accented_words(question)
        return (
            bool(word_set & _DOMAIN_ANCHOR_WORDS)
            or any(phrase in norm for phrase in _DOMAIN_ANCHOR_PHRASES)
            or bool(accented & _LIVE_TELEMETRY_ACCENTED_WORDS)
        )

    @classmethod
    def _is_explicitly_off_topic(cls, question: str) -> bool:
        norm = " ".join(normalized_words(question, drop_stopwords=False))
        return any(phrase in norm for phrase in _OFF_TOPIC_EXTERNAL_PHRASES) and not cls._has_domain_anchor(question)

    @staticmethod
    def _is_policy_definition_query(question: str) -> bool:
        norm = " ".join(normalized_words(question, drop_stopwords=False))
        has_policy = any(marker in norm for marker in _KB_POLICY_MARKERS)
        has_live_status = any(marker in norm for marker in _EXPLICIT_LIVE_STATUS_MARKERS)
        return has_policy and not has_live_status

    @staticmethod
    def _out_of_scope_reply(can_revenue: bool, *, audience: str = "STAFF") -> str:
        if audience == "CUSTOMER":
            return (
                "Câu hỏi này nằm ngoài phạm vi hỗ trợ của **Trợ lý AI Cổng Hội viên CyberHub**. "
                "Tôi chỉ hỗ trợ giải đáp các chính sách & hướng dẫn dành cho khách hàng đã phê duyệt "
                "(tự nạp ví VietQR, điều kiện mở máy 30 phút, tích điểm & hạng thành viên, khuyến mãi, "
                "Game Center đổi voucher, quản lý thiết bị và quyền riêng tư Nghị định 13). "
                "Bạn cần hỗ trợ mục nào trong số này không?"
            )
        if audience == "ADMIN_KNOWLEDGE_ONLY":
            return (
                "Tài khoản **ADMIN** (chế độ phân quyền tách biệt) chỉ sử dụng Trợ lý ở chế độ **tri thức quản trị & bảo mật thuần tài liệu** "
                "(không truy cập doanh thu, dàn máy, POS hay tồn kho cơ sở). "
                "Bạn có thể hỏi tôi về quản trị tài khoản nhân sự, 2FA TOTP & `reset-2fa` khẩn cấp, Zero-Trust IP allowlist, "
                "mã hóa PII AES-256, chống hút dữ liệu DLP hoặc phân quyền RBAC tách biệt."
            )
        if can_revenue:
            return (
                "Câu hỏi này nằm ngoài phạm vi hỗ trợ của **Trợ lý AI CyberHub Manager**. "
                "Tôi chỉ hỗ trợ phân tích số liệu vận hành trực tiếp (doanh thu hôm nay/theo kỳ, công suất dàn máy, "
                "đơn bếp POS, cảnh báo tồn kho, sự cố bảo trì, ca thu ngân) và giải đáp quy trình nghiệp vụ đã phê duyệt "
                "(VietQR, hoàn HĐ Maker–Checker, bảo mật 2FA/DLP, NĐ13, giải nghĩa từ viết tắt). "
                "Bạn cần kiểm tra số liệu hay tra cứu quy trình nào của hệ thống không?"
            )
        return (
            "Câu hỏi này nằm ngoài phạm vi hỗ trợ của **Trợ lý AI CyberHub Manager**. "
            "Tôi chỉ hỗ trợ tra cứu tình trạng vận hành theo phân quyền (dàn máy, tồn kho, bảo trì, bếp POS) "
            "và các quy trình nghiệp vụ đã phê duyệt (mở/đổi máy, nạp ví VietQR, hoàn HĐ, DLP, 2FA, giải nghĩa từ viết tắt). "
            "Bạn cần tôi hỗ trợ nghiệp vụ nào trong hệ thống không?"
        )

    def record_feedback(
        self,
        *,
        helpful: bool,
        chunk_ids: Sequence[str],
        top_score: float | None,
        provider: str,
        mode: str,
        audience: str,
    ) -> dict[str, Any]:
        return _FEEDBACK_TRACKER.record(
            helpful=helpful,
            chunk_ids=chunk_ids,
            top_score=top_score,
            provider=provider,
            mode=mode,
            audience=audience,
        )

    def feedback_summary(self) -> dict[str, Any]:
        return _FEEDBACK_TRACKER.summary()

    def ask_customer(
        self,
        customer_id: int,
        *,
        question: str,
        history: Sequence[Any] | None = None,
    ) -> dict[str, Any]:
        """Customer Portal RAG assistant (strictly `CUSTOMER` audience, zero PII, multi-turn)."""
        clean_q = question.strip() if isinstance(question, str) else ""
        if not 1 <= len(clean_q) <= 1000:
            raise ValidationError(field_errors={"question": "Nhập câu hỏi từ 1 đến 1.000 ký tự"})

        api_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
        model = os.getenv("CYBERHUB_GEMINI_MODEL", DEFAULT_LLM_MODEL)
        ctx = {
            "audience": "CUSTOMER",
            "knowledge_only": True,
            "gemini_configured": bool(api_key),
            "hybrid_rrf_enabled": bool(api_key) and os.getenv("CYBERHUB_AI_HYBRID_RRF", "true").strip().lower() != "false",
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }

        conversational = detect_conversational_intent(clean_q, role="CUSTOMER", language="vi")
        if conversational is not None:
            return {
                "answer": conversational.answer,
                "mode": "knowledge",
                "provider": "conversational_assistant",
                "model": "cyberhub-assistant-v2",
                "grounded": False,
                "citations": [],
                "chunk_ids": [],
                "top_score": None,
                "retrieval_mode": "lexical_only",
                "context": ctx,
                "generated_at": datetime.now(timezone.utc),
            }

        if self._is_explicitly_off_topic(clean_q):
            return {
                "answer": self._out_of_scope_reply(False, audience="CUSTOMER"),
                "mode": "knowledge",
                "provider": "scope_guardrail",
                "model": "cyberhub-scope-guard-v2",
                "grounded": False,
                "citations": [],
                "chunk_ids": [],
                "top_score": None,
                "retrieval_mode": "lexical_only",
                "context": ctx,
                "generated_at": datetime.now(timezone.utc),
            }

        history_pairs = _normalize_history(history)
        resolved_q, _used_history = resolve_follow_up_query(clean_q, history_pairs)
        has_domain_anchor = self._has_domain_anchor(resolved_q)
        kb_chunks, kb_score, retrieval_mode = _KB_CACHE.retrieve(
            resolved_q,
            role="CUSTOMER",
            actor_id=max(1, int(customer_id)),
            store_id=1,
            limit=3,
        )
        if not (bool(kb_chunks) and (has_domain_anchor or kb_score >= 0.48)):
            return {
                "answer": self._out_of_scope_reply(False, audience="CUSTOMER"),
                "mode": "knowledge",
                "provider": "scope_guardrail",
                "model": "cyberhub-scope-guard-v2",
                "grounded": False,
                "citations": [],
                "chunk_ids": [],
                "top_score": round(kb_score, 4) if kb_score > 0 else None,
                "retrieval_mode": retrieval_mode,
                "context": ctx,
                "generated_at": datetime.now(timezone.utc),
            }

        kb_citations = [
            {
                "id": f"S{idx}",
                "title": chunk.title,
                "section": chunk.section,
                "chunk_id": chunk.chunk_id,
            }
            for idx, chunk in enumerate(kb_chunks, start=1)
        ]
        chunk_ids = [chunk.chunk_id for chunk in kb_chunks]
        if api_key:
            try:
                answer = self._ask_gemini_knowledge(
                    api_key, model, clean_q, kb_chunks, history_pairs=history_pairs, audience="CUSTOMER",
                )
                return {
                    "answer": answer,
                    "mode": "knowledge",
                    "provider": "gemini_rag",
                    "model": model,
                    "grounded": True,
                    "citations": kb_citations,
                    "chunk_ids": chunk_ids,
                    "top_score": round(kb_score, 4),
                    "retrieval_mode": retrieval_mode,
                    "context": ctx,
                    "generated_at": datetime.now(timezone.utc),
                }
            except Exception:  # noqa: BLE001
                pass

        answer = self._focused_kb_answer(clean_q, kb_chunks, fallback_query=resolved_q)
        return {
            "answer": answer,
            "mode": "knowledge",
            "provider": "knowledge_rag_engine",
            "model": "cyberhub-rag-focused-v2",
            "grounded": True,
            "citations": kb_citations,
            "chunk_ids": chunk_ids,
            "top_score": round(kb_score, 4),
            "retrieval_mode": retrieval_mode,
            "context": ctx,
            "generated_at": datetime.now(timezone.utc),
        }

    def ask(
        self,
        actor: EmployeeSession,
        *,
        question: str,
        mode: str = "analytics",
        days: int = 30,
        services: Any,
        history: Sequence[Any] | None = None,
    ) -> dict[str, Any]:
        clean_q = question.strip() if isinstance(question, str) else ""
        if not 1 <= len(clean_q) <= 2000:
            raise ValidationError(field_errors={"question": "Nhập câu hỏi từ 1 đến 2.000 ký tự"})
        if mode not in ("analytics", "knowledge"):
            raise ValidationError(field_errors={"mode": "Chọn chế độ analytics hoặc knowledge"})
        is_separated_admin = separated_rbac() and actor.role == Role.ADMIN
        if mode == "analytics" and (is_separated_admin or not can(actor.role, Permission.VIEW_REVENUE)):
            if is_separated_admin:
                raise PermissionDeniedError(
                    "Tài khoản ADMIN (chế độ tách quyền bảo mật) chỉ được dùng chế độ tri thức quản trị (knowledge), không truy cập phân tích doanh thu."
                )
            raise PermissionDeniedError("Vai trò hiện tại chỉ được hỏi ở chế độ vận hành (knowledge)")

        ctx = self.collect_context(actor, services=services, days=days)

        # 1. Polite conversational handling (greetings, gratitude, farewells, capabilities, small talk)
        conversational = detect_conversational_intent(clean_q, role=str(actor.role), language="vi")
        if conversational is not None:
            return {
                "answer": conversational.answer,
                "mode": mode,
                "provider": "conversational_assistant",
                "model": "cyberhub-assistant-v2",
                "grounded": False,
                "citations": [],
                "chunk_ids": [],
                "top_score": None,
                "retrieval_mode": "lexical_only",
                "context": ctx,
                "generated_at": datetime.now(timezone.utc),
            }

        # 2. Scope pre-check & multi-turn intent classification
        if self._is_explicitly_off_topic(clean_q):
            return {
                "answer": self._out_of_scope_reply(
                    can(actor.role, Permission.VIEW_REVENUE),
                    audience="ADMIN_KNOWLEDGE_ONLY" if is_separated_admin else "STAFF",
                ),
                "mode": mode,
                "provider": "scope_guardrail",
                "model": "cyberhub-scope-guard-v2",
                "grounded": False,
                "citations": [],
                "chunk_ids": [],
                "top_score": None,
                "retrieval_mode": "lexical_only",
                "context": ctx,
                "generated_at": datetime.now(timezone.utc),
            }

        history_pairs = _normalize_history(history)
        resolved_q, _used_history = resolve_follow_up_query(clean_q, history_pairs)

        # Separated ADMIN strictly operates in knowledge-only mode: refuse live store telemetry queries immediately.
        if is_separated_admin and self._wants_live_telemetry(resolved_q) and not self._is_policy_definition_query(resolved_q):
            return {
                "answer": self._out_of_scope_reply(False, audience="ADMIN_KNOWLEDGE_ONLY"),
                "mode": mode,
                "provider": "scope_guardrail",
                "model": "cyberhub-scope-guard-v2",
                "grounded": False,
                "citations": [],
                "chunk_ids": [],
                "top_score": None,
                "retrieval_mode": "lexical_only",
                "context": ctx,
                "generated_at": datetime.now(timezone.utc),
            }

        wants_telemetry = False if is_separated_admin else self._wants_live_telemetry(resolved_q)
        prefers_kb = True if is_separated_admin else self._is_policy_definition_query(resolved_q)
        has_domain_anchor = self._has_domain_anchor(resolved_q)
        kb_chunks, kb_score, retrieval_mode = _KB_CACHE.retrieve(
            resolved_q,
            role=actor.role,
            actor_id=actor.employee_id,
            store_id=actor.store_id,
            limit=3,
        )
        kb_grounded_enough = bool(kb_chunks) and (has_domain_anchor or kb_score >= 0.48)
        use_kb_rag = kb_grounded_enough and (prefers_kb or not wants_telemetry)

        api_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
        model = os.getenv("CYBERHUB_GEMINI_MODEL", DEFAULT_LLM_MODEL)

        if use_kb_rag:
            kb_citations = [
                {
                    "id": f"S{idx}",
                    "title": chunk.title,
                    "section": chunk.section,
                    "chunk_id": chunk.chunk_id,
                }
                for idx, chunk in enumerate(kb_chunks, start=1)
            ]
            chunk_ids = [chunk.chunk_id for chunk in kb_chunks]
            if api_key:
                try:
                    answer = self._ask_gemini_knowledge(
                        api_key, model, clean_q, kb_chunks, history_pairs=history_pairs, audience=str(actor.role),
                    )
                    return {
                        "answer": answer,
                        "mode": mode,
                        "provider": "gemini_rag",
                        "model": model,
                        "grounded": True,
                        "citations": kb_citations,
                        "chunk_ids": chunk_ids,
                        "top_score": round(kb_score, 4),
                        "retrieval_mode": retrieval_mode,
                        "context": ctx,
                        "generated_at": datetime.now(timezone.utc),
                    }
                except Exception:  # noqa: BLE001
                    pass

            answer = self._focused_kb_answer(clean_q, kb_chunks, fallback_query=resolved_q)
            return {
                "answer": answer,
                "mode": mode,
                "provider": "knowledge_rag_engine",
                "model": "cyberhub-rag-focused-v2",
                "grounded": True,
                "citations": kb_citations,
                "chunk_ids": chunk_ids,
                "top_score": round(kb_score, 4),
                "retrieval_mode": retrieval_mode,
                "context": ctx,
                "generated_at": datetime.now(timezone.utc),
            }

        # Scope guardrail: separated ADMIN never queries store telemetry; off-topic queries are refused cleanly.
        if is_separated_admin or not wants_telemetry:
            return {
                "answer": self._out_of_scope_reply(
                    can(actor.role, Permission.VIEW_REVENUE),
                    audience="ADMIN_KNOWLEDGE_ONLY" if is_separated_admin else "STAFF",
                ),
                "mode": mode,
                "provider": "scope_guardrail",
                "model": "cyberhub-scope-guard-v2",
                "grounded": False,
                "citations": [],
                "chunk_ids": [],
                "top_score": round(kb_score, 4) if kb_score > 0 else None,
                "retrieval_mode": retrieval_mode,
                "context": ctx,
                "generated_at": datetime.now(timezone.utc),
            }

        # 3. Live operational & executive telemetry path (analytics + live store status queries)
        # If a role without VIEW_REVENUE asks purely about revenue in knowledge mode, explain RBAC clearly.
        q_norm_words = normalized_words(resolved_q, drop_stopwords=False)
        q_norm = " ".join(q_norm_words)
        q_word_set = set(q_norm_words)
        q_accented = self._accented_words(clean_q)
        asks_rev_only = (
            (any(k in q_norm for k in ("doanh thu", "loi nhuan", "thu chi", "bao cao")) or bool(q_word_set & {"dt", "bc"}) or "lãi" in q_accented)
            and not any(k in q_norm for k in ("ton kho", "nguyen lieu", "nhap hang", "bao tri", "su co", "dang choi", "cong suat", "bep pos", "don bep"))
            and not bool(q_accented & {"kho", "máy", "bếp"})
        )
        if asks_rev_only and ctx["revenue"] is None:
            return {
                "answer": (
                    "Vai trò hiện tại của bạn không có quyền xem báo cáo doanh thu (`VIEW_REVENUE`). "
                    "Bạn vẫn có thể hỏi tôi về tình trạng dàn máy, tồn kho nguyên liệu, sự cố bảo trì "
                    "hoặc các quy trình vận hành phòng máy."
                ),
                "mode": mode,
                "provider": "scope_guardrail",
                "model": "cyberhub-scope-guard-v2",
                "grounded": False,
                "citations": [],
                "chunk_ids": [],
                "top_score": None,
                "retrieval_mode": retrieval_mode,
                "context": ctx,
                "generated_at": datetime.now(timezone.utc),
            }
        citations: list[dict[str, Any]] = [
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
        chunk_ids: list[str] = []
        if kb_chunks:
            citations.append({
                "id": "S3",
                "title": kb_chunks[0].title,
                "section": kb_chunks[0].section,
                "chunk_id": kb_chunks[0].chunk_id,
            })
            chunk_ids.append(kb_chunks[0].chunk_id)

        if api_key:
            try:
                answer = self._ask_gemini(
                    api_key, model, clean_q, ctx, kb_chunks=kb_chunks[:1], history_pairs=history_pairs,
                )
                return {
                    "answer": answer,
                    "mode": mode,
                    "provider": "gemini",
                    "model": model,
                    "grounded": True,
                    "citations": citations,
                    "chunk_ids": chunk_ids,
                    "top_score": round(kb_score, 4) if kb_score > 0 else None,
                    "retrieval_mode": retrieval_mode,
                    "context": ctx,
                    "generated_at": datetime.now(timezone.utc),
                }
            except Exception:  # noqa: BLE001
                pass

        answer = self._grounded_local_answer(resolved_q if _used_history else clean_q, ctx)
        return {
            "answer": answer,
            "mode": mode,
            "provider": "live_telemetry_engine",
            "model": "cyberhub-grounded-analyzer-v2",
            "grounded": True,
            "citations": citations[:2],
            "chunk_ids": [],
            "top_score": None,
            "retrieval_mode": "live_telemetry",
            "context": ctx,
            "generated_at": datetime.now(timezone.utc),
        }

    def _ask_gemini_knowledge(
        self,
        api_key: str,
        model: str,
        question: str,
        chunks: list[KnowledgeChunk],
        *,
        history_pairs: Sequence[tuple[str, str]] = (),
        audience: str = "STAFF",
    ) -> str:
        transport = GeminiTransport(api_key, timeout=20)
        abbrev_hints = explain_abbreviations_in_query(question)
        hint_block = (
            "\nGiải nghĩa từ viết tắt xuất hiện trong câu hỏi: " + "; ".join(abbrev_hints)
            if abbrev_hints
            else ""
        )
        history_block = _format_history_block(history_pairs)
        persona = (
            "Bạn là Trợ lý AI Cổng Hội viên CyberHub Manager v2 (chỉ trả lời chính sách dành cho khách hàng, không tiết lộ quy trình nội bộ)."
            if audience == "CUSTOMER"
            else "Bạn là Trợ lý Nghiệp vụ chuyên nghiệp của CyberHub Manager v2."
        )
        system_prompt = (
            f"{persona} "
            "Trả lời bằng tiếng Việt TRỰC TIẾP, ĐÚNG TRỌNG TÂM ngay câu đầu tiên, chỉ dựa trên các trích đoạn tài liệu "
            "được cấp bên dưới và ngữ cảnh hội thoại gần nhất nếu là câu hỏi nối tiếp. "
            "Hiểu và giải thích chuẩn xác từ viết tắt nếu người dùng hỏi. "
            "Không bịa chính sách, không thực hiện giao dịch, không đề cập PII. "
            "Cuối mỗi ý chính bắt buộc gắn nguồn [S1], [S2] hoặc [S3]."
        )
        docs_text = "\n\n".join(
            f"[S{idx}] {c.title} ({c.section}):\n{c.content}"
            for idx, c in enumerate(chunks, start=1)
        )
        user_payload = f"Tài liệu nghiệp vụ đã phê duyệt:\n{docs_text}{hint_block}{history_block}\nCâu hỏi hiện tại:\n{question}"
        res = transport.post(
            model,
            "generateContent",
            {
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"role": "user", "parts": [{"text": user_payload}]}],
                "generationConfig": {"temperature": 0.15, "maxOutputTokens": 650},
            },
        )
        candidates = res.get("candidates") or []
        parts = candidates[0].get("content", {}).get("parts", []) if candidates else []
        text = "".join(str(p.get("text", "")) for p in parts).strip()
        if not text:
            raise ValueError("empty gemini response")
        return text

    @staticmethod
    def _focused_kb_answer(
        question: str,
        chunks: list[KnowledgeChunk],
        *,
        fallback_query: str | None = None,
    ) -> str:
        lines, _hints = select_focused_answer_lines(question, chunks, max_lines=3)
        if not lines and fallback_query and fallback_query != question:
            lines, _hints = select_focused_answer_lines(fallback_query, chunks, max_lines=3)
        if not lines:
            first_body = next(
                (p.strip() for p in chunks[0].content.split("\n\n") if p.strip() and not p.lstrip().startswith("#")),
                chunks[0].title,
            )
            return f"{' '.join(first_body.split())} [S1]"
        return "\n".join(f"- {text.lstrip('-• ').strip()} [S{ref}]" for text, ref in lines)

    def _ask_gemini(
        self,
        api_key: str,
        model: str,
        question: str,
        ctx: dict[str, Any],
        *,
        kb_chunks: list[KnowledgeChunk] | None = None,
        history_pairs: Sequence[tuple[str, str]] = (),
    ) -> str:
        transport = GeminiTransport(api_key, timeout=20)
        abbrev_hints = explain_abbreviations_in_query(question)
        hint_line = (
            f"\nTừ viết tắt nhận diện: {'; '.join(abbrev_hints)}"
            if abbrev_hints
            else ""
        )
        kb_note = (
            f"\n\n[S3] Tài liệu quy trình liên quan ({kb_chunks[0].title}):\n{kb_chunks[0].content[:1500]}"
            if kb_chunks
            else ""
        )
        history_block = _format_history_block(history_pairs)
        system_prompt = (
            "Bạn là Trợ lý Quản trị chuyên nghiệp CyberHub Manager v2. Trả lời bằng tiếng Việt TRỰC TIẾP, ĐÚNG TRỌNG TÂM, "
            "gạch đầu dòng cô đọng, CHỈ dựa trên số liệu JSON và tài liệu được cấp. "
            "Nếu câu hỏi KHÔNG liên quan tới vận hành, doanh thu, dàn máy, POS, kho, bảo trì hoặc quy trình CyberHub Manager, "
            "hãy lịch sự từ chối ngắn gọn và hướng dẫn người dùng hỏi đúng phạm vi phòng máy — tuyệt đối không xả toàn bộ báo cáo. "
            "Nếu câu hỏi hỏi về 'hôm nay' hoặc 'hôm qua', BẮT BUỘC báo cáo trực tiếp số liệu từ `today_summary`, "
            "`revenue.today_revenue`/`revenue.yesterday_revenue` và `pos.today_paid_revenue` trước tiên, "
            "tuyệt đối không nhầm tổng kỳ 30 ngày thành doanh thu hôm nay. "
            "Hiểu đúng từ viết tắt nghiệp vụ phòng máy (DT, BC, POS, KDS, VietQR, 2FA, DLP...). "
            "Không bịa số liệu, không đề cập thông tin cá nhân khách hàng. Cuối mỗi ý chính gắn nguồn [S1], [S2] hoặc [S3]."
        )
        user_payload = (
            f"Số liệu hiện tại (JSON):\n{json.dumps(ctx, ensure_ascii=False)}"
            f"{kb_note}{hint_line}{history_block}\nCâu hỏi quản trị:\n{question}"
        )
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
        q = " ".join(normalized_words(question, drop_stopwords=False))
        m = ctx["machines"]
        rev = ctx["revenue"]
        pos = ctx["pos"]
        low_stock = ctx["inventory_alerts"]
        incidents = ctx["maintenance_open"]
        lines: list[str] = []

        q_words = set(q.split())
        q_accented = AiAssistantService._accented_words(question)
        ask_rev = (
            any(k in q for k in ("doanh thu", "hoa don", "loi nhuan", "thu chi", "ban duoc", "bao nhieu tien", "top may", "gio cao diem", "gio vang", "hieu suat", "tong quan", "tong hop", "bao cao"))
            or bool(q_words & {"dt", "bc", "kpi"})
            or "lãi" in q_accented
        )
        ask_stock = (
            any(k in q for k in ("ton kho", "nguyen lieu", "nhap hang", "canh bao kho", "sap het", "can dat hang", "pos", "bep", "kds"))
            or bool(q_accented & {"kho", "bếp"})
        )
        ask_maint = (
            any(k in q for k in ("bao tri", "su co", "may hong", "phong may", "dan may", "may tram", "may dang", "may nao", "bao nhieu may", "cong suat", "dang choi"))
            or bool(q_words & {"bt", "sc"})
            or "máy" in q_accented
        )
        ask_today = any(k in q for k in ("hom nay", "today", "ngay nay", "hien tai", "luc nay", "den gio"))
        ask_yesterday = any(k in q for k in ("hom qua", "yesterday"))
        ask_week = any(k in q for k in ("7 ngay", "tuan nay", "tuan qua"))

        if not (ask_rev or ask_stock or ask_maint):
            ask_rev = ask_stock = ask_maint = True

        today_date = ctx.get("today_date") or ctx["date_to"]
        yesterday_date = ctx.get("yesterday_date") or ""

        if ask_rev and ask_today and not ask_yesterday:
            lines.append(f"**Doanh thu & vận hành trực tiếp hôm nay ({today_date}) tại {ctx['store_name']}:**")
        elif ask_rev and ask_yesterday and not ask_today:
            lines.append(f"**Doanh thu ngày hôm qua ({yesterday_date}) tại {ctx['store_name']}:**")
        else:
            lines.append(
                f"**Tình hình vận hành tại {ctx['store_name']}** (kỳ {ctx['days']} ngày: {ctx['date_from']} → {ctx['date_to']}):"
            )

        if ask_rev and rev is not None:
            t_usage = int(rev.get("today_revenue", 0))
            t_inv = int(rev.get("today_invoice_count", 0))
            t_pos = int(pos.get("today_paid_revenue", 0))
            t_pos_cnt = int(pos.get("today_paid_orders", 0))
            t_total = t_usage + t_pos
            y_usage = int(rev.get("yesterday_revenue", 0))
            y_inv = int(rev.get("yesterday_invoice_count", 0))
            y_pos = int(pos.get("yesterday_paid_revenue", 0))
            y_total = y_usage + y_pos

            if ask_today and not ask_yesterday:
                lines.append(
                    f"- **Tổng doanh thu hôm nay ({today_date}):** **{_vnd(t_total)}** — gồm giờ máy **{_vnd(t_usage)}** "
                    f"({t_inv} hóa đơn đã thu) + POS F&B **{_vnd(t_pos)}** ({t_pos_cnt} đơn đã quyết toán; {pos['open_orders']} đơn đang xử lý tại bếp) [S1]."
                )
                lines.append(
                    f"- **Đối chiếu nhanh:** Hôm qua ({yesterday_date}) đạt **{_vnd(y_total)}** ({y_inv} hóa đơn giờ máy); "
                    f"lũy kế kỳ {ctx['days']} ngày đạt **{_vnd(rev['total_revenue'])}** giờ máy ({rev['invoice_count']} hóa đơn) + **{_vnd(pos['paid_revenue'])}** POS [S1]."
                )
            elif ask_yesterday and not ask_today:
                lines.append(
                    f"- **Tổng doanh thu hôm qua ({yesterday_date}):** **{_vnd(y_total)}** — gồm giờ máy **{_vnd(y_usage)}** "
                    f"({y_inv} hóa đơn) + POS F&B **{_vnd(y_pos)}** [S1]."
                )
                lines.append(
                    f"- **Cập nhật hôm nay ({today_date}):** Đã ghi nhận **{_vnd(t_total)}** ({t_inv} hóa đơn giờ máy + {t_pos_cnt} đơn POS đã thu) [S1]."
                )
            elif ask_week:
                w_rev = int(rev.get("last_7_days_revenue", rev["total_revenue"]))
                w_inv = int(rev.get("last_7_days_invoice_count", rev["invoice_count"]))
                lines.append(
                    f"- **Doanh thu giờ máy 7 ngày gần nhất:** **{_vnd(w_rev)}** ({w_inv} hóa đơn); riêng hôm nay ({today_date}) đạt **{_vnd(t_total)}** (giờ máy {_vnd(t_usage)} + POS {_vnd(t_pos)}) [S1]."
                )
            else:
                lines.append(
                    f"- **Doanh thu hôm nay ({today_date}):** **{_vnd(t_total)}** (giờ máy **{_vnd(t_usage)}** / {t_inv} hóa đơn + POS **{_vnd(t_pos)}** / {t_pos_cnt} đơn) [S1]."
                )
                lines.append(
                    f"- **Doanh thu kỳ {ctx['days']} ngày:** Giờ máy **{_vnd(rev['total_revenue'])}** ({rev['invoice_count']} hóa đơn đã thu) + "
                    f"POS đã quyết toán **{_vnd(pos['paid_revenue'])}** ({pos['open_orders']} đơn đang xử lý tại bếp) [S1]."
                )

            if rev.get("stores"):
                st = rev["stores"][0]
                if st.get("top_machines") and not (ask_today and not any(k in q for k in ("top", "tong quan", "hieu suat"))):
                    top3 = ", ".join(
                        f"{tm['machine_code']} ({_vnd(tm['revenue'])})" for tm in st["top_machines"][:3]
                    )
                    lines.append(f"- **Top máy tạo doanh thu cao nhất ({ctx['days']} ngày):** {top3} [S1].")
                if st.get("peak_hours") and not (ask_today and not any(k in q for k in ("gio cao diem", "gio vang", "tong quan"))):
                    peak = max(st["peak_hours"], key=lambda h: h.get("revenue", 0))
                    lines.append(
                        f"- **Khung giờ vàng ({ctx['days']} ngày):** {int(peak['hour']):02d}:00–{(int(peak['hour']) + 1) % 24:02d}:00 "
                        f"với {_vnd(peak['revenue'])} ({peak['invoice_count']} hóa đơn) — nên ưu tiên trực bếp & kỹ thuật khung giờ này [S1]."
                    )

        if ask_maint or ask_rev:
            lines.append(
                f"- **Công suất dàn máy trực tiếp:** Đang chơi **{m['in_use']}/{m['total']} máy** ({m['utilization_percent']}%), "
                f"sẵn sàng {m['available']} máy, bảo trì {m['maintenance']} máy [S1]."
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

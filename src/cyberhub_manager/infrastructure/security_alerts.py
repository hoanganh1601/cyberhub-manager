"""Real-time Security Alerting Dispatcher (Telegram Bot API + Signed Generic Webhook).

Dispatches immediate (< 3s) high-priority security alerts to the Director / SOC team without
blocking API request threads and without ever leaking raw customer PII (phone, email, CCCD).

Monitored triggers:
  - BULK_PHONE_REVEAL (auto-detected when >= 3 reveals occur within 15 minutes per employee)
  - CUSTOMER_PHONE_REVEAL_BLOCKED / DLP_SESSION_AUTO_REVOKED / CUSTOMER_SEARCH_RATE_LIMITED
  - INVOICE_EXPORT_CSV / INVOICE_EXPORT_RATE_LIMITED
  - LOGIN_BRUTE_FORCE_BLOCKED
  - VIETQR_BANK_ACCOUNT_UPDATE
  - EMPLOYEE_SAVE / EMPLOYEE_PASSWORD_RESET / MANAGER_STORE_ASSIGN / MANAGER_STORE_REVOKE
  - EMPLOYEE_2FA_DISABLED / EMPLOYEE_2FA_ADMIN_RESET / EMPLOYEE_2FA_RECOVERY_CODE_USED
  - BACKOFFICE_IP_BLOCKED
"""

from __future__ import annotations

from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import logging
from threading import BoundedSemaphore, Lock, Thread
import time
from typing import Any
from urllib import request as urllib_request

logger = logging.getLogger(__name__)
VN_TZ = timezone(timedelta(hours=7))

# Events that trigger real-time alerts immediately
ALERT_EVENT_CATALOG: dict[str, tuple[str, str]] = {
    "BULK_PHONE_REVEAL": ("HIGH", "Nhân viên mở xem SĐT khách hàng bất thường (Bulk Phone Reveal)"),
    "CUSTOMER_PHONE_REVEAL_BLOCKED": ("HIGH", "Chặn DLP: Mở xem SĐT khách vượt ngưỡng"),
    "DLP_SESSION_AUTO_REVOKED": ("CRITICAL", "Chặn DLP: Tự động cắt phiên do nghi hút dữ liệu"),
    "CUSTOMER_SEARCH_RATE_LIMITED": ("HIGH", "Chặn DLP: Quét danh sách khách vượt ngưỡng"),
    "INVOICE_EXPORT_CSV": ("MEDIUM", "Xuất tệp CSV danh sách hóa đơn"),
    "INVOICE_EXPORT_RATE_LIMITED": ("HIGH", "Chặn DLP: Xuất CSV hóa đơn vượt ngưỡng"),
    "LOGIN_BRUTE_FORCE_BLOCKED": ("HIGH", "Phát hiện tấn công dò mật khẩu liên tiếp (Brute-Force)"),
    "VIETQR_BANK_ACCOUNT_UPDATE": ("CRITICAL", "Thay đổi số tài khoản ngân hàng nhận tiền VietQR"),
    "EMPLOYEE_SAVE": ("HIGH", "Tạo mới / thay đổi vai trò tài khoản nhân viên"),
    "EMPLOYEE_PASSWORD_RESET": ("HIGH", "ADMIN đặt lại mật khẩu nhân viên"),
    "EMPLOYEE_2FA_DISABLED": ("HIGH", "Nhân sự tắt xác thực 2 lớp (2FA)"),
    "EMPLOYEE_2FA_ADMIN_RESET": ("CRITICAL", "ADMIN đặt lại 2FA khẩn cấp & thu hồi phiên"),
    "EMPLOYEE_2FA_RECOVERY_CODE_USED": ("HIGH", "Đăng nhập bằng mã khôi phục 2FA dự phòng"),
    "MANAGER_STORE_ASSIGN": ("HIGH", "Phân công Quản lý thêm cơ sở"),
    "MANAGER_STORE_REVOKE": ("HIGH", "Thu hồi phân công cơ sở của Quản lý"),
    "BACKOFFICE_IP_BLOCKED": ("HIGH", "Chặn Zero-Trust: Truy cập Backoffice từ IP lạ ngoài VLAN/VPN"),
    "WEBHOOK_AUTH_FAILED_BURST": ("HIGH", "Phát hiện spam giả mạo chữ ký Webhook liên tiếp"),
    "AI_ASSISTANT_RATE_LIMITED": ("MEDIUM", "Tài khoản vượt giới hạn tần suất gọi Trợ lý Gemini AI"),
}

_CRITICAL_NO_COOLDOWN: frozenset[str] = frozenset(
    {
        "DLP_SESSION_AUTO_REVOKED",
        "VIETQR_BANK_ACCOUNT_UPDATE",
        "EMPLOYEE_2FA_ADMIN_RESET",
    }
)

_SENSITIVE_DETAIL_KEYS: frozenset[str] = frozenset(
    {
        "phone",
        "email",
        "national_id",
        "cccd",
        "password",
        "token",
        "access_token",
        "refresh_token",
        "secret",
        "totp_secret",
    }
)


@dataclass(frozen=True, slots=True)
class SecurityAlertEvent:
    code: str
    severity: str
    title: str
    timestamp_vn: str
    actor_id: int | None
    actor_username: str | None
    actor_role: str | None
    store_id: int | None
    entity_id: int | None
    client_ip: str | None
    details: dict[str, Any]


SenderFunc = Callable[[str, dict[str, Any], dict[str, str]], None]


def _default_http_post(url: str, body: dict[str, Any], headers: dict[str, str]) -> None:
    if not url.startswith(("https://", "http://")):
        raise ValueError("Alert destination URL must use http:// or https://")
    raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib_request.Request(
        url,
        data=raw,
        method="POST",
        headers={"Content-Type": "application/json; charset=utf-8", **headers},
    )
    with urllib_request.urlopen(req, timeout=3.0) as resp:  # noqa: S310  # nosec B310
        resp.read(256)


def _scrub_details(details: dict[str, Any] | None) -> dict[str, Any]:
    if not details:
        return {}
    clean: dict[str, Any] = {}
    for k, v in details.items():
        if str(k).strip().lower() in _SENSITIVE_DETAIL_KEYS:
            clean[str(k)] = "[REDACTED]"
        else:
            clean[str(k)] = v
    return clean


def format_alert_text(event: SecurityAlertEvent) -> str:
    icon = "🚨" if event.severity in ("CRITICAL", "HIGH") else "⚠️"
    lines = [
        f"{icon} [CYBERHUB SECURITY · {event.severity}] {event.title}",
        f"• Mã sự kiện: {event.code}",
        f"• Thời điểm (VN): {event.timestamp_vn}",
    ]
    if event.actor_username or event.actor_id is not None:
        actor_desc = event.actor_username or f"employee#{event.actor_id}"
        role_part = f" ({event.actor_role})" if event.actor_role else ""
        lines.append(f"• Tài khoản: {actor_desc}{role_part}")
    if event.store_id is not None:
        lines.append(f"• Cơ sở ID: #{event.store_id}")
    if event.entity_id is not None:
        lines.append(f"• Đối tượng ID: #{event.entity_id}")
    if event.client_ip:
        lines.append(f"• Địa chỉ IP: {event.client_ip}")
    if event.details:
        summary = ", ".join(f"{k}={v}" for k, v in event.details.items())
        lines.append(f"• Chi tiết: {summary}")
    return "\n".join(lines)


class SecurityAlertDispatcher:
    """Thread-safe, non-blocking security alert dispatcher with deduplication and bulk-reveal detection."""

    def __init__(
        self,
        *,
        telegram_bot_token: str = "",
        telegram_chat_id: str = "",
        webhook_url: str = "",
        webhook_secret: str = "",
        cooldown_seconds: int = 15,
        bulk_reveal_threshold: int = 3,
        bulk_reveal_window_seconds: int = 900,
        sender: SenderFunc | None = None,
        sync_delivery: bool = False,
    ) -> None:
        self._tg_token = (telegram_bot_token or "").strip()
        self._tg_chat_id = (telegram_chat_id or "").strip()
        self._webhook_url = (webhook_url or "").strip()
        self._webhook_secret = (webhook_secret or "").strip()
        self._cooldown = max(0, int(cooldown_seconds))
        self._bulk_threshold = max(2, int(bulk_reveal_threshold))
        self._bulk_window = max(60, int(bulk_reveal_window_seconds))
        self._sender: SenderFunc = sender or _default_http_post
        self._sync_delivery = sync_delivery

        self._lock = Lock()
        self._inflight = BoundedSemaphore(8)
        self._last_sent: dict[tuple[str, int | str], float] = {}
        self._reveal_history: dict[int, deque[float]] = {}
        self._recent_events: deque[SecurityAlertEvent] = deque(maxlen=100)

    @property
    def enabled(self) -> bool:
        return bool((self._tg_token and self._tg_chat_id) or self._webhook_url)

    def recent_alerts(self) -> list[SecurityAlertEvent]:
        with self._lock:
            return list(self._recent_events)

    def _should_dispatch(self, code: str, key_scope: int | str) -> bool:
        if code in _CRITICAL_NO_COOLDOWN or self._cooldown <= 0:
            return True
        now = time.monotonic()
        dedup_key = (code, key_scope)
        with self._lock:
            prev = self._last_sent.get(dedup_key)
            if prev is not None and (now - prev) < self._cooldown:
                return False
            self._last_sent[dedup_key] = now
            return True

    def _deliver(self, event: SecurityAlertEvent) -> None:
        text = format_alert_text(event)
        if self._tg_token and self._tg_chat_id:
            tg_url = f"https://api.telegram.org/bot{self._tg_token}/sendMessage"
            tg_body = {
                "chat_id": self._tg_chat_id,
                "text": text,
                "disable_web_page_preview": True,
            }
            try:
                self._sender(tg_url, tg_body, {})
            except Exception as exc:  # noqa: BLE001
                logger.warning("Failed to dispatch Telegram security alert (%s): %s", event.code, exc)

        if self._webhook_url:
            wh_body = {
                "text": text,
                "content": text,  # Discord compatibility
                "event": {
                    "code": event.code,
                    "severity": event.severity,
                    "title": event.title,
                    "timestamp_vn": event.timestamp_vn,
                    "actor_id": event.actor_id,
                    "actor_username": event.actor_username,
                    "actor_role": event.actor_role,
                    "store_id": event.store_id,
                    "entity_id": event.entity_id,
                    "client_ip": event.client_ip,
                    "details": event.details,
                },
            }
            headers: dict[str, str] = {}
            if self._webhook_secret:
                raw = json.dumps(wh_body, ensure_ascii=False).encode("utf-8")
                sig = hmac.new(self._webhook_secret.encode("utf-8"), raw, hashlib.sha256).hexdigest()
                headers["X-CyberHub-Alert-Signature"] = f"sha256={sig}"
            try:
                self._sender(self._webhook_url, wh_body, headers)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Failed to dispatch Webhook security alert (%s): %s", event.code, exc)

    def emit(
        self,
        *,
        code: str,
        actor: Any = None,
        entity_id: int | None = None,
        client_ip: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> bool:
        meta = ALERT_EVENT_CATALOG.get(code)
        if meta is None:
            return False
        severity, title = meta
        actor_id = getattr(actor, "employee_id", None) if actor is not None else None
        actor_username = getattr(actor, "username", None) if actor is not None else None
        actor_role = str(getattr(actor, "role", "")) or None if actor is not None else None
        store_id = getattr(actor, "store_id", None) if actor is not None else None

        scope: int | str = actor_id if actor_id is not None else (client_ip or "anon")
        if not self._should_dispatch(code, scope):
            return False

        event = SecurityAlertEvent(
            code=code,
            severity=severity,
            title=title,
            timestamp_vn=datetime.now(VN_TZ).replace(microsecond=0).isoformat(),
            actor_id=actor_id,
            actor_username=actor_username,
            actor_role=actor_role,
            store_id=store_id,
            entity_id=entity_id,
            client_ip=client_ip,
            details=_scrub_details(details),
        )
        with self._lock:
            self._recent_events.append(event)

        if not self.enabled:
            return True

        if self._sync_delivery:
            self._deliver(event)
            return True

        if not self._inflight.acquire(blocking=False):
            logger.warning("Security alert dispatch queue saturated; dropping %s", code)
            return False

        def _worker() -> None:
            try:
                self._deliver(event)
            finally:
                self._inflight.release()

        Thread(target=_worker, name=f"cyberhub-alert-{code}", daemon=True).start()
        return True

    def notify_audit_event(
        self,
        *,
        action: str,
        actor: Any = None,
        entity_id: int | None = None,
        client_ip: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> bool:
        """Inspect an audit action: detect rolling BULK_PHONE_REVEAL and dispatch configured alerts."""
        if action == "CUSTOMER_PHONE_REVEAL" and actor is not None:
            emp_id = getattr(actor, "employee_id", None)
            if emp_id is not None:
                now = time.monotonic()
                with self._lock:
                    q = self._reveal_history.setdefault(int(emp_id), deque())
                    cutoff = now - self._bulk_window
                    while q and q[0] < cutoff:
                        q.popleft()
                    q.append(now)
                    count = len(q)
                if count >= self._bulk_threshold:
                    return self.emit(
                        code="BULK_PHONE_REVEAL",
                        actor=actor,
                        entity_id=entity_id,
                        client_ip=client_ip,
                        details={"reveal_count_window": count, **(details or {})},
                    )
            return False

        return self.emit(
            code=action,
            actor=actor,
            entity_id=entity_id,
            client_ip=client_ip,
            details=details,
        )

"""Environment-backed configuration for the FastAPI v1 presentation adapter."""

from __future__ import annotations

from dataclasses import dataclass
import logging
import os
import secrets
from typing import Any

from dotenv import load_dotenv

logger = logging.getLogger(__name__)

_STRICT_SPA_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob: https:; "
    "font-src 'self' data:; "
    "connect-src 'self'; "
    "frame-src 'self' https:; "
    "object-src 'none'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self'"
)
_DEMO_SPA_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob: https:; "
    "font-src 'self' data:; "
    "connect-src 'self'; "
    "frame-src 'self' https:; "
    "object-src 'none'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self'"
)


def _bool_env(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    norm = raw.strip().lower()
    if norm == "true":
        return True
    if norm == "false":
        return False
    raise RuntimeError(f"{name} must be true or false")


def _int_env(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.getenv(name)
    if raw is None:
        return default
    try:
        value = int(raw)
    except ValueError as exc:
        raise RuntimeError(f"{name} must be an integer") from exc
    if value < minimum:
        raise RuntimeError(f"{name} must be >= {minimum}")
    return value


@dataclass(frozen=True, slots=True)
class ApiSettings:
    mode: str  # "demo" | "mysql"
    jwt_secret: str
    access_ttl_minutes: int
    refresh_ttl_days: int
    cookie_secure: bool
    rbac_policy: str  # "legacy" | "separated"
    cors_origins: tuple[str, ...]
    redis_url: str | None
    rate_limit_enabled: bool
    login_rate_limit_attempts: int
    login_rate_limit_window_seconds: int
    register_rate_limit_attempts: int
    register_rate_limit_window_seconds: int
    sse_heartbeat_seconds: float
    email_verification_enabled: bool
    docs_enabled: bool = True
    hsts_enabled: bool = False
    hsts_max_age: int = 31536000
    spa_csp_policy: str = _STRICT_SPA_CSP
    vietqr_webhook_secret: str = ""
    trusted_proxies: tuple[str, ...] = ()
    # Active Anti-Scraping / DLP limits (per employee)
    phone_reveal_rate_limit_attempts: int = 10
    phone_reveal_rate_limit_window_seconds: int = 900
    phone_reveal_daily_limit: int = 30
    dlp_auto_revoke_on_scraping: bool = True
    customer_search_rate_limit_attempts: int = 40
    customer_search_rate_limit_window_seconds: int = 60
    invoice_export_rate_limit_attempts: int = 5
    invoice_export_rate_limit_window_seconds: int = 600
    # Zero-Trust Backoffice Access Controls
    require_privileged_2fa: bool = False
    backoffice_allowed_ips: tuple[str, ...] = ()
    # Real-time Security Alerting (Telegram Bot / Signed Webhook)
    alert_telegram_bot_token: str = ""
    alert_telegram_chat_id: str = ""
    alert_webhook_url: str = ""
    alert_webhook_secret: str = ""
    alert_cooldown_seconds: int = 15
    # Public Webhook & Gemini AI Assistant Quota Rate Limits
    webhook_rate_limit_attempts: int = 60
    webhook_rate_limit_window_seconds: int = 60
    webhook_invalid_sig_limit: int = 10
    ai_chat_rate_limit_attempts: int = 20
    ai_chat_rate_limit_window_seconds: int = 600
    portal_ai_chat_rate_limit_attempts: int = 15
    portal_ai_chat_rate_limit_window_seconds: int = 600


def load_api_settings(overrides: dict[str, Any] | None = None) -> ApiSettings:
    load_dotenv()
    ov = overrides or {}
    mode = str(ov.get("mode") or os.getenv("CYBERHUB_API_MODE") or os.getenv("CYBERHUB_WEB_MODE") or "demo").lower()
    if mode not in ("demo", "mysql"):
        raise RuntimeError("CYBERHUB_API_MODE must be demo or mysql")

    configured_secret = (
        ov.get("jwt_secret")
        or os.getenv("CYBERHUB_JWT_SECRET")
        or os.getenv("CYBERHUB_SECRET_KEY")
    )
    if mode == "mysql" and (not configured_secret or len(str(configured_secret).strip()) < 32):
        raise RuntimeError(
            "MySQL API mode requires a stable CYBERHUB_JWT_SECRET (or CYBERHUB_SECRET_KEY) >= 32 characters"
        )
    jwt_secret = str(configured_secret or secrets.token_hex(32)).strip()

    configured_pii_key = (
        ov.get("pii_encryption_key")
        if "pii_encryption_key" in ov
        else os.getenv("CYBERHUB_PII_ENCRYPTION_KEY")
    )
    pii_key_str = str(configured_pii_key or "").strip()
    if mode == "mysql":
        if len(pii_key_str) < 32:
            raise RuntimeError(
                "MySQL API mode requires a dedicated CYBERHUB_PII_ENCRYPTION_KEY >= 32 characters"
            )
        if pii_key_str == jwt_secret:
            raise RuntimeError(
                "CYBERHUB_PII_ENCRYPTION_KEY must be distinct from CYBERHUB_JWT_SECRET "
                "so rotating JWT secrets never breaks encrypted CCCD or 2FA records"
            )

    rbac_policy = str(ov.get("rbac_policy") or os.getenv("CYBERHUB_RBAC_POLICY", "separated")).lower()
    if rbac_policy not in ("legacy", "separated"):
        raise RuntimeError("CYBERHUB_RBAC_POLICY must be legacy or separated")

    raw_origins = ov.get("cors_origins")
    if raw_origins is None:
        raw_env = os.getenv("CYBERHUB_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
        cors_origins = tuple(item.strip() for item in raw_env.split(",") if item.strip())
    else:
        cors_origins = tuple(raw_origins)

    redis_url = ov.get("redis_url") if "redis_url" in ov else os.getenv("REDIS_URL")
    if redis_url is not None and not str(redis_url).strip():
        redis_url = None

    # In production MySQL mode, default to Secure cookies, HSTS, and hidden OpenAPI docs
    # unless explicitly overridden by environment variables (e.g. local HTTP Docker testing).
    is_prod_mode = mode == "mysql"
    cookie_secure = bool(ov.get("cookie_secure", _bool_env("CYBERHUB_COOKIE_SECURE", is_prod_mode)))
    if is_prod_mode and not cookie_secure:
        logger.warning(
            "CyberHub API running in mysql mode with CYBERHUB_COOKIE_SECURE=false; "
            "enable HTTPS and CYBERHUB_COOKIE_SECURE=true in production."
        )
    docs_enabled = bool(ov.get("docs_enabled", _bool_env("CYBERHUB_API_DOCS_ENABLED", not is_prod_mode)))
    hsts_enabled = bool(ov.get("hsts_enabled", _bool_env("CYBERHUB_HSTS_ENABLED", cookie_secure)))
    hsts_max_age = int(ov.get("hsts_max_age", _int_env("CYBERHUB_HSTS_MAX_AGE", 31536000, minimum=0)))
    default_csp = _STRICT_SPA_CSP if is_prod_mode else _DEMO_SPA_CSP
    spa_csp_policy = str(ov.get("spa_csp_policy") or os.getenv("CYBERHUB_CSP_POLICY") or default_csp).strip()
    default_vietqr_secret = "" if is_prod_mode else "demo-vietqr-webhook-secret"
    vietqr_webhook_secret = str(
        ov.get("vietqr_webhook_secret")
        if "vietqr_webhook_secret" in ov
        else os.getenv("CYBERHUB_VIETQR_WEBHOOK_SECRET", default_vietqr_secret)
    ).strip()

    raw_proxies = ov.get("trusted_proxies")
    if raw_proxies is None:
        env_proxies = os.getenv("CYBERHUB_TRUSTED_PROXIES", "")
        trusted_proxies = tuple(item.strip() for item in env_proxies.split(",") if item.strip())
    elif isinstance(raw_proxies, str):
        trusted_proxies = tuple(item.strip() for item in raw_proxies.split(",") if item.strip())
    else:
        trusted_proxies = tuple(str(item).strip() for item in raw_proxies if str(item).strip())

    raw_bo_ips = ov.get("backoffice_allowed_ips")
    if raw_bo_ips is None:
        env_bo_ips = os.getenv("CYBERHUB_BACKOFFICE_ALLOWED_IPS", "")
        backoffice_allowed_ips = tuple(item.strip() for item in env_bo_ips.split(",") if item.strip())
    elif isinstance(raw_bo_ips, str):
        backoffice_allowed_ips = tuple(item.strip() for item in raw_bo_ips.split(",") if item.strip())
    else:
        backoffice_allowed_ips = tuple(str(item).strip() for item in raw_bo_ips if str(item).strip())

    return ApiSettings(
        mode=mode,
        jwt_secret=jwt_secret,
        access_ttl_minutes=int(ov.get("access_ttl_minutes", _int_env("CYBERHUB_JWT_ACCESS_MINUTES", 15))),
        refresh_ttl_days=int(ov.get("refresh_ttl_days", _int_env("CYBERHUB_JWT_REFRESH_DAYS", 14))),
        cookie_secure=cookie_secure,
        rbac_policy=rbac_policy,
        cors_origins=cors_origins,
        redis_url=redis_url,
        rate_limit_enabled=bool(
            ov.get("rate_limit_enabled", _bool_env("CYBERHUB_LOGIN_RATE_LIMIT_ENABLED", True))
        ),
        login_rate_limit_attempts=int(
            ov.get("login_rate_limit_attempts", _int_env("CYBERHUB_LOGIN_RATE_LIMIT_ATTEMPTS", 10))
        ),
        login_rate_limit_window_seconds=int(
            ov.get(
                "login_rate_limit_window_seconds",
                _int_env("CYBERHUB_LOGIN_RATE_LIMIT_WINDOW_SECONDS", 600),
            )
        ),
        register_rate_limit_attempts=int(
            ov.get("register_rate_limit_attempts", _int_env("CYBERHUB_REGISTER_RATE_LIMIT_ATTEMPTS", 5))
        ),
        register_rate_limit_window_seconds=int(
            ov.get(
                "register_rate_limit_window_seconds",
                _int_env("CYBERHUB_REGISTER_RATE_LIMIT_WINDOW_SECONDS", 600),
            )
        ),
        sse_heartbeat_seconds=float(ov.get("sse_heartbeat_seconds", 20.0)),
        email_verification_enabled=bool(
            ov.get(
                "email_verification_enabled",
                _bool_env(
                    "CYBERHUB_EMAIL_VERIFICATION",
                    bool(os.getenv("CYBERHUB_SMTP_HOST") and os.getenv("CYBERHUB_EMAIL_TOKEN_SECRET")),
                ),
            )
        ),
        docs_enabled=docs_enabled,
        hsts_enabled=hsts_enabled,
        hsts_max_age=hsts_max_age,
        spa_csp_policy=spa_csp_policy,
        vietqr_webhook_secret=vietqr_webhook_secret,
        trusted_proxies=trusted_proxies,
        phone_reveal_rate_limit_attempts=int(
            ov.get(
                "phone_reveal_rate_limit_attempts",
                _int_env("CYBERHUB_PHONE_REVEAL_LIMIT", 10),
            )
        ),
        phone_reveal_rate_limit_window_seconds=int(
            ov.get(
                "phone_reveal_rate_limit_window_seconds",
                _int_env("CYBERHUB_PHONE_REVEAL_WINDOW_SECONDS", 900),
            )
        ),
        phone_reveal_daily_limit=int(
            ov.get(
                "phone_reveal_daily_limit",
                _int_env("CYBERHUB_PHONE_REVEAL_DAILY_LIMIT", 30),
            )
        ),
        dlp_auto_revoke_on_scraping=bool(
            ov.get(
                "dlp_auto_revoke_on_scraping",
                _bool_env("CYBERHUB_DLP_AUTO_REVOKE_ON_SCRAPING", True),
            )
        ),
        customer_search_rate_limit_attempts=int(
            ov.get(
                "customer_search_rate_limit_attempts",
                _int_env("CYBERHUB_CUSTOMER_SEARCH_LIMIT", 40),
            )
        ),
        customer_search_rate_limit_window_seconds=int(
            ov.get(
                "customer_search_rate_limit_window_seconds",
                _int_env("CYBERHUB_CUSTOMER_SEARCH_WINDOW_SECONDS", 60),
            )
        ),
        invoice_export_rate_limit_attempts=int(
            ov.get(
                "invoice_export_rate_limit_attempts",
                _int_env("CYBERHUB_INVOICE_EXPORT_LIMIT", 5),
            )
        ),
        invoice_export_rate_limit_window_seconds=int(
            ov.get(
                "invoice_export_rate_limit_window_seconds",
                _int_env("CYBERHUB_INVOICE_EXPORT_WINDOW_SECONDS", 600),
            )
        ),
        require_privileged_2fa=bool(
            ov.get(
                "require_privileged_2fa",
                _bool_env("CYBERHUB_REQUIRE_PRIVILEGED_2FA", False),
            )
        ),
        backoffice_allowed_ips=backoffice_allowed_ips,
        alert_telegram_bot_token=str(
            ov.get("alert_telegram_bot_token", os.getenv("CYBERHUB_ALERT_TELEGRAM_BOT_TOKEN", ""))
        ).strip(),
        alert_telegram_chat_id=str(
            ov.get("alert_telegram_chat_id", os.getenv("CYBERHUB_ALERT_TELEGRAM_CHAT_ID", ""))
        ).strip(),
        alert_webhook_url=str(
            ov.get("alert_webhook_url", os.getenv("CYBERHUB_ALERT_WEBHOOK_URL", ""))
        ).strip(),
        alert_webhook_secret=str(
            ov.get("alert_webhook_secret", os.getenv("CYBERHUB_ALERT_WEBHOOK_SECRET", ""))
        ).strip(),
        alert_cooldown_seconds=int(
            ov.get(
                "alert_cooldown_seconds",
                _int_env("CYBERHUB_ALERT_COOLDOWN_SECONDS", 15, minimum=0),
            )
        ),
        webhook_rate_limit_attempts=int(
            ov.get(
                "webhook_rate_limit_attempts",
                _int_env("CYBERHUB_WEBHOOK_RATE_LIMIT", 60),
            )
        ),
        webhook_rate_limit_window_seconds=int(
            ov.get(
                "webhook_rate_limit_window_seconds",
                _int_env("CYBERHUB_WEBHOOK_WINDOW_SECONDS", 60),
            )
        ),
        webhook_invalid_sig_limit=int(
            ov.get(
                "webhook_invalid_sig_limit",
                _int_env("CYBERHUB_WEBHOOK_INVALID_SIG_LIMIT", 10),
            )
        ),
        ai_chat_rate_limit_attempts=int(
            ov.get(
                "ai_chat_rate_limit_attempts",
                _int_env("CYBERHUB_AI_CHAT_LIMIT", 20),
            )
        ),
        ai_chat_rate_limit_window_seconds=int(
            ov.get(
                "ai_chat_rate_limit_window_seconds",
                _int_env("CYBERHUB_AI_CHAT_WINDOW_SECONDS", 600),
            )
        ),
        portal_ai_chat_rate_limit_attempts=int(
            ov.get(
                "portal_ai_chat_rate_limit_attempts",
                _int_env("CYBERHUB_PORTAL_AI_CHAT_LIMIT", 15),
            )
        ),
        portal_ai_chat_rate_limit_window_seconds=int(
            ov.get(
                "portal_ai_chat_rate_limit_window_seconds",
                _int_env("CYBERHUB_PORTAL_AI_CHAT_WINDOW_SECONDS", 600),
            )
        ),
    )

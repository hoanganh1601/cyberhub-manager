"""Per-request runtime context, service composition, and demo workspace store for FastAPI."""

from __future__ import annotations

from contextvars import ContextVar
from datetime import datetime, timezone
from threading import RLock
from typing import Any

from cyberhub_manager.application.events import (
    InMemoryEventBroker,
    InMemoryRateLimiter,
    create_event_broker,
    create_rate_limiter,
    create_security_alert_dispatcher,
)
from cyberhub_manager.application.services.auth_session_service import AuthSessionService
from cyberhub_manager.application.services.bootstrap import create_service_bundle
from cyberhub_manager.application.services.seat_reservation_service import SeatReservationService
from cyberhub_manager.application.services.security_p2_service import SecurityP2Service
from cyberhub_manager.application.services.vietqr_payment_service import VietQrPaymentService
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.policies import CustomerSession
from cyberhub_manager.presentation.api.config import ApiSettings
from cyberhub_manager.presentation.api.demo_seeder import seed_rich_demo_workspace

_current_actor: ContextVar[EmployeeSession | None] = ContextVar(
    "cyberhub_api_current_actor", default=None
)
_current_customer: ContextVar[CustomerSession | None] = ContextVar(
    "cyberhub_api_current_customer", default=None
)


def get_current_actor() -> EmployeeSession | None:
    return _current_actor.get()


def set_current_actor(actor: EmployeeSession | None):
    return _current_actor.set(actor)


def reset_current_actor(token) -> None:
    _current_actor.reset(token)


def get_current_customer() -> CustomerSession | None:
    return _current_customer.get()


def set_current_customer(customer: CustomerSession | None):
    return _current_customer.set(customer)


def reset_current_customer(token) -> None:
    _current_customer.reset(token)


class ApiRuntime:
    """Shared application state attached to FastAPI `app.state.runtime`."""

    def __init__(self, settings: ApiSettings) -> None:
        self.settings = settings
        self.demo = settings.mode == "demo"
        self.broker: InMemoryEventBroker = create_event_broker(
            None if self.demo else settings.redis_url
        )
        self.rate_limiter: InMemoryRateLimiter = create_rate_limiter(
            None if self.demo else settings.redis_url
        )
        self.security_alerts = create_security_alert_dispatcher(
            telegram_bot_token=settings.alert_telegram_bot_token,
            telegram_chat_id=settings.alert_telegram_chat_id,
            webhook_url=settings.alert_webhook_url,
            webhook_secret=settings.alert_webhook_secret,
            cooldown_seconds=settings.alert_cooldown_seconds,
        )
        self.auth_sessions = AuthSessionService(
            secret=settings.jwt_secret,
            access_ttl_minutes=settings.access_ttl_minutes,
            refresh_ttl_days=settings.refresh_ttl_days,
            memory=self.demo,
        )
        self._demo_lock = RLock()
        self._services: Any = None
        if self.demo:
            self._services = create_service_bundle(mock=True)
        else:
            from cyberhub_manager.application.runtime import load_settings

            load_settings()
            self._services = create_service_bundle(
                mock=False, actor_provider=get_current_actor
            )
        self.vietqr = VietQrPaymentService(
            services=self._services,
            webhook_secret=settings.vietqr_webhook_secret,
            memory=self.demo,
            lock=self._demo_lock,
            actor_setter=set_current_actor,
            actor_resetter=reset_current_actor,
        )
        self.security_p2 = SecurityP2Service(
            services=self._services,
            auth_sessions=self.auth_sessions,
            memory=self.demo,
            lock=self._demo_lock,
        )
        self.reservations = SeatReservationService(
            services=self._services,
            vietqr=self.vietqr,
            memory=self.demo,
            lock=self._demo_lock,
        )
        if self.demo:
            seed_rich_demo_workspace(self)

    @property
    def services(self) -> Any:
        return self._services

    def demo_lock(self) -> RLock:
        return self._demo_lock

    def resolve_employee(self, employee_id: int, auth_version: int, store_id: int | None) -> EmployeeSession | None:
        if self._services.identity is None:
            return None
        return self._services.identity.resolve(employee_id, auth_version, store_id)

    def resolve_customer(self, customer_id: int, account_id: int, auth_version: int) -> CustomerSession | None:
        principal = CustomerSession(customer_id, account_id, "", "", auth_version)
        try:
            return self._services.portal.validate(principal)
        except Exception:  # noqa: BLE001
            return None

    def check_database_ready(self) -> bool:
        if self.demo:
            return True
        if self._services.identity is None:
            return False
        try:
            self._services.identity.resolve(1, 0, 1)
            return True
        except Exception:  # noqa: BLE001
            return False

    @staticmethod
    def utc_now() -> datetime:
        return datetime.now(timezone.utc)

"""Per-request runtime context, service composition, and demo workspace store for FastAPI."""

from __future__ import annotations

from contextvars import ContextVar
from datetime import datetime, timedelta, timezone
from threading import RLock
from typing import Any

from cyberhub_manager.application.events import (
    InMemoryEventBroker,
    InMemoryRateLimiter,
    create_event_broker,
    create_rate_limiter,
)
from cyberhub_manager.application.services.auth_session_service import AuthSessionService
from cyberhub_manager.application.services.bootstrap import create_service_bundle
from cyberhub_manager.application.services.vietqr_payment_service import VietQrPaymentService
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.policies import CustomerSession
from cyberhub_manager.presentation.api.config import ApiSettings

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
            self._seed_demo_game_leaderboard()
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

    @property
    def services(self) -> Any:
        return self._services

    def _seed_demo_game_leaderboard(self) -> None:
        """Seed lively demo leaderboard entries for non-test demo accounts without affecting nguyenvanan or hoangvanem."""
        games_svc = getattr(self._services, "games", None)
        repo = getattr(games_svc, "_repo", None)
        if repo is None or not hasattr(repo, "data") or repo.sessions:
            return
        now = datetime.now(timezone.utc).replace(microsecond=0)
        # Keep nguyenvanan (0 coins) and hoangvanem (3 spins left) untouched for tests & interactive demo.
        seed_tiers = (
            [(100, "100 xu", 5, 36), (50, "50 xu", 4, 18), (20, "20 xu", 3, 5)],
            [(50, "50 xu", 4, 40), (20, "20 xu", 3, 12), (20, "20 xu", 3, 3)],
            [(50, "50 xu", 4, 52), (10, "10 xu", 2, 10)],
        )
        candidates = [
            c.account.id
            for c in sorted(repo.data.customers.values(), key=lambda x: x.account.id)
            if c.account.username not in ("nguyenvanan", "hoangvanem")
        ]
        for account_id, draws in zip(candidates, seed_tiers):
            total = 0
            for coins, label, prize_index, hours_ago in draws:
                repo.insert_session(
                    None,
                    account_id=account_id,
                    game_id=repo.game.id,
                    prize_index=prize_index,
                    prize_label=label,
                    coins=coins,
                    created_at=now - timedelta(hours=hours_ago),
                )
                total += coins
            repo.set_balance(None, account_id, total)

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

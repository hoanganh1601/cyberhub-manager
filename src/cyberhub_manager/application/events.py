"""Application-layer boundary for real-time SSE event publishing and rate limiting."""

from __future__ import annotations

from typing import Any

from cyberhub_manager.infrastructure.event_broker import (
    BrokerEvent,
    InMemoryEventBroker,
    RedisEventBroker,
)
from cyberhub_manager.infrastructure.rate_limiter import (
    InMemoryRateLimiter,
    RateLimitDecision,
    RedisRateLimiter,
)
from cyberhub_manager.infrastructure.security_alerts import SecurityAlertDispatcher

__all__ = [
    "BrokerEvent",
    "InMemoryEventBroker",
    "InMemoryRateLimiter",
    "RateLimitDecision",
    "RedisEventBroker",
    "RedisRateLimiter",
    "SecurityAlertDispatcher",
    "create_event_broker",
    "create_rate_limiter",
    "create_security_alert_dispatcher",
    "publish_customer_event",
    "publish_store_event",
]


def create_event_broker(redis_url: str | None = None) -> InMemoryEventBroker:
    if redis_url and redis_url.strip():
        return RedisEventBroker(redis_url.strip())
    return InMemoryEventBroker()


def create_rate_limiter(redis_url: str | None = None) -> InMemoryRateLimiter:
    if redis_url and redis_url.strip():
        return RedisRateLimiter(redis_url.strip())
    return InMemoryRateLimiter()


def create_security_alert_dispatcher(
    *,
    telegram_bot_token: str = "",
    telegram_chat_id: str = "",
    webhook_url: str = "",
    webhook_secret: str = "",
    cooldown_seconds: int = 15,
) -> SecurityAlertDispatcher:
    return SecurityAlertDispatcher(
        telegram_bot_token=telegram_bot_token,
        telegram_chat_id=telegram_chat_id,
        webhook_url=webhook_url,
        webhook_secret=webhook_secret,
        cooldown_seconds=cooldown_seconds,
    )


def publish_store_event(
    broker: InMemoryEventBroker,
    store_id: int,
    event: str,
    payload: dict[str, Any],
) -> BrokerEvent:
    return broker.publish(f"store:{store_id}", event, {"store_id": store_id, **payload})


def publish_customer_event(
    broker: InMemoryEventBroker,
    account_id: int,
    event: str,
    payload: dict[str, Any],
) -> BrokerEvent:
    return broker.publish(f"customer:{account_id}", event, {"account_id": account_id, **payload})

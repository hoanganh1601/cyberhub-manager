"""Real-time event broker for SSE fan-out (In-Memory & optional Redis Pub/Sub).

Supports channel scoping (`store:<id>`, `customer:<id>`), replay via `Last-Event-ID`,
and seamless single-node fallback when Redis is not configured.
"""

from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import json
import logging
from threading import RLock
from typing import Any, AsyncIterator
from uuid import uuid4

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class BrokerEvent:
    id: str
    channel: str
    event: str
    payload: dict[str, Any]
    created_at: str

    def to_sse(self) -> str:
        body = json.dumps(
            {
                "id": self.id,
                "channel": self.channel,
                "event": self.event,
                "payload": self.payload,
                "created_at": self.created_at,
            },
            ensure_ascii=False,
        )
        return f"id: {self.id}\nevent: {self.event}\ndata: {body}\n\n"

    def to_json(self) -> str:
        return json.dumps(asdict(self), ensure_ascii=False)

    @classmethod
    def from_json(cls, raw: str) -> "BrokerEvent":
        data = json.loads(raw)
        return cls(
            id=str(data["id"]),
            channel=str(data["channel"]),
            event=str(data["event"]),
            payload=dict(data.get("payload") or {}),
            created_at=str(data["created_at"]),
        )


class InMemoryEventBroker:
    """Thread-safe local event broker with bounded replay ring buffer per channel."""

    def __init__(self, *, history_size: int = 200) -> None:
        self._lock = RLock()
        self._history_size = history_size
        self._history: dict[str, deque[BrokerEvent]] = {}
        self._subscribers: dict[str, set[tuple[asyncio.AbstractEventLoop, asyncio.Queue[BrokerEvent]]]] = {}

    def publish(self, channel: str, event: str, payload: dict[str, Any]) -> BrokerEvent:
        item = BrokerEvent(
            id=uuid4().hex,
            channel=channel,
            event=event,
            payload=dict(payload),
            created_at=datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        )
        with self._lock:
            buf = self._history.setdefault(channel, deque(maxlen=self._history_size))
            buf.append(item)
            targets = list(self._subscribers.get(channel, ()))
        for loop, queue in targets:
            if not loop.is_closed():
                try:
                    loop.call_soon_threadsafe(self._safe_put, queue, item)
                except RuntimeError:
                    # Event loop closed concurrently while client disconnected.
                    pass
        return item

    @staticmethod
    def _safe_put(queue: asyncio.Queue[BrokerEvent], item: BrokerEvent) -> None:
        if queue.full():
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            queue.put_nowait(item)
        except asyncio.QueueFull:
            pass

    def replay_since(self, channels: tuple[str, ...], last_event_id: str | None) -> list[BrokerEvent]:
        if not last_event_id:
            return []
        replayed: list[BrokerEvent] = []
        with self._lock:
            for channel in channels:
                items = list(self._history.get(channel, ()))
                for idx, item in enumerate(items):
                    if item.id == last_event_id:
                        replayed.extend(items[idx + 1 :])
                        break
        return replayed

    async def subscribe(
        self,
        channels: tuple[str, ...],
        *,
        last_event_id: str | None = None,
        heartbeat_seconds: float = 20.0,
    ) -> AsyncIterator[BrokerEvent | None]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[BrokerEvent] = asyncio.Queue(maxsize=256)
        entry = (loop, queue)
        with self._lock:
            for channel in channels:
                self._subscribers.setdefault(channel, set()).add(entry)
        try:
            for missed in self.replay_since(channels, last_event_id):
                yield missed
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=heartbeat_seconds)
                    yield event
                except asyncio.TimeoutError:
                    yield None  # Heartbeat keep-alive
        finally:
            with self._lock:
                for channel in channels:
                    subs = self._subscribers.get(channel)
                    if subs:
                        subs.discard(entry)
                        if not subs:
                            self._subscribers.pop(channel, None)


class RedisEventBroker(InMemoryEventBroker):
    """Multi-worker event broker backed by Redis Pub/Sub with automatic local fallback."""

    def __init__(self, redis_url: str, *, history_size: int = 200) -> None:
        super().__init__(history_size=history_size)
        self._redis_url = redis_url
        self._sync_client: Any = None

    def _get_sync_client(self) -> Any:
        if self._sync_client is None:
            import redis

            self._sync_client = redis.Redis.from_url(
                self._redis_url,
                decode_responses=True,
                socket_connect_timeout=1.5,
                socket_timeout=1.5,
            )
        return self._sync_client

    def publish(self, channel: str, event: str, payload: dict[str, Any]) -> BrokerEvent:
        item = super().publish(channel, event, payload)
        try:
            client = self._get_sync_client()
            client.publish(f"cyberhub:sse:{channel}", item.to_json())
        except Exception as exc:  # noqa: BLE001 — degrade gracefully to local worker delivery
            logger.debug("Redis SSE publish fallback to local broker: %s", exc)
        return item

    async def subscribe(
        self,
        channels: tuple[str, ...],
        *,
        last_event_id: str | None = None,
        heartbeat_seconds: float = 20.0,
    ) -> AsyncIterator[BrokerEvent | None]:
        try:
            import redis.asyncio as aioredis

            client = aioredis.from_url(
                self._redis_url,
                decode_responses=True,
                socket_connect_timeout=1.5,
            )
            await client.ping()
        except Exception as exc:  # noqa: BLE001
            logger.debug("Redis SSE subscribe unavailable, using local broker: %s", exc)
            async for item in super().subscribe(
                channels,
                last_event_id=last_event_id,
                heartbeat_seconds=heartbeat_seconds,
            ):
                yield item
            return

        pubsub = client.pubsub()
        redis_channels = [f"cyberhub:sse:{c}" for c in channels]
        await pubsub.subscribe(*redis_channels)
        try:
            for missed in self.replay_since(channels, last_event_id):
                yield missed
            while True:
                message = await pubsub.get_message(
                    ignore_subscribe_messages=True,
                    timeout=heartbeat_seconds,
                )
                if message is None:
                    yield None
                    continue
                raw = message.get("data")
                if isinstance(raw, str):
                    try:
                        yield BrokerEvent.from_json(raw)
                    except (ValueError, KeyError):
                        continue
        finally:
            await pubsub.unsubscribe(*redis_channels)
            await pubsub.aclose()
            await client.aclose()

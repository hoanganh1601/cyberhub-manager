"""Distributed sliding-window rate limiter (Redis with automatic in-memory fallback)."""

from __future__ import annotations

from collections import OrderedDict, deque
from dataclasses import dataclass
import logging
from threading import RLock
import time
from typing import Any

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class RateLimitDecision:
    allowed: bool
    remaining: int
    retry_after_seconds: int


class InMemoryRateLimiter:
    """Process-local sliding-window rate limiter safe for single-worker and unit tests."""

    def __init__(self, *, max_keys: int = 8192) -> None:
        self._lock = RLock()
        self._max_keys = max_keys
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

    def check(self, key: str, *, limit: int, window_seconds: int) -> RateLimitDecision:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._buckets.setdefault(key, deque())
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                retry = max(1, int(bucket[0] + window_seconds - now) + 1)
                return RateLimitDecision(False, 0, retry)
            bucket.append(now)
            self._buckets.move_to_end(key)
            if len(self._buckets) > self._max_keys:
                self._buckets.popitem(last=False)
            return RateLimitDecision(True, max(0, limit - len(bucket)), 0)

    def reset(self, key: str) -> None:
        with self._lock:
            self._buckets.pop(key, None)


class RedisRateLimiter(InMemoryRateLimiter):
    """Redis sorted-set sliding-window rate limiter with graceful local fallback."""

    def __init__(self, redis_url: str, *, max_keys: int = 8192) -> None:
        super().__init__(max_keys=max_keys)
        self._redis_url = redis_url
        self._client: Any = None

    def _get_client(self) -> Any:
        if self._client is None:
            import redis

            self._client = redis.Redis.from_url(
                self._redis_url,
                decode_responses=True,
                socket_connect_timeout=1.0,
                socket_timeout=1.0,
            )
        return self._client

    def check(self, key: str, *, limit: int, window_seconds: int) -> RateLimitDecision:
        redis_key = f"cyberhub:rl:{key}"
        now_ms = int(time.time() * 1000)
        cutoff_ms = now_ms - window_seconds * 1000
        try:
            client = self._get_client()
            pipe = client.pipeline()
            pipe.zremrangebyscore(redis_key, 0, cutoff_ms)
            pipe.zcard(redis_key)
            _, count = pipe.execute()
            if int(count) >= limit:
                oldest = client.zrange(redis_key, 0, 0, withscores=True)
                retry = window_seconds
                if oldest:
                    retry = max(1, int((oldest[0][1] + window_seconds * 1000 - now_ms) / 1000) + 1)
                return RateLimitDecision(False, 0, retry)
            member = f"{now_ms}:{time.perf_counter_ns()}"
            pipe = client.pipeline()
            pipe.zadd(redis_key, {member: now_ms})
            pipe.expire(redis_key, window_seconds + 5)
            pipe.execute()
            return RateLimitDecision(True, max(0, limit - int(count) - 1), 0)
        except Exception as exc:  # noqa: BLE001
            logger.debug("Redis rate-limiter fallback to local memory: %s", exc)
            return super().check(key, limit=limit, window_seconds=window_seconds)

    def reset(self, key: str) -> None:
        super().reset(key)
        try:
            self._get_client().delete(f"cyberhub:rl:{key}")
        except Exception:  # noqa: BLE001
            pass

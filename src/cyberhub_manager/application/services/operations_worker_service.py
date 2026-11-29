"""Unified background operations worker service (POS stock holds & customer email outbox)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import logging
import signal
import time
from typing import Any

from cyberhub_manager.application.services.bootstrap import create_service_bundle

logger = logging.getLogger("cyberhub.operations_worker")


@dataclass(frozen=True)
class OperationsWorkerTick:
    timestamp: str
    pos_warned: int
    pos_expired: int
    emails_processed: int
    mode: str


class OperationsWorkerService:
    """Runs periodic non-HTTP operational maintenance tasks safely and idempotently."""

    def __init__(self, *, mode: str = "demo", services: Any = None) -> None:
        self.mode = mode
        self.services = services or create_service_bundle(mock=(mode == "demo"))
        self._stop_requested = False

    def request_stop(self) -> None:
        self._stop_requested = True

    def run_once(self) -> OperationsWorkerTick:
        pos_warned = 0
        pos_expired = 0
        emails_processed = 0

        if getattr(self.services, "menu", None) is not None and hasattr(self.services.menu, "maintain_holds"):
            try:
                res = self.services.menu.maintain_holds()
                pos_warned = int(res.get("warned", 0))
                pos_expired = int(res.get("expired", 0))
            except Exception:  # noqa: BLE001
                logger.exception("POS hold maintenance failed during worker tick")

        email_svc = getattr(self.services, "customer_email", None)
        if email_svc is not None and hasattr(email_svc, "process_outbox"):
            try:
                out = email_svc.process_outbox(limit=25)
                if isinstance(out, dict):
                    emails_processed = int(out.get("sent", 0)) + int(out.get("processed", 0))
                elif isinstance(out, int):
                    emails_processed = out
            except Exception:  # noqa: BLE001
                logger.exception("Customer email outbox dispatch failed during worker tick")

        tick = OperationsWorkerTick(
            timestamp=datetime.now(timezone.utc).isoformat(),
            pos_warned=pos_warned,
            pos_expired=pos_expired,
            emails_processed=emails_processed,
            mode=self.mode,
        )
        logger.info(
            "operations_worker_tick mode=%s pos_warned=%d pos_expired=%d emails=%d",
            tick.mode,
            tick.pos_warned,
            tick.pos_expired,
            tick.emails_processed,
        )
        return tick

    def run_forever(self, *, interval_seconds: int = 30) -> None:
        if not 5 <= interval_seconds <= 3600:
            raise ValueError("interval_seconds must be between 5 and 3600")

        def _handle_signal(_signum, _frame) -> None:
            logger.info("Shutdown signal received; stopping operations worker gracefully.")
            self.request_stop()

        for sig in (signal.SIGINT, signal.SIGTERM):
            try:
                signal.signal(sig, _handle_signal)
            except (ValueError, AttributeError):
                pass

        while not self._stop_requested:
            self.run_once()
            for _ in range(interval_seconds):
                if self._stop_requested:
                    break
                time.sleep(1)

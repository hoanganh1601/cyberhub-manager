"""CLI entrypoint for the CyberHub Manager scheduled operations worker.

Runs POS stock-hold expiration checks and customer email outbox dispatch.

Usage:
    python scripts/run_operations_worker.py --mode demo --once
    python scripts/run_operations_worker.py --mode mysql --interval 30
"""

from __future__ import annotations

import argparse
import logging
import sys

from dotenv import load_dotenv

from cyberhub_manager.application.services.operations_worker_service import OperationsWorkerService


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="CyberHub Manager Scheduled Operations Worker")
    parser.add_argument("--mode", choices=("demo", "mysql"), default="mysql")
    parser.add_argument("--once", action="store_true", help="Run a single maintenance tick and exit")
    parser.add_argument("--interval", type=int, default=30, help="Polling interval in seconds (5..3600)")
    args = parser.parse_args(argv)

    load_dotenv()
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )
    worker = OperationsWorkerService(mode=args.mode)
    if args.once:
        result = worker.run_once()
        print(
            f"OK mode={result.mode} pos_warned={result.pos_warned} "
            f"pos_expired={result.pos_expired} emails={result.emails_processed}"
        )
        return 0
    worker.run_forever(interval_seconds=args.interval)
    return 0


if __name__ == "__main__":
    sys.exit(main())

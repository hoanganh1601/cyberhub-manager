"""CLI entry point: python -m cyberhub_manager.presentation.api --port 8080."""

from __future__ import annotations

import argparse
import os

import uvicorn

from cyberhub_manager.presentation.api.app import create_api_app


def main() -> None:
    parser = argparse.ArgumentParser(description="Run CyberHub Manager v2 FastAPI server.")
    parser.add_argument("--host", default=os.getenv("HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.getenv("PORT", "8080")))
    parser.add_argument("--mode", choices=("demo", "mysql"), default=None)
    parser.add_argument("--reload", action="store_true")
    args = parser.parse_args()

    if args.mode:
        os.environ["CYBERHUB_API_MODE"] = args.mode

    if args.reload:
        uvicorn.run(
            "cyberhub_manager.presentation.api.app:create_api_app",
            factory=True,
            host=args.host,
            port=args.port,
            reload=True,
        )
    else:
        app = create_api_app()
        uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()

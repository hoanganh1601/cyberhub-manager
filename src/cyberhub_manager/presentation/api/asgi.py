"""Production ASGI entry point for uvicorn / gunicorn workers."""

from __future__ import annotations

from cyberhub_manager.presentation.api.app import create_api_app

app = create_api_app()

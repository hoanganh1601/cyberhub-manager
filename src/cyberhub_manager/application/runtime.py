"""Application startup, crypto helpers, and fallback error boundary shared by presentations."""

from __future__ import annotations

from cyberhub_manager.infrastructure.db_errors import MySQLError as StorageError
from cyberhub_manager.infrastructure.db_errors import to_application_error as storage_error
from cyberhub_manager.infrastructure.pii_crypto import encrypt_pii
from cyberhub_manager.infrastructure.security import hash_password

__all__ = [
    "StorageError",
    "encrypt_pii",
    "hash_password",
    "load_settings",
    "storage_error",
]


def load_settings():
    from cyberhub_manager.infrastructure.config import load_settings as load

    return load()

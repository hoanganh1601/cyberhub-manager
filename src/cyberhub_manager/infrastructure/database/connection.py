"""MySQL connection pool for CyberHub Manager."""

import logging
import os
from contextlib import contextmanager
from threading import Lock
from typing import Generator

import mysql.connector
from mysql.connector import Error as MySQLError
from mysql.connector.cursor import MySQLCursor
from mysql.connector.pooling import (
    MySQLConnectionPool,
    PooledMySQLConnection,
)

from cyberhub_manager.infrastructure.config import load_settings

logger = logging.getLogger(__name__)

POOL_NAME = "cyberhub_pool"
POOL_SIZE = 5
CONNECTION_TIMEOUT = 5

_pool: MySQLConnectionPool | None = None
_pool_lock = Lock()


def init_pool() -> MySQLConnectionPool:
    """Khởi tạo pool một lần và trả về pool dùng chung."""
    global _pool

    with _pool_lock:
        if _pool is None:
            settings = load_settings()

            try:
                pool_kwargs: dict[str, object] = {
                    "pool_name": POOL_NAME,
                    "pool_size": POOL_SIZE,
                    "pool_reset_session": True,
                    "host": settings.mysql_host,
                    "port": settings.mysql_port,
                    "user": settings.mysql_user,
                    "password": settings.mysql_password,
                    "database": settings.mysql_database,
                    "charset": "utf8mb4",
                    "collation": "utf8mb4_0900_ai_ci",
                    "time_zone": "+00:00",
                    "connection_timeout": CONNECTION_TIMEOUT,
                    "autocommit": False,
                }
                ssl_ca = os.getenv("MYSQL_SSL_CA", "").strip()
                require_tls = os.getenv("MYSQL_REQUIRE_TLS", "").strip().lower() == "true"
                if ssl_ca:
                    pool_kwargs["ssl_ca"] = ssl_ca
                    pool_kwargs["ssl_verify_cert"] = (
                        os.getenv("MYSQL_SSL_VERIFY_CERT", "true").strip().lower() != "false"
                    )
                    pool_kwargs["ssl_disabled"] = False
                elif require_tls:
                    pool_kwargs["ssl_disabled"] = False
                _pool = MySQLConnectionPool(**pool_kwargs)
            except MySQLError as exc:
                # LI-10: chỉ debug; services/db_errors ghi warning khi đổi lỗi cho UI.
                logger.debug("Không thể khởi tạo MySQL connection pool: %s", exc)
                raise

            logger.info(
                "Đã khởi tạo pool '%s' với %d kết nối.",
                POOL_NAME,
                POOL_SIZE,
            )

        return _pool


def get_connection() -> PooledMySQLConnection:
    """Mượn một kết nối từ pool dùng chung."""
    pool = init_pool()

    try:
        return pool.get_connection()
    except MySQLError as exc:
        logger.debug("Không thể mượn kết nối từ MySQL connection pool: %s", exc)
        raise

@contextmanager
def get_db_connection() -> Generator[PooledMySQLConnection, None, None]:
    """Compatibility wrapper around the canonical transaction boundary.
    
    Usage:
        with get_db_connection() as conn:
            cursor = conn.cursor(dictionary=True)
            cursor.execute("SELECT * FROM accounts WHERE id = %s", (account_id,))
            result = cursor.fetchone()
    """
    from cyberhub_manager.infrastructure.database.transaction import transaction

    with transaction() as conn:
        yield conn


@contextmanager
def get_db_cursor(dictionary: bool = True) -> Generator[MySQLCursor, None, None]:
    """Context Manager tiện ích quản lý trực tiếp cursor và kết nối.
    
    Usage:
        with get_db_cursor() as cursor:
            cursor.execute("UPDATE machines SET status = 'IN_USE' WHERE id = %s", (machine_id,))
    """
    with get_db_connection() as conn:
        cursor = conn.cursor(dictionary=dictionary)
        try:
            yield cursor
        finally:
            cursor.close()

"""MySQL persistence repository for P2 Enterprise Security (Employee 2FA & Customer Decree 13 Privacy)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from mysql.connector.pooling import PooledMySQLConnection


class MySqlSecurityP2Repository:
    """Data-access layer for employee TOTP 2FA metadata and customer privacy/erasure records."""

    def load_totp_record(
        self,
        conn: PooledMySQLConnection,
        employee_id: int,
    ) -> dict[str, Any] | None:
        cursor = conn.cursor(dictionary=True)
        try:
            cursor.execute(
                "SELECT totp_secret, totp_enabled, totp_enabled_at, totp_recovery_hashes "
                "FROM employees WHERE id=%s",
                (employee_id,),
            )
            return cursor.fetchone()
        finally:
            cursor.close()

    def save_totp_record(
        self,
        conn: PooledMySQLConnection,
        employee_id: int,
        *,
        secret_enc: str | None,
        enabled: bool,
        enabled_at: datetime | None,
        recovery_hashes_json: str | None,
    ) -> None:
        db_ts = enabled_at.astimezone(timezone.utc).replace(tzinfo=None) if enabled_at else None
        cursor = conn.cursor()
        try:
            cursor.execute(
                "UPDATE employees SET totp_secret=%s, totp_enabled=%s, totp_enabled_at=%s, "
                "totp_recovery_hashes=%s WHERE id=%s",
                (secret_enc, bool(enabled), db_ts, recovery_hashes_json, employee_id),
            )
        finally:
            cursor.close()

    def record_customer_consent(
        self,
        conn: PooledMySQLConnection,
        customer_id: int,
        *,
        version: str,
        consented_at: datetime,
    ) -> None:
        db_ts = consented_at.astimezone(timezone.utc).replace(tzinfo=None)
        cursor = conn.cursor()
        try:
            cursor.execute(
                "UPDATE customers SET privacy_consent_version=%s, privacy_consent_at=%s WHERE id=%s",
                (version, db_ts, customer_id),
            )
        finally:
            cursor.close()

    def get_customer_consent(
        self,
        conn: PooledMySQLConnection,
        customer_id: int,
    ) -> dict[str, Any] | None:
        cursor = conn.cursor(dictionary=True)
        try:
            cursor.execute(
                "SELECT privacy_consent_version, privacy_consent_at FROM customers WHERE id=%s",
                (customer_id,),
            )
            return cursor.fetchone()
        finally:
            cursor.close()

    def anonymize_customer_account(
        self,
        conn: PooledMySQLConnection,
        *,
        customer_id: int,
        account_id: int,
        anon_name: str,
        encrypted_phone: str | None,
        phone_hash: str | None,
        phone_last4: str | None,
    ) -> None:
        cursor = conn.cursor()
        try:
            cursor.execute(
                "UPDATE customers SET full_name=%s, phone=%s, phone_hash=%s, phone_last4=%s, "
                "email=NULL, email_hash=NULL, status='INACTIVE' WHERE id=%s",
                (
                    anon_name,
                    encrypted_phone,
                    phone_hash,
                    phone_last4,
                    customer_id,
                ),
            )
            cursor.execute(
                "UPDATE accounts SET status='LOCKED', web_login_enabled=FALSE, "
                "auth_version=auth_version+1 WHERE id=%s",
                (account_id,),
            )
            cursor.execute(
                "DELETE FROM customer_avatars WHERE account_id=%s",
                (account_id,),
            )
        finally:
            cursor.close()

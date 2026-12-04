"""Persistence for rotating employee & customer refresh token sessions (migration 033_auth_refresh_sessions)."""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime, timezone
from threading import RLock
from typing import Any


def _to_db_utc(value: datetime) -> datetime:
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _from_db_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


@dataclass(frozen=True, slots=True)
class RefreshTokenRecord:
    id: int
    principal_type: str  # "EMPLOYEE" | "CUSTOMER"
    principal_id: int  # employee_id or account_id
    token_hash: str
    token_family_id: str
    auth_version: int
    client_type: str
    device_label: str
    expires_at: datetime
    rotated_at: datetime | None
    revoked_at: datetime | None
    created_at: datetime


class AuthSessionRepository:
    """MySQL persistence for `employee_refresh_tokens` and `customer_refresh_tokens`."""

    @staticmethod
    def _table_and_col(principal_type: str) -> tuple[str, str]:
        if principal_type == "EMPLOYEE":
            return "employee_refresh_tokens", "employee_id"
        if principal_type == "CUSTOMER":
            return "customer_refresh_tokens", "account_id"
        raise ValueError(f"Unsupported principal_type: {principal_type}")

    def insert(
        self,
        conn: Any,
        *,
        principal_type: str,
        principal_id: int,
        token_hash: str,
        token_family_id: str,
        auth_version: int,
        client_type: str,
        device_label: str,
        expires_at: datetime,
    ) -> int:
        table, col = self._table_and_col(principal_type)
        cursor = conn.cursor()
        try:
            cursor.execute(
                f"INSERT INTO {table} "
                f"({col}, token_hash, token_family_id, auth_version, client_type, device_label, expires_at) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s)",
                (
                    principal_id,
                    token_hash,
                    token_family_id,
                    auth_version,
                    client_type,
                    device_label[:120],
                    _to_db_utc(expires_at),
                ),
            )
            return int(cursor.lastrowid)
        finally:
            cursor.close()

    def find_by_hash(
        self,
        conn: Any,
        token_hash: str,
        *,
        lock: bool = False,
    ) -> RefreshTokenRecord | None:
        suffix = " FOR UPDATE" if lock else ""
        cursor = conn.cursor(dictionary=True)
        try:
            for principal_type, (table, col) in (
                ("EMPLOYEE", ("employee_refresh_tokens", "employee_id")),
                ("CUSTOMER", ("customer_refresh_tokens", "account_id")),
            ):
                cursor.execute(
                    f"SELECT id, {col} AS principal_id, token_hash, token_family_id, "
                    "auth_version, client_type, device_label, expires_at, rotated_at, "
                    f"revoked_at, created_at FROM {table} WHERE token_hash = %s{suffix}",
                    (token_hash,),
                )
                row = cursor.fetchone()
                if row is not None:
                    return RefreshTokenRecord(
                        id=int(row["id"]),
                        principal_type=principal_type,
                        principal_id=int(row["principal_id"]),
                        token_hash=str(row["token_hash"]),
                        token_family_id=str(row["token_family_id"]),
                        auth_version=int(row["auth_version"]),
                        client_type=str(row["client_type"]),
                        device_label=str(row["device_label"]),
                        expires_at=_from_db_utc(row["expires_at"]),  # type: ignore[arg-type]
                        rotated_at=_from_db_utc(row["rotated_at"]),
                        revoked_at=_from_db_utc(row["revoked_at"]),
                        created_at=_from_db_utc(row["created_at"]),  # type: ignore[arg-type]
                    )
            return None
        finally:
            cursor.close()

    def mark_rotated(
        self, conn: Any, *, principal_type: str, record_id: int, at: datetime
    ) -> bool:
        table, _ = self._table_and_col(principal_type)
        cursor = conn.cursor()
        try:
            cursor.execute(
                f"UPDATE {table} SET rotated_at = %s "
                "WHERE id = %s AND rotated_at IS NULL AND revoked_at IS NULL",
                (_to_db_utc(at), record_id),
            )
            return cursor.rowcount == 1
        finally:
            cursor.close()

    def revoke_family(
        self, conn: Any, *, principal_type: str, token_family_id: str, at: datetime
    ) -> int:
        table, _ = self._table_and_col(principal_type)
        cursor = conn.cursor()
        try:
            cursor.execute(
                f"UPDATE {table} SET revoked_at = %s "
                "WHERE token_family_id = %s AND revoked_at IS NULL",
                (_to_db_utc(at), token_family_id),
            )
            return int(cursor.rowcount)
        finally:
            cursor.close()

    def revoke_all_for_principal(
        self, conn: Any, *, principal_type: str, principal_id: int, at: datetime
    ) -> int:
        table, col = self._table_and_col(principal_type)
        cursor = conn.cursor()
        try:
            cursor.execute(
                f"UPDATE {table} SET revoked_at = %s "
                f"WHERE {col} = %s AND revoked_at IS NULL",
                (_to_db_utc(at), principal_id),
            )
            return int(cursor.rowcount)
        finally:
            cursor.close()

    def list_active_for_principal(
        self, conn: Any, *, principal_type: str, principal_id: int, now: datetime
    ) -> list[RefreshTokenRecord]:
        table, col = self._table_and_col(principal_type)
        cursor = conn.cursor(dictionary=True)
        try:
            cursor.execute(
                f"SELECT id, {col} AS principal_id, token_hash, token_family_id, "
                "auth_version, client_type, device_label, expires_at, rotated_at, "
                f"revoked_at, created_at FROM {table} "
                f"WHERE {col} = %s AND rotated_at IS NULL AND revoked_at IS NULL AND expires_at > %s "
                "ORDER BY created_at DESC, id DESC",
                (principal_id, _to_db_utc(now)),
            )
            result: list[RefreshTokenRecord] = []
            for row in cursor.fetchall():
                result.append(
                    RefreshTokenRecord(
                        id=int(row["id"]),
                        principal_type=principal_type,
                        principal_id=int(row["principal_id"]),
                        token_hash=str(row["token_hash"]),
                        token_family_id=str(row["token_family_id"]),
                        auth_version=int(row["auth_version"]),
                        client_type=str(row["client_type"]),
                        device_label=str(row["device_label"]),
                        expires_at=_from_db_utc(row["expires_at"]),  # type: ignore[arg-type]
                        rotated_at=_from_db_utc(row["rotated_at"]),
                        revoked_at=_from_db_utc(row["revoked_at"]),
                        created_at=_from_db_utc(row["created_at"]),  # type: ignore[arg-type]
                    )
                )
            return result
        finally:
            cursor.close()

    def revoke_family_for_principal(
        self,
        conn: Any,
        *,
        principal_type: str,
        principal_id: int,
        token_family_id: str,
        at: datetime,
    ) -> int:
        table, col = self._table_and_col(principal_type)
        cursor = conn.cursor()
        try:
            cursor.execute(
                f"UPDATE {table} SET revoked_at = %s "
                f"WHERE {col} = %s AND token_family_id = %s AND revoked_at IS NULL",
                (_to_db_utc(at), principal_id, token_family_id),
            )
            return int(cursor.rowcount)
        finally:
            cursor.close()

    def revoke_others_for_principal(
        self,
        conn: Any,
        *,
        principal_type: str,
        principal_id: int,
        keep_family_id: str | None,
        at: datetime,
    ) -> int:
        table, col = self._table_and_col(principal_type)
        cursor = conn.cursor()
        try:
            if keep_family_id:
                cursor.execute(
                    f"UPDATE {table} SET revoked_at = %s "
                    f"WHERE {col} = %s AND token_family_id <> %s AND revoked_at IS NULL",
                    (_to_db_utc(at), principal_id, keep_family_id),
                )
            else:
                cursor.execute(
                    f"UPDATE {table} SET revoked_at = %s "
                    f"WHERE {col} = %s AND revoked_at IS NULL",
                    (_to_db_utc(at), principal_id),
                )
            return int(cursor.rowcount)
        finally:
            cursor.close()

    def is_family_active(
        self,
        conn: Any,
        *,
        principal_type: str,
        principal_id: int,
        token_family_id: str,
        now: datetime,
    ) -> bool:
        table, col = self._table_and_col(principal_type)
        cursor = conn.cursor()
        try:
            cursor.execute(
                f"SELECT 1 FROM {table} "
                f"WHERE {col} = %s AND token_family_id = %s "
                "AND rotated_at IS NULL AND revoked_at IS NULL AND expires_at > %s LIMIT 1",
                (principal_id, token_family_id, _to_db_utc(now)),
            )
            return cursor.fetchone() is not None
        finally:
            cursor.close()


class MemoryAuthSessionRepository:
    """In-memory refresh-token repository for demo mode and unit tests."""

    def __init__(self) -> None:
        self._lock = RLock()
        self._seq = 0
        self._records: dict[str, RefreshTokenRecord] = {}

    def insert(
        self,
        _conn: Any,
        *,
        principal_type: str,
        principal_id: int,
        token_hash: str,
        token_family_id: str,
        auth_version: int,
        client_type: str,
        device_label: str,
        expires_at: datetime,
    ) -> int:
        with self._lock:
            self._seq += 1
            now = datetime.now(timezone.utc).replace(microsecond=0)
            self._records[token_hash] = RefreshTokenRecord(
                id=self._seq,
                principal_type=principal_type,
                principal_id=principal_id,
                token_hash=token_hash,
                token_family_id=token_family_id,
                auth_version=auth_version,
                client_type=client_type,
                device_label=device_label[:120],
                expires_at=expires_at.astimezone(timezone.utc),
                rotated_at=None,
                revoked_at=None,
                created_at=now,
            )
            return self._seq

    def find_by_hash(
        self, _conn: Any, token_hash: str, *, lock: bool = False
    ) -> RefreshTokenRecord | None:
        with self._lock:
            return self._records.get(token_hash)

    def mark_rotated(
        self, _conn: Any, *, principal_type: str, record_id: int, at: datetime
    ) -> bool:
        with self._lock:
            for key, rec in self._records.items():
                if (
                    rec.principal_type == principal_type
                    and rec.id == record_id
                    and rec.rotated_at is None
                    and rec.revoked_at is None
                ):
                    self._records[key] = replace(
                        rec, rotated_at=at.astimezone(timezone.utc)
                    )
                    return True
            return False

    def revoke_family(
        self, _conn: Any, *, principal_type: str, token_family_id: str, at: datetime
    ) -> int:
        count = 0
        with self._lock:
            for key, rec in list(self._records.items()):
                if (
                    rec.principal_type == principal_type
                    and rec.token_family_id == token_family_id
                    and rec.revoked_at is None
                ):
                    self._records[key] = replace(
                        rec, revoked_at=at.astimezone(timezone.utc)
                    )
                    count += 1
        return count

    def revoke_all_for_principal(
        self, _conn: Any, *, principal_type: str, principal_id: int, at: datetime
    ) -> int:
        count = 0
        with self._lock:
            for key, rec in list(self._records.items()):
                if (
                    rec.principal_type == principal_type
                    and rec.principal_id == principal_id
                    and rec.revoked_at is None
                ):
                    self._records[key] = replace(
                        rec, revoked_at=at.astimezone(timezone.utc)
                    )
                    count += 1
        return count

    def list_active_for_principal(
        self, _conn: Any, *, principal_type: str, principal_id: int, now: datetime
    ) -> list[RefreshTokenRecord]:
        now_utc = now.astimezone(timezone.utc)
        with self._lock:
            items = [
                rec
                for rec in self._records.values()
                if rec.principal_type == principal_type
                and rec.principal_id == principal_id
                and rec.rotated_at is None
                and rec.revoked_at is None
                and rec.expires_at > now_utc
            ]
        items.sort(key=lambda r: (r.created_at, r.id), reverse=True)
        return items

    def revoke_family_for_principal(
        self,
        _conn: Any,
        *,
        principal_type: str,
        principal_id: int,
        token_family_id: str,
        at: datetime,
    ) -> int:
        count = 0
        with self._lock:
            for key, rec in list(self._records.items()):
                if (
                    rec.principal_type == principal_type
                    and rec.principal_id == principal_id
                    and rec.token_family_id == token_family_id
                    and rec.revoked_at is None
                ):
                    self._records[key] = replace(rec, revoked_at=at.astimezone(timezone.utc))
                    count += 1
        return count

    def revoke_others_for_principal(
        self,
        _conn: Any,
        *,
        principal_type: str,
        principal_id: int,
        keep_family_id: str | None,
        at: datetime,
    ) -> int:
        count = 0
        with self._lock:
            for key, rec in list(self._records.items()):
                if (
                    rec.principal_type == principal_type
                    and rec.principal_id == principal_id
                    and rec.revoked_at is None
                    and (keep_family_id is None or rec.token_family_id != keep_family_id)
                ):
                    self._records[key] = replace(rec, revoked_at=at.astimezone(timezone.utc))
                    count += 1
        return count

    def is_family_active(
        self,
        _conn: Any,
        *,
        principal_type: str,
        principal_id: int,
        token_family_id: str,
        now: datetime,
    ) -> bool:
        now_utc = now.astimezone(timezone.utc)
        with self._lock:
            return any(
                rec.principal_type == principal_type
                and rec.principal_id == principal_id
                and rec.token_family_id == token_family_id
                and rec.rotated_at is None
                and rec.revoked_at is None
                and rec.expires_at > now_utc
                for rec in self._records.values()
            )

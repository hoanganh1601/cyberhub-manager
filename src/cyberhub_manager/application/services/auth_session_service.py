"""Application service for Dual-Auth JWT access tokens and rotating refresh tokens."""

from __future__ import annotations

from collections.abc import Callable
from contextlib import AbstractContextManager, nullcontext
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.exceptions import AuthenticationError
from cyberhub_manager.domain.policies import CustomerSession
from cyberhub_manager.infrastructure.repositories.auth_session_repository import (
    AuthSessionRepository,
    MemoryAuthSessionRepository,
)
from cyberhub_manager.infrastructure.token_crypto import (
    AccessTokenClaims,
    decode_access_token,
    encode_access_token,
    generate_opaque_token,
    hash_token,
)


@dataclass(frozen=True, slots=True)
class TokenPair:
    access_token: str
    refresh_token: str
    token_type: str
    expires_in_seconds: int
    refresh_expires_in_seconds: int
    claims: AccessTokenClaims


@dataclass(frozen=True, slots=True)
class RotatedRefreshResult:
    principal_type: str  # "EMPLOYEE" | "CUSTOMER"
    principal_id: int
    auth_version: int
    client_type: str
    token_family_id: str
    new_refresh_token: str
    refresh_expires_in_seconds: int


class AuthSessionService:
    """Issues, verifies, rotates, and revokes Dual-Auth tokens (Web Cookie + Mobile Bearer)."""

    def __init__(
        self,
        *,
        secret: str,
        repo: AuthSessionRepository | MemoryAuthSessionRepository | None = None,
        transaction_factory: Callable[[], AbstractContextManager[Any]] | None = None,
        access_ttl_minutes: int = 15,
        refresh_ttl_days: int = 14,
        clock: Callable[[], datetime] | None = None,
        memory: bool = False,
    ) -> None:
        if len(secret) < 32:
            raise ValueError("AuthSessionService requires a signing secret >= 32 characters")
        self._secret = secret
        self._memory = memory or isinstance(repo, MemoryAuthSessionRepository)
        if repo is not None:
            self._repo = repo
        elif self._memory:
            self._repo = MemoryAuthSessionRepository()
        else:
            self._repo = AuthSessionRepository()
        if transaction_factory is not None:
            self._transaction = transaction_factory
        elif self._memory:
            self._transaction = lambda: nullcontext(None)
        else:
            from cyberhub_manager.infrastructure.database.transaction import transaction

            self._transaction = transaction
        self._access_ttl_minutes = access_ttl_minutes
        self._refresh_ttl_days = refresh_ttl_days
        self._clock = clock or (lambda: datetime.now(timezone.utc))

    def _now(self) -> datetime:
        return self._clock().astimezone(timezone.utc).replace(microsecond=0)

    def issue_for_employee(
        self,
        actor: EmployeeSession,
        *,
        client_type: str = "WEB",
        device_label: str = "",
        token_family_id: str | None = None,
    ) -> TokenPair:
        normalized_client = "MOBILE" if str(client_type).upper() == "MOBILE" else "WEB"
        now = self._now()
        family = token_family_id or str(uuid4())
        access_token, claims = encode_access_token(
            secret=self._secret,
            principal_type="EMPLOYEE",
            principal_id=actor.employee_id,
            store_id=actor.store_id,
            role=str(actor.role),
            auth_version=actor.auth_version,
            client_type=normalized_client,
            session_id=family,
            ttl_minutes=self._access_ttl_minutes,
            now=now,
        )
        raw_refresh, digest = generate_opaque_token()
        refresh_expires = now + timedelta(days=self._refresh_ttl_days)
        with self._transaction() as conn:
            self._repo.insert(
                conn,
                principal_type="EMPLOYEE",
                principal_id=actor.employee_id,
                token_hash=digest,
                token_family_id=family,
                auth_version=actor.auth_version,
                client_type=normalized_client,
                device_label=device_label,
                expires_at=refresh_expires,
            )
        return TokenPair(
            access_token=access_token,
            refresh_token=raw_refresh,
            token_type="Bearer",
            expires_in_seconds=self._access_ttl_minutes * 60,
            refresh_expires_in_seconds=self._refresh_ttl_days * 86400,
            claims=claims,
        )

    def issue_for_customer(
        self,
        customer: CustomerSession,
        *,
        client_type: str = "WEB",
        device_label: str = "",
        token_family_id: str | None = None,
    ) -> TokenPair:
        normalized_client = "MOBILE" if str(client_type).upper() == "MOBILE" else "WEB"
        now = self._now()
        family = token_family_id or str(uuid4())
        access_token, claims = encode_access_token(
            secret=self._secret,
            principal_type="CUSTOMER",
            principal_id=customer.account_id,
            customer_id=customer.customer_id,
            auth_version=customer.auth_version,
            client_type=normalized_client,
            session_id=family,
            ttl_minutes=self._access_ttl_minutes,
            now=now,
        )
        raw_refresh, digest = generate_opaque_token()
        refresh_expires = now + timedelta(days=self._refresh_ttl_days)
        with self._transaction() as conn:
            self._repo.insert(
                conn,
                principal_type="CUSTOMER",
                principal_id=customer.account_id,
                token_hash=digest,
                token_family_id=family,
                auth_version=customer.auth_version,
                client_type=normalized_client,
                device_label=device_label,
                expires_at=refresh_expires,
            )
        return TokenPair(
            access_token=access_token,
            refresh_token=raw_refresh,
            token_type="Bearer",
            expires_in_seconds=self._access_ttl_minutes * 60,
            refresh_expires_in_seconds=self._refresh_ttl_days * 86400,
            claims=claims,
        )

    def verify_access(self, token: str) -> AccessTokenClaims | None:
        return decode_access_token(token, secret=self._secret)

    def is_session_active(
        self,
        principal_type: str,
        principal_id: int,
        session_id: str | None,
    ) -> bool:
        """Zero-second access token revocation check against the authoritative session family."""
        if not session_id:
            return True
        now = self._now()
        with self._transaction() as conn:
            return self._repo.is_family_active(
                conn,
                principal_type=principal_type,
                principal_id=principal_id,
                token_family_id=session_id,
                now=now,
            )

    def rotate_refresh(
        self,
        raw_refresh_token: str,
        *,
        device_label: str = "",
    ) -> RotatedRefreshResult:
        """Rotate a refresh token atomically; revokes the entire family on replay."""
        if not raw_refresh_token or not isinstance(raw_refresh_token, str):
            raise AuthenticationError("Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.")
        now = self._now()
        digest = hash_token(raw_refresh_token)
        replay_detected = False
        with self._transaction() as conn:
            record = self._repo.find_by_hash(conn, digest, lock=True)
            if record is None:
                raise AuthenticationError("Phiên làm việc không hợp lệ. Vui lòng đăng nhập lại.")
            if record.rotated_at is not None or record.revoked_at is not None:
                # Replay / token-theft detection: revoke the entire session family and COMMIT.
                self._repo.revoke_family(
                    conn,
                    principal_type=record.principal_type,
                    token_family_id=record.token_family_id,
                    at=now,
                )
                replay_detected = True
            elif record.expires_at <= now:
                self._repo.revoke_family(
                    conn,
                    principal_type=record.principal_type,
                    token_family_id=record.token_family_id,
                    at=now,
                )
                replay_detected = True
            else:
                if not self._repo.mark_rotated(
                    conn,
                    principal_type=record.principal_type,
                    record_id=record.id,
                    at=now,
                ):
                    replay_detected = True
                else:
                    new_raw, new_digest = generate_opaque_token()
                    refresh_expires = now + timedelta(days=self._refresh_ttl_days)
                    self._repo.insert(
                        conn,
                        principal_type=record.principal_type,
                        principal_id=record.principal_id,
                        token_hash=new_digest,
                        token_family_id=record.token_family_id,
                        auth_version=record.auth_version,
                        client_type=record.client_type,
                        device_label=device_label or record.device_label,
                        expires_at=refresh_expires,
                    )
                    return RotatedRefreshResult(
                        principal_type=record.principal_type,
                        principal_id=record.principal_id,
                        auth_version=record.auth_version,
                        client_type=record.client_type,
                        token_family_id=record.token_family_id,
                        new_refresh_token=new_raw,
                        refresh_expires_in_seconds=self._refresh_ttl_days * 86400,
                    )
        if replay_detected:
            raise AuthenticationError("Phiên đăng nhập đã hết hạn hoặc bị thu hồi.")
        raise AuthenticationError("Phiên đăng nhập không hợp lệ.")

    def issue_access_for_employee(
        self,
        actor: EmployeeSession,
        *,
        client_type: str = "WEB",
        session_id: str | None = None,
    ) -> tuple[str, int, AccessTokenClaims]:
        now = self._now()
        token, claims = encode_access_token(
            secret=self._secret,
            principal_type="EMPLOYEE",
            principal_id=actor.employee_id,
            store_id=actor.store_id,
            role=str(actor.role),
            auth_version=actor.auth_version,
            client_type=client_type,
            session_id=session_id,
            ttl_minutes=self._access_ttl_minutes,
            now=now,
        )
        return token, self._access_ttl_minutes * 60, claims

    def issue_access_for_customer(
        self,
        customer: CustomerSession,
        *,
        client_type: str = "WEB",
        session_id: str | None = None,
    ) -> tuple[str, int, AccessTokenClaims]:
        now = self._now()
        token, claims = encode_access_token(
            secret=self._secret,
            principal_type="CUSTOMER",
            principal_id=customer.account_id,
            customer_id=customer.customer_id,
            auth_version=customer.auth_version,
            client_type=client_type,
            session_id=session_id,
            ttl_minutes=self._access_ttl_minutes,
            now=now,
        )
        return token, self._access_ttl_minutes * 60, claims

    def revoke_refresh(self, raw_refresh_token: str | None) -> None:
        if not raw_refresh_token:
            return
        now = self._now()
        digest = hash_token(raw_refresh_token)
        with self._transaction() as conn:
            record = self._repo.find_by_hash(conn, digest, lock=True)
            if record is not None:
                self._repo.revoke_family(
                    conn,
                    principal_type=record.principal_type,
                    token_family_id=record.token_family_id,
                    at=now,
                )

    def revoke_all(self, principal_type: str, principal_id: int) -> None:
        now = self._now()
        with self._transaction() as conn:
            self._repo.revoke_all_for_principal(
                conn,
                principal_type=principal_type,
                principal_id=principal_id,
                at=now,
            )

    def _family_id_for_raw_refresh(self, conn: Any, raw_refresh_token: str | None) -> str | None:
        if not raw_refresh_token:
            return None
        rec = self._repo.find_by_hash(conn, hash_token(raw_refresh_token))
        return rec.token_family_id if rec is not None else None

    def list_active_sessions(
        self,
        principal_type: str,
        principal_id: int,
        *,
        current_refresh_token: str | None = None,
        current_session_id: str | None = None,
    ) -> list[dict[str, Any]]:
        now = self._now()
        with self._transaction() as conn:
            current_family = current_session_id or self._family_id_for_raw_refresh(conn, current_refresh_token)
            rows = self._repo.list_active_for_principal(
                conn,
                principal_type=principal_type,
                principal_id=principal_id,
                now=now,
            )
        seen: set[str] = set()
        items: list[dict[str, Any]] = []
        for rec in rows:
            if rec.token_family_id in seen:
                continue
            seen.add(rec.token_family_id)
            items.append(
                {
                    "session_id": rec.token_family_id,
                    "client_type": rec.client_type,
                    "device_label": rec.device_label or "Trình duyệt Web",
                    "created_at": rec.created_at.isoformat(),
                    "expires_at": rec.expires_at.isoformat(),
                    "is_current": bool(current_family and rec.token_family_id == current_family),
                }
            )
        return items

    def revoke_session(
        self,
        principal_type: str,
        principal_id: int,
        session_id: str,
    ) -> bool:
        now = self._now()
        with self._transaction() as conn:
            count = self._repo.revoke_family_for_principal(
                conn,
                principal_type=principal_type,
                principal_id=principal_id,
                token_family_id=session_id,
                at=now,
            )
        return count > 0

    def revoke_other_sessions(
        self,
        principal_type: str,
        principal_id: int,
        *,
        current_refresh_token: str | None = None,
        current_session_id: str | None = None,
    ) -> int:
        now = self._now()
        with self._transaction() as conn:
            current_family = current_session_id or self._family_id_for_raw_refresh(conn, current_refresh_token)
            return self._repo.revoke_others_for_principal(
                conn,
                principal_type=principal_type,
                principal_id=principal_id,
                keep_family_id=current_family,
                at=now,
            )

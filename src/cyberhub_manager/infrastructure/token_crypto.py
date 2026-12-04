"""JWT access tokens and opaque rotating refresh token crypto helpers."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import secrets
from typing import Any
from uuid import uuid4

import jwt

JWT_ALGORITHM = "HS256"
JWT_ISSUER = "cyberhub-manager"
JWT_AUDIENCE = "cyberhub-api-v1"


@dataclass(frozen=True, slots=True)
class AccessTokenClaims:
    principal_type: str  # "EMPLOYEE" | "CUSTOMER"
    principal_id: int  # employee_id or account_id
    customer_id: int | None
    store_id: int | None
    role: str | None
    auth_version: int
    client_type: str  # "WEB" | "MOBILE"
    jti: str
    issued_at: datetime
    expires_at: datetime
    session_id: str | None = None


def generate_opaque_token() -> tuple[str, str]:
    """Generate a high-entropy URL-safe token and its SHA-256 hex digest."""
    raw = secrets.token_urlsafe(48)
    return raw, hash_token(raw)


def hash_token(raw_token: str) -> str:
    """Return the deterministic SHA-256 hex digest for storage/lookup."""
    return sha256(raw_token.encode("utf-8")).hexdigest()


def encode_access_token(
    *,
    secret: str,
    principal_type: str,
    principal_id: int,
    auth_version: int,
    client_type: str = "WEB",
    customer_id: int | None = None,
    store_id: int | None = None,
    role: str | None = None,
    session_id: str | None = None,
    ttl_minutes: int = 15,
    now: datetime | None = None,
) -> tuple[str, AccessTokenClaims]:
    if len(secret) < 32:
        raise ValueError("JWT signing secret must be at least 32 characters")
    issued = (now or datetime.now(timezone.utc)).astimezone(timezone.utc).replace(microsecond=0)
    expires = issued + timedelta(minutes=ttl_minutes)
    jti = uuid4().hex
    payload: dict[str, Any] = {
        "iss": JWT_ISSUER,
        "aud": JWT_AUDIENCE,
        "sub": f"{principal_type}:{principal_id}",
        "typ": "access",
        "pt": principal_type,
        "pid": principal_id,
        "cid": customer_id,
        "sid": store_id,
        "role": role,
        "av": auth_version,
        "ct": client_type,
        "jti": jti,
        "iat": int(issued.timestamp()),
        "exp": int(expires.timestamp()),
    }
    if session_id:
        payload["fid"] = session_id
    encoded = jwt.encode(payload, secret, algorithm=JWT_ALGORITHM)
    claims = AccessTokenClaims(
        principal_type=principal_type,
        principal_id=principal_id,
        customer_id=customer_id,
        store_id=store_id,
        role=role,
        auth_version=auth_version,
        client_type=client_type,
        jti=jti,
        issued_at=issued,
        expires_at=expires,
        session_id=session_id,
    )
    return encoded, claims


def decode_access_token(token: str, *, secret: str) -> AccessTokenClaims | None:
    """Decode and verify a JWT access token; return None if invalid or expired."""
    if not token or not isinstance(token, str) or len(secret) < 32:
        return None
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[JWT_ALGORITHM],
            issuer=JWT_ISSUER,
            audience=JWT_AUDIENCE,
            options={"require": ["exp", "iat", "sub", "typ", "pt", "pid", "av", "jti"]},
        )
    except jwt.PyJWTError:
        return None
    if payload.get("typ") != "access":
        return None
    principal_type = payload.get("pt")
    if principal_type not in ("EMPLOYEE", "CUSTOMER"):
        return None
    try:
        return AccessTokenClaims(
            principal_type=principal_type,
            principal_id=int(payload["pid"]),
            customer_id=None if payload.get("cid") is None else int(payload["cid"]),
            store_id=None if payload.get("sid") is None else int(payload["sid"]),
            role=payload.get("role"),
            auth_version=int(payload["av"]),
            client_type=str(payload.get("ct") or "WEB"),
            jti=str(payload["jti"]),
            issued_at=datetime.fromtimestamp(int(payload["iat"]), tz=timezone.utc),
            expires_at=datetime.fromtimestamp(int(payload["exp"]), tz=timezone.utc),
            session_id=str(payload["fid"]) if payload.get("fid") else None,
        )
    except (TypeError, ValueError, KeyError):
        return None

"""Pure-Python RFC 6238 TOTP / RFC 4226 HOTP implementation for Google/Microsoft Authenticator 2FA.

Zero third-party dependencies. Compatible with all standard authenticator apps
(SHA-1, 6 digits, 30-second time step) and uses our ISO/IEC 18004 QR encoder for
crisp scannable enrollment QR SVGs.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

from cyberhub_manager.domain.vietqr import encode_qr_matrix, qr_matrix_to_svg_path

DEFAULT_PERIOD = 30
DEFAULT_DIGITS = 6


def generate_totp_secret(num_bytes: int = 20) -> str:
    """Generate a CSPRNG 160-bit Base32 secret (no padding, uppercase)."""
    raw = secrets.token_bytes(num_bytes)
    return base64.b32encode(raw).decode("ascii").rstrip("=")


def _decode_base32_secret(secret: str) -> bytes:
    cleaned = "".join(ch for ch in (secret or "").strip().upper() if ch not in " -")
    if not cleaned:
        raise ValueError("Empty TOTP secret")
    pad = "=" * ((8 - (len(cleaned) % 8)) % 8)
    return base64.b32decode(cleaned + pad, casefold=True)


def hotp_code(secret: str, counter: int, *, digits: int = DEFAULT_DIGITS) -> str:
    """Compute an RFC 4226 HOTP numeric code for the given counter."""
    key = _decode_base32_secret(secret)
    msg = struct.pack(">Q", int(counter))
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(code_int % (10**digits)).zfill(digits)


def totp_code(
    secret: str,
    *,
    at: float | None = None,
    period: int = DEFAULT_PERIOD,
    digits: int = DEFAULT_DIGITS,
) -> str:
    """Compute the RFC 6238 TOTP code at UNIX timestamp `at` (defaults to current time)."""
    ts = time.time() if at is None else float(at)
    step = int(ts // period)
    return hotp_code(secret, step, digits=digits)


def verify_totp_code(
    secret: str,
    candidate: str,
    *,
    at: float | None = None,
    period: int = DEFAULT_PERIOD,
    digits: int = DEFAULT_DIGITS,
    window: int = 1,
    last_used_step: int | None = None,
) -> int | None:
    """Verify a 6-digit TOTP code with +/- `window` steps clock-skew tolerance and anti-replay.

    Returns the matched integer time-step on success, or `None` if invalid or replayed.
    """
    cleaned = "".join(ch for ch in (candidate or "").strip() if ch.isdigit())
    if len(cleaned) != digits:
        return None
    ts = time.time() if at is None else float(at)
    current_step = int(ts // period)
    for delta in range(-window, window + 1):
        step = current_step + delta
        if step < 0:
            continue
        if last_used_step is not None and step <= last_used_step:
            continue
        expected = hotp_code(secret, step, digits=digits)
        if hmac.compare_digest(cleaned, expected):
            return step
    return None


def build_otpauth_uri(
    secret: str,
    *,
    account_name: str,
    issuer: str = "CyberHub Manager",
) -> str:
    label = quote(f"{issuer}:{account_name}", safe=":")
    return (
        f"otpauth://totp/{label}"
        f"?secret={secret}&issuer={quote(issuer)}&algorithm=SHA1&digits={DEFAULT_DIGITS}&period={DEFAULT_PERIOD}"
    )


def build_totp_qr_svg_data(otpauth_uri: str) -> tuple[int, str]:
    matrix = encode_qr_matrix(otpauth_uri)
    return qr_matrix_to_svg_path(matrix)

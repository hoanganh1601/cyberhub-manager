"""Application-layer Field-Level Authenticated Encryption for sensitive PII (CCCD / national_id).

Implements pure-Python FIPS-197 AES-256-CTR + Encrypt-then-MAC HMAC-SHA256 with:
- Zero third-party dependencies (runs identically across all Python 3.11+ deployments).
- Separate 256-bit encryption key (`Ke`) and MAC key (`Km`) derived via HMAC-SHA256.
- Fresh 128-bit CSPRNG IV per encryption (`secrets.token_bytes(16)`), ensuring semantic security.
- Constant-time MAC verification (`hmac.compare_digest`) prior to decryption.
- Versioned wire format `enc:v1:<urlsafe-base64(iv || ciphertext || tag)>` with transparent
  read compatibility for legacy plaintext rows until their next update.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets

_PREFIX = "enc:v1:"
_DOMAIN_ENC = b"cyberhub-pii-aes256-ctr-enc-v1"
_DOMAIN_MAC = b"cyberhub-pii-aes256-ctr-mac-v1"
_DOMAIN_BLIND_INDEX = b"cyberhub-pii-blind-index-hmac-v1"
_MAC_CTX = b"cyberhub-pii-v1:"
_PROCESS_FALLBACK_KEY = secrets.token_hex(32)

# FIPS-197 AES S-box
_SBOX: tuple[int, ...] = (
    0x63, 0x7C, 0x77, 0x7B, 0xF2, 0x6B, 0x6F, 0xC5, 0x30, 0x01, 0x67, 0x2B, 0xFE, 0xD7, 0xAB, 0x76,
    0xCA, 0x82, 0xC9, 0x7D, 0xFA, 0x59, 0x47, 0xF0, 0xAD, 0xD4, 0xA2, 0xAF, 0x9C, 0xA4, 0x72, 0xC0,
    0xB7, 0xFD, 0x93, 0x26, 0x36, 0x3F, 0xF7, 0xCC, 0x34, 0xA5, 0xE5, 0xF1, 0x71, 0xD8, 0x31, 0x15,
    0x04, 0xC7, 0x23, 0xC3, 0x18, 0x96, 0x05, 0x9A, 0x07, 0x12, 0x80, 0xE2, 0xEB, 0x27, 0xB2, 0x75,
    0x09, 0x83, 0x2C, 0x1A, 0x1B, 0x6E, 0x5A, 0xA0, 0x52, 0x3B, 0xD6, 0xB3, 0x29, 0xE3, 0x2F, 0x84,
    0x53, 0xD1, 0x00, 0xED, 0x20, 0xFC, 0xB1, 0x5B, 0x6A, 0xCB, 0xBE, 0x39, 0x4A, 0x4C, 0x58, 0xCF,
    0xD0, 0xEF, 0xAA, 0xFB, 0x43, 0x4D, 0x33, 0x85, 0x45, 0xF9, 0x02, 0x7F, 0x50, 0x3C, 0x9F, 0xA8,
    0x51, 0xA3, 0x40, 0x8F, 0x92, 0x9D, 0x38, 0xF5, 0xBC, 0xB6, 0xDA, 0x21, 0x10, 0xFF, 0xF3, 0xD2,
    0xCD, 0x0C, 0x13, 0xEC, 0x5F, 0x97, 0x44, 0x17, 0xC4, 0xA7, 0x7E, 0x3D, 0x64, 0x5D, 0x19, 0x73,
    0x60, 0x81, 0x4F, 0xDC, 0x22, 0x2A, 0x90, 0x88, 0x46, 0xEE, 0xB8, 0x14, 0xDE, 0x5E, 0x0B, 0xDB,
    0xE0, 0x32, 0x3A, 0x0A, 0x49, 0x06, 0x24, 0x5C, 0xC2, 0xD3, 0xAC, 0x62, 0x91, 0x95, 0xE4, 0x79,
    0xE7, 0xC8, 0x37, 0x6D, 0x8D, 0xD5, 0x4E, 0xA9, 0x6C, 0x56, 0xF4, 0xEA, 0x65, 0x7A, 0xAE, 0x08,
    0xBA, 0x78, 0x25, 0x2E, 0x1C, 0xA6, 0xB4, 0xC6, 0xE8, 0xDD, 0x74, 0x1F, 0x4B, 0xBD, 0x8B, 0x8A,
    0x70, 0x3E, 0xB5, 0x66, 0x48, 0x03, 0xF6, 0x0E, 0x61, 0x35, 0x57, 0xB9, 0x86, 0xC1, 0x1D, 0x9E,
    0xE1, 0xF8, 0x98, 0x11, 0x69, 0xD9, 0x8E, 0x94, 0x9B, 0x1E, 0x87, 0xE9, 0xCE, 0x55, 0x28, 0xDF,
    0x8C, 0xA1, 0x89, 0x0D, 0xBF, 0xE6, 0x42, 0x68, 0x41, 0x99, 0x2D, 0x0F, 0xB0, 0x54, 0xBB, 0x16,
)
_RCON: tuple[int, ...] = (0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1B, 0x36)


def _xtime(a: int) -> int:
    return ((a << 1) ^ 0x1B) & 0xFF if (a & 0x80) else (a << 1) & 0xFF


def _aes256_expand_key(key: bytes) -> list[bytes]:
    """FIPS-197 KeyExpansion for Nk=8 (256-bit key), Nr=14 rounds -> 15 round keys."""
    if len(key) != 32:
        raise ValueError("AES-256 requires a 32-byte key")
    words: list[list[int]] = [list(key[i : i + 4]) for i in range(0, 32, 4)]
    for i in range(8, 60):
        temp = list(words[i - 1])
        if i % 8 == 0:
            temp = [_SBOX[temp[1]] ^ _RCON[i // 8], _SBOX[temp[2]], _SBOX[temp[3]], _SBOX[temp[0]]]
        elif i % 8 == 4:
            temp = [_SBOX[b] for b in temp]
        prev = words[i - 8]
        words.append([prev[j] ^ temp[j] for j in range(4)])
    return [bytes(b for w in words[r * 4 : (r + 1) * 4] for b in w) for r in range(15)]


def aes256_encrypt_block(block: bytes, key: bytes) -> bytes:
    """Encrypt a single 16-byte block using FIPS-197 AES-256 (verified against Appendix C.3)."""
    if len(block) != 16:
        raise ValueError("AES block must be exactly 16 bytes")
    rkeys = _aes256_expand_key(key)
    s = [block[i] ^ rkeys[0][i] for i in range(16)]
    for rnd in range(1, 15):
        # SubBytes
        s = [_SBOX[b] for b in s]
        # ShiftRows (column-major layout: index = 4*col + row)
        s = [
            s[0], s[5], s[10], s[15],
            s[4], s[9], s[14], s[3],
            s[8], s[13], s[2], s[7],
            s[12], s[1], s[6], s[11],
        ]
        # MixColumns (all rounds except the final round 14)
        if rnd < 14:
            out = [0] * 16
            for c in range(4):
                idx = c * 4
                a0, a1, a2, a3 = s[idx], s[idx + 1], s[idx + 2], s[idx + 3]
                t = a0 ^ a1 ^ a2 ^ a3
                out[idx] = a0 ^ t ^ _xtime(a0 ^ a1)
                out[idx + 1] = a1 ^ t ^ _xtime(a1 ^ a2)
                out[idx + 2] = a2 ^ t ^ _xtime(a2 ^ a3)
                out[idx + 3] = a3 ^ t ^ _xtime(a3 ^ a0)
            s = out
        # AddRoundKey
        rk = rkeys[rnd]
        s = [s[i] ^ rk[i] for i in range(16)]
    return bytes(s)


def _aes256_ctr_xor(data: bytes, key: bytes, iv: bytes) -> bytes:
    """NIST SP 800-38A AES-256-CTR stream cipher transform."""
    ctr = int.from_bytes(iv, "big")
    out = bytearray(len(data))
    for offset in range(0, len(data), 16):
        ks = aes256_encrypt_block(ctr.to_bytes(16, "big"), key)
        chunk = data[offset : offset + 16]
        for i, b in enumerate(chunk):
            out[offset + i] = b ^ ks[i]
        ctr = (ctr + 1) & ((1 << 128) - 1)
    return bytes(out)


def _master_secret(secret_override: str | None = None) -> bytes:
    if secret_override:
        return secret_override.encode("utf-8")
    dedicated = (os.getenv("CYBERHUB_PII_ENCRYPTION_KEY") or "").strip()
    if dedicated:
        return dedicated.encode("utf-8")
    api_mode = (os.getenv("CYBERHUB_API_MODE") or os.getenv("CYBERHUB_WEB_MODE") or "").strip().lower()
    if api_mode == "mysql":
        raise RuntimeError(
            "CYBERHUB_PII_ENCRYPTION_KEY (>= 32 characters) must be configured in mysql mode"
        )
    raw = (
        os.getenv("CYBERHUB_JWT_SECRET")
        or os.getenv("CYBERHUB_SECRET_KEY")
        or _PROCESS_FALLBACK_KEY
    )
    return raw.encode("utf-8")


def _derive_keys(secret_override: str | None = None) -> tuple[bytes, bytes]:
    master = _master_secret(secret_override)
    ke = hmac.new(master, _DOMAIN_ENC, hashlib.sha256).digest()
    km = hmac.new(master, _DOMAIN_MAC, hashlib.sha256).digest()
    return ke, km


def is_encrypted_pii(value: str | None) -> bool:
    return isinstance(value, str) and value.startswith(_PREFIX)


def encrypt_pii(plaintext: str | None, *, secret: str | None = None) -> str | None:
    """Encrypt a sensitive PII string using AES-256-CTR + Encrypt-then-MAC HMAC-SHA256."""
    if plaintext is None:
        return None
    text = str(plaintext).strip()
    if not text:
        return None
    if is_encrypted_pii(text):
        return text
    ke, km = _derive_keys(secret)
    iv = secrets.token_bytes(16)
    ct = _aes256_ctr_xor(text.encode("utf-8"), ke, iv)
    tag = hmac.new(km, _MAC_CTX + iv + ct, hashlib.sha256).digest()
    blob = base64.urlsafe_b64encode(iv + ct + tag).decode("ascii").rstrip("=")
    return f"{_PREFIX}{blob}"


def decrypt_pii(value: str | None, *, secret: str | None = None) -> str | None:
    """Decrypt `enc:v1:...` PII ciphertext after constant-time HMAC verification.

    Legacy unencrypted values are returned as-is for zero-downtime migration compatibility.
    """
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    if not is_encrypted_pii(text):
        return text
    b64 = text[len(_PREFIX) :]
    pad = "=" * ((4 - (len(b64) % 4)) % 4)
    try:
        raw = base64.urlsafe_b64decode(b64 + pad)
    except Exception as exc:  # noqa: BLE001
        raise ValueError("Invalid encrypted PII payload encoding") from exc
    if len(raw) < 49:  # 16-byte IV + >=1-byte ciphertext + 32-byte HMAC tag
        raise ValueError("Truncated encrypted PII payload")
    iv = raw[:16]
    tag = raw[-32:]
    ct = raw[16:-32]
    ke, km = _derive_keys(secret)
    expected_tag = hmac.new(km, _MAC_CTX + iv + ct, hashlib.sha256).digest()
    if not hmac.compare_digest(tag, expected_tag):
        raise ValueError("Encrypted PII integrity verification failed")
    return _aes256_ctr_xor(ct, ke, iv).decode("utf-8")


def _derive_blind_index_key(secret_override: str | None = None) -> bytes:
    """Derive a dedicated 256-bit HMAC key exclusively for non-reversible blind indexes."""
    master = _master_secret(secret_override)
    return hmac.new(master, _DOMAIN_BLIND_INDEX, hashlib.sha256).digest()


def blind_index_pii(
    value: str | None,
    *,
    purpose: str,
    secret: str | None = None,
) -> str | None:
    """Compute a deterministic, non-reversible 64-hex HMAC-SHA256 blind index for exact DB lookups.

    Domain-separated by `purpose` (e.g. `customer:phone`, `customer:email`) so identical values
    in different columns cannot be correlated by a database attacker.
    """
    if value is None:
        return None
    cleaned = str(value).strip()
    if not cleaned:
        return None
    key = _derive_blind_index_key(secret)
    msg = f"{purpose}:{cleaned}".encode("utf-8")
    return hmac.new(key, msg, hashlib.sha256).hexdigest()


def blind_index_phone(phone: str | None, *, secret: str | None = None) -> str | None:
    """Deterministic HMAC-SHA256 blind index for customer phone uniqueness and exact search."""
    if phone is None:
        return None
    cleaned = str(phone).strip()
    if not cleaned:
        return None
    return blind_index_pii(cleaned, purpose="customer:phone", secret=secret)


def extract_phone_last4(phone: str | None) -> str | None:
    """Extract the last 4 numeric digits of a phone number for fast counter lookup."""
    if phone is None:
        return None
    digits = "".join(ch for ch in str(phone) if ch.isdigit())
    if len(digits) < 4:
        return None
    return digits[-4:]


def blind_index_email(email: str | None, *, secret: str | None = None) -> str | None:
    """Deterministic HMAC-SHA256 blind index for normalized lowercase customer email."""
    if email is None:
        return None
    cleaned = str(email).strip().lower()
    if not cleaned:
        return None
    return blind_index_pii(cleaned, purpose="customer:email", secret=secret)


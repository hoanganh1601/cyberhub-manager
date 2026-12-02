"""Enterprise IAM helpers for Vietnamese username generation and CSPRNG one-time passwords.

Rules:
- Vietnamese full names are normalized deterministically: `đ/Đ -> d`, Unicode NFKD diacritic
  stripping, lowercase ASCII alphanumeric only (`Lê Minh Anh` -> `leminhanh`).
- Collisions are resolved deterministically by appending digits from the HR profile code first
  (`NV011` -> `leminhanh011`), then incrementing numeric suffixes (`leminhanh2`, `leminhanh3`, ...)
  while always honoring the 4..30-character username policy.
- Temporary passwords are generated via `secrets` (CSPRNG) in a human-readable `CH-XXXX-XXXX`
  format using an unambiguous alphabet (no `0/O`, `1/I/L`) guaranteed to contain both letters and
  digits, intended strictly for one-time handover with `credential_update_required=True`.
"""

from __future__ import annotations

from collections.abc import Iterable
import re
import secrets
import unicodedata

USERNAME_MIN_LENGTH = 4
USERNAME_MAX_LENGTH = 30

# Unambiguous readable uppercase + digits (excludes 0/O and 1/I/L)
_PW_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ"
_PW_DIGITS = "23456789"
_PW_ALPHABET = _PW_LETTERS + _PW_DIGITS


def normalize_vietnamese_slug(full_name: str) -> str:
    """Convert Vietnamese full name to lowercase ASCII alphanumeric slug (`Lê Minh Anh` -> `leminhanh`)."""
    if not full_name:
        return ""
    text = full_name.replace("đ", "d").replace("Đ", "D")
    decomposed = unicodedata.normalize("NFKD", text)
    ascii_only = "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()
    return re.sub(r"[^a-z0-9]+", "", ascii_only)


def _profile_code_digits(profile_code: str | None) -> str:
    if not profile_code:
        return ""
    # Prefer trailing numeric sequence on structured codes like `NV011` -> `011`
    match = re.search(r"(\d+)$", profile_code.strip())
    if match:
        return match.group(1)[:6]
    digits = re.sub(r"\D+", "", profile_code)
    return digits[:6]


def suggest_employee_username(
    full_name: str,
    existing_usernames: Iterable[str],
    *,
    profile_code: str | None = None,
) -> str:
    """Build a collision-free employee username from full name & optional HR profile code."""
    taken = {u.strip().casefold() for u in existing_usernames if isinstance(u, str) and u.strip()}
    code_digits = _profile_code_digits(profile_code)
    slug = normalize_vietnamese_slug(full_name)

    if not slug:
        slug = f"nv{code_digits}" if code_digits else "nhanvien"

    # Guarantee minimum 4-character length before collision checks
    base = slug[:USERNAME_MAX_LENGTH]
    if len(base) < USERNAME_MIN_LENGTH:
        if code_digits:
            base = f"{base}{code_digits}"[:USERNAME_MAX_LENGTH]
        if len(base) < USERNAME_MIN_LENGTH:
            base = (base + "nv01")[:USERNAME_MIN_LENGTH]

    if base.casefold() not in taken:
        return base

    # Primary collision resolution: append HR profile number (`leminhanh` -> `leminhanh011`)
    if code_digits:
        prefix = base[: USERNAME_MAX_LENGTH - len(code_digits)]
        candidate = f"{prefix}{code_digits}"
        if candidate.casefold() not in taken:
            return candidate

    # Secondary collision resolution: incrementing numeric suffix (`leminhanh2`, `leminhanh3`, ...)
    counter = 2
    while True:
        suffix = str(counter)
        prefix = base[: USERNAME_MAX_LENGTH - len(suffix)]
        candidate = f"{prefix}{suffix}"
        if candidate.casefold() not in taken:
            return candidate
        counter += 1


def generate_temporary_password() -> str:
    """Generate a CSPRNG readable one-time temporary password like `CH-8K4M-9P2X`."""
    while True:
        part1 = "".join(secrets.choice(_PW_ALPHABET) for _ in range(4))
        part2 = "".join(secrets.choice(_PW_ALPHABET) for _ in range(4))
        body = part1 + part2
        if sum(ch in _PW_LETTERS for ch in body) >= 2 and sum(ch in _PW_DIGITS for ch in body) >= 2:
            return f"CH-{part1}-{part2}"

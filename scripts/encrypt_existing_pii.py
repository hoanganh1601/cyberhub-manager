"""Idempotent PII Encryption & Blind-Index Backfill CLI (AES-256-CTR + HMAC-SHA256).

Encrypts any legacy plaintext PII rows already present in MySQL after applying migrations
`037_encrypt_employee_national_id_column.sql`, `038_p2_security_2fa_and_privacy_consent.sql`,
and `039_encrypt_customer_pii_and_blind_indexes.sql`:
  - `customers`: encrypts `phone` & `email`, populates `phone_hash`, `phone_last4`, `email_hash`
  - `employee_profiles`: encrypts `national_id` (CCCD/CMND)
  - `employees`: encrypts legacy plaintext `totp_secret` (if any)

Usage:
    Preview pending rows without modifying the database (default):
        python -m scripts.encrypt_existing_pii --dry-run

    Apply encryption & blind-index backfill atomically:
        python -m scripts.encrypt_existing_pii --apply
"""

from __future__ import annotations

import argparse
import os
import sys
from typing import Any

from dotenv import load_dotenv

from cyberhub_manager.infrastructure.pii_crypto import (
    blind_index_email,
    blind_index_phone,
    decrypt_pii,
    encrypt_pii,
    extract_phone_last4,
    is_encrypted_pii,
)


def plan_customer_pii_update(
    row: dict[str, Any],
    *,
    secret: str | None = None,
) -> dict[str, str | None] | None:
    """Compute encrypted columns + blind indexes for a `customers` row, or None if already compliant."""
    raw_phone = row.get("phone")
    raw_email = row.get("email")
    cur_phone_hash = row.get("phone_hash")
    cur_phone_last4 = row.get("phone_last4")
    cur_email_hash = row.get("email_hash")

    changed = False

    # Phone (mandatory column)
    if raw_phone:
        plain_phone = decrypt_pii(raw_phone, secret=secret) if is_encrypted_pii(raw_phone) else str(raw_phone).strip()
        target_phone = raw_phone if is_encrypted_pii(raw_phone) else encrypt_pii(plain_phone, secret=secret)
        target_phone_hash = blind_index_phone(plain_phone, secret=secret)
        target_phone_last4 = extract_phone_last4(plain_phone)
        if (
            target_phone != raw_phone
            or target_phone_hash != cur_phone_hash
            or target_phone_last4 != cur_phone_last4
        ):
            changed = True
    else:
        target_phone = raw_phone
        target_phone_hash = None
        target_phone_last4 = None

    # Email (nullable column)
    if raw_email:
        plain_email = (
            decrypt_pii(raw_email, secret=secret)
            if is_encrypted_pii(raw_email)
            else str(raw_email).strip().lower()
        )
        norm_email = (plain_email or "").strip().lower() or None
        target_email = (
            raw_email
            if is_encrypted_pii(raw_email)
            else (encrypt_pii(norm_email, secret=secret) if norm_email else None)
        )
        target_email_hash = blind_index_email(norm_email, secret=secret) if norm_email else None
        if target_email != raw_email or target_email_hash != cur_email_hash:
            changed = True
    else:
        target_email = None
        target_email_hash = None
        if cur_email_hash is not None:
            changed = True

    if not changed:
        return None

    return {
        "phone": target_phone,
        "phone_hash": target_phone_hash,
        "phone_last4": target_phone_last4,
        "email": target_email,
        "email_hash": target_email_hash,
    }


def plan_single_pii_encryption(
    value: str | None,
    *,
    secret: str | None = None,
) -> str | None:
    """Return encrypted ciphertext if `value` is non-empty plaintext, else None if already encrypted/empty."""
    if value is None:
        return None
    cleaned = str(value).strip()
    if not cleaned or is_encrypted_pii(cleaned):
        return None
    return encrypt_pii(cleaned, secret=secret)


def backfill_connection(
    conn: Any,
    *,
    dry_run: bool = True,
    secret: str | None = None,
) -> dict[str, int]:
    """Scan and encrypt all legacy plaintext PII rows on `conn`. Commits only when `dry_run=False`."""
    stats = {
        "customers_scanned": 0,
        "customers_updated": 0,
        "employee_profiles_scanned": 0,
        "employee_profiles_updated": 0,
        "employee_totp_scanned": 0,
        "employee_totp_updated": 0,
    }

    cursor = conn.cursor(dictionary=True)
    write_cur = conn.cursor()
    try:
        # 1. customers (phone + email + blind indexes)
        cursor.execute("SELECT id, phone, phone_hash, phone_last4, email, email_hash FROM customers")
        for row in cursor.fetchall():
            stats["customers_scanned"] += 1
            plan = plan_customer_pii_update(row, secret=secret)
            if plan is None:
                continue
            stats["customers_updated"] += 1
            if not dry_run:
                write_cur.execute(
                    "UPDATE customers SET phone=%s, phone_hash=%s, phone_last4=%s, email=%s, email_hash=%s WHERE id=%s",
                    (
                        plan["phone"],
                        plan["phone_hash"],
                        plan["phone_last4"],
                        plan["email"],
                        plan["email_hash"],
                        row["id"],
                    ),
                )

        # 2. employee_profiles (national_id / CCCD)
        cursor.execute(
            "SELECT employee_id, national_id FROM employee_profiles WHERE national_id IS NOT NULL AND national_id <> ''"
        )
        for row in cursor.fetchall():
            stats["employee_profiles_scanned"] += 1
            enc = plan_single_pii_encryption(row.get("national_id"), secret=secret)
            if enc is None:
                continue
            stats["employee_profiles_updated"] += 1
            if not dry_run:
                write_cur.execute(
                    "UPDATE employee_profiles SET national_id=%s WHERE employee_id=%s",
                    (enc, row["employee_id"]),
                )

        # 3. employees (totp_secret)
        cursor.execute(
            "SELECT id, totp_secret FROM employees WHERE totp_secret IS NOT NULL AND totp_secret <> ''"
        )
        for row in cursor.fetchall():
            stats["employee_totp_scanned"] += 1
            enc = plan_single_pii_encryption(row.get("totp_secret"), secret=secret)
            if enc is None:
                continue
            stats["employee_totp_updated"] += 1
            if not dry_run:
                write_cur.execute(
                    "UPDATE employees SET totp_secret=%s WHERE id=%s",
                    (enc, row["id"]),
                )

        if not dry_run:
            conn.commit()
    except Exception:
        if not dry_run:
            conn.rollback()
        raise
    finally:
        write_cur.close()
        cursor.close()

    return stats


def main(argv: list[str] | None = None) -> int:
    load_dotenv()
    parser = argparse.ArgumentParser(
        description="Encrypt legacy plaintext customer phone/email and staff CCCD/TOTP rows in MySQL"
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--dry-run",
        action="store_true",
        default=True,
        help="Preview rows requiring encryption without modifying the database (default)",
    )
    mode.add_argument(
        "--apply",
        action="store_true",
        help="Encrypt and backfill blind indexes in-place within a MySQL transaction",
    )
    args = parser.parse_args(argv)
    dry_run = not args.apply

    secret = (os.getenv("CYBERHUB_PII_ENCRYPTION_KEY") or "").strip()
    if len(secret) < 32:
        print(
            "[ERROR] Cần thiết lập CYBERHUB_PII_ENCRYPTION_KEY (>= 32 ký tự) trước khi mã hóa dữ liệu DB.",
            file=sys.stderr,
        )
        return 2

    from cyberhub_manager.infrastructure.database.connection import get_connection

    conn = get_connection()
    try:
        stats = backfill_connection(conn, dry_run=dry_run, secret=secret)
    finally:
        conn.close()

    label = "DRY-RUN" if dry_run else "APPLIED"
    print(
        f"[{label}] customers: {stats['customers_updated']}/{stats['customers_scanned']} bản ghi cần mã hóa; "
        f"employee_profiles (CCCD): {stats['employee_profiles_updated']}/{stats['employee_profiles_scanned']}; "
        f"employees (2FA): {stats['employee_totp_updated']}/{stats['employee_totp_scanned']}."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

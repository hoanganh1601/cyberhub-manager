"""Encrypted MySQL Backup, Verification & Restore CLI (AES-256-CTR + HMAC-SHA256).

Produces gzip-compressed, authenticated-encrypted `.sql.gz.enc` archives with SHA-256 manifests
and automatic retention pruning — zero external GPG/OpenSSL dependency required.

Usage:
    Single backup (reads MYSQL_* & BACKUP_ENCRYPTION_KEY from env):
        python -m scripts.backup_mysql_encrypted --out-dir /var/backups/cyberhub

    Daemon mode (runs every BACKUP_INTERVAL_SECONDS, default 86400s = daily):
        python -m scripts.backup_mysql_encrypted --out-dir /var/backups/cyberhub --daemon

    Verify encrypted archive integrity without touching MySQL:
        python -m scripts.backup_mysql_encrypted --verify /var/backups/cyberhub/cyberhub_...sql.gz.enc

    Decrypt & restore archive to a `.sql` file for disaster recovery:
        python -m scripts.backup_mysql_encrypted --restore backup.sql.gz.enc --output restored.sql
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import gzip
import hashlib
import hmac
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import time

from cyberhub_manager.infrastructure.pii_crypto import _aes256_ctr_xor

_MAGIC = b"CHBK01"  # CyberHub Encrypted Backup v1 header
_DOMAIN_ENC = b"cyberhub-backup-aes256-ctr-enc-v1"
_DOMAIN_MAC = b"cyberhub-backup-aes256-ctr-mac-v1"


def _derive_backup_keys(secret: str) -> tuple[bytes, bytes]:
    cleaned = (secret or "").strip()
    if len(cleaned) < 32:
        raise ValueError("BACKUP_ENCRYPTION_KEY must be at least 32 characters")
    master = cleaned.encode("utf-8")
    ke = hmac.new(master, _DOMAIN_ENC, hashlib.sha256).digest()
    km = hmac.new(master, _DOMAIN_MAC, hashlib.sha256).digest()
    return ke, km


def encrypt_backup_bytes(raw_sql: bytes, *, secret: str) -> bytes:
    """Gzip-compress and encrypt bytes using FIPS-197 AES-256-CTR + Encrypt-then-MAC HMAC-SHA256."""
    ke, km = _derive_backup_keys(secret)
    compressed = gzip.compress(raw_sql, compresslevel=6)
    iv = secrets.token_bytes(16)
    ciphertext = _aes256_ctr_xor(compressed, ke, iv)
    tag = hmac.new(km, _MAGIC + iv + ciphertext, hashlib.sha256).digest()
    return _MAGIC + iv + ciphertext + tag


def decrypt_backup_bytes(blob: bytes, *, secret: str) -> bytes:
    """Verify HMAC-SHA256 in constant time, decrypt AES-256-CTR, and gunzip."""
    if len(blob) < len(_MAGIC) + 16 + 32 + 1 or not blob.startswith(_MAGIC):
        raise ValueError("Invalid or truncated CyberHub encrypted backup header")
    ke, km = _derive_backup_keys(secret)
    iv_start = len(_MAGIC)
    iv = blob[iv_start : iv_start + 16]
    tag = blob[-32:]
    ciphertext = blob[iv_start + 16 : -32]
    expected_tag = hmac.new(km, _MAGIC + iv + ciphertext, hashlib.sha256).digest()
    if not hmac.compare_digest(tag, expected_tag):
        raise ValueError("Backup integrity check failed (invalid key or tampered archive)")
    compressed = _aes256_ctr_xor(ciphertext, ke, iv)
    return gzip.decompress(compressed)


def _dump_mysql_sql() -> bytes:
    host = os.getenv("MYSQL_HOST", "127.0.0.1")
    port = os.getenv("MYSQL_PORT", "3306")
    db = os.getenv("MYSQL_DATABASE", "cyberhub_manager")
    user = os.getenv("MYSQL_USER", "cyberhub_app")
    password = os.getenv("MYSQL_PASSWORD", "")
    require_tls = os.getenv("MYSQL_REQUIRE_TLS", "true").strip().lower() == "true"

    mysqldump = shutil.which("mysqldump")
    if mysqldump:
        env = dict(os.environ)
        env["MYSQL_PWD"] = password
        cmd = [
            mysqldump,
            f"--host={host}",
            f"--port={port}",
            f"--user={user}",
            "--single-transaction",
            "--routines",
            "--triggers",
            "--default-character-set=utf8mb4",
        ]
        if require_tls:
            cmd.append("--ssl-mode=REQUIRED")
        cmd.append(db)
        proc = subprocess.run(cmd, env=env, capture_output=True, check=False)
        if proc.returncode != 0:
            raise RuntimeError(f"mysqldump failed ({proc.returncode}): {proc.stderr.decode('utf-8', 'replace')}")
        return proc.stdout

    # Fallback pure-Python logical dump via mysql-connector-python when mysqldump CLI is absent
    from cyberhub_manager.infrastructure.database.connection import get_db_connection

    chunks = [
        f"-- CyberHub Manager Logical SQL Backup ({datetime.now(timezone.utc).isoformat()})\n",
        "SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\n",
    ]
    with get_db_connection() as conn:
        cur = conn.cursor()
        try:
            cur.execute("SHOW TABLES")
            tables = [row[0] for row in cur.fetchall()]
            for table in tables:
                cur.execute(f"SHOW CREATE TABLE `{table}`")
                create_sql = cur.fetchone()[1]
                chunks.append(f"\nDROP TABLE IF EXISTS `{table}`;\n{create_sql};\n")
                cur.execute(f"SELECT * FROM `{table}`")
                cols = [desc[0] for desc in cur.description]
                col_list = ", ".join(f"`{c}`" for c in cols)
                for row in cur.fetchall():
                    vals = ", ".join(
                        "NULL"
                        if v is None
                        else str(int(v))
                        if isinstance(v, bool)
                        else str(v)
                        if isinstance(v, (int, float))
                        else "'" + str(v).replace("\\", "\\\\").replace("'", "\\'") + "'"
                        for v in row
                    )
                    chunks.append(f"INSERT INTO `{table}` ({col_list}) VALUES ({vals});\n")
        finally:
            cur.close()
    chunks.append("SET FOREIGN_KEY_CHECKS=1;\n")
    return "".join(chunks).encode("utf-8")


def prune_old_backups(out_dir: Path, retention_days: int, *, now: datetime | None = None) -> list[Path]:
    """Delete `.sql.gz.enc` archives and matching `.sha256` files older than `retention_days`."""
    if retention_days <= 0 or not out_dir.exists():
        return []
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=retention_days)
    cutoff_ts = cutoff.timestamp()
    removed: list[Path] = []
    for path in out_dir.glob("*.sql.gz.enc"):
        if path.stat().st_mtime < cutoff_ts:
            path.unlink(missing_ok=True)
            manifest = path.with_suffix(path.suffix + ".sha256")
            manifest.unlink(missing_ok=True)
            removed.append(path)
    return removed


def create_encrypted_backup(
    *,
    out_dir: Path,
    secret: str,
    raw_sql: bytes | None = None,
    prefix: str = "cyberhub",
    retention_days: int = 30,
) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    payload = _dump_mysql_sql() if raw_sql is None else raw_sql
    encrypted = encrypt_backup_bytes(payload, secret=secret)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%SZ")
    archive_path = out_dir / f"{prefix}_{stamp}.sql.gz.enc"
    archive_path.write_bytes(encrypted)
    try:
        archive_path.chmod(0o600)
    except OSError:
        pass
    digest = hashlib.sha256(encrypted).hexdigest()
    manifest = archive_path.with_suffix(archive_path.suffix + ".sha256")
    manifest.write_text(f"{digest}  {archive_path.name}\n", encoding="utf-8")
    prune_old_backups(out_dir, retention_days)
    return archive_path


def verify_encrypted_backup(archive_path: Path, *, secret: str) -> int:
    """Verify SHA-256 manifest (if present), HMAC tag, AES-256 decryption & gzip integrity.

    Returns the uncompressed plaintext byte length on success.
    """
    blob = archive_path.read_bytes()
    manifest = archive_path.with_suffix(archive_path.suffix + ".sha256")
    if manifest.exists():
        expected_hex = manifest.read_text(encoding="utf-8").strip().split()[0]
        actual_hex = hashlib.sha256(blob).hexdigest()
        if not hmac.compare_digest(expected_hex.lower(), actual_hex.lower()):
            raise ValueError("SHA-256 manifest checksum mismatch")
    plaintext = decrypt_backup_bytes(blob, secret=secret)
    return len(plaintext)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="CyberHub AES-256-CTR + HMAC-SHA256 encrypted MySQL backup")
    parser.add_argument("--out-dir", type=Path, default=Path("./backups"))
    parser.add_argument("--input-file", type=Path, help="Encrypt an existing SQL file instead of dumping MySQL")
    parser.add_argument("--verify", type=Path, help="Verify integrity of an existing .sql.gz.enc archive")
    parser.add_argument("--restore", type=Path, help="Decrypt an existing .sql.gz.enc archive")
    parser.add_argument("--output", type=Path, help="Target .sql path when using --restore")
    parser.add_argument("--retention-days", type=int, default=int(os.getenv("BACKUP_RETENTION_DAYS", "30")))
    parser.add_argument("--daemon", action="store_true", help="Run continuously on BACKUP_INTERVAL_SECONDS")
    args = parser.parse_args(argv)

    secret = os.getenv("BACKUP_ENCRYPTION_KEY", "").strip()
    if len(secret) < 32:
        print("[ERROR] Thiếu BACKUP_ENCRYPTION_KEY (>= 32 ký tự).", file=sys.stderr)
        return 2

    if args.verify:
        size = verify_encrypted_backup(args.verify, secret=secret)
        print(f"[OK] Backup hợp lệ ({args.verify.name}, plaintext={size} bytes).")
        return 0

    if args.restore:
        if not args.output:
            print("[ERROR] Cần chỉ định --output <file.sql> khi dùng --restore.", file=sys.stderr)
            return 2
        plaintext = decrypt_backup_bytes(args.restore.read_bytes(), secret=secret)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_bytes(plaintext)
        print(f"[OK] Đã giải mã bản sao lưu ra {args.output} ({len(plaintext)} bytes).")
        return 0

    interval = max(300, int(os.getenv("BACKUP_INTERVAL_SECONDS", "86400")))
    while True:
        raw = args.input_file.read_bytes() if args.input_file else None
        out = create_encrypted_backup(
            out_dir=args.out_dir,
            secret=secret,
            raw_sql=raw,
            retention_days=args.retention_days,
        )
        print(f"[OK] Đã tạo bản sao lưu mã hóa: {out}")
        if not args.daemon:
            break
        time.sleep(interval)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""Unit tests for OSI L1-L4 production hardening scripts and infrastructure configs."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import secrets

import pytest

from scripts import backup_mysql_encrypted as backup_cli
from scripts import generate_prod_env as env_cli

REPO_ROOT = Path(__file__).resolve().parents[2]


# ---------------------------------------------------------------------------
# 1. Production .env Generator & Security Auditor (scripts/generate_prod_env.py)
# ---------------------------------------------------------------------------


def test_generated_prod_env_passes_security_audit_with_zero_issues():
    values = env_cli.generate_production_env_dict("https://play.cyberhub.vn/")
    assert values["CYBERHUB_DOMAIN"] == "play.cyberhub.vn"
    assert values["CYBERHUB_PUBLIC_URL"] == "https://play.cyberhub.vn"
    assert values["CYBERHUB_CORS_ORIGINS"] == "https://play.cyberhub.vn"
    assert values["CYBERHUB_COOKIE_SECURE"] == "true"
    assert values["CYBERHUB_HSTS_ENABLED"] == "true"
    assert values["CYBERHUB_API_DOCS_ENABLED"] == "false"
    assert values["MYSQL_REQUIRE_TLS"] == "true"
    assert values["CYBERHUB_RBAC_POLICY"] == "separated"
    assert values["CYBERHUB_API_MODE"] == "mysql"
    assert values["REDIS_PASSWORD"] in values["REDIS_URL"]

    issues = env_cli.audit_production_env(values)
    assert issues == []


def test_audit_catches_insecure_flags_weak_keys_duplicates_and_http_cors():
    values = env_cli.generate_production_env_dict("app.cyberhub.vn")
    values["CYBERHUB_COOKIE_SECURE"] = "false"
    values["CYBERHUB_HSTS_ENABLED"] = "false"
    values["MYSQL_REQUIRE_TLS"] = "false"
    values["CYBERHUB_API_DOCS_ENABLED"] = "true"
    values["CYBERHUB_JWT_SECRET"] = "short"
    values["CYBERHUB_PII_ENCRYPTION_KEY"] = "change_me_this_is_long_enough_but_weak_1234"
    values["BACKUP_ENCRYPTION_KEY"] = values["CYBERHUB_EMAIL_TOKEN_SECRET"]
    values["CYBERHUB_CORS_ORIGINS"] = "http://app.cyberhub.vn"
    values["CYBERHUB_DOMAIN"] = "localhost"

    issues = env_cli.audit_production_env(values)
    joined = "\n".join(issues)
    assert "CYBERHUB_COOKIE_SECURE" in joined
    assert "CYBERHUB_HSTS_ENABLED" in joined
    assert "MYSQL_REQUIRE_TLS" in joined
    assert "CYBERHUB_API_DOCS_ENABLED" in joined
    assert "CYBERHUB_JWT_SECRET" in joined
    assert "CYBERHUB_PII_ENCRYPTION_KEY" in joined
    assert "BACKUP_ENCRYPTION_KEY" in joined
    assert "CYBERHUB_CORS_ORIGINS" in joined
    assert "CYBERHUB_DOMAIN" in joined


def test_generate_prod_env_cli_write_protect_force_and_check(tmp_path: Path):
    env_file = tmp_path / ".env.production"

    # Generate new file
    assert env_cli.main(["--domain", "ops.cyberhub.vn", "--out", str(env_file)]) == 0
    assert env_file.exists()

    # Audit generated file -> PASS (rc = 0)
    assert env_cli.main(["--check", str(env_file)]) == 0

    # Refuse overwrite without --force (rc = 2)
    assert env_cli.main(["--domain", "ops.cyberhub.vn", "--out", str(env_file)]) == 2

    # Allow overwrite with --force (rc = 0)
    assert env_cli.main(["--domain", "ops2.cyberhub.vn", "--out", str(env_file), "--force"]) == 0
    assert env_cli.parse_env_file(env_file)["CYBERHUB_DOMAIN"] == "ops2.cyberhub.vn"

    # Missing file check -> rc = 2
    assert env_cli.main(["--check", str(tmp_path / "missing.env")]) == 2

    # Tamper flag -> audit fails (rc = 1)
    tampered = env_file.read_text(encoding="utf-8").replace("MYSQL_REQUIRE_TLS=true", "MYSQL_REQUIRE_TLS=false")
    env_file.write_text(tampered, encoding="utf-8")
    assert env_cli.main(["--check", str(env_file)]) == 1


# ---------------------------------------------------------------------------
# 2. Encrypted MySQL Backup CLI (scripts/backup_mysql_encrypted.py)
# ---------------------------------------------------------------------------


def test_encrypted_backup_roundtrip_semantic_security_and_tamper_detection():
    secret = secrets.token_hex(32)
    other_secret = secrets.token_hex(32)
    raw_sql = (
        "-- CyberHub SQL dump\n"
        "INSERT INTO employees (full_name, branch) VALUES ('Nguyễn Minh Quân', 'CyberHub Cầu Giấy');\n"
    ).encode("utf-8")

    blob_a = backup_cli.encrypt_backup_bytes(raw_sql, secret=secret)
    blob_b = backup_cli.encrypt_backup_bytes(raw_sql, secret=secret)

    # Distinct CSPRNG IVs ensure semantic security
    assert blob_a != blob_b
    assert backup_cli.decrypt_backup_bytes(blob_a, secret=secret) == raw_sql
    assert backup_cli.decrypt_backup_bytes(blob_b, secret=secret) == raw_sql

    # Wrong decryption key fails HMAC check
    with pytest.raises(ValueError, match="integrity check failed"):
        backup_cli.decrypt_backup_bytes(blob_a, secret=other_secret)

    # Short key rejected
    with pytest.raises(ValueError, match="at least 32"):
        backup_cli.encrypt_backup_bytes(raw_sql, secret="too-short")

    # 1-bit flip in ciphertext fails HMAC check before decryption
    tampered = bytearray(blob_a)
    tampered[25] ^= 0x01
    with pytest.raises(ValueError, match="integrity check failed"):
        backup_cli.decrypt_backup_bytes(bytes(tampered), secret=secret)

    # Truncated or bad magic header rejected
    with pytest.raises(ValueError, match="Invalid or truncated"):
        backup_cli.decrypt_backup_bytes(b"BADHDR" + blob_a[6:], secret=secret)


def test_create_verify_manifest_tamper_and_retention_pruning(tmp_path: Path):
    secret = secrets.token_hex(32)
    raw_sql = b"CREATE TABLE t (id INT PRIMARY KEY);\nINSERT INTO t VALUES (1);\n"

    # Seed an old backup and manifest (45 days old)
    old_archive = tmp_path / "cyberhub_20250101_000000Z.sql.gz.enc"
    old_manifest = tmp_path / "cyberhub_20250101_000000Z.sql.gz.enc.sha256"
    old_archive.write_bytes(b"old-encrypted-data")
    old_manifest.write_text("deadbeef  cyberhub_20250101_000000Z.sql.gz.enc\n", encoding="utf-8")
    old_ts = (datetime.now(timezone.utc) - timedelta(days=45)).timestamp()
    os.utime(old_archive, (old_ts, old_ts))

    archive = backup_cli.create_encrypted_backup(
        out_dir=tmp_path,
        secret=secret,
        raw_sql=raw_sql,
        retention_days=30,
    )
    manifest = archive.with_suffix(archive.suffix + ".sha256")
    assert archive.exists()
    assert manifest.exists()
    # Old archive + manifest pruned
    assert not old_archive.exists()
    assert not old_manifest.exists()

    # Verify passes & reports uncompressed length
    assert backup_cli.verify_encrypted_backup(archive, secret=secret) == len(raw_sql)

    # Corrupt SHA-256 manifest -> detected immediately
    manifest.write_text("0" * 64 + f"  {archive.name}\n", encoding="utf-8")
    with pytest.raises(ValueError, match="SHA-256 manifest checksum mismatch"):
        backup_cli.verify_encrypted_backup(archive, secret=secret)


def test_backup_cli_encrypt_verify_and_restore_end_to_end(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    secret = secrets.token_hex(32)
    source_sql = tmp_path / "source.sql"
    restored_sql = tmp_path / "restored.sql"
    backup_dir = tmp_path / "out"
    payload = "-- Bảng hóa đơn CyberHub\nSELECT 42;\n".encode("utf-8")
    source_sql.write_bytes(payload)

    # Missing key -> rc = 2
    monkeypatch.delenv("BACKUP_ENCRYPTION_KEY", raising=False)
    assert backup_cli.main(["--input-file", str(source_sql), "--out-dir", str(backup_dir)]) == 2

    # Encrypt -> Verify -> Restore with valid key
    monkeypatch.setenv("BACKUP_ENCRYPTION_KEY", secret)
    assert backup_cli.main(["--input-file", str(source_sql), "--out-dir", str(backup_dir)]) == 0
    archives = list(backup_dir.glob("*.sql.gz.enc"))
    assert len(archives) == 1

    assert backup_cli.main(["--verify", str(archives[0])]) == 0
    assert backup_cli.main(["--restore", str(archives[0]), "--output", str(restored_sql)]) == 0
    assert restored_sql.read_bytes() == payload


# ---------------------------------------------------------------------------
# 3. Infrastructure Configuration Structural Guardrails (OSI Layers 1-4)
# ---------------------------------------------------------------------------


def test_infrastructure_hardening_artifacts_contain_required_directives():
    compose_tls = (REPO_ROOT / "docker-compose.prod-tls.yml").read_text(encoding="utf-8")
    assert "ports: !reset []" in compose_tls
    assert "--require_secure_transport=ON" in compose_tls
    assert "internal: true" in compose_tls
    assert 'CYBERHUB_COOKIE_SECURE: "true"' in compose_tls
    assert 'CYBERHUB_HSTS_ENABLED: "true"' in compose_tls
    assert 'CYBERHUB_API_DOCS_ENABLED: "false"' in compose_tls
    assert 'MYSQL_REQUIRE_TLS: "true"' in compose_tls
    assert "scripts.backup_mysql_encrypted" in compose_tls

    caddyfile = (REPO_ROOT / "infra" / "caddy" / "Caddyfile").read_text(encoding="utf-8")
    assert "Strict-Transport-Security" in caddyfile
    assert "/api/v1/events/stream" in caddyfile
    assert "flush_interval -1" in caddyfile
    assert "tls1.2 tls1.3" in caddyfile

    nginx_tls = (REPO_ROOT / "infra" / "nginx" / "cyberhub-tls.conf").read_text(encoding="utf-8")
    assert "return 301 https://" in nginx_tls
    assert "TLSv1.2 TLSv1.3" in nginx_tls
    assert "Strict-Transport-Security" in nginx_tls
    assert "proxy_buffering off" in nginx_tls

    vlan_doc = (REPO_ROOT / "infra" / "network" / "vlan_firewall_policy.md").read_text(encoding="utf-8")
    for token in ("VLAN 10", "VLAN 20", "VLAN 30", "Port Isolation", "3306", "6379", "MikroTik"):
        assert token in vlan_doc

    ps_script = (REPO_ROOT / "infra" / "workstation" / "harden_gaming_pc.ps1").read_text(encoding="utf-8")
    for token in ("USBSTOR", "Deny_Write", "NoDriveTypeAutoRun", "DisableRegistryTools", "DryRun", "Apply", "Revert", "Status"):
        assert token in ps_script

    env_example = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
    for var in (
        "CYBERHUB_PII_ENCRYPTION_KEY",
        "CYBERHUB_HSTS_ENABLED",
        "MYSQL_REQUIRE_TLS",
        "REDIS_PASSWORD",
        "BACKUP_ENCRYPTION_KEY",
    ):
        assert var in env_example

    guide = (REPO_ROOT / "docs" / "guides" / "INFRASTRUCTURE_OSI_HARDENING.md").read_text(encoding="utf-8")
    assert "docker-compose.prod-tls.yml" in guide
    assert "generate_prod_env" in guide
    assert "backup_mysql_encrypted" in guide
    assert "harden_gaming_pc.ps1" in guide

    # Group 1 Production Hardening Checks:
    # 1) Non-root backup volume ownership pre-created in Dockerfile.api
    # 2) Uvicorn proxy headers restricted to trusted private subnets (no wildcard '*')
    dockerfile_api = (REPO_ROOT / "Dockerfile.api").read_text(encoding="utf-8")
    assert "/var/backups/cyberhub" in dockerfile_api
    assert "chown -R cyberhub:cyberhub /app /var/backups/cyberhub" in dockerfile_api
    assert "chmod 700 /var/backups/cyberhub" in dockerfile_api
    assert "--forwarded-allow-ips='*'" not in dockerfile_api
    assert "UVICORN_FORWARDED_ALLOW_IPS" in dockerfile_api
    assert "UVICORN_FORWARDED_ALLOW_IPS" in compose_tls


def test_pii_crypto_and_api_config_enforce_dedicated_pii_key_in_mysql_mode(
    monkeypatch: pytest.MonkeyPatch,
):
    from cyberhub_manager.infrastructure.pii_crypto import decrypt_pii, encrypt_pii
    from cyberhub_manager.presentation.api.config import load_api_settings

    jwt_secret = secrets.token_hex(32)
    pii_key = secrets.token_hex(32)

    monkeypatch.setenv("CYBERHUB_API_MODE", "mysql")
    monkeypatch.setenv("CYBERHUB_JWT_SECRET", jwt_secret)
    monkeypatch.delenv("CYBERHUB_PII_ENCRYPTION_KEY", raising=False)

    # Must fail-fast instead of silently reusing CYBERHUB_JWT_SECRET in mysql mode
    with pytest.raises(RuntimeError, match="CYBERHUB_PII_ENCRYPTION_KEY"):
        encrypt_pii("001099012345")

    with pytest.raises(RuntimeError, match="CYBERHUB_PII_ENCRYPTION_KEY"):
        load_api_settings({"mode": "mysql", "jwt_secret": jwt_secret})

    # Reusing identical key for JWT and PII must also be rejected
    monkeypatch.setenv("CYBERHUB_PII_ENCRYPTION_KEY", jwt_secret)
    with pytest.raises(RuntimeError, match="distinct from CYBERHUB_JWT_SECRET"):
        load_api_settings({"mode": "mysql"})

    # Dedicated >=32-char PII key distinct from JWT succeeds cleanly
    monkeypatch.setenv("CYBERHUB_PII_ENCRYPTION_KEY", pii_key)
    settings = load_api_settings({"mode": "mysql"})
    assert settings.mode == "mysql"
    token = encrypt_pii("001099012345")
    assert token is not None and token.startswith("enc:v1:")
    assert decrypt_pii(token) == "001099012345"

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


# ---------------------------------------------------------------------------
# 4. Layer #4 & #5: Real-Time Telegram/Webhook Alerter, WAF, Server & CI Gate
# ---------------------------------------------------------------------------


def test_security_alert_dispatcher_telegram_hmac_webhook_pii_scrubbing_and_bulk_reveal():
    from types import SimpleNamespace
    import hashlib
    import hmac
    import json

    from cyberhub_manager.infrastructure.security_alerts import SecurityAlertDispatcher

    dispatched: list[tuple[str, dict, dict]] = []
    wh_secret = "alert-webhook-signing-secret-32chars!!"

    dispatcher = SecurityAlertDispatcher(
        telegram_bot_token="123456:TEST_BOT_TOKEN",
        telegram_chat_id="-100999888",
        webhook_url="https://hooks.example.test/cyberhub-soc",
        webhook_secret=wh_secret,
        cooldown_seconds=60,
        bulk_reveal_threshold=3,
        sender=lambda url, body, headers: dispatched.append((url, body, headers)),
        sync_delivery=True,
    )
    actor = SimpleNamespace(employee_id=7, username="nhanvien01", role="STAFF", store_id=1)

    # 1) Rolling BULK_PHONE_REVEAL fires on the 3rd reveal inside the window
    assert dispatcher.notify_audit_event(action="CUSTOMER_PHONE_REVEAL", actor=actor, entity_id=1) is False
    assert dispatcher.notify_audit_event(action="CUSTOMER_PHONE_REVEAL", actor=actor, entity_id=2) is False
    assert (
        dispatcher.notify_audit_event(
            action="CUSTOMER_PHONE_REVEAL",
            actor=actor,
            entity_id=3,
            details={"phone": "0901234567", "reason": "counter_lookup"},
        )
        is True
    )
    # Dispatched to BOTH Telegram and Signed Webhook
    assert len(dispatched) == 2
    tg_url, tg_body, _ = dispatched[0]
    wh_url, wh_body, wh_headers = dispatched[1]
    assert tg_url.endswith("/bot123456:TEST_BOT_TOKEN/sendMessage")
    assert tg_body["chat_id"] == "-100999888"
    assert "BULK_PHONE_REVEAL" in tg_body["text"]
    # Raw PII (customer phone) MUST be redacted before leaving the server
    assert "0901234567" not in tg_body["text"]
    assert "[REDACTED]" in tg_body["text"]
    assert wh_url == "https://hooks.example.test/cyberhub-soc"
    assert wh_body["event"]["code"] == "BULK_PHONE_REVEAL"
    assert wh_body["event"]["details"]["phone"] == "[REDACTED]"

    # Verify HMAC-SHA256 webhook signature
    raw = json.dumps(wh_body, ensure_ascii=False).encode("utf-8")
    expected_sig = "sha256=" + hmac.new(wh_secret.encode("utf-8"), raw, hashlib.sha256).hexdigest()
    assert wh_headers["X-CyberHub-Alert-Signature"] == expected_sig

    # 2) Cooldown deduplicates repeated non-critical alerts, while CRITICAL alerts bypass cooldown
    assert dispatcher.emit(code="INVOICE_EXPORT_CSV", actor=actor, entity_id=1) is True
    assert dispatcher.emit(code="INVOICE_EXPORT_CSV", actor=actor, entity_id=1) is False
    assert dispatcher.emit(code="VIETQR_BANK_ACCOUNT_UPDATE", actor=actor, entity_id=1) is True
    assert dispatcher.emit(code="VIETQR_BANK_ACCOUNT_UPDATE", actor=actor, entity_id=1) is True


def test_layer4_and_layer5_waf_mysql_roles_server_hardening_and_ci_security_gate():
    waf_doc = (REPO_ROOT / "infra" / "waf" / "cloudflare_waf_rules.md").read_text(encoding="utf-8")
    for token in ("sqlmap", "nuclei", 'ip.geoip.country ne "VN"', "owasp/modsecurity-crs", "/api/v1/backoffice"):
        assert token in waf_doc

    server_sh = (REPO_ROOT / "infra" / "server" / "harden_linux_server.sh").read_text(encoding="utf-8")
    for token in (
        "PasswordAuthentication no",
        "PermitRootLogin no",
        "unattended-upgrades",
        "fail2ban",
        "ufw default deny incoming",
        "/etc/cyberhub",
        "/var/backups/cyberhub",
    ):
        assert token in server_sh

    mysql_roles = (REPO_ROOT / "infra" / "mysql" / "init_roles.sql").read_text(encoding="utf-8")
    assert "REQUIRE SSL" in mysql_roles
    assert "'cyberhub_app'@'%'" in mysql_roles
    assert "'cyberhub_backup'@'%'" in mysql_roles
    assert "GRANT SELECT, INSERT, UPDATE ON cyberhub_manager.* TO 'cyberhub_app'@'%'" in mysql_roles
    assert "REVOKE UPDATE ON cyberhub_manager.management_audit FROM 'cyberhub_app'@'%'" in mysql_roles
    assert "GRANT FILE" not in mysql_roles and "GRANT SUPER" not in mysql_roles

    ci_gate = (REPO_ROOT / ".github" / "workflows" / "security-gate.yml").read_text(encoding="utf-8")
    for token in ("gitleaks/gitleaks-action", "bandit -r src scripts", "pip-audit", "npm audit --audit-level=high", "test_security_osi_hardening.py"):
        assert token in ci_gate

    gitleaks_cfg = (REPO_ROOT / ".gitleaks.toml").read_text(encoding="utf-8")
    assert "useDefault = true" in gitleaks_cfg


def test_compose_workers_receive_pii_key_and_prod_env_enforces_2fa_and_dlp():
    compose_dev = (REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    compose_tls = (REPO_ROOT / "docker-compose.prod-tls.yml").read_text(encoding="utf-8")

    # Both worker & email-worker must receive CYBERHUB_PII_ENCRYPTION_KEY in mysql mode
    assert compose_dev.count("CYBERHUB_PII_ENCRYPTION_KEY:") >= 4
    assert compose_tls.count("CYBERHUB_PII_ENCRYPTION_KEY:") >= 3
    assert "${REDIS_URL:-redis://redis:6379/0}" in compose_dev
    for token in (
        "CYBERHUB_PHONE_REVEAL_LIMIT",
        "CYBERHUB_DLP_AUTO_REVOKE_ON_SCRAPING",
        "CYBERHUB_WEBHOOK_RATE_LIMIT",
        "CYBERHUB_AI_CHAT_LIMIT",
        "CYBERHUB_ALERT_COOLDOWN_SECONDS",
    ):
        assert token in compose_tls

    values = env_cli.generate_production_env_dict("app.cyberhub.vn")
    assert values["CYBERHUB_REQUIRE_PRIVILEGED_2FA"] == "true"
    assert values["CYBERHUB_DLP_AUTO_REVOKE_ON_SCRAPING"] == "true"
    assert env_cli.audit_production_env(values) == []

    values["CYBERHUB_REQUIRE_PRIVILEGED_2FA"] = "false"
    values["CYBERHUB_DLP_AUTO_REVOKE_ON_SCRAPING"] = "false"
    joined = "\n".join(env_cli.audit_production_env(values))
    assert "CYBERHUB_REQUIRE_PRIVILEGED_2FA" in joined
    assert "CYBERHUB_DLP_AUTO_REVOKE_ON_SCRAPING" in joined

    from cyberhub_manager.infrastructure.security_alerts import _default_http_post

    with pytest.raises(ValueError, match="http:// or https://"):
        _default_http_post("file:///etc/passwd", {}, {})


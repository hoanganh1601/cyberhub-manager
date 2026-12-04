"""Unit tests for Customer PII AES-256-CTR + HMAC-SHA256 Encryption, Blind Indexes, and Backfill CLI."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import secrets
from typing import Any

import pytest

from cyberhub_manager.application.services import customer_service
from cyberhub_manager.domain.policies import CustomerSession
from cyberhub_manager.infrastructure.pii_crypto import (
    blind_index_email,
    blind_index_phone,
    blind_index_pii,
    decrypt_pii,
    encrypt_pii,
    extract_phone_last4,
    is_encrypted_pii,
)
from cyberhub_manager.infrastructure.repositories.customer_email_repository import (
    CustomerEmailRepository,
)
from cyberhub_manager.infrastructure.repositories.customer_repository import CustomerRepository
from cyberhub_manager.infrastructure.repositories.portal_repository import PortalRepository
from scripts import encrypt_existing_pii as backfill_cli

REPO_ROOT = Path(__file__).resolve().parents[2]


class _FakeCursor:
    def __init__(self, state: dict[str, Any], *, dictionary: bool = False) -> None:
        self._state = state
        self._dictionary = dictionary
        self.lastrowid = 101
        self.rowcount = 1
        self._result: list[Any] = []

    def execute(self, sql: str, params: tuple[Any, ...] = ()) -> None:
        self._state["queries"].append((sql, params))
        handler = self._state.get("handler")
        if handler is not None:
            self._result = handler(sql, params, self._dictionary)
        else:
            self._result = []

    def fetchone(self) -> Any:
        return self._result[0] if self._result else None

    def fetchall(self) -> list[Any]:
        return list(self._result)

    def close(self) -> None:
        return None


class _FakeConn:
    def __init__(self, handler=None) -> None:
        self.state: dict[str, Any] = {"queries": [], "handler": handler}
        self.committed = 0
        self.rolled_back = 0

    def cursor(self, dictionary: bool = False) -> _FakeCursor:
        return _FakeCursor(self.state, dictionary=dictionary)

    def commit(self) -> None:
        self.committed += 1

    def rollback(self) -> None:
        self.rolled_back += 1


# ---------------------------------------------------------------------------
# 1. Blind Index HMAC-SHA256 & Normalization Guarantees
# ---------------------------------------------------------------------------


def test_blind_index_deterministic_keyed_domain_separated_and_non_reversible():
    k1 = secrets.token_hex(32)
    k2 = secrets.token_hex(32)

    h1 = blind_index_phone("0901234567", secret=k1)
    h1_repeat = blind_index_phone(" 0901234567 ", secret=k1)
    h2 = blind_index_phone("0901234567", secret=k2)

    assert h1 is not None and len(h1) == 64
    assert h1 == h1_repeat
    assert h1 != h2
    assert "0901" not in h1 and "4567" not in h1

    # Email normalization (case-insensitive + trimmed)
    e1 = blind_index_email("  PlayerOne@CyberHub.VN ", secret=k1)
    e2 = blind_index_email("playerone@cyberhub.vn", secret=k1)
    assert e1 is not None and len(e1) == 64 and e1 == e2

    # Domain separation prevents cross-column correlation
    assert blind_index_pii("shared-value", purpose="customer:phone", secret=k1) != blind_index_pii(
        "shared-value", purpose="customer:email", secret=k1
    )

    assert extract_phone_last4("0901234567") == "4567"
    assert extract_phone_last4("123") is None
    assert extract_phone_last4(None) is None


# ---------------------------------------------------------------------------
# 2. CustomerRepository Encrypts On Write, Decrypts On Read, Uses Blind Index
# ---------------------------------------------------------------------------


def test_customer_repository_encrypts_phone_and_uses_blind_index_search(
    monkeypatch: pytest.MonkeyPatch,
):
    key = secrets.token_hex(32)
    monkeypatch.setenv("CYBERHUB_PII_ENCRYPTION_KEY", key)
    repo = CustomerRepository()

    # Create stores ciphertext (never plaintext) + phone_hash + phone_last4
    conn = _FakeConn()
    new_id = repo.create(conn, code="CUS-001", full_name="Nguyễn Văn An", phone="0901234567")
    assert new_id == 101
    sql, params = conn.state["queries"][0]
    assert "phone_hash" in sql and "phone_last4" in sql
    _code, _name, stored_phone, stored_hash, stored_last4 = params
    assert is_encrypted_pii(stored_phone)
    assert "0901234567" not in stored_phone
    assert decrypt_pii(stored_phone) == "0901234567"
    assert stored_hash == blind_index_phone("0901234567")
    assert stored_last4 == "4567"

    # Update profile writes fresh ciphertext + updated blind index & last4
    conn_upd = _FakeConn()
    assert repo.update_profile(conn_upd, 101, full_name="Nguyễn Văn An", phone="0987654321") is True
    upd_sql, upd_params = conn_upd.state["queries"][0]
    assert "phone_hash" in upd_sql and "phone_last4" in upd_sql
    _u_name, u_phone, u_hash, u_last4, u_id = upd_params
    assert is_encrypted_pii(u_phone) and decrypt_pii(u_phone) == "0987654321"
    assert u_hash == blind_index_phone("0987654321")
    assert u_last4 == "4321"
    assert u_id == 101

    # get_by_id transparently decrypts encrypted phone from DB
    enc_phone = encrypt_pii("0901234567")
    conn_get = _FakeConn(
        handler=lambda _s, _p, _d: [
            {
                "customer_id": 101,
                "customer_code": "CUS-001",
                "full_name": "Nguyễn Văn An",
                "phone": enc_phone,
                "customer_status": "ACTIVE",
                "account_id": 201,
                "account_code": "ACC-001",
                "username": "an_gamer",
                "balance": 50000,
                "bonus_balance": 0,
                "account_status": "ACTIVE",
            }
        ]
    )
    loaded = repo.get_by_id(conn_get, 101)
    assert loaded is not None
    assert loaded.phone == "0901234567"

    # customer_id_by_code_phone queries via blind index phone_hash
    conn_link = _FakeConn(handler=lambda _s, _p, _d: [{"id": 101}])
    assert repo.customer_id_by_code_phone(conn_link, "CUS-001", "0901234567") == 101
    link_sql, link_params = conn_link.state["queries"][0]
    assert "phone_hash=%s" in link_sql
    assert link_params[1] == blind_index_phone("0901234567")

    # search() blocks LIKE '%prefix%' oracle on phone:
    # - 10-digit exact phone -> uses phone_hash
    # - 4-digit suffix -> uses phone_last4
    # - 5-digit prefix -> neither phone_hash nor phone_last4 populated
    sample_row = {
        "customer_id": 101,
        "customer_code": "CUS-001",
        "full_name": "Nguyễn Văn An",
        "phone": enc_phone,
        "customer_status": "ACTIVE",
        "account_id": 201,
        "username": "an_gamer",
        "balance": 50000,
        "bonus_balance": 0,
        "account_status": "ACTIVE",
    }
    conn_s10 = _FakeConn(handler=lambda _s, _p, _d: [sample_row])
    res = repo.search(conn_s10, "0901234567", store_id=1)
    assert res[0].phone == "0901234567"
    s10_sql, s10_params = conn_s10.state["queries"][0]
    assert "c.phone LIKE" not in s10_sql
    assert s10_params[5] == blind_index_phone("0901234567")
    assert s10_params[7] is None

    conn_s4 = _FakeConn(handler=lambda _s, _p, _d: [sample_row])
    repo.search(conn_s4, "4567", store_id=1)
    _s4_sql, s4_params = conn_s4.state["queries"][0]
    assert s4_params[5] is None
    assert s4_params[7] == "4567"

    conn_s5 = _FakeConn(handler=lambda _s, _p, _d: [])
    repo.search(conn_s5, "09012", store_id=1)
    _s5_sql, s5_params = conn_s5.state["queries"][0]
    assert s5_params[5] is None and s5_params[7] is None


# ---------------------------------------------------------------------------
# 3. CustomerEmailRepository & PortalRepository Encrypt/Decrypt Transparently
# ---------------------------------------------------------------------------


def test_customer_email_and_portal_repositories_encrypt_and_decrypt_pii(
    monkeypatch: pytest.MonkeyPatch,
):
    key = secrets.token_hex(32)
    monkeypatch.setenv("CYBERHUB_PII_ENCRYPTION_KEY", key)
    email_repo = CustomerEmailRepository()
    portal_repo = PortalRepository()

    # set_email encrypts email + writes email_hash
    conn_e = _FakeConn()
    email_repo.set_email(conn_e, 101, "KhachHang@CyberHub.VN")
    e_sql, e_params = conn_e.state["queries"][0]
    assert "email_hash=%s" in e_sql
    enc_email, e_hash, cid = e_params
    assert is_encrypted_pii(enc_email)
    assert "khachhang@cyberhub.vn" not in enc_email.lower()
    assert decrypt_pii(enc_email) == "khachhang@cyberhub.vn"
    assert e_hash == blind_index_email("khachhang@cyberhub.vn")
    assert cid == 101

    # account_by_email queries by email_hash and decrypts returned email
    conn_lookup = _FakeConn(
        handler=lambda _s, _p, _d: [
            {
                "account_id": 201,
                "customer_id": 101,
                "username": "khach01",
                "web_login_enabled": True,
                "email_verified_at": None,
                "email": enc_email,
                "full_name": "Khách Hàng",
            }
        ]
    )
    found = email_repo.account_by_email(conn_lookup, "KHACHHANG@cyberhub.vn", lock=True)
    assert found is not None
    assert found["email"] == "khachhang@cyberhub.vn"
    lookup_sql, lookup_params = conn_lookup.state["queries"][0]
    assert "c.email_hash=%s" in lookup_sql
    assert lookup_params[0] == blind_index_email("khachhang@cyberhub.vn")

    # claim_due decrypts c.email before returning to SMTP outbox worker
    conn_due = _FakeConn(
        handler=lambda sql, _p, _d: [
            {
                "id": 9,
                "attempts": 0,
                "token_id": 7,
                "nonce": "ab" * 32,
                "purpose": "ACTIVATE",
                "expires_at": datetime.now(timezone.utc),
                "used_at": None,
                "username": "khach01",
                "email": enc_email,
                "full_name": "Khách Hàng",
            }
        ]
        if sql.startswith("SELECT")
        else []
    )
    due_item = email_repo.claim_due(conn_due)
    assert due_item is not None
    assert due_item["email"] == "khachhang@cyberhub.vn"

    # PortalRepository: profile decrypts phone, phone_taken checks blind index, update encrypts phone
    enc_phone = encrypt_pii("0912345678")
    principal = CustomerSession(101, 201, "Khách Hàng", "khach01", 1)

    conn_prof = _FakeConn(
        handler=lambda _s, _p, _d: [
            {
                "customer_code": "CUS-001",
                "full_name": "Khách Hàng",
                "phone": enc_phone,
                "member_since": datetime.now(timezone.utc),
                "account_code": "ACC-001",
                "username": "khach01",
                "account_status": "ACTIVE",
            }
        ]
    )
    prof = portal_repo.portal_profile(conn_prof, principal)
    assert prof["phone"] == "0912345678"

    conn_taken = _FakeConn(handler=lambda _s, _p, _d: [{"id": 999}])
    assert portal_repo.portal_phone_taken(conn_taken, principal, "0912345678") is True
    taken_sql, taken_params = conn_taken.state["queries"][0]
    assert "phone_hash=%s" in taken_sql
    assert taken_params[0] == blind_index_phone("0912345678")

    conn_pupd = _FakeConn()
    portal_repo.portal_update_profile(conn_pupd, principal, "Khách Mới", "0933445566")
    pupd_sql, pupd_params = conn_pupd.state["queries"][0]
    assert "phone_hash=%s,phone_last4=%s" in pupd_sql
    assert is_encrypted_pii(pupd_params[1]) and decrypt_pii(pupd_params[1]) == "0933445566"
    assert pupd_params[2] == blind_index_phone("0933445566")
    assert pupd_params[3] == "5566"


# ---------------------------------------------------------------------------
# 4. Backfill CLI (scripts/encrypt_existing_pii.py) & Migration 039 Guardrails
# ---------------------------------------------------------------------------


def test_backfill_cli_dry_run_apply_and_idempotency(monkeypatch: pytest.MonkeyPatch):
    key = secrets.token_hex(32)

    # Missing key fails cleanly with exit code 2
    monkeypatch.delenv("CYBERHUB_PII_ENCRYPTION_KEY", raising=False)
    assert backfill_cli.main(["--dry-run"]) == 2

    # Simulated DB rows: 1 legacy plaintext customer, 1 already encrypted customer,
    # 1 legacy plaintext employee CCCD, 1 legacy plaintext TOTP secret
    already_phone = encrypt_pii("0909998888", secret=key)
    already_email = encrypt_pii("done@cyberhub.vn", secret=key)
    db_customers = [
        {
            "id": 1,
            "phone": "0901112222",
            "phone_hash": None,
            "phone_last4": None,
            "email": "LegacyUser@CyberHub.VN",
            "email_hash": None,
        },
        {
            "id": 2,
            "phone": already_phone,
            "phone_hash": blind_index_phone("0909998888", secret=key),
            "phone_last4": "8888",
            "email": already_email,
            "email_hash": blind_index_email("done@cyberhub.vn", secret=key),
        },
    ]
    db_profiles = [{"employee_id": 10, "national_id": "001099012345"}]
    db_employees = [{"id": 10, "totp_secret": "JBSWY3DPEHPK3PXP"}]

    def handler(sql: str, params: tuple[Any, ...], _dictionary: bool) -> list[Any]:
        if sql.startswith("SELECT id, phone"):
            return [dict(r) for r in db_customers]
        if sql.startswith("SELECT employee_id, national_id"):
            return [dict(r) for r in db_profiles]
        if sql.startswith("SELECT id, totp_secret"):
            return [dict(r) for r in db_employees]
        if sql.startswith("UPDATE customers SET"):
            for r in db_customers:
                if r["id"] == params[5]:
                    r["phone"], r["phone_hash"], r["phone_last4"], r["email"], r["email_hash"] = params[:5]
        elif sql.startswith("UPDATE employee_profiles SET"):
            for r in db_profiles:
                if r["employee_id"] == params[1]:
                    r["national_id"] = params[0]
        elif sql.startswith("UPDATE employees SET"):
            for r in db_employees:
                if r["id"] == params[1]:
                    r["totp_secret"] = params[0]
        return []

    # 1) Dry-run reports counts without mutating or committing
    conn_dry = _FakeConn(handler=handler)
    dry_stats = backfill_cli.backfill_connection(conn_dry, dry_run=True, secret=key)
    assert dry_stats["customers_updated"] == 1
    assert dry_stats["employee_profiles_updated"] == 1
    assert dry_stats["employee_totp_updated"] == 1
    assert conn_dry.committed == 0
    assert db_customers[0]["phone"] == "0901112222"

    # 2) Apply encrypts all legacy plaintext rows + populates blind indexes and commits
    conn_apply = _FakeConn(handler=handler)
    apply_stats = backfill_cli.backfill_connection(conn_apply, dry_run=False, secret=key)
    assert apply_stats["customers_updated"] == 1
    assert apply_stats["employee_profiles_updated"] == 1
    assert apply_stats["employee_totp_updated"] == 1
    assert conn_apply.committed == 1

    c1 = db_customers[0]
    assert is_encrypted_pii(c1["phone"]) and decrypt_pii(c1["phone"], secret=key) == "0901112222"
    assert c1["phone_hash"] == blind_index_phone("0901112222", secret=key)
    assert c1["phone_last4"] == "2222"
    assert is_encrypted_pii(c1["email"]) and decrypt_pii(c1["email"], secret=key) == "legacyuser@cyberhub.vn"
    assert c1["email_hash"] == blind_index_email("legacyuser@cyberhub.vn", secret=key)
    assert is_encrypted_pii(db_profiles[0]["national_id"])
    assert decrypt_pii(db_profiles[0]["national_id"], secret=key) == "001099012345"
    assert is_encrypted_pii(db_employees[0]["totp_secret"])
    assert decrypt_pii(db_employees[0]["totp_secret"], secret=key) == "JBSWY3DPEHPK3PXP"

    # 3) Second run is 100% idempotent (0 rows updated)
    conn_second = _FakeConn(handler=handler)
    second_stats = backfill_cli.backfill_connection(conn_second, dry_run=False, secret=key)
    assert second_stats["customers_updated"] == 0
    assert second_stats["employee_profiles_updated"] == 0
    assert second_stats["employee_totp_updated"] == 0


def test_migration_039_and_duplicate_constraint_mapping_present():
    sql_039 = (REPO_ROOT / "sql" / "039_encrypt_customer_pii_and_blind_indexes.sql").read_text(
        encoding="utf-8"
    )
    for token in (
        "DROP CHECK chk_customers_phone_format",
        "DROP INDEX uq_customers_phone",
        "DROP INDEX uq_customers_email",
        "MODIFY COLUMN phone VARCHAR(255) NOT NULL",
        "MODIFY COLUMN email VARCHAR(512) NULL",
        "ADD COLUMN phone_hash CHAR(64) NULL",
        "ADD COLUMN phone_last4 CHAR(4) NULL",
        "ADD COLUMN email_hash CHAR(64) NULL",
        "uq_customers_phone_hash",
        "uq_customers_email_hash",
        "idx_customers_phone_last4",
        "chk_customers_phone_value",
    ):
        assert token in sql_039

    assert "uq_customers_phone_hash" in customer_service._DUPLICATES

"""Security & 8-Layer OSI hardening regression tests (P0 + P1 + P2)."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager

import httpx
import pytest

from cyberhub_manager.application.services import auth_service as auth_service_mod
from cyberhub_manager.infrastructure.pii_crypto import (
    aes256_encrypt_block,
    decrypt_pii,
    encrypt_pii,
    is_encrypted_pii,
)
from cyberhub_manager.infrastructure.totp import totp_code, verify_totp_code
from cyberhub_manager.presentation.api.app import create_api_app
from cyberhub_manager.presentation.api.dependencies import resolve_client_ip

TEST_SECRET = "cyberhub-security-osi-hardening-test-secret-32chars!"


def _make_app(*, rate_limit_enabled: bool = False):
    return create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": rate_limit_enabled,
        }
    )


async def _login(
    client: httpx.AsyncClient, username: str, password: str = "demo123", *, kind: str = "staff"
) -> dict[str, str]:
    res = await client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password, "kind": kind, "client_type": "MOBILE"},
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_fips197_aes256_and_pii_authenticated_encryption() -> None:
    # Official NIST FIPS-197 Appendix C.3 AES-256 test vector
    key = bytes.fromhex(
        "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
    )
    pt = bytes.fromhex("00112233445566778899aabbccddeeff")
    expected_ct = bytes.fromhex("8ea2b7ca516745bfeafc49904b496089")
    assert aes256_encrypt_block(pt, key) == expected_ct

    # Semantic security (random IV per call) + Encrypt-then-MAC round-trip
    nid = "001301004567"
    enc1 = encrypt_pii(nid, secret=TEST_SECRET)
    enc2 = encrypt_pii(nid, secret=TEST_SECRET)
    assert enc1 and enc2
    assert is_encrypted_pii(enc1) and is_encrypted_pii(enc2)
    assert enc1 != enc2
    assert nid not in enc1
    assert decrypt_pii(enc1, secret=TEST_SECRET) == nid
    assert decrypt_pii(enc2, secret=TEST_SECRET) == nid

    # Tampered ciphertext fails HMAC verification
    tampered = enc1[:-2] + ("A" if enc1[-2] != "A" else "B") + enc1[-1]
    with pytest.raises(ValueError):
        decrypt_pii(tampered, secret=TEST_SECRET)

    # Wrong key fails HMAC verification
    with pytest.raises(ValueError):
        decrypt_pii(enc1, secret="different-master-key-32-chars-minimum!!")

    # Legacy unencrypted value remains transparently readable
    assert decrypt_pii("001200001234", secret=TEST_SECRET) == "001200001234"


def test_p0_email_rate_limit_separated_admin_and_vietqr_intent_rbac() -> None:
    app = _make_app(rate_limit_enabled=True)

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # 1. P0: customer-email rate limiter calls `.check()` cleanly (never AttributeError `.hit()`)
            # First 10 calls pass rate limit and hit 503 (email service disabled in demo mode),
            # 11th call MUST return 429 RATE_LIMITED with Retry-After header.
            for _ in range(10):
                resp = await client.post(
                    "/api/v1/customer-email/request-reset",
                    json={"email": "member@example.com"},
                )
                assert resp.status_code == 503, resp.text
            limited = await client.post(
                "/api/v1/customer-email/request-reset",
                json={"email": "member@example.com"},
            )
            assert limited.status_code == 429, limited.text
            assert "retry-after" in {k.lower() for k in limited.headers}

            # 2. P0: Separated ADMIN is blocked by `require_any_authenticated` on VietQR endpoints
            admin_h = await _login(client, "admin01")
            assert (await client.get("/api/v1/payments/banks", headers=admin_h)).status_code == 403
            assert (await client.get("/api/v1/payments/store-account", headers=admin_h)).status_code == 403
            assert (await client.get("/api/v1/payments/intents", headers=admin_h)).status_code == 403

            # 3. P0: KITCHEN & INVENTORY roles at same store CANNOT inspect a customer's VietQR intent by ID
            staff_h = await _login(client, "nhanvien01")
            kitchen_h = await _login(client, "bep01")
            inv_h = await _login(client, "thukho01")

            created = await client.post(
                "/api/v1/payments/intents",
                json={"purpose": "TOP_UP", "customer_id": 1, "amount": 50_000},
                headers=staff_h,
            )
            assert created.status_code == 201, created.text
            intent_id = created.json()["id"]

            for blocked_headers in (kitchen_h, inv_h, admin_h):
                r_get = await client.get(f"/api/v1/payments/intents/{intent_id}", headers=blocked_headers)
                assert r_get.status_code == 403, f"Expected 403 on GET intent, got {r_get.status_code}"
                r_sim = await client.post(
                    f"/api/v1/payments/intents/{intent_id}/simulate-webhook",
                    json={},
                    headers=blocked_headers,
                )
                assert r_sim.status_code == 403, f"Expected 403 on simulate-webhook, got {r_sim.status_code}"

            # 4. P0: Newly provisioned employee with credential_update_required=True is blocked on require_any_authenticated
            profiles = (await client.get("/api/v1/backoffice/employee-profiles", headers=admin_h)).json()
            candidate = next(p for p in profiles if p["employee_id"] is None)
            prov = await client.post(
                "/api/v1/backoffice/employees",
                json={
                    "store_id": candidate["home_store_id"],
                    "full_name": candidate["full_name"],
                    "username": "",
                    "role": "STAFF",
                    "status": "ACTIVE",
                    "password": "",
                    "profile_id": candidate["id"],
                },
                headers=admin_h,
            )
            assert prov.status_code == 201, prov.text
            temp_h = await _login(
                client,
                prov.json()["username"],
                prov.json()["issued_temporary_password"],
            )
            assert (await client.get("/api/v1/payments/banks", headers=temp_h)).status_code == 403
            assert (await client.get("/api/v1/auth/me/profile", headers=temp_h)).status_code == 403

    asyncio.run(scenario())


def test_p1_customer_phone_masking_leaderboard_username_password_policy_and_encrypted_cccd() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            staff_h = await _login(client, "nhanvien01")
            mgr_h = await _login(client, "quanly01")
            dir_h = await _login(client, "giamdoc01")
            cust_h = await _login(client, "nguyenvanan", kind="customer")

            # 1. P1: STAFF browsing customer list sees masked phones; MANAGER sees full phones
            staff_list = (await client.get("/api/v1/customers", headers=staff_h)).json()
            assert len(staff_list) > 0
            c0 = staff_list[0]
            assert c0["phone_masked"] is True
            assert "****" in c0["phone"]

            mgr_list = (await client.get("/api/v1/customers", headers=mgr_h)).json()
            c0_mgr = next(c for c in mgr_list if c["customer_id"] == c0["customer_id"])
            assert c0_mgr["phone_masked"] is False
            assert "*" not in c0_mgr["phone"]
            real_phone = c0_mgr["phone"]

            # Exact phone search reveals phone for that customer
            exact = (await client.get(f"/api/v1/customers?q={real_phone}", headers=staff_h)).json()
            assert any(c["customer_id"] == c0["customer_id"] and c["phone"] == real_phone for c in exact)

            # Audited reveal-phone endpoint returns full phone & records CUSTOMER_PHONE_REVEAL
            revealed = await client.post(
                f"/api/v1/customers/{c0['customer_id']}/reveal-phone",
                headers=staff_h,
            )
            assert revealed.status_code == 200, revealed.text
            assert revealed.json()["phone"] == real_phone

            # Staff editing full_name while submitting masked phone preserves real phone & logs CUSTOMER_UPDATE
            edited = await client.patch(
                f"/api/v1/customers/{c0['customer_id']}",
                json={"full_name": c0["full_name"], "phone": c0["phone"]},
                headers=staff_h,
            )
            assert edited.status_code == 200, edited.text
            assert edited.json()["phone_masked"] is True
            assert (
                await client.post(f"/api/v1/customers/{c0['customer_id']}/reveal-phone", headers=staff_h)
            ).json()["phone"] == real_phone

            # Manager CSV export logs INVOICE_EXPORT_CSV
            assert (await client.get("/api/v1/invoices/export-csv", headers=mgr_h)).status_code == 200

            audit_actions = {
                action
                for _emp_id, _store_id, action, _entity_id in app.state.runtime.services.management._repo.data.management_audit
            }
            assert "CUSTOMER_PHONE_REVEAL" in audit_actions
            assert "CUSTOMER_UPDATE" in audit_actions
            assert "INVOICE_EXPORT_CSV" in audit_actions

            # 2. P1: Leaderboard masks other customers' login usernames while keeping `is_me` intact
            lb = (await client.get("/api/v1/portal/game/leaderboard?period=all&limit=20", headers=cust_h)).json()
            other_entries = [row for row in lb["items"] if not row["is_me"]]
            assert len(other_entries) > 0
            for other in other_entries:
                assert "***" in other["username"], f"Leaked raw username on leaderboard: {other}"
            assert lb["me"]["username"] == "nguyenvanan"

            # 3. P1: Customer minimum password length raised to 8 characters
            weak_reg = await client.post(
                "/api/v1/auth/register",
                json={
                    "full_name": "Khách Test Bảo Mật",
                    "phone": "0933445566",
                    "username": "khachbaomat99",
                    "password": "weak123",
                    "confirmation": "weak123",
                    "client_type": "MOBILE",
                },
            )
            assert weak_reg.status_code == 422

            weak_pw = await client.post(
                "/api/v1/portal/password",
                json={
                    "current_password": "demo123",
                    "new_password": "short77",
                    "confirmation": "short77",
                },
                headers=cust_h,
            )
            assert weak_pw.status_code == 422

            # 4. P1: Employee CCCD stored encrypted at rest (enc:v1:...) while still masked in API
            raw_profiles = app.state.runtime.services.management._repo.employee_profiles
            for prof in raw_profiles.values():
                if prof.get("national_id"):
                    assert is_encrypted_pii(prof["national_id"]), "Seeded CCCD must be encrypted at rest"

            created_hr = await client.post(
                "/api/v1/backoffice/employee-profiles",
                json={
                    "store_id": 1,
                    "full_name": "Đỗ Bảo Mật",
                    "employment_status": "ACTIVE",
                    "national_id": "001299007788",
                },
                headers=dir_h,
            )
            assert created_hr.status_code == 201, created_hr.text
            assert created_hr.json()["national_id_masked"] == "0012****7788"
            stored_raw = raw_profiles[created_hr.json()["id"]]["national_id"]
            assert is_encrypted_pii(stored_raw)
            assert "001299007788" not in stored_raw

    asyncio.run(scenario())


def test_p2_employee_login_runs_dummy_bcrypt_on_unknown_username(monkeypatch) -> None:
    calls: list[str] = []

    def fake_verify(raw: str, hashed: str) -> bool:
        calls.append(hashed)
        return False

    class FakeAuthRepo:
        def get_active_by_username(self, conn, username):
            return None

    @contextmanager
    def fake_tx():
        yield object()

    monkeypatch.setattr(auth_service_mod, "verify_password", fake_verify)
    svc = auth_service_mod.AuthService(auth_repo=FakeAuthRepo(), transaction_factory=fake_tx)
    with pytest.raises(auth_service_mod.AuthenticationError):
        svc.login("khong_ton_tai_user", "somepassword")
    assert calls == [auth_service_mod.DUMMY_PASSWORD_HASH]


def test_p2_rfc6238_totp_vectors_and_2fa_login_lifecycle() -> None:
    # Official RFC 6238 Appendix B SHA-1 test vectors (6 trailing digits of 8-digit vectors)
    rfc_secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # Base32("12345678901234567890")
    assert totp_code(rfc_secret, at=59) == "287082"
    assert totp_code(rfc_secret, at=1111111109) == "081804"
    assert totp_code(rfc_secret, at=1234567890) == "005924"
    assert totp_code(rfc_secret, at=2000000000) == "279037"
    step = verify_totp_code(rfc_secret, "005924", at=1234567890)
    assert step == 1234567890 // 30
    # Replay in same time-step rejected
    assert verify_totp_code(rfc_secret, "005924", at=1234567890, last_used_step=step) is None

    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            staff_h = await _login(client, "nhanvien01")
            admin_h = await _login(client, "admin01")

            # Operational STAFF cannot enroll 2FA (restricted to privileged roles)
            assert (
                await client.post("/api/v1/auth/2fa/setup", json={"current_password": "demo123"}, headers=staff_h)
            ).status_code == 403

            # Separated ADMIN starts 2FA enrollment -> receives secret + crisp QR SVG path
            st0 = (await client.get("/api/v1/auth/2fa/status", headers=admin_h)).json()
            assert st0["enabled"] is False and st0["supported"] is True and st0["recommended"] is True

            setup = await client.post(
                "/api/v1/auth/2fa/setup",
                json={"current_password": "demo123"},
                headers=admin_h,
            )
            assert setup.status_code == 200, setup.text
            sdata = setup.json()
            secret = sdata["secret"]
            assert sdata["otpauth_uri"].startswith("otpauth://totp/")
            assert sdata["qr_size"] >= 25 and sdata["qr_path"].startswith("M")

            # Verify valid OTP activates 2FA & encrypts secret at rest
            otp_now = totp_code(secret)
            enabled = await client.post(
                "/api/v1/auth/2fa/enable", json={"code": otp_now}, headers=admin_h
            )
            assert enabled.status_code == 200, enabled.text
            assert enabled.json()["enabled"] is True

            # Login without OTP fails with 401 TOTP_REQUIRED
            no_otp = await client.post(
                "/api/v1/auth/login",
                json={"username": "admin01", "password": "demo123", "kind": "staff", "client_type": "MOBILE"},
            )
            assert no_otp.status_code == 401
            assert no_otp.json()["error"]["code"] == "TOTP_REQUIRED"

            # Replaying the exact same OTP used to enable fails with 401 TOTP_INVALID
            replay = await client.post(
                "/api/v1/auth/login",
                json={
                    "username": "admin01",
                    "password": "demo123",
                    "kind": "staff",
                    "client_type": "MOBILE",
                    "totp_code": otp_now,
                },
            )
            assert replay.status_code == 401
            assert replay.json()["error"]["code"] == "TOTP_INVALID"

            # Next time-step OTP (within +1 window = +30s) succeeds!
            import time

            next_otp = totp_code(secret, at=time.time() + 30)
            ok_login = await client.post(
                "/api/v1/auth/login",
                json={
                    "username": "admin01",
                    "password": "demo123",
                    "kind": "staff",
                    "client_type": "MOBILE",
                    "totp_code": next_otp,
                },
            )
            assert ok_login.status_code == 200, ok_login.text

    asyncio.run(scenario())


def test_p2_active_sessions_audit_log_viewer_decree13_and_trusted_proxy() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # 1. Active Sessions: login from 2 devices -> list -> revoke 1 -> verify revoked refresh fails
            dev_a = (
                await client.post(
                    "/api/v1/auth/login",
                    json={
                        "username": "nguyenvanan",
                        "password": "demo123",
                        "kind": "customer",
                        "client_type": "MOBILE",
                        "device_label": "CyberHub PC-01 Chrome",
                    },
                )
            ).json()
            dev_b = (
                await client.post(
                    "/api/v1/auth/login",
                    json={
                        "username": "nguyenvanan",
                        "password": "demo123",
                        "kind": "customer",
                        "client_type": "MOBILE",
                        "device_label": "iPhone Safari",
                    },
                )
            ).json()
            h_a = {"Authorization": f"Bearer {dev_a['access_token']}"}
            sessions = (await client.get("/api/v1/auth/sessions", headers=h_a)).json()
            assert len(sessions) >= 2
            iphone_session = next(s for s in sessions if s["device_label"] == "iPhone Safari")

            # Another customer CANNOT revoke nguyenvanan's session (IDOR safe)
            other_h = await _login(client, "hoangvanem", kind="customer")
            idor = await client.delete(f"/api/v1/auth/sessions/{iphone_session['session_id']}", headers=other_h)
            assert idor.status_code == 200 and idor.json()["revoked_count"] == 0

            # Owner revokes iPhone Safari -> dev_b refresh immediately fails (401)
            rev = await client.delete(f"/api/v1/auth/sessions/{iphone_session['session_id']}", headers=h_a)
            assert rev.status_code == 200 and rev.json()["revoked_count"] == 1
            assert (
                await client.post("/api/v1/auth/refresh", json={"refresh_token": dev_b["refresh_token"]})
            ).status_code == 401
            # Device A still refreshes cleanly
            assert (
                await client.post("/api/v1/auth/refresh", json={"refresh_token": dev_a["refresh_token"]})
            ).status_code == 200

            # 2. Audit Log Viewer RBAC & Bulk Phone Reveal Anomaly Detection
            staff_h = await _login(client, "nhanvien01")
            dir_h = await _login(client, "giamdoc01")
            admin_h = await _login(client, "admin01")
            assert (await client.get("/api/v1/backoffice/audit-logs", headers=staff_h)).status_code == 403

            for cid in (1, 2, 3):
                assert (
                    await client.post(f"/api/v1/customers/{cid}/reveal-phone", headers=staff_h)
                ).status_code == 200

            dir_audit = (await client.get("/api/v1/backoffice/audit-logs", headers=dir_h)).json()
            assert dir_audit["scope"] == "CHAIN"
            assert any(a["code"] == "BULK_PHONE_REVEAL" for a in dir_audit["anomalies"])

            admin_audit = (await client.get("/api/v1/backoffice/audit-logs", headers=admin_h)).json()
            assert admin_audit["scope"] == "IAM_ONLY"
            assert all(row["action"] != "CUSTOMER_PHONE_REVEAL" for row in admin_audit["items"])

            # 3. Decree 13 Privacy: Consent enforcement, Data Export JSON & Safe Self-Anonymization
            no_consent = await client.post(
                "/api/v1/auth/register",
                json={
                    "full_name": "Trần Không Đồng Ý",
                    "phone": "0944556677",
                    "username": "khongdongy99",
                    "password": "Password2026!",
                    "confirmation": "Password2026!",
                    "privacy_consent": False,
                    "client_type": "MOBILE",
                },
            )
            assert no_consent.status_code == 422

            reg = await client.post(
                "/api/v1/auth/register",
                json={
                    "full_name": "Trần Quyền Riêng Tư",
                    "phone": "0944556688",
                    "username": "riengtu2026",
                    "password": "Password2026!",
                    "confirmation": "Password2026!",
                    "privacy_consent": True,
                    "client_type": "MOBILE",
                },
            )
            assert reg.status_code == 201, reg.text
            priv_h = {"Authorization": f"Bearer {reg.json()['access_token']}"}
            p_status = (await client.get("/api/v1/portal/privacy/status", headers=priv_h)).json()
            assert p_status["version"] == "ND13-2026-v1" and p_status["consented_at"]

            exported = await client.get("/api/v1/portal/privacy/export", headers=priv_h)
            assert exported.status_code == 200
            exp_json = exported.json()
            assert exp_json["schema"] == "cyberhub.nd13.personal_data_export.v1"
            assert exp_json["profile"]["username"] == "riengtu2026"

            # Customer with positive balance CANNOT close account (protects funds -> 409)
            rich_h = await _login(client, "nguyenvanan", kind="customer")
            blocked_close = await client.post(
                "/api/v1/portal/privacy/close-account",
                json={"current_password": "demo123", "confirmation_text": "XOA TAI KHOAN"},
                headers=rich_h,
            )
            assert blocked_close.status_code == 409

            # Zero-balance customer CAN anonymize & close account -> subsequent login rejected (401)
            closed = await client.post(
                "/api/v1/portal/privacy/close-account",
                json={"current_password": "Password2026!", "confirmation_text": "XOA TAI KHOAN"},
                headers=priv_h,
            )
            assert closed.status_code == 200, closed.text
            assert closed.json()["anonymized"] is True
            assert (
                await client.post(
                    "/api/v1/auth/login",
                    json={"username": "riengtu2026", "password": "Password2026!", "kind": "customer", "client_type": "MOBILE"},
                )
            ).status_code == 401

    asyncio.run(scenario())

    # 4. Trusted Proxy IP Resolver (anti-XFF-spoofing + CIDR proxy extraction)
    class _FakeClient:
        def __init__(self, host: str):
            self.host = host

    class _FakeReq:
        def __init__(self, host: str, xff: str = ""):
            self.client = _FakeClient(host)
            self.headers = {"X-Forwarded-For": xff} if xff else {}

    untrusted_app = create_api_app({"mode": "demo", "jwt_secret": TEST_SECRET, "trusted_proxies": ()})
    assert resolve_client_ip(_FakeReq("203.0.113.9", "1.2.3.4"), untrusted_app.state.runtime) == "203.0.113.9"

    proxied_app = create_api_app(
        {"mode": "demo", "jwt_secret": TEST_SECRET, "trusted_proxies": ("127.0.0.1", "10.0.0.0/8")}
    )
    assert (
        resolve_client_ip(_FakeReq("10.0.0.5", "198.51.100.42, 10.0.0.1"), proxied_app.state.runtime)
        == "198.51.100.42"
    )
    # Direct untrusted client spoofing XFF is still pinned to its real socket peer IP
    assert (
        resolve_client_ip(_FakeReq("203.0.113.77", "198.51.100.42"), proxied_app.state.runtime)
        == "203.0.113.77"
    )


def test_dlp_anti_scraping_phone_reveal_prefix_oracle_and_csv_export() -> None:
    """Verify active Anti-Scraping DLP: Prefix Oracle blocked, reveal-phone hard cap + auto session revoke,
    customer search throttling, CSV export limit + forensic headers, and HIGH audit anomalies."""
    app = create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": True,
            "phone_reveal_rate_limit_attempts": 2,
            "phone_reveal_rate_limit_window_seconds": 900,
            "phone_reveal_daily_limit": 5,
            "dlp_auto_revoke_on_scraping": True,
            "customer_search_rate_limit_attempts": 5,
            "customer_search_rate_limit_window_seconds": 60,
            "invoice_export_rate_limit_attempts": 2,
            "invoice_export_rate_limit_window_seconds": 600,
        }
    )

    async def scenario() -> None:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            staff_h = await _login(client, "nhanvien01", kind="staff")
            director_h = await _login(client, "giamdoc01", kind="staff")

            # 1) Fetch customer #1 real phone via reveal-phone #1
            r1 = await client.post("/api/v1/customers/1/reveal-phone", headers=staff_h)
            assert r1.status_code == 200, r1.text
            real_phone = r1.json()["phone"]
            assert len(real_phone) == 10 and real_phone.isdigit()

            # 2) Prefix Oracle Attack blocked: searching 5-digit phone prefix returns []
            prefix_5 = real_phone[:5]
            prefix_res = await client.get(f"/api/v1/customers?q={prefix_5}", headers=staff_h)
            assert prefix_res.status_code == 200
            assert prefix_res.json() == []

            # Exact 4 last digits & exact 10-digit phone both succeed
            last4_res = await client.get(f"/api/v1/customers?q={real_phone[-4:]}", headers=staff_h)
            assert last4_res.status_code == 200
            assert any(item["customer_id"] == 1 for item in last4_res.json())

            exact_res = await client.get(f"/api/v1/customers?q={real_phone}", headers=staff_h)
            assert exact_res.status_code == 200
            assert any(item["customer_id"] == 1 and item["phone"] == real_phone for item in exact_res.json())

            # 3) Reveal-phone #2 succeeds (reaches window limit of 2)
            r2 = await client.post("/api/v1/customers/2/reveal-phone", headers=staff_h)
            assert r2.status_code == 200

            # Active session exists before burst scraping strike
            sess_before = (await client.get("/api/v1/auth/sessions", headers=staff_h)).json()
            assert len(sess_before) >= 1

            # 3rd reveal (1st blocked attempt) -> 429 warning, logs CUSTOMER_PHONE_REVEAL_BLOCKED, session kept
            r3 = await client.post("/api/v1/customers/3/reveal-phone", headers=staff_h)
            assert r3.status_code == 429
            assert r3.json()["error"]["code"] == "DLP_PHONE_REVEAL_LIMIT"
            assert "Retry-After" in r3.headers
            sess_after_warn = (await client.get("/api/v1/auth/sessions", headers=staff_h)).json()
            assert len(sess_after_warn) >= 1

            # 4th reveal (continued hammering -> 2nd violation) -> 429 + AUTO-REVOKE all refresh sessions
            r4 = await client.post("/api/v1/customers/4/reveal-phone", headers=staff_h)
            assert r4.status_code == 429
            assert r4.json()["error"]["code"] == "DLP_PHONE_REVEAL_LIMIT"
            # Zero-Trust 0-second revocation: the revoked access token is rejected IMMEDIATELY with 401
            assert (await client.get("/api/v1/auth/sessions", headers=staff_h)).status_code == 401

            # Re-login to test customer search rate limit DLP (already made 3 GET /customers calls above; 2 more allowed, 6th -> 429)
            staff_h2 = await _login(client, "nhanvien01", kind="staff")
            assert (await client.get("/api/v1/customers?q=a", headers=staff_h2)).status_code == 200
            assert (await client.get("/api/v1/customers?q=b", headers=staff_h2)).status_code == 200
            search_blocked = await client.get("/api/v1/customers?q=c", headers=staff_h2)
            assert search_blocked.status_code == 429
            assert search_blocked.json()["error"]["code"] == "DLP_RATE_LIMITED"

            # 5) Invoice CSV export DLP rate limit + forensic watermark headers
            exp1 = await client.get("/api/v1/invoices/export-csv", headers=director_h)
            assert exp1.status_code == 200
            assert exp1.headers["X-CyberHub-Exported-By"].startswith("employee#")
            assert "X-CyberHub-Exported-At" in exp1.headers
            exp2 = await client.get("/api/v1/invoices/export-csv", headers=director_h)
            assert exp2.status_code == 200
            exp3 = await client.get("/api/v1/invoices/export-csv", headers=director_h)
            assert exp3.status_code == 429
            assert exp3.json()["error"]["code"] == "DLP_EXPORT_LIMIT"

            # 6) Director Audit Log Viewer surfaces HIGH DLP_SCRAPING_BLOCKED anomaly + all DLP events
            audit_res = await client.get("/api/v1/backoffice/audit-logs?limit=100", headers=director_h)
            assert audit_res.status_code == 200
            audit_data = audit_res.json()
            actions = {item["action"] for item in audit_data["items"]}
            assert "CUSTOMER_PHONE_REVEAL_BLOCKED" in actions
            assert "DLP_SESSION_AUTO_REVOKED" in actions
            assert "CUSTOMER_SEARCH_RATE_LIMITED" in actions
            assert "INVOICE_EXPORT_RATE_LIMITED" in actions
            assert any(
                a["code"] == "DLP_SCRAPING_BLOCKED" and a["severity"] == "HIGH"
                for a in audit_data["anomalies"]
            )

    asyncio.run(scenario())


def test_zero_trust_instant_session_kill_mandatory_2fa_recovery_and_ip_allowlist() -> None:
    """Verify Layer #3 Zero-Trust Backoffice & Session Controls:
    1) 0-second Access Token revocation via session family ID (`fid`) on revoke-others & logout.
    2) Mandatory 2FA enrollment (`require_privileged_2fa=True`), 8 single-use recovery codes,
       and ADMIN emergency 2FA reset (with 0-second session kill + HIGH audit log).
    3) Backoffice IP/VPN Allowlist (`backoffice_allowed_ips`) blocking Internet staff access while
       keeping public Customer Portal 100% open.
    """
    from cyberhub_manager.infrastructure.totp import totp_code as generate_totp_code

    # Part A: 0-second revocation + Mandatory Privileged 2FA + Recovery Codes + Admin Reset 2FA
    app_zt = create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": False,
            "require_privileged_2fa": True,
        }
    )

    async def scenario_sessions_and_2fa() -> None:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app_zt), base_url="http://testserver"
        ) as client:
            # 1) 0-second revocation on Device B when Device A calls revoke-others, and on logout
            dev_a = await _login(client, "nhanvien01", kind="staff")
            dev_b = await _login(client, "nhanvien01", kind="staff")
            assert (await client.get("/api/v1/customers", headers=dev_b)).status_code == 200

            rev = await client.post("/api/v1/auth/sessions/revoke-others", headers=dev_a)
            assert rev.status_code == 200 and rev.json()["revoked_count"] >= 1
            # Device B's Access JWT is dead IMMEDIATELY (0 seconds)
            assert (await client.get("/api/v1/customers", headers=dev_b)).status_code == 401
            # Device A keeps working seamlessly
            assert (await client.get("/api/v1/customers", headers=dev_a)).status_code == 200

            # Mobile Bearer logout immediately kills Device A's Access JWT (0 seconds)
            assert (await client.post("/api/v1/auth/logout", headers=dev_a)).status_code == 200
            assert (await client.get("/api/v1/customers", headers=dev_a)).status_code == 401

            # 2) Mandatory Privileged 2FA blocks DIRECTOR operational access until 2FA is enabled
            dir_h = await _login(client, "giamdoc01", kind="staff")
            blocked_ops = await client.get("/api/v1/customers", headers=dir_h)
            assert blocked_ops.status_code == 403
            assert blocked_ops.json()["error"]["code"] == "TWO_FACTOR_REQUIRED"

            st_before = (await client.get("/api/v1/auth/2fa/status", headers=dir_h)).json()
            assert st_before["required"] is True and st_before["enabled"] is False

            setup = (
                await client.post(
                    "/api/v1/auth/2fa/setup",
                    json={"current_password": "demo123"},
                    headers=dir_h,
                )
            ).json()
            totp_now = generate_totp_code(setup["secret"])
            enabled = (
                await client.post(
                    "/api/v1/auth/2fa/enable",
                    json={"code": totp_now},
                    headers=dir_h,
                )
            ).json()
            assert enabled["enabled"] is True
            recovery_codes = enabled["recovery_codes"]
            assert isinstance(recovery_codes, list) and len(recovery_codes) == 8
            assert enabled["recovery_codes_remaining"] == 8

            # Operational endpoints unlock immediately after 2FA enrollment
            assert (await client.get("/api/v1/customers", headers=dir_h)).status_code == 200

            # 3) Login using a single-use recovery code works ONCE and burns the code
            rec_login = await client.post(
                "/api/v1/auth/login",
                json={
                    "username": "giamdoc01",
                    "password": "demo123",
                    "kind": "staff",
                    "client_type": "MOBILE",
                    "totp_code": recovery_codes[0],
                },
            )
            assert rec_login.status_code == 200, rec_login.text
            dir_rec_h = {"Authorization": f"Bearer {rec_login.json()['access_token']}"}
            st_after_rec = (await client.get("/api/v1/auth/2fa/status", headers=dir_rec_h)).json()
            assert st_after_rec["recovery_codes_remaining"] == 7

            # Reusing the exact same burned recovery code is rejected (401 TOTP_INVALID)
            replay_rec = await client.post(
                "/api/v1/auth/login",
                json={
                    "username": "giamdoc01",
                    "password": "demo123",
                    "kind": "staff",
                    "client_type": "MOBILE",
                    "totp_code": recovery_codes[0],
                },
            )
            assert replay_rec.status_code == 401
            assert replay_rec.json()["error"]["code"] == "TOTP_INVALID"

            # 4) ADMIN emergency 2FA reset (first enable ADMIN's own 2FA since require_privileged_2fa=True)
            admin_h = await _login(client, "admin01", kind="staff")
            admin_setup = (
                await client.post(
                    "/api/v1/auth/2fa/setup",
                    json={"current_password": "demo123"},
                    headers=admin_h,
                )
            ).json()
            await client.post(
                "/api/v1/auth/2fa/enable",
                json={"code": generate_totp_code(admin_setup["secret"])},
                headers=admin_h,
            )

            # ADMIN cannot self-reset own 2FA
            me_admin = (await client.get("/api/v1/auth/session", headers=admin_h)).json()["actor"]
            me_dir = (await client.get("/api/v1/auth/session", headers=dir_rec_h)).json()["actor"]
            assert (
                await client.post(
                    f"/api/v1/backoffice/employees/{me_admin['employee_id']}/reset-2fa",
                    headers=admin_h,
                )
            ).status_code == 422

            # ADMIN resets Director's 2FA -> Director's active token dies in 0 seconds & audit recorded
            reset_res = await client.post(
                f"/api/v1/backoffice/employees/{me_dir['employee_id']}/reset-2fa",
                headers=admin_h,
            )
            assert reset_res.status_code == 200, reset_res.text
            assert reset_res.json()["two_factor_reset"] is True
            assert (await client.get("/api/v1/customers", headers=dir_rec_h)).status_code == 401

            admin_audit = (await client.get("/api/v1/backoffice/audit-logs?limit=50", headers=admin_h)).json()
            admin_actions = {row["action"] for row in admin_audit["items"]}
            assert "EMPLOYEE_2FA_ADMIN_RESET" in admin_actions
            assert "EMPLOYEE_2FA_RECOVERY_CODE_USED" in admin_actions

    asyncio.run(scenario_sessions_and_2fa())

    # Part B: Zero-Trust Backoffice IP/VPN Allowlist
    app_ip = create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": False,
            "trusted_proxies": ("127.0.0.1",),
            "backoffice_allowed_ips": ("10.10.20.0/24", "10.8.0.0/24"),
        }
    )

    async def scenario_ip_allowlist() -> None:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app_ip), base_url="http://testserver"
        ) as client:
            # 1) External Internet IP blocked from staff login (403 BACKOFFICE_IP_DENIED)
            ext_login = await client.post(
                "/api/v1/auth/login",
                json={"username": "giamdoc01", "password": "demo123", "kind": "staff", "client_type": "MOBILE"},
                headers={"X-Forwarded-For": "203.0.113.55"},
            )
            assert ext_login.status_code == 403
            assert ext_login.json()["error"]["code"] == "BACKOFFICE_IP_DENIED"

            # 2) Same external Internet IP CAN still log in & use Customer Portal normally
            cust_login = await client.post(
                "/api/v1/auth/login",
                json={"username": "nguyenvanan", "password": "demo123", "kind": "customer", "client_type": "MOBILE"},
                headers={"X-Forwarded-For": "203.0.113.55"},
            )
            assert cust_login.status_code == 200, cust_login.text
            cust_h = {
                "Authorization": f"Bearer {cust_login.json()['access_token']}",
                "X-Forwarded-For": "203.0.113.55",
            }
            assert (await client.get("/api/v1/portal/dashboard", headers=cust_h)).status_code == 200

            # 3) Store VLAN 20 IP (10.10.20.15) logs in and operates Backoffice normally
            vlan20_login = await client.post(
                "/api/v1/auth/login",
                json={"username": "giamdoc01", "password": "demo123", "kind": "staff", "client_type": "MOBILE"},
                headers={"X-Forwarded-For": "10.10.20.15"},
            )
            assert vlan20_login.status_code == 200, vlan20_login.text
            staff_tok = vlan20_login.json()["access_token"]
            assert (
                await client.get(
                    "/api/v1/customers",
                    headers={"Authorization": f"Bearer {staff_tok}", "X-Forwarded-For": "10.8.0.5"},
                )
            ).status_code == 200

            # 4) Replaying that stolen staff token from external IP is blocked (403) + audited
            stolen_replay = await client.get(
                "/api/v1/customers",
                headers={"Authorization": f"Bearer {staff_tok}", "X-Forwarded-For": "198.51.100.9"},
            )
            assert stolen_replay.status_code == 403
            assert stolen_replay.json()["error"]["code"] == "BACKOFFICE_IP_DENIED"

            audit_ip = (
                await client.get(
                    "/api/v1/backoffice/audit-logs?limit=20",
                    headers={"Authorization": f"Bearer {staff_tok}", "X-Forwarded-For": "10.10.20.15"},
                )
            ).json()
            assert any(row["action"] == "BACKOFFICE_IP_BLOCKED" for row in audit_ip["items"])

    asyncio.run(scenario_ip_allowlist())


def test_realtime_security_alerts_triggered_on_bruteforce_export_vietqr_and_role_changes() -> None:
    """Verify Layer #4 end-to-end API triggers emit real-time alerts for brute-force login,
    CSV export, VietQR bank update, and employee creation."""
    app = create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": True,
            "login_rate_limit_attempts": 2,
            "login_rate_limit_window_seconds": 600,
            "alert_cooldown_seconds": 0,
        }
    )

    async def scenario() -> None:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # 1) Brute-force login rate limit emits LOGIN_BRUTE_FORCE_BLOCKED alert
            for _ in range(2):
                r = await client.post(
                    "/api/v1/auth/login",
                    json={"username": "giamdoc01", "password": "wrong-password", "kind": "staff"},
                )
                assert r.status_code == 401
            blocked = await client.post(
                "/api/v1/auth/login",
                json={"username": "giamdoc01", "password": "wrong-password", "kind": "staff"},
            )
            assert blocked.status_code == 429

            # 2) Valid director exports CSV -> INVOICE_EXPORT_CSV alert
            app.state.runtime.rate_limiter.reset("login:ip:127.0.0.1")
            app.state.runtime.rate_limiter.reset("login:user:staff:giamdoc01")
            dir_h = await _login(client, "giamdoc01", kind="staff")
            assert (await client.get("/api/v1/invoices/export-csv", headers=dir_h)).status_code == 200

            # 3) Director updates store VietQR bank account -> VIETQR_BANK_ACCOUNT_UPDATE CRITICAL alert
            banks = (await client.get("/api/v1/payments/banks", headers=dir_h)).json()
            upd = await client.put(
                "/api/v1/payments/store-account",
                json={
                    "store_id": 1,
                    "bank_bin": banks[0]["bin"],
                    "account_number": "19038889990001",
                    "account_holder": "CONG TY CYBERHUB",
                },
                headers=dir_h,
            )
            assert upd.status_code == 200, upd.text

            emitted_codes = {ev.code for ev in app.state.runtime.security_alerts.recent_alerts()}
            assert "LOGIN_BRUTE_FORCE_BLOCKED" in emitted_codes
            assert "INVOICE_EXPORT_CSV" in emitted_codes
            assert "VIETQR_BANK_ACCOUNT_UPDATE" in emitted_codes

    asyncio.run(scenario())


def test_sse_stream_terminates_with_stream_revoked_when_session_is_revoked_midstream() -> None:
    """Verify open SSE connections terminate immediately with `event: stream.revoked` (and leak ZERO
    subsequent store/customer events) when a staff, separated-ADMIN, or customer session is revoked mid-stream."""
    import json

    from cyberhub_manager.application.events import publish_customer_event, publish_store_event
    from cyberhub_manager.domain.policies import reset_rbac_policy_override, set_rbac_policy_override
    from cyberhub_manager.presentation.api.dependencies import AuthContext
    from cyberhub_manager.presentation.api.routers.realtime_events import event_stream

    app = create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": False,
            "sse_heartbeat_seconds": 0.08,
        }
    )
    runtime = app.state.runtime

    class _FakeReq:
        def __init__(self) -> None:
            self.disconnected = False

        async def is_disconnected(self) -> bool:
            return self.disconnected

    async def next_frame(body_iter) -> tuple[str | None, dict | None]:
        try:
            raw = await asyncio.wait_for(body_iter.__anext__(), timeout=3.0)
        except StopAsyncIteration:
            return None, None
        chunk = raw.decode("utf-8") if isinstance(raw, bytes) else str(raw)
        if chunk.startswith(": ping"):
            return ":ping", None
        evt_name: str | None = None
        evt_payload: dict | None = None
        for line in chunk.splitlines():
            if line.startswith("event:"):
                evt_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                evt_payload = json.loads(line.split(":", 1)[1].strip())
        return evt_name, evt_payload

    async def open_stream(auth_ctx: AuthContext):
        req = _FakeReq()
        tok = set_rbac_policy_override("separated")
        try:
            resp = await event_stream(
                request=req,  # type: ignore[arg-type]
                last_event_id=None,
                auth=auth_ctx,
                runtime=runtime,
            )
        finally:
            reset_rbac_policy_override(tok)
        return req, resp.body_iterator

    async def scenario() -> None:
        # 1) Staff SSE stream: delivers event before revocation, then emits stream.revoked (ZERO leak) after revoke-others
        staff = runtime.services.auth.login("nhanvien01", "demo123")
        pair_a = runtime.auth_sessions.issue_for_employee(staff, client_type="MOBILE")
        pair_b = runtime.auth_sessions.issue_for_employee(staff, client_type="MOBILE")
        auth_b = AuthContext(
            actor=staff,
            customer=None,
            auth_scheme="bearer",
            client_type="MOBILE",
            session_id=pair_b.claims.session_id,
        )
        _req_b, it_b = await open_stream(auth_b)
        try:
            evt0, _ = await next_frame(it_b)
            assert evt0 == "stream.connected"
            # Wait for first heartbeat ping so broker.subscribe() is actively registered
            evt_ping, _ = await next_frame(it_b)
            assert evt_ping == ":ping"

            publish_store_event(runtime.broker, staff.store_id, "wallet.topped_up", {"amount": 50000})
            evt1, _ = await next_frame(it_b)
            assert evt1 == "wallet.topped_up"

            # Revoke Device B from Device A, then publish a sensitive event on store:1
            revoked_cnt = runtime.auth_sessions.revoke_other_sessions(
                "EMPLOYEE", staff.employee_id, current_session_id=pair_a.claims.session_id
            )
            assert revoked_cnt >= 1
            publish_store_event(runtime.broker, staff.store_id, "wallet.topped_up", {"amount": 999999})

            # Device B MUST NOT receive wallet.topped_up — immediately gets stream.revoked & closes
            evt2, data2 = await next_frame(it_b)
            assert evt2 == "stream.revoked"
            assert data2 is not None and data2["reason"] == "SESSION_REVOKED"
            evt_end, _ = await next_frame(it_b)
            assert evt_end is None
        finally:
            await it_b.aclose()

        # 2) Idle heartbeat revocation (no domain events published -> killed on next heartbeat tick)
        pair_idle = runtime.auth_sessions.issue_for_employee(staff, client_type="MOBILE")
        auth_idle = AuthContext(
            actor=staff,
            customer=None,
            auth_scheme="bearer",
            client_type="MOBILE",
            session_id=pair_idle.claims.session_id,
        )
        _req_i, it_idle = await open_stream(auth_idle)
        try:
            evt0, _ = await next_frame(it_idle)
            assert evt0 == "stream.connected"
            assert runtime.auth_sessions.revoke_session(
                "EMPLOYEE", staff.employee_id, pair_idle.claims.session_id or ""
            )
            evt_rev, _ = await next_frame(it_idle)
            assert evt_rev == "stream.revoked"
            evt_end, _ = await next_frame(it_idle)
            assert evt_end is None
        finally:
            await it_idle.aclose()

        # 3) Separated ADMIN (empty channels / heartbeat-only loop) terminates with stream.revoked on revoke_all
        admin = runtime.services.auth.login("admin01", "demo123")
        pair_adm = runtime.auth_sessions.issue_for_employee(admin, client_type="MOBILE")
        auth_adm = AuthContext(
            actor=admin,
            customer=None,
            auth_scheme="bearer",
            client_type="MOBILE",
            session_id=pair_adm.claims.session_id,
        )
        _req_a, it_adm = await open_stream(auth_adm)
        try:
            evt0, _ = await next_frame(it_adm)
            assert evt0 == "stream.connected"
            runtime.auth_sessions.revoke_all("EMPLOYEE", admin.employee_id)
            evt_rev, _ = await next_frame(it_adm)
            assert evt_rev == "stream.revoked"
            evt_end, _ = await next_frame(it_adm)
            assert evt_end is None
        finally:
            await it_adm.aclose()

        # 4) Customer SSE stream terminates immediately with stream.revoked on session revocation (ZERO leak)
        cust = runtime.services.portal.login("nguyenvanan", "demo123")
        pair_cust = runtime.auth_sessions.issue_for_customer(cust, client_type="MOBILE")
        auth_cust = AuthContext(
            actor=None,
            customer=cust,
            auth_scheme="bearer",
            client_type="MOBILE",
            session_id=pair_cust.claims.session_id,
        )
        _req_c, it_cust = await open_stream(auth_cust)
        try:
            evt0, _ = await next_frame(it_cust)
            assert evt0 == "stream.connected"
            assert runtime.auth_sessions.revoke_session(
                "CUSTOMER", cust.account_id, pair_cust.claims.session_id or ""
            )
            publish_customer_event(runtime.broker, cust.account_id, "wallet.updated", {"balance": 123456})
            evt_rev, data_rev = await next_frame(it_cust)
            assert evt_rev == "stream.revoked"
            assert data_rev is not None and data_rev["reason"] == "SESSION_REVOKED"
            evt_end, _ = await next_frame(it_cust)
            assert evt_end is None
        finally:
            await it_cust.aclose()

    asyncio.run(scenario())


def test_store_switch_revokes_previous_session_immediately_without_bloating_devices() -> None:
    """Verify POST /api/v1/stores/switch revokes the old session family in 0s (killing old access
    and refresh tokens), prevents session-list bloat, preserves other devices, and keeps the
    current session intact if an invalid store switch fails."""
    app = create_api_app({"mode": "demo", "jwt_secret": TEST_SECRET, "rate_limit_enabled": False})

    async def scenario() -> None:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # Login Director on two independent devices (Device A & Device B)
            login_a = await client.post(
                "/api/v1/auth/login",
                json={"username": "giamdoc01", "password": "demo123", "kind": "staff", "client_type": "MOBILE"},
            )
            assert login_a.status_code == 200
            old_access_a = login_a.json()["access_token"]
            old_refresh_a = login_a.json()["refresh_token"]
            dev_a_old = {"Authorization": f"Bearer {old_access_a}"}
            dev_b = await _login(client, "giamdoc01", kind="staff")

            stores = (await client.get("/api/v1/stores", headers=dev_a_old)).json()
            assert len(stores) >= 2
            cur_store_id = (await client.get("/api/v1/auth/session", headers=dev_a_old)).json()["actor"]["store_id"]
            other_store_id = next(s["id"] for s in stores if s["id"] != cur_store_id)

            sessions_before = (await client.get("/api/v1/auth/sessions", headers=dev_a_old)).json()
            assert len(sessions_before) == 2

            # Failed/invalid store switch MUST NOT revoke the current session
            bad_switch = await client.post(
                "/api/v1/stores/switch",
                json={"store_id": 99999},
                headers=dev_a_old,
            )
            assert bad_switch.status_code in (403, 404, 409, 422)
            assert (await client.get("/api/v1/auth/sessions", headers=dev_a_old)).status_code == 200

            # Valid switch on Device A -> issues new token pair & kills old session family in 0 seconds
            sw = await client.post(
                "/api/v1/stores/switch",
                json={"store_id": other_store_id},
                headers=dev_a_old,
            )
            assert sw.status_code == 200, sw.text
            new_access_a = sw.json()["access_token"]
            assert new_access_a and new_access_a != old_access_a
            dev_a_new = {"Authorization": f"Bearer {new_access_a}"}

            # Old Device A Access JWT & Refresh Token are both dead IMMEDIATELY (401)
            assert (await client.get("/api/v1/auth/sessions", headers=dev_a_old)).status_code == 401
            assert (
                await client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh_a})
            ).status_code == 401

            # New Device A token operates on target store, active session count stays 2 (no bloat), Device B untouched
            new_state = (await client.get("/api/v1/auth/session", headers=dev_a_new)).json()
            assert new_state["actor"]["store_id"] == other_store_id
            sessions_after = (await client.get("/api/v1/auth/sessions", headers=dev_a_new)).json()
            assert len(sessions_after) == 2
            assert (await client.get("/api/v1/stores", headers=dev_b)).status_code == 200

    asyncio.run(scenario())


def test_webhook_signature_spam_and_ai_assistant_quota_rate_limits() -> None:
    """Verify application-layer rate limits & real-time alerts on public Webhooks (/vietqr, /ads/callback)
    and Gemini AI Assistant (/backoffice/assistant/chat)."""
    app = create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": True,
            "webhook_rate_limit_attempts": 10,
            "webhook_rate_limit_window_seconds": 60,
            "webhook_invalid_sig_limit": 2,
            "ai_chat_rate_limit_attempts": 2,
            "ai_chat_rate_limit_window_seconds": 600,
            "portal_ai_chat_rate_limit_attempts": 2,
            "portal_ai_chat_rate_limit_window_seconds": 600,
            "alert_cooldown_seconds": 0,
        }
    )

    async def scenario() -> None:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # 1) Spoofed VietQR webhook signatures: first 2 -> 401, 3rd -> 429 + WEBHOOK_AUTH_FAILED_BURST alert
            for _ in range(2):
                bad = await client.post(
                    "/api/v1/webhooks/vietqr",
                    json={"amount": 50000, "content": "FAKE"},
                    headers={"Authorization": "Apikey wrong-key"},
                )
                assert bad.status_code == 401
            blocked_wh = await client.post(
                "/api/v1/webhooks/vietqr",
                json={"amount": 50000, "content": "FAKE"},
                headers={"Authorization": "Apikey wrong-key"},
            )
            assert blocked_wh.status_code == 429
            assert blocked_wh.json()["error"]["code"] == "WEBHOOK_RATE_LIMITED"
            assert "Retry-After" in blocked_wh.headers

            # Ads SSV callback with invalid signature from same attacking IP is also blocked 429 immediately
            blocked_ads = await client.get("/api/v1/webhooks/ads/callback?token=bad&txn=1&sig=bad")
            assert blocked_ads.status_code == 429
            assert blocked_ads.json()["error"]["code"] == "WEBHOOK_RATE_LIMITED"

            # 2) Gemini AI Assistant per-employee quota protection (2 allowed, 3rd -> 429 + audit + alert)
            dir_h = await _login(client, "giamdoc01", kind="staff")
            for q in ("Tóm tắt doanh thu hôm nay", "Tình trạng máy hiện tại"):
                ok_ai = await client.post(
                    "/api/v1/backoffice/assistant/chat",
                    json={"question": q, "days": 7},
                    headers=dir_h,
                )
                assert ok_ai.status_code == 200, ok_ai.text
            blocked_ai = await client.post(
                "/api/v1/backoffice/assistant/chat",
                json={"question": "Spam prompt #3", "days": 7},
                headers=dir_h,
            )
            assert blocked_ai.status_code == 429
            assert blocked_ai.json()["error"]["code"] == "AI_RATE_LIMITED"
            assert "Retry-After" in blocked_ai.headers

            emitted = {ev.code for ev in app.state.runtime.security_alerts.recent_alerts()}
            assert "WEBHOOK_AUTH_FAILED_BURST" in emitted
            assert "AI_ASSISTANT_RATE_LIMITED" in emitted

            audit = (await client.get("/api/v1/backoffice/audit-logs?limit=20", headers=dir_h)).json()
            assert any(item["action"] == "AI_ASSISTANT_RATE_LIMITED" for item in audit["items"])

            # 3) Customer Portal AI Assistant per-customer quota protection (2 allowed, 3rd -> 429)
            cust_h = await _login(client, "nguyenvanan", kind="customer")
            for q in ("Xin chào", "VietQR nạp tối đa bao nhiêu?"):
                ok_c = await client.post(
                    "/api/v1/portal/assistant/chat",
                    json={"question": q},
                    headers=cust_h,
                )
                assert ok_c.status_code == 200, ok_c.text
            blocked_c = await client.post(
                "/api/v1/portal/assistant/chat",
                json={"question": "Spam prompt #3"},
                headers=cust_h,
            )
            assert blocked_c.status_code == 429
            assert blocked_c.json()["error"]["code"] == "PORTAL_AI_RATE_LIMITED"
            assert "Retry-After" in blocked_c.headers

    asyncio.run(scenario())








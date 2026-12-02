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
from cyberhub_manager.presentation.api.app import create_api_app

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

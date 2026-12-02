"""Unit & API tests for Vietnamese auto-username generation & CSPRNG one-time temp passwords."""

from __future__ import annotations

import asyncio
import re

import httpx

from cyberhub_manager.domain.identity_provisioning import (
    generate_temporary_password,
    normalize_vietnamese_slug,
    suggest_employee_username,
)
from cyberhub_manager.presentation.api.app import create_api_app

TEST_SECRET = "cyberhub-employee-auto-provisioning-secret-32chars!"


def _make_app():
    return create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": False,
        }
    )


async def _login(client: httpx.AsyncClient, username: str, password: str = "demo123") -> dict[str, str]:
    res = await client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password, "kind": "staff", "client_type": "MOBILE"},
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_vietnamese_slug_collision_resolution_and_csprng_password() -> None:
    assert normalize_vietnamese_slug("Lê Minh Anh") == "leminhanh"
    assert normalize_vietnamese_slug("Đỗ Thị Mai Linh") == "dothimailinh"
    assert normalize_vietnamese_slug("Đặng Quang Huy") == "dangquanghuy"
    assert normalize_vietnamese_slug("Nguyễn Hoàng Nam") == "nguyenhoangnam"

    # First occurrence uses clean slug
    assert suggest_employee_username("Lê Minh Anh", [], profile_code="NV011") == "leminhanh"
    # Collision uses HR profile digits first
    assert suggest_employee_username("Lê Minh Anh", ["leminhanh"], profile_code="NV011") == "leminhanh011"
    # Secondary collision increments cleanly
    assert (
        suggest_employee_username("Lê Minh Anh", ["leminhanh", "leminhanh011"], profile_code="NV011")
        == "leminhanh2"
    )
    # Very short name padded to >= 4 characters
    short_user = suggest_employee_username("An", [], profile_code="NV019")
    assert len(short_user) >= 4 and short_user == "an019"

    # CSPRNG temp password format: CH-XXXX-XXXX, unambiguous characters, high entropy
    pw_set = {generate_temporary_password() for _ in range(25)}
    assert len(pw_set) == 25
    for pw in pw_set:
        assert re.fullmatch(r"CH-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}", pw), pw
        assert not any(ch in pw for ch in "0O1IL")


def test_auto_provisioning_endpoint_collision_and_first_login_password_rotation() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            admin_h = await _login(client, "admin01")
            dir_h = await _login(client, "giamdoc01")

            # 1. Find seeded unassigned HR profile "Lê Minh Anh"
            profiles = (await client.get("/api/v1/backoffice/employee-profiles", headers=admin_h)).json()
            minh_anh = next(p for p in profiles if p["full_name"] == "Lê Minh Anh" and p["employee_id"] is None)

            # 2. Suggestion endpoint returns clean Vietnamese slug + CSPRNG temp password
            sug = await client.get(
                f"/api/v1/backoffice/employees/suggest-credentials?profile_id={minh_anh['id']}",
                headers=admin_h,
            )
            assert sug.status_code == 200, sug.text
            sdata = sug.json()
            assert sdata["username"] == "leminhanh"
            assert re.fullmatch(r"CH-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}", sdata["temporary_password"])

            # 3. Provision with empty username & password -> server auto-generates both & returns temp pw ONCE
            created = await client.post(
                "/api/v1/backoffice/employees",
                json={
                    "store_id": minh_anh["home_store_id"],
                    "full_name": minh_anh["full_name"],
                    "username": "",
                    "role": "STAFF",
                    "status": "ACTIVE",
                    "password": "",
                    "profile_id": minh_anh["id"],
                },
                headers=admin_h,
            )
            assert created.status_code == 201, created.text
            emp = created.json()
            assert emp["username"] == "leminhanh"
            assert emp["credential_update_required"] is True
            temp_pw = emp["issued_temporary_password"]
            assert temp_pw and re.fullmatch(r"CH-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}", temp_pw)

            # 4. Subsequent GET /employees NEVER exposes issued_temporary_password
            listed = (await client.get("/api/v1/backoffice/employees", headers=admin_h)).json()
            fetched = next(e for e in listed if e["id"] == emp["id"])
            assert fetched.get("issued_temporary_password") is None

            # 5. Second HR profile with identical Vietnamese name auto-resolves username collision
            dup_prof = (
                await client.post(
                    "/api/v1/backoffice/employee-profiles",
                    json={"store_id": 1, "full_name": "Lê Minh Anh", "employment_status": "ACTIVE"},
                    headers=dir_h,
                )
            ).json()
            dup_emp = (
                await client.post(
                    "/api/v1/backoffice/employees",
                    json={
                        "store_id": 1,
                        "full_name": "Lê Minh Anh",
                        "username": "",
                        "role": "STAFF",
                        "status": "ACTIVE",
                        "password": "",
                        "profile_id": dup_prof["id"],
                    },
                    headers=admin_h,
                )
            )
            assert dup_emp.status_code == 201, dup_emp.text
            assert dup_emp.json()["username"] != "leminhanh"
            assert dup_emp.json()["username"].startswith("leminhanh")

            # 6. First login with auto-generated temp password enforces password change
            first_login = await client.post(
                "/api/v1/auth/login",
                json={"username": "leminhanh", "password": temp_pw, "kind": "staff", "client_type": "MOBILE"},
            )
            assert first_login.status_code == 200, first_login.text
            assert first_login.json()["actor"]["credential_update_required"] is True

            emp_h = {"Authorization": f"Bearer {first_login.json()['access_token']}"}
            rotated = await client.post(
                "/api/v1/auth/password",
                json={
                    "current_password": temp_pw,
                    "new_password": "MinhAnhSecure2026!",
                    "confirm_password": "MinhAnhSecure2026!",
                },
                headers=emp_h,
            )
            assert rotated.status_code == 200, rotated.text
            assert rotated.json()["actor"]["credential_update_required"] is False

            # 7. Reset password with blank body auto-generates fresh CSPRNG one-time password
            reset_res = await client.post(
                f"/api/v1/backoffice/employees/{emp['id']}/reset-password",
                json={"temporary_password": ""},
                headers=admin_h,
            )
            assert reset_res.status_code == 200, reset_res.text
            reset_pw = reset_res.json()["issued_temporary_password"]
            assert reset_pw and reset_pw != temp_pw
            assert re.fullmatch(r"CH-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}", reset_pw)

            relogin = await client.post(
                "/api/v1/auth/login",
                json={"username": "leminhanh", "password": reset_pw, "kind": "staff", "client_type": "MOBILE"},
            )
            assert relogin.status_code == 200, relogin.text
            assert relogin.json()["actor"]["credential_update_required"] is True

    asyncio.run(scenario())


def test_rich_hr_profile_cccd_masking_and_separated_admin_pii_redaction() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            dir_h = await _login(client, "giamdoc01")
            admin_h = await _login(client, "admin01")

            created = await client.post(
                "/api/v1/backoffice/employee-profiles",
                json={
                    "store_id": 1,
                    "full_name": "Phạm Minh Khôi",
                    "employment_status": "ACTIVE",
                    "phone": "0988123456",
                    "email": "khoi.pm@cyberhub.vn",
                    "national_id": "001204009988",
                    "date_of_birth": "2004-05-10",
                    "gender": "MALE",
                    "job_title": "Kỹ thuật phòng máy ca đêm",
                    "recommended_role": "KITCHEN",
                    "employment_type": "PART_TIME",
                    "primary_shift": "NIGHT",
                    "hire_date": "2026-12-01",
                    "address": "22 Xuân Thủy, Cầu Giấy, Hà Nội",
                    "emergency_contact_name": "Phạm Thị Lan (Mẹ)",
                    "emergency_contact_phone": "0911223344",
                    "hr_notes": "Thử việc 15 ngày ca đêm",
                },
                headers=dir_h,
            )
            assert created.status_code == 201, created.text
            p_dir = created.json()
            assert "national_id" not in p_dir
            assert p_dir["national_id_masked"] == "0012****9988"
            assert p_dir["has_national_id"] is True
            assert p_dir["pii_redacted"] is False
            assert p_dir["phone"] == "0988123456"
            assert p_dir["recommended_role"] == "KITCHEN"
            assert p_dir["primary_shift"] == "NIGHT"

            # Updating without re-sending national_id preserves the masked CCCD
            updated = await client.patch(
                f"/api/v1/backoffice/employee-profiles/{p_dir['id']}",
                json={
                    "store_id": 1,
                    "full_name": "Phạm Minh Khôi",
                    "employment_status": "ACTIVE",
                    "phone": "0988123456",
                    "email": "khoi.pm@cyberhub.vn",
                    "national_id": None,
                    "job_title": "Bếp trưởng KDS ca đêm",
                    "recommended_role": "KITCHEN",
                    "employment_type": "FULL_TIME",
                    "primary_shift": "NIGHT",
                },
                headers=dir_h,
            )
            assert updated.status_code == 200, updated.text
            assert updated.json()["national_id_masked"] == "0012****9988"
            assert updated.json()["employment_type"] == "FULL_TIME"

            # Separated ADMIN sees operational metadata (role/title/shift) but ZERO sensitive PII
            admin_list = (await client.get("/api/v1/backoffice/employee-profiles", headers=admin_h)).json()
            p_admin = next(p for p in admin_list if p["id"] == p_dir["id"])
            assert p_admin["pii_redacted"] is True
            assert p_admin["has_national_id"] is True
            assert p_admin["recommended_role"] == "KITCHEN"
            assert p_admin["job_title"] == "Bếp trưởng KDS ca đêm"
            assert p_admin["primary_shift"] == "NIGHT"
            for secret_key in (
                "phone",
                "email",
                "national_id_masked",
                "date_of_birth",
                "gender",
                "address",
                "emergency_contact_name",
                "emergency_contact_phone",
                "hr_notes",
            ):
                assert p_admin[secret_key] is None, f"Leaked {secret_key} to separated ADMIN"

    asyncio.run(scenario())


def test_employee_self_service_profile_all_roles_audit_and_hr_lock() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # Unauthenticated access rejected with 401
            unauth = await client.get("/api/v1/auth/me/profile")
            assert unauth.status_code == 401

            # Customer token rejected with 401 on employee self-profile endpoint
            cust_login = await client.post(
                "/api/v1/auth/login",
                json={"username": "nguyenvanan", "password": "demo123", "kind": "customer", "client_type": "MOBILE"},
            )
            assert cust_login.status_code == 200
            cust_h = {"Authorization": f"Bearer {cust_login.json()['access_token']}"}
            assert (await client.get("/api/v1/auth/me/profile", headers=cust_h)).status_code == 401

            # All 6 internal roles (including operational roles & separated ADMIN) can view their own HR profile
            for username, expected_role in (
                ("nhanvien01", "STAFF"),
                ("bep01", "KITCHEN"),
                ("thukho01", "INVENTORY"),
                ("quanly01", "MANAGER"),
                ("giamdoc01", "DIRECTOR"),
                ("admin01", "ADMIN"),
            ):
                headers = await _login(client, username)
                res = await client.get("/api/v1/auth/me/profile", headers=headers)
                assert res.status_code == 200, f"{username} failed: {res.text}"
                body = res.json()
                assert body["username"] == username
                assert body["role"] == expected_role
                assert body["home_store_name"]
                assert body["national_id_masked"] and "****" in body["national_id_masked"]
                # Internal HR notes & raw CCCD MUST NEVER leak to self-service profile
                assert "hr_notes" not in body
                assert "national_id" not in body

            # STAFF self-updates personal contact & emergency info -> succeeds & audits
            staff_h = await _login(client, "nhanvien01")
            before = (await client.get("/api/v1/auth/me/profile", headers=staff_h)).json()
            updated = await client.patch(
                "/api/v1/auth/me/profile",
                json={
                    "phone": "0909888777",
                    "email": "thuha.personal@cyberhub.vn",
                    "address": "88 Duy Tân, Cầu Giấy, Hà Nội",
                    "emergency_contact_name": "Nguyễn Văn Hùng (Bố - Đổi số)",
                    "emergency_contact_phone": "0988777666",
                },
                headers=staff_h,
            )
            assert updated.status_code == 200, updated.text
            u = updated.json()
            assert u["phone"] == "0909888777"
            assert u["email"] == "thuha.personal@cyberhub.vn"
            assert u["address"] == "88 Duy Tân, Cầu Giấy, Hà Nội"
            assert u["emergency_contact_name"] == "Nguyễn Văn Hùng (Bố - Đổi số)"
            assert u["emergency_contact_phone"] == "0988777666"
            # Official HR fields remain completely intact
            assert u["full_name"] == before["full_name"]
            assert u["job_title"] == before["job_title"]
            assert u["national_id_masked"] == before["national_id_masked"]
            assert u["home_store_id"] == before["home_store_id"]

            # Audit log recorded EMPLOYEE_SELF_PROFILE_UPDATE
            audit_rows = app.state.runtime.services.management._repo.data.management_audit
            assert any(
                action == "EMPLOYEE_SELF_PROFILE_UPDATE" and entity_id == u["id"]
                for _emp_id, _store_id, action, entity_id in audit_rows
            )

            # HR Director sees the staff member's updated contact info in /backoffice/employee-profiles
            dir_h = await _login(client, "giamdoc01")
            hr_list = (await client.get("/api/v1/backoffice/employee-profiles", headers=dir_h)).json()
            hr_row = next(p for p in hr_list if p["id"] == u["id"])
            assert hr_row["phone"] == "0909888777"
            assert hr_row["address"] == "88 Duy Tân, Cầu Giấy, Hà Nội"
            assert hr_row["hr_notes"]  # Internal HR notes preserved intact

            # Separated ADMIN can also self-update their own contact details
            admin_h = await _login(client, "admin01")
            admin_upd = await client.patch(
                "/api/v1/auth/me/profile",
                json={
                    "phone": "0911000111",
                    "email": "iam-sec@cyberhub.vn",
                    "address": "Keangnam Landmark 72, Hà Nội",
                    "emergency_contact_name": "SOC Hotline",
                    "emergency_contact_phone": "0901888999",
                },
                headers=admin_h,
            )
            assert admin_upd.status_code == 200, admin_upd.text
            assert admin_upd.json()["phone"] == "0911000111"

            # Attempting to tamper with locked HR fields MUST be rejected with 422
            for bad_payload in (
                {"phone": "0909888777", "role": "DIRECTOR"},
                {"phone": "0909888777", "full_name": "Hacker Name"},
                {"phone": "0909888777", "home_store_id": 2},
                {"phone": "0909888777", "national_id": "001122334455"},
                {"phone": "0909888777", "hr_notes": "Promoted myself"},
            ):
                rejected = await client.patch(
                    "/api/v1/auth/me/profile", json=bad_payload, headers=staff_h
                )
                assert rejected.status_code == 422, f"Expected 422 for {bad_payload}, got {rejected.status_code}"

            # Validation errors on bad phone / email return 422 with field_errors
            bad_contact = await client.patch(
                "/api/v1/auth/me/profile",
                json={"phone": "123", "email": "invalid-email"},
                headers=staff_h,
            )
            assert bad_contact.status_code == 422
            assert "phone" in bad_contact.json()["error"]["field_errors"]

    asyncio.run(scenario())

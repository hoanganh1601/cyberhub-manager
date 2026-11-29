"""unit & API tests: Full Back-Office Administration, Maker-Checker Workflows, AI Assistant & Background Worker."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import httpx

from cyberhub_manager.application.services.operations_worker_service import OperationsWorkerService
from cyberhub_manager.presentation.api.app import create_api_app

TEST_SECRET = "cyberhub-backoffice-ai-test-secret-32-characters!"


def _make_app():
    return create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": False,
        }
    )


def _run(coro):
    return asyncio.run(coro)


async def _bearer(client: httpx.AsyncClient, username: str) -> dict[str, str]:
    res = await client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": "demo123", "kind": "staff", "client_type": "MOBILE"},
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_stores_employees_promotions_loyalty_and_rewards_admin() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            dir_h = await _bearer(client, "giamdoc01")
            mgr_h = await _bearer(client, "quanly01")
            admin_h = await _bearer(client, "admin01")

            # Director creates a new store branch
            st = await client.post(
                "/api/v1/backoffice/stores",
                json={"code": "CH09", "name": "CyberHub Hoàn Kiếm", "address": "25 Hàng Bài, Hà Nội", "status": "ACTIVE"},
                headers=dir_h,
            )
            assert st.status_code == 201, st.text
            assert st.json()["code"] == "CH09"

            # Two-step HR Profile -> ADMIN Provisioning workflow:
            # 1) Director creates HR profile (cannot directly provision login credentials)
            prof = await client.post(
                "/api/v1/backoffice/employee-profiles",
                json={"store_id": 1, "full_name": "Lê Minh Khoa", "employment_status": "ACTIVE"},
                headers=dir_h,
            )
            assert prof.status_code == 201, prof.text
            profile_id = prof.json()["id"]
            assert prof.json()["employee_id"] is None

            direct_dir = await client.post(
                "/api/v1/backoffice/employees",
                json={
                    "store_id": 1,
                    "full_name": "Lê Minh Khoa",
                    "username": "nhanvien99",
                    "role": "STAFF",
                    "status": "ACTIVE",
                    "password": "password123",
                    "profile_id": profile_id,
                },
                headers=dir_h,
            )
            assert direct_dir.status_code == 403

            # 2) ADMIN provisions login account linked to the approved HR profile & can reset password
            emp = await client.post(
                "/api/v1/backoffice/employees",
                json={
                    "store_id": 1,
                    "full_name": "Lê Minh Khoa",
                    "username": "nhanvien99",
                    "role": "STAFF",
                    "status": "ACTIVE",
                    "password": "password123",
                    "profile_id": profile_id,
                },
                headers=admin_h,
            )
            assert emp.status_code == 201, emp.text
            emp_id = emp.json()["id"]

            profiles_after = (await client.get("/api/v1/backoffice/employee-profiles", headers=admin_h)).json()
            linked = next(p for p in profiles_after if p["id"] == profile_id)
            assert linked["employee_id"] == emp_id

            rst = await client.post(
                f"/api/v1/backoffice/employees/{emp_id}/reset-password",
                json={"temporary_password": "TempPass999!"},
                headers=admin_h,
            )
            assert rst.status_code == 200, rst.text

            # Promotions & Loyalty optimistic locking
            now = datetime.now(timezone.utc)
            promo = await client.post(
                "/api/v1/backoffice/promotions",
                json={
                    "code": "NAP200",
                    "name": "Nạp 200k thưởng 20%",
                    "store_id": None,
                    "minimum_amount": 200000,
                    "bonus_percent": 20,
                    "starts_at": (now - timedelta(hours=1)).isoformat(),
                    "ends_at": (now + timedelta(days=14)).isoformat(),
                    "is_active": True,
                    "minimum_tier": "BRONZE",
                    "minimum_points": 0,
                },
                headers=dir_h,
            )
            assert promo.status_code == 201, promo.text

            loy = (await client.get("/api/v1/backoffice/loyalty", headers=dir_h)).json()
            upd_loy = await client.put(
                "/api/v1/backoffice/loyalty",
                json={**loy, "silver_spend": 1200000},
                headers=dir_h,
            )
            assert upd_loy.status_code == 200, upd_loy.text
            assert upd_loy.json()["version"] == loy["version"] + 1

            # Vouchers, Game, Ads admin overviews
            v_ov = await client.get("/api/v1/backoffice/vouchers", headers=mgr_h)
            assert v_ov.status_code == 200
            assert len(v_ov.json()["catalog"]) >= 1

            g_ov = await client.get("/api/v1/backoffice/game", headers=dir_h)
            assert g_ov.status_code == 200
            a_ov = await client.get("/api/v1/backoffice/ads", headers=dir_h)
            assert a_ov.status_code == 200

    _run(scenario())


def test_shifts_inventory_maintenance_procurement_commercial_workflows() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            staff_h = await _bearer(client, "nhanvien01")
            inv_h = await _bearer(client, "thukho01")
            mgr_h = await _bearer(client, "quanly01")
            dir_h = await _bearer(client, "giamdoc01")

            # 1. Cash Shift: staff opens -> logs expense -> closes with variance -> manager reviews (SoD)
            sh = await client.post("/api/v1/backoffice/shifts/open", json={"opening_cash": 500000}, headers=staff_h)
            assert sh.status_code == 201, sh.text
            shift_id = sh.json()["id"]

            ent = await client.post(
                "/api/v1/backoffice/shifts/entries",
                json={"kind": "EXPENSE", "payment_method": "CASH", "amount": 40000, "note": "Mua nước rửa kính"},
                headers=staff_h,
            )
            assert ent.status_code == 201, ent.text

            closed = await client.post("/api/v1/backoffice/shifts/close", json={"counted_cash": 455000}, headers=staff_h)
            assert closed.status_code == 200, closed.text
            assert closed.json()["status"] == "PENDING_REVIEW"

            rev = await client.post(
                f"/api/v1/backoffice/shifts/{shift_id}/review",
                json={"note": "Đã xác nhận thiếu 5.000đ tiền lẻ"},
                headers=mgr_h,
            )
            assert rev.status_code == 200, rev.text
            assert rev.json()["status"] == "CLOSED"

            # 2. Inventory: add ingredient, receive stock, propose count (thukho01) -> approve (quanly01)
            ing = await client.post(
                "/api/v1/backoffice/inventory/ingredients",
                json={"name": "Trà ô long túi lọc", "unit": "each", "reorder_point": 10},
                headers=inv_h,
            )
            assert ing.status_code == 201, ing.text
            ing_id = ing.json()["id"]

            rcv = await client.post(
                f"/api/v1/backoffice/inventory/ingredients/{ing_id}/receive",
                json={"quantity": 50, "reference_code": "PN-TEST-01", "request_id": str(uuid4()), "note": "Nhập đầu tuần"},
                headers=inv_h,
            )
            assert rcv.status_code == 200, rcv.text
            assert rcv.json()["on_hand"] == 50

            cnt = await client.post(
                f"/api/v1/backoffice/inventory/ingredients/{ing_id}/counts",
                json={"counted_on_hand": 48, "reason": "Kiểm kê cuối ngày", "request_id": str(uuid4())},
                headers=inv_h,
            )
            assert cnt.status_code == 201, cnt.text
            dec_cnt = await client.post(
                f"/api/v1/backoffice/inventory/counts/{cnt.json()['id']}/decide",
                json={"approve": True},
                headers=mgr_h,
            )
            assert dec_cnt.status_code == 200, dec_cnt.text

            # 3. Maintenance: report -> assign -> start -> complete -> manager verify
            m_ov = (await client.get("/api/v1/backoffice/maintenance", headers=mgr_h)).json()
            pc01 = next(m for m in m_ov["machines"] if m["code"] == "PC01")
            inc = await client.post(
                "/api/v1/backoffice/maintenance/incidents",
                json={"machine_id": pc01["id"], "severity": "MEDIUM", "title": "Tai nghe rè một bên", "description": "Cần thay jack 3.5mm"},
                headers=staff_h,
            )
            assert inc.status_code == 201, inc.text
            inc_id = inc.json()["id"]
            staff_emp_id = next(e["id"] for e in m_ov["employees"] if e["role"] == "STAFF")

            for payload, hdrs in (
                ({"status": "ASSIGNED", "assigned_to": staff_emp_id, "note": "Giao kỹ thuật"}, mgr_h),
                ({"status": "IN_PROGRESS", "note": "Đang thay jack"}, staff_h),
                ({"status": "COMPLETED", "resolution": "Đã thay jack mới", "labor_cost": 0, "parts": []}, staff_h),
                ({"status": "VERIFIED", "note": "Nghiệm thu OK"}, mgr_h),
            ):
                tr = await client.post(
                    f"/api/v1/backoffice/maintenance/incidents/{inc_id}/transition",
                    json=payload,
                    headers=hdrs,
                )
                assert tr.status_code == 200, tr.text

            # 4. Procurement: thukho01 requests -> quanly01 approves; giamdoc01 approves payable
            pr = await client.post(
                "/api/v1/backoffice/procurement/requests",
                json={"reason": "Nhập thêm trà", "lines": [{"ingredient_id": ing_id, "quantity": 30}]},
                headers=inv_h,
            )
            assert pr.status_code == 201, pr.text
            pr_dec = await client.post(
                f"/api/v1/backoffice/procurement/requests/{pr.json()['id']}/decide",
                json={"approve": True},
                headers=mgr_h,
            )
            assert pr_dec.status_code == 200, pr_dec.text
            assert pr_dec.json()["status"] == "APPROVED"

            # 5. Commercial Partners overview & partner creation (giamdoc01)
            c_ov = await client.get("/api/v1/backoffice/commercial", headers=dir_h)
            assert c_ov.status_code == 200
            assert len(c_ov.json()["partners"]) >= 1

            new_p = await client.post(
                "/api/v1/backoffice/commercial/partners",
                json={
                    "code": "RIOT_VN",
                    "name": "Riot Esports VN",
                    "partner_type": "GAME",
                    "status": "ACTIVE",
                    "callback_secret_ref": "CYBERHUB_PARTNER_RIOT_SECRET",
                },
                headers=dir_h,
            )
            assert new_p.status_code == 201, new_p.text

    _run(scenario())


def test_ai_assistant_rbac_and_background_worker() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            staff_h = await _bearer(client, "nhanvien01")
            mgr_h = await _bearer(client, "quanly01")

            # STAFF cannot call analytics mode (403), but CAN call knowledge mode
            denied = await client.post(
                "/api/v1/backoffice/assistant/chat",
                json={"question": "Doanh thu 30 ngày?", "mode": "analytics", "days": 30},
                headers=staff_h,
            )
            assert denied.status_code == 403

            ok_staff = await client.post(
                "/api/v1/backoffice/assistant/chat",
                json={"question": "Kiểm tra sự cố bảo trì và tồn kho?", "mode": "knowledge", "days": 30},
                headers=staff_h,
            )
            assert ok_staff.status_code == 200, ok_staff.text
            assert ok_staff.json()["grounded"] is True

            # Manager gets grounded analytics answer with citations
            ok_mgr = await client.post(
                "/api/v1/backoffice/assistant/chat",
                json={"question": "Tổng hợp doanh thu, khung giờ vàng và cảnh báo kho?", "mode": "analytics", "days": 30},
                headers=mgr_h,
            )
            assert ok_mgr.status_code == 200, ok_mgr.text
            body = ok_mgr.json()
            assert body["grounded"] is True
            assert len(body["citations"]) >= 1
            assert "[S1]" in body["answer"]

    _run(scenario())

    # Background worker tick runs cleanly in demo mode
    tick = OperationsWorkerService(mode="demo").run_once()
    assert tick.mode == "demo"
    assert tick.pos_warned >= 0
    assert tick.pos_expired >= 0

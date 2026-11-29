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

            # 3) Provisioned/reset staff logs in with temporary password -> credential_update_required=True -> changes password
            emp_login = await client.post(
                "/api/v1/auth/login",
                json={"username": "nhanvien99", "password": "TempPass999!", "kind": "staff", "client_type": "MOBILE"},
            )
            assert emp_login.status_code == 200, emp_login.text
            assert emp_login.json()["actor"]["credential_update_required"] is True
            emp_h = {"Authorization": f"Bearer {emp_login.json()['access_token']}"}
            pw_changed = await client.post(
                "/api/v1/auth/password",
                json={
                    "current_password": "TempPass999!",
                    "new_password": "NewSecurePass2026!",
                    "confirm_password": "NewSecurePass2026!",
                },
                headers=emp_h,
            )
            assert pw_changed.status_code == 200, pw_changed.text
            assert pw_changed.json()["actor"]["credential_update_required"] is False

            # 4) Customer self-registration
            reg = await client.post(
                "/api/v1/auth/register",
                json={
                    "full_name": "Trần Gia Bảo",
                    "phone": "0988777666",
                    "username": "giabao2026",
                    "password": "gamerpassword",
                    "confirmation": "gamerpassword",
                    "client_type": "MOBILE",
                    "device_label": "UnitTest",
                },
            )
            assert reg.status_code == 201, reg.text
            assert reg.json()["customer"]["username"] == "giabao2026"

            # Promotions (create + update toggle) & Loyalty optimistic locking
            now = datetime.now(timezone.utc)
            promo_payload = {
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
            }
            promo = await client.post("/api/v1/backoffice/promotions", json=promo_payload, headers=dir_h)
            assert promo.status_code == 201, promo.text
            promo_id = promo.json()["id"]
            promo_upd = await client.patch(
                f"/api/v1/backoffice/promotions/{promo_id}",
                json={**promo_payload, "is_active": False, "bonus_percent": 25},
                headers=dir_h,
            )
            assert promo_upd.status_code == 200, promo_upd.text
            assert promo_upd.json()["is_active"] is False
            assert promo_upd.json()["bonus_percent"] == 25

            loy = (await client.get("/api/v1/backoffice/loyalty", headers=dir_h)).json()
            upd_loy = await client.put(
                "/api/v1/backoffice/loyalty",
                json={**loy, "silver_spend": 1200000},
                headers=dir_h,
            )
            assert upd_loy.status_code == 200, upd_loy.text
            assert upd_loy.json()["version"] == loy["version"] + 1

            # Vouchers catalog CRUD, Game config save, Ads settings & creative CRUD
            v_ov = await client.get("/api/v1/backoffice/vouchers", headers=mgr_h)
            assert v_ov.status_code == 200
            assert len(v_ov.json()["catalog"]) >= 1

            rw_new = await client.post(
                "/api/v1/backoffice/vouchers/catalog",
                json={
                    "code": "FOOD30K",
                    "name": "Giảm 30k đơn đồ ăn",
                    "reward_type": "FOOD_DISCOUNT",
                    "value": 30000,
                    "min_order_amount": 60000,
                    "valid_days": 15,
                    "coin_cost": 180,
                    "is_active": True,
                    "all_stores": True,
                },
                headers=dir_h,
            )
            assert rw_new.status_code == 201, rw_new.text
            rw_upd = await client.patch(
                f"/api/v1/backoffice/vouchers/catalog/{rw_new.json()['id']}",
                json={
                    "code": "FOOD30K",
                    "name": "Giảm 30k đồ ăn VIP",
                    "reward_type": "FOOD_DISCOUNT",
                    "value": 30000,
                    "min_order_amount": 60000,
                    "valid_days": 30,
                    "coin_cost": 150,
                    "is_active": True,
                    "all_stores": True,
                },
                headers=dir_h,
            )
            assert rw_upd.status_code == 200, rw_upd.text

            g_ov = await client.get("/api/v1/backoffice/game", headers=dir_h)
            assert g_ov.status_code == 200
            g_save = await client.put(
                "/api/v1/backoffice/game",
                json={
                    "is_active": True,
                    "daily_limit": 5,
                    "min_interval_seconds": 3,
                    "prizes": [
                        {"label": "10 xu", "coins": 10, "weight": 60},
                        {"label": "50 xu", "coins": 50, "weight": 40},
                    ],
                },
                headers=dir_h,
            )
            assert g_save.status_code == 200, g_save.text

            a_ov = await client.get("/api/v1/backoffice/ads", headers=dir_h)
            assert a_ov.status_code == 200
            a_set = await client.put(
                "/api/v1/backoffice/ads/settings",
                json={
                    "enabled": True,
                    "mode": "HOUSE",
                    "daily_cap": 4,
                    "reward_type": "COINS",
                    "reward_amount": 15,
                },
                headers=dir_h,
            )
            assert a_set.status_code == 200, a_set.text
            a_cr = await client.post(
                "/api/v1/backoffice/ads/creatives",
                json={
                    "code": "AD-NIGHT",
                    "title": "Combo đêm 5 tiếng",
                    "body": "Giảm 20% nước ngọt khi chơi ca đêm",
                    "cta": "Xem ngay",
                    "duration_seconds": 12,
                    "is_active": True,
                },
                headers=dir_h,
            )
            assert a_cr.status_code == 201, a_cr.text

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

            # 4. Procurement full lifecycle: PR -> Approve -> PO -> GR -> Approve Payable -> Pay Payable
            pr = await client.post(
                "/api/v1/backoffice/procurement/requests",
                json={"reason": "Nhập thêm trà", "lines": [{"ingredient_id": ing_id, "quantity": 30}]},
                headers=inv_h,
            )
            assert pr.status_code == 201, pr.text
            pr_id = pr.json()["id"]
            pr_dec = await client.post(
                f"/api/v1/backoffice/procurement/requests/{pr_id}/decide",
                json={"approve": True},
                headers=mgr_h,
            )
            assert pr_dec.status_code == 200, pr_dec.text
            assert pr_dec.json()["status"] == "APPROVED"

            p_ov = (await client.get("/api/v1/backoffice/procurement", headers=mgr_h)).json()
            supplier_id = p_ov["suppliers"][0]["id"]
            po = await client.post(
                "/api/v1/backoffice/procurement/orders",
                json={
                    "request_id": pr_id,
                    "supplier_id": supplier_id,
                    "expected_at": None,
                    "lines": [{"ingredient_id": ing_id, "quantity": 30, "unit_cost": 5000}],
                },
                headers=mgr_h,
            )
            assert po.status_code == 201, po.text
            po_id = po.json()["id"]

            gr = await client.post(
                f"/api/v1/backoffice/procurement/orders/{po_id}/receive",
                json={
                    "request_id": str(uuid4()),
                    "note": "Đã kiểm đủ 30 gói",
                    "lines": [
                        {
                            "ingredient_id": ing_id,
                            "accepted_quantity": 30,
                            "damaged_quantity": 0,
                            "missing_quantity": 0,
                        }
                    ],
                },
                headers=inv_h,
            )
            assert gr.status_code == 200, gr.text

            p_after = (await client.get("/api/v1/backoffice/procurement", headers=dir_h)).json()
            payable = next(p for p in p_after["payables"] if p["order_id"] == po_id)
            ap = await client.post(
                f"/api/v1/backoffice/procurement/payables/{payable['id']}/approve",
                json={"note": "Đã đối chiếu phiếu nhập kho"},
                headers=dir_h,
            )
            assert ap.status_code == 200, ap.text

            mgr_shift = await client.post("/api/v1/backoffice/shifts/open", json={"opening_cash": 1000000}, headers=mgr_h)
            assert mgr_shift.status_code == 201, mgr_shift.text
            paid = await client.post(
                f"/api/v1/backoffice/procurement/payables/{payable['id']}/pay",
                json={"method": "TRANSFER"},
                headers=mgr_h,
            )
            assert paid.status_code == 200, paid.text
            assert paid.json()["status"] == "PAID"

            # 5. Commercial Partners lifecycle: partner -> contract -> campaign on active contract
            c_ov = await client.get("/api/v1/backoffice/commercial", headers=dir_h)
            assert c_ov.status_code == 200
            c_data = c_ov.json()
            assert len(c_data["partners"]) >= 1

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

            ct_start = datetime.now(timezone.utc).date()
            ct_end = ct_start + timedelta(days=30)
            new_ct = await client.post(
                "/api/v1/backoffice/commercial/contracts",
                json={
                    "partner_id": new_p.json()["id"],
                    "code": "HD-RIOT-01",
                    "revenue_model": "FIXED",
                    "rate_amount": 8000000,
                    "starts_on": ct_start.isoformat(),
                    "ends_on": ct_end.isoformat(),
                },
                headers=dir_h,
            )
            assert new_ct.status_code == 201, new_ct.text
            assert new_ct.json()["status"] == "DRAFT"

            active_ct = next((c for c in c_data["contracts"] if c["status"] == "ACTIVE"), None)
            if active_ct is not None:
                c_start = str(active_ct["starts_on"])[:10]
                c_end = str(active_ct["ends_on"])[:10]
                camp_kind = "GAME" if active_ct.get("partner_type") == "GAME" else "AD"
                camp = await client.post(
                    "/api/v1/backoffice/commercial/campaigns",
                    json={
                        "contract_id": active_ct["id"],
                        "code": "CMP-NEW-01",
                        "name": "Chiến dịch thử nghiệm",
                        "kind": camp_kind,
                        "starts_at": f"{c_start}T00:00:00Z",
                        "ends_at": f"{c_end}T23:59:59Z",
                        "budget_amount": 5000000,
                        "reward_type": "NONE",
                        "reward_amount": 0,
                    },
                    headers=dir_h,
                )
                assert camp.status_code == 201, camp.text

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

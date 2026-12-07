"""End-to-end API & Worker tests for Seat Reservations (Wallet + VietQR + Auto-Expiry) and Role-Scoped 3D Floor Blueprint."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import httpx

from cyberhub_manager.application.services.operations_worker_service import OperationsWorkerService
from cyberhub_manager.presentation.api.app import create_api_app

TEST_SECRET = "cyberhub-v2-floor3d-reservation-secret-32chars!!"


def _make_app():
    return create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": False,
        }
    )


async def _login(client: httpx.AsyncClient, username: str, *, kind: str = "staff") -> dict[str, str]:
    res = await client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": "demo123", "kind": kind, "client_type": "MOBILE"},
    )
    assert res.status_code == 200, (username, res.text)
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_floor3d_spatial_rbac_visibility_across_all_roles() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            cust_h = await _login(client, "nguyenvanan", kind="customer")
            staff_h = await _login(client, "nhanvien01", kind="staff")
            kitchen_h = await _login(client, "bep01", kind="staff")
            inv_h = await _login(client, "thukho01", kind="staff")
            mgr_h = await _login(client, "quanly01", kind="staff")
            admin_h = await _login(client, "admin01", kind="staff")

            # 1) CUSTOMER sees ONLY the 4 gaming zones (NO Kitchen, NO Inventory, ZERO other-customer PII!)
            c_snap = (await client.get("/api/v1/floor-3d/snapshot", headers=cust_h)).json()
            assert c_snap["viewer_role"] == "CUSTOMER"
            assert c_snap["visible_rooms"] == ["STANDARD", "VIP", "COUPLE", "SUPER_VIP"]
            assert c_snap["back_of_house"]["kitchen"] is None
            assert c_snap["back_of_house"]["inventory"] is None
            assert len(c_snap["machines"]) == 48
            sub_zones = {m["sub_zone"] for m in c_snap["machines"]}
            assert {
                "STANDARD_A",
                "FPS_PRO",
                "VIP_A",
                "VIP_OLED",
                "VIP_SCRIM",
                "COUPLE_POD",
                "COUPLE_LUX",
                "SUPER_VIP_SUITE",
                "ESPORT_STAGE",
                "STREAMER_STUDIO",
            }.issubset(sub_zones)
            esport_seats = [m for m in c_snap["machines"] if m["sub_zone"] == "ESPORT_STAGE"]
            assert len(esport_seats) == 10  # True 5v5 tournament stage (5 Gold vs 5 Cyan)
            assert all(m["status"] == "AVAILABLE" for m in esport_seats)
            assert all(m["booking_scope"] == "ESPORT_ROOM" and m["bundle_seat_count"] == 10 for m in esport_seats)
            pc37 = next(m for m in c_snap["machines"] if m["machine_code"] == "PC37")
            assert pc37["sub_zone"] == "ESPORT_STAGE"
            assert pc37["zone_image"] == "/zones/esport-stage.jpg"
            assert "RTX 5080" in pc37["specs"]["gpu"]
            assert pc37["recommended_deposit"] == 400_000
            pc47 = next(m for m in c_snap["machines"] if m["machine_code"] == "PC47")
            assert pc47["sub_zone"] == "STREAMER_STUDIO"
            assert pc47["zone_image"] == "/zones/streamer-studio.jpg"
            assert "RTX 5090" in pc47["specs"]["gpu"]
            assert pc47["status"] == "RESERVED"
            assert pc47["reservation"]["customer_name"] is None
            # Verify seeded reservations on PC15/PC18 show RESERVED without exposing other customers' names
            pc18 = next(m for m in c_snap["machines"] if m["machine_code"] == "PC18")
            assert pc18["status"] == "RESERVED"
            assert pc18["reservation"]["customer_name"] is None
            assert pc18["reservation"]["is_mine"] is False
            # Verify IN_USE PC02 does NOT leak player's name to another customer
            pc02 = next(m for m in c_snap["machines"] if m["machine_code"] == "PC02")
            assert pc02["status"] == "IN_USE"
            assert pc02["active_session"] is None

            # 2) KITCHEN sees 4 machine zones + KITCHEN room (NO Inventory room)
            k_snap = (await client.get("/api/v1/floor-3d/snapshot", headers=kitchen_h)).json()
            assert "KITCHEN" in k_snap["visible_rooms"]
            assert "INVENTORY" not in k_snap["visible_rooms"]
            assert k_snap["back_of_house"]["kitchen"] is not None
            assert k_snap["back_of_house"]["inventory"] is None

            # 3) INVENTORY sees ONLY back-of-house logistics (KITCHEN + INVENTORY, NO gaming seats)
            i_snap = (await client.get("/api/v1/floor-3d/snapshot", headers=inv_h)).json()
            assert i_snap["visible_rooms"] == ["KITCHEN", "INVENTORY"]
            assert i_snap["machines"] == []
            assert i_snap["back_of_house"]["inventory"] is not None
            assert i_snap["back_of_house"]["inventory"]["total_ingredients"] > 0

            # 4) STAFF sees 4 zones + RECEPTION + KITCHEN (NO Inventory room)
            s_snap = (await client.get("/api/v1/floor-3d/snapshot", headers=staff_h)).json()
            assert "RECEPTION" in s_snap["visible_rooms"]
            assert "KITCHEN" in s_snap["visible_rooms"]
            assert "INVENTORY" not in s_snap["visible_rooms"]
            pc18_staff = next(m for m in s_snap["machines"] if m["machine_code"] == "PC18")
            assert pc18_staff["reservation"]["customer_name"] is not None

            # 5) MANAGER sees ALL 7 spaces including KITCHEN & INVENTORY
            m_snap = (await client.get("/api/v1/floor-3d/snapshot", headers=mgr_h)).json()
            assert set(m_snap["visible_rooms"]) == {
                "STANDARD", "VIP", "COUPLE", "SUPER_VIP", "RECEPTION", "KITCHEN", "INVENTORY"
            }
            assert m_snap["back_of_house"]["kitchen"] is not None
            assert m_snap["back_of_house"]["inventory"] is not None

            # 6) Separated ADMIN is strictly blocked from operational 3D floor map (403)
            assert (await client.get("/api/v1/floor-3d/snapshot", headers=admin_h)).status_code == 403

    asyncio.run(scenario())


def test_seat_reservation_wallet_vietqr_checkin_and_worker_auto_expiry() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            cust1_h = await _login(client, "nguyenvanan", kind="customer")
            cust2_h = await _login(client, "phamgiahuy", kind="customer")
            staff_h = await _login(client, "nhanvien01", kind="staff")

            snap = (await client.get("/api/v1/floor-3d/snapshot", headers=cust1_h)).json()
            avail_vip = next(m for m in snap["machines"] if m["room_type"] == "VIP" and m["status"] == "AVAILABLE")
            avail_svip = next(
                m for m in snap["machines"] if m["room_type"] == "SUPER_VIP" and m["status"] == "AVAILABLE"
            )

            # 0) Strict 15-minute maximum cap enforcement on both Portal & Staff endpoints
            over_cap = await client.post(
                "/api/v1/portal/reservations",
                json={
                    "store_id": 1,
                    "machine_id": avail_vip["machine_id"],
                    "deposit_method": "WALLET",
                    "hold_minutes": 16,
                },
                headers=cust1_h,
            )
            assert over_cap.status_code == 422, over_cap.text

            # 1) Customer 1 reserves VIP seat with WALLET deposit -> instant CONFIRMED (max 15 min)
            r_wallet = await client.post(
                "/api/v1/portal/reservations",
                json={
                    "store_id": 1,
                    "machine_id": avail_vip["machine_id"],
                    "deposit_method": "WALLET",
                    "hold_minutes": 15,
                    "note": "Đặt máy VIP đánh giải cuối tuần",
                },
                headers=cust1_h,
            )
            assert r_wallet.status_code == 200, r_wallet.text
            res_w = r_wallet.json()["reservation"]
            assert res_w["status"] == "CONFIRMED"
            assert res_w["deposit_amount"] == 20_000
            assert res_w["is_mine"] is True

            # Double-booking prevention: Customer 2 gets 409 Conflict on same VIP seat
            dup = await client.post(
                "/api/v1/portal/reservations",
                json={
                    "store_id": 1,
                    "machine_id": avail_vip["machine_id"],
                    "deposit_method": "WALLET",
                    "hold_minutes": 10,
                },
                headers=cust2_h,
            )
            assert dup.status_code == 409, dup.text

            # Staff checks in Customer 1 -> reservation becomes CHECKED_IN & machine flips to IN_USE!
            ci = await client.post(f"/api/v1/reservations/{res_w['id']}/check-in", headers=staff_h)
            assert ci.status_code == 200, ci.text
            assert ci.json()["reservation"]["status"] == "CHECKED_IN"
            assert ci.json()["session"]["machine_id"] == avail_vip["machine_id"]

            # 2) Customer 1 reserves SUPER_VIP seat with VIETQR deposit -> PENDING_DEPOSIT + PaymentIntent
            r_qr = await client.post(
                "/api/v1/portal/reservations",
                json={
                    "store_id": 1,
                    "machine_id": avail_svip["machine_id"],
                    "deposit_method": "VIETQR",
                    "hold_minutes": 15,
                    "note": "Giữ phòng Super VIP cọc VietQR",
                },
                headers=cust1_h,
            )
            assert r_qr.status_code == 200, r_qr.text
            qr_body = r_qr.json()
            assert qr_body["reservation"]["status"] == "PENDING_DEPOSIT"
            assert qr_body["reservation"]["deposit_amount"] == 35_000
            intent_id = qr_body["payment_intent"]["id"]

            # Simulate VietQR webhook -> automatically promotes seat reservation to CONFIRMED!
            sim = await client.post(
                f"/api/v1/payments/intents/{intent_id}/simulate-webhook",
                json={},
                headers=cust1_h,
            )
            assert sim.status_code == 200, sim.text
            assert sim.json()["outcome"] == "SETTLED"

            my_list = (await client.get("/api/v1/portal/reservations", headers=cust1_h)).json()
            promoted = next(r for r in my_list if r["id"] == qr_body["reservation"]["id"])
            assert promoted["status"] == "CONFIRMED"

            # Verify SSE broadcast emitted reservation.updated
            store_events = list(app.state.runtime.broker._history.get("store:1", ()))
            assert any(e.event == "reservation.updated" and e.payload["status"] == "CONFIRMED" for e in store_events)

            # 3) OperationsWorkerService automatically releases overdue reservation -> EXPIRED & seat AVAILABLE
            rec_obj = app.state.runtime.reservations._records[promoted["id"]]
            rec_obj.expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)

            tick = OperationsWorkerService(
                mode="demo",
                services=app.state.runtime.services,
                reservations=app.state.runtime.reservations,
            ).run_once()
            assert tick.reservations_expired >= 1

            snap_after = (await client.get("/api/v1/floor-3d/snapshot", headers=cust1_h)).json()
            svip_after = next(m for m in snap_after["machines"] if m["machine_id"] == avail_svip["machine_id"])
            assert svip_after["status"] == "AVAILABLE"
            assert svip_after["reservation"] is None

    asyncio.run(scenario())


def test_esport_5v5_stage_reservation_locks_and_releases_all_10_seats() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # vuminhduc has > 650,000 VND wallet balance -> can book full 10-seat room (400,000 VND) via WALLET
            captain_h = await _login(client, "vuminhduc", kind="customer")
            other_h = await _login(client, "nguyenthao", kind="customer")
            mgr_h = await _login(client, "quanly01", kind="staff")

            snap0 = (await client.get("/api/v1/floor-3d/snapshot", headers=captain_h)).json()
            pc40 = next(m for m in snap0["machines"] if m["machine_code"] == "PC40")
            pc45 = next(m for m in snap0["machines"] if m["machine_code"] == "PC45")

            # 1) Booking ANY seat on the Esport 5v5 Stage (PC40) atomically reserves ALL 10 seats (PC37..PC46)
            res = await client.post(
                "/api/v1/portal/reservations",
                json={
                    "store_id": 1,
                    "machine_id": pc40["machine_id"],
                    "deposit_method": "WALLET",
                    "hold_minutes": 15,
                    "note": "Bao trọn sân khấu Esport 5v5 đánh giải nội bộ",
                },
                headers=captain_h,
            )
            assert res.status_code == 200, res.text
            booking = res.json()["reservation"]
            assert booking["booking_scope"] == "ESPORT_ROOM"
            assert booking["deposit_amount"] == 400_000
            assert len(booking["covered_machine_codes"]) == 10
            assert booking["covered_machine_codes"][0] == "PC37"
            assert booking["covered_machine_codes"][-1] == "PC46"

            # 2) Verify ALL 10 Esport Stage machines flip to RESERVED simultaneously on 3D floor snapshot
            snap1 = (await client.get("/api/v1/floor-3d/snapshot", headers=other_h)).json()
            esport_after = [m for m in snap1["machines"] if m["sub_zone"] == "ESPORT_STAGE"]
            assert len(esport_after) == 10
            assert all(m["status"] == "RESERVED" for m in esport_after)
            assert all(m["reservation"]["code"] == booking["code"] for m in esport_after)
            assert all(m["reservation"]["customer_name"] is None for m in esport_after)

            # 3) Another customer attempting to reserve a DIFFERENT Esport seat (PC45) is rejected (409 Conflict)
            conflict = await client.post(
                "/api/v1/portal/reservations",
                json={
                    "store_id": 1,
                    "machine_id": pc45["machine_id"],
                    "deposit_method": "WALLET",
                    "hold_minutes": 15,
                },
                headers=other_h,
            )
            assert conflict.status_code == 409, conflict.text

            # 4) Cancelling the full-room reservation simultaneously releases ALL 10 seats back to AVAILABLE
            cancel = await client.post(
                f"/api/v1/portal/reservations/{booking['id']}/cancel",
                json={"reason": "Đổi lịch thi đấu"},
                headers=captain_h,
            )
            assert cancel.status_code == 200, cancel.text
            snap2 = (await client.get("/api/v1/floor-3d/snapshot", headers=captain_h)).json()
            assert all(
                m["status"] == "AVAILABLE"
                for m in snap2["machines"]
                if m["sub_zone"] == "ESPORT_STAGE"
            )

            # 5) If even 1 of the 10 stage machines is in MAINTENANCE, full-room booking is blocked (409)
            maint = await client.post(
                f"/api/v1/machines/{pc45['machine_id']}/maintenance",
                json={"enabled": True},
                headers=mgr_h,
            )
            assert maint.status_code == 200, maint.text
            blocked = await client.post(
                "/api/v1/portal/reservations",
                json={
                    "store_id": 1,
                    "machine_id": pc40["machine_id"],
                    "deposit_method": "WALLET",
                    "hold_minutes": 15,
                },
                headers=captain_h,
            )
            assert blocked.status_code == 409, blocked.text

    asyncio.run(scenario())


def test_p0_floor_ops_guard_and_wallet_deposit_escrow() -> None:
    """Regression suite for P0 #1 (floor ops vs reservations) and P0 #2 (wallet escrow & staff checks)."""
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            # nguyenvanan is IDLE in demo seed; vuminhduc already has an active running session!
            captain_h = await _login(client, "nguyenvanan", kind="customer")
            playing_h = await _login(client, "vuminhduc", kind="customer")
            staff_h = await _login(client, "nhanvien01", kind="staff")
            mgr_h = await _login(client, "quanly01", kind="staff")

            data = app.state.runtime.services.customers._data
            captain_cust = next(c for c in data.customers.values() if c.account.username == "nguyenvanan")
            playing_cust = next(c for c in data.customers.values() if c.account.username == "vuminhduc")
            other_created = app.state.runtime.services.customers.register_customer(
                "Trần Kiểm Thử", "0988776655", "test_escrow_u2", "Demo12345!"
            )
            other_cust = data.customers[other_created.id]
            other_cust.account.credit(100_000)
            locked_cust = next(
                c for c in data.customers.values() if str(c.account.status) != "ACTIVE"
            )

            # Ensure captain & other have no active sessions, and pin captain cash balance to EXACTLY 400,000 VND
            assert data.active_session_for_customer(captain_cust.id) is None
            assert data.active_session_for_customer(other_cust.id) is None
            assert data.active_session_for_customer(playing_cust.id) is not None
            captain_cust.account._Account__bonus_balance = 0
            captain_cust.account._Account__balance = 400_000

            snap = (await client.get("/api/v1/floor-3d/snapshot", headers=staff_h)).json()
            by_code = {m["machine_code"]: m for m in snap["machines"]}
            pc01 = next(m for m in snap["machines"] if m["room_type"] == "STANDARD" and m["status"] == "AVAILABLE")
            pc02_in_use = next(m for m in snap["machines"] if m["status"] == "IN_USE")
            pc15_reserved = by_code["PC15"]
            pc39 = by_code["PC39"]
            pc40 = by_code["PC40"]
            pc41 = by_code["PC41"]
            pc42 = by_code["PC42"]
            pc43 = by_code["PC43"]
            pc44 = by_code["PC44"]
            pc48 = by_code["PC48"]  # Streamer RTX 5090 (55,000 VND)

            # 0) Running-session escrow check: playing_cust with 400k balance & live running tab CANNOT book 400k Esport!
            playing_cust.account._Account__bonus_balance = 0
            playing_cust.account._Account__balance = 400_000
            playing_blocked = await client.post(
                "/api/v1/portal/reservations",
                json={
                    "store_id": 1,
                    "machine_id": pc40["machine_id"],
                    "deposit_method": "WALLET",
                    "hold_minutes": 15,
                },
                headers=playing_h,
            )
            assert playing_blocked.status_code == 409, playing_blocked.text
            assert "phiên đang chơi" in playing_blocked.text.lower()

            # ------------------------------------------------------------------
            # P0 #1: Floor counter operations MUST be blocked on active reservations
            # (both single reserved seat PC15 and all 10 seats of Esport 5v5 buyout!)
            # ------------------------------------------------------------------
            esport_res = await client.post(
                "/api/v1/portal/reservations",
                json={
                    "store_id": 1,
                    "machine_id": pc40["machine_id"],
                    "deposit_method": "WALLET",
                    "hold_minutes": 15,
                },
                headers=captain_h,
            )
            assert esport_res.status_code == 200, esport_res.text
            booking = esport_res.json()["reservation"]
            assert booking["booking_scope"] == "ESPORT_ROOM"
            assert booking["deposit_amount"] == 400_000

            # 1a) open-preview & open blocked on any Esport seat (PC39) and single reserved seat (PC15)
            for target_m in (pc39, pc15_reserved):
                prev_blocked = await client.post(
                    f"/api/v1/machines/{target_m['machine_id']}/open-preview",
                    json={"customer_id": other_cust.id},
                    headers=staff_h,
                )
                assert prev_blocked.status_code == 409, prev_blocked.text
                open_blocked = await client.post(
                    f"/api/v1/machines/{target_m['machine_id']}/open",
                    json={"customer_id": other_cust.id},
                    headers=staff_h,
                )
                assert open_blocked.status_code == 409, open_blocked.text

            # 1b) transfer_machine blocked when destination is inside Esport buyout (PC42) or single reserved (PC15)
            for target_m in (pc42, pc15_reserved):
                xfer_blocked = await client.post(
                    f"/api/v1/machines/{pc02_in_use['machine_id']}/transfer",
                    json={"target_machine_id": target_m["machine_id"]},
                    headers=staff_h,
                )
                assert xfer_blocked.status_code == 409, xfer_blocked.text

            # 1c) maintenance(enabled=True), archive, and room-type change blocked on reserved seats
            assert (
                await client.post(
                    f"/api/v1/machines/{pc44['machine_id']}/maintenance",
                    json={"enabled": True},
                    headers=mgr_h,
                )
            ).status_code == 409
            assert (
                await client.post(
                    f"/api/v1/machines/{pc15_reserved['machine_id']}/maintenance",
                    json={"enabled": True},
                    headers=mgr_h,
                )
            ).status_code == 409
            assert (
                await client.post(f"/api/v1/machines/{pc41['machine_id']}/archive", headers=mgr_h)
            ).status_code == 409
            assert (
                await client.patch(
                    f"/api/v1/machines/{pc43['machine_id']}/room-type",
                    json={"room_type": "VIP"},
                    headers=mgr_h,
                )
            ).status_code == 409

            # ------------------------------------------------------------------
            # P0 #2: Wallet Deposit Escrow (Anti-Double-Spend) & Staff Guard
            # ------------------------------------------------------------------
            # 2a) Captain has 400k balance and 400k escrowed on Esport 5v5 -> CANNOT book Streamer 55k via WALLET!
            double_spend_seat = await client.post(
                "/api/v1/portal/reservations",
                json={
                    "store_id": 1,
                    "machine_id": pc48["machine_id"],
                    "deposit_method": "WALLET",
                    "hold_minutes": 15,
                },
                headers=captain_h,
            )
            assert double_spend_seat.status_code == 409, double_spend_seat.text
            assert "phong tỏa" in double_spend_seat.text.lower()

            # 2b) Captain CANNOT bypass escrow by opening a different walk-in PC (PC01) at the counter!
            prev_walkin = await client.post(
                f"/api/v1/machines/{pc01['machine_id']}/open-preview",
                json={"customer_id": captain_cust.id},
                headers=staff_h,
            )
            assert prev_walkin.status_code == 200, prev_walkin.text
            assert prev_walkin.json()["can_open"] is False
            assert prev_walkin.json()["balance"] == 0
            assert "phong tỏa" in (prev_walkin.json()["blocked_reason"] or "").lower()

            open_walkin = await client.post(
                f"/api/v1/machines/{pc01['machine_id']}/open",
                json={"customer_id": captain_cust.id},
                headers=staff_h,
            )
            assert open_walkin.status_code == 409, open_walkin.text

            # 2c) Checking in Captain's OWN reservation STILL succeeds (releases THAT reservation's escrow)!
            ci_own = await client.post(f"/api/v1/reservations/{booking['id']}/check-in", headers=staff_h)
            assert ci_own.status_code == 200, ci_own.text
            assert ci_own.json()["reservation"]["status"] == "CHECKED_IN"
            # Cancel that test session so PC37 & captain are free again
            assert (
                await client.post(
                    f"/api/v1/machines/{ci_own.json()['session']['machine_id']}/cancel",
                    headers=staff_h,
                )
            ).status_code == 200

            # After Esport release, open-preview on PC39 immediately succeeds for another customer!
            prev_freed = await client.post(
                f"/api/v1/machines/{pc39['machine_id']}/open-preview",
                json={"customer_id": other_cust.id},
                headers=staff_h,
            )
            assert prev_freed.status_code == 200, prev_freed.text

            # 2d) Staff reservation endpoint: rejects LOCKED customer, enforces escrow & max 2 holds
            locked_staff_res = await client.post(
                "/api/v1/reservations",
                json={"machine_id": pc01["machine_id"], "customer_id": locked_cust.id, "hold_minutes": 15},
                headers=staff_h,
            )
            assert locked_staff_res.status_code == 409, locked_staff_res.text

            # Give other_cust exact 30,000 VND cash (0 bonus): can hold 1 VIP (20k), CANNOT hold 2nd VIP (20k)
            other_cust.account._Account__bonus_balance = 0
            other_cust.account._Account__balance = 30_000
            avail_vips = [m for m in snap["machines"] if m["room_type"] == "VIP" and m["status"] == "AVAILABLE"]
            assert len(avail_vips) >= 3

            staff_r1 = await client.post(
                "/api/v1/reservations",
                json={"machine_id": avail_vips[0]["machine_id"], "customer_id": other_cust.id, "hold_minutes": 15},
                headers=staff_h,
            )
            assert staff_r1.status_code == 200, staff_r1.text

            # Second VIP (20k) rejected because only 10k remains free after 20k escrow!
            staff_r2_escrow = await client.post(
                "/api/v1/reservations",
                json={"machine_id": avail_vips[1]["machine_id"], "customer_id": other_cust.id, "hold_minutes": 15},
                headers=staff_h,
            )
            assert staff_r2_escrow.status_code == 409, staff_r2_escrow.text

            # Top up balance to 100k -> 2nd reservation succeeds, 3rd rejected by MAX_ACTIVE_RESERVATIONS_PER_CUSTOMER (2)
            other_cust.account._Account__balance = 100_000
            staff_r2_ok = await client.post(
                "/api/v1/reservations",
                json={"machine_id": avail_vips[1]["machine_id"], "customer_id": other_cust.id, "hold_minutes": 15},
                headers=staff_h,
            )
            assert staff_r2_ok.status_code == 200, staff_r2_ok.text

            staff_r3_limit = await client.post(
                "/api/v1/reservations",
                json={"machine_id": avail_vips[2]["machine_id"], "customer_id": other_cust.id, "hold_minutes": 15},
                headers=staff_h,
            )
            assert staff_r3_limit.status_code == 409, staff_r3_limit.text

            # 2e) Checking in 1 of 2 held seats STILL enforces the OTHER seat's escrow!
            # other_cust holds 2 VIPs (20k + 20k = 40k). Pin balance to 25k: checking in VIP#1 leaves only 5k free
            # after keeping VIP#2's 20k escrow (< 10k minimum_balance for 20k/hr VIP!) -> blocked!
            other_cust.account._Account__balance = 25_000
            ci_other_blocked = await client.post(
                f"/api/v1/reservations/{staff_r1.json()['id']}/check-in",
                headers=staff_h,
            )
            assert ci_other_blocked.status_code == 409, ci_other_blocked.text

            # Top up to 35k (15k free after keeping VIP#2's 20k escrow >= 10k min) -> check-in VIP#1 succeeds!
            other_cust.account._Account__balance = 35_000
            ci_other_ok = await client.post(
                f"/api/v1/reservations/{staff_r1.json()['id']}/check-in",
                headers=staff_h,
            )
            assert ci_other_ok.status_code == 200, ci_other_ok.text

    asyncio.run(scenario())

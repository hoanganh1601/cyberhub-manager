"""Stage 2 unit & API tests: Transfer Machine, Unified Checkout POS Guard, Maker-Checker Refunds, Machine CRUD & Room Zones."""

from __future__ import annotations

import asyncio

import httpx

from cyberhub_manager.presentation.api.app import create_api_app

TEST_SECRET = "cyberhub-v2-stage2-secret-key-at-least-32-characters!"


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


def test_director_sees_true_room_categories_and_manager_can_crud_machines() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            dir_headers = await _bearer(client, "giamdoc01")
            res = await client.get("/api/v1/machines", headers=dir_headers)
            assert res.status_code == 200
            by_code = {m["machine_code"]: m for m in res.json()["items"]}
            assert by_code["PC01"]["room_type"] == "STANDARD"
            assert by_code["PC09"]["room_type"] == "VIP"
            assert by_code["PC17"]["room_type"] == "COUPLE"
            assert by_code["PC19"]["room_type"] == "SUPER_VIP"

            mgr_headers = await _bearer(client, "quanly01")
            created = await client.post(
                "/api/v1/machines",
                json={"code": "PC99", "name": "Máy Streamer 99", "hourly_rate": 45000, "room_type": "SUPER_VIP"},
                headers=mgr_headers,
            )
            assert created.status_code == 201, created.text
            m99 = created.json()
            assert m99["room_type"] == "SUPER_VIP"
            assert m99["hourly_rate"] == 45000

            updated = await client.patch(
                f"/api/v1/machines/{m99['machine_id']}",
                json={"name": "Máy Streamer Pro", "hourly_rate": 50000, "room_type": "VIP"},
                headers=mgr_headers,
            )
            assert updated.status_code == 200
            assert updated.json()["room_type"] == "VIP"
            assert updated.json()["hourly_rate"] == 50000

            archived = await client.post(
                f"/api/v1/machines/{m99['machine_id']}/archive",
                headers=mgr_headers,
            )
            assert archived.status_code == 200
            assert archived.json()["action"] in ("DELETED", "ARCHIVED")

    _run(scenario())


def test_transfer_machine_preserves_multi_rate_segments_and_emits_sse() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            headers = await _bearer(client, "quanly01")
            machines = (await client.get("/api/v1/machines", headers=headers)).json()["items"]
            by_code = {m["machine_code"]: m for m in machines}
            pc02 = by_code["PC02"]  # IN_USE (STANDARD 10,000/h)
            pc09 = by_code["PC09"]  # AVAILABLE (VIP 20,000/h)
            assert pc02["status"] == "IN_USE"
            assert pc09["status"] == "AVAILABLE"

            # Transfer PC02 -> PC09
            transfer = await client.post(
                f"/api/v1/machines/{pc02['machine_id']}/transfer",
                json={"target_machine_id": pc09["machine_id"]},
                headers=headers,
            )
            assert transfer.status_code == 200, transfer.text
            body = transfer.json()
            assert body["from_machine_code"] == "PC02"
            assert body["to_machine_code"] == "PC09"
            assert body["closed_segment"]["hourly_rate"] == 10000
            assert body["session"]["hourly_rate"] == 20000
            assert len(body["segments"]) == 1

            # Verify SSE broadcast emitted
            broker = app.state.runtime.broker
            events = list(broker._history.get("store:1", ()))
            assert any(e.event == "session.transferred" and e.payload["to_machine_code"] == "PC09" for e in events)

            # Verify machine statuses swapped & checkout preview shows 2 segments
            after = {
                m["machine_code"]: m
                for m in (await client.get("/api/v1/machines", headers=headers)).json()["items"]
            }
            assert after["PC02"]["status"] == "AVAILABLE"
            assert after["PC09"]["status"] == "IN_USE"
            assert after["PC09"]["active_session"]["segments_count"] == 1

            preview = await client.get(
                f"/api/v1/machines/{pc09['machine_id']}/checkout-preview",
                headers=headers,
            )
            assert preview.status_code == 200
            p = preview.json()
            assert len(p["segments"]) == 2
            assert p["segments"][0]["machine_code"] == "PC02"
            assert p["segments"][1]["machine_code"] == "PC09"
            assert p["can_checkout"] is True

            # Complete checkout on PC09 (paying required settlement if any)
            settle = p["settlement_required"]
            checkout = await client.post(
                f"/api/v1/machines/{pc09['machine_id']}/checkout",
                json={"settlement_amount": settle, "method": "CASH" if settle > 0 else None},
                headers=headers,
            )
            assert checkout.status_code == 200, checkout.text
            assert checkout.json()["invoice"]["invoice"]["usage_cost"] == p["usage_cost"]

    _run(scenario())


def test_unified_checkout_blocks_when_unsettled_pos_order_exists() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            headers = await _bearer(client, "quanly01")
            machines = (await client.get("/api/v1/machines", headers=headers)).json()["items"]
            pc05 = next(m for m in machines if m["machine_code"] == "PC05")
            session_id = pc05["active_session"]["session"]["session_id"]

            # Seed an open/unpaid POS order attached to PC05's active session via mock menu_repo
            menu_repo = app.state.runtime.services.sessions._menu_repo
            assert menu_repo is not None
            from types import SimpleNamespace
            from datetime import datetime, timezone

            fake_order = SimpleNamespace(
                id=9901,
                code="ORD-TEST-01",
                status=SimpleNamespace(value="NEW"),
                total_amount=45000,
                created_at=datetime.now(timezone.utc),
            )
            menu_repo.orders[9901] = fake_order
            menu_repo.order_sessions[9901] = session_id

            preview = await client.get(
                f"/api/v1/machines/{pc05['machine_id']}/checkout-preview",
                headers=headers,
            )
            assert preview.status_code == 200
            p = preview.json()
            assert p["can_checkout"] is False
            assert p["unsettled_pos_total"] == 45000
            assert len(p["unsettled_pos_orders"]) == 1

            blocked = await client.post(
                f"/api/v1/machines/{pc05['machine_id']}/checkout",
                json={"settlement_amount": 0, "method": None},
                headers=headers,
            )
            assert blocked.status_code == 409

            # Mark POS order PAID -> checkout now unblocked!
            fake_order.status = SimpleNamespace(value="PAID")
            preview2 = await client.get(
                f"/api/v1/machines/{pc05['machine_id']}/checkout-preview",
                headers=headers,
            )
            assert preview2.json()["can_checkout"] is True

    _run(scenario())


def test_maker_checker_invoice_refund_enforces_sod_and_credits_wallet() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            staff_headers = await _bearer(client, "nhanvien01")
            mgr_headers = await _bearer(client, "quanly01")

            invoices = (await client.get("/api/v1/invoices", headers=mgr_headers)).json()
            paid = next(inv for inv in invoices if inv["status"] == "PAID" and inv["usage_cost"] > 0)

            customers_before = {
                c["customer_id"]: c
                for c in (await client.get("/api/v1/customers", headers=mgr_headers)).json()
            }
            bal_before = customers_before[paid["customer_id"]]["balance"]

            # 1. Manager creates a refund request, then tries to SELF-APPROVE -> MUST BE BLOCKED (403 SoD!)
            mgr_req = await client.post(
                f"/api/v1/invoices/{paid['invoice_id']}/refunds",
                json={"amount": paid["usage_cost"], "refund_method": "WALLET", "reason": "Khách bị mất mạng giữa phiên"},
                headers=mgr_headers,
            )
            assert mgr_req.status_code == 201, mgr_req.text
            r1 = mgr_req.json()
            self_approve = await client.post(
                f"/api/v1/refunds/{r1['refund_id']}/decide",
                json={"approve": True, "decision_note": "Tự duyệt"},
                headers=mgr_headers,
            )
            assert self_approve.status_code == 403

            # Reject r1 via Director so we can test Maker=Staff -> Checker=Manager full approval
            dir_headers = await _bearer(client, "giamdoc01")
            rej = await client.post(
                f"/api/v1/refunds/{r1['refund_id']}/decide",
                json={"approve": False, "decision_note": "Đề nghị quầy lập lại"},
                headers=dir_headers,
            )
            assert rej.status_code == 200 and rej.json()["status"] == "REJECTED"

            # 2. Staff (Maker) submits refund -> Manager (Checker) approves -> VOID + Wallet credited!
            staff_req = await client.post(
                f"/api/v1/invoices/{paid['invoice_id']}/refunds",
                json={"amount": paid["usage_cost"], "refund_method": "WALLET", "reason": "Sự cố mất điện máy trạm"},
                headers=staff_headers,
            )
            assert staff_req.status_code == 201, staff_req.text
            r2 = staff_req.json()

            approved = await client.post(
                f"/api/v1/refunds/{r2['refund_id']}/decide",
                json={"approve": True, "decision_note": "Đã xác minh camera quầy"},
                headers=mgr_headers,
            )
            assert approved.status_code == 200, approved.text
            body = approved.json()
            assert body["status"] == "APPROVED"
            assert body["refund_transaction_id"] is not None

            # Invoice is now VOID and wallet balance increased by exact refund amount
            inv_after = (await client.get(f"/api/v1/invoices/{paid['invoice_id']}", headers=mgr_headers)).json()
            assert inv_after["invoice"]["status"] == "VOID"

            customers_after = {
                c["customer_id"]: c
                for c in (await client.get("/api/v1/customers", headers=mgr_headers)).json()
            }
            assert customers_after[paid["customer_id"]]["balance"] == bal_before + paid["usage_cost"]

    _run(scenario())

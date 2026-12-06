"""unit & API tests: POS F&B, KDS Kanban real-time SSE, Menu Catalog, Promotions, Reversals, Vouchers & Customer Gaming Portal."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import httpx

from cyberhub_manager.presentation.api.app import create_api_app

TEST_SECRET = "cyberhub-pos-portal-test-secret-key-32-characters!"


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


async def _bearer(
    client: httpx.AsyncClient, username: str, kind: str = "staff"
) -> dict[str, str]:
    res = await client.post(
        "/api/v1/auth/login",
        json={
            "username": username,
            "password": "demo123",
            "kind": kind,
            "client_type": "MOBILE",
        },
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_customer_order_to_kds_lifecycle_and_dual_sse_fanout() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            cust_headers = await _bearer(client, "hoangvanem", kind="customer")
            kitchen_headers = await _bearer(client, "bep01", kind="staff")
            staff_headers = await _bearer(client, "nhanvien01", kind="staff")

            # 1. Customer seated at PC05 reads dashboard (with active_sessions) & menu
            dash_res = await client.get("/api/v1/portal/dashboard?days=30", headers=cust_headers)
            assert dash_res.status_code == 200, dash_res.text
            assert len(dash_res.json()["active_sessions"]) == 1
            assert dash_res.json()["active_sessions"][0]["machine_code"] == "PC05"

            menu_res = await client.get("/api/v1/portal/menu", headers=cust_headers)
            assert menu_res.status_code == 200, menu_res.text
            menu = menu_res.json()
            assert menu["can_order"] is True
            assert menu["session"]["machine_code"] == "PC05"
            first_item = menu["pages"][0]["categories"][0]["items"][0]

            # 2. Customer places order -> broadcasts SSE to BOTH store:1 and customer channel
            order_res = await client.post(
                "/api/v1/portal/orders",
                json={"lines": [{"item_id": first_item["id"], "quantity": 2}], "note": "Ít cay"},
                headers=cust_headers,
            )
            assert order_res.status_code == 201, order_res.text
            order = order_res.json()
            assert order["status"] == "NEW"
            assert order["machine_code"] == "PC05"
            assert order["note"] == "Ít cay"
            assert order["total_amount"] == first_item["price"] * 2

            broker = app.state.runtime.broker
            store_events = list(broker._history.get("store:1", ()))
            cust_events = list(broker._history.get(f"customer:{order['account_id']}", ()))
            assert any(e.event == "pos.order_created" and e.payload["order_code"] == order["code"] for e in store_events)
            assert any(e.event == "pos.order_created" and e.payload["order_code"] == order["code"] for e in cust_events)

            # 3. Kitchen sees order on KDS, advances NEW -> PREPARING -> SERVED, but CANNOT collect payment
            kds_list = await client.get("/api/v1/pos/orders?status=NEW", headers=kitchen_headers)
            assert kds_list.status_code == 200
            assert any(o["id"] == order["id"] for o in kds_list.json())

            prep = await client.post(
                f"/api/v1/pos/orders/{order['id']}/status",
                json={"status": "PREPARING"},
                headers=kitchen_headers,
            )
            assert prep.status_code == 200, prep.text
            assert prep.json()["status"] == "PREPARING"

            served = await client.post(
                f"/api/v1/pos/orders/{order['id']}/status",
                json={"status": "SERVED"},
                headers=kitchen_headers,
            )
            assert served.status_code == 200, served.text
            assert served.json()["status"] == "SERVED"

            kitchen_pay = await client.post(
                f"/api/v1/pos/orders/{order['id']}/pay",
                json={"method": "CASH"},
                headers=kitchen_headers,
            )
            assert kitchen_pay.status_code == 403

            # 4. Counter staff collects payment -> PAID + customer SSE + notifications
            paid = await client.post(
                f"/api/v1/pos/orders/{order['id']}/pay",
                json={"method": "CASH"},
                headers=staff_headers,
            )
            assert paid.status_code == 200, paid.text
            assert paid.json()["status"] == "PAID"
            assert paid.json()["payment_method"] == "CASH"

            cust_events_after = list(broker._history.get(f"customer:{order['account_id']}", ()))
            assert any(e.event == "pos.order_updated" and e.payload["status"] == "SERVED" for e in cust_events_after)
            assert any(e.event == "pos.order_paid" and e.payload["order_code"] == order["code"] for e in cust_events_after)

            notifs_res = await client.get("/api/v1/portal/notifications", headers=cust_headers)
            assert notifs_res.status_code == 200
            notifs = notifs_res.json()
            assert notifs["unread"] >= 1
            unread_keys = [n["key"] for n in notifs["items"] if not n["read"]][:2]
            mark = await client.post(
                "/api/v1/portal/notifications/read",
                json={"keys": unread_keys},
                headers=cust_headers,
            )
            assert mark.status_code == 200
            assert mark.json()["marked"] == len(unread_keys)

    _run(scenario())


def test_pos_menu_catalog_promotions_and_maker_checker_reversal() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            mgr_headers = await _bearer(client, "quanly01", kind="staff")
            staff_headers = await _bearer(client, "nhanvien01", kind="staff")
            cust_headers = await _bearer(client, "hoangvanem", kind="customer")

            # Manager creates category + item + edits price -> audit history tracked
            cat_res = await client.post(
                "/api/v1/pos/categories",
                json={"page": "FOOD", "name": "Combo Esport", "sort_order": 99, "is_active": True},
                headers=mgr_headers,
            )
            assert cat_res.status_code == 201, cat_res.text
            cat_id = cat_res.json()["id"]

            item_res = await client.post(
                "/api/v1/pos/items",
                json={
                    "category_id": cat_id,
                    "name": "Combo Leo Rank",
                    "description": "Mì bò + trứng + nước tăng lực",
                    "price": 45000,
                    "sort_order": 10,
                    "is_visible": True,
                    "is_available": True,
                },
                headers=mgr_headers,
            )
            assert item_res.status_code == 201, item_res.text
            item_id = item_res.json()["id"]

            # Staff cannot create items (403), but CAN toggle availability
            denied = await client.post(
                "/api/v1/pos/items",
                json={"category_id": cat_id, "name": "Blocked", "price": 15000},
                headers=staff_headers,
            )
            assert denied.status_code == 403

            toggled = await client.post(
                f"/api/v1/pos/items/{item_id}/availability",
                json={"available": False},
                headers=staff_headers,
            )
            assert toggled.status_code == 200
            assert toggled.json()["is_available"] is False

            toggled_back = await client.post(
                f"/api/v1/pos/items/{item_id}/availability",
                json={"available": True},
                headers=staff_headers,
            )
            assert toggled_back.json()["is_available"] is True

            hist = await client.get(f"/api/v1/pos/items/{item_id}/history", headers=mgr_headers)
            assert hist.status_code == 200
            assert len(hist.json()) >= 3

            # Manager saves POS promotion
            now = datetime.now(timezone.utc)
            promo_res = await client.post(
                "/api/v1/pos/promotions",
                json={
                    "code": "PLAT_15",
                    "kind": "TIER_PERCENT",
                    "value": 15,
                    "minimum_tier": "PLATINUM",
                    "starts_at": (now - timedelta(hours=1)).isoformat(),
                    "ends_at": (now + timedelta(days=30)).isoformat(),
                    "is_active": True,
                },
                headers=mgr_headers,
            )
            assert promo_res.status_code == 200, promo_res.text
            assert promo_res.json()["code"] == "PLAT_15"

            # Place -> Serve -> Pay order, then test Maker-Checker POS Reversal
            order = (
                await client.post(
                    "/api/v1/portal/orders",
                    json={"lines": [{"item_id": item_id, "quantity": 1}], "note": ""},
                    headers=cust_headers,
                )
            ).json()
            await client.post(
                f"/api/v1/pos/orders/{order['id']}/status",
                json={"status": "SERVED"},
                headers=staff_headers,
            )
            await client.post(
                f"/api/v1/pos/orders/{order['id']}/pay",
                json={"method": "CASH"},
                headers=staff_headers,
            )

            # Manager requests reversal -> CANNOT self-approve (SoD)!
            rev_req = await client.post(
                f"/api/v1/pos/orders/{order['id']}/reversals",
                json={"reason": "Món làm nhầm vị khách yêu cầu", "disposition": "WASTE"},
                headers=mgr_headers,
            )
            assert rev_req.status_code == 201, rev_req.text

            self_approve = await client.post(
                f"/api/v1/pos/orders/{order['id']}/reversals/decide",
                json={"approve": True, "refund_confirmed": True, "refund_method": "CASH"},
                headers=mgr_headers,
            )
            assert self_approve.status_code == 403

            # Create a second order requested by staff and approved by manager
            order2 = (
                await client.post(
                    "/api/v1/portal/orders",
                    json={"lines": [{"item_id": item_id, "quantity": 1}], "note": ""},
                    headers=cust_headers,
                )
            ).json()
            await client.post(
                f"/api/v1/pos/orders/{order2['id']}/status",
                json={"status": "SERVED"},
                headers=staff_headers,
            )
            await client.post(
                f"/api/v1/pos/orders/{order2['id']}/pay",
                json={"method": "CASH"},
                headers=staff_headers,
            )
            rev2 = await client.post(
                f"/api/v1/pos/orders/{order2['id']}/reversals",
                json={"reason": "Khách báo đổi ý trả nguyên seal", "disposition": "RESTOCK"},
                headers=staff_headers,
            )
            assert rev2.status_code == 201

            approved = await client.post(
                f"/api/v1/pos/orders/{order2['id']}/reversals/decide",
                json={"approve": True, "refund_confirmed": True, "refund_method": "CASH"},
                headers=mgr_headers,
            )
            assert approved.status_code == 200, approved.text
            assert approved.json()["status"] == "APPROVED"
            assert approved.json()["refund_amount"] == 45000

    _run(scenario())


def test_portal_game_ads_vouchers_counter_redeem_and_password_rotation() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            an_headers = await _bearer(client, "nguyenvanan", kind="customer")
            staff_headers = await _bearer(client, "nhanvien01", kind="staff")

            # Dashboard, room availability, analytics, history, member, promotion quote
            dash = await client.get("/api/v1/portal/dashboard?days=30", headers=an_headers)
            assert dash.status_code == 200, dash.text
            store_id = dash.json()["store_id"]

            avail = await client.get(f"/api/v1/portal/availability?store_id={store_id}", headers=an_headers)
            assert avail.status_code == 200
            assert len(avail.json()["rooms"]) >= 1

            usage = await client.get("/api/v1/portal/usage-analysis?days=30", headers=an_headers)
            assert usage.status_code == 200
            assert usage.json()["days"] == 30

            hist = await client.get("/api/v1/portal/history?kind=transactions", headers=an_headers)
            assert hist.status_code == 200

            member = await client.get("/api/v1/portal/member", headers=an_headers)
            assert member.status_code == 200
            assert member.json()["tier"] in ("BRONZE", "SILVER", "GOLD", "PLATINUM")

            quote = await client.post(
                "/api/v1/portal/promotion-quote",
                json={"store_id": store_id, "amount": 100000},
                headers=an_headers,
            )
            assert quote.status_code == 200
            assert quote.json()["amount"] == 100000

            # Lucky Wheel spin (CSPRNG) + active Bubble Blast / Candy Match catalog + Leaderboard
            game = await client.get("/api/v1/portal/game", headers=an_headers)
            assert game.status_code == 200
            by_code = {entry["code"]: entry for entry in game.json()["catalog"]}
            assert by_code["bubble"]["active"] is True
            assert by_code["candy"]["active"] is True
            spins_before = game.json()["spins_left"]
            assert spins_before >= 1

            spin = await client.post("/api/v1/portal/game/spin", headers=an_headers)
            assert spin.status_code == 200, spin.text
            assert spin.json()["spins_left"] == spins_before - 1

            lb_week = await client.get("/api/v1/portal/game/leaderboard?period=week", headers=an_headers)
            assert lb_week.status_code == 200, lb_week.text
            lb_body = lb_week.json()
            assert lb_body["period"] == "week"
            assert len(lb_body["items"]) >= 3
            assert lb_body["me"]["username"] == "nguyenvanan"
            assert lb_body["me"]["sessions"] >= 1
            lb_all = await client.get("/api/v1/portal/game/leaderboard?period=all", headers=an_headers)
            assert lb_all.status_code == 200
            assert lb_all.json()["period"] == "all"

            # Rewarded Ads anti-cheat: start works, immediate complete rejected (TOO_EARLY)
            ads_status = await client.get("/api/v1/portal/ads", headers=an_headers)
            assert ads_status.status_code == 200
            ad_start = await client.post("/api/v1/portal/ads/start", headers=an_headers)
            assert ad_start.status_code == 200, ad_start.text
            too_early = await client.post(
                "/api/v1/portal/ads/complete",
                json={"token": ad_start.json()["token"]},
                headers=an_headers,
            )
            assert too_early.status_code == 409

            # Customer vouchers & staff counter redemption
            vouchers = await client.get("/api/v1/portal/vouchers", headers=an_headers)
            assert vouchers.status_code == 200
            active_playtime = next(
                v for v in vouchers.json()["items"] if v["state"] == "ACTIVE" and v["reward_type"] == "PLAYTIME_CREDIT"
            )
            lookup = await client.get(
                f"/api/v1/pos/vouchers/lookup?code={active_playtime['code']}",
                headers=staff_headers,
            )
            assert lookup.status_code == 200
            assert lookup.json()["applies_here"] is True

            redeem = await client.post(
                "/api/v1/pos/vouchers/redeem",
                json={"code": active_playtime["code"], "customer_id": active_playtime["customer_id"]},
                headers=staff_headers,
            )
            assert redeem.status_code == 200, redeem.text
            assert redeem.json()["bonus_credited"] == active_playtime["value"]

            # Profile update & Password rotation (immediately revokes old JWT)
            prof = await client.patch(
                "/api/v1/portal/profile",
                json={"full_name": "Nguyễn Văn An Pro", "phone": "0901000001", "current_password": "demo123"},
                headers=an_headers,
            )
            assert prof.status_code == 200
            assert prof.json()["full_name"] == "Nguyễn Văn An Pro"

            pw_res = await client.post(
                "/api/v1/portal/password",
                json={"current_password": "demo123", "new_password": "newpass123", "confirmation": "newpass123"},
                headers=an_headers,
            )
            assert pw_res.status_code == 200, pw_res.text
            new_token = pw_res.json()["access_token"]
            assert new_token

            # Old token is revoked via auth_version bump!
            stale = await client.get("/api/v1/portal/profile", headers=an_headers)
            assert stale.status_code == 401

            fresh = await client.get(
                "/api/v1/portal/profile", headers={"Authorization": f"Bearer {new_token}"}
            )
            assert fresh.status_code == 200

    _run(scenario())


def test_kitchen_can_toggle_sold_out_and_blocks_customer_portal_order() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            kitchen_headers = await _bearer(client, "bep01", kind="staff")
            inv_headers = await _bearer(client, "thukho01", kind="staff")
            cust_headers = await _bearer(client, "hoangvanem", kind="customer")

            # 1) KITCHEN sees can_set_availability=True on /api/v1/pos/menu
            menu_res = await client.get("/api/v1/pos/menu", headers=kitchen_headers)
            assert menu_res.status_code == 200, menu_res.text
            menu_body = menu_res.json()
            assert menu_body["can_set_availability"] is True
            assert menu_body["can_manage"] is False
            assert menu_body["can_collect_payment"] is False

            target = next(it for it in menu_body["items"] if it["is_available"])

            # 2) KITCHEN pauses the dish due to out-of-stock ingredient -> 200 & is_available=False
            pause = await client.post(
                f"/api/v1/pos/items/{target['id']}/availability",
                json={"available": False},
                headers=kitchen_headers,
            )
            assert pause.status_code == 200, pause.text
            assert pause.json()["is_available"] is False

            # 3) Customer Portal immediately blocks ordering the paused dish (409 Conflict)
            order_blocked = await client.post(
                "/api/v1/portal/orders",
                json={"lines": [{"item_id": target["id"], "quantity": 1}], "note": ""},
                headers=cust_headers,
            )
            assert order_blocked.status_code == 409, order_blocked.text

            # 4) KITCHEN restores the dish once ingredients are restocked -> 200 & is_available=True
            restore = await client.post(
                f"/api/v1/pos/items/{target['id']}/availability",
                json={"available": True},
                headers=kitchen_headers,
            )
            assert restore.status_code == 200, restore.text
            assert restore.json()["is_available"] is True

            # 5) KITCHEN still cannot edit price (403) and INVENTORY still cannot toggle availability (403)
            edit_denied = await client.patch(
                f"/api/v1/pos/items/{target['id']}",
                json={
                    "category_id": target["category_id"],
                    "name": target["name"],
                    "description": target["description"],
                    "price": 1000,
                    "sort_order": target["sort_order"],
                    "is_visible": True,
                    "is_available": True,
                },
                headers=kitchen_headers,
            )
            assert edit_denied.status_code == 403

            inv_denied = await client.post(
                f"/api/v1/pos/items/{target['id']}/availability",
                json={"available": False},
                headers=inv_headers,
            )
            assert inv_denied.status_code == 403

    _run(scenario())

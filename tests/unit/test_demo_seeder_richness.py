"""Smoke tests verifying the enriched Demo Mode dataset covers every CyberHub v2 module."""

from __future__ import annotations

import asyncio

import httpx

from cyberhub_manager.presentation.api.app import create_api_app

TEST_SECRET = "cyberhub-demo-seeder-richness-secret-32-chars!"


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
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_rich_demo_workspace_populates_every_module() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            mgr = await _login(client, "quanly01")
            mgr2 = await _login(client, "quanly02")
            admin = await _login(client, "admin01")
            inv = await _login(client, "thukho01")
            vip_gamer = await _login(client, "vuminhduc", kind="customer")

            # 1. Floor ops: 20 machines on Store 1 (7 active sessions), 10 machines on Store 2
            m1 = (await client.get("/api/v1/machines", headers=mgr)).json()
            assert m1["counts"]["total"] == 20
            assert m1["counts"]["in_use"] == 7
            assert len(m1["items"]) == 20

            m2 = (await client.get("/api/v1/machines", headers=mgr2)).json()
            assert m2["counts"]["total"] == 10
            assert m2["counts"]["maintenance"] == 1

            # 2. Customers & multi-tier loyalty + 21-day invoices / revenue / forecasting
            custs = (await client.get("/api/v1/customers", headers=mgr)).json()
            assert len(custs) >= 12
            invoices = (await client.get("/api/v1/invoices", headers=mgr)).json()
            assert len(invoices) >= 28
            rev = (await client.get("/api/v1/revenue", headers=mgr)).json()
            assert rev["machine_revenue"] > 0 and rev["menu_revenue"] > 0
            fc = (await client.get("/api/v1/forecasting?days=7", headers=mgr)).json()
            assert len(fc["predictions"]) == 7

            # 3. POS KDS orders across all states + Maker-Checker reversal
            orders = (await client.get("/api/v1/pos/orders", headers=mgr)).json()
            statuses = {o["status"] for o in orders}
            assert {"NEW", "PREPARING", "SERVED", "PAID", "CANCELLED"} <= statuses
            revs = (await client.get("/api/v1/pos/reversals?status=PENDING", headers=mgr)).json()
            assert len(revs) >= 1

            # 4. Maker-Checker Invoice Refunds (PENDING + APPROVED)
            refunds = (await client.get("/api/v1/refunds", headers=mgr)).json()
            assert {"PENDING", "APPROVED"} <= {r["status"] for r in refunds}

            # 5. Back-office: Promotions, Cash Shifts, Low-Stock Inventory + Pending Count, Maintenance, HR Profiles
            promos = (await client.get("/api/v1/backoffice/promotions", headers=mgr)).json()
            assert {"NAP100K", "NAP300K", "VIP500K"} <= {p["code"] for p in promos}
            shifts = (await client.get("/api/v1/backoffice/shifts", headers=mgr)).json()
            shift_rows = shifts["shifts"] if isinstance(shifts, dict) else shifts
            assert len(shift_rows) >= 2
            assert any(s["status"] == "PENDING_REVIEW" for s in shift_rows)

            inv_ov = (await client.get("/api/v1/backoffice/inventory", headers=inv)).json()
            assert any(i["available"] < i["reorder_point"] for i in inv_ov["ingredients"])
            assert len(inv_ov["counts"]) >= 1

            maint_ov = (await client.get("/api/v1/backoffice/maintenance", headers=mgr)).json()
            assert len(maint_ov["incidents"]) >= 4
            assert {"REPORTED", "IN_PROGRESS", "VERIFIED"} <= {
                i["status"] for i in maint_ov["incidents"]
            }

            profiles = (await client.get("/api/v1/backoffice/employee-profiles", headers=admin)).json()
            assert sum(1 for p in profiles if p["employee_id"] is None) >= 2

            # 6. Game Leaderboard (Top 8), Vouchers & VietQR History
            vouchers = (await client.get("/api/v1/portal/vouchers", headers=vip_gamer)).json()
            assert len(vouchers["items"]) >= 2
            lb_res = await client.get("/api/v1/portal/game/leaderboard?period=week", headers=vip_gamer)
            assert lb_res.status_code == 200, lb_res.text
            assert len(lb_res.json()["items"]) >= 8

            intents = (await client.get("/api/v1/payments/intents", headers=mgr)).json()
            assert {"PAID", "UNDERPAID"} <= {i["status"] for i in intents}

    asyncio.run(scenario())

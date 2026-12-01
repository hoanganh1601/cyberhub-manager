"""unit & API tests: Customer CRUD & Lock, Invoice CSV/HTML Export, Combined Revenue & ML Forecasting."""

from __future__ import annotations

import asyncio

import httpx

from cyberhub_manager.presentation.api.app import create_api_app

TEST_SECRET = "cyberhub-revenue-analytics-test-secret-32-chars!!"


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


def test_customer_crud_lock_unlock_and_permissions() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            staff = await _bearer(client, "nhanvien01")
            mgr = await _bearer(client, "quanly01")

            # Staff can create & update customers
            created = await client.post(
                "/api/v1/customers",
                json={
                    "full_name": "Trần Minh Quang",
                    "phone": "0988776655",
                    "username": "quangtm99",
                    "password": "password123",
                },
                headers=staff,
            )
            assert created.status_code == 201, created.text
            c = created.json()
            assert c["full_name"] == "Trần Minh Quang"
            assert c["customer_status"] == "ACTIVE"

            updated = await client.patch(
                f"/api/v1/customers/{c['customer_id']}",
                json={"full_name": "Trần Minh Quang Pro", "phone": "0988776654"},
                headers=staff,
            )
            assert updated.status_code == 200
            assert updated.json()["full_name"] == "Trần Minh Quang Pro"

            # Staff CANNOT lock customer (requires LOCK_CUSTOMERS -> Manager)
            denied = await client.post(
                f"/api/v1/customers/{c['customer_id']}/status",
                json={"status": "INACTIVE"},
                headers=staff,
            )
            assert denied.status_code == 403

            # Manager CAN lock & unlock customer
            locked = await client.post(
                f"/api/v1/customers/{c['customer_id']}/status",
                json={"status": "INACTIVE"},
                headers=mgr,
            )
            assert locked.status_code == 200
            assert locked.json()["customer_status"] == "INACTIVE"
            assert locked.json()["account_status"] == "LOCKED"

            unlocked = await client.post(
                f"/api/v1/customers/{c['customer_id']}/status",
                json={"status": "ACTIVE"},
                headers=mgr,
            )
            assert unlocked.status_code == 200
            assert unlocked.json()["account_status"] == "ACTIVE"

    _run(scenario())


def test_invoice_html_and_csv_exports() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            mgr = await _bearer(client, "quanly01")
            invoices = (await client.get("/api/v1/invoices", headers=mgr)).json()
            assert len(invoices) > 0
            inv = invoices[0]

            html_resp = await client.get(
                f"/api/v1/invoices/{inv['invoice_id']}/export?format=html",
                headers=mgr,
            )
            assert html_resp.status_code == 200
            assert "text/html" in html_resp.headers["content-type"]
            csp = html_resp.headers.get("content-security-policy", "")
            assert "style-src 'unsafe-inline'" in csp
            assert "script-src 'none'" in csp
            assert inv["invoice_code"] in html_resp.text
            assert "CYBER" in html_resp.text
            assert "<svg" in html_resp.text
            assert "Barcode" in html_resp.text
            assert "<script" not in html_resp.text.lower()

            csv_resp = await client.get(
                f"/api/v1/invoices/{inv['invoice_id']}/export?format=csv",
                headers=mgr,
            )
            assert csv_resp.status_code == 200
            assert "text/csv" in csv_resp.headers["content-type"]
            assert inv["invoice_code"] in csv_resp.text

            bulk_csv = await client.get("/api/v1/invoices/export-csv", headers=mgr)
            assert bulk_csv.status_code == 200
            assert "invoice_code,store_name,customer_name" in bulk_csv.text

    _run(scenario())


def test_combined_revenue_and_ml_forecasting_endpoints() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            mgr = await _bearer(client, "quanly01")
            staff = await _bearer(client, "nhanvien01")

            # Staff cannot view revenue or forecasting
            assert (await client.get("/api/v1/revenue", headers=staff)).status_code == 403
            assert (await client.get("/api/v1/forecasting?days=7", headers=staff)).status_code == 403

            # Manager gets rich combined revenue analytics
            rev = await client.get("/api/v1/revenue", headers=mgr)
            assert rev.status_code == 200, rev.text
            rdata = rev.json()
            assert rdata["total_revenue"] == rdata["machine_revenue"] + rdata["menu_revenue"]
            assert isinstance(rdata["days"], list)
            assert isinstance(rdata["top_machines"], list)
            assert isinstance(rdata["peak_hours"], list)

            # Forecasting 7 and 30 days
            f7 = await client.get("/api/v1/forecasting?days=7", headers=mgr)
            assert f7.status_code == 200, f7.text
            d7 = f7.json()
            assert d7["horizon_days"] == 7
            assert len(d7["predictions"]) == 7
            assert len(d7["room_types"]) == 4
            assert d7["planning"]["suggested_extra_staff"] >= 1

            f30 = await client.get("/api/v1/forecasting?days=30", headers=mgr)
            assert f30.status_code == 200
            assert len(f30.json()["predictions"]) == 30

            # Invalid horizon rejected (422)
            bad = await client.get("/api/v1/forecasting?days=15", headers=mgr)
            assert bad.status_code == 422

    _run(scenario())

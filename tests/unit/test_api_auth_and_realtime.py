"""Unit & contract tests for CyberHub v2 FastAPI core, Dual Auth, Refresh Rotation, Rate Limit, and SSE."""

from __future__ import annotations

import asyncio

import httpx

from cyberhub_manager.presentation.api.app import create_api_app

TEST_SECRET = "cyberhub-v2-test-signing-secret-at-least-32-chars!"


def _make_app(**overrides):
    return create_api_app(
        {
            "mode": "demo",
            "jwt_secret": TEST_SECRET,
            "rate_limit_enabled": overrides.pop("rate_limit_enabled", False),
            **overrides,
        }
    )


def _run(coro):
    return asyncio.run(coro)


def test_health_and_openapi_schema_contract() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            live = await client.get("/healthz/live")
            assert live.status_code == 200
            assert live.json()["status"] == "ok"
            assert live.headers["X-Content-Type-Options"] == "nosniff"
            assert live.headers["X-Frame-Options"] == "DENY"
            assert live.headers["X-Request-ID"]

            ready = await client.get("/healthz/ready")
            assert ready.status_code == 200
            assert ready.json()["database_ok"] is True

            schema = await client.get("/api/v1/openapi.json")
            assert schema.status_code == 200
            doc = schema.json()
            assert doc["openapi"].startswith("3.")
            for required_path in (
                "/api/v1/auth/login",
                "/api/v1/auth/refresh",
                "/api/v1/machines",
                "/api/v1/events/stream",
            ):
                assert required_path in doc["paths"]

    _run(scenario())


def test_web_cookie_login_csrf_protection_and_machine_mutation_emits_sse() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={"username": "quanly01", "password": "demo123", "kind": "staff", "client_type": "WEB"},
            )
            assert login.status_code == 200
            body = login.json()
            assert body["actor"]["username"] == "quanly01"
            # Raw tokens are NEVER leaked to JS for WEB logins (HttpOnly cookies only)
            assert body["access_token"] is None
            assert body["refresh_token"] is None
            csrf = body["csrf_token"]
            assert csrf

            # GET succeeds with HttpOnly cookie
            machines = await client.get("/api/v1/machines")
            assert machines.status_code == 200
            data = machines.json()
            assert data["counts"]["total"] == 20
            pc02 = next(m for m in data["items"] if m["machine_code"] == "PC02")
            assert pc02["status"] == "IN_USE"

            # POST without X-CSRF-Token must be blocked (403)
            blocked = await client.post(f"/api/v1/machines/{pc02['machine_id']}/cancel")
            assert blocked.status_code == 403
            assert blocked.json()["error"]["code"] == "PERMISSION_DENIED"

            # POST with valid X-CSRF-Token succeeds and emits SSE event to store broker
            ok = await client.post(
                f"/api/v1/machines/{pc02['machine_id']}/cancel",
                headers={"X-CSRF-Token": csrf},
            )
            assert ok.status_code == 200
            assert ok.json()["status"] == "CANCELLED"

            broker = app.state.runtime.broker
            history = list(broker._history.get(f"store:{body['actor']['store_id']}", ()))
            assert any(
                evt.event == "session.cancelled" and evt.payload["machine_code"] == "PC02"
                for evt in history
            )

    _run(scenario())


def test_mobile_bearer_jwt_rotation_and_reuse_detection_revokes_family() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={
                    "username": "quanly01",
                    "password": "demo123",
                    "kind": "staff",
                    "client_type": "MOBILE",
                    "device_label": "iPhone 16 Pro",
                },
            )
            assert login.status_code == 200
            body = login.json()
            access1 = body["access_token"]
            refresh1 = body["refresh_token"]
            assert access1 and refresh1

            # Mobile Bearer token works on GET and POST without CSRF cookies
            headers = {"Authorization": f"Bearer {access1}"}
            machines = await client.get("/api/v1/machines", headers=headers)
            assert machines.status_code == 200
            pc01 = next(m for m in machines.json()["items"] if m["machine_code"] == "PC01")
            maint = await client.post(
                f"/api/v1/machines/{pc01['machine_id']}/maintenance",
                json={"enabled": True},
                headers=headers,
            )
            assert maint.status_code == 200
            assert maint.json()["status"] == "MAINTENANCE"

            # Rotate refresh1 -> refresh2
            refreshed = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh1})
            assert refreshed.status_code == 200
            refresh2 = refreshed.json()["refresh_token"]
            assert refresh2 and refresh2 != refresh1

            # Replaying old refresh1 MUST fail AND revoke entire token family (invalidating refresh2 too!)
            replay = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh1})
            assert replay.status_code == 401

            after_revoke = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh2})
            assert after_revoke.status_code == 401

    _run(scenario())


def test_customer_dual_auth_login_dashboard_and_refresh() -> None:
    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={
                    "username": "nguyenvanan",
                    "password": "demo123",
                    "kind": "customer",
                    "client_type": "MOBILE",
                },
            )
            assert login.status_code == 200
            body = login.json()
            assert body["customer"]["username"] == "nguyenvanan"
            assert body["customer"]["customer_id"] > 0
            access = body["access_token"]
            refresh1 = body["refresh_token"]

            dash = await client.get(
                "/api/v1/portal/dashboard",
                headers={"Authorization": f"Bearer {access}"},
            )
            assert dash.status_code == 200
            assert "wallet" in dash.json()

            refreshed = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh1})
            assert refreshed.status_code == 200
            assert refreshed.json()["customer"]["customer_id"] == body["customer"]["customer_id"]
            assert refreshed.json()["customer"]["username"] == "nguyenvanan"

    _run(scenario())


def test_rate_limiting_protects_login_and_register() -> None:
    app = _make_app(
        rate_limit_enabled=True,
        login_rate_limit_attempts=2,
        register_rate_limit_attempts=2,
    )

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            for _ in range(2):
                r = await client.post("/api/v1/auth/login", json={"username": "nobody", "password": "wrong"})
                assert r.status_code == 401
            limited = await client.post("/api/v1/auth/login", json={"username": "nobody", "password": "wrong"})
            assert limited.status_code == 429
            assert limited.json()["error"]["code"] == "RATE_LIMITED"
            assert "Retry-After" in limited.headers

            bad_reg = {
                "full_name": "Nguyen Van Test",
                "phone": "0912345678",
                "username": "testreg1",
                "password": "password123",
                "confirmation": "mismatch123",
            }
            assert (await client.post("/api/v1/auth/register", json=bad_reg)).status_code == 422
            assert (await client.post("/api/v1/auth/register", json=bad_reg)).status_code == 422
            reg_limited = await client.post("/api/v1/auth/register", json=bad_reg)
            assert reg_limited.status_code == 429

    _run(scenario())


def test_event_broker_replay_since_last_event_id() -> None:
    app = _make_app()
    broker = app.state.runtime.broker
    e1 = broker.publish("store:1", "machine.updated", {"machine_code": "PC01"})
    e2 = broker.publish("store:1", "session.opened", {"machine_code": "PC02"})

    async def collect():
        gen = broker.subscribe(("store:1",), last_event_id=e1.id, heartbeat_seconds=0.1)
        first = await gen.__anext__()
        await gen.aclose()
        return first

    replayed = _run(collect())
    assert replayed is not None
    assert replayed.id == e2.id
    assert replayed.event == "session.opened"

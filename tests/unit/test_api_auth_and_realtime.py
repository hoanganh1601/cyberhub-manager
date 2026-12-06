"""Unit & contract tests for CyberHub v2 FastAPI core, Dual Auth, Refresh Rotation, Rate Limit, and SSE."""

from __future__ import annotations

import asyncio
import json

import httpx
import pytest

from cyberhub_manager.domain.enums import Role
from cyberhub_manager.domain.policies import (
    SEPARATED_ADMIN_PERMISSIONS,
    permissions_for,
    reset_rbac_policy_override,
    set_rbac_policy_override,
)
from cyberhub_manager.presentation.api.app import create_api_app
from cyberhub_manager.presentation.api.config import load_api_settings
from cyberhub_manager.presentation.api.dependencies import AuthContext
from cyberhub_manager.presentation.api.routers.realtime_events import (
    event_stream,
    staff_can_receive_event,
    staff_has_realtime_scope,
)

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
            assert data["counts"]["total"] == 44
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


def test_sse_rbac_event_filtering_across_all_roles() -> None:
    """Server-side SSE filtering blocks cross-role event leaks for ADMIN, INVENTORY, KITCHEN, and DIRECTOR."""
    tok = set_rbac_policy_override("separated")
    try:
        admin_perms = permissions_for(Role.ADMIN)
        inv_perms = permissions_for(Role.INVENTORY)
        kitchen_perms = permissions_for(Role.KITCHEN)
        staff_perms = permissions_for(Role.STAFF)
        director_perms = permissions_for(Role.DIRECTOR)
    finally:
        reset_rbac_policy_override(tok)

    assert admin_perms == SEPARATED_ADMIN_PERMISSIONS
    assert staff_has_realtime_scope(admin_perms) is False
    assert staff_can_receive_event(admin_perms, "session.opened", {"machine_code": "PC01"}) is False
    assert staff_can_receive_event(admin_perms, "pos.order_created", {"order_code": "ORD-1"}) is False

    # INVENTORY: only maintenance incidents & inventory events, zero floor/wallet/POS chatter
    assert staff_has_realtime_scope(inv_perms) is True
    assert staff_can_receive_event(inv_perms, "machine.updated", {"incident_id": 7}) is True
    assert staff_can_receive_event(inv_perms, "machine.updated", {"incident_code": "BT-01"}) is True
    assert staff_can_receive_event(inv_perms, "machine.updated", {"machine_code": "PC01"}) is False
    assert staff_can_receive_event(inv_perms, "session.opened", {"machine_code": "PC01"}) is False
    assert staff_can_receive_event(inv_perms, "wallet.topped_up", {"amount": 50000}) is False
    assert staff_can_receive_event(inv_perms, "pos.order_created", {"order_code": "ORD-1"}) is False
    assert staff_can_receive_event(inv_perms, "pos.order_paid", {"order_code": "ORD-1"}) is False

    # KITCHEN: POS KDS + maintenance incidents, NO POS payment / floor / wallet / invoice events
    assert staff_can_receive_event(kitchen_perms, "pos.order_created", {"order_code": "ORD-1"}) is True
    assert staff_can_receive_event(kitchen_perms, "pos.order_updated", {"order_code": "ORD-1"}) is True
    assert staff_can_receive_event(kitchen_perms, "pos.menu_updated", {"item_id": 1}) is True
    assert staff_can_receive_event(kitchen_perms, "machine.updated", {"incident_id": 7}) is True
    assert staff_can_receive_event(kitchen_perms, "pos.order_paid", {"order_code": "ORD-1"}) is False
    assert staff_can_receive_event(kitchen_perms, "session.opened", {"machine_code": "PC01"}) is False
    assert staff_can_receive_event(kitchen_perms, "wallet.topped_up", {"amount": 50000}) is False

    # STAFF sees floor + POS + billing; DIRECTOR sees revenue/billing/wallet/POS paid but NOT kitchen bell orders
    assert staff_can_receive_event(staff_perms, "session.opened", {"machine_code": "PC01"}) is True
    assert staff_can_receive_event(staff_perms, "pos.order_created", {"order_code": "ORD-1"}) is True
    assert staff_can_receive_event(director_perms, "pos.order_paid", {"order_code": "ORD-1"}) is True
    assert staff_can_receive_event(director_perms, "pos.order_created", {"order_code": "ORD-1"}) is False
    # Unknown event fails closed for every role
    assert staff_can_receive_event(staff_perms, "internal.secret_debug", {}) is False

    # Live SSE StreamingResponse generator replay verification per role
    app = _make_app(sse_heartbeat_seconds=0.05)
    broker = app.state.runtime.broker
    anchor = broker.publish("store:1", "machine.updated", {"machine_code": "PC00"})
    broker.publish("store:1", "session.opened", {"machine_code": "PC02", "customer_name": "Demo"})
    broker.publish("store:1", "wallet.topped_up", {"amount": 100000})
    broker.publish("store:1", "pos.order_created", {"order_code": "POS-99", "machine_code": "PC05"})
    broker.publish("store:1", "pos.order_paid", {"order_code": "POS-99", "net_amount": 35000})
    broker.publish("store:1", "machine.updated", {"incident_id": 42, "machine_code": "PC08"})

    class _FakeRequest:
        def __init__(self) -> None:
            self.disconnected = False

        async def is_disconnected(self) -> bool:
            return self.disconnected

    async def read_sse_events(username: str, max_events: int) -> tuple[dict, list[str]]:
        actor = app.state.runtime.services.auth.login(username, "demo123")
        req = _FakeRequest()
        tok = set_rbac_policy_override("separated")
        try:
            resp = await event_stream(
                request=req,  # type: ignore[arg-type]
                last_event_id=anchor.id,
                auth=AuthContext(actor=actor, customer=None, auth_scheme="bearer", client_type="MOBILE"),
                runtime=app.state.runtime,
            )
        finally:
            reset_rbac_policy_override(tok)

        connected: dict = {}
        received: list[str] = []
        body_iter = resp.body_iterator
        try:
            async for raw_chunk in body_iter:
                chunk = raw_chunk.decode("utf-8") if isinstance(raw_chunk, bytes) else str(raw_chunk)
                if chunk.startswith(": ping"):
                    req.disconnected = True
                    break
                current_event = ""
                for line in chunk.splitlines():
                    if line.startswith("event: "):
                        current_event = line.removeprefix("event: ").strip()
                    elif line.startswith("data: "):
                        payload = json.loads(line.removeprefix("data: ").strip())
                        if current_event == "stream.connected":
                            connected = payload
                            if max_events == 0:
                                req.disconnected = True
                                return connected, received
                        else:
                            received.append(current_event)
                            if len(received) >= max_events:
                                req.disconnected = True
                                return connected, received
        finally:
            if hasattr(body_iter, "aclose"):
                await body_iter.aclose()
        return connected, received

    async def scenario():
        admin_conn, admin_evts = await read_sse_events("admin01", max_events=0)
        assert admin_conn["channels"] == []
        assert admin_conn["scoped"] is True
        assert admin_evts == []

        inv_conn, inv_evts = await read_sse_events("thukho01", max_events=5)
        assert inv_conn["channels"] == ["store:1"]
        assert inv_evts == ["machine.updated"]

        kitchen_conn, kitchen_evts = await read_sse_events("bep01", max_events=5)
        assert kitchen_conn["channels"] == ["store:1"]
        assert kitchen_evts == ["pos.order_created", "machine.updated"]

    _run(scenario())


def test_http_security_headers_and_production_config_hardening(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify CSP, Permissions-Policy, HSTS, hidden docs, and secure defaults in mysql mode."""
    for env_key in (
        "CYBERHUB_COOKIE_SECURE",
        "CYBERHUB_API_DOCS_ENABLED",
        "CYBERHUB_HSTS_ENABLED",
        "CYBERHUB_CSP_POLICY",
        "CYBERHUB_PII_ENCRYPTION_KEY",
    ):
        monkeypatch.delenv(env_key, raising=False)

    # 1) Production MySQL mode requires a dedicated CYBERHUB_PII_ENCRYPTION_KEY distinct from JWT secret
    with pytest.raises(RuntimeError, match="CYBERHUB_PII_ENCRYPTION_KEY"):
        load_api_settings({"mode": "mysql", "jwt_secret": TEST_SECRET})
    with pytest.raises(RuntimeError, match="distinct from CYBERHUB_JWT_SECRET"):
        load_api_settings({"mode": "mysql", "jwt_secret": TEST_SECRET, "pii_encryption_key": TEST_SECRET})

    prod_settings = load_api_settings(
        {
            "mode": "mysql",
            "jwt_secret": TEST_SECRET,
            "pii_encryption_key": "dedicated-pii-encryption-key-distinct-from-jwt-32chars",
        }
    )
    assert prod_settings.cookie_secure is True
    assert prod_settings.docs_enabled is False
    assert prod_settings.hsts_enabled is True
    assert "script-src 'self';" in prod_settings.spa_csp_policy
    assert "'unsafe-inline'" not in prod_settings.spa_csp_policy.split("script-src")[1].split(";")[0]

    # 2) App with docs disabled + HSTS enabled
    hardened_app = _make_app(docs_enabled=False, hsts_enabled=True, hsts_max_age=31536000)

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=hardened_app), base_url="http://testserver"
        ) as client:
            # OpenAPI / Swagger / ReDoc must return 404 when docs_enabled=False
            for doc_path in ("/api/v1/openapi.json", "/api/v1/docs", "/api/v1/redoc"):
                assert (await client.get(doc_path)).status_code == 404

            # Plain HTTP response gets strict API CSP + Permissions-Policy, but NO HSTS
            plain = await client.get("/healthz/live")
            assert plain.status_code == 200
            assert "default-src 'none'" in plain.headers["Content-Security-Policy"]
            assert "frame-ancestors 'none'" in plain.headers["Content-Security-Policy"]
            assert "camera=()" in plain.headers["Permissions-Policy"]
            assert "Strict-Transport-Security" not in plain.headers

            # HTTPS / X-Forwarded-Proto: https emits HSTS header
            proxied_https = await client.get("/healthz/live", headers={"X-Forwarded-Proto": "https"})
            assert proxied_https.status_code == 200
            assert proxied_https.headers["Strict-Transport-Security"] == "max-age=31536000; includeSubDomains"

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=hardened_app), base_url="https://testserver"
        ) as https_client:
            direct_https = await https_client.get("/healthz/live")
            assert direct_https.headers["Strict-Transport-Security"] == "max-age=31536000; includeSubDomains"

    _run(scenario())

"""Tests for NAPAS EMVCo VietQR engine, Payment Intents, Signed Bank Webhooks & RBAC SSE."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json

import httpx

from cyberhub_manager.domain.enums import Role
from cyberhub_manager.domain.policies import (
    permissions_for,
    reset_rbac_policy_override,
    set_rbac_policy_override,
)
from cyberhub_manager.domain.vietqr import (
    _ALIGNMENT_COORDS,
    _GF_EXP,
    _QR_M_SPECS,
    _gf_mul,
    _mask_condition,
    build_vietqr_payload,
    build_vietqr_svg_data,
    crc16_ccitt_false,
    encode_qr_matrix,
    extract_intent_code,
)
from cyberhub_manager.presentation.api.app import create_api_app
from cyberhub_manager.presentation.api.routers.realtime_events import staff_can_receive_event


def _run(coro):
    return asyncio.run(coro)


def _make_app(webhook_secret: str = "test-vietqr-secret-2026"):
    return create_api_app(
        {
            "mode": "demo",
            "jwt_secret": "test-jwt-secret-for-vietqr-suite-32chars-minimum",
            "rate_limit_enabled": False,
            "vietqr_webhook_secret": webhook_secret,
        }
    )


async def _login_bearer(client: httpx.AsyncClient, username: str, *, kind: str = "staff") -> dict[str, str]:
    resp = await client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": "demo123", "kind": kind, "client_type": "MOBILE"},
    )
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


def test_napas_emvco_vietqr_payload_crc16_and_qr_matrix() -> None:
    # Standard ISO CRC-16/CCITT-FALSE check vector
    assert crc16_ccitt_false(b"123456789") == 0x29B1

    payload, size, path_d = build_vietqr_svg_data(
        bank_bin="970422",
        account_number="0901888999",
        amount=100_000,
        transfer_content="CyberHub VQ8K2M9A Tiếng Việt",
    )
    assert payload.startswith("00020101021238")
    assert "A000000727" in payload
    assert "970422" in payload
    assert "0901888999" in payload
    assert "QRIBFTTA" in payload
    assert "5303704" in payload
    assert "5406100000" in payload
    assert "5802VN" in payload
    assert "CYBERHUB VQ8K2M9A TIENG VIET" in payload
    # Verify embedded trailing CRC-16 matches payload body
    expected_crc = f"{crc16_ccitt_false(payload[:-4].encode('ascii')):04X}"
    assert payload.endswith(f"6304{expected_crc}")

    # Verify QR matrix geometry & full ISO/IEC 18004 round-trip decoding (incl. Version 7+ alignments!)
    matrix = encode_qr_matrix(payload)
    assert size == len(matrix)
    assert (size - 17) % 4 == 0 and size >= 25
    assert matrix[0][0] is True and matrix[0][6] is True and matrix[6][0] is True
    assert matrix[size - 8][8] is True  # mandatory dark module
    assert path_d.startswith("M") and "h" in path_d and "v1" in path_d

    def _decode_qr_matrix(mat: list[list[bool]]) -> str:
        n = len(mat)
        ver = (n - 17) // 4
        coords1 = [
            (8, 0), (8, 1), (8, 2), (8, 3), (8, 4), (8, 5), (8, 7), (8, 8),
            (7, 8), (5, 8), (4, 8), (3, 8), (2, 8), (1, 8), (0, 8),
        ]
        coords2 = [
            (n - 1, 8), (n - 2, 8), (n - 3, 8), (n - 4, 8), (n - 5, 8), (n - 6, 8), (n - 7, 8),
            (8, n - 8), (8, n - 7), (8, n - 6), (8, n - 5), (8, n - 4), (8, n - 3), (8, n - 2), (8, n - 1),
        ]
        f1 = sum((1 if mat[r][c] else 0) << (14 - i) for i, (r, c) in enumerate(coords1))
        f2 = sum((1 if mat[r][c] else 0) << (14 - i) for i, (r, c) in enumerate(coords2))
        assert f1 == f2
        fmt = f1 ^ 0x5412
        mask = (fmt >> 10) & 7
        assert ((fmt >> 13) & 3) == 0  # ECC-M

        is_func = [[False] * n for _ in range(n)]
        for fr, fc in ((0, 0), (0, n - 7), (n - 7, 0)):
            for dr in range(-1, 8):
                for dc in range(-1, 8):
                    if 0 <= fr + dr < n and 0 <= fc + dc < n:
                        is_func[fr + dr][fc + dc] = True
        for i in range(8, n - 8):
            assert mat[6][i] == (i % 2 == 0) and mat[i][6] == (i % 2 == 0)
            is_func[6][i] = is_func[i][6] = True
        acoords = _ALIGNMENT_COORDS[ver]
        for ar in acoords:
            for ac in acoords:
                if (ar == acoords[0] and ac in (acoords[0], acoords[-1])) or (
                    ar == acoords[-1] and ac == acoords[0]
                ):
                    continue
                for dr in range(-2, 3):
                    for dc in range(-2, 3):
                        assert mat[ar + dr][ac + dc] is (max(abs(dr), abs(dc)) in (0, 2))
                        is_func[ar + dr][ac + dc] = True
        for i in range(9):
            is_func[8][i] = is_func[i][8] = True
        for i in range(n - 8, n):
            is_func[8][i] = is_func[i][8] = True
        is_func[n - 8][8] = True
        if ver >= 7:
            for i in range(18):
                r, c = i // 3, n - 11 + (i % 3)
                is_func[r][c] = is_func[c][r] = True

        bits: list[int] = []
        up, col = True, n - 1
        while col > 0:
            if col == 6:
                col -= 1
            for r in (range(n - 1, -1, -1) if up else range(n)):
                for dc in (0, -1):
                    c = col + dc
                    if not is_func[r][c]:
                        v = not mat[r][c] if _mask_condition(mask, r, c) else mat[r][c]
                        bits.append(1 if v else 0)
            up = not up
            col -= 2

        _, total_cw, ec_len, g1_n, g1_k, g2_n, g2_k, rem_bits = _QR_M_SPECS[ver - 1]
        assert len(bits) == total_cw * 8 + rem_bits
        cws = [sum(bits[i + k] << (7 - k) for k in range(8)) for i in range(0, total_cw * 8, 8)]
        ks = [g1_k] * g1_n + [g2_k] * g2_n
        dblocks: list[list[int]] = [[] for _ in ks]
        idx = 0
        for i in range(max(ks)):
            for b, k in enumerate(ks):
                if i < k:
                    dblocks[b].append(cws[idx])
                    idx += 1
        ecblocks: list[list[int]] = [[] for _ in ks]
        for _ in range(ec_len):
            for b in range(len(ks)):
                ecblocks[b].append(cws[idx])
                idx += 1
        for db, eb in zip(dblocks, ecblocks):
            full = db + eb
            for root in range(ec_len):
                syn = 0
                alpha = _GF_EXP[root]
                for coeff in full:
                    syn = _gf_mul(syn, alpha) ^ coeff
                assert syn == 0
        raw_bytes = [x for blk in dblocks for x in blk]
        dbits = [(byte >> s) & 1 for byte in raw_bytes for s in range(7, -1, -1)]
        cbits = 8 if ver <= 9 else 16
        plen = sum(b << (cbits - 1 - i) for i, b in enumerate(dbits[4 : 4 + cbits]))
        start = 4 + cbits
        decoded = bytes(
            sum(dbits[start + j * 8 + k] << (7 - k) for k in range(8)) for j in range(plen)
        )
        return decoded.decode("utf-8")

    # Decode both Version 8 dynamic VietQR & shorter/longer QR versions bit-for-bit
    assert _decode_qr_matrix(matrix) == payload
    for sample in ("HELLO WORLD", "A" * 60, "A" * 120, "A" * 190):
        assert _decode_qr_matrix(encode_qr_matrix(sample)) == sample

    # Memo extraction handles noisy Vietnamese banking strings
    assert extract_intent_code("MBVCB.889911.CYBERHUB VQ8K2M9A.CT 247") == "VQ8K2M9A"
    assert extract_intent_code("Chuyen tien CYBERHUBVQ3N7P4R") == "VQ3N7P4R"
    assert extract_intent_code("Khong co ma giao dich") is None


def test_vietqr_store_config_rbac_and_sse_isolation() -> None:
    # RBAC SSE filter under separated policy: payment.intent_updated only reaches wallet/POS payment roles
    tok = set_rbac_policy_override("separated")
    try:
        assert staff_can_receive_event(permissions_for(Role.STAFF), "payment.intent_updated", {}) is True
        assert staff_can_receive_event(permissions_for(Role.MANAGER), "payment.intent_updated", {}) is True
        assert staff_can_receive_event(permissions_for(Role.DIRECTOR), "payment.intent_updated", {}) is True
        assert staff_can_receive_event(permissions_for(Role.KITCHEN), "payment.intent_updated", {}) is False
        assert staff_can_receive_event(permissions_for(Role.INVENTORY), "payment.intent_updated", {}) is False
        assert staff_can_receive_event(permissions_for(Role.ADMIN), "payment.intent_updated", {}) is False
    finally:
        reset_rbac_policy_override(tok)

    app = _make_app()

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            mgr = await _login_bearer(client, "quanly01")
            staff = await _login_bearer(client, "nhanvien01")
            admin = await _login_bearer(client, "admin01")
            director = await _login_bearer(client, "giamdoc01")

            banks = await client.get("/api/v1/payments/banks", headers=staff)
            assert banks.status_code == 200
            assert any(b["bin"] == "970422" and b["short_name"] == "MB" for b in banks.json())

            # Staff, separated ADMIN, AND branch Manager cannot divert store receiving bank accounts
            for denied_headers in (staff, admin, mgr):
                denied = await client.put(
                    "/api/v1/payments/store-account",
                    json={
                        "store_id": 1,
                        "bank_bin": "970436",
                        "account_number": "1234567890",
                        "account_holder": "CYBERHUB TEST",
                    },
                    headers=denied_headers,
                )
                assert denied.status_code == 403, denied.text

            # Chain DIRECTOR can configure a branch's VietQR bank account (with mandatory Audit Log)
            saved = await client.put(
                "/api/v1/payments/store-account",
                json={
                    "store_id": 1,
                    "bank_bin": "970407",
                    "account_number": "1903888999",
                    "account_holder": "CyberHub Cầu Giấy",
                    "transfer_prefix": "CYBERHUB",
                    "is_active": True,
                },
                headers=director,
            )
            assert saved.status_code == 200, saved.text
            body = saved.json()
            assert body["bank_bin"] == "970407"
            assert body["bank_short_name"] == "TCB"
            assert body["account_holder"] == "CYBERHUB CAU GIAY"
            audit_rows = app.state.runtime.services.management._repo.data.management_audit
            assert any(
                action == "VIETQR_BANK_ACCOUNT_UPDATE" and entity_id == 1
                for _emp_id, _store_id, action, entity_id in audit_rows
            )

    _run(scenario())


def test_vietqr_signed_sepay_payos_webhooks_idempotency_and_underpaid_guard() -> None:
    secret = "cyberhub-live-webhook-secret-99"
    app = _make_app(webhook_secret=secret)

    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            cust = await _login_bearer(client, "nguyenvanan", kind="customer")
            mgr = await _login_bearer(client, "quanly01")

            dash_before = (await client.get("/api/v1/portal/dashboard", headers=cust)).json()
            bal_before = int(dash_before["wallet"]["balance"])

            # 1. Customer creates self-service VietQR top-up intent (100,000 VND)
            created = await client.post(
                "/api/v1/payments/intents",
                json={"purpose": "TOP_UP", "amount": 100_000, "store_id": 1},
                headers=cust,
            )
            assert created.status_code == 201, created.text
            intent = created.json()
            assert intent["status"] == "PENDING"
            assert intent["code"].startswith("VQ")
            assert intent["qr_payload"].startswith("00020101021238")
            assert intent["qr_size"] >= 25 and intent["qr_path"].startswith("M")

            # 2. Unsigned / wrong secret webhook is rejected with 401
            bad_sig = await client.post(
                "/api/v1/webhooks/vietqr",
                json={"transferAmount": 100_000, "content": intent["transfer_content"], "id": "SEPAY-BAD"},
                headers={"Authorization": "Apikey wrong-secret"},
            )
            assert bad_sig.status_code == 401

            # 3. Signed SePay webhook settles wallet automatically
            sepay_payload = {
                "id": "SEPAY-TX-1001",
                "referenceCode": "FT26335001",
                "transferType": "in",
                "transferAmount": 100_000,
                "content": f"MBVCB.20261201.{intent['transfer_content']}.CT 247",
                "accountNumber": intent["account_number"],
            }
            settled = await client.post(
                "/api/v1/webhooks/vietqr",
                json=sepay_payload,
                headers={"Authorization": f"Apikey {secret}"},
            )
            assert settled.status_code == 200, settled.text
            sdata = settled.json()
            assert sdata["outcome"] == "SETTLED"
            assert sdata["intent"]["status"] == "PAID"
            assert sdata["intent"]["settled_via"] == "WEBHOOK_SEPAY"

            dash_after = (await client.get("/api/v1/portal/dashboard", headers=cust)).json()
            bal_after = int(dash_after["wallet"]["balance"])
            assert bal_after >= bal_before + 100_000

            # 4. Duplicate SePay retry is strictly idempotent (zero double-credit!)
            dup = await client.post(
                "/api/v1/webhooks/vietqr",
                json=sepay_payload,
                headers={"Authorization": f"Apikey {secret}"},
            )
            assert dup.status_code == 200
            assert dup.json()["outcome"] == "DUPLICATE"
            dash_after_dup = (await client.get("/api/v1/portal/dashboard", headers=cust)).json()
            assert int(dash_after_dup["wallet"]["balance"]) == bal_after

            # 5. Anti-fraud UNDERPAID check via PayOS HMAC-SHA256 webhook
            intent2 = (
                await client.post(
                    "/api/v1/payments/intents",
                    json={"purpose": "TOP_UP", "amount": 200_000, "store_id": 1},
                    headers=cust,
                )
            ).json()
            payos_body = json.dumps(
                {
                    "code": "00",
                    "data": {
                        "reference": "PAYOS-UNDER-1",
                        "amount": 50_000,
                        "description": f"NAP {intent2['transfer_content']}",
                        "accountNumber": intent2["account_number"],
                    },
                }
            ).encode("utf-8")
            sig = "sha256=" + hmac.new(secret.encode("utf-8"), payos_body, hashlib.sha256).hexdigest()
            under = await client.post(
                "/api/v1/webhooks/vietqr",
                content=payos_body,
                headers={"Content-Type": "application/json", "X-CyberHub-Signature": sig},
            )
            assert under.status_code == 200, under.text
            assert under.json()["outcome"] == "UNDERPAID"
            assert under.json()["intent"]["status"] == "UNDERPAID"
            assert under.json()["intent"]["received_amount"] == 50_000
            # Wallet MUST NOT have been credited on underpayment!
            dash_after_under = (await client.get("/api/v1/portal/dashboard", headers=cust)).json()
            assert int(dash_after_under["wallet"]["balance"]) == bal_after

            # 6. Manual cashier fallback + Demo webhook simulator both work cleanly
            intent3 = (
                await client.post(
                    "/api/v1/payments/intents",
                    json={"purpose": "TOP_UP", "customer_id": 1, "amount": 50_000},
                    headers=mgr,
                )
            ).json()
            manual = await client.post(
                f"/api/v1/payments/intents/{intent3['id']}/confirm-manual",
                headers=mgr,
            )
            assert manual.status_code == 200, manual.text
            assert manual.json()["intent"]["status"] == "PAID"
            assert manual.json()["intent"]["settled_via"] == "MANUAL_STAFF"

            # Demo webhook simulator settles intent4 cleanly
            intent4 = (
                await client.post(
                    "/api/v1/payments/intents",
                    json={"purpose": "TOP_UP", "amount": 50_000, "store_id": 1},
                    headers=cust,
                )
            ).json()
            sim = await client.post(
                f"/api/v1/payments/intents/{intent4['id']}/simulate-webhook",
                json={},
                headers=cust,
            )
            assert sim.status_code == 200, sim.text
            assert sim.json()["outcome"] == "SETTLED"
            assert sim.json()["intent"]["status"] == "PAID"

            # 7. POS_ORDER VietQR flow (create intent from MenuOrder dataclass -> settle via webhook)
            cust_pc05 = await _login_bearer(client, "hoangvanem", kind="customer")
            menu = (await client.get("/api/v1/portal/menu?store_id=1", headers=cust_pc05)).json()
            first_item_id = menu["pages"][0]["categories"][0]["items"][0]["id"]
            placed = await client.post(
                "/api/v1/portal/orders",
                json={"lines": [{"item_id": first_item_id, "quantity": 1}], "note": "VietQR POS"},
                headers=cust_pc05,
            )
            assert placed.status_code == 201, placed.text
            order_id = placed.json()["id"]
            assert (
                await client.post(f"/api/v1/pos/orders/{order_id}/status", json={"status": "PREPARING"}, headers=mgr)
            ).status_code == 200
            assert (
                await client.post(f"/api/v1/pos/orders/{order_id}/status", json={"status": "SERVED"}, headers=mgr)
            ).status_code == 200

            pos_intent_resp = await client.post(
                "/api/v1/payments/intents",
                json={"purpose": "POS_ORDER", "pos_order_id": order_id},
                headers=mgr,
            )
            assert pos_intent_resp.status_code == 201, pos_intent_resp.text
            pos_intent = pos_intent_resp.json()
            assert pos_intent["purpose"] == "POS_ORDER"
            assert pos_intent["pos_order_id"] == order_id

            pos_settled = await client.post(
                f"/api/v1/payments/intents/{pos_intent['id']}/simulate-webhook",
                headers=mgr,
            )
            assert pos_settled.status_code == 200, pos_settled.text
            assert pos_settled.json()["outcome"] == "SETTLED"
            assert pos_settled.json()["intent"]["status"] == "PAID"

            orders_after = (await client.get("/api/v1/pos/orders?status=ALL", headers=mgr)).json()
            settled_order = next(o for o in orders_after if o["id"] == order_id)
            assert settled_order["status"] == "PAID"
            assert settled_order["payment_method"] == "TRANSFER"

    _run(scenario())

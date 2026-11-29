"""In-memory procurement, supplier and payables repository adapter for demo mode."""

from __future__ import annotations

from datetime import date, timedelta


class MemoryProcurementRepository:
    """In-memory persistence plugged into the real ProcurementService."""

    def __init__(self, data, mgmt_repo, inv_repo, clock) -> None:
        self._data = data
        self._mgmt = mgmt_repo
        self._inv = inv_repo
        self._clock = clock
        self._suppliers: dict[int, dict] = {}
        self._requests: dict[int, dict] = {}
        self._request_lines: dict[int, list[dict]] = {}
        self._orders: dict[int, dict] = {}
        self._order_lines: dict[int, list[dict]] = {}
        self._receipts: dict[str, dict] = {}
        self._payables: dict[int, dict] = {}
        self._payable_approvals: dict[int, dict] = {}
        self._seq = {"sup": 0, "req": 0, "ord": 0, "rcp": 0, "pay": 0}

    def seed_demo(self) -> None:
        store_id = next(iter(self._data.stores))
        inv_staff = next((e for e in self._data.employees.values() if e.username == "thukho01"), None)
        mgr = next((e for e in self._data.employees.values() if e.username == "quanly01"), None)
        s1 = self.save_supplier(
            None, supplier_id=None, store_id=store_id, code="NCC-BEV",
            name="Công ty Phân phối Nước giải khát Hà Nội", payment_terms_days=14,
            is_active=True, phone="0243888999", email="sales@bev-hn.vn", address="Cầu Giấy, Hà Nội",
        )
        self.save_supplier(
            None, supplier_id=None, store_id=store_id, code="NCC-FOOD",
            name="Thực phẩm Sạch CyberFresh", payment_terms_days=7,
            is_active=True, phone="0243777666", email="order@cyberfresh.vn", address="Nam Từ Liêm, Hà Nội",
        )
        ings = self.ingredients(None, store_id)
        if ings and inv_staff:
            first_ing = ings[0]
            rid = self.create_request(
                None, code="PR-DEMO-001", store_id=store_id, employee_id=inv_staff.id,
                reason="Bổ sung tồn kho nước giải khát cuối tuần",
                lines=[{"ingredient_id": first_ing["id"], "quantity": 48}],
            )
            if mgr:
                self.decide_request(None, rid, mgr.id, True)
                oid = self.create_order(
                    None, code="PO-DEMO-001", request=self._requests[rid],
                    supplier_id=s1, employee_id=mgr.id, expected_at=self._clock() + timedelta(days=2),
                    lines=[{"ingredient_id": first_ing["id"], "quantity": 48, "unit_cost": 7_500}],
                )
                self.create_payable(
                    None, receipt_id=1, order=self.order(None, oid),
                    amount=360_000, due_date=date.today() + timedelta(days=14),
                )

    def ingredients(self, conn, store_id: int) -> list[dict]:
        return self._inv.list_ingredients(conn, store_id) if self._inv else []

    def list_suppliers(self, conn, store_id: int) -> list[dict]:
        return [dict(s) for s in self._suppliers.values() if s["store_id"] == store_id]

    def supplier(self, conn, supplier_id: int, *, lock: bool = False) -> dict | None:
        s = self._suppliers.get(supplier_id)
        return dict(s) if s else None

    def save_supplier(self, conn, *, supplier_id, store_id, code, name, payment_terms_days, is_active, phone=None, email=None, address=None) -> int:
        if supplier_id is None:
            self._seq["sup"] += 1
            supplier_id = self._seq["sup"]
        self._suppliers[supplier_id] = dict(
            id=supplier_id, store_id=store_id, code=code, name=name,
            payment_terms_days=payment_terms_days, is_active=is_active,
            phone=phone, email=email, address=address,
        )
        return supplier_id

    def list_requests(self, conn, store_id: int) -> list[dict]:
        return sorted((dict(r) for r in self._requests.values() if r["store_id"] == store_id), key=lambda r: -r["id"])

    def request(self, conn, request_id: int, *, lock: bool = False) -> dict | None:
        r = self._requests.get(request_id)
        return dict(r) if r else None

    def request_lines(self, conn, request_id: int) -> list[dict]:
        return [dict(x) for x in self._request_lines.get(request_id, [])]

    def create_request(self, conn, *, code, store_id, employee_id, reason, lines) -> int:
        self._seq["req"] += 1
        rid = self._seq["req"]
        self._requests[rid] = dict(
            id=rid, code=code, store_id=store_id, requested_by=employee_id,
            status="PENDING", reason=reason, decided_by=None, created_at=self._clock(),
        )
        self._request_lines[rid] = [dict(x) for x in lines]
        return rid

    def decide_request(self, conn, request_id: int, employee_id: int, approve: bool) -> int:
        r = self._requests.get(request_id)
        if not r or r["status"] != "PENDING":
            return 0
        r.update(status="APPROVED" if approve else "REJECTED", decided_by=employee_id)
        return 1

    def list_orders(self, conn, store_id: int) -> list[dict]:
        return sorted((self.order(conn, o["id"]) for o in self._orders.values() if o["store_id"] == store_id), key=lambda o: -o["id"])

    def order(self, conn, order_id: int, *, lock: bool = False) -> dict | None:
        o = self._orders.get(order_id)
        if not o:
            return None
        sup = self._suppliers.get(o["supplier_id"], {})
        return dict(o, supplier_name=sup.get("name", ""), payment_terms_days=sup.get("payment_terms_days", 0))

    def order_lines(self, conn, order_id: int, *, lock: bool = False) -> list[dict]:
        return [dict(x) for x in self._order_lines.get(order_id, [])]

    def create_order(self, conn, *, code, request, supplier_id, employee_id, expected_at, lines) -> int:
        self._seq["ord"] += 1
        oid = self._seq["ord"]
        total = sum(x["quantity"] * x["unit_cost"] for x in lines)
        self._orders[oid] = dict(
            id=oid, code=code, store_id=request["store_id"], request_id=request["id"],
            supplier_id=supplier_id, created_by=employee_id, status="OPEN",
            total_amount=total, expected_at=expected_at, created_at=self._clock(),
        )
        self._order_lines[oid] = [
            dict(ingredient_id=x["ingredient_id"], quantity=x["quantity"], unit_cost=x["unit_cost"],
                 received_quantity=0, damaged_quantity=0)
            for x in lines
        ]
        self._requests[request["id"]]["status"] = "ORDERED"
        return oid

    def receipt_by_request(self, conn, request_hex: str, *, lock: bool = False) -> dict | None:
        return dict(self._receipts[request_hex]) if request_hex in self._receipts else None

    def receive(self, conn, *, code, request_id, order, employee_id, note, lines) -> int:
        self._seq["rcp"] += 1
        rcp_id = self._seq["rcp"]
        self._receipts[request_id] = dict(id=rcp_id, code=code, store_id=order["store_id"], order_id=order["id"])
        by_ing = {x["ingredient_id"]: x for x in self._order_lines[order["id"]]}
        for ln in lines:
            ol = by_ing[ln["ingredient_id"]]
            ol["received_quantity"] += ln["accepted_quantity"]
            ol["damaged_quantity"] += ln["damaged_quantity"]
            if self._inv and ln["accepted_quantity"] > 0:
                ing = self._inv.get_ingredient(conn, ln["ingredient_id"])
                if ing:
                    self._inv.receive(
                        conn, ingredient=ing, quantity=ln["accepted_quantity"],
                        reference_code=code, note=note or f"Nhập từ {order['code']}",
                        employee_id=employee_id, idempotency_key=f"gr:{request_id}:{ln['ingredient_id']}",
                    )
        all_done = all(x["received_quantity"] + x["damaged_quantity"] >= x["quantity"] for x in self._order_lines[order["id"]])
        self._orders[order["id"]]["status"] = "RECEIVED" if all_done else "PARTIALLY_RECEIVED"
        return rcp_id

    def list_payables(self, conn, store_id: int) -> list[dict]:
        rows = []
        for p in sorted(self._payables.values(), key=lambda r: -r["id"]):
            if p["store_id"] != store_id:
                continue
            approval = self._payable_approvals.get(p["id"])
            rows.append(dict(p, approved_by=approval["approved_by"] if approval else None))
        return rows

    def payable(self, conn, payable_id: int, *, lock: bool = False) -> dict | None:
        p = self._payables.get(payable_id)
        return dict(p) if p else None

    def payable_approval(self, conn, payable_id: int) -> dict | None:
        a = self._payable_approvals.get(payable_id)
        return dict(a) if a else None

    def approve_payable(self, conn, payable_id: int, employee_id: int, note: str) -> None:
        self._payable_approvals[payable_id] = dict(payable_id=payable_id, approved_by=employee_id, note=note, approved_at=self._clock())

    def create_payable(self, conn, *, receipt_id, order, amount, due_date) -> int:
        self._seq["pay"] += 1
        pid = self._seq["pay"]
        sup = self._suppliers.get(order["supplier_id"], {})
        self._payables[pid] = dict(
            id=pid, store_id=order["store_id"], order_id=order["id"], order_code=order["code"],
            supplier_id=order["supplier_id"], supplier_name=sup.get("name", ""),
            receipt_id=receipt_id, amount=amount, due_date=due_date,
            status="UNPAID", payment_method=None, paid_at=None,
        )
        return pid

    def pay(self, conn, payable_id: int, employee_id: int, method: str) -> int:
        p = self._payables.get(payable_id)
        if not p or p["status"] != "UNPAID":
            return 0
        p.update(status="PAID", payment_method=method, paid_by=employee_id, paid_at=self._clock())
        return 1

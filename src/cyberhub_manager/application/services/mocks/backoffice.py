"""In-memory repository adapters for Cash Shifts, Maintenance, Procurement & Commercial in Demo Mode.

Plugs directly into the real CashShiftService, MaintenanceService, ProcurementService,
and CommercialService so every validation rule, transition guard, and Maker-Checker SoD
check executes identically in demo and MySQL modes.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import date, datetime, timedelta, timezone


class MemoryOperationalAuthAdapter:
    """Adapter satisfying OperationalServiceBase._auth.get_active_session_by_id."""

    def __init__(self, data, mgmt_repo) -> None:
        self._data = data
        self._mgmt = mgmt_repo

    def get_active_session_by_id(self, conn, employee_id: int):
        emp = self._data.employees.get(employee_id)
        if emp is None or str(emp.status) != "ACTIVE":
            return None
        base = self._data.to_employee_session(emp)
        store_id = self._data.operating_stores.get(employee_id, base.store_id)
        store = self._data.stores.get(store_id)
        if store is None or str(store.status) != "ACTIVE":
            return None
        auth_version = self._data.employee_auth_versions.get(employee_id, 0)
        return replace(
            base,
            store_id=store.id,
            store_code=store.code,
            store_name=store.name,
            auth_version=auth_version,
        )


# ---------------------------------------------------------------------------
# Cash Shifts
# ---------------------------------------------------------------------------
class MemoryCashShiftRepository:
    def __init__(self, data, mgmt_repo, clock) -> None:
        self._data = data
        self._mgmt = mgmt_repo
        self._clock = clock
        self._shifts: dict[int, dict] = {}
        self._entries: dict[int, list[dict]] = {}
        self._seq = {"shift": 0, "entry": 0}

    def _emp_name(self, emp_id: int | None) -> str | None:
        if emp_id is None:
            return None
        emp = self._data.employees.get(emp_id)
        return emp.full_name if emp else None

    def seed_demo(self) -> None:
        store_id = next(iter(self._data.stores))
        staff = next((e for e in self._data.employees.values() if e.username == "nhanvien01"), None)
        mgr = next((e for e in self._data.employees.values() if e.username == "quanly01"), None)
        if not staff:
            return
        now = self._clock()
        sid = self.open_shift(None, code="SHIFT-DEMO-001", store_id=store_id, employee_id=staff.id, opening_cash=500_000)
        self._shifts[sid]["opened_at"] = now - timedelta(hours=8)
        self.add_entry(
            None, shift_id=sid, store_id=store_id, employee_id=staff.id,
            kind="RECEIPT", payment_method="CASH", amount=250_000,
            source_type="TOP_UP", source_id="DEMO-1", note="Thu nạp ví ca sáng",
        )
        self.add_entry(
            None, shift_id=sid, store_id=store_id, employee_id=staff.id,
            kind="EXPENSE", payment_method="CASH", amount=50_000,
            source_type="MANUAL", source_id="DEMO-2", note="Mua đá viên & khăn giấy",
        )
        self.submit_close(None, sid, expected_cash=700_000, counted_cash=700_000, variance=0, requires_review=False)
        if mgr:
            self._shifts[sid]["reviewed_by"] = mgr.id
            self._shifts[sid]["reviewed_by_name"] = mgr.full_name

    def list_shifts(self, conn, store_id: int, *, employee_id: int | None = None) -> list[dict]:
        rows = [
            dict(s, employee_name=self._emp_name(s["employee_id"]))
            for s in self._shifts.values()
            if s["store_id"] == store_id and (employee_id is None or s["employee_id"] == employee_id)
        ]
        rows.sort(key=lambda r: r["id"], reverse=True)
        return rows

    def active_for_employee(self, conn, employee_id: int, *, lock: bool = False) -> dict | None:
        for s in self._shifts.values():
            if s["employee_id"] == employee_id and s["status"] == "OPEN":
                return dict(s, employee_name=self._emp_name(s["employee_id"]))
        return None

    def get_shift(self, conn, shift_id: int, *, lock: bool = False) -> dict | None:
        s = self._shifts.get(shift_id)
        return dict(s, employee_name=self._emp_name(s["employee_id"])) if s else None

    def open_shift(self, conn, *, code: str, store_id: int, employee_id: int, opening_cash: int) -> int:
        self._seq["shift"] += 1
        sid = self._seq["shift"]
        self._shifts[sid] = dict(
            id=sid, code=code, store_id=store_id, employee_id=employee_id,
            status="OPEN", opening_cash=opening_cash, expected_cash=opening_cash,
            counted_cash=None, variance=0, requires_review=False,
            opened_at=self._clock(), closed_at=None, reviewed_by=None,
            reviewed_at=None, review_note=None,
        )
        self._entries[sid] = []
        return sid

    def entries(self, conn, shift_id: int) -> list[dict]:
        return [dict(e) for e in self._entries.get(shift_id, [])]

    def add_entry(
        self, conn, *, shift_id: int, store_id: int, employee_id: int,
        kind: str, payment_method: str, amount: int, source_type: str, source_id: str, note: str,
    ) -> int:
        self._seq["entry"] += 1
        eid = self._seq["entry"]
        entry = dict(
            id=eid, shift_id=shift_id, store_id=store_id, employee_id=employee_id,
            employee_name=self._emp_name(employee_id), kind=kind,
            payment_method=payment_method, amount=amount,
            source_type=source_type, source_id=source_id, note=note,
            created_at=self._clock(),
        )
        self._entries.setdefault(shift_id, []).append(entry)
        return eid

    def submit_close(self, conn, shift_id: int, *, expected_cash: int, counted_cash: int, variance: int, requires_review: bool) -> int:
        s = self._shifts.get(shift_id)
        if not s or s["status"] != "OPEN":
            return 0
        s.update(
            status="PENDING_REVIEW" if requires_review else "CLOSED",
            expected_cash=expected_cash,
            counted_cash=counted_cash,
            variance=variance,
            requires_review=requires_review,
            closed_at=self._clock(),
        )
        return 1

    def review(self, conn, shift_id: int, employee_id: int, note: str) -> int:
        s = self._shifts.get(shift_id)
        if not s or s["status"] != "PENDING_REVIEW":
            return 0
        s.update(
            status="CLOSED",
            reviewed_by=employee_id,
            reviewed_at=self._clock(),
            review_note=note,
        )
        return 1


# ---------------------------------------------------------------------------
# Maintenance Incidents
# ---------------------------------------------------------------------------
class MemoryMaintenanceRepository:
    def __init__(self, data, mgmt_repo, clock) -> None:
        self._data = data
        self._mgmt = mgmt_repo
        self._clock = clock
        self._incidents: dict[int, dict] = {}
        self._events: dict[int, list[dict]] = {}
        self._parts: dict[int, list[dict]] = {}
        self._seq = 0

    def _emp_name(self, emp_id: int | None) -> str | None:
        if emp_id is None:
            return None
        emp = self._data.employees.get(emp_id)
        return emp.full_name if emp else None

    def seed_demo(self) -> None:
        store_id = next(iter(self._data.stores))
        staff = next((e for e in self._data.employees.values() if e.username == "nhanvien01"), None)
        if not staff:
            return
        pc03 = next((m for m in self._data.machines.values() if m.code == "PC03"), None)
        pc11 = next((m for m in self._data.machines.values() if m.code == "PC11"), None)
        if pc03:
            inc1 = self.create(
                None, code="INC-DEMO-001", store_id=store_id, machine_id=pc03.id,
                employee_id=staff.id, severity="HIGH",
                title="Quạt tản nhiệt VGA kêu to, nhiệt độ > 88°C",
                description="Máy PC03 cần vệ sinh keo tản nhiệt GPU và thay quạt case trước khi mở lại.",
            )
            self._incidents[inc1]["status"] = "IN_PROGRESS"
            self._incidents[inc1]["assigned_to"] = staff.id
        if pc11:
            self.create(
                None, code="INC-DEMO-002", store_id=store_id, machine_id=pc11.id,
                employee_id=staff.id, severity="LOW",
                title="Phím Space bàn phím cơ bị kẹt nhẹ",
                description="Khách phản ánh phím Space đôi khi không nảy; cần thay switch mới.",
            )

    def _enrich(self, inc: dict) -> dict:
        m = self._data.machines.get(inc["machine_id"])
        return dict(
            inc,
            machine_code=m.code if m else "",
            machine_name=m.name if m else "",
            reported_by_name=self._emp_name(inc["reported_by"]),
            assigned_to_name=self._emp_name(inc["assigned_to"]),
        )

    def list_incidents(self, conn, store_id: int, status: str | None = None) -> list[dict]:
        rows = [
            self._enrich(i)
            for i in self._incidents.values()
            if i["store_id"] == store_id and (status is None or i["status"] == status)
        ]
        rows.sort(key=lambda r: r["id"], reverse=True)
        return rows

    def machines(self, conn, store_id: int) -> list[dict]:
        return [
            dict(id=m.id, code=m.code, name=m.name, status=str(m.status), is_active=m.is_active)
            for m in self._data.machines.values()
            if m.store_id == store_id and m.is_active
        ]

    def employees(self, conn, store_id: int) -> list[dict]:
        return [
            dict(id=e.id, full_name=e.full_name, role=str(e.role))
            for e in self._data.employees.values()
            if e.store_id == store_id and str(e.status) == "ACTIVE"
        ]

    def employee_in_store(self, conn, employee_id: int, store_id: int) -> bool:
        e = self._data.employees.get(employee_id)
        return e is not None and e.store_id == store_id and str(e.status) == "ACTIVE"

    def machine(self, conn, machine_id: int, *, lock: bool = False) -> dict | None:
        m = self._data.machines.get(machine_id)
        if not m:
            return None
        return dict(id=m.id, store_id=m.store_id, code=m.code, name=m.name, status=str(m.status), is_active=m.is_active)

    def set_machine_maintenance(self, conn, machine_id: int, enabled: bool) -> int:
        m = self._data.machines.get(machine_id)
        if not m:
            return 0
        try:
            m.set_maintenance(enabled)
            return 1
        except Exception:  # noqa: BLE001
            return 0

    def get_incident(self, conn, incident_id: int, *, lock: bool = False) -> dict | None:
        i = self._incidents.get(incident_id)
        return self._enrich(i) if i else None

    def history(self, conn, incident_id: int) -> tuple[list[dict], list[dict]]:
        return [dict(e) for e in self._events.get(incident_id, [])], [dict(p) for p in self._parts.get(incident_id, [])]

    def create(self, conn, *, code: str, store_id: int, machine_id: int, employee_id: int, severity: str, title: str, description: str) -> int:
        self._seq += 1
        iid = self._seq
        now = self._clock()
        self._incidents[iid] = dict(
            id=iid, code=code, store_id=store_id, machine_id=machine_id,
            reported_by=employee_id, assigned_to=None, severity=severity,
            status="REPORTED", title=title, description=description,
            resolution=None, labor_cost=0, parts_cost=0, created_at=now, updated_at=now,
        )
        self._events[iid] = [dict(status="REPORTED", employee_id=employee_id, note="Báo cáo sự cố mới", created_at=now)]
        self._parts[iid] = []
        return iid

    def transition(self, conn, incident: dict, *, target: str, employee_id: int, assigned_to=None, note="", resolution=None, labor_cost=0, parts=None) -> int:
        row = self._incidents.get(incident["id"])
        if not row or row["status"] != incident["status"]:
            return 0
        now = self._clock()
        row["status"] = target
        if assigned_to is not None:
            row["assigned_to"] = assigned_to
        if resolution is not None:
            row["resolution"] = resolution
            row["labor_cost"] = labor_cost
            row["parts_cost"] = sum(p["quantity"] * p["unit_cost"] for p in (parts or []))
            self._parts[row["id"]] = list(parts or [])
        row["updated_at"] = now
        self._events.setdefault(row["id"], []).append(
            dict(status=target, employee_id=employee_id, note=note, created_at=now)
        )
        return 1


# ---------------------------------------------------------------------------
# Procurement & Suppliers
# ---------------------------------------------------------------------------
class MemoryProcurementRepository:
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


# ---------------------------------------------------------------------------
# Commercial Partners, Contracts, Campaigns & Settlements
# ---------------------------------------------------------------------------
class MemoryCommercialRepository:
    def __init__(self, data, mgmt_repo, clock) -> None:
        self._data = data
        self._mgmt = mgmt_repo
        self._clock = clock
        self._partners: dict[int, dict] = {}
        self._contracts: dict[int, dict] = {}
        self._campaigns: dict[int, dict] = {}
        self._placements: dict[int, dict] = {}
        self._settlements: dict[int, dict] = {}
        self._seq = {"partner": 0, "contract": 0, "campaign": 0, "placement": 0, "settlement": 0}

    def seed_demo(self) -> None:
        director = next((e for e in self._data.employees.values() if e.username == "giamdoc01"), None)
        emp_id = director.id if director else 1
        today = date.today()
        p1 = self.save_partner(
            None, None,
            ("GARENA_VN", "Garena Esports Vietnam", "GAME", "ACTIVE",
             "CYBERHUB_PARTNER_GARENA_SECRET", "Minh Tuấn", "partner@garena.vn"),
        )
        self.save_partner(
            None, None,
            ("CYBER_ADS", "CyberAds Network Asia", "AD_NETWORK", "ACTIVE",
             "CYBERHUB_PARTNER_CYBERADS_SECRET", "Lan Anh", "ads@cyberads.io"),
        )
        c1 = self.create_contract(
            None, (p1, "CTR-GARENA-2026", "FIXED", 15_000_000, today - timedelta(days=30), today + timedelta(days=180), emp_id)
        )
        self._contracts[c1]["status"] = "ACTIVE"
        now = self._clock().replace(tzinfo=None)
        cmp1 = self.create_campaign(
            None,
            (c1, "CMP-ARENA-Q4", "Giải đấu CyberHub Arena Q4", "GAME", "ACTIVE",
             now - timedelta(days=7), now + timedelta(days=45), 15_000_000, "COINS", 25, emp_id),
        )
        self.create_placement(
            None, (cmp1, None, "GAME-ARENA-LOBBY", "GAME", "GAME_CENTER",
                   "https://arena.example.com/embed", "https://arena.example.com",
                   "allow-scripts", None, None),
        )

    def overview(self, conn, store_id: int, *, include_global: bool = False) -> dict:
        return dict(
            partners=[dict(p) for p in self._partners.values()],
            contracts=[self.contract(conn, c["id"]) for c in self._contracts.values()],
            campaigns=[self.campaign(conn, c["id"]) for c in self._campaigns.values()],
            placements=[dict(p) for p in self._placements.values()],
            settlements=[dict(s) for s in self._settlements.values()],
        )

    def partner(self, conn, partner_id: int, *, lock: bool = False) -> dict | None:
        p = self._partners.get(partner_id)
        return dict(p) if p else None

    def save_partner(self, conn, partner_id, values) -> int:
        code, name, partner_type, status, secret_ref, contact_name, contact_email = values
        if partner_id is None:
            self._seq["partner"] += 1
            partner_id = self._seq["partner"]
        self._partners[partner_id] = dict(
            id=partner_id, code=code, name=name, partner_type=partner_type,
            status=status, callback_secret_ref=secret_ref,
            contact_name=contact_name, contact_email=contact_email,
        )
        return partner_id

    def contract(self, conn, contract_id: int, *, lock: bool = False) -> dict | None:
        c = self._contracts.get(contract_id)
        if not c:
            return None
        p = self._partners.get(c["partner_id"], {})
        return dict(c, partner_name=p.get("name", ""), partner_type=p.get("partner_type", "BOTH"), partner_status=p.get("status", "ACTIVE"))

    def create_contract(self, conn, values) -> int:
        partner_id, code, model, rate, starts_on, ends_on, emp_id = values
        self._seq["contract"] += 1
        cid = self._seq["contract"]
        self._contracts[cid] = dict(
            id=cid, partner_id=partner_id, code=code, revenue_model=model,
            rate_amount=rate, starts_on=starts_on, ends_on=ends_on,
            status="DRAFT", created_by=emp_id, activated_by=None,
        )
        return cid

    def activate_contract(self, conn, contract_id: int, emp_id: int) -> int:
        c = self._contracts.get(contract_id)
        if not c or c["status"] != "DRAFT":
            return 0
        c.update(status="ACTIVE", activated_by=emp_id)
        return 1

    def campaign(self, conn, campaign_id: int, *, lock: bool = False) -> dict | None:
        c = self._campaigns.get(campaign_id)
        if not c:
            return None
        ctr = self.contract(conn, c["contract_id"]) or {}
        return dict(c, contract_code=ctr.get("code", ""), contract_status=ctr.get("status", "ACTIVE"), partner_status=ctr.get("partner_status", "ACTIVE"))

    def create_campaign(self, conn, values) -> int:
        contract_id, code, name, kind, status, starts_at, ends_at, budget, reward_type, reward_amount, emp_id = values
        self._seq["campaign"] += 1
        cid = self._seq["campaign"]
        self._campaigns[cid] = dict(
            id=cid, contract_id=contract_id, code=code, name=name, kind=kind,
            status=status, starts_at=starts_at, ends_at=ends_at,
            budget_amount=budget, reward_type=reward_type, reward_amount=reward_amount,
            created_by=emp_id,
        )
        return cid

    def set_campaign_status(self, conn, campaign_id: int, status: str) -> int:
        c = self._campaigns.get(campaign_id)
        if not c or c["status"] == status:
            return 0
        c["status"] = status
        return 1

    def create_placement(self, conn, values) -> int:
        campaign_id, store_id, code, placement_type, surface, embed_url, allowed_origin, sandbox, legacy_game_id, legacy_ad_id = values
        self._seq["placement"] += 1
        pid = self._seq["placement"]
        self._placements[pid] = dict(
            id=pid, campaign_id=campaign_id, store_id=store_id, code=code,
            placement_type=placement_type, surface=surface, embed_url=embed_url,
            allowed_origin=allowed_origin, sandbox_policy=sandbox,
        )
        return pid

    def contract_placements(self, conn, contract_id: int) -> list[dict]:
        cmp_ids = {c["id"] for c in self._campaigns.values() if c["contract_id"] == contract_id}
        return [dict(placement_id=p["id"], units=1) for p in self._placements.values() if p["campaign_id"] in cmp_ids]

    def settlement_units(self, conn, contract_id: int, event_type: str, start, before) -> list[dict]:
        return self.contract_placements(conn, contract_id)

    def overlapping_settlement(self, conn, contract_id: int, period_start: date, period_end: date) -> bool:
        return any(
            s["contract_id"] == contract_id and s["period_start"] <= period_end and period_start <= s["period_end"]
            for s in self._settlements.values()
        )

    def create_settlement(self, conn, values, lines) -> int:
        contract_id, period_start, period_end, gross, adjustment, reason, net, emp_id = values
        self._seq["settlement"] += 1
        sid = self._seq["settlement"]
        ctr = self._contracts.get(contract_id, {})
        self._settlements[sid] = dict(
            id=sid, contract_id=contract_id, contract_code=ctr.get("code", ""),
            period_start=period_start, period_end=period_end,
            gross_amount=gross, adjustment_amount=adjustment, adjustment_reason=reason,
            net_amount=net, status="PENDING", generated_by=emp_id, approved_by=None,
            created_at=self._clock(),
        )
        return sid

    def settlement(self, conn, settlement_id: int, *, lock: bool = False) -> dict | None:
        s = self._settlements.get(settlement_id)
        return dict(s) if s else None

    def approve_settlement(self, conn, settlement_id: int, emp_id: int) -> int:
        s = self._settlements.get(settlement_id)
        if not s or s["status"] != "PENDING":
            return 0
        s.update(status="APPROVED", approved_by=emp_id)
        return 1

"""In-memory cash shift repository adapter for demo mode and unit tests."""

from __future__ import annotations

from datetime import timedelta


class MemoryCashShiftRepository:
    """In-memory persistence plugged into the real CashShiftService."""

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

    def active_open_for_store(self, conn, store_id: int, *, lock: bool = False) -> dict | None:
        matches = [
            s for s in self._shifts.values()
            if s["store_id"] == store_id and s["status"] == "OPEN"
        ]
        if not matches:
            return None
        latest = max(matches, key=lambda r: r["id"])
        return dict(latest, employee_name=self._emp_name(latest["employee_id"]))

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

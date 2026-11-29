"""In-memory machine maintenance repository adapter for demo mode and unit tests."""

from __future__ import annotations


class MemoryMaintenanceRepository:
    """In-memory persistence plugged into the real MaintenanceService."""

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

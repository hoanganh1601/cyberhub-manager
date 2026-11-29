"""In-memory operational authentication adapter for demo and unit tests."""

from __future__ import annotations

from dataclasses import replace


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

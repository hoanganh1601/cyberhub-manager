"""Memory adapter for the same management and portal business services used by MySQL."""

from contextlib import contextmanager
from copy import deepcopy
from dataclasses import replace
from threading import RLock
from datetime import datetime, timezone

from cyberhub_manager.domain.enums import (
    AccountStatus,
    CustomerStatus,
    EmployeeStatus,
    Role,
    StoreStatus,
)
from cyberhub_manager.domain.exceptions import PermissionDeniedError
from cyberhub_manager.domain.models import Employee, Store
from cyberhub_manager.domain.policies import (
    CustomerSession,
    EmployeeSummary,
    StoreSummary,
    Permission,
    can,
    separated_rbac,
)
from cyberhub_manager.infrastructure.pii_crypto import encrypt_pii
from cyberhub_manager.infrastructure.security import hash_password
from cyberhub_manager.application.services.mocks.portal import MemoryPortalRepositoryMixin
from cyberhub_manager.application.services.mocks.loyalty import MemoryLoyaltyRepositoryMixin


class MemoryManagementRepository(MemoryPortalRepositoryMixin,MemoryLoyaltyRepositoryMixin):
    def customer_invoice(self, conn, principal, invoice_id):
        from cyberhub_manager.domain.exceptions import NotFoundError

        invoice = self.data.invoices.get(invoice_id)
        if invoice is None or invoice.customer_id != principal.customer_id:
            raise NotFoundError()
        return self.data.to_invoice_detail(invoice)

    def __init__(self, data):
        self.data = data
        self.lock = RLock()
        self.notification_reads = set()
        self.auth_versions = {}
        self.room_types = {}
        self.avatars={}
        self.order_notifications = []
        self.audit_timestamps: list[datetime] = []
        self.employee_profiles = {
            employee.id: {
                "id": employee.id,
                "employee_id": employee.id,
                "code": employee.code,
                "home_store_id": employee.store_id,
                "full_name": employee.full_name,
                "employment_status": "ACTIVE" if str(employee.status) == "ACTIVE" else "INACTIVE",
                "phone": None,
                "email": None,
                "national_id": None,
                "date_of_birth": None,
                "gender": None,
                "job_title": None,
                "recommended_role": str(employee.role),
                "employment_type": "FULL_TIME",
                "primary_shift": "ROTATING",
                "hire_date": None,
                "address": None,
                "emergency_contact_name": None,
                "emergency_contact_phone": None,
                "hr_notes": None,
            }
            for employee in data.employees.values()
        }
        self.employee_store_assignments = {}
        self._profile_seq = max(self.employee_profiles, default=0)

    @contextmanager
    def transaction(self):
        with self.lock:
            snapshot = deepcopy(
                (
                    self.data.stores,
                    self.data.employees,
                    self.data.employee_password_hashes,
                    self.data.employee_auth_versions,
                    self.data.employee_must_change_password,
                    self.data.promotions,
                    self.data.management_audit,
                    self.data._last_ids,
                    self.data.employee_passwords,
                    self.data.operating_stores,
                    self.notification_reads,
                    self.auth_versions,
                    self.room_types,
                    self.data.customers,
                    self.data.customer_password_hashes,
                    self.avatars,
                    self.data.loyalty_settings,
                    self.order_notifications,
                    self.employee_profiles,
                    self.employee_store_assignments,
                    self._profile_seq,
                )
            )
            try:
                yield self
            except Exception:
                (
                    self.data.stores,
                    self.data.employees,
                    self.data.employee_password_hashes,
                    self.data.employee_auth_versions,
                    self.data.employee_must_change_password,
                    self.data.promotions,
                    self.data.management_audit,
                    self.data._last_ids,
                    self.data.employee_passwords,
                    self.data.operating_stores,
                    self.notification_reads,
                    self.auth_versions,
                    self.room_types,
                    self.data.customers,
                    self.data.customer_password_hashes,
                    self.avatars,
                    self.data.loyalty_settings,
                    self.order_notifications,
                    self.employee_profiles,
                    self.employee_store_assignments,
                    self._profile_seq,
                ) = snapshot
                raise

    def resolve_actor(self, actor):
        employee = self.data.employees.get(getattr(actor, "employee_id", None))
        if (
            employee is None
            or employee.status != EmployeeStatus.ACTIVE
            or employee.role != actor.role
            or self.data.employee_auth_versions.get(employee.id, 0) != actor.auth_version
        ):
            raise PermissionDeniedError()
        target = self.store(None, actor.store_id)
        assigned_manager = (
            separated_rbac()
            and employee.role == Role.MANAGER
            and actor.store_id in self.assigned_store_ids(None, employee.id)
        )
        if (
            target is None
            or target.status != "ACTIVE"
            or not can(employee.role, Permission.SWITCH_STORE)
            and employee.store_id != actor.store_id
            and not assigned_manager
        ):
            raise PermissionDeniedError()
        self.data.operating_stores[employee.id] = target.id
        return replace(
            self.data.to_employee_session(employee),
            store_id=target.id,
            store_code=target.code,
            store_name=target.name,
        )

    def list_stores(self, conn, store_id=None):
        return [
            StoreSummary(s.id, s.code, s.name, s.address, str(s.status))
            for s in self.data.stores.values()
            if store_id is None or s.id == store_id
        ]

    def store(self, conn, store_id, lock=False):
        return next((s for s in self.list_stores(conn) if s.id == store_id), None)

    def save_store(self, conn, store_id, code, name, address, status):
        store_id = store_id or self.data.next_id("store")
        now = datetime.now(timezone.utc)
        old = self.data.stores.get(store_id)
        self.data.stores[store_id] = Store(
            store_id,
            code,
            name,
            address,
            StoreStatus(status),
            old.created_at if old else now,
            now,
        )
        return self.store(conn, store_id)

    def has_active_sessions(self, conn, store_id):
        return any(
            str(u.status) == "ACTIVE"
            and self.data.machines[u.machine_id].store_id == store_id
            for u in self.data.sessions.values()
        )

    def list_employees(self, conn, store_id=None, lock=False):
        return [
            EmployeeSummary(
                e.id,
                e.code,
                e.store_id,
                e.full_name,
                e.username,
                str(e.role),
                str(e.status),
                self.data.employee_must_change_password.get(e.id, False),
            )
            for e in self.data.employees.values()
            if store_id is None or e.store_id == store_id
        ]

    def assigned_store_ids(self, conn, employee_id):
        return set(self.employee_store_assignments.get(employee_id, set()))

    def set_store_assignment(self, conn, employee_id, store_id, granter_id, enabled):
        assigned = self.employee_store_assignments.setdefault(employee_id, set())
        if enabled:
            assigned.add(store_id)
        else:
            assigned.discard(store_id)

    def bump_auth_version(self, conn, employee_id):
        self.data.employee_auth_versions[employee_id] = (
            self.data.employee_auth_versions.get(employee_id, 0) + 1
        )

    def list_employee_profiles(self, conn, store_id=None):
        return [
            deepcopy(profile)
            for profile in sorted(
                self.employee_profiles.values(), key=lambda item: item["id"], reverse=True
            )
            if store_id is None or profile["home_store_id"] == store_id
        ]

    def employee_profile(self, conn, profile_id, lock=False):
        profile = self.employee_profiles.get(profile_id)
        return deepcopy(profile) if profile else None

    def employee_profile_by_employee_id(self, conn, employee_id, lock=False):
        for profile in self.employee_profiles.values():
            if profile.get("employee_id") == employee_id:
                return deepcopy(profile)
        return None

    def update_own_employee_profile_contact(self, conn, profile_id, contact):
        profile = self.employee_profiles[profile_id]
        profile.update(
            phone=contact.get("phone"),
            email=contact.get("email"),
            address=contact.get("address"),
            emergency_contact_name=contact.get("emergency_contact_name"),
            emergency_contact_phone=contact.get("emergency_contact_phone"),
        )

    def create_employee_profile(self, conn, code, store_id, full_name, details=None):
        d = details or {}
        self._profile_seq += 1
        self.employee_profiles[self._profile_seq] = {
            "id": self._profile_seq,
            "employee_id": None,
            "code": code,
            "home_store_id": store_id,
            "full_name": full_name,
            "employment_status": d.get("employment_status", "ACTIVE"),
            "phone": d.get("phone"),
            "email": d.get("email"),
            "national_id": encrypt_pii(d.get("national_id")),
            "date_of_birth": d.get("date_of_birth"),
            "gender": d.get("gender"),
            "job_title": d.get("job_title"),
            "recommended_role": d.get("recommended_role", "STAFF"),
            "employment_type": d.get("employment_type", "FULL_TIME"),
            "primary_shift": d.get("primary_shift", "ROTATING"),
            "hire_date": d.get("hire_date"),
            "address": d.get("address"),
            "emergency_contact_name": d.get("emergency_contact_name"),
            "emergency_contact_phone": d.get("emergency_contact_phone"),
            "hr_notes": d.get("hr_notes"),
        }
        return self._profile_seq

    def update_employee_profile(self, conn, profile_id, store_id, full_name, status, details=None):
        profile = self.employee_profiles[profile_id]
        d = details or {}
        existing_nid = profile.get("national_id")
        profile.update(
            home_store_id=store_id,
            full_name=full_name,
            employment_status=status,
            phone=d.get("phone"),
            email=d.get("email"),
            national_id=(
                encrypt_pii(d["national_id"])
                if d.get("national_id") is not None
                else encrypt_pii(existing_nid)
            ),
            date_of_birth=d.get("date_of_birth"),
            gender=d.get("gender"),
            job_title=d.get("job_title"),
            recommended_role=d.get("recommended_role", profile.get("recommended_role", "STAFF")),
            employment_type=d.get("employment_type", profile.get("employment_type", "FULL_TIME")),
            primary_shift=d.get("primary_shift", profile.get("primary_shift", "ROTATING")),
            hire_date=d.get("hire_date"),
            address=d.get("address"),
            emergency_contact_name=d.get("emergency_contact_name"),
            emergency_contact_phone=d.get("emergency_contact_phone"),
            hr_notes=d.get("hr_notes"),
        )
        employee_id = profile.get("employee_id")
        if employee_id in self.data.employees:
            employee = self.data.employees[employee_id]
            self.data.employees[employee_id] = replace(
                employee, store_id=store_id, full_name=full_name
            )

    def link_employee_profile(self, conn, profile_id, employee_id):
        self.employee_profiles[profile_id]["employee_id"] = employee_id

    def save_employee(self, conn, employee_id, values, password_hash, profile_id=None):
        store_id, name, username, role, status = values
        old = self.data.employees.get(employee_id)
        employee_id = employee_id or self.data.next_id("employee")
        self.data.employees[employee_id] = Employee(
            employee_id,
            old.code if old else self.data.make_code("employee", employee_id),
            name,
            store_id,
            username,
            Role(role),
            EmployeeStatus(status),
        )
        if password_hash:
            self.data.employee_password_hashes[employee_id] = password_hash
            if old is None:
                self.data.employee_must_change_password[employee_id] = True
        if old:
            if (old.store_id, old.username, str(old.role), str(old.status)) != (store_id, username, role, status):
                self.data.employee_auth_versions[employee_id] = self.data.employee_auth_versions.get(employee_id, 0) + 1
            if (
                employee_id not in self.data.employee_password_hashes
                and old.username in self.data.employee_passwords
            ):
                self.data.employee_password_hashes[employee_id] = hash_password(
                    self.data.employee_passwords[old.username]
                )
            self.data.employee_passwords.pop(old.username, None)
        if profile_id is not None:
            self.link_employee_profile(conn, profile_id, employee_id)
        else:
            profile = next(
                (p for p in self.employee_profiles.values() if p.get("employee_id") == employee_id),
                self.employee_profiles.get(employee_id),
            )
            if profile:
                profile.update(
                    home_store_id=store_id,
                    full_name=name,
                    employment_status="ACTIVE" if status == "ACTIVE" else "INACTIVE",
                )
            else:
                self._profile_seq += 1
                self.employee_profiles[self._profile_seq] = {
                    "id": self._profile_seq,
                    "employee_id": employee_id,
                    "code": self.data.employees[employee_id].code,
                    "home_store_id": store_id,
                    "full_name": name,
                    "employment_status": "ACTIVE" if status == "ACTIVE" else "INACTIVE",
                    "phone": None,
                    "email": None,
                    "national_id": None,
                    "date_of_birth": None,
                    "gender": None,
                    "job_title": None,
                    "recommended_role": role,
                    "employment_type": "FULL_TIME",
                    "primary_shift": "ROTATING",
                    "hire_date": None,
                    "address": None,
                    "emergency_contact_name": None,
                    "emergency_contact_phone": None,
                    "hr_notes": None,
                }
        return next(e for e in self.list_employees(conn) if e.id == employee_id)

    def reset_employee_password(self, conn, employee_id, password_hash):
        self.data.employee_password_hashes[employee_id] = password_hash
        self.data.employee_passwords.pop(self.data.employees[employee_id].username, None)
        self.data.employee_auth_versions[employee_id] = self.data.employee_auth_versions.get(employee_id, 0) + 1
        self.data.employee_must_change_password[employee_id] = True

    def list_promotions(self, conn, store_id=None, lock=False):
        return [
            p
            for p in self.data.promotions.values()
            if store_id is None or p.store_id in (None, store_id)
        ]

    def save_promotion(self, conn, policy):
        policy = replace(policy, id=policy.id or self.data.next_id("promotion"))
        self.data.promotions[policy.id] = policy
        return policy

    def audit(self, conn, actor, action, entity_id):
        self.data.management_audit.append(
            (actor.employee_id, actor.store_id, action, entity_id)
        )
        self.audit_timestamps.append(datetime.now(timezone.utc).replace(microsecond=0))

    def list_audit_logs(
        self,
        conn,
        *,
        store_id=None,
        action=None,
        allowed_actions=None,
        limit=100,
    ):
        allowed_set = set(allowed_actions) if allowed_actions is not None else None
        now = datetime.now(timezone.utc).replace(microsecond=0)
        items = []
        total = len(self.data.management_audit)
        for idx in range(total - 1, -1, -1):
            emp_id, st_id, act, ent_id = self.data.management_audit[idx]
            if store_id is not None and st_id != store_id:
                continue
            if action and act != action:
                continue
            if allowed_set is not None and act not in allowed_set:
                continue
            emp = self.data.employees.get(emp_id)
            st = self.data.stores.get(st_id)
            ts = self.audit_timestamps[idx] if idx < len(self.audit_timestamps) else now
            items.append(
                {
                    "id": idx + 1,
                    "employee_id": emp_id,
                    "store_id": st_id,
                    "action": act,
                    "entity_id": ent_id,
                    "created_at": ts,
                    "actor_name": emp.full_name if emp else f"NV#{emp_id}",
                    "actor_username": emp.username if emp else "",
                    "actor_role": str(emp.role) if emp else "STAFF",
                    "store_name": st.name if st else f"Store #{st_id}",
                }
            )
            if len(items) >= max(1, min(int(limit), 300)):
                break
        return items

    def customer_credentials(self, conn, *, username=None, account_id=None, lock=False):
        customer = next(
            (
                c
                for c in self.data.customers.values()
                if (
                    username is not None
                    and c.account.username.casefold() == username.casefold()
                )
                or c.account.id == account_id
            ),
            None,
        )
        if (
            customer is None
            or customer.status != CustomerStatus.ACTIVE
            or customer.account.status != AccountStatus.ACTIVE
        ):
            return None
        password_hash = self.data.customer_password_hashes.get(customer.account.id)
        if password_hash is None:
            return None
        return (
            CustomerSession(
                customer.id,
                customer.account.id,
                customer.full_name,
                customer.account.username,
                self.auth_versions.get(customer.account.id, 0),
            ),
            password_hash,
        )

    def customer_snapshot(self, conn, principal):
        c = self.data.get_customer(principal.customer_id)
        account = c.account
        history = [
            {
                "code": t.code,
                "type": str(t.type),
                "amount": t.amount,
                "method": str(t.method),
                "created_at": t.created_at,
                "store_name": self.data.get_store(
                    self.data.transaction_stores.get(
                        t.id, self.data.employees[t.employee_id].store_id
                    )
                ).name,
            }
            for t in self.data.transactions_for_account(account.id)
        ][:100]
        sessions = []
        for u in sorted(self.data.sessions.values(), key=lambda u: u.id, reverse=True):
            if u.customer_id == c.id:
                m = self.data.machines[u.machine_id]
                sessions.append(
                    dict(
                        code=u.code,
                        machine_code=m.code,
                        store_name=self.data.get_store(m.store_id).name,
                        started_at=u.started_at,
                        ended_at=u.ended_at,
                        hourly_rate=u.hourly_rate,
                        status=str(u.status),
                        cost=u.cost,
                    )
                )
        invoices = [
            dict(
                id=i.id,
                code=i.code,
                usage_cost=i.usage_cost,
                settlement_amount=i.settlement_amount,
                bonus_used=self.data.invoice_bonus.get(i.id, 0),
                status=str(i.status),
                created_at=i.created_at,
                store_name=self.data.get_store(i.store_id).name,
            )
            for i in sorted(
                self.data.invoices.values(), key=lambda i: i.id, reverse=True
            )
            if i.customer_id == c.id
        ][:100]
        return dict(
            profile=principal,
            wallet=dict(
                account_code=account.code,
                balance=account.balance,
                bonus_balance=account.bonus_balance,
                cash_balance=account.cash_balance,
                phone=c.phone,
            ),
            transactions=history,
            sessions=sessions[:100],
            invoices=invoices,
        )

"""Application service for VIP / Couple / Super-VIP / Standard Seat Reservations with auto-expiry."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import secrets
from threading import RLock
from typing import Any

from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import MachineStatus, Role
from cyberhub_manager.domain.exceptions import (
    ConflictError,
    NotFoundError,
    PermissionDeniedError,
    ValidationError,
)
from cyberhub_manager.domain.policies import CustomerSession, Permission, can
from cyberhub_manager.infrastructure.database.transaction import transaction
from cyberhub_manager.infrastructure.repositories.seat_reservation_repository import (
    MySqlSeatReservationRepository,
)

MAX_ACTIVE_RESERVATIONS_PER_CUSTOMER = 2
MIN_DEPOSIT_VND = 10_000
MIN_HOLD_MINUTES = 5
MAX_HOLD_MINUTES = 15

_ESPORT_STAGE_CODES = frozenset({
    "PC37", "PC38", "PC39", "PC40", "PC41",
    "PC42", "PC43", "PC44", "PC45", "PC46",
    "HD21", "HD22", "HD23", "HD24", "HD25",
    "HD26", "HD27", "HD28", "HD29", "HD30",
})
_STREAMER_STUDIO_CODES = frozenset({"PC47", "PC48", "HD31", "HD32"})


def is_esport_stage_machine(
    machine_code: str,
    name: str,
    room_type: str,
    hourly_rate: int,
) -> bool:
    """Return True if this workstation belongs to the 5v5 Esport Tournament Stage (full-room buyout)."""
    if str(room_type) != "SUPER_VIP":
        return False
    code_up = str(machine_code or "").upper()
    name_low = str(name or "").lower()
    if "streamer" in name_low or "5090" in name_low or int(hourly_rate) >= 50_000 or code_up in _STREAMER_STUDIO_CODES:
        return False
    return (
        "stage" in name_low
        or "esport" in name_low
        or "5v5" in name_low
        or "540" in name_low
        or int(hourly_rate) >= 38_000
        or code_up in _ESPORT_STAGE_CODES
    )


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _as_utc(value: datetime | None) -> datetime:
    if value is None:
        return _utc_now()
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _naive_utc(value: datetime) -> datetime:
    return _as_utc(value).replace(tzinfo=None)


def _generate_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "RES" + "".join(secrets.choice(alphabet) for _ in range(7))


@dataclass(slots=True)
class SeatReservationRecord:
    id: int
    code: str
    store_id: int
    machine_id: int
    machine_code: str
    machine_name: str
    customer_id: int
    account_id: int
    customer_name: str
    room_type: str
    status: str  # "PENDING_DEPOSIT" | "CONFIRMED" | "CHECKED_IN" | "CANCELLED" | "EXPIRED"
    deposit_amount: int
    deposit_method: str  # "WALLET" | "VIETQR"
    payment_intent_id: int | None
    hold_minutes: int
    reserved_for_at: datetime
    expires_at: datetime
    checked_in_session_id: int | None
    note: str | None
    created_by_employee_id: int | None
    cancelled_by_employee_id: int | None
    cancel_reason: str | None
    created_at: datetime
    updated_at: datetime
    booking_scope: str = "SINGLE_SEAT"  # "SINGLE_SEAT" | "ESPORT_ROOM"
    covered_machine_codes: tuple[str, ...] = ()


def _row_to_record(row: dict[str, Any]) -> SeatReservationRecord:
    return SeatReservationRecord(
        id=int(row["id"]),
        code=str(row["code"]),
        store_id=int(row["store_id"]),
        machine_id=int(row["machine_id"]),
        machine_code=str(row["machine_code"]),
        machine_name=str(row["machine_name"]),
        customer_id=int(row["customer_id"]),
        account_id=int(row["account_id"]),
        customer_name=str(row["customer_name"]),
        room_type=str(row["room_type"]),
        status=str(row["status"]),
        deposit_amount=int(row["deposit_amount"]),
        deposit_method=str(row["deposit_method"]),
        payment_intent_id=int(row["payment_intent_id"]) if row.get("payment_intent_id") is not None else None,
        hold_minutes=int(row["hold_minutes"]),
        reserved_for_at=_as_utc(row["reserved_for_at"]),
        expires_at=_as_utc(row["expires_at"]),
        checked_in_session_id=(
            int(row["checked_in_session_id"]) if row.get("checked_in_session_id") is not None else None
        ),
        note=row.get("note"),
        created_by_employee_id=(
            int(row["created_by_employee_id"]) if row.get("created_by_employee_id") is not None else None
        ),
        cancelled_by_employee_id=(
            int(row["cancelled_by_employee_id"]) if row.get("cancelled_by_employee_id") is not None else None
        ),
        cancel_reason=row.get("cancel_reason"),
        created_at=_as_utc(row["created_at"]),
        updated_at=_as_utc(row["updated_at"]),
        booking_scope=(
            "ESPORT_ROOM"
            if (
                str(row.get("machine_code", "")).upper() in _ESPORT_STAGE_CODES
                or "esport" in str(row.get("machine_name", "")).lower()
                or "5v5" in str(row.get("machine_name", "")).lower()
                or "stage" in str(row.get("machine_name", "")).lower()
            )
            else "SINGLE_SEAT"
        ),
        covered_machine_codes=(str(row["machine_code"]),),
    )


class SeatReservationService:
    """Manages seat reservations with wallet/VietQR deposit holds, staff check-in & automatic expiry."""

    def __init__(
        self,
        *,
        services: Any,
        vietqr: Any = None,
        memory: bool = True,
        lock: RLock | None = None,
        repository: MySqlSeatReservationRepository | None = None,
    ) -> None:
        self._services = services
        self._vietqr = vietqr
        self._memory = memory
        self._lock = lock or RLock()
        self._repo = repository or MySqlSeatReservationRepository()
        self._records: dict[int, SeatReservationRecord] = {}
        self._next_id = 1

    @staticmethod
    def recommended_deposit(room_type: str, hourly_rate: int) -> int:
        base = max(MIN_DEPOSIT_VND, int(hourly_rate))
        if room_type == "SUPER_VIP":
            return max(35_000, base)
        if room_type == "COUPLE":
            return max(25_000, base)
        if room_type == "VIP":
            return max(20_000, base)
        return max(MIN_DEPOSIT_VND, base)

    def _resolve_machine_and_room(self, store_id: int, machine_id: int) -> tuple[Any, str]:
        machines = self._services.machines.list_machines(store_id)
        machine = next(
            (m for m in machines if int(getattr(m, "machine_id", getattr(m, "id", 0))) == int(machine_id)),
            None,
        )
        if machine is None or not getattr(machine, "is_active", True):
            raise NotFoundError("Không tìm thấy máy trạm hợp lệ tại cơ sở này")
        mid = int(getattr(machine, "machine_id", getattr(machine, "id", 0)))
        room_type = getattr(machine, "room_type", None) or "STANDARD"
        mgmt_repo = getattr(getattr(self._services, "management", None), "_repo", None)
        if mgmt_repo is not None and hasattr(mgmt_repo, "room_types"):
            room_type = str(mgmt_repo.room_types.get(mid, room_type))
        elif room_type == "STANDARD":
            rate = int(machine.hourly_rate)
            if rate >= 30_000:
                room_type = "SUPER_VIP"
            elif rate >= 24_000:
                room_type = "COUPLE"
            elif rate >= 18_000:
                room_type = "VIP"
        return machine, room_type

    def list_esport_stage_machines(self, store_id: int) -> list[tuple[Any, int, str, str, int]]:
        """Return sorted list of `(machine, mid, code, name, rate)` belonging to store's 5v5 Esport Stage."""
        machines = self._services.machines.list_machines(store_id)
        mgmt_repo = getattr(getattr(self._services, "management", None), "_repo", None)
        room_types = getattr(mgmt_repo, "room_types", {}) if mgmt_repo is not None else {}
        stage: list[tuple[Any, int, str, str, int]] = []
        for m in machines:
            if not getattr(m, "is_active", True):
                continue
            mid = int(getattr(m, "machine_id", getattr(m, "id", 0)))
            code = str(getattr(m, "machine_code", getattr(m, "code", f"PC{mid:02d}")))
            name = str(getattr(m, "name", code))
            rate = int(getattr(m, "hourly_rate", 0))
            rtype = str(room_types.get(mid, getattr(m, "room_type", "STANDARD") or "STANDARD"))
            if rtype == "STANDARD" and rate >= 30_000:
                rtype = "SUPER_VIP"
            if is_esport_stage_machine(code, name, rtype, rate):
                stage.append((m, mid, code, name, rate))
        stage.sort(key=lambda item: (len(item[2]), item[2]))
        return stage

    def _hydrate_scope(self, rec: SeatReservationRecord) -> SeatReservationRecord:
        stage = self.list_esport_stage_machines(rec.store_id)
        stage_ids = {item[1] for item in stage}
        if rec.machine_id in stage_ids and stage:
            rec.booking_scope = "ESPORT_ROOM"
            rec.covered_machine_codes = tuple(item[2] for item in stage)
        else:
            rec.booking_scope = "SINGLE_SEAT"
            rec.covered_machine_codes = (rec.machine_code,)
        return rec

    def recommended_deposit_for_machine(
        self, store_id: int, machine_code: str, name: str, room_type: str, hourly_rate: int
    ) -> tuple[int, str, list[str]]:
        """Return `(deposit_amount, booking_scope, covered_codes)` — full-room buyout for Esport 5v5 Stage."""
        if is_esport_stage_machine(machine_code, name, room_type, hourly_rate):
            stage = self.list_esport_stage_machines(store_id)
            if stage:
                total_rate = sum(item[4] for item in stage)
                return max(MIN_DEPOSIT_VND, total_rate), "ESPORT_ROOM", [item[2] for item in stage]
        return self.recommended_deposit(room_type, hourly_rate), "SINGLE_SEAT", [machine_code]

    def _customer_wallet_balance(self, customer: CustomerSession) -> int:
        dash = self._services.portal.dashboard(customer, days=7, store_id=None)
        wallet = dash.get("wallet") if isinstance(dash, dict) else None
        if isinstance(wallet, dict):
            return int(wallet.get("cash_balance", wallet.get("balance", 0)))
        if wallet is not None:
            return int(getattr(wallet, "cash_balance", getattr(wallet, "balance", 0)))
        return 0

    def _seed_memory_record(self, rec: SeatReservationRecord) -> SeatReservationRecord:
        with self._lock:
            rec.id = self._next_id
            self._next_id += 1
            self._records[rec.id] = rec
            return rec

    def expire_overdue(self, *, now: datetime | None = None) -> list[SeatReservationRecord]:
        """Automatically release all overdue PENDING_DEPOSIT or CONFIRMED reservations."""
        current = _as_utc(now) if now is not None else _utc_now()
        if self._memory:
            expired: list[SeatReservationRecord] = []
            with self._lock:
                for rec in self._records.values():
                    if rec.status in ("PENDING_DEPOSIT", "CONFIRMED") and rec.expires_at <= current:
                        rec.status = "EXPIRED"
                        rec.cancel_reason = rec.cancel_reason or "Tự động giải phóng do hết thời hạn giữ chỗ"
                        rec.updated_at = current
                        expired.append(rec)
            return expired

        with transaction() as conn:
            rows = self._repo.select_overdue(conn, _naive_utc(current))
            if not rows:
                return []
            ids = [int(r["id"]) for r in rows]
            self._repo.mark_expired_batch(conn, ids)
            results: list[SeatReservationRecord] = []
            for row in rows:
                rec = _row_to_record(row)
                rec.status = "EXPIRED"
                rec.cancel_reason = rec.cancel_reason or "Tự động giải phóng do hết thời hạn giữ chỗ"
                rec.updated_at = current
                results.append(rec)
            return results

    def list_active_by_store(self, store_id: int) -> dict[int, SeatReservationRecord]:
        """Return `{machine_id: active_reservation}` after releasing any overdue holds (expands ESPORT_ROOM to all 10 seats)."""
        self.expire_overdue()
        if self._memory:
            with self._lock:
                active = [
                    self._hydrate_scope(rec)
                    for rec in self._records.values()
                    if rec.store_id == int(store_id) and rec.status in ("PENDING_DEPOSIT", "CONFIRMED")
                ]
        else:
            with transaction() as conn:
                rows = self._repo.list_by_store(conn, store_id, active_only=True, limit=200)
                active = [self._hydrate_scope(_row_to_record(r)) for r in rows]

        mapping: dict[int, SeatReservationRecord] = {}
        stage_machines = self.list_esport_stage_machines(store_id)
        stage_ids = [item[1] for item in stage_machines]
        for rec in active:
            mapping[rec.machine_id] = rec
            if rec.booking_scope == "ESPORT_ROOM" and stage_ids:
                for sid in stage_ids:
                    mapping[sid] = rec
        return mapping

    def list_for_store(
        self, store_id: int, *, active_only: bool = False, limit: int = 60
    ) -> list[SeatReservationRecord]:
        self.expire_overdue()
        if self._memory:
            with self._lock:
                items = [
                    self._hydrate_scope(rec)
                    for rec in self._records.values()
                    if rec.store_id == int(store_id)
                    and (not active_only or rec.status in ("PENDING_DEPOSIT", "CONFIRMED"))
                ]
                items.sort(key=lambda r: r.created_at, reverse=True)
                return items[:limit]
        with transaction() as conn:
            return [
                self._hydrate_scope(_row_to_record(r))
                for r in self._repo.list_by_store(conn, store_id, active_only=active_only, limit=limit)
            ]

    def list_for_customer(self, customer_id: int, *, limit: int = 25) -> list[SeatReservationRecord]:
        self.expire_overdue()
        if self._memory:
            with self._lock:
                items = [
                    self._hydrate_scope(rec)
                    for rec in self._records.values()
                    if rec.customer_id == int(customer_id)
                ]
                items.sort(key=lambda r: r.created_at, reverse=True)
                return items[:limit]
        with transaction() as conn:
            return [
                self._hydrate_scope(_row_to_record(r))
                for r in self._repo.list_by_customer(conn, customer_id, limit=limit)
            ]

    def create_for_customer(
        self,
        customer: CustomerSession,
        *,
        store_id: int,
        machine_id: int,
        deposit_method: str = "WALLET",
        hold_minutes: int = MAX_HOLD_MINUTES,
        note: str | None = None,
    ) -> tuple[SeatReservationRecord, Any | None]:
        """Create a customer seat reservation with WALLET check or dynamic VietQR deposit intent."""
        self.expire_overdue()
        if hold_minutes < MIN_HOLD_MINUTES or hold_minutes > MAX_HOLD_MINUTES:
            raise ValidationError(
                field_errors={"hold_minutes": f"Thời gian giữ máy từ {MIN_HOLD_MINUTES} đến tối đa {MAX_HOLD_MINUTES} phút"}
            )
        method = str(deposit_method or "WALLET").upper()
        if method not in ("WALLET", "VIETQR"):
            raise ValidationError(field_errors={"deposit_method": "Chọn phương thức cọc WALLET hoặc VIETQR"})

        clean_note = (note or "").strip()[:255] or None
        machine, room_type = self._resolve_machine_and_room(store_id, machine_id)
        mid = int(getattr(machine, "machine_id", getattr(machine, "id", machine_id)))
        m_code = str(getattr(machine, "machine_code", getattr(machine, "code", f"PC{mid:02d}")))
        m_name = str(getattr(machine, "name", m_code))

        booking_scope = "SINGLE_SEAT"
        covered_codes: tuple[str, ...] = (m_code,)
        check_machine_ids: set[int] = {mid}

        if is_esport_stage_machine(m_code, m_name, room_type, int(machine.hourly_rate)):
            stage = self.list_esport_stage_machines(store_id)
            if stage:
                busy_codes = [item[2] for item in stage if item[0].status != MachineStatus.AVAILABLE]
                if busy_codes:
                    raise ConflictError(
                        f"Sân khấu Esport 5v5 chỉ hỗ trợ đặt bao trọn cả {len(stage)} máy. "
                        f"Hiện có {len(busy_codes)} máy đang bận ({', '.join(busy_codes[:4])})."
                    )
                # Anchor atomically to the lead Esport machine so MySQL UNIQUE(active_machine_slot) prevents races!
                lead_m, lead_mid, lead_code, lead_name, _ = stage[0]
                machine, mid, m_code, m_name = lead_m, lead_mid, lead_code, lead_name
                booking_scope = "ESPORT_ROOM"
                covered_codes = tuple(item[2] for item in stage)
                check_machine_ids = {item[1] for item in stage}
                deposit_amount = max(MIN_DEPOSIT_VND, sum(item[4] for item in stage))
            else:
                if machine.status != MachineStatus.AVAILABLE:
                    raise ConflictError(f"Máy {m_code} hiện không ở trạng thái sẵn sàng để đặt giữ chỗ")
                deposit_amount = self.recommended_deposit(room_type, int(machine.hourly_rate))
        else:
            if machine.status != MachineStatus.AVAILABLE:
                raise ConflictError(f"Máy {m_code} hiện không ở trạng thái sẵn sàng để đặt giữ chỗ")
            deposit_amount = self.recommended_deposit(room_type, int(machine.hourly_rate))

        now = _utc_now()
        payment_intent: Any | None = None

        if method == "WALLET":
            balance = self._customer_wallet_balance(customer)
            if balance < deposit_amount:
                raise ConflictError(
                    f"Số dư ví hiện tại ({balance:,} ₫) chưa đủ mức cọc giữ chỗ ({deposit_amount:,} ₫). "
                    "Hãy chọn phương thức cọc chuyển khoản VietQR hoặc nạp thêm ví."
                )
            initial_status = "CONFIRMED"
            expires_at = now + timedelta(minutes=hold_minutes)
        else:
            if self._vietqr is None:
                raise ConflictError("Cổng thanh toán VietQR hiện chưa được cấu hình")
            payment_intent = self._vietqr.create_topup_intent(
                store_id=store_id,
                amount=deposit_amount,
                customer_id=customer.customer_id,
                account_id=customer.account_id,
                customer_name=customer.full_name,
                ttl_minutes=15,
            )
            initial_status = "PENDING_DEPOSIT"
            expires_at = now + timedelta(minutes=15)

        if self._memory:
            with self._lock:
                for rec in self._records.values():
                    if rec.machine_id in check_machine_ids and rec.status in ("PENDING_DEPOSIT", "CONFIRMED"):
                        if booking_scope == "ESPORT_ROOM":
                            raise ConflictError(
                                f"Sân khấu Esport 5v5 hiện đã được hội viên khác đặt bao trọn cả {len(covered_codes)} máy"
                            )
                        raise ConflictError(f"Máy {m_code} hiện đã có hội viên khác đặt giữ chỗ")
                active_mine = sum(
                    1
                    for rec in self._records.values()
                    if rec.customer_id == customer.customer_id
                    and rec.store_id == int(store_id)
                    and rec.status in ("PENDING_DEPOSIT", "CONFIRMED")
                )
                if active_mine >= MAX_ACTIVE_RESERVATIONS_PER_CUSTOMER:
                    raise ConflictError(
                        f"Mỗi hội viên chỉ được giữ tối đa {MAX_ACTIVE_RESERVATIONS_PER_CUSTOMER} máy cùng lúc tại một cơ sở"
                    )
                rec = SeatReservationRecord(
                    id=self._next_id,
                    code=_generate_code(),
                    store_id=int(store_id),
                    machine_id=mid,
                    machine_code=m_code,
                    machine_name=m_name,
                    customer_id=customer.customer_id,
                    account_id=customer.account_id,
                    customer_name=customer.full_name,
                    room_type=room_type,
                    status=initial_status,
                    deposit_amount=deposit_amount,
                    deposit_method=method,
                    payment_intent_id=int(payment_intent.id) if payment_intent is not None else None,
                    hold_minutes=hold_minutes,
                    reserved_for_at=now,
                    expires_at=expires_at,
                    checked_in_session_id=None,
                    note=clean_note,
                    created_by_employee_id=None,
                    cancelled_by_employee_id=None,
                    cancel_reason=None,
                    created_at=now,
                    updated_at=now,
                    booking_scope=booking_scope,
                    covered_machine_codes=covered_codes,
                )
                self._next_id += 1
                self._records[rec.id] = rec
                return rec, payment_intent

        with transaction() as conn:
            for check_mid in check_machine_ids:
                if self._repo.get_active_for_machine(conn, check_mid) is not None:
                    if booking_scope == "ESPORT_ROOM":
                        raise ConflictError(
                            f"Sân khấu Esport 5v5 hiện đã được hội viên khác đặt bao trọn cả {len(covered_codes)} máy"
                        )
                    raise ConflictError(f"Máy {m_code} hiện đã có hội viên khác đặt giữ chỗ")
            if self._repo.count_active_for_customer(conn, customer.customer_id, store_id) >= MAX_ACTIVE_RESERVATIONS_PER_CUSTOMER:
                raise ConflictError(
                    f"Mỗi hội viên chỉ được giữ tối đa {MAX_ACTIVE_RESERVATIONS_PER_CUSTOMER} máy cùng lúc tại một cơ sở"
                )
            new_id = self._repo.insert(
                conn,
                code=_generate_code(),
                store_id=store_id,
                machine_id=mid,
                customer_id=customer.customer_id,
                account_id=customer.account_id,
                room_type=room_type,
                status=initial_status,
                deposit_amount=deposit_amount,
                deposit_method=method,
                payment_intent_id=int(payment_intent.id) if payment_intent is not None else None,
                hold_minutes=hold_minutes,
                reserved_for_at_utc=_naive_utc(now),
                expires_at_utc=_naive_utc(expires_at),
                note=clean_note,
                created_by_employee_id=None,
            )
            row = self._repo.get_by_id(conn, new_id)
            assert row is not None
            return self._hydrate_scope(_row_to_record(row)), payment_intent

    def create_for_staff(
        self,
        actor: EmployeeSession,
        *,
        machine_id: int,
        customer_id: int,
        hold_minutes: int = MAX_HOLD_MINUTES,
        note: str | None = None,
    ) -> SeatReservationRecord:
        """Staff / Manager creates a confirmed seat hold on behalf of an existing customer."""
        if not can(actor.role, Permission.OPERATE):
            raise PermissionDeniedError("Vai trò của bạn không có quyền đặt giữ chỗ hộ khách")
        self.expire_overdue()
        if hold_minutes < MIN_HOLD_MINUTES or hold_minutes > MAX_HOLD_MINUTES:
            raise ValidationError(
                field_errors={"hold_minutes": f"Thời gian giữ máy từ {MIN_HOLD_MINUTES} đến tối đa {MAX_HOLD_MINUTES} phút"}
            )

        machine, room_type = self._resolve_machine_and_room(actor.store_id, machine_id)
        mid = int(getattr(machine, "machine_id", getattr(machine, "id", machine_id)))
        m_code = str(getattr(machine, "machine_code", getattr(machine, "code", f"PC{mid:02d}")))
        m_name = str(getattr(machine, "name", m_code))

        booking_scope = "SINGLE_SEAT"
        covered_codes: tuple[str, ...] = (m_code,)
        check_machine_ids: set[int] = {mid}

        if is_esport_stage_machine(m_code, m_name, room_type, int(machine.hourly_rate)):
            stage = self.list_esport_stage_machines(actor.store_id)
            if stage:
                busy_codes = [item[2] for item in stage if item[0].status != MachineStatus.AVAILABLE]
                if busy_codes:
                    raise ConflictError(
                        f"Sân khấu Esport 5v5 chỉ hỗ trợ đặt bao trọn cả {len(stage)} máy. "
                        f"Hiện có {len(busy_codes)} máy đang bận ({', '.join(busy_codes[:4])})."
                    )
                lead_m, lead_mid, lead_code, lead_name, _ = stage[0]
                machine, mid, m_code, m_name = lead_m, lead_mid, lead_code, lead_name
                booking_scope = "ESPORT_ROOM"
                covered_codes = tuple(item[2] for item in stage)
                check_machine_ids = {item[1] for item in stage}
                deposit_amount = max(MIN_DEPOSIT_VND, sum(item[4] for item in stage))
            else:
                if machine.status != MachineStatus.AVAILABLE:
                    raise ConflictError(f"Máy {m_code} hiện không ở trạng thái sẵn sàng")
                deposit_amount = self.recommended_deposit(room_type, int(machine.hourly_rate))
        else:
            if machine.status != MachineStatus.AVAILABLE:
                raise ConflictError(f"Máy {m_code} hiện không ở trạng thái sẵn sàng")
            deposit_amount = self.recommended_deposit(room_type, int(machine.hourly_rate))

        summary = self._services.customers.get_customer_summary(customer_id)
        if summary is None:
            raise NotFoundError("Không tìm thấy hội viên được chọn")
        cust_id = int(getattr(summary, "customer_id", getattr(getattr(summary, "customer", None), "id", customer_id)))
        acc_id = int(getattr(summary, "account_id", getattr(getattr(summary, "account", None), "id", 0)))
        cust_name = str(getattr(summary, "full_name", getattr(getattr(summary, "customer", None), "full_name", "")))

        now = _utc_now()
        expires_at = now + timedelta(minutes=hold_minutes)
        clean_note = (note or "").strip()[:255] or None

        if self._memory:
            with self._lock:
                for rec in self._records.values():
                    if rec.machine_id in check_machine_ids and rec.status in ("PENDING_DEPOSIT", "CONFIRMED"):
                        if booking_scope == "ESPORT_ROOM":
                            raise ConflictError(
                                f"Sân khấu Esport 5v5 đã có lịch đặt bao trọn cả {len(covered_codes)} máy"
                            )
                        raise ConflictError(f"Máy {m_code} đã có lịch giữ chỗ đang hoạt động")
                rec = SeatReservationRecord(
                    id=self._next_id,
                    code=_generate_code(),
                    store_id=actor.store_id,
                    machine_id=mid,
                    machine_code=m_code,
                    machine_name=m_name,
                    customer_id=cust_id,
                    account_id=acc_id,
                    customer_name=cust_name,
                    room_type=room_type,
                    status="CONFIRMED",
                    deposit_amount=deposit_amount,
                    deposit_method="WALLET",
                    payment_intent_id=None,
                    hold_minutes=hold_minutes,
                    reserved_for_at=now,
                    expires_at=expires_at,
                    checked_in_session_id=None,
                    note=clean_note,
                    created_by_employee_id=actor.employee_id,
                    cancelled_by_employee_id=None,
                    cancel_reason=None,
                    created_at=now,
                    updated_at=now,
                    booking_scope=booking_scope,
                    covered_machine_codes=covered_codes,
                )
                self._next_id += 1
                self._records[rec.id] = rec
                return rec

        with transaction() as conn:
            for check_mid in check_machine_ids:
                if self._repo.get_active_for_machine(conn, check_mid) is not None:
                    if booking_scope == "ESPORT_ROOM":
                        raise ConflictError(
                            f"Sân khấu Esport 5v5 đã có lịch đặt bao trọn cả {len(covered_codes)} máy"
                        )
                    raise ConflictError(f"Máy {m_code} đã có lịch giữ chỗ đang hoạt động")
            new_id = self._repo.insert(
                conn,
                code=_generate_code(),
                store_id=actor.store_id,
                machine_id=mid,
                customer_id=cust_id,
                account_id=acc_id,
                room_type=room_type,
                status="CONFIRMED",
                deposit_amount=deposit_amount,
                deposit_method="WALLET",
                payment_intent_id=None,
                hold_minutes=hold_minutes,
                reserved_for_at_utc=_naive_utc(now),
                expires_at_utc=_naive_utc(expires_at),
                note=clean_note,
                created_by_employee_id=actor.employee_id,
            )
            row = self._repo.get_by_id(conn, new_id)
            assert row is not None
            return self._hydrate_scope(_row_to_record(row))

    def on_payment_intent_settled(self, payment_intent_id: int) -> SeatReservationRecord | None:
        """Promote any PENDING_DEPOSIT reservation linked to `payment_intent_id` -> CONFIRMED."""
        now = _utc_now()
        if self._memory:
            with self._lock:
                for rec in self._records.values():
                    if rec.payment_intent_id == int(payment_intent_id) and rec.status == "PENDING_DEPOSIT":
                        rec.status = "CONFIRMED"
                        rec.expires_at = now + timedelta(minutes=rec.hold_minutes)
                        rec.updated_at = now
                        return self._hydrate_scope(rec)
                return None

        with transaction() as conn:
            row = self._repo.get_by_payment_intent(conn, payment_intent_id, for_update=True)
            if row is None or str(row["status"]) != "PENDING_DEPOSIT":
                return None
            self._repo.mark_confirmed(conn, int(row["id"]))
            updated = self._repo.get_by_id(conn, int(row["id"]))
            return self._hydrate_scope(_row_to_record(updated)) if updated is not None else None

    def check_in_by_staff(
        self, actor: EmployeeSession, reservation_id: int
    ) -> tuple[SeatReservationRecord, Any]:
        """Confirm customer arrival: open live usage session on the reserved machine and mark CHECKED_IN."""
        if not can(actor.role, Permission.OPERATE):
            raise PermissionDeniedError("Vai trò của bạn không có quyền check-in mở máy")
        self.expire_overdue()

        if self._memory:
            with self._lock:
                rec = self._records.get(int(reservation_id))
                if rec is None:
                    raise NotFoundError("Không tìm thấy phiếu đặt giữ chỗ")
                if actor.role != Role.DIRECTOR and rec.store_id != actor.store_id:
                    raise PermissionDeniedError("Phiếu giữ chỗ không thuộc cơ sở hiện tại")
                if rec.status == "PENDING_DEPOSIT":
                    raise ConflictError("Phiếu đặt chỗ chưa hoàn tất tiền cọc VietQR")
                if rec.status != "CONFIRMED":
                    raise ConflictError(f"Phiếu đặt chỗ đang ở trạng thái {rec.status}, không thể check-in")
                session_summary = self._services.sessions.open_session(rec.customer_id, rec.machine_id, actor)
                rec.status = "CHECKED_IN"
                rec.checked_in_session_id = int(
                    getattr(session_summary, "session_id", getattr(getattr(session_summary, "session", None), "id", 0))
                )
                rec.updated_at = _utc_now()
                return rec, session_summary

        with transaction() as conn:
            row = self._repo.get_by_id(conn, reservation_id, for_update=True)
            if row is None:
                raise NotFoundError("Không tìm thấy phiếu đặt giữ chỗ")
            rec = _row_to_record(row)
            if actor.role != Role.DIRECTOR and rec.store_id != actor.store_id:
                raise PermissionDeniedError("Phiếu giữ chỗ không thuộc cơ sở hiện tại")
            if rec.status == "PENDING_DEPOSIT":
                raise ConflictError("Phiếu đặt chỗ chưa hoàn tất tiền cọc VietQR")
            if rec.status != "CONFIRMED":
                raise ConflictError(f"Phiếu đặt chỗ đang ở trạng thái {rec.status}, không thể check-in")
        # Open session via transactional SessionService (commits atomically), then record checked-in status.
        session_summary = self._services.sessions.open_session(rec.customer_id, rec.machine_id, actor)
        sess_id = int(
            getattr(session_summary, "session_id", getattr(getattr(session_summary, "session", None), "id", 0))
        )
        with transaction() as conn:
            self._repo.mark_checked_in(conn, reservation_id, sess_id)
            updated = self._repo.get_by_id(conn, reservation_id)
            assert updated is not None
            return _row_to_record(updated), session_summary

    def cancel_by_customer(
        self, customer: CustomerSession, reservation_id: int, *, reason: str | None = None
    ) -> SeatReservationRecord:
        self.expire_overdue()
        clean_reason = (reason or "Hội viên tự hủy đặt giữ chỗ").strip()[:255]
        now = _utc_now()

        if self._memory:
            with self._lock:
                rec = self._records.get(int(reservation_id))
                if rec is None:
                    raise NotFoundError("Không tìm thấy phiếu đặt giữ chỗ")
                if rec.customer_id != customer.customer_id:
                    raise PermissionDeniedError("Bạn chỉ được hủy phiếu đặt chỗ của chính mình")
                if rec.status not in ("PENDING_DEPOSIT", "CONFIRMED"):
                    raise ConflictError(f"Không thể hủy phiếu đang ở trạng thái {rec.status}")
                rec.status = "CANCELLED"
                rec.cancel_reason = clean_reason
                rec.updated_at = now
                if rec.payment_intent_id and self._vietqr is not None:
                    try:
                        self._vietqr.cancel_intent(
                            rec.payment_intent_id, customer_account_id=customer.account_id
                        )
                    except Exception:  # noqa: BLE001
                        pass
                return rec

        with transaction() as conn:
            row = self._repo.get_by_id(conn, reservation_id, for_update=True)
            if row is None:
                raise NotFoundError("Không tìm thấy phiếu đặt giữ chỗ")
            rec = _row_to_record(row)
            if rec.customer_id != customer.customer_id:
                raise PermissionDeniedError("Bạn chỉ được hủy phiếu đặt chỗ của chính mình")
            if rec.status not in ("PENDING_DEPOSIT", "CONFIRMED"):
                raise ConflictError(f"Không thể hủy phiếu đang ở trạng thái {rec.status}")
            self._repo.mark_cancelled(conn, reservation_id, cancelled_by_employee_id=None, cancel_reason=clean_reason)
            updated = self._repo.get_by_id(conn, reservation_id)
            assert updated is not None
            return _row_to_record(updated)

    def cancel_by_staff(
        self, actor: EmployeeSession, reservation_id: int, *, reason: str | None = None
    ) -> SeatReservationRecord:
        if not can(actor.role, Permission.OPERATE):
            raise PermissionDeniedError("Vai trò của bạn không có quyền hủy phiếu đặt chỗ")
        self.expire_overdue()
        clean_reason = (reason or "Nhân viên quầy giải phóng ghế đặt trước").strip()[:255]
        now = _utc_now()

        if self._memory:
            with self._lock:
                rec = self._records.get(int(reservation_id))
                if rec is None:
                    raise NotFoundError("Không tìm thấy phiếu đặt giữ chỗ")
                if actor.role != Role.DIRECTOR and rec.store_id != actor.store_id:
                    raise PermissionDeniedError("Phiếu đặt chỗ không thuộc cơ sở hiện tại")
                if rec.status not in ("PENDING_DEPOSIT", "CONFIRMED"):
                    raise ConflictError(f"Không thể hủy phiếu đang ở trạng thái {rec.status}")
                rec.status = "CANCELLED"
                rec.cancelled_by_employee_id = actor.employee_id
                rec.cancel_reason = clean_reason
                rec.updated_at = now
                return rec

        with transaction() as conn:
            row = self._repo.get_by_id(conn, reservation_id, for_update=True)
            if row is None:
                raise NotFoundError("Không tìm thấy phiếu đặt giữ chỗ")
            rec = _row_to_record(row)
            if actor.role != Role.DIRECTOR and rec.store_id != actor.store_id:
                raise PermissionDeniedError("Phiếu đặt chỗ không thuộc cơ sở hiện tại")
            if rec.status not in ("PENDING_DEPOSIT", "CONFIRMED"):
                raise ConflictError(f"Không thể hủy phiếu đang ở trạng thái {rec.status}")
            self._repo.mark_cancelled(
                conn,
                reservation_id,
                cancelled_by_employee_id=actor.employee_id,
                cancel_reason=clean_reason,
            )
            updated = self._repo.get_by_id(conn, reservation_id)
            assert updated is not None
            return _row_to_record(updated)

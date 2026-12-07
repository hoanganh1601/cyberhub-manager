"""Application service for VIP / Couple / Super-VIP / Standard Seat Reservations with auto-expiry."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import secrets
from threading import RLock
from typing import Any

from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import AccountStatus, CustomerStatus, MachineStatus, Role
from cyberhub_manager.domain.exceptions import (
    ConflictError,
    InsufficientBalanceError,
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

    @staticmethod
    def _estimate_sessions_cost(sessions: list[dict[str, Any]], now: datetime) -> int:
        total = 0
        for s in sessions:
            started_at = _as_utc(s.get("started_at"))
            rate = int(s.get("hourly_rate", 0) or 0)
            if rate <= 0:
                continue
            seconds = max(0, int((now - started_at).total_seconds()))
            minutes = max(1, (seconds + 59) // 60)
            total += (minutes * rate + 59) // 60
        return total

    def _memory_customer_running_cost(self, customer_id: int, now: datetime) -> int:
        data = getattr(getattr(self._services, "customers", None), "_data", None)
        if data is None or not hasattr(data, "active_session_for_customer"):
            return 0
        sess = data.active_session_for_customer(int(customer_id))
        if sess is None:
            return 0
        try:
            return max(0, int(sess.calculate_cost(now)))
        except Exception:  # noqa: BLE001
            return self._estimate_sessions_cost(
                [{"started_at": getattr(sess, "started_at", now), "hourly_rate": getattr(sess, "hourly_rate", 0)}],
                now,
            )

    def _memory_confirmed_hold_unlocked(
        self, customer_id: int, *, exclude_reservation_id: int | None = None
    ) -> int:
        cid = int(customer_id)
        ex_id = int(exclude_reservation_id) if exclude_reservation_id is not None else None
        return sum(
            int(rec.deposit_amount)
            for rec in self._records.values()
            if rec.customer_id == cid
            and rec.status == "CONFIRMED"
            and (ex_id is None or rec.id != ex_id)
        )

    def held_deposit_for_customer(
        self, customer_id: int, *, exclude_reservation_id: int | None = None
    ) -> int:
        """Return total deposit VND currently escrowed by CONFIRMED reservations for `customer_id`."""
        self.expire_overdue()
        if self._memory:
            with self._lock:
                return self._memory_confirmed_hold_unlocked(
                    customer_id, exclude_reservation_id=exclude_reservation_id
                )
        with transaction() as conn:
            return self._repo.sum_confirmed_deposits_for_customer(
                conn, int(customer_id), exclude_reservation_id=exclude_reservation_id
            )

    def get_active_for_machine(self, store_id: int, machine_id: int) -> SeatReservationRecord | None:
        """Return the active reservation locking `machine_id` (expands 10-seat Esport 5v5 buyout)."""
        active = self.list_active_by_store(store_id)
        return active.get(int(machine_id))

    def assert_machine_not_reserved(
        self,
        store_id: int,
        machine_id: int,
        *,
        action_label: str = "thao tác máy",
    ) -> None:
        """Raise ConflictError (409) when `machine_id` is locked by an active seat/room reservation."""
        res = self.get_active_for_machine(store_id, machine_id)
        if res is None:
            return
        if res.booking_scope == "ESPORT_ROOM":
            covered = ", ".join(res.covered_machine_codes)
            raise ConflictError(
                f"Không thể {action_label}: máy thuộc Sân khấu Esport 5v5 đang được đặt bao trọn "
                f"{len(res.covered_machine_codes)} máy ({covered}) — phiếu {res.code} của hội viên "
                f"{res.customer_name}. Vui lòng Check-in hoặc hủy phiếu giữ chỗ trước.",
                field_errors={"machine_id": f"Phòng Esport 5v5 đang được giữ chỗ ({res.code})"},
            )
        raise ConflictError(
            f"Không thể {action_label}: máy {res.machine_code} đang được giữ chỗ "
            f"(phiếu {res.code} — hội viên {res.customer_name}). "
            "Vui lòng Check-in phiếu đặt chỗ hoặc hủy giữ chỗ trước.",
            field_errors={"machine_id": f"Máy {res.machine_code} đang được giữ chỗ ({res.code})"},
        )

    def assert_customer_free_balance_for_session(
        self,
        customer_id: int,
        *,
        balance: int,
        minimum_required: int,
        exclude_reservation_id: int | None = None,
    ) -> int:
        """Ensure opening a session cannot spend funds escrowed by active CONFIRMED reservations."""
        held = self.held_deposit_for_customer(
            customer_id, exclude_reservation_id=exclude_reservation_id
        )
        if held > 0:
            available = int(balance) - held
            if available < int(minimum_required):
                short = int(minimum_required) - max(0, available)
                raise InsufficientBalanceError(
                    f"Số dư khả dụng ({max(0, available):,} ₫) sau khi trừ tiền cọc giữ chỗ "
                    f"đang phong tỏa ({held:,} ₫) chưa đủ mức tối thiểu mở máy ({int(minimum_required):,} ₫). "
                    "Vui lòng nạp thêm ví, check-in đúng máy đã đặt hoặc hủy phiếu giữ chỗ trước.",
                    details={
                        "balance": int(balance),
                        "held_deposit": held,
                        "available_balance": max(0, available),
                        "minimum_balance": int(minimum_required),
                        "required_top_up": short,
                    },
                )
        return held

    @staticmethod
    def _raise_insufficient_wallet_deposit(
        *,
        cash_balance: int,
        held_deposit: int,
        running_cost: int,
        deposit_amount: int,
        allow_vietqr_hint: bool = True,
    ) -> None:
        spendable = max(0, cash_balance - held_deposit - running_cost)
        hint = (
            " Hãy hủy phiếu cũ, chọn phương thức cọc VietQR hoặc nạp thêm ví."
            if allow_vietqr_hint
            else " Hãy nạp thêm ví cho hội viên hoặc hủy phiếu giữ chỗ cũ trước."
        )
        if held_deposit > 0 or running_cost > 0:
            parts = [f"Số dư ví: {cash_balance:,} ₫"]
            if held_deposit > 0:
                parts.append(f"Đang phong tỏa cọc: {held_deposit:,} ₫")
            if running_cost > 0:
                parts.append(f"Phiên đang chơi: {running_cost:,} ₫")
            raise ConflictError(
                f"Số dư khả dụng ({spendable:,} ₫) chưa đủ mức cọc giữ chỗ ({deposit_amount:,} ₫) "
                f"[{' · '.join(parts)}].{hint}"
            )
        raise ConflictError(
            f"Số dư ví hiện tại ({cash_balance:,} ₫) chưa đủ mức cọc giữ chỗ ({deposit_amount:,} ₫).{hint}"
        )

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
            initial_status = "CONFIRMED"
            expires_at = now + timedelta(minutes=hold_minutes)
        else:
            if self._vietqr is None:
                raise ConflictError("Cổng thanh toán VietQR hiện chưa được cấu hình")
            initial_status = "PENDING_DEPOSIT"
            expires_at = now + timedelta(minutes=15)

        if self._memory:
            with self._lock:
                # 1) Re-validate live customer/account ACTIVE status
                data = getattr(getattr(self._services, "customers", None), "_data", None)
                live_customer = data.customers.get(customer.customer_id) if data is not None else None
                if live_customer is not None:
                    if live_customer.status != CustomerStatus.ACTIVE:
                        raise ConflictError("Tài khoản hội viên đã ngừng hoạt động, không thể đặt giữ chỗ")
                    if live_customer.account.status != AccountStatus.ACTIVE:
                        raise ConflictError("Tài khoản hội viên đang bị khóa, không thể đặt giữ chỗ")

                # 2) Machine conflict & per-store active reservation limit BEFORE creating any QR intent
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

                # 3) Atomic Wallet Escrow balance verification (cash - held deposits - live running session cost)
                if method == "WALLET":
                    if live_customer is not None:
                        cash_balance = int(live_customer.account.cash_balance)
                    else:
                        cash_balance = self._customer_wallet_balance(customer)
                    held_deposit = self._memory_confirmed_hold_unlocked(customer.customer_id)
                    running_cost = self._memory_customer_running_cost(customer.customer_id, now)
                    if (cash_balance - held_deposit - running_cost) < deposit_amount:
                        self._raise_insufficient_wallet_deposit(
                            cash_balance=cash_balance,
                            held_deposit=held_deposit,
                            running_cost=running_cost,
                            deposit_amount=deposit_amount,
                            allow_vietqr_hint=True,
                        )
                else:
                    payment_intent = self._vietqr.create_topup_intent(
                        store_id=store_id,
                        amount=deposit_amount,
                        customer_id=customer.customer_id,
                        account_id=customer.account_id,
                        customer_name=customer.full_name,
                        ttl_minutes=15,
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

        # MySQL 8.4 ACID path
        if method == "VIETQR":
            # Pre-check conflicts/limits before creating external payment intent to avoid orphan QR rows
            with transaction() as conn:
                acc_row = self._repo.lock_customer_account(conn, customer.customer_id)
                if acc_row is None:
                    raise NotFoundError("Không tìm thấy tài khoản hội viên")
                if str(acc_row["customer_status"]) != "ACTIVE":
                    raise ConflictError("Tài khoản hội viên đã ngừng hoạt động, không thể đặt giữ chỗ")
                if str(acc_row["account_status"]) != "ACTIVE":
                    raise ConflictError("Tài khoản hội viên đang bị khóa, không thể đặt giữ chỗ")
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
            payment_intent = self._vietqr.create_topup_intent(
                store_id=store_id,
                amount=deposit_amount,
                customer_id=customer.customer_id,
                account_id=customer.account_id,
                customer_name=customer.full_name,
                ttl_minutes=15,
            )

        try:
            with transaction() as conn:
                acc_row = self._repo.lock_customer_account(conn, customer.customer_id)
                if acc_row is None:
                    raise NotFoundError("Không tìm thấy tài khoản hội viên")
                if str(acc_row["customer_status"]) != "ACTIVE":
                    raise ConflictError("Tài khoản hội viên đã ngừng hoạt động, không thể đặt giữ chỗ")
                if str(acc_row["account_status"]) != "ACTIVE":
                    raise ConflictError("Tài khoản hội viên đang bị khóa, không thể đặt giữ chỗ")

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

                if method == "WALLET":
                    cash_balance = int(acc_row["balance"]) - int(acc_row["bonus_balance"])
                    held_deposit = self._repo.sum_confirmed_deposits_for_customer(conn, customer.customer_id)
                    running_cost = self._estimate_sessions_cost(
                        self._repo.list_active_sessions_for_customer(conn, customer.customer_id),
                        now,
                    )
                    if (cash_balance - held_deposit - running_cost) < deposit_amount:
                        self._raise_insufficient_wallet_deposit(
                            cash_balance=cash_balance,
                            held_deposit=held_deposit,
                            running_cost=running_cost,
                            deposit_amount=deposit_amount,
                            allow_vietqr_hint=True,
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
        except Exception:
            if payment_intent is not None and self._vietqr is not None:
                try:
                    self._vietqr.cancel_intent(
                        int(payment_intent.id), customer_account_id=customer.account_id
                    )
                except Exception:  # noqa: BLE001
                    pass
            raise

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

        customer_obj = self._services.customers.get_customer(customer_id)
        if customer_obj is None:
            raise NotFoundError("Không tìm thấy hội viên được chọn")
        if customer_obj.status != CustomerStatus.ACTIVE:
            raise ConflictError("Hội viên đã ngừng hoạt động, không thể đặt giữ chỗ")
        if customer_obj.account.status != AccountStatus.ACTIVE:
            raise ConflictError("Tài khoản hội viên đang bị khóa, không thể đặt giữ chỗ")

        cust_id = int(customer_obj.id)
        acc_id = int(customer_obj.account.id)
        cust_name = str(customer_obj.full_name)

        now = _utc_now()
        expires_at = now + timedelta(minutes=hold_minutes)
        clean_note = (note or "").strip()[:255] or None

        if self._memory:
            with self._lock:
                # Re-read live state under lock to guarantee atomic escrow & status verification
                data = getattr(getattr(self._services, "customers", None), "_data", None)
                live_customer = data.customers.get(cust_id) if data is not None else customer_obj
                if live_customer is None:
                    raise NotFoundError("Không tìm thấy hội viên được chọn")
                if live_customer.status != CustomerStatus.ACTIVE:
                    raise ConflictError("Hội viên đã ngừng hoạt động, không thể đặt giữ chỗ")
                if live_customer.account.status != AccountStatus.ACTIVE:
                    raise ConflictError("Tài khoản hội viên đang bị khóa, không thể đặt giữ chỗ")

                for rec in self._records.values():
                    if rec.machine_id in check_machine_ids and rec.status in ("PENDING_DEPOSIT", "CONFIRMED"):
                        if booking_scope == "ESPORT_ROOM":
                            raise ConflictError(
                                f"Sân khấu Esport 5v5 đã có lịch đặt bao trọn cả {len(covered_codes)} máy"
                            )
                        raise ConflictError(f"Máy {m_code} đã có lịch giữ chỗ đang hoạt động")

                active_mine = sum(
                    1
                    for rec in self._records.values()
                    if rec.customer_id == cust_id
                    and rec.store_id == int(actor.store_id)
                    and rec.status in ("PENDING_DEPOSIT", "CONFIRMED")
                )
                if active_mine >= MAX_ACTIVE_RESERVATIONS_PER_CUSTOMER:
                    raise ConflictError(
                        f"Mỗi hội viên chỉ được giữ tối đa {MAX_ACTIVE_RESERVATIONS_PER_CUSTOMER} máy cùng lúc tại một cơ sở"
                    )

                cash_balance = int(live_customer.account.cash_balance)
                held_deposit = self._memory_confirmed_hold_unlocked(cust_id)
                running_cost = self._memory_customer_running_cost(cust_id, now)
                if (cash_balance - held_deposit - running_cost) < deposit_amount:
                    self._raise_insufficient_wallet_deposit(
                        cash_balance=cash_balance,
                        held_deposit=held_deposit,
                        running_cost=running_cost,
                        deposit_amount=deposit_amount,
                        allow_vietqr_hint=False,
                    )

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
            acc_row = self._repo.lock_customer_account(conn, cust_id)
            if acc_row is None:
                raise NotFoundError("Không tìm thấy hội viên được chọn")
            if str(acc_row["customer_status"]) != "ACTIVE":
                raise ConflictError("Hội viên đã ngừng hoạt động, không thể đặt giữ chỗ")
            if str(acc_row["account_status"]) != "ACTIVE":
                raise ConflictError("Tài khoản hội viên đang bị khóa, không thể đặt giữ chỗ")

            for check_mid in check_machine_ids:
                if self._repo.get_active_for_machine(conn, check_mid) is not None:
                    if booking_scope == "ESPORT_ROOM":
                        raise ConflictError(
                            f"Sân khấu Esport 5v5 đã có lịch đặt bao trọn cả {len(covered_codes)} máy"
                        )
                    raise ConflictError(f"Máy {m_code} đã có lịch giữ chỗ đang hoạt động")

            if self._repo.count_active_for_customer(conn, cust_id, actor.store_id) >= MAX_ACTIVE_RESERVATIONS_PER_CUSTOMER:
                raise ConflictError(
                    f"Mỗi hội viên chỉ được giữ tối đa {MAX_ACTIVE_RESERVATIONS_PER_CUSTOMER} máy cùng lúc tại một cơ sở"
                )

            cash_balance = int(acc_row["balance"]) - int(acc_row["bonus_balance"])
            held_deposit = self._repo.sum_confirmed_deposits_for_customer(conn, cust_id)
            running_cost = self._estimate_sessions_cost(
                self._repo.list_active_sessions_for_customer(conn, cust_id),
                now,
            )
            if (cash_balance - held_deposit - running_cost) < deposit_amount:
                self._raise_insufficient_wallet_deposit(
                    cash_balance=cash_balance,
                    held_deposit=held_deposit,
                    running_cost=running_cost,
                    deposit_amount=deposit_amount,
                    allow_vietqr_hint=False,
                )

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
                other_held = self._memory_confirmed_hold_unlocked(rec.customer_id, exclude_reservation_id=rec.id)
                if other_held > 0:
                    preview = self._services.sessions.preview_open(rec.customer_id, rec.machine_id, actor)
                    self.assert_customer_free_balance_for_session(
                        rec.customer_id,
                        balance=preview.balance,
                        minimum_required=preview.minimum_balance,
                        exclude_reservation_id=rec.id,
                    )
                session_summary = self._services.sessions.open_session(rec.customer_id, rec.machine_id, actor)
                rec.status = "CHECKED_IN"
                rec.checked_in_session_id = int(
                    getattr(session_summary, "session_id", getattr(getattr(session_summary, "session", None), "id", 0))
                )
                rec.updated_at = _utc_now()
                return self._hydrate_scope(rec), session_summary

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
            other_held = self._repo.sum_confirmed_deposits_for_customer(
                conn, rec.customer_id, exclude_reservation_id=rec.id
            )
        if other_held > 0:
            preview = self._services.sessions.preview_open(rec.customer_id, rec.machine_id, actor)
            self.assert_customer_free_balance_for_session(
                rec.customer_id,
                balance=preview.balance,
                minimum_required=preview.minimum_balance,
                exclude_reservation_id=rec.id,
            )
        # Open session via transactional SessionService (commits atomically), then record checked-in status.
        session_summary = self._services.sessions.open_session(rec.customer_id, rec.machine_id, actor)
        sess_id = int(
            getattr(session_summary, "session_id", getattr(getattr(session_summary, "session", None), "id", 0))
        )
        with transaction() as conn:
            self._repo.mark_checked_in(conn, reservation_id, sess_id)
            updated = self._repo.get_by_id(conn, reservation_id)
            assert updated is not None
            return self._hydrate_scope(_row_to_record(updated)), session_summary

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

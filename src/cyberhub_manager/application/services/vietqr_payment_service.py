"""Dynamic NAPAS VietQR Payment Intent service with idempotent webhook settlement (MySQL & Demo)."""

from __future__ import annotations

from contextlib import nullcontext
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
from threading import RLock
from typing import Any
from uuid import uuid4

from cyberhub_manager.application.services.cash_shift_service import allow_off_shift_transfer_webhook
from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import PaymentMethod, Role
from cyberhub_manager.domain.exceptions import (
    ConflictError,
    NotFoundError,
    PermissionDeniedError,
    ValidationError,
)
from cyberhub_manager.domain.policies import Permission, permissions_for
from cyberhub_manager.domain.vietqr import (
    VIETQR_BANKS,
    build_vietqr_payload,
    build_vietqr_svg_data,
    extract_intent_code,
    find_bank_by_bin,
    generate_intent_code,
    sanitize_ascii_upper,
)
from cyberhub_manager.infrastructure.database.transaction import transaction
from cyberhub_manager.infrastructure.repositories.vietqr_repository import MySqlVietQrRepository


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _field(obj: Any, name: str, default: Any = None) -> Any:
    """Read a field cleanly from either a dataclass/model object or a dict."""
    if isinstance(obj, dict):
        return obj.get(name, default)
    return getattr(obj, name, default)


@dataclass(slots=True)
class StorePaymentAccount:
    store_id: int
    bank_bin: str
    bank_short_name: str
    bank_name: str
    account_number: str
    account_holder: str
    transfer_prefix: str
    is_active: bool
    updated_by: int | None
    updated_at: datetime


@dataclass(slots=True)
class PaymentIntentRecord:
    id: int
    code: str
    store_id: int
    purpose: str  # "TOP_UP" | "POS_ORDER"
    customer_id: int | None
    account_id: int | None
    customer_name: str
    pos_order_id: int | None
    pos_order_code: str | None
    created_by_employee_id: int | None
    expected_amount: int
    received_amount: int
    status: str  # "PENDING" | "PAID" | "UNDERPAID" | "EXPIRED" | "CANCELLED"
    bank_bin: str
    bank_short_name: str
    bank_name: str
    account_number: str
    account_holder: str
    transfer_content: str
    qr_payload: str
    qr_size: int
    qr_path: str
    settled_via: str | None
    external_tx_id: str | None
    settled_by_employee_id: int | None
    expires_at: datetime
    paid_at: datetime | None
    created_at: datetime
    updated_at: datetime


@dataclass(slots=True)
class WebhookProcessResult:
    outcome: str  # "SETTLED" | "DUPLICATE" | "UNDERPAID" | "UNMATCHED" | "EXPIRED" | "ALREADY_PAID"
    provider: str
    external_tx_id: str
    matched_code: str | None
    intent: PaymentIntentRecord | None
    settlement_meta: dict[str, Any]


class VietQrPaymentService:
    """Manages store VietQR bank accounts, payment intents, manual fallback & signed bank webhooks."""

    def __init__(
        self,
        *,
        services: Any,
        webhook_secret: str,
        memory: bool = True,
        lock: RLock | None = None,
        actor_setter: Any = None,
        actor_resetter: Any = None,
        repository: MySqlVietQrRepository | None = None,
    ) -> None:
        self._services = services
        self._webhook_secret = (webhook_secret or "").strip()
        self._memory = memory
        self._lock = lock or RLock()
        self._actor_setter = actor_setter
        self._actor_resetter = actor_resetter
        self._repo = repository if repository is not None else MySqlVietQrRepository()

        # In-memory tables for Demo / unit-test mode
        self._store_accounts: dict[int, StorePaymentAccount] = {}
        self._intents: dict[int, PaymentIntentRecord] = {}
        self._intents_by_code: dict[str, int] = {}
        self._webhook_keys: set[tuple[str, str]] = set()
        self._webhook_events: list[dict[str, Any]] = []
        self._next_intent_id = 1

        if self._memory:
            self._seed_demo_accounts()

    @property
    def is_demo(self) -> bool:
        return self._memory

    def _seed_demo_accounts(self) -> None:
        now = _utc_now()
        self._store_accounts[1] = StorePaymentAccount(
            store_id=1,
            bank_bin="970422",
            bank_short_name="MB",
            bank_name="MB Bank (Ngân hàng Quân Đội)",
            account_number="0901888999",
            account_holder="CYBERHUB CAU GIAY",
            transfer_prefix="CYBERHUB",
            is_active=True,
            updated_by=None,
            updated_at=now,
        )
        self._store_accounts[2] = StorePaymentAccount(
            store_id=2,
            bank_bin="970436",
            bank_short_name="VCB",
            bank_name="Vietcombank (Ngoại Thương VN)",
            account_number="1028889999",
            account_holder="CYBERHUB HA DONG",
            transfer_prefix="CYBERHUB",
            is_active=True,
            updated_by=None,
            updated_at=now,
        )

    # ------------------------------------------------------------------
    # Bank directory & Store receiving bank configuration
    # ------------------------------------------------------------------
    @staticmethod
    def list_banks() -> list[dict[str, str]]:
        return [{"bin": b.bin, "short_name": b.short_name, "name": b.name} for b in VIETQR_BANKS]

    def get_store_account(self, store_id: int) -> StorePaymentAccount | None:
        if store_id <= 0:
            return None
        if self._memory:
            with self._lock:
                return self._store_accounts.get(store_id)
        return self._mysql_get_store_account(store_id)

    def upsert_store_account(
        self,
        actor: EmployeeSession,
        store_id: int,
        *,
        bank_bin: str,
        account_number: str,
        account_holder: str,
        transfer_prefix: str = "CYBERHUB",
        is_active: bool = True,
    ) -> StorePaymentAccount:
        perms = permissions_for(actor.role)
        can_any_store = Permission.MANAGE_STORES in perms or actor.role == Role.DIRECTOR
        if not can_any_store:
            raise PermissionDeniedError(
                "Chỉ Giám đốc chuỗi (DIRECTOR) mới có quyền thay đổi tài khoản ngân hàng nhận tiền VietQR"
            )

        clean_bin = "".join(ch for ch in bank_bin if ch.isdigit())
        if len(clean_bin) < 6 or len(clean_bin) > 10:
            raise ValidationError("Mã BIN ngân hàng NAPAS phải gồm 6–10 chữ số", field="bank_bin")
        bank_info = find_bank_by_bin(clean_bin)
        short_name = bank_info.short_name if bank_info else f"BIN{clean_bin[:4]}"
        bank_name = bank_info.name if bank_info else f"Ngân hàng NAPAS ({clean_bin})"

        clean_acc = "".join(ch for ch in account_number if ch.isalnum())
        if len(clean_acc) < 4 or len(clean_acc) > 32:
            raise ValidationError("Số tài khoản ngân hàng phải từ 4 đến 32 ký tự", field="account_number")

        clean_holder = sanitize_ascii_upper(account_holder, max_len=100)
        if len(clean_holder) < 2:
            raise ValidationError("Tên chủ tài khoản không được để trống", field="account_holder")

        clean_prefix = sanitize_ascii_upper(transfer_prefix or "CYBERHUB", max_len=16, allow_spaces=False)
        if len(clean_prefix) < 2:
            clean_prefix = "CYBERHUB"

        # Validate store exists when actor holds chain store listing permission
        if can_any_store and self._services.management is not None:
            stores = self._services.management.list_stores(actor)
            if stores and not any(int(s.id) == int(store_id) for s in stores):
                raise NotFoundError("Không tìm thấy cơ sở được chọn")

        now = _utc_now()
        record = StorePaymentAccount(
            store_id=store_id,
            bank_bin=clean_bin,
            bank_short_name=short_name,
            bank_name=bank_name,
            account_number=clean_acc,
            account_holder=clean_holder,
            transfer_prefix=clean_prefix,
            is_active=bool(is_active),
            updated_by=actor.employee_id,
            updated_at=now,
        )

        if self._memory:
            with self._lock:
                self._store_accounts[store_id] = record
                return record
        return self._mysql_upsert_store_account(record)

    # ------------------------------------------------------------------
    # Payment Intent creation & lookup
    # ------------------------------------------------------------------
    def _require_active_bank(self, store_id: int) -> StorePaymentAccount:
        acc = self.get_store_account(store_id)
        if acc is None or not acc.is_active:
            raise ValidationError(
                "Cơ sở chưa bật hoặc chưa cấu hình tài khoản ngân hàng VietQR. "
                "Vui lòng thiết lập tại mục Quản trị → Cơ sở."
            )
        return acc

    def create_topup_intent(
        self,
        *,
        store_id: int,
        customer_id: int,
        account_id: int,
        customer_name: str,
        amount: int,
        created_by_employee_id: int | None = None,
        ttl_minutes: int = 15,
    ) -> PaymentIntentRecord:
        if amount < 10_000 or amount > 50_000_000:
            raise ValidationError("Số tiền nạp VietQR phải từ 10.000 đến 50.000.000 VND", field="amount")
        bank = self._require_active_bank(store_id)
        now = _utc_now()
        expires_at = now + timedelta(minutes=max(5, min(60, ttl_minutes)))

        if self._memory:
            with self._lock:
                code = self._unique_memory_code()
                transfer_content = f"{bank.transfer_prefix} {code}"
                qr_payload, qr_size, qr_path = build_vietqr_svg_data(
                    bank_bin=bank.bank_bin,
                    account_number=bank.account_number,
                    amount=amount,
                    transfer_content=transfer_content,
                )
                intent = PaymentIntentRecord(
                    id=self._next_intent_id,
                    code=code,
                    store_id=store_id,
                    purpose="TOP_UP",
                    customer_id=customer_id,
                    account_id=account_id,
                    customer_name=customer_name,
                    pos_order_id=None,
                    pos_order_code=None,
                    created_by_employee_id=created_by_employee_id,
                    expected_amount=int(amount),
                    received_amount=0,
                    status="PENDING",
                    bank_bin=bank.bank_bin,
                    bank_short_name=bank.bank_short_name,
                    bank_name=bank.bank_name,
                    account_number=bank.account_number,
                    account_holder=bank.account_holder,
                    transfer_content=transfer_content,
                    qr_payload=qr_payload,
                    qr_size=qr_size,
                    qr_path=qr_path,
                    settled_via=None,
                    external_tx_id=None,
                    settled_by_employee_id=None,
                    expires_at=expires_at,
                    paid_at=None,
                    created_at=now,
                    updated_at=now,
                )
                self._next_intent_id += 1
                self._intents[intent.id] = intent
                self._intents_by_code[intent.code] = intent.id
                return intent

        return self._mysql_create_intent(
            store_id=store_id,
            purpose="TOP_UP",
            customer_id=customer_id,
            account_id=account_id,
            customer_name=customer_name,
            pos_order_id=None,
            pos_order_code=None,
            created_by_employee_id=created_by_employee_id,
            expected_amount=int(amount),
            bank=bank,
            expires_at=expires_at,
        )

    def create_pos_order_intent(
        self,
        *,
        actor: EmployeeSession,
        order_id: int,
        ttl_minutes: int = 15,
    ) -> PaymentIntentRecord:
        orders = self._services.menu.list_orders(actor, status="ALL")
        order = next((o for o in orders if int(_field(o, "id", 0)) == int(order_id)), None)
        if order is None:
            raise NotFoundError("Không tìm thấy đơn hàng POS thuộc cơ sở hiện tại")
        status = str(_field(order, "status", "") or "").upper()
        if status not in ("NEW", "PREPARING", "SERVED"):
            raise ConflictError("Đơn hàng POS đã thanh toán hoặc đã hủy, không thể tạo mã VietQR")

        total_amt = int(_field(order, "total_amount", 0) or 0)
        discount_amt = int(_field(order, "discount_amount", 0) or 0)
        explicit_net = _field(order, "net_amount", None)
        amount = int(explicit_net) if explicit_net is not None else max(0, total_amt - discount_amt)
        if amount <= 0:
            raise ValidationError("Đơn hàng 0 đồng không cần thanh toán chuyển khoản")

        store_id = int(_field(order, "store_id", None) or actor.store_id)
        bank = self._require_active_bank(store_id)
        now = _utc_now()
        expires_at = now + timedelta(minutes=max(5, min(60, ttl_minutes)))

        raw_account_id = _field(order, "account_id", None)
        raw_customer_id = _field(order, "customer_id", None)
        account_id = int(raw_account_id) if raw_account_id else None
        customer_id = int(raw_customer_id) if raw_customer_id else None
        customer_name = str(_field(order, "customer_name", None) or "Khách POS")
        order_code = str(_field(order, "code", None) or f"POS{order_id}")

        if self._memory:
            with self._lock:
                # Cancel previous pending intents for the same POS order so only the active QR is pending
                for prev in self._intents.values():
                    if prev.pos_order_id == order_id and prev.status == "PENDING":
                        prev.status = "CANCELLED"
                        prev.updated_at = now

                code = self._unique_memory_code()
                transfer_content = f"{bank.transfer_prefix} {code}"
                qr_payload, qr_size, qr_path = build_vietqr_svg_data(
                    bank_bin=bank.bank_bin,
                    account_number=bank.account_number,
                    amount=amount,
                    transfer_content=transfer_content,
                )
                intent = PaymentIntentRecord(
                    id=self._next_intent_id,
                    code=code,
                    store_id=store_id,
                    purpose="POS_ORDER",
                    customer_id=customer_id,
                    account_id=account_id,
                    customer_name=customer_name,
                    pos_order_id=int(order_id),
                    pos_order_code=order_code,
                    created_by_employee_id=actor.employee_id,
                    expected_amount=amount,
                    received_amount=0,
                    status="PENDING",
                    bank_bin=bank.bank_bin,
                    bank_short_name=bank.bank_short_name,
                    bank_name=bank.bank_name,
                    account_number=bank.account_number,
                    account_holder=bank.account_holder,
                    transfer_content=transfer_content,
                    qr_payload=qr_payload,
                    qr_size=qr_size,
                    qr_path=qr_path,
                    settled_via=None,
                    external_tx_id=None,
                    settled_by_employee_id=None,
                    expires_at=expires_at,
                    paid_at=None,
                    created_at=now,
                    updated_at=now,
                )
                self._next_intent_id += 1
                self._intents[intent.id] = intent
                self._intents_by_code[intent.code] = intent.id
                return intent

        return self._mysql_create_intent(
            store_id=store_id,
            purpose="POS_ORDER",
            customer_id=customer_id,
            account_id=account_id,
            customer_name=customer_name,
            pos_order_id=int(order_id),
            pos_order_code=order_code,
            created_by_employee_id=actor.employee_id,
            expected_amount=amount,
            bank=bank,
            expires_at=expires_at,
        )

    def get_intent(self, intent_id: int) -> PaymentIntentRecord:
        now = _utc_now()
        if self._memory:
            with self._lock:
                intent = self._intents.get(intent_id)
                if intent is None:
                    raise NotFoundError("Không tìm thấy giao dịch VietQR")
                if intent.status == "PENDING" and now > intent.expires_at:
                    intent.status = "EXPIRED"
                    intent.updated_at = now
                return intent
        return self._mysql_get_intent(intent_id)

    def list_intents(
        self,
        *,
        store_id: int | None = None,
        account_id: int | None = None,
        limit: int = 30,
    ) -> list[PaymentIntentRecord]:
        now = _utc_now()
        if self._memory:
            with self._lock:
                items = list(self._intents.values())
                for it in items:
                    if it.status == "PENDING" and now > it.expires_at:
                        it.status = "EXPIRED"
                        it.updated_at = now
                if store_id is not None:
                    items = [it for it in items if it.store_id == store_id]
                if account_id is not None:
                    items = [it for it in items if it.account_id == account_id]
                items.sort(key=lambda x: x.created_at, reverse=True)
                return items[: max(1, min(100, limit))]
        return self._mysql_list_intents(store_id=store_id, account_id=account_id, limit=limit)

    def cancel_intent(
        self,
        intent_id: int,
        *,
        actor: EmployeeSession | None = None,
        customer_account_id: int | None = None,
    ) -> PaymentIntentRecord:
        now = _utc_now()
        if self._memory:
            with self._lock:
                intent = self._intents.get(intent_id)
                if intent is None:
                    raise NotFoundError("Không tìm thấy giao dịch VietQR")
                self._check_intent_access(intent, actor=actor, customer_account_id=customer_account_id)
                if intent.status == "PAID":
                    raise ConflictError("Giao dịch đã thanh toán thành công, không thể hủy")
                if intent.status in ("PENDING", "UNDERPAID"):
                    intent.status = "CANCELLED"
                    intent.updated_at = now
                return intent
        return self._mysql_cancel_intent(intent_id, actor=actor, customer_account_id=customer_account_id)

    def _check_intent_access(
        self,
        intent: PaymentIntentRecord,
        *,
        actor: EmployeeSession | None,
        customer_account_id: int | None,
    ) -> None:
        if actor is not None:
            if actor.role != Role.DIRECTOR and actor.store_id != intent.store_id:
                raise PermissionDeniedError("Giao dịch VietQR không thuộc cơ sở của bạn")
            return
        if customer_account_id is not None:
            if intent.account_id != customer_account_id:
                raise PermissionDeniedError("Bạn không có quyền truy cập giao dịch VietQR này")
            return
        raise PermissionDeniedError("Thiếu quyền truy cập giao dịch VietQR")

    # ------------------------------------------------------------------
    # Manual Cashier Settlement Fallback & Automatic Signed Bank Webhook
    # ------------------------------------------------------------------
    def _settle_domain_operation(
        self,
        intent: PaymentIntentRecord,
        *,
        cashier: EmployeeSession,
        allow_off_shift_webhook: bool = False,
    ) -> dict[str, Any]:
        """Execute underlying ACID wallet top-up or POS transfer settlement."""
        token = self._actor_setter(cashier) if self._actor_setter else None
        shift_ctx_cm = allow_off_shift_transfer_webhook() if allow_off_shift_webhook else nullcontext(None)
        try:
            with shift_ctx_cm as shift_ctx:
                if intent.purpose == "TOP_UP":
                    if intent.customer_id is None:
                        raise ValidationError("Thiếu thông tin khách hàng cho lệnh nạp ví")
                    res = self._services.wallet.top_up(
                        intent.customer_id,
                        intent.expected_amount,
                        PaymentMethod.TRANSFER,
                        cashier.employee_id,
                    )
                    meta: dict[str, Any] = {
                        "kind": "TOP_UP",
                        "customer_id": res.customer_id,
                        "account_id": res.account_id,
                        "amount": intent.expected_amount,
                        "bonus_amount": res.bonus_amount,
                        "balance_after": res.balance_after,
                        "transaction_code": (
                            getattr(res.transaction, "transaction_code", None)
                            or getattr(res.transaction, "code", None)
                        ),
                    }
                elif intent.purpose == "POS_ORDER":
                    if intent.pos_order_id is None:
                        raise ValidationError("Thiếu mã đơn hàng POS")
                    paid_order = self._services.menu.pay_order(cashier, intent.pos_order_id, "TRANSFER")
                    paid_total = int(_field(paid_order, "total_amount", 0) or 0)
                    paid_discount = int(_field(paid_order, "discount_amount", 0) or 0)
                    paid_net = _field(paid_order, "net_amount", None)
                    paid_acc = _field(paid_order, "account_id", None)
                    meta = {
                        "kind": "POS_ORDER",
                        "order_id": int(_field(paid_order, "id", intent.pos_order_id)),
                        "order_code": str(_field(paid_order, "code", None) or intent.pos_order_code or ""),
                        "machine_code": str(_field(paid_order, "machine_code", None) or ""),
                        "account_id": int(paid_acc) if paid_acc else intent.account_id,
                        "amount": (
                            int(paid_net)
                            if paid_net is not None
                            else max(0, paid_total - paid_discount) or intent.expected_amount
                        ),
                    }
                else:
                    raise ValidationError(f"Mục đích thanh toán không hợp lệ: {intent.purpose}")

                if isinstance(shift_ctx, dict) and shift_ctx.get("shift_recorded") is not None:
                    meta["shift_recorded"] = bool(shift_ctx["shift_recorded"])
                    meta["shift_id"] = shift_ctx.get("shift_id")
                    meta["off_shift_fallback"] = bool(shift_ctx.get("off_shift_fallback"))
                return meta
        finally:
            if token is not None and self._actor_resetter:
                self._actor_resetter(token)

    def _has_open_shift_memory(self, employee_id: int, store_id: int) -> bool:
        shifts_svc = getattr(self._services, "shifts", None)
        shift_repo = getattr(shifts_svc, "_repo", None)
        if shift_repo is None or not hasattr(shift_repo, "active_for_employee"):
            return False
        active = shift_repo.active_for_employee(None, int(employee_id))
        return bool(
            active is not None
            and active.get("status") == "OPEN"
            and int(active.get("store_id", 0)) == int(store_id)
        )

    def _resolve_store_cashier(self, store_id: int, preferred_employee_id: int | None) -> EmployeeSession:
        """Resolve an active operational cashier in `store_id` for system webhook settlement.

        Always prioritizes an active STAFF/MANAGER who currently has an OPEN cash shift at `store_id`
        before falling back to an off-shift active STAFF/MANAGER at `store_id`.
        """
        if not self._memory:
            return self._mysql_resolve_store_cashier(store_id, preferred_employee_id)

        identity = getattr(self._services, "identity", None)
        data = getattr(getattr(self._services, "customers", None), "_data", None)
        if data is not None:
            candidates: list[Any] = [
                emp
                for emp in data.employees.values()
                if str(emp.status) == "ACTIVE"
                and emp.role in (Role.STAFF, Role.MANAGER)
                and emp.store_id == store_id
            ]
            if candidates:
                candidates.sort(
                    key=lambda emp: (
                        0 if self._has_open_shift_memory(emp.id, store_id) else 1,
                        0 if preferred_employee_id and emp.id == preferred_employee_id else 1,
                        0 if emp.role == Role.STAFF else 1,
                        emp.id,
                    )
                )
                chosen = candidates[0]
                if identity is not None:
                    resolved = identity.resolve(chosen.id, 0, store_id)
                    if resolved is not None:
                        return resolved
                st = data.stores.get(store_id)
                return EmployeeSession(
                    employee_id=chosen.id,
                    employee_code=chosen.code,
                    full_name=chosen.full_name,
                    username=chosen.username,
                    store_id=store_id,
                    store_code=st.code if st else f"CS{store_id:02d}",
                    store_name=st.name if st else f"Store #{store_id}",
                    role=chosen.role,
                )

        if preferred_employee_id and identity is not None:
            resolved = identity.resolve(preferred_employee_id, 0, store_id)
            if resolved is not None and resolved.role in (Role.STAFF, Role.MANAGER):
                return resolved

        raise ValidationError("Không tìm thấy thu ngân hoạt động tại cơ sở để ghi nhận sổ cái")

    def confirm_manual(
        self,
        intent_id: int,
        *,
        actor: EmployeeSession,
    ) -> tuple[PaymentIntentRecord, dict[str, Any]]:
        perms = permissions_for(actor.role)
        now = _utc_now()
        if self._memory:
            with self._lock:
                intent = self._intents.get(intent_id)
                if intent is None:
                    raise NotFoundError("Không tìm thấy giao dịch VietQR")
                self._check_intent_access(intent, actor=actor, customer_account_id=None)
                if intent.purpose == "TOP_UP" and Permission.OPERATE_WALLET not in perms:
                    raise PermissionDeniedError("Bạn không có quyền xác nhận nạp ví hội viên")
                if intent.purpose == "POS_ORDER" and Permission.POS_COLLECT_PAYMENT not in perms:
                    raise PermissionDeniedError("Bạn không có quyền thu tiền đơn POS")
                if intent.status == "PAID":
                    raise ConflictError("Giao dịch VietQR này đã được xác nhận thanh toán trước đó")
                if intent.status == "CANCELLED":
                    raise ConflictError("Giao dịch VietQR đã bị hủy")
                if intent.status == "PENDING" and now > intent.expires_at:
                    intent.status = "EXPIRED"
                    intent.updated_at = now
                    raise ConflictError("Mã VietQR đã hết hạn, vui lòng tạo mã mới")

                meta = self._settle_domain_operation(intent, cashier=actor)
                intent.status = "PAID"
                intent.received_amount = intent.expected_amount
                intent.settled_via = "MANUAL_STAFF"
                intent.settled_by_employee_id = actor.employee_id
                intent.paid_at = now
                intent.updated_at = now
                return intent, meta

        return self._mysql_confirm_manual(intent_id, actor=actor)

    def verify_webhook_auth(
        self,
        *,
        authorization: str,
        signature: str,
        raw_body: bytes,
    ) -> bool:
        secret = self._webhook_secret
        if not secret:
            return False

        # 1. SePay style: `Authorization: Apikey <secret>` (or `Bearer <secret>`)
        auth_clean = (authorization or "").strip()
        if auth_clean:
            parts = auth_clean.split(None, 1)
            if len(parts) == 2 and parts[0].lower() in ("apikey", "bearer"):
                if hmac.compare_digest(parts[1].strip(), secret):
                    return True

        # 2. PayOS / Generic HMAC-SHA256 style: `X-CyberHub-Signature: sha256=<hex>`
        sig_clean = (signature or "").strip()
        if sig_clean:
            if sig_clean.lower().startswith("sha256="):
                sig_clean = sig_clean[7:].strip()
            expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
            if hmac.compare_digest(sig_clean.lower(), expected.lower()):
                return True

        return False

    def process_webhook(
        self,
        *,
        provider: str,
        external_tx_id: str,
        amount: int,
        transfer_content: str,
        account_number: str = "",
        raw_payload: dict[str, Any] | None = None,
    ) -> WebhookProcessResult:
        norm_provider = (provider or "GENERIC").strip().upper()
        if norm_provider not in ("SEPAY", "PAYOS", "GENERIC", "DEMO"):
            norm_provider = "GENERIC"
        clean_tx_id = (external_tx_id or "").strip()[:120]
        if not clean_tx_id:
            raise ValidationError("Thiếu mã giao dịch ngân hàng (external_tx_id)")
        if amount <= 0:
            raise ValidationError("Số tiền webhook phải lớn hơn 0")

        matched_code = extract_intent_code(transfer_content)
        payload_dict = raw_payload if isinstance(raw_payload, dict) else {}

        if self._memory:
            return self._memory_process_webhook(
                provider=norm_provider,
                external_tx_id=clean_tx_id,
                amount=int(amount),
                transfer_content=transfer_content[:255],
                account_number=account_number[:32],
                matched_code=matched_code,
                raw_payload=payload_dict,
            )

        return self._mysql_process_webhook(
            provider=norm_provider,
            external_tx_id=clean_tx_id,
            amount=int(amount),
            transfer_content=transfer_content[:255],
            account_number=account_number[:32],
            matched_code=matched_code,
            raw_payload=payload_dict,
        )

    def simulate_demo_webhook(
        self,
        intent_id: int,
        *,
        amount: int | None = None,
        external_tx_id: str | None = None,
    ) -> WebhookProcessResult:
        if not self._memory:
            raise PermissionDeniedError("Giả lập webhook chỉ khả dụng ở chế độ DEMO")
        intent = self.get_intent(intent_id)
        tx_id = (external_tx_id or f"DEMO-BANK-{uuid4().hex[:10].upper()}").strip()
        paid_amount = int(amount) if amount is not None and amount > 0 else intent.expected_amount
        memo = f"MBVCB.998877.{intent.transfer_content}.CHUYEN KHOAN NHANH 247"
        return self.process_webhook(
            provider="DEMO",
            external_tx_id=tx_id,
            amount=paid_amount,
            transfer_content=memo,
            account_number=intent.account_number,
            raw_payload={
                "simulated": True,
                "gateway": intent.bank_short_name,
                "transferAmount": paid_amount,
                "content": memo,
                "referenceCode": tx_id,
            },
        )

    # ------------------------------------------------------------------
    # Memory (Demo) implementation
    # ------------------------------------------------------------------
    def _unique_memory_code(self) -> str:
        for _ in range(20):
            code = generate_intent_code()
            if code not in self._intents_by_code:
                return code
        return f"VQ{uuid4().hex[:6].upper()}"

    def _memory_process_webhook(
        self,
        *,
        provider: str,
        external_tx_id: str,
        amount: int,
        transfer_content: str,
        account_number: str,
        matched_code: str | None,
        raw_payload: dict[str, Any],
    ) -> WebhookProcessResult:
        now = _utc_now()
        with self._lock:
            dedup_key = (provider, external_tx_id)
            if dedup_key in self._webhook_keys:
                existing_intent = (
                    self._intents.get(self._intents_by_code[matched_code])
                    if matched_code and matched_code in self._intents_by_code
                    else None
                )
                return WebhookProcessResult(
                    outcome="DUPLICATE",
                    provider=provider,
                    external_tx_id=external_tx_id,
                    matched_code=matched_code,
                    intent=existing_intent,
                    settlement_meta={},
                )

            intent = (
                self._intents.get(self._intents_by_code[matched_code])
                if matched_code and matched_code in self._intents_by_code
                else None
            )

            def record_event(outcome: str) -> None:
                self._webhook_keys.add(dedup_key)
                self._webhook_events.append(
                    {
                        "provider": provider,
                        "external_tx_id": external_tx_id,
                        "intent_id": intent.id if intent else None,
                        "matched_code": matched_code,
                        "amount": amount,
                        "transfer_content": transfer_content,
                        "account_number": account_number,
                        "outcome": outcome,
                        "raw_payload": raw_payload,
                        "received_at": now.isoformat(),
                    }
                )

            if intent is None:
                record_event("UNMATCHED")
                return WebhookProcessResult("UNMATCHED", provider, external_tx_id, matched_code, None, {})

            if intent.status == "PAID":
                record_event("ALREADY_PAID")
                return WebhookProcessResult("ALREADY_PAID", provider, external_tx_id, matched_code, intent, {})

            if intent.status in ("CANCELLED", "EXPIRED") or (
                intent.status == "PENDING" and now > intent.expires_at
            ):
                if intent.status == "PENDING":
                    intent.status = "EXPIRED"
                    intent.updated_at = now
                record_event("EXPIRED")
                return WebhookProcessResult("EXPIRED", provider, external_tx_id, matched_code, intent, {})

            # Anti-fraud check: customer modified amount below expected_amount
            if amount < intent.expected_amount:
                intent.status = "UNDERPAID"
                intent.received_amount = amount
                intent.external_tx_id = external_tx_id
                intent.updated_at = now
                record_event("UNDERPAID")
                return WebhookProcessResult("UNDERPAID", provider, external_tx_id, matched_code, intent, {})

            # Exact or overpaid: settle wallet / POS order atomically (resilient when no shift is open)
            cashier = self._resolve_store_cashier(intent.store_id, intent.created_by_employee_id)
            meta = self._settle_domain_operation(
                intent, cashier=cashier, allow_off_shift_webhook=True
            )
            intent.status = "PAID"
            intent.received_amount = amount
            intent.settled_via = "DEMO_WEBHOOK" if provider == "DEMO" else f"WEBHOOK_{provider}"
            intent.external_tx_id = external_tx_id
            intent.settled_by_employee_id = cashier.employee_id
            intent.paid_at = now
            intent.updated_at = now
            record_event("SETTLED")
            return WebhookProcessResult("SETTLED", provider, external_tx_id, matched_code, intent, meta)

    # ------------------------------------------------------------------
    # MySQL 8.4 InnoDB implementation (ACID + SELECT ... FOR UPDATE)
    # ------------------------------------------------------------------
    def _row_to_store_account(self, row: dict[str, Any]) -> StorePaymentAccount:
        return StorePaymentAccount(
            store_id=int(row["store_id"]),
            bank_bin=str(row["bank_bin"]),
            bank_short_name=str(row["bank_short_name"]),
            bank_name=str(row["bank_name"]),
            account_number=str(row["account_number"]),
            account_holder=str(row["account_holder"]),
            transfer_prefix=str(row["transfer_prefix"]),
            is_active=bool(row["is_active"]),
            updated_by=int(row["updated_by"]) if row.get("updated_by") is not None else None,
            updated_at=_as_utc(row["updated_at"]) or _utc_now(),
        )

    def _row_to_intent(self, row: dict[str, Any]) -> PaymentIntentRecord:
        payload = str(row["qr_payload"])
        _, qr_size, qr_path = build_vietqr_svg_data(
            bank_bin=str(row["bank_bin"]),
            account_number=str(row["account_number"]),
            amount=int(row["expected_amount"]),
            transfer_content=str(row["transfer_content"]),
        )
        return PaymentIntentRecord(
            id=int(row["id"]),
            code=str(row["code"]),
            store_id=int(row["store_id"]),
            purpose=str(row["purpose"]),
            customer_id=int(row["customer_id"]) if row.get("customer_id") is not None else None,
            account_id=int(row["account_id"]) if row.get("account_id") is not None else None,
            customer_name=str(row.get("customer_name") or "Hội viên"),
            pos_order_id=int(row["pos_order_id"]) if row.get("pos_order_id") is not None else None,
            pos_order_code=str(row["pos_order_code"]) if row.get("pos_order_code") else None,
            created_by_employee_id=(
                int(row["created_by_employee_id"]) if row.get("created_by_employee_id") is not None else None
            ),
            expected_amount=int(row["expected_amount"]),
            received_amount=int(row["received_amount"]),
            status=str(row["status"]),
            bank_bin=str(row["bank_bin"]),
            bank_short_name=str(row["bank_short_name"]),
            bank_name=str(row["bank_name"]),
            account_number=str(row["account_number"]),
            account_holder=str(row["account_holder"]),
            transfer_content=str(row["transfer_content"]),
            qr_payload=payload,
            qr_size=qr_size,
            qr_path=qr_path,
            settled_via=str(row["settled_via"]) if row.get("settled_via") else None,
            external_tx_id=str(row["external_tx_id"]) if row.get("external_tx_id") else None,
            settled_by_employee_id=(
                int(row["settled_by_employee_id"]) if row.get("settled_by_employee_id") is not None else None
            ),
            expires_at=_as_utc(row["expires_at"]) or _utc_now(),
            paid_at=_as_utc(row.get("paid_at")),
            created_at=_as_utc(row["created_at"]) or _utc_now(),
            updated_at=_as_utc(row["updated_at"]) or _utc_now(),
        )

    def _mysql_get_store_account(self, store_id: int) -> StorePaymentAccount | None:
        with transaction() as conn:
            row = self._repo.get_store_account(conn, store_id)
            return self._row_to_store_account(row) if row else None

    def _mysql_upsert_store_account(self, rec: StorePaymentAccount) -> StorePaymentAccount:
        with transaction() as conn:
            row = self._repo.upsert_store_account(
                conn,
                store_id=rec.store_id,
                bank_bin=rec.bank_bin,
                bank_short_name=rec.bank_short_name,
                bank_name=rec.bank_name,
                account_number=rec.account_number,
                account_holder=rec.account_holder,
                transfer_prefix=rec.transfer_prefix,
                is_active=rec.is_active,
                updated_by=rec.updated_by,
            )
            return self._row_to_store_account(row)

    def _mysql_create_intent(
        self,
        *,
        store_id: int,
        purpose: str,
        customer_id: int | None,
        account_id: int | None,
        customer_name: str,
        pos_order_id: int | None,
        pos_order_code: str | None,
        created_by_employee_id: int | None,
        expected_amount: int,
        bank: StorePaymentAccount,
        expires_at: datetime,
    ) -> PaymentIntentRecord:
        code = generate_intent_code()
        transfer_content = f"{bank.transfer_prefix} {code}"
        qr_payload = build_vietqr_payload(
            bank_bin=bank.bank_bin,
            account_number=bank.account_number,
            amount=expected_amount,
            transfer_content=transfer_content,
        )

        with transaction() as conn:
            if purpose == "POS_ORDER" and pos_order_id is not None:
                self._repo.cancel_pending_pos_intents(conn, pos_order_id)
            intent_id = self._repo.insert_intent(
                conn,
                code=code,
                store_id=store_id,
                purpose=purpose,
                customer_id=customer_id,
                account_id=account_id,
                pos_order_id=pos_order_id,
                created_by_employee_id=created_by_employee_id,
                expected_amount=expected_amount,
                bank_bin=bank.bank_bin,
                bank_short_name=bank.bank_short_name,
                bank_name=bank.bank_name,
                account_number=bank.account_number,
                account_holder=bank.account_holder,
                transfer_content=transfer_content,
                qr_payload=qr_payload,
                expires_at=expires_at,
            )
            row = self._repo.fetch_intent_row(conn, intent_id)
            assert row is not None
            row["customer_name"] = row.get("customer_name") or customer_name
            row["pos_order_code"] = row.get("pos_order_code") or pos_order_code
            return self._row_to_intent(row)

    def _mysql_get_intent(self, intent_id: int) -> PaymentIntentRecord:
        now = _utc_now()
        with transaction() as conn:
            row = self._repo.fetch_intent_row(conn, intent_id)
            if row is None:
                raise NotFoundError("Không tìm thấy giao dịch VietQR")
            intent = self._row_to_intent(row)
            if intent.status == "PENDING" and now > intent.expires_at:
                self._repo.mark_intent_expired(conn, intent_id, only_if_pending=True)
                intent.status = "EXPIRED"
            return intent

    def _mysql_list_intents(
        self,
        *,
        store_id: int | None,
        account_id: int | None,
        limit: int,
    ) -> list[PaymentIntentRecord]:
        with transaction() as conn:
            rows = self._repo.list_intent_rows(
                conn,
                store_id=store_id,
                account_id=account_id,
                limit=limit,
            )
            return [self._row_to_intent(r) for r in rows]

    def _mysql_cancel_intent(
        self,
        intent_id: int,
        *,
        actor: EmployeeSession | None,
        customer_account_id: int | None,
    ) -> PaymentIntentRecord:
        with transaction() as conn:
            row = self._repo.fetch_intent_row(conn, intent_id, for_update=True)
            if row is None:
                raise NotFoundError("Không tìm thấy giao dịch VietQR")
            intent = self._row_to_intent(row)
            self._check_intent_access(intent, actor=actor, customer_account_id=customer_account_id)
            if intent.status == "PAID":
                raise ConflictError("Giao dịch đã thanh toán thành công, không thể hủy")
            if intent.status in ("PENDING", "UNDERPAID"):
                self._repo.mark_intent_cancelled(conn, intent_id)
                intent.status = "CANCELLED"
            return intent

    def _mysql_resolve_store_cashier(self, store_id: int, preferred_employee_id: int | None) -> EmployeeSession:
        with transaction() as conn:
            session = self._repo.resolve_store_cashier(conn, store_id, preferred_employee_id)
            if session is None:
                raise ValidationError("Không tìm thấy thu ngân hoạt động tại cơ sở để hạch toán webhook")
            return session

    def _mysql_confirm_manual(
        self,
        intent_id: int,
        *,
        actor: EmployeeSession,
    ) -> tuple[PaymentIntentRecord, dict[str, Any]]:
        perms = permissions_for(actor.role)
        now = _utc_now()
        with transaction() as conn:
            row = self._repo.fetch_intent_row(conn, intent_id, for_update=True)
            if row is None:
                raise NotFoundError("Không tìm thấy giao dịch VietQR")
            intent = self._row_to_intent(row)
            self._check_intent_access(intent, actor=actor, customer_account_id=None)
            if intent.purpose == "TOP_UP" and Permission.OPERATE_WALLET not in perms:
                raise PermissionDeniedError("Bạn không có quyền xác nhận nạp ví hội viên")
            if intent.purpose == "POS_ORDER" and Permission.POS_COLLECT_PAYMENT not in perms:
                raise PermissionDeniedError("Bạn không có quyền thu tiền đơn POS")
            if intent.status == "PAID":
                raise ConflictError("Giao dịch VietQR này đã được xác nhận thanh toán trước đó")
            if intent.status == "CANCELLED":
                raise ConflictError("Giao dịch VietQR đã bị hủy")
            if intent.status == "PENDING" and now > intent.expires_at:
                self._repo.mark_intent_expired(conn, intent_id)
                raise ConflictError("Mã VietQR đã hết hạn, vui lòng tạo mã mới")

            meta = self._settle_domain_operation(intent, cashier=actor)
            self._repo.mark_intent_paid_manual(
                conn,
                intent_id=intent_id,
                settled_by_employee_id=actor.employee_id,
                paid_at=now,
            )
            updated_row = self._repo.fetch_intent_row(conn, intent_id)
            assert updated_row is not None
            return self._row_to_intent(updated_row), meta

    def _mysql_process_webhook(
        self,
        *,
        provider: str,
        external_tx_id: str,
        amount: int,
        transfer_content: str,
        account_number: str,
        matched_code: str | None,
        raw_payload: dict[str, Any],
    ) -> WebhookProcessResult:
        now = _utc_now()
        raw_json = json.dumps(raw_payload, ensure_ascii=False, default=str)

        with transaction() as conn:
            if self._repo.has_webhook_event(conn, provider=provider, external_tx_id=external_tx_id):
                return WebhookProcessResult("DUPLICATE", provider, external_tx_id, matched_code, None, {})

            intent: PaymentIntentRecord | None = None
            if matched_code:
                row = self._repo.fetch_intent_row_by_code(conn, matched_code, for_update=True)
                if row is not None:
                    intent = self._row_to_intent(row)

            def insert_log(outcome: str, intent_id: int | None) -> bool:
                return self._repo.insert_webhook_event(
                    conn,
                    provider=provider,
                    external_tx_id=external_tx_id,
                    intent_id=intent_id,
                    matched_code=matched_code,
                    amount=amount,
                    transfer_content=transfer_content,
                    account_number=account_number,
                    outcome=outcome,
                    raw_json=raw_json,
                )

            if intent is None:
                if not insert_log("UNMATCHED", None):
                    return WebhookProcessResult("DUPLICATE", provider, external_tx_id, matched_code, None, {})
                return WebhookProcessResult("UNMATCHED", provider, external_tx_id, matched_code, None, {})

            if intent.status == "PAID":
                if not insert_log("ALREADY_PAID", intent.id):
                    return WebhookProcessResult("DUPLICATE", provider, external_tx_id, matched_code, intent, {})
                return WebhookProcessResult("ALREADY_PAID", provider, external_tx_id, matched_code, intent, {})

            if intent.status in ("CANCELLED", "EXPIRED") or (
                intent.status == "PENDING" and now > intent.expires_at
            ):
                if intent.status == "PENDING":
                    self._repo.mark_intent_expired(conn, intent.id)
                    intent.status = "EXPIRED"
                if not insert_log("EXPIRED", intent.id):
                    return WebhookProcessResult("DUPLICATE", provider, external_tx_id, matched_code, intent, {})
                return WebhookProcessResult("EXPIRED", provider, external_tx_id, matched_code, intent, {})

            if amount < intent.expected_amount:
                self._repo.mark_intent_underpaid(
                    conn,
                    intent_id=intent.id,
                    received_amount=amount,
                    external_tx_id=external_tx_id,
                )
                if not insert_log("UNDERPAID", intent.id):
                    return WebhookProcessResult("DUPLICATE", provider, external_tx_id, matched_code, intent, {})
                updated_row = self._repo.fetch_intent_row(conn, intent.id)
                assert updated_row is not None
                return WebhookProcessResult(
                    "UNDERPAID",
                    provider,
                    external_tx_id,
                    matched_code,
                    self._row_to_intent(updated_row),
                    {},
                )

            cashier = self._resolve_store_cashier(intent.store_id, intent.created_by_employee_id)
            if not insert_log("SETTLED", intent.id):
                return WebhookProcessResult("DUPLICATE", provider, external_tx_id, matched_code, intent, {})

            meta = self._settle_domain_operation(
                intent, cashier=cashier, allow_off_shift_webhook=True
            )
            settled_via = f"WEBHOOK_{provider}"
            self._repo.mark_intent_paid_webhook(
                conn,
                intent_id=intent.id,
                received_amount=amount,
                settled_via=settled_via,
                external_tx_id=external_tx_id,
                settled_by_employee_id=cashier.employee_id,
                paid_at=now,
            )
            updated_row = self._repo.fetch_intent_row(conn, intent.id)
            assert updated_row is not None
            return WebhookProcessResult(
                "SETTLED",
                provider,
                external_tx_id,
                matched_code,
                self._row_to_intent(updated_row),
                meta,
            )

"""Dynamic NAPAS VietQR Payment Intent service with idempotent webhook settlement (MySQL & Demo)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
from threading import RLock
from typing import Any
from uuid import uuid4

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
    ) -> None:
        self._services = services
        self._webhook_secret = (webhook_secret or "").strip()
        self._memory = memory
        self._lock = lock or RLock()
        self._actor_setter = actor_setter
        self._actor_resetter = actor_resetter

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
        can_own_store = Permission.MANAGE_PROMOTIONS in perms and actor.store_id == store_id
        if not (can_any_store or can_own_store):
            raise PermissionDeniedError("Bạn không có quyền cấu hình tài khoản ngân hàng VietQR của cơ sở này")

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
    ) -> dict[str, Any]:
        """Execute underlying ACID wallet top-up or POS transfer settlement."""
        token = self._actor_setter(cashier) if self._actor_setter else None
        try:
            if intent.purpose == "TOP_UP":
                if intent.customer_id is None:
                    raise ValidationError("Thiếu thông tin khách hàng cho lệnh nạp ví")
                res = self._services.wallet.top_up(
                    intent.customer_id,
                    intent.expected_amount,
                    PaymentMethod.TRANSFER,
                    cashier.employee_id,
                )
                return {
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
            if intent.purpose == "POS_ORDER":
                if intent.pos_order_id is None:
                    raise ValidationError("Thiếu mã đơn hàng POS")
                paid_order = self._services.menu.pay_order(cashier, intent.pos_order_id, "TRANSFER")
                paid_total = int(_field(paid_order, "total_amount", 0) or 0)
                paid_discount = int(_field(paid_order, "discount_amount", 0) or 0)
                paid_net = _field(paid_order, "net_amount", None)
                paid_acc = _field(paid_order, "account_id", None)
                return {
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
            raise ValidationError(f"Mục đích thanh toán không hợp lệ: {intent.purpose}")
        finally:
            if token is not None and self._actor_resetter:
                self._actor_resetter(token)

    def _resolve_store_cashier(self, store_id: int, preferred_employee_id: int | None) -> EmployeeSession:
        """Resolve an active operational employee in `store_id` for system webhook settlement."""
        identity = getattr(self._services, "identity", None)
        if preferred_employee_id and identity is not None:
            resolved = identity.resolve(preferred_employee_id, 0, store_id)
            if resolved is not None:
                return resolved

        if self._memory:
            data = getattr(getattr(self._services, "customers", None), "_data", None)
            if data is not None:
                # 1. Exact preferred employee if active
                if preferred_employee_id and preferred_employee_id in data.employees:
                    emp = data.employees[preferred_employee_id]
                    if str(emp.status) == "ACTIVE":
                        st = data.stores.get(store_id)
                        return EmployeeSession(
                            employee_id=emp.id,
                            employee_code=emp.code,
                            full_name=emp.full_name,
                            username=emp.username,
                            store_id=store_id,
                            store_code=st.code if st else f"CS{store_id:02d}",
                            store_name=st.name if st else f"Store #{store_id}",
                            role=emp.role,
                        )
                # 2. Any active STAFF / MANAGER / DIRECTOR in the store (or chain director)
                for wanted_roles in ((Role.STAFF, Role.MANAGER), (Role.DIRECTOR,)):
                    for emp in data.employees.values():
                        if emp.role in wanted_roles and str(emp.status) == "ACTIVE":
                            if emp.store_id == store_id or emp.role == Role.DIRECTOR:
                                st = data.stores.get(store_id)
                                return EmployeeSession(
                                    employee_id=emp.id,
                                    employee_code=emp.code,
                                    full_name=emp.full_name,
                                    username=emp.username,
                                    store_id=store_id,
                                    store_code=st.code if st else f"CS{store_id:02d}",
                                    store_name=st.name if st else f"Store #{store_id}",
                                    role=emp.role,
                                )
            raise ValidationError("Không tìm thấy thu ngân hoạt động tại cơ sở để ghi nhận sổ cái")

        return self._mysql_resolve_store_cashier(store_id, preferred_employee_id)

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

            # Exact or overpaid: settle wallet / POS order atomically
            cashier = self._resolve_store_cashier(intent.store_id, intent.created_by_employee_id)
            meta = self._settle_domain_operation(intent, cashier=cashier)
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
        from cyberhub_manager.infrastructure.database.transaction import transaction

        with transaction() as conn:
            cur = conn.cursor(dictionary=True)
            try:
                cur.execute(
                    "SELECT * FROM store_payment_accounts WHERE store_id = %s",
                    (store_id,),
                )
                row = cur.fetchone()
                return self._row_to_store_account(row) if row else None
            finally:
                cur.close()

    def _mysql_upsert_store_account(self, rec: StorePaymentAccount) -> StorePaymentAccount:
        from cyberhub_manager.infrastructure.database.transaction import transaction

        with transaction() as conn:
            cur = conn.cursor(dictionary=True)
            try:
                cur.execute(
                    """
                    INSERT INTO store_payment_accounts (
                        store_id, bank_bin, bank_short_name, bank_name,
                        account_number, account_holder, transfer_prefix,
                        is_active, updated_by
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON DUPLICATE KEY UPDATE
                        bank_bin = VALUES(bank_bin),
                        bank_short_name = VALUES(bank_short_name),
                        bank_name = VALUES(bank_name),
                        account_number = VALUES(account_number),
                        account_holder = VALUES(account_holder),
                        transfer_prefix = VALUES(transfer_prefix),
                        is_active = VALUES(is_active),
                        updated_by = VALUES(updated_by)
                    """,
                    (
                        rec.store_id,
                        rec.bank_bin,
                        rec.bank_short_name,
                        rec.bank_name,
                        rec.account_number,
                        rec.account_holder,
                        rec.transfer_prefix,
                        1 if rec.is_active else 0,
                        rec.updated_by,
                    ),
                )
                cur.execute(
                    "SELECT * FROM store_payment_accounts WHERE store_id = %s",
                    (rec.store_id,),
                )
                return self._row_to_store_account(cur.fetchone())
            finally:
                cur.close()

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
        from cyberhub_manager.infrastructure.database.transaction import transaction

        code = generate_intent_code()
        transfer_content = f"{bank.transfer_prefix} {code}"
        qr_payload = build_vietqr_payload(
            bank_bin=bank.bank_bin,
            account_number=bank.account_number,
            amount=expected_amount,
            transfer_content=transfer_content,
        )
        naive_exp = expires_at.astimezone(timezone.utc).replace(tzinfo=None)

        with transaction() as conn:
            cur = conn.cursor(dictionary=True)
            try:
                if purpose == "POS_ORDER" and pos_order_id is not None:
                    cur.execute(
                        "UPDATE payment_intents SET status = 'CANCELLED' WHERE pos_order_id = %s AND status = 'PENDING'",
                        (pos_order_id,),
                    )
                cur.execute(
                    """
                    INSERT INTO payment_intents (
                        code, store_id, purpose, customer_id, account_id, pos_order_id,
                        created_by_employee_id, expected_amount, bank_bin, bank_short_name,
                        bank_name, account_number, account_holder, transfer_content,
                        qr_payload, expires_at
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        code,
                        store_id,
                        purpose,
                        customer_id,
                        account_id,
                        pos_order_id,
                        created_by_employee_id,
                        expected_amount,
                        bank.bank_bin,
                        bank.bank_short_name,
                        bank.bank_name,
                        bank.account_number,
                        bank.account_holder,
                        transfer_content,
                        qr_payload,
                        naive_exp,
                    ),
                )
                intent_id = int(cur.lastrowid)
                row = self._mysql_fetch_intent_row(cur, intent_id)
                row["customer_name"] = row.get("customer_name") or customer_name
                row["pos_order_code"] = row.get("pos_order_code") or pos_order_code
                return self._row_to_intent(row)
            finally:
                cur.close()

    @staticmethod
    def _mysql_fetch_intent_row(cur: Any, intent_id: int, *, for_update: bool = False) -> dict[str, Any] | None:
        suffix = " FOR UPDATE" if for_update else ""
        cur.execute(
            f"""
            SELECT pi.*, c.full_name AS customer_name, mo.code AS pos_order_code
            FROM payment_intents AS pi
            LEFT JOIN customers AS c ON c.id = pi.customer_id
            LEFT JOIN menu_orders AS mo ON mo.id = pi.pos_order_id
            WHERE pi.id = %s{suffix}
            """,
            (intent_id,),
        )
        return cur.fetchone()

    def _mysql_get_intent(self, intent_id: int) -> PaymentIntentRecord:
        from cyberhub_manager.infrastructure.database.transaction import transaction

        now = _utc_now()
        with transaction() as conn:
            cur = conn.cursor(dictionary=True)
            try:
                row = self._mysql_fetch_intent_row(cur, intent_id)
                if row is None:
                    raise NotFoundError("Không tìm thấy giao dịch VietQR")
                intent = self._row_to_intent(row)
                if intent.status == "PENDING" and now > intent.expires_at:
                    cur.execute(
                        "UPDATE payment_intents SET status = 'EXPIRED' WHERE id = %s AND status = 'PENDING'",
                        (intent_id,),
                    )
                    intent.status = "EXPIRED"
                return intent
            finally:
                cur.close()

    def _mysql_list_intents(
        self,
        *,
        store_id: int | None,
        account_id: int | None,
        limit: int,
    ) -> list[PaymentIntentRecord]:
        from cyberhub_manager.infrastructure.database.transaction import transaction

        clauses: list[str] = []
        params: list[Any] = []
        if store_id is not None:
            clauses.append("pi.store_id = %s")
            params.append(store_id)
        if account_id is not None:
            clauses.append("pi.account_id = %s")
            params.append(account_id)
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(max(1, min(100, limit)))
        with transaction() as conn:
            cur = conn.cursor(dictionary=True)
            try:
                cur.execute(
                    f"""
                    SELECT pi.*, c.full_name AS customer_name, mo.code AS pos_order_code
                    FROM payment_intents AS pi
                    LEFT JOIN customers AS c ON c.id = pi.customer_id
                    LEFT JOIN menu_orders AS mo ON mo.id = pi.pos_order_id
                    {where_sql}
                    ORDER BY pi.created_at DESC
                    LIMIT %s
                    """,
                    tuple(params),
                )
                return [self._row_to_intent(r) for r in cur.fetchall()]
            finally:
                cur.close()

    def _mysql_cancel_intent(
        self,
        intent_id: int,
        *,
        actor: EmployeeSession | None,
        customer_account_id: int | None,
    ) -> PaymentIntentRecord:
        from cyberhub_manager.infrastructure.database.transaction import transaction

        with transaction() as conn:
            cur = conn.cursor(dictionary=True)
            try:
                row = self._mysql_fetch_intent_row(cur, intent_id, for_update=True)
                if row is None:
                    raise NotFoundError("Không tìm thấy giao dịch VietQR")
                intent = self._row_to_intent(row)
                self._check_intent_access(intent, actor=actor, customer_account_id=customer_account_id)
                if intent.status == "PAID":
                    raise ConflictError("Giao dịch đã thanh toán thành công, không thể hủy")
                if intent.status in ("PENDING", "UNDERPAID"):
                    cur.execute("UPDATE payment_intents SET status = 'CANCELLED' WHERE id = %s", (intent_id,))
                    intent.status = "CANCELLED"
                return intent
            finally:
                cur.close()

    def _mysql_resolve_store_cashier(self, store_id: int, preferred_employee_id: int | None) -> EmployeeSession:
        from cyberhub_manager.infrastructure.database.transaction import transaction

        with transaction() as conn:
            cur = conn.cursor(dictionary=True)
            try:
                if preferred_employee_id:
                    cur.execute(
                        """
                        SELECT e.id, e.code, e.full_name, e.username, e.role,
                               s.id AS store_id, s.code AS store_code, s.name AS store_name
                        FROM employees e
                        JOIN stores s ON s.id = %s
                        WHERE e.id = %s AND e.status = 'ACTIVE'
                        """,
                        (store_id, preferred_employee_id),
                    )
                    row = cur.fetchone()
                    if row:
                        return EmployeeSession(
                            employee_id=int(row["id"]),
                            employee_code=str(row["code"]),
                            full_name=str(row["full_name"]),
                            username=str(row["username"]),
                            store_id=int(row["store_id"]),
                            store_code=str(row["store_code"]),
                            store_name=str(row["store_name"]),
                            role=Role(str(row["role"])),
                        )

                cur.execute(
                    """
                    SELECT e.id, e.code, e.full_name, e.username, e.role,
                           s.id AS store_id, s.code AS store_code, s.name AS store_name
                    FROM employees e
                    JOIN stores s ON s.id = %s
                    WHERE e.status = 'ACTIVE'
                      AND ((e.store_id = %s AND e.role IN ('STAFF', 'MANAGER')) OR e.role = 'DIRECTOR')
                    ORDER BY FIELD(e.role, 'STAFF', 'MANAGER', 'DIRECTOR'), e.id ASC
                    LIMIT 1
                    """,
                    (store_id, store_id),
                )
                row = cur.fetchone()
                if not row:
                    raise ValidationError("Không tìm thấy thu ngân hoạt động tại cơ sở để hạch toán webhook")
                return EmployeeSession(
                    employee_id=int(row["id"]),
                    employee_code=str(row["code"]),
                    full_name=str(row["full_name"]),
                    username=str(row["username"]),
                    store_id=int(row["store_id"]),
                    store_code=str(row["store_code"]),
                    store_name=str(row["store_name"]),
                    role=Role(str(row["role"])),
                )
            finally:
                cur.close()

    def _mysql_confirm_manual(
        self,
        intent_id: int,
        *,
        actor: EmployeeSession,
    ) -> tuple[PaymentIntentRecord, dict[str, Any]]:
        from cyberhub_manager.infrastructure.database.transaction import transaction

        perms = permissions_for(actor.role)
        now = _utc_now()
        naive_now = now.replace(tzinfo=None)
        with transaction() as conn:
            cur = conn.cursor(dictionary=True)
            try:
                row = self._mysql_fetch_intent_row(cur, intent_id, for_update=True)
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
                    cur.execute("UPDATE payment_intents SET status = 'EXPIRED' WHERE id = %s", (intent_id,))
                    raise ConflictError("Mã VietQR đã hết hạn, vui lòng tạo mã mới")

                meta = self._settle_domain_operation(intent, cashier=actor)
                cur.execute(
                    """
                    UPDATE payment_intents
                    SET status = 'PAID',
                        received_amount = expected_amount,
                        settled_via = 'MANUAL_STAFF',
                        settled_by_employee_id = %s,
                        paid_at = %s
                    WHERE id = %s
                    """,
                    (actor.employee_id, naive_now, intent_id),
                )
                updated = self._row_to_intent(self._mysql_fetch_intent_row(cur, intent_id))
                return updated, meta
            finally:
                cur.close()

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
        from mysql.connector import IntegrityError
        from cyberhub_manager.infrastructure.database.transaction import transaction

        now = _utc_now()
        naive_now = now.replace(tzinfo=None)
        raw_json = json.dumps(raw_payload, ensure_ascii=False, default=str)

        with transaction() as conn:
            cur = conn.cursor(dictionary=True)
            try:
                cur.execute(
                    "SELECT id FROM payment_webhook_events WHERE provider = %s AND external_tx_id = %s",
                    (provider, external_tx_id),
                )
                if cur.fetchone() is not None:
                    return WebhookProcessResult("DUPLICATE", provider, external_tx_id, matched_code, None, {})

                intent: PaymentIntentRecord | None = None
                if matched_code:
                    cur.execute(
                        """
                        SELECT pi.*, c.full_name AS customer_name, mo.code AS pos_order_code
                        FROM payment_intents AS pi
                        LEFT JOIN customers AS c ON c.id = pi.customer_id
                        LEFT JOIN menu_orders AS mo ON mo.id = pi.pos_order_id
                        WHERE pi.code = %s
                        FOR UPDATE
                        """,
                        (matched_code,),
                    )
                    row = cur.fetchone()
                    if row is not None:
                        intent = self._row_to_intent(row)

                def insert_log(outcome: str, intent_id: int | None) -> bool:
                    try:
                        cur.execute(
                            """
                            INSERT INTO payment_webhook_events (
                                provider, external_tx_id, intent_id, matched_code,
                                amount, transfer_content, account_number, outcome, raw_payload
                            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                            """,
                            (
                                provider,
                                external_tx_id,
                                intent_id,
                                matched_code,
                                amount,
                                transfer_content,
                                account_number,
                                outcome,
                                raw_json,
                            ),
                        )
                        return True
                    except IntegrityError:
                        return False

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
                        cur.execute("UPDATE payment_intents SET status = 'EXPIRED' WHERE id = %s", (intent.id,))
                        intent.status = "EXPIRED"
                    if not insert_log("EXPIRED", intent.id):
                        return WebhookProcessResult("DUPLICATE", provider, external_tx_id, matched_code, intent, {})
                    return WebhookProcessResult("EXPIRED", provider, external_tx_id, matched_code, intent, {})

                if amount < intent.expected_amount:
                    cur.execute(
                        """
                        UPDATE payment_intents
                        SET status = 'UNDERPAID', received_amount = %s, external_tx_id = %s
                        WHERE id = %s
                        """,
                        (amount, external_tx_id, intent.id),
                    )
                    if not insert_log("UNDERPAID", intent.id):
                        return WebhookProcessResult("DUPLICATE", provider, external_tx_id, matched_code, intent, {})
                    updated = self._row_to_intent(self._mysql_fetch_intent_row(cur, intent.id))
                    return WebhookProcessResult("UNDERPAID", provider, external_tx_id, matched_code, updated, {})

                cashier = self._resolve_store_cashier(intent.store_id, intent.created_by_employee_id)
                if not insert_log("SETTLED", intent.id):
                    return WebhookProcessResult("DUPLICATE", provider, external_tx_id, matched_code, intent, {})

                meta = self._settle_domain_operation(intent, cashier=cashier)
                settled_via = f"WEBHOOK_{provider}"
                cur.execute(
                    """
                    UPDATE payment_intents
                    SET status = 'PAID',
                        received_amount = %s,
                        settled_via = %s,
                        external_tx_id = %s,
                        settled_by_employee_id = %s,
                        paid_at = %s
                    WHERE id = %s
                    """,
                    (amount, settled_via, external_tx_id, cashier.employee_id, naive_now, intent.id),
                )
                updated = self._row_to_intent(self._mysql_fetch_intent_row(cur, intent.id))
                return WebhookProcessResult("SETTLED", provider, external_tx_id, matched_code, updated, meta)
            finally:
                cur.close()

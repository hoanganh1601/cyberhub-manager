"""P2 Enterprise Security service: Employee 2FA (TOTP) & Decree 13/2023/ND-CP Customer Privacy."""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone
import hashlib
import hmac
import json
import secrets
from threading import RLock
from typing import Any

from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.enums import AccountStatus, CustomerStatus, Role
from cyberhub_manager.domain.exceptions import (
    AuthenticationError,
    ConflictError,
    PermissionDeniedError,
    ValidationError,
)
from cyberhub_manager.domain.policies import CustomerSession
from cyberhub_manager.infrastructure.pii_crypto import (
    blind_index_phone,
    decrypt_pii,
    encrypt_pii,
    extract_phone_last4,
)
from cyberhub_manager.infrastructure.security import verify_password
from cyberhub_manager.infrastructure.totp import (
    build_otpauth_uri,
    build_totp_qr_svg_data,
    generate_totp_secret,
    verify_totp_code,
)

PRIVACY_CONSENT_VERSION = "ND13-2026-v1"
TOTP_ELIGIBLE_ROLES = frozenset({Role.ADMIN, Role.DIRECTOR, Role.MANAGER})
_RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _generate_recovery_codes(count: int = 8) -> list[str]:
    codes: list[str] = []
    for _ in range(count):
        left = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(4))
        right = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(4))
        codes.append(f"{left}-{right}")
    return codes


def _normalize_recovery_code(raw: str) -> str:
    return "".join(ch for ch in (raw or "").upper() if ch.isalnum())


def _hash_recovery_code(employee_id: int, raw: str) -> str:
    norm = _normalize_recovery_code(raw)
    return hashlib.sha256(f"ch2fa:{employee_id}:{norm}".encode("utf-8")).hexdigest()


def _parse_recovery_hashes(raw: Any) -> list[str]:
    if not raw:
        return []
    if isinstance(raw, list):
        return [str(x) for x in raw if x]
    try:
        parsed = json.loads(str(raw))
        return [str(x) for x in parsed if x] if isinstance(parsed, list) else []
    except Exception:  # noqa: BLE001
        return []


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


class SecurityP2Service:
    """Manages employee RFC 6238 TOTP 2FA and customer Decree 13 privacy controls (MySQL & Demo)."""

    def __init__(
        self,
        *,
        services: Any,
        auth_sessions: Any,
        memory: bool = True,
        lock: RLock | None = None,
    ) -> None:
        self._services = services
        self._auth_sessions = auth_sessions
        self._memory = memory
        self._lock = lock or RLock()

        # In-memory state for Demo mode (also tracks anti-replay last accepted TOTP time step)
        self._totp_records: dict[int, dict[str, Any]] = {}
        self._pending_totp: dict[int, str] = {}
        self._last_totp_step: dict[int, int] = {}
        self._customer_consents: dict[int, dict[str, Any]] = {}

    # ------------------------------------------------------------------
    # Employee 2FA (RFC 6238 TOTP)
    # ------------------------------------------------------------------
    @staticmethod
    def role_supports_2fa(role: Role | str) -> bool:
        try:
            return Role(str(role)) in TOTP_ELIGIBLE_ROLES
        except ValueError:
            return False

    def _load_totp_record(self, employee_id: int) -> dict[str, Any]:
        if self._memory:
            with self._lock:
                rec = self._totp_records.get(employee_id)
                if rec is None:
                    return {"enabled": False, "secret_enc": None, "enabled_at": None, "recovery_hashes": []}
                return {
                    **rec,
                    "recovery_hashes": list(rec.get("recovery_hashes") or []),
                }

        from cyberhub_manager.infrastructure.database.transaction import transaction

        with transaction() as conn:
            cursor = conn.cursor(dictionary=True)
            try:
                cursor.execute(
                    "SELECT totp_secret, totp_enabled, totp_enabled_at, totp_recovery_hashes "
                    "FROM employees WHERE id=%s",
                    (employee_id,),
                )
                row = cursor.fetchone()
            finally:
                cursor.close()
        if not row:
            return {"enabled": False, "secret_enc": None, "enabled_at": None, "recovery_hashes": []}
        enabled_at = row.get("totp_enabled_at")
        if enabled_at is not None and getattr(enabled_at, "tzinfo", None) is None:
            enabled_at = enabled_at.replace(tzinfo=timezone.utc)
        return {
            "enabled": bool(row.get("totp_enabled")),
            "secret_enc": row.get("totp_secret"),
            "enabled_at": enabled_at,
            "recovery_hashes": _parse_recovery_hashes(row.get("totp_recovery_hashes")),
        }

    def _save_totp_record(
        self,
        employee_id: int,
        *,
        secret_enc: str | None,
        enabled: bool,
        enabled_at: datetime | None,
        recovery_hashes: list[str] | None = None,
    ) -> None:
        hashes = list(recovery_hashes) if recovery_hashes else []
        if self._memory:
            with self._lock:
                self._totp_records[employee_id] = {
                    "enabled": bool(enabled),
                    "secret_enc": secret_enc,
                    "enabled_at": enabled_at,
                    "recovery_hashes": hashes,
                }
            return

        from cyberhub_manager.infrastructure.database.transaction import transaction

        db_ts = enabled_at.astimezone(timezone.utc).replace(tzinfo=None) if enabled_at else None
        db_hashes = json.dumps(hashes) if hashes else None
        with transaction() as conn:
            cursor = conn.cursor()
            try:
                cursor.execute(
                    "UPDATE employees SET totp_secret=%s, totp_enabled=%s, totp_enabled_at=%s, "
                    "totp_recovery_hashes=%s WHERE id=%s",
                    (secret_enc, bool(enabled), db_ts, db_hashes, employee_id),
                )
            finally:
                cursor.close()

    def is_2fa_enabled(self, employee_id: int) -> bool:
        return bool(self._load_totp_record(employee_id).get("enabled"))

    def _verify_employee_password(self, actor: EmployeeSession, password: str) -> None:
        if not isinstance(password, str) or not password:
            raise AuthenticationError("Mật khẩu hiện tại không đúng")
        try:
            self._services.auth.login(actor.username, password)
        except AuthenticationError as exc:
            raise AuthenticationError("Mật khẩu hiện tại không đúng") from exc

    def get_2fa_status(
        self, actor: EmployeeSession, *, require_privileged_2fa: bool = False
    ) -> dict[str, Any]:
        rec = self._load_totp_record(actor.employee_id)
        supported = self.role_supports_2fa(actor.role)
        return {
            "enabled": bool(rec["enabled"]),
            "supported": supported,
            "recommended": actor.role in (Role.ADMIN, Role.DIRECTOR),
            "required": bool(require_privileged_2fa and supported),
            "recovery_codes_remaining": len(rec.get("recovery_hashes") or []),
            "enabled_at": rec["enabled_at"].isoformat() if rec["enabled_at"] else None,
        }

    def begin_2fa_setup(self, actor: EmployeeSession, current_password: str) -> dict[str, Any]:
        if not self.role_supports_2fa(actor.role):
            raise PermissionDeniedError(
                "Xác thực 2 lớp (2FA) áp dụng cho vai trò Quản trị viên, Giám đốc và Quản lý cơ sở."
            )
        self._verify_employee_password(actor, current_password)
        secret = generate_totp_secret()
        with self._lock:
            self._pending_totp[actor.employee_id] = encrypt_pii(secret) or secret
        uri = build_otpauth_uri(secret, account_name=actor.username)
        qr_size, qr_path = build_totp_qr_svg_data(uri)
        return {
            "secret": secret,
            "otpauth_uri": uri,
            "qr_size": qr_size,
            "qr_path": qr_path,
        }

    def enable_2fa(self, actor: EmployeeSession, code: str) -> dict[str, Any]:
        if not self.role_supports_2fa(actor.role):
            raise PermissionDeniedError("Vai trò hiện tại không hỗ trợ thiết lập 2FA.")
        with self._lock:
            pending_enc = self._pending_totp.get(actor.employee_id)
        if not pending_enc:
            raise ConflictError("Vui lòng khởi tạo mã QR thiết lập 2FA trước khi xác nhận.")
        secret = decrypt_pii(pending_enc)
        if not secret:
            raise ConflictError("Phiên thiết lập 2FA không hợp lệ.")
        step = verify_totp_code(secret, code)
        if step is None:
            raise ValidationError(field_errors={"code": "Mã OTP 6 số không đúng hoặc đã hết hạn."})
        now = _utc_now()
        recovery_codes = _generate_recovery_codes(8)
        recovery_hashes = [_hash_recovery_code(actor.employee_id, c) for c in recovery_codes]
        self._save_totp_record(
            actor.employee_id,
            secret_enc=encrypt_pii(secret),
            enabled=True,
            enabled_at=now,
            recovery_hashes=recovery_hashes,
        )
        with self._lock:
            self._pending_totp.pop(actor.employee_id, None)
            self._last_totp_step[actor.employee_id] = step
        return {
            "enabled": True,
            "supported": True,
            "recommended": actor.role in (Role.ADMIN, Role.DIRECTOR),
            "required": False,
            "recovery_codes_remaining": len(recovery_hashes),
            "recovery_codes": recovery_codes,
            "enabled_at": now.isoformat(),
        }

    def disable_2fa(self, actor: EmployeeSession, current_password: str, code: str) -> dict[str, Any]:
        rec = self._load_totp_record(actor.employee_id)
        if not rec["enabled"] or not rec["secret_enc"]:
            raise ConflictError("Tài khoản chưa bật xác thực 2 lớp (2FA).")
        self._verify_employee_password(actor, current_password)
        secret = decrypt_pii(rec["secret_enc"])
        with self._lock:
            last_step = self._last_totp_step.get(actor.employee_id)
        step = verify_totp_code(secret or "", code, last_used_step=last_step)
        if step is None:
            raise ValidationError(field_errors={"code": "Mã OTP 6 số không đúng hoặc đã được sử dụng."})
        self._save_totp_record(
            actor.employee_id, secret_enc=None, enabled=False, enabled_at=None, recovery_hashes=[]
        )
        with self._lock:
            self._last_totp_step[actor.employee_id] = step
        return {
            "enabled": False,
            "supported": self.role_supports_2fa(actor.role),
            "recommended": actor.role in (Role.ADMIN, Role.DIRECTOR),
            "required": False,
            "recovery_codes_remaining": 0,
            "enabled_at": None,
        }

    def admin_reset_employee_2fa(self, actor: EmployeeSession, target_employee_id: int) -> dict[str, Any]:
        """Emergency ADMIN 2FA reset when a privileged employee loses their authenticator device."""
        if actor.employee_id == target_employee_id:
            raise ValidationError(
                field_errors={
                    "employee_id": "Không thể tự đặt lại 2FA bằng quyền Admin; vui lòng tắt 2FA bằng mật khẩu và OTP."
                }
            )
        self._save_totp_record(
            target_employee_id, secret_enc=None, enabled=False, enabled_at=None, recovery_hashes=[]
        )
        with self._lock:
            self._pending_totp.pop(target_employee_id, None)
            self._last_totp_step.pop(target_employee_id, None)
        self._auth_sessions.revoke_all("EMPLOYEE", target_employee_id)
        return {
            "employee_id": target_employee_id,
            "two_factor_reset": True,
            "sessions_revoked": True,
            "reset_at": _utc_now().isoformat(),
        }

    def verify_employee_login_2fa(self, actor: EmployeeSession, totp_code: str | None) -> bool:
        """Enforce TOTP or single-use recovery code verification during staff login when 2FA is active.

        Returns True if a single-use recovery code was consumed (caller should audit it), False otherwise.
        """
        rec = self._load_totp_record(actor.employee_id)
        if not rec["enabled"] or not rec["secret_enc"]:
            return False
        cleaned = (totp_code or "").strip()
        if not cleaned:
            err = AuthenticationError(
                "Tài khoản đã bật xác thực 2 lớp (2FA). Vui lòng nhập mã OTP 6 số hoặc mã khôi phục dự phòng."
            )
            err.code = "TOTP_REQUIRED"  # type: ignore[misc]
            raise err
        secret = decrypt_pii(rec["secret_enc"])
        with self._lock:
            last_step = self._last_totp_step.get(actor.employee_id)
        step = verify_totp_code(secret or "", cleaned, last_used_step=last_step)
        if step is not None:
            with self._lock:
                self._last_totp_step[actor.employee_id] = step
            return False

        # Fallback: check single-use recovery codes (XXXX-XXXX) and burn on match
        remaining_hashes: list[str] = list(rec.get("recovery_hashes") or [])
        if remaining_hashes and len(_normalize_recovery_code(cleaned)) == 8:
            candidate_hash = _hash_recovery_code(actor.employee_id, cleaned)
            matched_idx: int | None = None
            for idx, stored_hash in enumerate(remaining_hashes):
                if hmac.compare_digest(candidate_hash, stored_hash):
                    matched_idx = idx
            if matched_idx is not None:
                remaining_hashes.pop(matched_idx)
                self._save_totp_record(
                    actor.employee_id,
                    secret_enc=rec["secret_enc"],
                    enabled=True,
                    enabled_at=rec["enabled_at"],
                    recovery_hashes=remaining_hashes,
                )
                return True

        err = AuthenticationError("Mã OTP 6 số hoặc mã khôi phục không hợp lệ, đã hết hạn hoặc đã được dùng.")
        err.code = "TOTP_INVALID"  # type: ignore[misc]
        raise err

    # ------------------------------------------------------------------
    # Customer Privacy & Decree 13 / 2023 / ND-CP Compliance
    # ------------------------------------------------------------------
    def record_customer_consent(
        self, customer_id: int, version: str = PRIVACY_CONSENT_VERSION
    ) -> dict[str, Any]:
        now = _utc_now()
        if self._memory:
            with self._lock:
                self._customer_consents[customer_id] = {
                    "version": version,
                    "consented_at": now.isoformat(),
                }
            return self._customer_consents[customer_id]

        from cyberhub_manager.infrastructure.database.transaction import transaction

        with transaction() as conn:
            cursor = conn.cursor()
            try:
                cursor.execute(
                    "UPDATE customers SET privacy_consent_version=%s, privacy_consent_at=%s WHERE id=%s",
                    (version, now.astimezone(timezone.utc).replace(tzinfo=None), customer_id),
                )
            finally:
                cursor.close()
        return {"version": version, "consented_at": now.isoformat()}

    def get_customer_consent(self, customer_id: int) -> dict[str, Any]:
        if self._memory:
            with self._lock:
                rec = self._customer_consents.get(customer_id)
            if rec:
                return dict(rec)
            return {"version": PRIVACY_CONSENT_VERSION, "consented_at": None}

        from cyberhub_manager.infrastructure.database.transaction import transaction

        with transaction() as conn:
            cursor = conn.cursor(dictionary=True)
            try:
                cursor.execute(
                    "SELECT privacy_consent_version, privacy_consent_at FROM customers WHERE id=%s",
                    (customer_id,),
                )
                row = cursor.fetchone()
            finally:
                cursor.close()
        if not row or not row.get("privacy_consent_version"):
            return {"version": PRIVACY_CONSENT_VERSION, "consented_at": None}
        ts = row.get("privacy_consent_at")
        if ts is not None and getattr(ts, "tzinfo", None) is None:
            ts = ts.replace(tzinfo=timezone.utc)
        return {
            "version": str(row["privacy_consent_version"]),
            "consented_at": ts.isoformat() if ts else None,
        }

    def export_customer_personal_data(self, customer: CustomerSession) -> dict[str, Any]:
        """Compile a Decree 13 Article 9 / Data Portability JSON export strictly for the owning customer."""
        profile = self._services.portal.profile(customer)
        snapshot = self._services.portal.snapshot(customer)
        consent = self.get_customer_consent(customer.customer_id)
        sessions = self._auth_sessions.list_active_sessions("CUSTOMER", customer.account_id)
        vouchers: list[dict[str, Any]] = []
        if getattr(self._services, "vouchers", None) is not None:
            try:
                vouchers = list(self._services.vouchers.portal_vouchers(customer))
            except Exception:  # noqa: BLE001
                vouchers = []
        return {
            "schema": "cyberhub.nd13.personal_data_export.v1",
            "exported_at": _utc_now().isoformat(),
            "regulation": "Nghị định 13/2023/NĐ-CP về Bảo vệ Dữ liệu Cá nhân",
            "consent": consent,
            "profile": {
                "customer_code": profile.get("customer_code"),
                "account_code": profile.get("account_code"),
                "username": profile.get("username"),
                "full_name": profile.get("full_name"),
                "phone": profile.get("phone"),
                "status": profile.get("status"),
            },
            "wallet": snapshot.get("wallet", {}),
            "transactions": snapshot.get("transactions", []),
            "usage_sessions": snapshot.get("sessions", []),
            "invoices": snapshot.get("invoices", []),
            "vouchers": vouchers,
            "active_login_sessions": sessions,
        }

    def close_and_anonymize_customer_account(
        self,
        customer: CustomerSession,
        *,
        current_password: str,
        confirmation_text: str,
    ) -> dict[str, Any]:
        """Decree 13 Right to Erasure: verify password, ensure zero cash balance & no active play session,
        then anonymize PII while preserving immutable accounting/tax invoice ledger references."""
        if (confirmation_text or "").strip().upper() != "XOA TAI KHOAN":
            raise ValidationError(
                field_errors={
                    "confirmation_text": 'Vui lòng nhập chính xác "XOA TAI KHOAN" để xác nhận.'
                }
            )
        # Re-authenticate customer password
        try:
            self._services.portal.login(customer.username, current_password)
        except AuthenticationError as exc:
            raise ValidationError(
                field_errors={"current_password": "Mật khẩu hiện tại không đúng."}
            ) from exc

        dash = self._services.portal.dashboard(customer, days=7)
        if dash.get("active_sessions"):
            raise ConflictError(
                "Không thể đóng tài khoản khi bạn vẫn còn phiên chơi máy đang hoạt động. Vui lòng kết thúc phiên trước."
            )
        wallet = dash.get("wallet", {})
        cash_balance = int(wallet.get("cash_balance", 0))
        if cash_balance > 0:
            raise ConflictError(
                f"Tài khoản vẫn còn số dư tiền mặt {cash_balance:,} đ. Vui lòng sử dụng hết hoặc làm thủ tục hoàn tiền tại quầy trước khi đóng tài khoản.".replace(
                    ",", "."
                )
            )

        anon_name = f"Hội viên đã ẩn danh #{customer.customer_id}"
        anon_phone = f"00{customer.customer_id:08d}"[-10:]

        if self._memory:
            data = getattr(getattr(self._services, "customers", None), "_data", None)
            mgmt_repo = getattr(getattr(self._services, "management", None), "_repo", None)
            if data is not None and customer.customer_id in data.customers:
                cust_obj = data.customers[customer.customer_id]
                cust_obj.update_profile(anon_name, anon_phone)
                cust_obj.deactivate()
                if mgmt_repo is not None:
                    mgmt_repo.avatars.pop(customer.account_id, None)
                    mgmt_repo.auth_versions[customer.account_id] = (
                        mgmt_repo.auth_versions.get(customer.account_id, 0) + 1
                    )
        else:
            from cyberhub_manager.infrastructure.database.transaction import transaction

            with transaction() as conn:
                cursor = conn.cursor()
                try:
                    cursor.execute(
                        "UPDATE customers SET full_name=%s, phone=%s, phone_hash=%s, phone_last4=%s, "
                        "email=NULL, email_hash=NULL, status='INACTIVE' WHERE id=%s",
                        (
                            anon_name,
                            encrypt_pii(anon_phone),
                            blind_index_phone(anon_phone),
                            extract_phone_last4(anon_phone),
                            customer.customer_id,
                        ),
                    )
                    cursor.execute(
                        "UPDATE accounts SET status='LOCKED', web_login_enabled=FALSE, "
                        "auth_version=auth_version+1 WHERE id=%s",
                        (customer.account_id,),
                    )
                    cursor.execute(
                        "DELETE FROM customer_avatars WHERE account_id=%s",
                        (customer.account_id,),
                    )
                finally:
                    cursor.close()

        self._auth_sessions.revoke_all("CUSTOMER", customer.account_id)
        return {
            "anonymized": True,
            "customer_id": customer.customer_id,
            "closed_at": _utc_now().isoformat(),
        }

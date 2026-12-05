"""Store-scoped administration shared by both clients, including audit and RBAC."""

from dataclasses import replace
from datetime import datetime, timezone
import re
from uuid import uuid4

from cyberhub_manager.domain.enums import Role
from cyberhub_manager.domain.identity_provisioning import (
    generate_temporary_password,
    suggest_employee_username,
)
from cyberhub_manager.domain.exceptions import (
    ConflictError,
    NotFoundError,
    PermissionDeniedError,
    ValidationError,
)
from cyberhub_manager.domain.policies import Permission, Promotion, can, chain_director, separated_rbac
from cyberhub_manager.infrastructure.repositories.loyalty_repository import LoyaltyRepository
from cyberhub_manager.infrastructure.repositories.management_repository import ManagementRepository
from cyberhub_manager.infrastructure.pii_crypto import decrypt_pii
from cyberhub_manager.infrastructure.security import hash_password
from cyberhub_manager.application.services.service_runtime import errors, retry_on_transient
from cyberhub_manager.domain.loyalty import TIERS, LoyaltySettings


def text(value, key, minimum=1, maximum=100):
    if not isinstance(value, str) or not minimum <= len(value.strip()) <= maximum:
        raise ValidationError(
            field_errors={key: f"Nhập từ {minimum} đến {maximum} ký tự"}
        )
    return value.strip()


def choice(value, key, options):
    if value not in options:
        raise ValidationError(field_errors={key: "Lựa chọn không hợp lệ"})
    return value


class ManagementService:
    def loyalty_settings(self, actor):
        with self._errors(), self._transaction() as conn:
            current = self._actor(conn, actor, Permission.MANAGE_PROMOTIONS)
            if separated_rbac() and not chain_director(current.role):
                raise PermissionDeniedError()
            return self._loyalty.loyalty_settings(conn)

    @retry_on_transient
    def update_loyalty_settings(self, actor, settings):
        if (
            not isinstance(settings, LoyaltySettings)
            or type(settings.enabled) is not bool
        ):
            raise ValidationError(field_errors={"enabled": "Trạng thái không hợp lệ"})
        if (
            type(settings.unit_amount) is not int
            or not 1 <= settings.unit_amount <= 100_000_000
        ):
            raise ValidationError(
                field_errors={"unit_amount": "Nhập số tiền từ 1 đến 100.000.000 VND"}
            )
        if (
            any(
                type(x) is not int
                for x in (
                    settings.silver_spend,
                    settings.gold_spend,
                    settings.platinum_spend,
                )
            )
            or not 0
            < settings.silver_spend
            < settings.gold_spend
            < settings.platinum_spend
            <= 1_000_000_000_000
        ):
            raise ValidationError(
                field_errors={"platinum_spend": "Các mốc hạng phải tăng dần, lớn hơn 0"}
            )
        with self._errors(), self._transaction() as conn:
            actor = self._actor(conn, actor)
            if not chain_director(actor.role):
                raise PermissionDeniedError()
            current = self._loyalty.loyalty_settings(conn, lock=True)
            if type(settings.version) is not int or settings.version != current.version:
                raise ConflictError("Cấu hình đã thay đổi. Vui lòng tải lại")
            result = replace(settings, version=current.version + 1)
            self._loyalty.save_loyalty_settings(conn, result)
            self._repo.audit(conn, actor, "LOYALTY_SETTINGS_SAVE", 1)
            return result

    def list_machine_rooms(self, actor):
        with self._errors(), self._transaction() as conn:
            actor = self._actor(conn, actor)
            return self._repo.list_machine_rooms(conn, actor.store_id)

    @retry_on_transient
    def set_machine_room(self, actor, machine_id, room_type):
        if (
            type(machine_id) is not int
            or machine_id <= 0
            or room_type not in ("STANDARD", "VIP", "COUPLE", "SUPER_VIP")
        ):
            raise ValidationError(
                field_errors={"room_type": "Chọn loại phòng hợp lệ"}
            )
        with self._errors(), self._transaction() as conn:
            actor = self._actor(conn, actor, Permission.MANAGE_MACHINES)
            machine = self._repo.room_machine(conn, machine_id)
            if not machine or not machine["is_active"]:
                raise NotFoundError()
            if machine["store_id"] != actor.store_id:
                raise PermissionDeniedError()
            if machine["status"] == "IN_USE" or machine["active_session"]:
                raise ConflictError("Chỉ phân phòng khi máy không có phiên đang chạy")
            self._repo.set_machine_room(conn, machine_id, room_type)
            self._repo.audit(conn, actor, "MACHINE_ROOM_SET", machine_id)
            return dict(machine_id=machine_id, room_type=room_type)

    def validate_actor(self, actor):
        with self._errors(), self._transaction() as conn:
            return self._actor(conn, actor)

    def __init__(
        self,
        repo=None,
        auth_repo=None,
        transaction_factory=None,
        actor_provider=None,
        loyalty_repo=None,
    ):
        self._memory = hasattr(repo, "resolve_actor")
        if not self._memory:
            from cyberhub_manager.infrastructure.database.transaction import transaction
            from cyberhub_manager.infrastructure.repositories.auth_repository import AuthRepository

            transaction_factory = transaction_factory or transaction
            auth_repo = auth_repo or AuthRepository()
        self._repo = repo or ManagementRepository()
        self._loyalty = loyalty_repo or (
            repo if hasattr(repo, "loyalty_settings") else LoyaltyRepository()
        )
        self._auth = auth_repo
        self._transaction = transaction_factory
        self._actor_provider = actor_provider

    def _errors(self):
        return errors(self._memory)

    def _actor(self, conn, actor, permission=None):
        if actor is None:
            raise PermissionDeniedError()
        if not hasattr(self._repo, "resolve_actor"):
            from cyberhub_manager.application.services.access import operating_actor

            logged_in = self._actor_provider() if self._actor_provider else None
            if (
                logged_in is None
                or logged_in.employee_id != actor.employee_id
                or logged_in.store_id != actor.store_id
            ):
                raise PermissionDeniedError()
        # Memory repository implements the same trust boundary against its own records.
        current = (
            self._repo.resolve_actor(actor)
            if hasattr(self._repo, "resolve_actor")
            else operating_actor(conn, self._auth, actor)
        )
        if permission and not can(current.role, permission):
            raise PermissionDeniedError()
        return current

    def list_stores(self, actor):
        with self._errors(), self._transaction() as conn:
            actor = self._actor(conn, actor)
            if chain_director(actor.role) or actor.role == Role.ADMIN:
                return self._repo.list_stores(conn)
            if actor.role == Role.MANAGER and separated_rbac():
                home_store_id = (
                    next(
                        employee.store_id
                        for employee in self._repo.list_employees(conn)
                        if employee.id == actor.employee_id
                    )
                    if self._memory
                    else self._auth.get_active_session_by_id(conn, actor.employee_id).store_id
                )
                allowed = {home_store_id} | self._repo.assigned_store_ids(conn, actor.employee_id)
                return [store for store in self._repo.list_stores(conn) if store.id in allowed]
            return self._repo.list_stores(conn, actor.store_id)

    def switch_store(self, actor, store_id):
        if type(store_id) is not int or store_id <= 0:
            raise ValidationError(field_errors={"store_id": "Cơ sở không hợp lệ"})
        with self._errors(), self._transaction() as conn:
            current = self._actor(conn, actor)
            if store_id != current.store_id and not can(current.role, Permission.SWITCH_STORE):
                home_store_id = (
                    next(
                        employee.store_id
                        for employee in self._repo.list_employees(conn)
                        if employee.id == current.employee_id
                    )
                    if self._memory
                    else self._auth.get_active_session_by_id(conn, current.employee_id).store_id
                )
                if (not separated_rbac() or current.role != Role.MANAGER
                        or store_id not in ({home_store_id} | self._repo.assigned_store_ids(conn, current.employee_id))):
                    raise PermissionDeniedError()
            store = self._repo.store(conn, store_id, lock="share")
            if store is None or store.status != "ACTIVE":
                raise ConflictError("Cơ sở không còn hoạt động")
            switched = replace(
                current, store_id=store.id, store_code=store.code, store_name=store.name
            )
            if hasattr(self._repo, "resolve_actor"):
                self._repo.resolve_actor(switched)
            return switched

    @retry_on_transient
    def save_store(self, actor, store_id, code, name, address, status="ACTIVE"):
        code, name, address = (
            text(code, "code", 1, 20),
            text(name, "name"),
            text(address, "address", 1, 255),
        )
        choice(status, "status", ("ACTIVE", "INACTIVE"))
        with self._errors(), self._transaction() as conn:
            actor = self._actor(conn, actor, Permission.MANAGE_STORES)
            if store_id is not None:
                old = self._repo.store(conn, store_id, lock=True)
                if old is None:
                    raise NotFoundError()
                if status != "ACTIVE" and (
                    store_id == actor.store_id
                    or self._repo.has_active_sessions(conn, store_id)
                ):
                    raise ConflictError(
                        "Không thể ngừng cơ sở đang sử dụng hoặc còn phiên hoạt động"
                    )
                if status != "ACTIVE" and any(
                    e.role == "ADMIN" and e.status == "ACTIVE"
                    for e in self._repo.list_employees(conn, store_id)
                ):
                    raise ConflictError(
                        "Chuyển quản trị viên sang cơ sở khác trước khi ngừng hoạt động"
                    )
            if any(
                s.code.casefold() == code.casefold() and s.id != store_id
                for s in self._repo.list_stores(conn)
            ):
                raise ConflictError(field_errors={"code": "Mã cơ sở đã tồn tại"})
            result = self._repo.save_store(conn, store_id, code, name, address, status)
            self._repo.audit(conn, actor, "STORE_SAVE", result.id)
            return result

    def list_employees(self, actor):
        with self._errors(), self._transaction() as conn:
            permission = (Permission.MANAGE_EMPLOYEE_CREDENTIALS
                          if actor.role == Role.ADMIN else Permission.MANAGE_EMPLOYEES)
            actor = self._actor(conn, actor, permission)
            return self._repo.list_employees(
                conn, None if chain_director(actor.role) or actor.role == Role.ADMIN else actor.store_id
            )

    @staticmethod
    def _mask_national_id(raw: str | None) -> str | None:
        if not raw:
            return None
        try:
            plain = decrypt_pii(raw)
        except ValueError:
            return "****"
        if not plain:
            return None
        digits = re.sub(r"\D+", "", str(plain))
        if len(digits) < 6:
            return "****"
        if len(digits) >= 9:
            return f"{digits[:4]}{'*' * (len(digits) - 8)}{digits[-4:]}"
        return f"{digits[:2]}{'*' * (len(digits) - 4)}{digits[-2:]}"

    @staticmethod
    def _iso_date_str(value) -> str | None:
        if value is None:
            return None
        if hasattr(value, "isoformat"):
            return value.isoformat()[:10]
        raw = str(value).strip()
        return raw[:10] if raw else None

    @classmethod
    def _present_employee_profile(cls, profile: dict, *, redact_pii: bool) -> dict:
        raw_nid = profile.get("national_id")
        base = {
            "id": profile["id"],
            "employee_id": profile.get("employee_id"),
            "code": profile["code"],
            "home_store_id": profile["home_store_id"],
            "full_name": profile["full_name"],
            "employment_status": profile.get("employment_status", "ACTIVE"),
            "job_title": profile.get("job_title"),
            "recommended_role": profile.get("recommended_role") or "STAFF",
            "employment_type": profile.get("employment_type") or "FULL_TIME",
            "primary_shift": profile.get("primary_shift") or "ROTATING",
            "hire_date": cls._iso_date_str(profile.get("hire_date")),
            "has_national_id": bool(raw_nid),
            "pii_redacted": bool(redact_pii),
        }
        if redact_pii:
            base.update(
                phone=None,
                email=None,
                national_id_masked=None,
                date_of_birth=None,
                gender=None,
                address=None,
                emergency_contact_name=None,
                emergency_contact_phone=None,
                hr_notes=None,
            )
        else:
            base.update(
                phone=profile.get("phone"),
                email=profile.get("email"),
                national_id_masked=cls._mask_national_id(raw_nid),
                date_of_birth=cls._iso_date_str(profile.get("date_of_birth")),
                gender=profile.get("gender"),
                address=profile.get("address"),
                emergency_contact_name=profile.get("emergency_contact_name"),
                emergency_contact_phone=profile.get("emergency_contact_phone"),
                hr_notes=profile.get("hr_notes"),
            )
        return base

    @staticmethod
    def _validate_hr_profile_details(details: dict | None, employment_status: str) -> dict:
        raw = details or {}

        def opt_str(key: str, max_len: int) -> str | None:
            val = raw.get(key)
            if val is None:
                return None
            if not isinstance(val, str):
                raise ValidationError(field_errors={key: "Giá trị không hợp lệ"})
            trimmed = val.strip()
            if not trimmed:
                return None
            if len(trimmed) > max_len:
                raise ValidationError(field_errors={key: f"Tối đa {max_len} ký tự"})
            return trimmed

        def opt_phone(key: str) -> str | None:
            val = opt_str(key, 20)
            if val is None:
                return None
            digits = re.sub(r"[\s.\-+()]+", "", val)
            if not re.fullmatch(r"\d{9,15}", digits):
                raise ValidationError(field_errors={key: "Số điện thoại phải gồm 9-15 chữ số"})
            return digits

        def opt_date(key: str) -> str | None:
            val = opt_str(key, 20)
            if val is None:
                return None
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", val):
                raise ValidationError(field_errors={key: "Ngày phải theo định dạng YYYY-MM-DD"})
            try:
                datetime.strptime(val, "%Y-%m-%d")
            except ValueError as exc:
                raise ValidationError(field_errors={key: "Ngày không hợp lệ"}) from exc
            return val

        phone = opt_phone("phone")
        email = opt_str("email", 120)
        if email is not None and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            raise ValidationError(field_errors={"email": "Địa chỉ email không hợp lệ"})

        national_id = opt_str("national_id", 20)
        if national_id is not None:
            nid_digits = re.sub(r"\s+", "", national_id)
            if not re.fullmatch(r"\d{9,12}", nid_digits):
                raise ValidationError(field_errors={"national_id": "Số CCCD/CMND phải gồm 9-12 chữ số"})
            national_id = nid_digits

        gender = opt_str("gender", 10)
        if gender is not None:
            gender = gender.upper()
            choice(gender, "gender", ("MALE", "FEMALE", "OTHER"))

        recommended_role = (opt_str("recommended_role", 20) or "STAFF").upper()
        choice(recommended_role, "recommended_role", tuple(str(value) for value in Role))

        employment_type = (opt_str("employment_type", 20) or "FULL_TIME").upper()
        choice(employment_type, "employment_type", ("FULL_TIME", "PART_TIME", "PROBATION"))

        primary_shift = (opt_str("primary_shift", 20) or "ROTATING").upper()
        choice(primary_shift, "primary_shift", ("MORNING", "AFTERNOON", "NIGHT", "ROTATING"))

        return {
            "employment_status": employment_status,
            "phone": phone,
            "email": email,
            "national_id": national_id,
            "date_of_birth": opt_date("date_of_birth"),
            "gender": gender,
            "job_title": opt_str("job_title", 80),
            "recommended_role": recommended_role,
            "employment_type": employment_type,
            "primary_shift": primary_shift,
            "hire_date": opt_date("hire_date"),
            "address": opt_str("address", 255),
            "emergency_contact_name": opt_str("emergency_contact_name", 100),
            "emergency_contact_phone": opt_phone("emergency_contact_phone"),
            "hr_notes": opt_str("hr_notes", 500),
        }

    @classmethod
    def _present_self_employee_profile(cls, profile: dict, actor, home_store) -> dict:
        """Present an employee's own HR profile (self-service view, NEVER exposing hr_notes or raw CCCD)."""
        raw_nid = profile.get("national_id")
        return {
            "id": profile["id"],
            "employee_id": actor.employee_id,
            "code": profile["code"],
            "username": actor.username,
            "role": str(actor.role),
            "home_store_id": profile["home_store_id"],
            "home_store_code": home_store.code if home_store else actor.store_code,
            "home_store_name": home_store.name if home_store else actor.store_name,
            "full_name": profile["full_name"],
            "employment_status": profile.get("employment_status", "ACTIVE"),
            "job_title": profile.get("job_title"),
            "employment_type": profile.get("employment_type") or "FULL_TIME",
            "primary_shift": profile.get("primary_shift") or "ROTATING",
            "hire_date": cls._iso_date_str(profile.get("hire_date")),
            "date_of_birth": cls._iso_date_str(profile.get("date_of_birth")),
            "gender": profile.get("gender"),
            "national_id_masked": cls._mask_national_id(raw_nid),
            "has_national_id": bool(raw_nid),
            "phone": profile.get("phone"),
            "email": profile.get("email"),
            "address": profile.get("address"),
            "emergency_contact_name": profile.get("emergency_contact_name"),
            "emergency_contact_phone": profile.get("emergency_contact_phone"),
            "credential_update_required": bool(actor.credential_update_required),
        }

    @staticmethod
    def _validate_self_profile_contact(details: dict | None) -> dict:
        raw = details or {}

        def opt_str(key: str, max_len: int) -> str | None:
            val = raw.get(key)
            if val is None:
                return None
            if not isinstance(val, str):
                raise ValidationError(field_errors={key: "Giá trị không hợp lệ"})
            trimmed = val.strip()
            if not trimmed:
                return None
            if len(trimmed) > max_len:
                raise ValidationError(field_errors={key: f"Tối đa {max_len} ký tự"})
            return trimmed

        def opt_phone(key: str) -> str | None:
            val = opt_str(key, 20)
            if val is None:
                return None
            digits = re.sub(r"[\s.\-+()]+", "", val)
            if not re.fullmatch(r"\d{9,15}", digits):
                raise ValidationError(field_errors={key: "Số điện thoại phải gồm 9-15 chữ số"})
            return digits

        phone = opt_phone("phone")
        email = opt_str("email", 120)
        if email is not None and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            raise ValidationError(field_errors={"email": "Địa chỉ email không hợp lệ"})

        return {
            "phone": phone,
            "email": email,
            "address": opt_str("address", 255),
            "emergency_contact_name": opt_str("emergency_contact_name", 100),
            "emergency_contact_phone": opt_phone("emergency_contact_phone"),
        }

    def get_own_profile(self, actor):
        with self._errors(), self._transaction() as conn:
            current = self._actor(conn, actor)
            profile = self._repo.employee_profile_by_employee_id(conn, current.employee_id)
            if profile is None:
                raise NotFoundError("Không tìm thấy hồ sơ nhân sự gắn với tài khoản này")
            home_store = self._repo.store(conn, profile["home_store_id"])
            return self._present_self_employee_profile(profile, current, home_store)

    @retry_on_transient
    def update_own_profile(self, actor, details):
        clean_contact = self._validate_self_profile_contact(details)
        with self._errors(), self._transaction() as conn:
            current = self._actor(conn, actor)
            profile = self._repo.employee_profile_by_employee_id(
                conn, current.employee_id, lock=True
            )
            if profile is None:
                raise NotFoundError("Không tìm thấy hồ sơ nhân sự gắn với tài khoản này")
            self._repo.update_own_employee_profile_contact(conn, profile["id"], clean_contact)
            self._repo.audit(conn, current, "EMPLOYEE_SELF_PROFILE_UPDATE", profile["id"])
            updated = self._repo.employee_profile_by_employee_id(conn, current.employee_id)
            home_store = self._repo.store(conn, updated["home_store_id"])
            return self._present_self_employee_profile(updated, current, home_store)

    _AUDIT_META: dict[str, tuple[str, str]] = {
        "VIETQR_BANK_ACCOUNT_UPDATE": ("Cập nhật STK nhận tiền VietQR", "HIGH"),
        "EMPLOYEE_PASSWORD_RESET": ("Đặt lại mật khẩu nhân viên", "HIGH"),
        "EMPLOYEE_2FA_ENABLED": ("Bật xác thực 2 lớp (2FA)", "MEDIUM"),
        "EMPLOYEE_2FA_DISABLED": ("Tắt xác thực 2 lớp (2FA)", "HIGH"),
        "EMPLOYEE_2FA_ADMIN_RESET": ("ADMIN đặt lại 2FA khẩn cấp & cắt phiên", "HIGH"),
        "EMPLOYEE_2FA_RECOVERY_CODE_USED": ("Đăng nhập bằng mã khôi phục 2FA dự phòng", "HIGH"),
        "BACKOFFICE_IP_BLOCKED": ("Chặn Zero-Trust: truy cập Backoffice từ IP lạ", "HIGH"),
        "EMPLOYEE_SAVE": ("Cấp / cập nhật tài khoản & quyền", "HIGH"),
        "MANAGER_STORE_ASSIGN": ("Phân công quản lý thêm cơ sở", "HIGH"),
        "MANAGER_STORE_REVOKE": ("Thu hồi phân công cơ sở", "HIGH"),
        "CUSTOMER_PHONE_REVEAL": ("Mở xem SĐT khách hàng", "MEDIUM"),
        "CUSTOMER_PHONE_REVEAL_BLOCKED": ("Chặn DLP: mở xem SĐT vượt ngưỡng", "HIGH"),
        "DLP_SESSION_AUTO_REVOKED": ("Chặn DLP: tự động cắt phiên nghi hút dữ liệu", "HIGH"),
        "CUSTOMER_SEARCH_RATE_LIMITED": ("Chặn DLP: quét danh sách khách vượt ngưỡng", "HIGH"),
        "INVOICE_EXPORT_RATE_LIMITED": ("Chặn DLP: xuất CSV hóa đơn vượt ngưỡng", "HIGH"),
        "AI_ASSISTANT_RATE_LIMITED": ("Chặn giới hạn tần suất Trợ lý Gemini AI", "MEDIUM"),
        "CUSTOMER_UPDATE": ("Cập nhật hồ sơ khách hàng", "MEDIUM"),
        "CUSTOMER_STATUS_CHANGE": ("Khóa / mở khóa tài khoản khách", "HIGH"),
        "CUSTOMER_STORE_LINK": ("Liên kết khách hàng với cơ sở", "INFO"),
        "INVOICE_EXPORT_CSV": ("Xuất danh sách hóa đơn CSV", "MEDIUM"),
        "EMPLOYEE_PROFILE_SAVE": ("Lưu hồ sơ nhân sự HR", "INFO"),
        "EMPLOYEE_SELF_PROFILE_UPDATE": ("Nhân viên tự cập nhật liên hệ", "INFO"),
        "EMPLOYEE_PASSWORD_CHANGE": ("Nhân viên tự đổi mật khẩu", "INFO"),
        "STORE_SAVE": ("Cập nhật thông tin cơ sở", "MEDIUM"),
        "PROMOTION_SAVE": ("Cập nhật khuyến mãi nạp ví", "INFO"),
        "LOYALTY_SETTINGS_SAVE": ("Cập nhật chính sách hạng hội viên", "MEDIUM"),
        "AUTH_REVOKE_OTHER_SESSIONS": ("Đăng xuất tất cả thiết bị khác", "INFO"),
    }

    _SEPARATED_ADMIN_AUDIT_ACTIONS: frozenset[str] = frozenset(
        {
            "EMPLOYEE_SAVE",
            "EMPLOYEE_PASSWORD_RESET",
            "EMPLOYEE_PASSWORD_CHANGE",
            "EMPLOYEE_2FA_ENABLED",
            "EMPLOYEE_2FA_DISABLED",
            "EMPLOYEE_2FA_ADMIN_RESET",
            "EMPLOYEE_2FA_RECOVERY_CODE_USED",
            "BACKOFFICE_IP_BLOCKED",
            "EMPLOYEE_SELF_PROFILE_UPDATE",
            "MANAGER_STORE_ASSIGN",
            "MANAGER_STORE_REVOKE",
            "AUTH_REVOKE_OTHER_SESSIONS",
        }
    )

    def list_audit_logs(self, actor, *, action: str = "", limit: int = 100) -> dict:
        clean_action = (action or "").strip().upper()
        safe_limit = max(1, min(int(limit or 100), 300))
        with self._errors(), self._transaction() as conn:
            current = self._actor(conn, actor)
            is_sep_admin = current.role == Role.ADMIN and separated_rbac()
            if not (
                chain_director(current.role)
                or is_sep_admin
                or current.role == Role.MANAGER
            ):
                raise PermissionDeniedError("Bạn không có quyền tra cứu nhật ký kiểm toán bảo mật")

            store_scope = None if (chain_director(current.role) or is_sep_admin) else current.store_id
            allowed_actions = self._SEPARATED_ADMIN_AUDIT_ACTIONS if is_sep_admin else None
            rows = self._repo.list_audit_logs(
                conn,
                store_id=store_scope,
                action=clean_action or None,
                allowed_actions=allowed_actions,
                limit=safe_limit,
            )

        items = []
        reveal_counts: dict[tuple[int, str], int] = {}
        dlp_blocked_counts: dict[tuple[int, str], int] = {}
        high_events = 0
        _dlp_block_actions = {
            "CUSTOMER_PHONE_REVEAL_BLOCKED",
            "DLP_SESSION_AUTO_REVOKED",
            "CUSTOMER_SEARCH_RATE_LIMITED",
            "INVOICE_EXPORT_RATE_LIMITED",
        }
        for row in rows:
            act = str(row["action"])
            label, severity = self._AUDIT_META.get(act, (act, "INFO"))
            if severity == "HIGH":
                high_events += 1
            if act == "CUSTOMER_PHONE_REVEAL":
                key = (int(row["employee_id"]), str(row["actor_name"]))
                reveal_counts[key] = reveal_counts.get(key, 0) + 1
            elif act in _dlp_block_actions:
                key = (int(row["employee_id"]), str(row["actor_name"]))
                dlp_blocked_counts[key] = dlp_blocked_counts.get(key, 0) + 1
            ts = row.get("created_at")
            items.append(
                {
                    "id": int(row["id"]),
                    "employee_id": int(row["employee_id"]),
                    "actor_name": str(row["actor_name"]),
                    "actor_username": str(row["actor_username"]),
                    "actor_role": str(row["actor_role"]),
                    "store_id": int(row["store_id"]),
                    "store_name": str(row["store_name"]),
                    "action": act,
                    "action_label": label,
                    "severity": severity,
                    "entity_id": int(row["entity_id"]),
                    "created_at": ts.isoformat() if hasattr(ts, "isoformat") else str(ts),
                }
            )

        anomalies = []
        for (emp_id, emp_name), count in dlp_blocked_counts.items():
            anomalies.append(
                {
                    "code": "DLP_SCRAPING_BLOCKED",
                    "severity": "HIGH",
                    "message": (
                        f"CẢNH BÁO DLP: Tài khoản {emp_name} (#{emp_id}) đã bị chặn {count} lần do nghi vấn "
                        "quét/trích xuất hàng loạt dữ liệu khách hàng hoặc hóa đơn."
                    ),
                }
            )
        for (emp_id, emp_name), count in reveal_counts.items():
            if count >= 3:
                anomalies.append(
                    {
                        "code": "BULK_PHONE_REVEAL",
                        "severity": "HIGH",
                        "message": f"Nhân sự {emp_name} (#{emp_id}) đã mở xem SĐT khách hàng {count} lần trong lịch sử gần đây.",
                    }
                )

        return {
            "items": items,
            "anomalies": anomalies,
            "summary": {
                "total": len(items),
                "high_severity": high_events,
                "phone_reveals": sum(reveal_counts.values()),
            },
            "scope": "IAM_ONLY" if is_sep_admin else ("CHAIN" if store_scope is None else "STORE"),
        }

    def list_employee_profiles(self, actor):
        with self._errors(), self._transaction() as conn:
            current = self._actor(conn, actor)
            redact_pii = current.role == Role.ADMIN and separated_rbac()
            if current.role == Role.ADMIN:
                items = self._repo.list_employee_profiles(conn)
                return [self._present_employee_profile(p, redact_pii=redact_pii) for p in items]
            if not can(current.role, Permission.MANAGE_EMPLOYEES):
                raise PermissionDeniedError()
            items = self._repo.list_employee_profiles(
                conn, None if chain_director(current.role) else current.store_id
            )
            return [self._present_employee_profile(p, redact_pii=False) for p in items]

    @retry_on_transient
    def save_employee_profile(
        self, actor, profile_id, store_id, full_name, employment_status="ACTIVE", details=None
    ):
        name = text(full_name, "full_name", 2)
        choice(employment_status, "employment_status", ("ACTIVE", "INACTIVE"))
        clean_details = self._validate_hr_profile_details(details, employment_status)
        with self._errors(), self._transaction() as conn:
            current = self._actor(conn, actor, Permission.MANAGE_EMPLOYEES)
            if separated_rbac() and current.role == Role.ADMIN:
                raise PermissionDeniedError()
            if current.role == Role.MANAGER and store_id != current.store_id:
                raise PermissionDeniedError()
            old = self._repo.employee_profile(conn, profile_id, lock=True) if profile_id else None
            if profile_id and old is None:
                raise NotFoundError()
            if old and current.role == Role.MANAGER and old["home_store_id"] != current.store_id:
                raise PermissionDeniedError()
            store = self._repo.store(conn, store_id, lock="share")
            if store is None or store.status != "ACTIVE":
                raise ValidationError(field_errors={"store_id": "Chọn cơ sở đang hoạt động"})
            if old is None:
                profile_id = self._repo.create_employee_profile(
                    conn, "HR-" + uuid4().hex[:16], store_id, name, clean_details
                )
            else:
                self._repo.update_employee_profile(
                    conn, profile_id, store_id, name, employment_status, clean_details
                )
            self._repo.audit(conn, current, "EMPLOYEE_PROFILE_SAVE", profile_id)
            return self._present_employee_profile(
                self._repo.employee_profile(conn, profile_id), redact_pii=False
            )

    def set_manager_store_assignment(self, actor, employee_id, store_id, enabled):
        if type(enabled) is not bool or type(employee_id) is not int or type(store_id) is not int:
            raise ValidationError(field_errors={"store_id": "Phân công không hợp lệ"})
        with self._errors(), self._transaction() as conn:
            current = self._actor(conn, actor, Permission.MANAGE_EMPLOYEE_CREDENTIALS)
            if current.role != Role.ADMIN or not separated_rbac():
                raise PermissionDeniedError()
            target = next((x for x in self._repo.list_employees(conn, lock=True) if x.id == employee_id), None)
            store = self._repo.store(conn, store_id, lock="share")
            if target is None or target.role != "MANAGER" or store is None or store.status != "ACTIVE":
                raise ValidationError(field_errors={"store_id": "Chọn quản lý và cơ sở đang hoạt động"})
            if store_id == target.store_id:
                raise ConflictError("Cơ sở chính đã được phân công sẵn")
            self._repo.set_store_assignment(conn, employee_id, store_id, current.employee_id, enabled)
            self._repo.bump_auth_version(conn, employee_id)
            self._repo.audit(conn, current, "MANAGER_STORE_ASSIGN" if enabled else "MANAGER_STORE_REVOKE", employee_id)
            return dict(employee_id=employee_id, store_id=store_id, enabled=enabled)

    def list_manager_store_assignments(self, actor, employee_id):
        with self._errors(), self._transaction() as conn:
            current = self._actor(conn, actor, Permission.MANAGE_EMPLOYEE_CREDENTIALS)
            if current.role != Role.ADMIN:
                raise PermissionDeniedError()
            target = next((x for x in self._repo.list_employees(conn) if x.id == employee_id), None)
            if target is None or target.role != "MANAGER":
                raise NotFoundError()
            return sorted(self._repo.assigned_store_ids(conn, employee_id))

    def suggest_employee_credentials(self, actor, *, full_name="", profile_id=None):
        """Suggest a collision-free Vietnamese slug username + CSPRNG one-time temp password."""
        with self._errors(), self._transaction() as conn:
            permission = (
                Permission.MANAGE_EMPLOYEE_CREDENTIALS
                if actor.role == Role.ADMIN
                else Permission.MANAGE_EMPLOYEES
            )
            current = self._actor(conn, actor, permission)
            target_name = (full_name or "").strip()
            profile_code = None
            if profile_id is not None:
                if type(profile_id) is not int or profile_id <= 0:
                    raise ValidationError(field_errors={"profile_id": "Hồ sơ nhân sự không hợp lệ"})
                profile = self._repo.employee_profile(conn, profile_id)
                if profile is None:
                    raise NotFoundError()
                if (
                    current.role == Role.MANAGER
                    and profile["home_store_id"] != current.store_id
                ):
                    raise PermissionDeniedError()
                target_name = profile["full_name"]
                profile_code = profile.get("code")
            employees = self._repo.list_employees(conn)
            username = suggest_employee_username(
                target_name,
                (e.username for e in employees),
                profile_code=profile_code,
            )
            return {
                "username": username,
                "temporary_password": generate_temporary_password(),
                "full_name": target_name,
                "profile_code": profile_code,
            }

    @retry_on_transient
    def save_employee(
        self,
        actor,
        employee_id,
        store_id,
        full_name,
        username="",
        role="STAFF",
        status="ACTIVE",
        password="",
        profile_id=None,
    ):
        name = text(full_name, "full_name", 2)
        raw_username = (username or "").strip() if isinstance(username, str) else ""
        if employee_id is not None or raw_username:
            username = text(raw_username, "username", 4, 30)
            if not re.fullmatch(r"[A-Za-z0-9_.]{4,30}", username):
                raise ValidationError(
                    field_errors={"username": "Tên đăng nhập không hợp lệ"}
                )
        else:
            username = ""
        choice(role, "role", tuple(str(value) for value in Role))
        choice(status, "status", ("ACTIVE", "INACTIVE", "LOCKED"))
        if employee_id is not None and password:
            raise ValidationError(
                field_errors={"password": "Dùng chức năng đặt lại mật khẩu riêng"}
            )
        if employee_id is None:
            if (
                not isinstance(password, str)
                or len(password) < 8
                or len(password.encode()) > 72
            ):
                raise ValidationError(
                    field_errors={
                        "password": "Mật khẩu tối thiểu 8 ký tự, tối đa 72 byte"
                    }
                )
        password_hash = hash_password(password) if password else None
        with self._errors(), self._transaction() as conn:
            credential_change = actor.role == Role.ADMIN
            permission = (Permission.MANAGE_EMPLOYEE_CREDENTIALS if credential_change
                          else Permission.MANAGE_EMPLOYEES)
            actor = self._actor(conn, actor, permission)
            employees = self._repo.list_employees(conn, lock=True)
            old = next((e for e in employees if e.id == employee_id), None)
            profile = None
            if profile_id is not None:
                if old is not None:
                    raise ValidationError(field_errors={"profile_id": "Chỉ gắn hồ sơ khi cấp tài khoản mới"})
                if type(profile_id) is not int or profile_id <= 0:
                    raise ValidationError(field_errors={"profile_id": "Hồ sơ nhân sự không hợp lệ"})
                profile = self._repo.employee_profile(conn, profile_id, lock=True)
                if profile is None or profile["employee_id"] is not None:
                    raise ConflictError("Hồ sơ đã có tài khoản hoặc không tồn tại")
                if (profile["home_store_id"], profile["full_name"], profile["employment_status"]) != (store_id, name, "ACTIVE"):
                    raise ValidationError(field_errors={"profile_id": "Thông tin phải khớp hồ sơ nhân sự đang làm việc"})
            if not username and old is None:
                username = suggest_employee_username(
                    name,
                    (e.username for e in employees),
                    profile_code=profile.get("code") if profile else None,
                )
            if separated_rbac() and credential_change and old is None and profile is None:
                raise ValidationError(field_errors={"profile_id": "Chọn hồ sơ nhân sự trước khi cấp tài khoản"})
            if employee_id is not None and old is None:
                raise NotFoundError()
            if old is not None and old.role == "ADMIN" and not credential_change:
                raise PermissionDeniedError()
            if (separated_rbac() or actor.role == Role.DIRECTOR) and not credential_change:
                # The existing table requires credentials on INSERT. Only the
                # identity administrator can provision a new row until profile
                # staging is introduced; business roles edit profile fields only.
                if old is None or (username, role, status) != (old.username, old.role, old.status):
                    raise PermissionDeniedError()
                if actor.role == Role.MANAGER and (
                    store_id != actor.store_id or old.store_id != actor.store_id
                ):
                    raise PermissionDeniedError()
            elif separated_rbac() and credential_change and old is not None and (
                store_id != old.store_id or name != old.full_name
            ):
                raise PermissionDeniedError()
            elif actor.role != Role.ADMIN and actor.role != Role.DIRECTOR and (
                store_id != actor.store_id
                or role != "STAFF"
                or old
                and (old.store_id != actor.store_id or old.role != "STAFF")
            ):
                raise PermissionDeniedError()
            if employee_id == actor.employee_id and (
                role != str(actor.role)
                or status != "ACTIVE"
                or store_id != old.store_id
            ):
                raise ConflictError(
                    "Không thể tự khóa, chuyển cơ sở hoặc thay đổi quyền của chính mình"
                )
            if (
                old
                and old.role == "ADMIN"
                and old.status == "ACTIVE"
                and (role != "ADMIN" or status != "ACTIVE")
            ):
                if (
                    sum(e.role == "ADMIN" and e.status == "ACTIVE" for e in employees)
                    <= 1
                ):
                    raise ConflictError(
                        "Hệ thống phải còn ít nhất một quản trị viên hoạt động"
                    )
            store = self._repo.store(conn, store_id, lock="share")
            if store is None or store.status != "ACTIVE":
                raise ValidationError(
                    field_errors={"store_id": "Chọn cơ sở đang hoạt động"}
                )
            if any(
                e.username.casefold() == username.casefold() and e.id != employee_id
                for e in employees
            ):
                raise ConflictError(
                    field_errors={"username": "Tên đăng nhập đã tồn tại"}
                )
            values = (store_id, name, username, role, status)
            result = (self._repo.save_employee(conn, employee_id, values, password_hash, profile_id)
                      if profile_id is not None else self._repo.save_employee(conn, employee_id, values, password_hash))
            action = ("EMPLOYEE_CREDENTIAL_SAVE" if credential_change else "EMPLOYEE_PROFILE_SAVE") if separated_rbac() else "EMPLOYEE_SAVE"
            self._repo.audit(conn, actor, action, result.id)
            return result

    @retry_on_transient
    def reset_employee_password(self, actor, employee_id, temporary_password):
        if type(employee_id) is not int or employee_id <= 0:
            raise ValidationError(field_errors={"employee_id": "Tài khoản không hợp lệ"})
        if (
            not isinstance(temporary_password, str)
            or len(temporary_password) < 8
            or len(temporary_password.encode()) > 72
        ):
            raise ValidationError(
                field_errors={"temporary_password": "Mật khẩu tạm phải từ 8 ký tự và tối đa 72 byte"}
            )
        with self._errors(), self._transaction() as conn:
            actor = self._actor(conn, actor, Permission.MANAGE_EMPLOYEE_CREDENTIALS)
            if actor.role != Role.ADMIN:
                raise PermissionDeniedError()
            if employee_id == actor.employee_id:
                raise ConflictError("Hãy dùng chức năng đổi mật khẩu cho tài khoản của chính bạn")
            target = next(
                (employee for employee in self._repo.list_employees(conn, lock=True) if employee.id == employee_id),
                None,
            )
            if target is None:
                raise NotFoundError()
            self._repo.reset_employee_password(
                conn, employee_id, hash_password(temporary_password)
            )
            self._repo.audit(conn, actor, "EMPLOYEE_PASSWORD_RESET", employee_id)
            return next(
                employee for employee in self._repo.list_employees(conn) if employee.id == employee_id
            )

    def list_promotions(self, actor):
        with self._errors(), self._transaction() as conn:
            actor = self._actor(conn, actor, Permission.MANAGE_PROMOTIONS)
            return self._repo.list_promotions(
                conn, None if chain_director(actor.role) else actor.store_id
            )

    @retry_on_transient
    def save_promotion(self, actor, policy: Promotion):
        text(policy.code, "code", 1, 20)
        text(policy.name, "name")
        if (
            type(policy.minimum_amount) is not int
            or not 1 <= policy.minimum_amount <= 100_000_000
        ):
            raise ValidationError(
                field_errors={"minimum_amount": "Mốc nạp từ 1 đến 100.000.000 VND"}
            )
        if (
            type(policy.bonus_percent) is not int
            or not 0 <= policy.bonus_percent <= 100
        ):
            raise ValidationError(
                field_errors={"bonus_percent": "Phần trăm từ 0 đến 100"}
            )
        if (
            any(
                not isinstance(d, datetime) or d.utcoffset() is None
                for d in (policy.starts_at, policy.ends_at)
            )
            or policy.ends_at <= policy.starts_at
        ):
            raise ValidationError(
                field_errors={
                    "ends_at": "Thời gian kết thúc phải sau bắt đầu và có múi giờ"
                }
            )
        if type(policy.is_active) is not bool:
            raise ValidationError(field_errors={"is_active": "Trạng thái không hợp lệ"})
        if (
            policy.minimum_tier not in TIERS
            or type(policy.minimum_points) is not int
            or not 0 <= policy.minimum_points <= 1_000_000_000
        ):
            raise ValidationError(
                field_errors={"minimum_points": "Hạng hoặc mốc điểm không hợp lệ"}
            )
        if policy.target_customer_id is not None and (
            type(policy.target_customer_id) is not int or policy.target_customer_id <= 0
        ):
            raise ValidationError(
                field_errors={"target_customer_id": "Khách hàng không hợp lệ"}
            )
        with self._errors(), self._transaction() as conn:
            actor = self._actor(conn, actor, Permission.MANAGE_PROMOTIONS)
            if (
                policy.target_customer_id is not None
                and not self._repo.target_customer_exists(
                    conn, policy.target_customer_id
                )
            ):
                raise ValidationError(
                    field_errors={"target_customer_id": "Không tìm thấy khách hàng"}
                )
            policies = self._repo.list_promotions(conn, lock=True)
            old = next((p for p in policies if p.id == policy.id), None)
            if policy.id and old is None:
                raise NotFoundError()
            if not chain_director(actor.role) and (
                policy.store_id != actor.store_id
                or old
                and old.store_id != actor.store_id
            ):
                raise PermissionDeniedError()
            if policy.store_id is not None:
                store = self._repo.store(conn, policy.store_id, lock="share")
                if store is None or store.status != "ACTIVE":
                    raise ValidationError(
                        field_errors={"store_id": "Cơ sở không hợp lệ"}
                    )
            for p in policies:
                if p.id == policy.id:
                    continue
                if p.code.casefold() == policy.code.casefold():
                    raise ConflictError(
                        field_errors={"code": "Mã khuyến mãi đã tồn tại"}
                    )
                if (
                    p.is_active
                    and policy.is_active
                    and p.store_id == policy.store_id
                    and p.minimum_amount == policy.minimum_amount
                    and (p.minimum_tier, p.minimum_points, p.target_customer_id)
                    == (
                        policy.minimum_tier,
                        policy.minimum_points,
                        policy.target_customer_id,
                    )
                    and p.starts_at < policy.ends_at
                    and policy.starts_at < p.ends_at
                ):
                    raise ConflictError(
                        "Đã có chính sách cùng mốc nạp và phạm vi trong khoảng thời gian này"
                    )
            result = self._repo.save_promotion(conn, policy)
            self._repo.audit(conn, actor, "PROMOTION_SAVE", result.id)
            return result

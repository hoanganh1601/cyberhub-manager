"""Shared DTO mappers and JSON-safe helpers for FastAPI bounded-context routers."""

from __future__ import annotations

from dataclasses import asdict, is_dataclass
from datetime import date, datetime, timedelta, timezone
from enum import Enum
from typing import Any

from cyberhub_manager.domain.exceptions import ServiceUnavailableError
from cyberhub_manager.presentation.api.schemas import (
    ActiveSessionEstimateDTO,
    CustomerDTO,
    MachineDTO,
    SessionSummaryDTO,
)

VN_TZ = timezone(timedelta(hours=7))


def vn_today() -> date:
    return datetime.now(VN_TZ).date()


def json_safe(value: Any) -> Any:
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if is_dataclass(value) and not isinstance(value, type):
        return json_safe(asdict(value))
    if isinstance(value, dict):
        return {str(k): json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_safe(v) for v in value]
    return value


def require_service(service: Any, label: str) -> Any:
    if service is None:
        raise ServiceUnavailableError(f"Dịch vụ {label} hiện không khả dụng")
    return service


def safe_csv_cell(value: object) -> str:
    text = str(value)
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text


def mask_phone_number(phone: str | None) -> str:
    raw = (phone or "").strip()
    digits = "".join(ch for ch in raw if ch.isdigit())
    if len(digits) < 7:
        return "***"
    return f"{digits[:3]}{'*' * (len(digits) - 6)}{digits[-3:]}"


def record_security_audit(
    runtime: Any,
    actor: Any,
    action: str,
    entity_id: int,
    *,
    client_ip: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    """Write a durable management_audit record and dispatch real-time security alerts if configured."""
    mgmt = getattr(getattr(runtime, "services", None), "management", None)
    if mgmt is not None and actor is not None:
        repo = getattr(mgmt, "_repo", None)
        if repo is not None and hasattr(repo, "audit"):
            try:
                if getattr(mgmt, "_memory", False):
                    repo.audit(None, actor, action, int(entity_id))
                else:
                    with mgmt._transaction() as conn:
                        repo.audit(conn, actor, action, int(entity_id))
            except Exception:  # noqa: BLE001
                pass
    alerter = getattr(runtime, "security_alerts", None)
    if alerter is not None:
        try:
            alerter.notify_audit_event(
                action=action,
                actor=actor,
                entity_id=int(entity_id),
                client_ip=client_ip,
                details=details,
            )
        except Exception:  # noqa: BLE001
            pass


def machine_to_dto(machine: Any, room_map: dict[int, str]) -> MachineDTO:
    active = None
    if machine.active_session is not None:
        est = machine.active_session
        active = ActiveSessionEstimateDTO(
            session=SessionSummaryDTO.model_validate(est.session),
            elapsed_seconds=est.elapsed_seconds,
            estimated_cost=est.estimated_cost,
            account_balance=est.account_balance,
            projected_balance=est.projected_balance,
            bonus_balance=getattr(est, "bonus_balance", 0),
            segments_count=getattr(est, "segments_count", 0),
            estimated_remaining_minutes=getattr(est, "estimated_remaining_minutes", 0),
        )
    return MachineDTO(
        machine_id=machine.machine_id,
        machine_code=machine.machine_code,
        name=machine.name,
        store_id=machine.store_id,
        hourly_rate=machine.hourly_rate,
        status=str(machine.status),
        is_active=machine.is_active,
        room_type=room_map.get(machine.machine_id, getattr(machine, "room_type", "STANDARD")),
        active_session=active,
    )


def customer_summary_to_dto(item: Any, *, mask_phone: bool = False) -> CustomerDTO:
    bonus = getattr(item, "bonus_balance", 0)
    raw_phone = str(item.phone)
    return CustomerDTO(
        customer_id=item.customer_id,
        customer_code=item.customer_code,
        full_name=item.full_name,
        phone=mask_phone_number(raw_phone) if mask_phone else raw_phone,
        phone_masked=bool(mask_phone),
        customer_status=str(item.customer_status),
        account_id=item.account_id,
        account_code=getattr(item, "account_code", f"TK{item.account_id:03d}"),
        username=item.username,
        balance=item.balance,
        account_status=str(item.account_status),
        bonus_balance=bonus,
        cash_balance=max(0, item.balance - bonus),
    )


def customer_entity_to_dto(customer: Any, *, mask_phone: bool = False) -> CustomerDTO:
    account = customer.account
    bonus = getattr(account, "bonus_balance", 0)
    raw_phone = str(customer.phone)
    return CustomerDTO(
        customer_id=customer.id,
        customer_code=customer.code,
        full_name=customer.full_name,
        phone=mask_phone_number(raw_phone) if mask_phone else raw_phone,
        phone_masked=bool(mask_phone),
        customer_status=str(customer.status),
        account_id=account.id,
        account_code=account.code,
        username=account.username,
        balance=account.balance,
        account_status=str(account.status),
        bonus_balance=bonus,
        cash_balance=max(0, account.balance - bonus),
    )

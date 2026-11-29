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


def customer_summary_to_dto(item: Any) -> CustomerDTO:
    bonus = getattr(item, "bonus_balance", 0)
    return CustomerDTO(
        customer_id=item.customer_id,
        customer_code=item.customer_code,
        full_name=item.full_name,
        phone=item.phone,
        customer_status=str(item.customer_status),
        account_id=item.account_id,
        account_code=getattr(item, "account_code", f"TK{item.account_id:03d}"),
        username=item.username,
        balance=item.balance,
        account_status=str(item.account_status),
        bonus_balance=bonus,
        cash_balance=max(0, item.balance - bonus),
    )


def customer_entity_to_dto(customer: Any) -> CustomerDTO:
    account = customer.account
    bonus = getattr(account, "bonus_balance", 0)
    return CustomerDTO(
        customer_id=customer.id,
        customer_code=customer.code,
        full_name=customer.full_name,
        phone=customer.phone,
        customer_status=str(customer.status),
        account_id=account.id,
        account_code=account.code,
        username=account.username,
        balance=account.balance,
        account_status=str(account.status),
        bonus_balance=bonus,
        cash_balance=max(0, account.balance - bonus),
    )

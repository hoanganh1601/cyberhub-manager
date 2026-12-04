"""Stores, Employees HR & credentials, Top-Up Promotions, and Loyalty Tier settings REST v1 router."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from cyberhub_manager.domain.dtos import EmployeeSession
from cyberhub_manager.domain.identity_provisioning import generate_temporary_password
from cyberhub_manager.domain.loyalty import LoyaltySettings
from cyberhub_manager.domain.policies import Permission, Promotion
from cyberhub_manager.presentation.api.dependencies import (
    get_runtime,
    require_employee,
    require_permission,
)
from cyberhub_manager.presentation.api.routers._serializers import (
    json_safe,
    record_security_audit,
)
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    AuditLogListResponse,
    EmployeeCredentialSuggestionDTO,
    EmployeeDTO,
    LoyaltySettingsDTO,
    ResetEmployeePasswordRequest,
    SaveEmployeeProfileRequest,
    SaveEmployeeRequest,
    SaveStoreRequest,
    SaveTopUpPromotionRequest,
    SetStoreAssignmentRequest,
    StoreDTO,
    TopUpPromotionDTO,
)

router = APIRouter(prefix="/api/v1/backoffice", tags=["organization-admin"])


@router.post("/stores", response_model=StoreDTO, status_code=201, summary="Create a store branch")
def create_store(
    payload: SaveStoreRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_STORES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> StoreDTO:
    res = runtime.services.management.save_store(
        actor, None, payload.code, payload.name, payload.address, payload.status
    )
    return StoreDTO(id=res.id, code=res.code, name=res.name, address=res.address, status=str(res.status))


@router.patch("/stores/{store_id}", response_model=StoreDTO, summary="Update store details or status")
def update_store(
    store_id: int,
    payload: SaveStoreRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_STORES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> StoreDTO:
    res = runtime.services.management.save_store(
        actor, store_id, payload.code, payload.name, payload.address, payload.status
    )
    return StoreDTO(id=res.id, code=res.code, name=res.name, address=res.address, status=str(res.status))


@router.get("/employees", response_model=list[EmployeeDTO], summary="List staff accounts")
def list_employees(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[EmployeeDTO]:
    items = runtime.services.management.list_employees(actor)
    return [EmployeeDTO.model_validate(e) for e in items]


@router.get(
    "/employees/suggest-credentials",
    response_model=EmployeeCredentialSuggestionDTO,
    summary="Suggest collision-free Vietnamese slug username & CSPRNG temporary password",
)
def suggest_employee_credentials(
    profile_id: int | None = Query(default=None, ge=1),
    full_name: str = Query(default="", max_length=100),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> EmployeeCredentialSuggestionDTO:
    res = runtime.services.management.suggest_employee_credentials(
        actor, full_name=full_name, profile_id=profile_id
    )
    return EmployeeCredentialSuggestionDTO.model_validate(res)


@router.post("/employees", response_model=EmployeeDTO, status_code=201, summary="Create employee account")
def create_employee(
    payload: SaveEmployeeRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> EmployeeDTO:
    issued_pw = payload.password if payload.password.strip() else generate_temporary_password()
    created = runtime.services.management.save_employee(
        actor,
        None,
        payload.store_id,
        payload.full_name,
        payload.username,
        payload.role,
        payload.status,
        issued_pw,
        payload.profile_id,
    )
    dto = EmployeeDTO.model_validate(created)
    runtime.security_alerts.notify_audit_event(
        action="EMPLOYEE_SAVE",
        actor=actor,
        entity_id=dto.id,
        details={"mode": "CREATE", "target_role": str(payload.role), "target_store_id": payload.store_id},
    )
    return dto.model_copy(update={"issued_temporary_password": issued_pw})


@router.patch("/employees/{employee_id}", response_model=EmployeeDTO, summary="Update employee profile or status")
def update_employee(
    employee_id: int,
    payload: SaveEmployeeRequest,
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> EmployeeDTO:
    updated = runtime.services.management.save_employee(
        actor,
        employee_id,
        payload.store_id,
        payload.full_name,
        payload.username,
        payload.role,
        payload.status,
        "",
    )
    if payload.status != "ACTIVE":
        runtime.auth_sessions.revoke_all("EMPLOYEE", employee_id)
    runtime.security_alerts.notify_audit_event(
        action="EMPLOYEE_SAVE",
        actor=actor,
        entity_id=employee_id,
        details={"mode": "UPDATE", "target_role": str(payload.role), "target_status": str(payload.status)},
    )
    return EmployeeDTO.model_validate(updated)


@router.post("/employees/{employee_id}/reset-password", response_model=EmployeeDTO, summary="Reset employee password & revoke sessions (ADMIN)")
def reset_employee_password(
    employee_id: int,
    payload: ResetEmployeePasswordRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_EMPLOYEE_CREDENTIALS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> EmployeeDTO:
    issued_pw = (
        payload.temporary_password
        if payload.temporary_password.strip()
        else generate_temporary_password()
    )
    updated = runtime.services.management.reset_employee_password(
        actor, employee_id, issued_pw
    )
    runtime.auth_sessions.revoke_all("EMPLOYEE", employee_id)
    runtime.security_alerts.notify_audit_event(
        action="EMPLOYEE_PASSWORD_RESET",
        actor=actor,
        entity_id=employee_id,
    )
    dto = EmployeeDTO.model_validate(updated)
    return dto.model_copy(update={"issued_temporary_password": issued_pw})


@router.post(
    "/employees/{employee_id}/reset-2fa",
    response_model=dict,
    summary="Emergency reset of an employee's 2FA TOTP & revoke all sessions (ADMIN)",
)
def reset_employee_2fa(
    employee_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_EMPLOYEE_CREDENTIALS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    res = runtime.security_p2.admin_reset_employee_2fa(actor, employee_id)
    record_security_audit(runtime, actor, "EMPLOYEE_2FA_ADMIN_RESET", employee_id)
    return json_safe(res)


@router.get("/employees/{employee_id}/store-assignments", response_model=list[int], summary="List extra stores assigned to a MANAGER (ADMIN)")
def list_manager_store_assignments(
    employee_id: int,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_EMPLOYEE_CREDENTIALS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[int]:
    return runtime.services.management.list_manager_store_assignments(actor, employee_id)


@router.post("/employees/{employee_id}/store-assignments", response_model=dict, summary="Grant or revoke extra store assignment for a MANAGER (ADMIN)")
def set_manager_store_assignment(
    employee_id: int,
    payload: SetStoreAssignmentRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_EMPLOYEE_CREDENTIALS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    res = runtime.services.management.set_manager_store_assignment(
        actor, employee_id, payload.store_id, payload.enabled
    )
    runtime.auth_sessions.revoke_all("EMPLOYEE", employee_id)
    runtime.security_alerts.notify_audit_event(
        action="MANAGER_STORE_ASSIGN" if payload.enabled else "MANAGER_STORE_REVOKE",
        actor=actor,
        entity_id=employee_id,
        details={"assigned_store_id": payload.store_id},
    )
    return json_safe(res)


@router.get("/employee-profiles", response_model=list[dict], summary="List HR employee profiles")
def list_employee_profiles(
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[dict]:
    return json_safe(runtime.services.management.list_employee_profiles(actor))


@router.post("/employee-profiles", response_model=dict, status_code=201, summary="Create HR employee profile")
def create_employee_profile(
    payload: SaveEmployeeProfileRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_EMPLOYEES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    details = payload.model_dump(exclude={"store_id", "full_name", "employment_status"})
    return json_safe(
        runtime.services.management.save_employee_profile(
            actor, None, payload.store_id, payload.full_name, payload.employment_status, details
        )
    )


@router.patch("/employee-profiles/{profile_id}", response_model=dict, summary="Update HR employee profile")
def update_employee_profile(
    profile_id: int,
    payload: SaveEmployeeProfileRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_EMPLOYEES)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    details = payload.model_dump(exclude={"store_id", "full_name", "employment_status"})
    return json_safe(
        runtime.services.management.save_employee_profile(
            actor, profile_id, payload.store_id, payload.full_name, payload.employment_status, details
        )
    )


@router.get(
    "/audit-logs",
    response_model=AuditLogListResponse,
    summary="Inspect security & management audit trail with anomaly detection (DIRECTOR / MANAGER / ADMIN)",
)
def list_audit_logs(
    action: str = Query(default="", max_length=60),
    limit: int = Query(default=100, ge=1, le=300),
    actor: EmployeeSession = Depends(require_employee),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AuditLogListResponse:
    res = runtime.services.management.list_audit_logs(actor, action=action, limit=limit)
    return AuditLogListResponse.model_validate(res)


@router.get("/promotions", response_model=list[TopUpPromotionDTO], summary="List wallet top-up promotions")
def list_topup_promotions(
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_PROMOTIONS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[TopUpPromotionDTO]:
    items = runtime.services.management.list_promotions(actor)
    return [TopUpPromotionDTO.model_validate(p) for p in items]


@router.post("/promotions", response_model=TopUpPromotionDTO, status_code=201, summary="Create wallet top-up promotion")
def create_topup_promotion(
    payload: SaveTopUpPromotionRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_PROMOTIONS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TopUpPromotionDTO:
    policy = Promotion(
        id=0,
        code=payload.code,
        name=payload.name,
        store_id=payload.store_id,
        minimum_amount=payload.minimum_amount,
        bonus_percent=payload.bonus_percent,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        is_active=payload.is_active,
        minimum_tier=payload.minimum_tier,
        minimum_points=payload.minimum_points,
        target_customer_id=payload.target_customer_id,
    )
    saved = runtime.services.management.save_promotion(actor, policy)
    return TopUpPromotionDTO.model_validate(saved)


@router.patch("/promotions/{promotion_id}", response_model=TopUpPromotionDTO, summary="Update wallet top-up promotion")
def update_topup_promotion(
    promotion_id: int,
    payload: SaveTopUpPromotionRequest,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_PROMOTIONS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> TopUpPromotionDTO:
    policy = Promotion(
        id=promotion_id,
        code=payload.code,
        name=payload.name,
        store_id=payload.store_id,
        minimum_amount=payload.minimum_amount,
        bonus_percent=payload.bonus_percent,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        is_active=payload.is_active,
        minimum_tier=payload.minimum_tier,
        minimum_points=payload.minimum_points,
        target_customer_id=payload.target_customer_id,
    )
    saved = runtime.services.management.save_promotion(actor, policy)
    return TopUpPromotionDTO.model_validate(saved)


@router.get("/loyalty", response_model=LoyaltySettingsDTO, summary="Get loyalty tier & earning thresholds")
def get_loyalty_settings(
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_PROMOTIONS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> LoyaltySettingsDTO:
    s = runtime.services.management.loyalty_settings(actor)
    return LoyaltySettingsDTO.model_validate(s)


@router.put("/loyalty", response_model=LoyaltySettingsDTO, summary="Update loyalty tier settings (optimistic lock)")
def update_loyalty_settings(
    payload: LoyaltySettingsDTO,
    actor: EmployeeSession = Depends(require_permission(Permission.MANAGE_PROMOTIONS)),
    runtime: ApiRuntime = Depends(get_runtime),
) -> LoyaltySettingsDTO:
    saved = runtime.services.management.update_loyalty_settings(
        actor,
        LoyaltySettings(
            enabled=payload.enabled,
            unit_amount=payload.unit_amount,
            silver_spend=payload.silver_spend,
            gold_spend=payload.gold_spend,
            platinum_spend=payload.platinum_spend,
            version=payload.version,
        ),
    )
    return LoyaltySettingsDTO.model_validate(saved)

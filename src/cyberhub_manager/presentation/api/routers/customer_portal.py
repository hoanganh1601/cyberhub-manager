"""Customer Self-Service Gaming Portal REST v1 router (Web + Mobile ready, live SSE)."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
import secrets

from fastapi import APIRouter, Depends, Query, Request, Response

from cyberhub_manager.application.events import publish_customer_event, publish_store_event
from cyberhub_manager.application.services.invoice_export import invoice_csv, invoice_html
from cyberhub_manager.domain.exceptions import ValidationError
from cyberhub_manager.domain.policies import CustomerSession
from cyberhub_manager.presentation.api.dependencies import (
    AuthContext,
    clear_auth_cookies,
    get_runtime,
    optional_auth_context,
    require_customer,
    set_auth_cookies,
)
from cyberhub_manager.presentation.api.routers._serializers import json_safe, require_service
from cyberhub_manager.presentation.api.routers.pos_kitchen import serialize_menu_order, serialize_voucher_view
from cyberhub_manager.presentation.api.runtime import ApiRuntime
from cyberhub_manager.presentation.api.schemas import (
    AdCompleteRequest,
    AdCompleteResultDTO,
    AdCreativeBriefDTO,
    AdStartResultDTO,
    AuthTokenResponse,
    AvatarUpdateResponse,
    ChangePortalPasswordRequest,
    CloseCustomerAccountRequest,
    CloseCustomerAccountResponse,
    CoinLedgerEntryDTO,
    CoinShopItemDTO,
    CustomerPrivacyStatusDTO,
    CustomerSessionDTO,
    GameCatalogEntryDTO,
    GameConfigDTO,
    GameLeaderboardEntryDTO,
    GamePrizeDTO,
    GameSessionDTO,
    GameSpinResultDTO,
    GameWalletDTO,
    LaunchCommercialGameRequest,
    MarkNotificationsReadRequest,
    MarkNotificationsReadResponse,
    MenuCategoryDTO,
    MenuItemDTO,
    MenuOrderDTO,
    PlacePortalOrderRequest,
    PortalActiveSessionDTO,
    PortalActiveSessionRefDTO,
    PortalAdsStatusResponse,
    PortalAvailabilityResponse,
    PortalChartPointDTO,
    PortalDashboardResponse,
    PortalGameLeaderboardResponse,
    PortalGameResponse,
    PortalHistoryResponse,
    PortalLoyaltySummaryDTO,
    PortalLoyaltyTierDTO,
    PortalMemberResponse,
    PortalMenuCategoryGroupDTO,
    PortalMenuPageDTO,
    PortalMenuResponse,
    PortalNotificationDTO,
    PortalNotificationsResponse,
    PortalProfileDTO,
    PortalPromotionDTO,
    PortalPromotionQuoteRequest,
    PortalPromotionQuoteResponse,
    PortalRoomAvailabilityItemDTO,
    PortalStoreBriefDTO,
    PortalUsageAnalysisResponse,
    PortalVouchersResponse,
    PortalWalletDTO,
    RecordCommercialClientEventRequest,
    RedeemCoinRewardRequest,
    RedeemCoinRewardResultDTO,
    UpdatePortalProfileRequest,
)

VN_TZ = timezone(timedelta(hours=7))
MAX_AVATAR_BYTES = 5 * 1024 * 1024

router = APIRouter(prefix="/api/v1/portal", tags=["portal"])


def _vn_today() -> date:
    return datetime.now(VN_TZ).date()


def _promo_dto(p) -> PortalPromotionDTO:
    return PortalPromotionDTO(
        id=p.id,
        code=p.code,
        name=p.name,
        store_id=p.store_id,
        minimum_amount=p.minimum_amount,
        bonus_percent=p.bonus_percent,
        starts_at=p.starts_at,
        ends_at=p.ends_at,
        minimum_tier=getattr(p, "minimum_tier", "BRONZE"),
        minimum_points=getattr(p, "minimum_points", 0),
    )


def _loyalty_dto(member: dict) -> PortalLoyaltySummaryDTO:
    return PortalLoyaltySummaryDTO(
        points=int(member["points"]),
        eligible_spend=int(member["eligible_spend"]),
        tier=str(member["tier"]),
        next_tier=member.get("next_tier"),
        next_spend=member.get("next_spend"),
        remaining_spend=int(member.get("remaining_spend", 0)),
        progress_percent=int(member.get("progress_percent", 0)),
        enabled=bool(member.get("enabled", True)),
        unit_amount=int(member.get("unit_amount", 10000)),
        rule_version=int(member.get("rule_version", 1)),
        tiers=[
            PortalLoyaltyTierDTO(tier=str(t["tier"]), minimum_spend=int(t["minimum_spend"]))
            for t in member.get("tiers", [])
        ],
    )


def _sanitize_history_row(row: dict) -> dict:
    clean = {}
    for k, v in row.items():
        if isinstance(v, (datetime, date)):
            clean[k] = v.isoformat()
        elif hasattr(v, "value"):
            clean[k] = v.value
        else:
            clean[k] = v
    return clean


# ---------------------------------------------------------------------------
# Dashboard, Room Availability, Analytics, Loyalty & Notifications
# ---------------------------------------------------------------------------
@router.get("/dashboard", response_model=PortalDashboardResponse, summary="Customer self-service gaming dashboard")
def portal_dashboard(
    days: int = Query(default=30),
    store_id: int | None = Query(default=None),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalDashboardResponse:
    raw = runtime.services.portal.dashboard(customer, days=days, store_id=store_id)
    wallet = raw["wallet"]
    balance = int(wallet.get("balance", 0))
    bonus = int(wallet.get("bonus_balance", 0))
    cash = int(wallet.get("cash_balance", max(0, balance - bonus)))
    prof = raw["profile"]
    return PortalDashboardResponse(
        profile=CustomerSessionDTO(
            customer_id=prof.customer_id,
            account_id=prof.account_id,
            username=prof.username,
            full_name=prof.full_name,
            auth_version=prof.auth_version,
        ),
        wallet=PortalWalletDTO(balance=balance, bonus_balance=bonus, cash_balance=cash),
        account_status=str(raw["account_status"]),
        as_of=raw["as_of"],
        timezone=str(raw["timezone"]),
        date_from=raw["date_from"],
        date_to=raw["date_to"],
        days=int(raw["days"]),
        totals={k: int(v) for k, v in raw["totals"].items()},
        chart=[
            PortalChartPointDTO(day=c["day"], spent=int(c["spent"]), topped_up=int(c["topped_up"]))
            for c in raw["chart"]
        ],
        active_sessions=[
            PortalActiveSessionDTO(
                id=int(s["id"]),
                code=str(s["code"]),
                machine_code=str(s["machine_code"]),
                machine_name=str(s.get("machine_name", s["machine_code"])),
                store_id=int(s.get("store_id") or raw.get("store_id") or 0),
                store_name=str(s.get("store_name", "")),
                hourly_rate=int(s["hourly_rate"]),
                started_at=s["started_at"],
                elapsed_seconds=int(s["elapsed_seconds"]),
                estimated_cost=int(s["estimated_cost"]),
                projected_balance=int(s["projected_balance"]),
                remaining_minutes=int(s["remaining_minutes"]),
            )
            for s in raw["active_sessions"]
        ],
        stores=[
            PortalStoreBriefDTO(id=s.id, name=s.name, address=getattr(s, "address", None))
            for s in raw["stores"]
        ],
        store_id=raw["store_id"],
        promotions=[_promo_dto(p) for p in raw["promotions"]],
        member=_loyalty_dto(raw["member"]),
        avatar_version=raw.get("avatar_version"),
    )


@router.get("/availability", response_model=PortalAvailabilityResponse, summary="Aggregate room availability by store")
def portal_availability(
    store_id: int = Query(ge=1),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalAvailabilityResponse:
    raw = runtime.services.portal.availability(customer, store_id)
    rooms = []
    for r in raw["rooms"]:
        avail = int(r.get("available", 0))
        in_use = int(r.get("in_use", 0))
        maint = int(r.get("maintenance", 0))
        total = int(r.get("total", avail + in_use + maint))
        rooms.append(
            PortalRoomAvailabilityItemDTO(
                room_type=str(r["room_type"]),
                available=avail,
                in_use=in_use,
                maintenance=maint,
                total=total,
                min_rate=r.get("min_rate"),
                max_rate=r.get("max_rate"),
            )
        )
    return PortalAvailabilityResponse(
        store_id=int(raw["store_id"]),
        store_name=str(raw["store_name"]),
        rooms=rooms,
        as_of=raw["as_of"],
        next_update_at=raw["next_update_at"],
        refresh_seconds=int(raw["refresh_seconds"]),
    )


@router.get("/history", response_model=PortalHistoryResponse, summary="Paginated customer transactions, invoices, or sessions")
def portal_history(
    kind: str = Query(default="transactions"),
    status_filter: str = Query(default="all", alias="status"),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalHistoryResponse:
    raw = runtime.services.portal.history(
        customer,
        kind=kind,
        status=status_filter,
        date_from=date_from,
        date_to=date_to,
        page=page,
        page_size=page_size,
    )
    return PortalHistoryResponse(
        kind=kind,  # type: ignore[arg-type]
        items=[_sanitize_history_row(r) for r in raw.get("items", [])],
        total=int(raw.get("total", len(raw.get("items", [])))),
        page=int(raw.get("page", page)),
        page_size=int(raw.get("page_size", page_size)),
    )


@router.get("/invoices/{invoice_id}/export", summary="Export customer's own invoice receipt as printable HTML or CSV")
def portal_export_invoice(
    invoice_id: int,
    export_format: str = Query(default="html", alias="format"),
    language: str = Query(default="vi"),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> Response:
    if export_format not in ("html", "csv"):
        raise ValidationError(field_errors={"format": "Chỉ hỗ trợ định dạng html hoặc csv"})
    detail = runtime.services.portal.invoice(customer, invoice_id)
    code = detail.invoice.invoice_code
    if export_format == "csv":
        return Response(
            content=invoice_csv(detail),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{code}.csv"'},
        )
    return Response(
        content=invoice_html(detail, language="en" if language == "en" else "vi"),
        media_type="text/html; charset=utf-8",
        headers={"Content-Disposition": f'inline; filename="{code}.html"'},
    )


@router.get("/usage-analysis", response_model=PortalUsageAnalysisResponse, summary="Actual playing-time breakdown")
def portal_usage_analysis(
    days: int = Query(default=30),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalUsageAnalysisResponse:
    raw = runtime.services.portal.usage_analysis(customer, days=days)
    return PortalUsageAnalysisResponse(
        usage_seconds=int(raw["usage_seconds"]),
        sessions=int(raw["sessions"]),
        machines=int(raw["machines"]),
        average_seconds=int(raw["average_seconds"]),
        longest_seconds=int(raw["longest_seconds"]),
        daily=[_sanitize_history_row(d) for d in raw["daily"]],
        hours=[_sanitize_history_row(h) for h in raw["hours"]],
        weekdays=[_sanitize_history_row(w) for w in raw["weekdays"]],
        stores=[_sanitize_history_row(s) for s in raw["stores"]],
        peak_day=_sanitize_history_row(raw["peak_day"]) if raw.get("peak_day") else None,
        as_of=raw["as_of"],
        date_from=raw["date_from"],
        date_to=raw["date_to"],
        days=int(raw["days"]),
        timezone=str(raw["timezone"]),
    )


@router.get("/member", response_model=PortalMemberResponse, summary="Customer loyalty tier & point ledger")
def portal_member(
    page: int = Query(default=1, ge=1),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalMemberResponse:
    raw = runtime.services.portal.member(customer, page=page)
    base = _loyalty_dto(raw)
    hist = raw.get("history", {})
    clean_hist = {
        **hist,
        "items": [_sanitize_history_row(r) for r in hist.get("items", [])],
    }
    return PortalMemberResponse(**base.model_dump(), history=clean_hist)


@router.get("/notifications", response_model=PortalNotificationsResponse, summary="Customer live notification feed")
def portal_notifications(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalNotificationsResponse:
    raw = runtime.services.portal.notifications(customer)
    items = [
        PortalNotificationDTO(
            key=str(n["key"]),
            kind=str(n["kind"]),
            code=str(n["code"]) if n.get("code") is not None else None,
            name=str(n["name"]) if n.get("name") is not None else None,
            amount=int(n["amount"]) if n.get("amount") is not None else None,
            bonus_percent=int(n["bonus_percent"]) if n.get("bonus_percent") is not None else None,
            store_name=n.get("store_name"),
            remaining_minutes=int(n["remaining_minutes"]) if n.get("remaining_minutes") is not None else None,
            created_at=n["created_at"],
            ends_at=n.get("ends_at"),
            severity=str(n.get("severity", "info")),  # type: ignore[arg-type]
            read=bool(n.get("read", False)),
        )
        for n in raw["items"]
    ]
    return PortalNotificationsResponse(
        items=items,
        unread=int(raw["unread"]),
        limit=int(raw["limit"]),
        days=int(raw["days"]),
        as_of=raw["as_of"],
    )


@router.post("/notifications/read", response_model=MarkNotificationsReadResponse, summary="Mark customer notifications read")
def mark_notifications_read(
    payload: MarkNotificationsReadRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MarkNotificationsReadResponse:
    res = runtime.services.portal.mark_notifications_read(customer, payload.keys)
    return MarkNotificationsReadResponse(marked=int(res["marked"]))


@router.post("/promotion-quote", response_model=PortalPromotionQuoteResponse, summary="Simulate top-up bonus promotion")
def portal_promotion_quote(
    payload: PortalPromotionQuoteRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalPromotionQuoteResponse:
    raw = runtime.services.portal.promotion_quote(customer, payload.store_id, payload.amount)
    return PortalPromotionQuoteResponse(
        amount=int(raw["amount"]),
        bonus_amount=int(raw["bonus_amount"]),
        credited_total=int(raw["credited_total"]),
        promotion=_promo_dto(raw["promotion"]) if raw.get("promotion") else None,
        next_tier=_promo_dto(raw["next_tier"]) if raw.get("next_tier") else None,
        amount_to_next=int(raw.get("amount_to_next", 0)),
        as_of=raw["as_of"],
        store_id=int(raw["store_id"]),
    )


# ---------------------------------------------------------------------------
# Customer Food & Drink Ordering (Fires Real-Time SSE to Staff KDS!)
# ---------------------------------------------------------------------------
@router.get("/menu", response_model=PortalMenuResponse, summary="Public F&B menu & active workstation session status")
def portal_menu(
    store_id: int | None = Query(default=None),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalMenuResponse:
    raw = runtime.services.menu.portal_menu(customer, store_id=store_id)
    pages = [
        PortalMenuPageDTO(
            page=str(p["page"]),  # type: ignore[arg-type]
            categories=[
                PortalMenuCategoryGroupDTO(
                    category=MenuCategoryDTO(
                        id=grp["category"].id,
                        store_id=grp["category"].store_id,
                        page=str(grp["category"].page),  # type: ignore[arg-type]
                        name=grp["category"].name,
                        sort_order=grp["category"].sort_order,
                        is_active=grp["category"].is_active,
                    ),
                    items=[
                        MenuItemDTO(
                            id=it.id,
                            store_id=it.store_id,
                            category_id=it.category_id,
                            name=it.name,
                            description=it.description,
                            price=it.price,
                            sort_order=it.sort_order,
                            is_visible=it.is_visible,
                            is_available=it.is_available,
                            image_version=it.image_version,
                            updated_at=it.updated_at,
                        )
                        for it in grp["items"]
                    ],
                )
                for grp in p["categories"]
            ],
        )
        for p in raw["pages"]
    ]
    sess = raw.get("session")
    return PortalMenuResponse(
        store_id=int(raw["store_id"]),
        store_name=str(raw["store_name"]),
        stores=[PortalStoreBriefDTO(id=int(s["id"]), name=str(s["name"])) for s in raw["stores"]],
        pages=pages,
        session=(
            PortalActiveSessionRefDTO(
                machine_code=str(sess["machine_code"]),
                store_id=int(sess["store_id"]),
            )
            if sess
            else None
        ),
        can_order=bool(raw["can_order"]),
        orders=[serialize_menu_order(o) for o in raw.get("orders", [])],
    )


@router.get("/menu/items/{item_id}/image", summary="Download menu item image (customer)")
def portal_menu_item_image(
    item_id: int,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> Response:
    data = runtime.services.menu.portal_image(customer, item_id)
    return Response(content=data, media_type="image/webp", headers={"Cache-Control": "private, max-age=3600"})


@router.post(
    "/orders",
    response_model=MenuOrderDTO,
    status_code=201,
    summary="Place F&B order from active workstation (instantly pushes to Staff KDS via SSE)",
)
def place_portal_order(
    payload: PlacePortalOrderRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> MenuOrderDTO:
    lines = [{"item_id": ln.item_id, "quantity": ln.quantity} for ln in payload.lines]
    order = runtime.services.menu.place_order(customer, lines, note=payload.note)
    dto = serialize_menu_order(order)
    event_payload = {
        "order_id": dto.id,
        "order_code": dto.code,
        "machine_code": dto.machine_code,
        "customer_name": dto.customer_name,
        "status": dto.status,
        "total_amount": dto.total_amount,
        "discount_amount": dto.discount_amount,
        "net_amount": dto.net_amount,
        "items_count": sum(line.quantity for line in dto.lines),
        "summary": ", ".join(f"{line.item_name} x{line.quantity}" for line in dto.lines[:3]),
        "note": dto.note,
    }
    publish_store_event(runtime.broker, dto.store_id, "pos.order_created", event_payload)
    publish_customer_event(runtime.broker, dto.account_id, "pos.order_created", event_payload)
    return dto


# ---------------------------------------------------------------------------
# Vouchers, Game Center (Lucky Wheel + Coin Shop) & Rewarded Ads
# ---------------------------------------------------------------------------
@router.get("/vouchers", response_model=PortalVouchersResponse, summary="Customer voucher wallet")
def portal_vouchers(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalVouchersResponse:
    raw = runtime.services.vouchers.portal_vouchers(customer)
    return PortalVouchersResponse(
        items=[serialize_voucher_view(v) for v in raw["items"]],
        active=int(raw["active"]),
        as_of=raw["as_of"],
    )


@router.get("/game", response_model=PortalGameResponse, summary="Game Center, Lucky Wheel config, coin wallet & reward shop")
def portal_game(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalGameResponse:
    raw = runtime.services.games.portal_game(customer)
    return PortalGameResponse(
        catalog=[GameCatalogEntryDTO(**c) for c in raw["catalog"]],
        game=GameConfigDTO(
            name=raw["game"]["name"],
            is_active=bool(raw["game"]["is_active"]),
            daily_limit=int(raw["game"]["daily_limit"]),
            min_interval_seconds=int(raw["game"]["min_interval_seconds"]),
            prizes=[GamePrizeDTO(**p) for p in raw["game"]["prizes"]],
        ),
        wallet=GameWalletDTO(**raw["wallet"]),
        spins_left=int(raw["spins_left"]),
        bonus_spins=int(raw["bonus_spins"]),
        history=[
            GameSessionDTO(
                id=s.id,
                prize_index=s.prize_index,
                prize_label=s.prize_label,
                coins=s.coins,
                played_on=s.played_on,
                created_at=s.created_at,
            )
            for s in raw["history"]
        ],
        ledger=[
            CoinLedgerEntryDTO(
                id=e.id,
                delta=e.delta,
                reason=str(e.reason),
                ref=e.ref,
                balance_after=e.balance_after,
                voucher_id=e.voucher_id,
                created_at=e.created_at,
            )
            for e in raw["ledger"]
        ],
        shop=[
            CoinShopItemDTO(
                id=s["id"],
                name=s["name"],
                reward_type=str(s["reward_type"]),
                value=int(s["value"]),
                coin_cost=int(s["coin_cost"]),
                valid_days=int(s["valid_days"]),
                store_name=s.get("store_name"),
            )
            for s in raw["shop"]
        ],
        as_of=raw["as_of"],
    )


@router.post("/game/spin", response_model=GameSpinResultDTO, summary="Server-side CSPRNG Lucky Wheel spin")
def spin_lucky_wheel(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> GameSpinResultDTO:
    res = runtime.services.games.spin(customer)
    return GameSpinResultDTO(**res)


@router.get(
    "/game/leaderboard",
    response_model=PortalGameLeaderboardResponse,
    summary="Game Center weekly & all-time coin leaderboard",
)
def portal_game_leaderboard(
    period: str = Query(default="week", pattern="^(week|all)$"),
    limit: int = Query(default=10, ge=1, le=50),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalGameLeaderboardResponse:
    raw = runtime.services.games.leaderboard(customer, period=period, limit=limit)
    return PortalGameLeaderboardResponse(
        period=raw["period"],
        items=[GameLeaderboardEntryDTO(**item) for item in raw["items"]],
        me=GameLeaderboardEntryDTO(**raw["me"]),
        as_of=raw["as_of"],
    )


@router.post("/game/redeem", response_model=RedeemCoinRewardResultDTO, summary="Redeem game coins for a voucher (idempotent)")
def redeem_coin_reward(
    payload: RedeemCoinRewardRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> RedeemCoinRewardResultDTO:
    res = runtime.services.games.redeem(customer, payload.catalog_id, payload.request_key)
    return RedeemCoinRewardResultDTO(
        voucher=serialize_voucher_view(res["voucher"]),
        balance=int(res["balance"]),
        replayed=bool(res["replayed"]),
    )


@router.get("/ads", response_model=PortalAdsStatusResponse, summary="Rewarded ads quota & reward configuration")
def portal_ads(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalAdsStatusResponse:
    raw = runtime.services.ads.portal_ads(customer)
    return PortalAdsStatusResponse(
        enabled=bool(raw["enabled"]),
        mode=str(raw["mode"]),
        daily_cap=int(raw["daily_cap"]),
        remaining=int(raw["remaining"]),
        reward_type=str(raw["reward_type"]),
        reward_amount=int(raw["reward_amount"]),
    )


@router.post("/ads/start", response_model=AdStartResultDTO, summary="Start voluntary rewarded ad session (issues one-time token)")
def start_portal_ad(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AdStartResultDTO:
    raw = runtime.services.ads.start(customer)
    return AdStartResultDTO(
        token=str(raw["token"]),
        provider=str(raw["provider"]),
        duration_seconds=int(raw["duration_seconds"]),
        creative=AdCreativeBriefDTO(**raw["creative"]),
        reward_type=str(raw["reward_type"]),
        reward_amount=int(raw["reward_amount"]),
    )


@router.post("/ads/complete", response_model=AdCompleteResultDTO, summary="Complete HOUSE rewarded ad after server-verified duration")
def complete_portal_ad(
    payload: AdCompleteRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AdCompleteResultDTO:
    raw = runtime.services.ads.complete(customer, payload.token)
    return AdCompleteResultDTO(
        reward_type=str(raw["reward_type"]),
        reward_amount=int(raw["reward_amount"]),
        coin_balance=int(raw["coin_balance"]),
    )


# ---------------------------------------------------------------------------
# Profile, Password & Avatar
# ---------------------------------------------------------------------------
@router.get("/profile", response_model=PortalProfileDTO, summary="Read own customer profile")
def portal_profile(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalProfileDTO:
    raw = runtime.services.portal.profile(customer)
    return PortalProfileDTO(
        customer_id=int(raw.get("customer_id", customer.customer_id)),
        customer_code=str(raw.get("customer_code", "")),
        account_id=int(raw.get("account_id", customer.account_id)),
        account_code=str(raw.get("account_code", "")),
        username=str(raw.get("username", customer.username)),
        full_name=str(raw["full_name"]),
        phone=str(raw["phone"]),
        status=str(raw.get("status", "ACTIVE")),
    )


@router.patch("/profile", response_model=PortalProfileDTO, summary="Update customer full name & phone (password confirmed)")
def update_portal_profile(
    payload: UpdatePortalProfileRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> PortalProfileDTO:
    raw = runtime.services.portal.update_profile(
        customer, payload.full_name, payload.phone, payload.current_password
    )
    return PortalProfileDTO(
        customer_id=int(raw.get("customer_id", customer.customer_id)),
        customer_code=str(raw.get("customer_code", "")),
        account_id=int(raw.get("account_id", customer.account_id)),
        account_code=str(raw.get("account_code", "")),
        username=str(raw.get("username", customer.username)),
        full_name=str(raw["full_name"]),
        phone=str(raw["phone"]),
        status=str(raw.get("status", "ACTIVE")),
    )


@router.post(
    "/password",
    response_model=AuthTokenResponse,
    summary="Change customer password, revoke old refresh tokens, and rotate active session",
)
def change_portal_password(
    payload: ChangePortalPasswordRequest,
    response: Response,
    customer: CustomerSession = Depends(require_customer),
    auth: AuthContext = Depends(optional_auth_context),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AuthTokenResponse:
    updated = runtime.services.portal.change_password(
        customer,
        payload.current_password,
        payload.new_password,
        payload.confirmation,
    )
    runtime.auth_sessions.revoke_all("CUSTOMER", updated.account_id)
    pair = runtime.auth_sessions.issue_for_customer(updated, client_type=auth.client_type)
    csrf = secrets.token_urlsafe(32)
    if auth.client_type == "WEB":
        set_auth_cookies(
            response,
            access_token=pair.access_token,
            refresh_token=pair.refresh_token,
            csrf_token=csrf,
            runtime=runtime,
        )
    return AuthTokenResponse(
        customer=CustomerSessionDTO(
            customer_id=updated.customer_id,
            account_id=updated.account_id,
            username=updated.username,
            full_name=updated.full_name,
            auth_version=updated.auth_version,
        ),
        permissions=[],
        csrf_token=csrf if auth.client_type == "WEB" else None,
        access_token=pair.access_token if auth.client_type == "MOBILE" else None,
        refresh_token=pair.refresh_token if auth.client_type == "MOBILE" else None,
        expires_in_seconds=pair.expires_in_seconds,
        mode=runtime.settings.mode,  # type: ignore[arg-type]
        rbac_policy=runtime.settings.rbac_policy,  # type: ignore[arg-type]
        today=_vn_today(),
    )


@router.get("/avatar", summary="Download customer profile avatar")
def get_portal_avatar(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> Response:
    data = runtime.services.portal.avatar(customer)
    return Response(content=data, media_type="image/webp", headers={"Cache-Control": "private, max-age=3600"})


@router.post("/avatar", response_model=AvatarUpdateResponse, summary="Upload customer profile avatar (raw image bytes)")
async def upload_portal_avatar(
    request: Request,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AvatarUpdateResponse:
    content = await request.body()
    if not content or len(content) > MAX_AVATAR_BYTES:
        raise ValidationError(field_errors={"avatar": "Ảnh đại diện phải có dung lượng tối đa 5 MB"})
    res = runtime.services.portal.update_avatar(customer, content)
    return AvatarUpdateResponse(avatar_version=res.get("avatar_version"))


@router.delete("/avatar", response_model=AvatarUpdateResponse, summary="Remove customer profile avatar")
def delete_portal_avatar(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> AvatarUpdateResponse:
    res = runtime.services.portal.remove_avatar(customer)
    return AvatarUpdateResponse(avatar_version=res.get("avatar_version"))


# ---------------------------------------------------------------------------
# Decree 13/2023/ND-CP Personal Data Rights (Consent, Export & Anonymization)
# ---------------------------------------------------------------------------
@router.get(
    "/privacy/status",
    response_model=CustomerPrivacyStatusDTO,
    summary="Read Decree 13 privacy consent status for the current customer",
)
def portal_privacy_status(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CustomerPrivacyStatusDTO:
    info = runtime.security_p2.get_customer_consent(customer.customer_id)
    return CustomerPrivacyStatusDTO(
        version=info["version"],
        consented_at=info.get("consented_at"),
    )


@router.get(
    "/privacy/export",
    summary="Download personal data bundle as JSON (Decree 13 Right of Access & Portability)",
)
def portal_privacy_export(
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> Response:
    bundle = json_safe(runtime.security_p2.export_customer_personal_data(customer))
    return Response(
        content=json.dumps(bundle, ensure_ascii=False, indent=2),
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="cyberhub_personal_data_{customer.username}.json"'
        },
    )


@router.post(
    "/privacy/close-account",
    response_model=CloseCustomerAccountResponse,
    summary="Anonymize personal data & close customer account (Decree 13 Right to Erasure)",
)
def portal_close_and_anonymize(
    payload: CloseCustomerAccountRequest,
    response: Response,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> CloseCustomerAccountResponse:
    res = runtime.security_p2.close_and_anonymize_customer_account(
        customer,
        current_password=payload.current_password,
        confirmation_text=payload.confirmation_text,
    )
    new_csrf = clear_auth_cookies(response, runtime)
    return CloseCustomerAccountResponse(
        anonymized=bool(res["anonymized"]),
        customer_id=int(res["customer_id"]),
        closed_at=str(res["closed_at"]),
        csrf_token=new_csrf,
    )


# ---------------------------------------------------------------------------
# Sandboxed Partner Games (Commercial Iframe Placements & Analytics Events)
# ---------------------------------------------------------------------------
@router.get("/commercial/games", response_model=list[dict], summary="List active sponsored partner iframe games for store")
def portal_commercial_games(
    store_id: int = Query(default=1, ge=1),
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> list[dict]:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.portal_games(customer, store_id))


@router.post(
    "/commercial/games/{placement_code}/launch",
    response_model=dict,
    status_code=201,
    summary="Issue one-time launch token & sandbox policy for a partner iframe game",
)
def portal_launch_commercial_game(
    placement_code: str,
    payload: LaunchCommercialGameRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(svc.launch_external_game(customer, placement_code, payload.store_id))


@router.post(
    "/commercial/events",
    response_model=dict,
    summary="Record analytics-only browser event (cannot credit rewards directly)",
)
def portal_record_commercial_event(
    payload: RecordCommercialClientEventRequest,
    customer: CustomerSession = Depends(require_customer),
    runtime: ApiRuntime = Depends(get_runtime),
) -> dict:
    svc = require_service(runtime.services.commercial, "Đối tác thương mại")
    return json_safe(
        svc.record_client_event(
            customer,
            payload.placement_code,
            payload.store_id,
            payload.event_type,
            payload.event_key,
        )
    )

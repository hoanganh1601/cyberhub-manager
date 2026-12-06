"""Rich, deterministic-safe demo workspace seeder for interactive CyberHub Manager v2 testing.

Preserves all unit & E2E test invariants on Store 1 (`PC01` AVAILABLE, `PC02` IN_USE,
`PC03` MAINTENANCE, `PC05` IN_USE by `hoangvanem`, `PC09` AVAILABLE VIP at 20,000,
`PC20` AVAILABLE SUPER_VIP at 35,000, total 48 flagship PCs on Store 1 with full 10-seat
5v5 Esport Stage across 8 modern hardware tiers + 32 PCs on Store 2, `KH001..KH005` intact, `nguyenvanan` at 0 coins,
`hoangvanem` with 3 wheel spins left, `nhanvien01` free to open a cash shift) while
populating every operational module with lively, realistic Vietnamese Cyber Gaming data.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING, Any

from cyberhub_manager.application.services.mocks.demo_data import DEMO_PASSWORD
from cyberhub_manager.application.services.seat_reservation_service import SeatReservationRecord
from cyberhub_manager.application.services.vietqr_payment_service import PaymentIntentRecord
from cyberhub_manager.domain.enums import (
    AccountStatus,
    CustomerStatus,
    EmployeeStatus,
    InvoiceStatus,
    MachineStatus,
    PaymentMethod,
    RefundMethod,
    RefundStatus,
    Role,
    SessionStatus,
    TransactionType,
)
from cyberhub_manager.domain.loyalty import invoice_award
from cyberhub_manager.domain.menu import MenuOrderLine, MenuOrderStatus, MenuPaymentMethod
from cyberhub_manager.domain.models import (
    Account,
    AccountTransaction,
    Customer,
    Employee,
    Invoice,
    Machine,
    UsageSession,
)
from cyberhub_manager.domain.policies import Promotion
from cyberhub_manager.domain.vietqr import build_vietqr_svg_data
from cyberhub_manager.domain.voucher import VoucherSource
from cyberhub_manager.application.runtime import encrypt_pii, hash_password

if TYPE_CHECKING:
    from cyberhub_manager.presentation.api.runtime import ApiRuntime


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def seed_rich_demo_workspace(runtime: ApiRuntime) -> None:
    """Enrich the in-memory Demo workspace across every CyberHub module."""
    services = runtime.services
    data = getattr(getattr(services, "customers", None), "_data", None)
    mgmt_repo = getattr(getattr(services, "management", None), "_repo", None)
    if data is None or mgmt_repo is None:
        return

    now = _utc_now()
    demo_pw_hash = hash_password(DEMO_PASSWORD)

    # 1. Seed 7 additional multi-tier customers (KH006..KH012) + 21 days of rich revenue history
    new_customers = _seed_customers_sessions_and_invoices(data, mgmt_repo, now, demo_pw_hash)

    # 1b. Expand Store 1 flagship fleet from 20 -> 48 PCs (including full 5v5 10-seat Esport Stage)
    _seed_expanded_flagship_machines(data, mgmt_repo, now, demo_pw_hash, new_customers)

    # 2. Seed Store 2 (CyberHub Hà Đông) with 32 machines (including 5v5 10-seat Esport Stage) & 2 branch staff
    _seed_store_two_branch(data, mgmt_repo, now, new_customers)

    # 3. Seed active Top-Up Promotions (NAP100K, NAP200K, VIP500K)
    _seed_topup_promotions(data, now)

    # 4. Seed POS F&B Orders across ALL KDS states (NEW, PREPARING, SERVED, PAID, CANCELLED) + Reversal
    _seed_pos_orders_and_reversal(services, data, now, new_customers)

    # 5. Seed Maker-Checker Invoice Refunds (1 PENDING + 1 APPROVED)
    _seed_invoice_refunds(services, data, now, new_customers)

    # 6. Seed Back-Office: Low-stock inventory, pending stock count, extra maintenance, closed cash shift, HR profiles
    _seed_backoffice_extras(services, data, mgmt_repo, now)

    # 7. Seed Game Center Leaderboard (Top 8) & Vouchers
    _seed_game_leaderboard_and_vouchers(services, data, now, new_customers)

    # 8. Seed VietQR Payment Intents history (PAID SePay, PAID PayOS, UNDERPAID, MANUAL_STAFF)
    _seed_vietqr_history(runtime, data, now, new_customers)

    # 9. Seed 4 realistic active Seat Reservations (VIP OLED, Couple, Esport Stage 5v5, Streamer RTX 5090)
    _seed_seat_reservations(runtime, data, now, new_customers)


def _add_customer(
    data: Any,
    full_name: str,
    phone: str,
    username: str,
    pw_hash: str,
) -> Customer:
    cid = data.next_id("customer")
    aid = data.next_id("account")
    account = Account(
        id=aid,
        code=data.make_code("account", aid),
        customer_id=cid,
        username=username,
        balance=0,
        status=AccountStatus.ACTIVE,
    )
    customer = Customer(
        id=cid,
        code=data.make_code("customer", cid),
        full_name=full_name,
        phone=phone,
        status=CustomerStatus.ACTIVE,
        account=account,
    )
    data.customers[cid] = customer
    data.customer_password_hashes[aid] = pw_hash
    return customer


def _add_tx(
    data: Any,
    *,
    customer: Customer,
    employee_id: int,
    store_id: int,
    tx_type: TransactionType,
    amount: int,
    method: PaymentMethod,
    at: datetime,
    session_id: int | None = None,
) -> int:
    tid = data.next_id("transaction")
    tx = AccountTransaction(
        id=tid,
        code=data.make_code("transaction", tid),
        account_id=customer.account.id,
        employee_id=employee_id,
        session_id=session_id,
        type=tx_type,
        amount=amount,
        method=method,
        created_at=at,
    )
    data.transactions[tid] = tx
    data.transaction_stores[tid] = store_id
    return tid


def _record_topup(
    data: Any,
    *,
    customer: Customer,
    amount: int,
    bonus: int,
    method: PaymentMethod,
    employee_id: int,
    store_id: int,
    at: datetime,
) -> None:
    customer.account.credit(amount)
    _add_tx(
        data,
        customer=customer,
        employee_id=employee_id,
        store_id=store_id,
        tx_type=TransactionType.TOP_UP,
        amount=amount,
        method=method,
        at=at,
    )
    if bonus > 0:
        customer.account.credit_bonus(bonus)
        _add_tx(
            data,
            customer=customer,
            employee_id=employee_id,
            store_id=store_id,
            tx_type=TransactionType.PROMOTION,
            amount=bonus,
            method=PaymentMethod.PROMOTION,
            at=at + timedelta(seconds=1),
        )


def _record_completed_session(
    data: Any,
    *,
    customer: Customer,
    machine: Machine,
    started_at: datetime,
    minutes: int,
    opened_by: int,
    closed_by: int,
) -> Invoice:
    ended_at = started_at + timedelta(minutes=minutes)
    sid = data.next_id("session")
    session = UsageSession(
        id=sid,
        code=data.make_code("session", sid),
        customer_id=customer.id,
        machine_id=machine.id,
        opened_by=opened_by,
        closed_by=None,
        started_at=started_at,
        ended_at=None,
        hourly_rate=machine.hourly_rate,
        cost=None,
        status=SessionStatus.ACTIVE,
    )
    usage_cost = session.complete(closed_by, ended_at)
    data.sessions[sid] = session

    # Ensure balance covers usage cleanly so ledger matches balance 100%
    if customer.account.balance < usage_cost:
        need = ((usage_cost - customer.account.balance + 49_999) // 50_000) * 50_000
        _record_topup(
            data,
            customer=customer,
            amount=need,
            bonus=0,
            method=PaymentMethod.TRANSFER,
            employee_id=opened_by,
            store_id=machine.store_id,
            at=started_at - timedelta(minutes=5),
        )

    bonus_used = min(customer.account.bonus_balance, usage_cost)
    customer.account.debit(usage_cost)
    _add_tx(
        data,
        customer=customer,
        employee_id=closed_by,
        store_id=machine.store_id,
        tx_type=TransactionType.USAGE_PAYMENT,
        amount=-usage_cost,
        method=PaymentMethod.ACCOUNT_BALANCE,
        at=ended_at,
        session_id=sid,
    )

    iid = data.next_id("invoice")
    inv = Invoice(
        id=iid,
        code=data.make_code("invoice", iid),
        session_id=sid,
        customer_id=customer.id,
        employee_id=closed_by,
        store_id=machine.store_id,
        usage_cost=usage_cost,
        settlement_amount=0,
        total_amount=usage_cost,
        status=InvoiceStatus.PAID,
        created_at=ended_at,
    )
    data.invoices[iid] = inv
    data.invoice_bonus[iid] = bonus_used
    data.invoice_loyalty[iid] = invoice_award(usage_cost, bonus_used, data.loyalty_settings)
    return inv


def _open_active_session(
    data: Any,
    *,
    customer: Customer,
    machine: Machine,
    started_at: datetime,
    opened_by: int,
) -> UsageSession:
    sid = data.next_id("session")
    session = UsageSession(
        id=sid,
        code=data.make_code("session", sid),
        customer_id=customer.id,
        machine_id=machine.id,
        opened_by=opened_by,
        closed_by=None,
        started_at=started_at,
        ended_at=None,
        hourly_rate=machine.hourly_rate,
        cost=None,
        status=SessionStatus.ACTIVE,
    )
    data.sessions[sid] = session
    machine.start_session()
    data.touch_machine(machine.id, started_at)
    return session


def _seed_customers_sessions_and_invoices(
    data: Any,
    mgmt_repo: Any,
    now: datetime,
    pw_hash: str,
) -> dict[str, Customer]:
    # Guard against accidental double-seeding
    if any(c.account.username == "vuminhduc" for c in data.customers.values()):
        return {c.account.username: c for c in data.customers.values()}

    staff1 = next((e.id for e in data.employees.values() if e.username == "nhanvien01"), 2)
    staff2 = next((e.id for e in data.employees.values() if e.username == "nhanvien02"), 3)
    mgr1 = next((e.id for e in data.employees.values() if e.username == "quanly01"), 1)

    profiles = (
        ("Vũ Minh Đức", "0901000006", "vuminhduc", 26),
        ("Nguyễn Phương Thảo", "0901000007", "nguyenthao", 24),
        ("Đặng Quang Huy", "0901000008", "dangquanghuy", 22),
        ("Bùi Khánh Trang", "0901000009", "buikhanhtrang", 20),
        ("Trần Hùng Anh", "0901000010", "tranhunganh", 19),
        ("Đỗ Thị Mai Linh", "0901000011", "dothimailinh", 15),
        ("Phạm Gia Huy", "0901000012", "phamgiahuy", 12),
    )
    custs: dict[str, Customer] = {}
    for full_name, phone, uname, _days_ago in profiles:
        custs[uname] = _add_customer(data, full_name, phone, uname, pw_hash)

    # Initial wallet top-ups across CASH & TRANSFER with bonuses
    topup_plan = (
        ("vuminhduc", 3_000_000, 450_000, PaymentMethod.TRANSFER, mgr1, 22),
        ("vuminhduc", 2_800_000, 420_000, PaymentMethod.TRANSFER, staff1, 10),
        ("nguyenthao", 2_000_000, 300_000, PaymentMethod.TRANSFER, staff1, 21),
        ("nguyenthao", 1_600_000, 240_000, PaymentMethod.CASH, staff2, 8),
        ("dangquanghuy", 1_100_000, 150_000, PaymentMethod.TRANSFER, staff1, 19),
        ("dangquanghuy", 800_000, 80_000, PaymentMethod.CASH, staff2, 6),
        ("buikhanhtrang", 950_000, 100_000, PaymentMethod.TRANSFER, staff2, 16),
        ("buikhanhtrang", 750_000, 75_000, PaymentMethod.CASH, staff1, 4),
        ("tranhunganh", 2_200_000, 300_000, PaymentMethod.TRANSFER, mgr1, 18),
        ("tranhunganh", 1_400_000, 140_000, PaymentMethod.TRANSFER, staff1, 5),
        ("dothimailinh", 200_000, 20_000, PaymentMethod.CASH, staff1, 11),
        ("phamgiahuy", 500_000, 50_000, PaymentMethod.TRANSFER, staff2, 9),
    )
    for uname, amt, bonus, method, emp_id, days_ago in topup_plan:
        _record_topup(
            data,
            customer=custs[uname],
            amount=amt,
            bonus=bonus,
            method=method,
            employee_id=emp_id,
            store_id=1,
            at=(now - timedelta(days=days_ago)).replace(hour=3, minute=15, second=0),
        )

    machines_by_code = {m.code: m for m in data.machines.values() if m.store_id == 1}

    # 21-day rich historical sessions (spread across peak afternoon/evening & morning hours in UTC -> VN+7)
    # Produces lively Revenue charts, Top Machines, Peak Hours & strong ML 7/30-day forecasting signal!
    history_schedule = (
        ("vuminhduc", "PC19", 21, 12, 360, staff1, staff2),
        ("nguyenthao", "PC10", 20, 13, 300, staff1, staff1),
        ("dangquanghuy", "PC17", 19, 14, 240, staff2, staff2),
        ("tranhunganh", "PC20", 18, 11, 300, staff1, mgr1),
        ("vuminhduc", "PC19", 17, 13, 420, staff2, staff2),
        ("buikhanhtrang", "PC12", 16, 8, 240, staff1, staff1),
        ("nguyenthao", "PC11", 15, 12, 360, staff2, mgr1),
        ("tranhunganh", "PC19", 14, 14, 300, staff1, staff2),
        ("vuminhduc", "PC20", 13, 12, 420, staff1, mgr1),
        ("dangquanghuy", "PC18", 12, 13, 240, staff2, staff2),
        ("nguyenthao", "PC10", 11, 11, 300, staff1, staff1),
        ("dothimailinh", "PC04", 10, 7, 180, staff1, staff2),
        ("vuminhduc", "PC19", 9, 13, 480, staff2, mgr1),
        ("tranhunganh", "PC20", 8, 12, 360, staff1, staff2),
        ("buikhanhtrang", "PC13", 7, 14, 300, staff2, staff1),
        ("phamgiahuy", "PC08", 7, 9, 240, staff1, staff1),
        ("nguyenthao", "PC12", 6, 13, 360, staff2, mgr1),
        ("vuminhduc", "PC19", 5, 12, 420, staff1, staff2),
        ("dangquanghuy", "PC17", 5, 15, 300, staff2, staff2),
        ("tranhunganh", "PC14", 4, 11, 300, staff1, mgr1),
        ("buikhanhtrang", "PC11", 4, 14, 240, staff1, staff2),
        ("vuminhduc", "PC20", 3, 13, 360, staff2, mgr1),
        ("nguyenthao", "PC10", 3, 9, 300, staff1, staff1),
        ("phamgiahuy", "PC07", 2, 12, 180, staff2, staff2),
        ("dangquanghuy", "PC17", 2, 14, 240, staff1, staff2),
        ("vuminhduc", "PC19", 1, 13, 360, staff1, mgr1),
        ("tranhunganh", "PC15", 1, 8, 240, staff2, staff1),
        ("nguyenthao", "PC11", 0, 2, 180, staff1, staff2),
    )
    for uname, mcode, days_ago, utc_hour, mins, op_by, cl_by in history_schedule:
        machine = machines_by_code.get(mcode)
        if machine is None:
            continue
        start_at = (now - timedelta(days=days_ago)).replace(
            hour=utc_hour, minute=0, second=0, microsecond=0
        )
        if start_at + timedelta(minutes=mins) >= now - timedelta(minutes=15):
            start_at = now - timedelta(minutes=mins + 45)
        _record_completed_session(
            data,
            customer=custs[uname],
            machine=machine,
            started_at=start_at,
            minutes=mins,
            opened_by=op_by,
            closed_by=cl_by,
        )

    # Top up crisp visible remaining balances for active demo feel
    top_balances = (
        ("vuminhduc", 650_000, 65_000),
        ("nguyenthao", 400_000, 40_000),
        ("dangquanghuy", 220_000, 20_000),
        ("buikhanhtrang", 200_000, 20_000),
        ("tranhunganh", 350_000, 35_000),
        ("phamgiahuy", 200_000, 20_000),
    )
    for uname, amt, bonus in top_balances:
        if custs[uname].account.balance < amt:
            _record_topup(
                data,
                customer=custs[uname],
                amount=amt,
                bonus=bonus,
                method=PaymentMethod.TRANSFER,
                employee_id=staff1,
                store_id=1,
                at=now - timedelta(hours=2),
            )

    # Leave dothimailinh with ~15,000 VND for low-balance / settlement testing on PC06
    if custs["dothimailinh"].account.balance < 15_000:
        _record_topup(
            data,
            customer=custs["dothimailinh"],
            amount=15_000,
            bonus=0,
            method=PaymentMethod.CASH,
            employee_id=staff1,
            store_id=1,
            at=now - timedelta(minutes=65),
        )

    # Open 5 lively active sessions on non-test-reserved machines (PC06, PC10, PC12, PC17, PC19)
    # Preserves PC01 AVAILABLE, PC02 IN_USE, PC03 MAINTENANCE, PC05 IN_USE, PC09 AVAILABLE!
    live_seats = (
        ("vuminhduc", "PC19", 95, staff1),
        ("nguyenthao", "PC10", 72, staff1),
        ("dangquanghuy", "PC17", 48, staff2),
        ("buikhanhtrang", "PC12", 35, staff2),
        ("dothimailinh", "PC06", 55, staff1),
    )
    for uname, mcode, mins_ago, op_by in live_seats:
        machine = machines_by_code.get(mcode)
        if machine is not None and machine.status == MachineStatus.AVAILABLE:
            _open_active_session(
                data,
                customer=custs[uname],
                machine=machine,
                started_at=now - timedelta(minutes=mins_ago),
                opened_by=op_by,
            )

    return custs


def _seed_expanded_flagship_machines(
    data: Any,
    mgmt_repo: Any,
    now: datetime,
    pw_hash: str,
    new_customers: dict[str, Customer],
) -> None:
    """Expand Store 1 from 20 -> 44 workstations across 10 specialty sub-zones & 8 GPU tiers.

    Strictly preserves test invariants on PC01/02/03/05/09/17/18/19/20 and KH001..KH005.
    """
    existing_s1 = {m.code: m for m in data.machines.values() if m.store_id == 1}
    if "PC21" in existing_s1:
        return

    staff1 = next((e.id for e in data.employees.values() if e.username == "nhanvien01"), 2)
    staff2 = next((e.id for e in data.employees.values() if e.username == "nhanvien02"), 3)
    mgr1 = next((e.id for e in data.employees.values() if e.username == "quanly01"), 1)

    # Upgrade display names & tiered rates on existing PC01..PC20 without touching invariant rates
    existing_upgrades: dict[str, tuple[str, int | None]] = {
        "PC01": ("Standard 180Hz · #01", None),
        "PC02": ("Standard 180Hz · #02", None),
        "PC03": ("Standard 180Hz · #03", None),
        "PC04": ("Standard 180Hz · #04", None),
        "PC05": ("Standard 180Hz · #05", None),
        "PC06": ("Standard 180Hz · #06", None),
        "PC07": ("Standard 180Hz · #07", None),
        "PC08": ("Standard 180Hz · #08", None),
        "PC09": ("VIP Suite A · #09", None),
        "PC10": ("VIP Suite A · #10", None),
        "PC11": ("VIP Suite A · #11", None),
        "PC12": ("VIP Suite A · #12", None),
        "PC13": ("VIP OLED RTX 5070 · #13", 22_000),
        "PC14": ("VIP OLED RTX 5070 · #14", 22_000),
        "PC15": ("VIP OLED RTX 5070 · #15", 22_000),
        "PC16": ("VIP OLED RTX 5070 · #16", 22_000),
        "PC17": ("Couple Pod 1 · #17", None),
        "PC18": ("Couple Pod 1 · #18", None),
        "PC19": ("Super VIP Suite · #19", None),
        "PC20": ("Super VIP Suite · #20", None),
    }
    for code, (new_name, new_rate) in existing_upgrades.items():
        m = existing_s1.get(code)
        if m is not None:
            m.update_info(new_name, new_rate if new_rate is not None else m.hourly_rate)

    # Add 24 new flagship machines (PC21..PC44) across 5 brand-new specialty tiers
    expansion_plan: tuple[tuple[str, str, str, int], ...] = (
        # FPS Pro 240Hz Arena · RTX 4060 Ti 16GB (STANDARD room_type, 8 seats)
        ("PC21", "FPS Pro 240Hz · #21", "STANDARD", 14_000),
        ("PC22", "FPS Pro 240Hz · #22", "STANDARD", 14_000),
        ("PC23", "FPS Pro 240Hz · #23", "STANDARD", 14_000),
        ("PC24", "FPS Pro 240Hz · #24", "STANDARD", 14_000),
        ("PC25", "FPS Pro 240Hz · #25", "STANDARD", 14_000),
        ("PC26", "FPS Pro 240Hz · #26", "STANDARD", 14_000),
        ("PC27", "FPS Pro 240Hz · #27", "STANDARD", 14_000),
        ("PC28", "FPS Pro 240Hz · #28", "STANDARD", 14_000),
        # VIP Scrim 360Hz Suite C · Ryzen 7 9800X3D + RTX 5070 Ti (VIP room_type, 4 seats)
        ("PC29", "VIP Scrim 360Hz · #29", "VIP", 24_000),
        ("PC30", "VIP Scrim 360Hz · #30", "VIP", 24_000),
        ("PC31", "VIP Scrim 360Hz · #31", "VIP", 24_000),
        ("PC32", "VIP Scrim 360Hz · #32", "VIP", 24_000),
        # Couple 4K OLED Cinema Pods 2 & 3 · RTX 5070 Ti (COUPLE room_type, 4 seats)
        ("PC33", "Couple 4K Cinema · #33", "COUPLE", 28_000),
        ("PC34", "Couple 4K Cinema · #34", "COUPLE", 28_000),
        ("PC35", "Couple 4K Cinema · #35", "COUPLE", 28_000),
        ("PC36", "Couple 4K Cinema · #36", "COUPLE", 28_000),
        # Esport Tournament Stage 5v5 · RTX 5080 + BenQ ZOWIE 540Hz (SUPER_VIP room_type, full 10 seats = 5 vs 5!)
        ("PC37", "Esport Stage 5v5 · Gold #1", "SUPER_VIP", 40_000),
        ("PC38", "Esport Stage 5v5 · Gold #2", "SUPER_VIP", 40_000),
        ("PC39", "Esport Stage 5v5 · Gold #3", "SUPER_VIP", 40_000),
        ("PC40", "Esport Stage 5v5 · Gold #4", "SUPER_VIP", 40_000),
        ("PC41", "Esport Stage 5v5 · Gold #5", "SUPER_VIP", 40_000),
        ("PC42", "Esport Stage 5v5 · Cyan #1", "SUPER_VIP", 40_000),
        ("PC43", "Esport Stage 5v5 · Cyan #2", "SUPER_VIP", 40_000),
        ("PC44", "Esport Stage 5v5 · Cyan #3", "SUPER_VIP", 40_000),
        ("PC45", "Esport Stage 5v5 · Cyan #4", "SUPER_VIP", 40_000),
        ("PC46", "Esport Stage 5v5 · Cyan #5", "SUPER_VIP", 40_000),
        # Private Streamer & Creator Pro Studios · Ryzen 9 9950X3D + RTX 5090 32GB (SUPER_VIP, 2 suites)
        ("PC47", "Streamer RTX 5090 · #47", "SUPER_VIP", 55_000),
        ("PC48", "Streamer RTX 5090 · #48", "SUPER_VIP", 55_000),
    )

    added: dict[str, Machine] = {}
    for code, name, room, rate in expansion_plan:
        mid = data.next_id("machine")
        m = Machine(
            id=mid,
            code=code,
            store_id=1,
            name=name,
            status=MachineStatus.AVAILABLE,
            hourly_rate=rate,
            is_active=True,
            updated_at=now - timedelta(days=5),
        )
        data.machines[mid] = m
        mgmt_repo.room_types[mid] = room
        added[code] = m

    # Put 1 FPS Pro seat in MAINTENANCE so maintenance dashboard reflects realistic 2/44 load
    added["PC26"].set_maintenance(True)

    # Seed 8 extra members (KH013..KH020) for active sessions & flagship room reservations
    extra_profiles = (
        ("Hoàng Minh Tuấn", "0901000013", "hoangminhtuan", 450_000),
        ("Nguyễn Khánh Linh", "0901000014", "nguyenkhanhlinh", 600_000),
        ("Lê Đức Anh", "0901000015", "leducanh", 320_000),
        ("Phạm Anh Quân", "0901000016", "phamanhquan", 750_000),
        ("Vũ Quỳnh Trang", "0901000017", "vuquynhtrang", 520_000),
        ("Cao Việt Bách", "0901000018", "caovietbach", 1_200_000),
        ("Ngô Gia Đạt", "0901000019", "ngogiadat", 900_000),
        ("Đoàn Minh Khuê", "0901000020", "doanminhkhue", 1_500_000),
    )
    for full_name, phone, uname, init_bal in extra_profiles:
        if uname in new_customers:
            continue
        cust = _add_customer(data, full_name, phone, uname, pw_hash)
        new_customers[uname] = cust
        _record_topup(
            data,
            customer=cust,
            amount=init_bal,
            bonus=init_bal // 10,
            method=PaymentMethod.TRANSFER,
            employee_id=staff1,
            store_id=1,
            at=now - timedelta(days=3, hours=2),
        )

    # Seed 4 historical flagship sessions on Esport Stage & Streamer Studio so analytics include them
    all_s1 = {m.code: m for m in data.machines.values() if m.store_id == 1}
    flagship_history = (
        ("doanminhkhue", "PC47", 3, 13, 240, staff1, mgr1),
        ("caovietbach", "PC38", 2, 14, 300, staff2, staff2),
        ("ngogiadat", "PC37", 1, 12, 240, staff1, staff2),
        ("phamanhquan", "PC30", 1, 9, 180, staff1, staff1),
    )
    for uname, mcode, days_ago, utc_hour, mins, op_by, cl_by in flagship_history:
        machine = all_s1.get(mcode)
        cust = new_customers.get(uname)
        if machine is None or cust is None:
            continue
        start_at = (now - timedelta(days=days_ago)).replace(hour=utc_hour, minute=0, second=0, microsecond=0)
        if start_at + timedelta(minutes=mins) >= now - timedelta(minutes=15):
            start_at = now - timedelta(minutes=mins + 45)
        _record_completed_session(
            data,
            customer=cust,
            machine=machine,
            started_at=start_at,
            minutes=mins,
            opened_by=op_by,
            closed_by=cl_by,
        )

    # Open 6 live sessions across specialty rooms (leaves ALL 10 Esport 5v5 seats PC37..PC46 100% AVAILABLE for full-room buyout!)
    extra_live = (
        ("hoangminhtuan", "PC22", 64, staff1),
        ("leducanh", "PC24", 41, staff2),
        ("nguyenkhanhlinh", "PC14", 82, staff1),
        ("phamanhquan", "PC30", 53, staff2),
        ("vuquynhtrang", "PC34", 29, staff1),
        ("caovietbach", "PC29", 76, mgr1),
    )
    for uname, mcode, mins_ago, op_by in extra_live:
        machine = all_s1.get(mcode)
        cust = new_customers.get(uname)
        if machine is not None and cust is not None and machine.status == MachineStatus.AVAILABLE:
            _open_active_session(
                data,
                customer=cust,
                machine=machine,
                started_at=now - timedelta(minutes=mins_ago),
                opened_by=op_by,
            )


def _seed_store_two_branch(
    data: Any,
    mgmt_repo: Any,
    now: datetime,
    new_customers: dict[str, Customer],
) -> None:
    if 2 not in data.stores:
        return
    if any(m.store_id == 2 for m in data.machines.values()):
        return

    # Add 2 branch staff for Store 2 (CyberHub Hà Đông)
    for full_name, username, role in (
        ("Lê Quang Minh", "quanly02", Role.MANAGER),
        ("Nguyễn Thị Lan", "nhanvien03", Role.STAFF),
    ):
        eid = data.next_id("employee")
        emp = Employee(
            id=eid,
            code=data.make_code("employee", eid),
            full_name=full_name,
            store_id=2,
            username=username,
            role=role,
            status=EmployeeStatus.ACTIVE,
        )
        data.employees[eid] = emp
        data.employee_passwords[username] = DEMO_PASSWORD
        mgmt_repo.employee_profiles[eid] = {
            "id": eid,
            "employee_id": eid,
            "code": emp.code,
            "home_store_id": 2,
            "full_name": full_name,
            "employment_status": "ACTIVE",
        }
        mgmt_repo._profile_seq = max(mgmt_repo._profile_seq, eid)

    # Seed 24 flagship machines across all specialty tiers on Store 2 (`HD01`..`HD24`)
    room_plan: tuple[tuple[str, str, str, int], ...] = (
        ("HD01", "Hà Đông Standard · #01", "STANDARD", 10_000),
        ("HD02", "Hà Đông Standard · #02", "STANDARD", 10_000),
        ("HD03", "Hà Đông Standard · #03", "STANDARD", 10_000),
        ("HD04", "Hà Đông Standard · #04", "STANDARD", 10_000),
        ("HD05", "Hà Đông FPS Pro 240Hz · #05", "STANDARD", 14_000),
        ("HD06", "Hà Đông FPS Pro 240Hz · #06", "STANDARD", 14_000),
        ("HD07", "Hà Đông FPS Pro 240Hz · #07", "STANDARD", 14_000),
        ("HD08", "Hà Đông FPS Pro 240Hz · #08", "STANDARD", 14_000),
        ("HD09", "Hà Đông VIP Suite · #09", "VIP", 20_000),
        ("HD10", "Hà Đông VIP Suite · #10", "VIP", 20_000),
        ("HD11", "Hà Đông VIP Suite · #11", "VIP", 20_000),
        ("HD12", "Hà Đông VIP Suite · #12", "VIP", 20_000),
        ("HD13", "Hà Đông VIP OLED 5070 · #13", "VIP", 22_000),
        ("HD14", "Hà Đông VIP OLED 5070 · #14", "VIP", 22_000),
        ("HD15", "Hà Đông VIP Scrim 360Hz · #15", "VIP", 24_000),
        ("HD16", "Hà Đông VIP Scrim 360Hz · #16", "VIP", 24_000),
        ("HD17", "Hà Đông Couple Pod · #17", "COUPLE", 25_000),
        ("HD18", "Hà Đông Couple Pod · #18", "COUPLE", 25_000),
        ("HD19", "Hà Đông Couple 4K Cinema · #19", "COUPLE", 28_000),
        ("HD20", "Hà Đông Couple 4K Cinema · #20", "COUPLE", 28_000),
        ("HD21", "Hà Đông Esport 5v5 · #21", "SUPER_VIP", 40_000),
        ("HD22", "Hà Đông Esport 5v5 · #22", "SUPER_VIP", 40_000),
        ("HD23", "Hà Đông Esport 5v5 · #23", "SUPER_VIP", 40_000),
        ("HD24", "Hà Đông Esport 5v5 · #24", "SUPER_VIP", 40_000),
        ("HD25", "Hà Đông Esport 5v5 · #25", "SUPER_VIP", 40_000),
        ("HD26", "Hà Đông Esport 5v5 · #26", "SUPER_VIP", 40_000),
        ("HD27", "Hà Đông Esport 5v5 · #27", "SUPER_VIP", 40_000),
        ("HD28", "Hà Đông Esport 5v5 · #28", "SUPER_VIP", 40_000),
        ("HD29", "Hà Đông Esport 5v5 · #29", "SUPER_VIP", 40_000),
        ("HD30", "Hà Đông Esport 5v5 · #30", "SUPER_VIP", 40_000),
        ("HD31", "Hà Đông Streamer 5090 · #31", "SUPER_VIP", 55_000),
        ("HD32", "Hà Đông Streamer 5090 · #32", "SUPER_VIP", 55_000),
    )
    hd_machines: dict[str, Machine] = {}
    for code, name, room, rate in room_plan:
        mid = data.next_id("machine")
        m = Machine(
            id=mid,
            code=code,
            store_id=2,
            name=name,
            status=MachineStatus.AVAILABLE,
            hourly_rate=rate,
            is_active=True,
            updated_at=now - timedelta(days=10),
        )
        data.machines[mid] = m
        mgmt_repo.room_types[mid] = room
        hd_machines[code] = m

    hd_machines["HD04"].set_maintenance(True)
    staff_hd = next((e.id for e in data.employees.values() if e.username == "nhanvien03"), 1)
    if "tranhunganh" in new_customers:
        _record_completed_session(
            data,
            customer=new_customers["tranhunganh"],
            machine=hd_machines["HD10"],
            started_at=now - timedelta(days=2, hours=5),
            minutes=180,
            opened_by=staff_hd,
            closed_by=staff_hd,
        )
    if "phamgiahuy" in new_customers:
        _record_completed_session(
            data,
            customer=new_customers["phamgiahuy"],
            machine=hd_machines["HD05"],
            started_at=now - timedelta(days=1, hours=4),
            minutes=120,
            opened_by=staff_hd,
            closed_by=staff_hd,
        )


def _seed_topup_promotions(data: Any, now: datetime) -> None:
    existing_codes = {p.code for p in data.promotions.values()}
    promos = (
        ("NAP100K", "Nạp 100K tặng ngay 10%", None, 100_000, 10, "BRONZE", 0),
        ("NAP300K", "Nạp 300K tặng 15% giờ chơi", None, 300_000, 15, "BRONZE", 0),
        ("VIP500K", "Đặc quyền Hội viên Bạc+ tặng 25%", None, 500_000, 25, "SILVER", 100),
    )
    for code, name, store_id, min_amt, pct, min_tier, min_pts in promos:
        if code in existing_codes:
            continue
        pid = data.next_id("promotion")
        data.promotions[pid] = Promotion(
            id=pid,
            code=code,
            name=name,
            store_id=store_id,
            minimum_amount=min_amt,
            bonus_percent=pct,
            starts_at=now - timedelta(days=7),
            ends_at=now + timedelta(days=90),
            is_active=True,
            minimum_tier=min_tier,
            minimum_points=min_pts,
            target_customer_id=None,
        )


def _seed_pos_orders_and_reversal(
    services: Any,
    data: Any,
    now: datetime,
    new_customers: dict[str, Customer],
) -> None:
    menu_svc = getattr(services, "menu", None)
    menu_repo = getattr(menu_svc, "_repo", None)
    if menu_repo is None or menu_repo.orders:
        return

    store_id = 1
    items_by_name = {i.name: i for i in menu_repo.items.values() if i.store_id == store_id}
    if not items_by_name:
        return

    def pick_item(*preferred: str):
        for name in preferred:
            if name in items_by_name:
                return items_by_name[name]
        return next(iter(items_by_name.values()))

    coca = pick_item("Coca", "Sting")
    sting = pick_item("Sting", "Coca")
    tra_dao = pick_item("Trà đào", "Trà chanh")
    matcha = pick_item("Matcha đá xay", "Trà đào")
    com_bo = pick_item("Cơm chiên bò", "Cơm chiên trứng")
    com_trung = pick_item("Cơm chiên trứng", "Cơm chiên bò")
    khoai = pick_item("Khoai tây chiên", "Nui xào bò")
    nui = pick_item("Nui xào bò", "Cơm chiên bò")

    staff1 = next((e.id for e in data.employees.values() if e.username == "nhanvien01"), 2)
    bep1 = next((e.id for e in data.employees.values() if e.username == "bep01"), 4)
    machines_by_code = {m.code: m for m in data.machines.values() if m.store_id == store_id}

    def latest_session(customer_id: int, machine_id: int) -> int | None:
        matches = [
            s
            for s in data.sessions.values()
            if s.customer_id == customer_id and s.machine_id == machine_id
        ]
        if not matches:
            return None
        matches.sort(key=lambda s: s.started_at, reverse=True)
        return matches[0].id

    # Lively KDS board: 3 NEW, 3 PREPARING, 2 SERVED (ready for CASH or VietQR!), 8 PAID, 1 CANCELLED
    samples = (
        ("vuminhduc", "PC19", MenuOrderStatus.NEW, now - timedelta(minutes=3), "Ít cay, thêm trứng lòng đào", ((com_bo, 1), (sting, 1))),
        ("caovietbach", "PC29", MenuOrderStatus.NEW, now - timedelta(minutes=4), "Giao lên phòng VIP Scrim 360Hz · PC29", ((com_bo, 2), (sting, 2))),
        ("nguyenthao", "PC10", MenuOrderStatus.NEW, now - timedelta(minutes=6), "Ít đá, thêm nhiều đào", ((tra_dao, 2), (khoai, 1))),
        ("vuquynhtrang", "PC34", MenuOrderStatus.PREPARING, now - timedelta(minutes=8), "Cabin Couple 4K #34 — mang 2 ống hút", ((matcha, 2), (khoai, 1))),
        ("dangquanghuy", "PC17", MenuOrderStatus.PREPARING, now - timedelta(minutes=11), "Mang 2 bộ đũa muỗng", ((com_trung, 2), (coca, 2))),
        ("buikhanhtrang", "PC12", MenuOrderStatus.PREPARING, now - timedelta(minutes=14), "Ít ngọt", ((matcha, 1), (khoai, 1))),
        ("dothimailinh", "PC06", MenuOrderStatus.SERVED, now - timedelta(minutes=9), "Khách trả VietQR tại máy", ((sting, 1), (khoai, 1))),
        ("vuminhduc", "PC19", MenuOrderStatus.SERVED, now - timedelta(minutes=18), "", ((nui, 1), (coca, 2))),
        ("vuminhduc", "PC19", MenuOrderStatus.PAID, now - timedelta(hours=3), "", ((com_bo, 2), (tra_dao, 2))),
        ("nguyenthao", "PC10", MenuOrderStatus.PAID, now - timedelta(days=1, hours=2), "", ((matcha, 2), (khoai, 1))),
        ("dangquanghuy", "PC17", MenuOrderStatus.PAID, now - timedelta(days=2, hours=3), "", ((nui, 2), (coca, 2))),
        ("tranhunganh", "PC20", MenuOrderStatus.PAID, now - timedelta(days=3, hours=1), "", ((com_bo, 1), (sting, 2))),
        ("buikhanhtrang", "PC12", MenuOrderStatus.PAID, now - timedelta(days=4, hours=4), "", ((tra_dao, 2), (com_trung, 1))),
        ("vuminhduc", "PC19", MenuOrderStatus.PAID, now - timedelta(days=5, hours=2), "", ((com_bo, 2), (coca, 3))),
        ("nguyenthao", "PC11", MenuOrderStatus.PAID, now - timedelta(days=6, hours=3), "", ((nui, 1), (matcha, 2))),
        ("tranhunganh", "PC19", MenuOrderStatus.PAID, now - timedelta(days=8, hours=2), "", ((com_trung, 2), (sting, 2))),
        ("phamgiahuy", "PC07", MenuOrderStatus.CANCELLED, now - timedelta(days=2, hours=5), "Khách đổi sang combo khác", ((sting, 1),)),
    )

    paid_order_ids: list[int] = []
    for idx, (uname, mcode, st, at, note, line_specs) in enumerate(samples):
        cust = new_customers.get(uname)
        machine = machines_by_code.get(mcode)
        if cust is None or machine is None:
            continue
        sess_id = latest_session(cust.id, machine.id)
        if sess_id is None:
            continue
        lines = tuple(MenuOrderLine(it.id, it.name, it.price, qty) for it, qty in line_specs)
        oid = menu_repo.insert_order(
            None,
            code=f"POS-{menu_repo._ids['order'] + 1:04d}",
            store_id=store_id,
            account_id=cust.account.id,
            session_id=sess_id,
            machine_id=machine.id,
            note=note,
            lines=lines,
        )
        menu_repo.orders[oid] = replace(menu_repo.orders[oid], created_at=at - timedelta(minutes=6))
        if st == MenuOrderStatus.PREPARING:
            menu_repo.finish_order(None, oid, st, bep1)
        elif st == MenuOrderStatus.SERVED:
            menu_repo.finish_order(None, oid, st, bep1)
        elif st == MenuOrderStatus.CANCELLED:
            menu_repo.finish_order(None, oid, st, staff1)
        elif st == MenuOrderStatus.PAID:
            menu_repo.finish_order(None, oid, MenuOrderStatus.SERVED, bep1)
            pay_method = MenuPaymentMethod.TRANSFER if idx % 2 == 0 else MenuPaymentMethod.CASH
            menu_repo.pay_order(None, oid, pay_method, staff1, at)
            paid_order_ids.append(oid)

    # Seed 1 PENDING POS Reversal request (so Manager can test Maker-Checker reversal right away)
    if paid_order_ids:
        target_order = menu_repo.orders[paid_order_ids[-1]]
        menu_repo.request_reversal(
            None,
            target_order,
            staff1,
            "Khách phản ánh món ra nguội, đề xuất hoàn tiền đơn POS",
            "WASTE",
        )


def _seed_invoice_refunds(
    services: Any,
    data: Any,
    now: datetime,
    new_customers: dict[str, Customer],
) -> None:
    refunds_svc = getattr(services, "refunds", None)
    refund_repo = getattr(refunds_svc, "_refunds", None)
    if refund_repo is None or not hasattr(refund_repo, "_records") or refund_repo._records:
        return

    staff1 = next((e.id for e in data.employees.values() if e.username == "nhanvien01"), 2)
    mgr1 = next((e.id for e in data.employees.values() if e.username == "quanly01"), 1)

    target_cids = {c.id for c in new_customers.values()}
    candidates = [
        inv
        for inv in sorted(data.invoices.values(), key=lambda i: i.id, reverse=True)
        if inv.store_id == 1 and inv.customer_id in target_cids and inv.status == InvoiceStatus.PAID
    ]
    # Pick older seeded invoices (never the newest PAID invoice, so interactive & automated tests
    # picking `invoices[0]` always have a fresh PAID invoice available for refund testing).
    if len(candidates) < 4:
        return

    inv_pending = candidates[-1]
    rid1 = refund_repo.create(
        None,
        code="RF-DEMO-0001",
        invoice_id=inv_pending.id,
        store_id=inv_pending.store_id,
        customer_id=inv_pending.customer_id,
        amount=min(30_000, inv_pending.total_amount),
        refund_method=RefundMethod.WALLET,
        reason="Máy bị mất mạng 25 phút trong phiên, đề xuất hoàn bù tiền giờ vào ví",
        requested_by=staff1,
        requested_at=now - timedelta(minutes=35),
    )
    assert rid1 > 0

    inv_done = candidates[-2]
    done_amount = min(20_000, inv_done.total_amount)
    rid2 = refund_repo.create(
        None,
        code="RF-DEMO-0002",
        invoice_id=inv_done.id,
        store_id=inv_done.store_id,
        customer_id=inv_done.customer_id,
        amount=done_amount,
        refund_method=RefundMethod.WALLET,
        reason="Hoàn chênh lệch gói combo giờ chơi cuối tuần",
        requested_by=staff1,
        requested_at=now - timedelta(days=1, hours=2),
    )
    cust_done = data.get_customer(inv_done.customer_id)
    cust_done.account.credit(done_amount)
    inv_done.void()
    refund_tx_id = _add_tx(
        data,
        customer=cust_done,
        employee_id=mgr1,
        store_id=inv_done.store_id,
        tx_type=TransactionType.INVOICE_REFUND,
        amount=done_amount,
        method=PaymentMethod.ACCOUNT_BALANCE,
        at=now - timedelta(days=1, hours=1),
        session_id=inv_done.session_id,
    )
    refund_repo.decide(
        None,
        refund_id=rid2,
        status=RefundStatus.APPROVED,
        decided_by=mgr1,
        decided_at=now - timedelta(days=1, hours=1),
        decision_note="Đã đối chiếu camera và lịch sử phiên — đồng ý hoàn vào ví.",
        refund_transaction_id=refund_tx_id,
    )


def _seed_backoffice_extras(
    services: Any,
    data: Any,
    mgmt_repo: Any,
    now: datetime,
) -> None:
    staff1 = next((e.id for e in data.employees.values() if e.username == "nhanvien01"), 2)
    staff2 = next((e.id for e in data.employees.values() if e.username == "nhanvien02"), 3)
    inv_emp = next((e.id for e in data.employees.values() if e.username == "thukho01"), 5)

    # 1. Enrich ALL existing demo employee HR profiles + add 2 detailed unassigned HR candidates
    rich_existing_meta: dict[str, dict[str, Any]] = {
        "quanly01": {
            "phone": "0912345601",
            "email": "quan.tm@cyberhub.vn",
            "national_id": "001095001234",
            "date_of_birth": "1995-04-12",
            "gender": "MALE",
            "job_title": "Quản lý Cơ sở Cầu Giấy",
            "recommended_role": "MANAGER",
            "employment_type": "FULL_TIME",
            "primary_shift": "MORNING",
            "hire_date": "2024-03-01",
            "address": "Ngõ 165 Xuân Thủy, Cầu Giấy, Hà Nội",
            "emergency_contact_name": "Trần Thị Mai (Vợ)",
            "emergency_contact_phone": "0912345699",
            "hr_notes": "Phụ trách vận hành tổng thể & phê duyệt đối soát ca CS1.",
        },
        "nhanvien01": {
            "phone": "0912345602",
            "email": "ha.nt@cyberhub.vn",
            "national_id": "001301004567",
            "date_of_birth": "2001-08-22",
            "gender": "FEMALE",
            "job_title": "Thu ngân Quầy chính",
            "recommended_role": "STAFF",
            "employment_type": "FULL_TIME",
            "primary_shift": "MORNING",
            "hire_date": "2024-09-15",
            "address": "28 Dịch Vọng Hậu, Cầu Giấy, Hà Nội",
            "emergency_contact_name": "Nguyễn Văn Hùng (Bố)",
            "emergency_contact_phone": "0983112233",
            "hr_notes": "Nhân viên kỳ cựu, hướng dẫn thu ngân mới.",
        },
        "nhanvien02": {
            "phone": "0912345603",
            "email": "long.pd@cyberhub.vn",
            "national_id": "001202007891",
            "date_of_birth": "2002-11-05",
            "gender": "MALE",
            "job_title": "Thu ngân & Kỹ thuật phòng máy",
            "recommended_role": "STAFF",
            "employment_type": "FULL_TIME",
            "primary_shift": "NIGHT",
            "hire_date": "2025-01-10",
            "address": "112 Hồ Tùng Mậu, Nam Từ Liêm, Hà Nội",
            "emergency_contact_name": "Phạm Thị Hoa (Mẹ)",
            "emergency_contact_phone": "0977445566",
            "hr_notes": "Phụ trách ca đêm + xử lý sự cố màn hình, chuột, tai nghe.",
        },
        "bep01": {
            "phone": "0912345604",
            "email": "bep.cs1@cyberhub.vn",
            "national_id": "001200003321",
            "date_of_birth": "2000-02-19",
            "gender": "MALE",
            "job_title": "Đầu bếp & Pha chế KDS",
            "recommended_role": "KITCHEN",
            "employment_type": "FULL_TIME",
            "primary_shift": "AFTERNOON",
            "hire_date": "2024-11-01",
            "address": "45 Trần Quốc Hoàn, Cầu Giấy, Hà Nội",
            "emergency_contact_name": "Lê Thị Lan (Chị gái)",
            "emergency_contact_phone": "0966554433",
            "hr_notes": "Có chứng chỉ vệ sinh an toàn thực phẩm hạng B.",
        },
        "thukho01": {
            "phone": "0912345605",
            "email": "kho.cs1@cyberhub.vn",
            "national_id": "001098006612",
            "date_of_birth": "1998-06-30",
            "gender": "FEMALE",
            "job_title": "Thủ kho & Mua hàng F&B",
            "recommended_role": "INVENTORY",
            "employment_type": "FULL_TIME",
            "primary_shift": "MORNING",
            "hire_date": "2024-07-01",
            "address": "19 Trung Kính, Cầu Giấy, Hà Nội",
            "emergency_contact_name": "Vũ Quang Thắng (Chồng)",
            "emergency_contact_phone": "0904223344",
            "hr_notes": "Quản lý định mức BOM nguyên liệu & đối chiếu nhà cung cấp.",
        },
        "admin01": {
            "phone": "0912345606",
            "email": "iam-admin@cyberhub.vn",
            "national_id": "001094009900",
            "date_of_birth": "1994-01-15",
            "gender": "MALE",
            "job_title": "Quản trị Hệ thống & IAM",
            "recommended_role": "ADMIN",
            "employment_type": "FULL_TIME",
            "primary_shift": "MORNING",
            "hire_date": "2024-01-01",
            "address": "Tòa nhà Keangnam, Nam Từ Liêm, Hà Nội",
            "emergency_contact_name": "Hotline IT CyberHub",
            "emergency_contact_phone": "0901888999",
            "hr_notes": "Tài khoản tách quyền bảo mật IAM toàn chuỗi.",
        },
        "giamdoc01": {
            "phone": "0912345607",
            "email": "director@cyberhub.vn",
            "national_id": "001090001122",
            "date_of_birth": "1990-09-09",
            "gender": "MALE",
            "job_title": "Giám đốc Điều hành Chuỗi",
            "recommended_role": "DIRECTOR",
            "employment_type": "FULL_TIME",
            "primary_shift": "MORNING",
            "hire_date": "2023-10-01",
            "address": "KĐT Vinhomes Skylake, Nam Từ Liêm, Hà Nội",
            "emergency_contact_name": "Ban Điều hành CyberHub",
            "emergency_contact_phone": "0901888888",
            "hr_notes": "Phê duyệt chiến lược chi nhánh, chính sách giá & nhân sự cấp cao.",
        },
        "quanly02": {
            "phone": "0912345608",
            "email": "minh.lq@cyberhub.vn",
            "national_id": "001096005544",
            "date_of_birth": "1996-05-18",
            "gender": "MALE",
            "job_title": "Quản lý Cơ sở Hà Đông",
            "recommended_role": "MANAGER",
            "employment_type": "FULL_TIME",
            "primary_shift": "ROTATING",
            "hire_date": "2025-02-01",
            "address": "88 Quang Trung, Hà Đông, Hà Nội",
            "emergency_contact_name": "Lê Quang Vinh (Anh trai)",
            "emergency_contact_phone": "0915667788",
            "hr_notes": "Quản lý vận hành chi nhánh Hà Đông.",
        },
        "nhanvien03": {
            "phone": "0912345609",
            "email": "lan.nt@cyberhub.vn",
            "national_id": "001303008877",
            "date_of_birth": "2003-03-27",
            "gender": "FEMALE",
            "job_title": "Thu ngân Quầy Hà Đông",
            "recommended_role": "STAFF",
            "employment_type": "PART_TIME",
            "primary_shift": "AFTERNOON",
            "hire_date": "2025-05-10",
            "address": "14 Mỗ Lao, Hà Đông, Hà Nội",
            "emergency_contact_name": "Nguyễn Văn Đức (Bố)",
            "emergency_contact_phone": "0988332211",
            "hr_notes": "Sinh viên ĐH Kiến Trúc làm part-time ca chiều.",
        },
    }
    emp_by_id = {e.id: e for e in data.employees.values()}
    for pid, prof in mgmt_repo.employee_profiles.items():
        emp_ref = emp_by_id.get(prof.get("employee_id"))
        if emp_ref and emp_ref.username in rich_existing_meta:
            seeded = dict(rich_existing_meta[emp_ref.username])
            if seeded.get("national_id"):
                seeded["national_id"] = encrypt_pii(seeded["national_id"])
            prof.update(seeded)

    existing_names = {p["full_name"] for p in mgmt_repo.employee_profiles.values()}
    unassigned_candidates = (
        (
            "Nguyễn Hoàng Nam",
            1,
            {
                "phone": "0987654310",
                "email": "hoangnam.cyber@gmail.com",
                "national_id": "001204008910",
                "date_of_birth": "2004-07-14",
                "gender": "MALE",
                "job_title": "Nhân viên Bếp & Pha chế KDS",
                "recommended_role": "KITCHEN",
                "employment_type": "PART_TIME",
                "primary_shift": "NIGHT",
                "hire_date": now.date().isoformat(),
                "address": "Ngõ 79 Cầu Giấy, Hà Nội",
                "emergency_contact_name": "Nguyễn Thị Hạnh (Mẹ)",
                "emergency_contact_phone": "0918223344",
                "hr_notes": "Đã hoàn tất phỏng vấn & test pha chế, chờ ADMIN cấp tài khoản KDS.",
            },
        ),
        (
            "Lê Minh Anh",
            2 if 2 in data.stores else 1,
            {
                "phone": "0987654311",
                "email": "leminhanh.work@gmail.com",
                "national_id": "001303009112",
                "date_of_birth": "2003-10-25",
                "gender": "FEMALE",
                "job_title": "Thu ngân Quầy dịch vụ",
                "recommended_role": "STAFF",
                "employment_type": "PROBATION",
                "primary_shift": "AFTERNOON",
                "hire_date": now.date().isoformat(),
                "address": "KĐT Văn Quán, Hà Đông, Hà Nội",
                "emergency_contact_name": "Lê Văn Tuấn (Bố)",
                "emergency_contact_phone": "0919556677",
                "hr_notes": "Thử việc 30 ngày ca chiều tại CS Hà Đông, đã nộp bản sao CCCD.",
            },
        ),
    )
    for hr_name, store_id, meta in unassigned_candidates:
        if hr_name not in existing_names:
            mgmt_repo._profile_seq += 1
            pid = mgmt_repo._profile_seq
            seeded_meta = dict(meta)
            if seeded_meta.get("national_id"):
                seeded_meta["national_id"] = encrypt_pii(seeded_meta["national_id"])
            mgmt_repo.employee_profiles[pid] = {
                "id": pid,
                "employee_id": None,
                "code": f"NV{pid:03d}",
                "home_store_id": store_id,
                "full_name": hr_name,
                "employment_status": "ACTIVE",
                **seeded_meta,
            }

    # 2. Add 1 CLOSED / PENDING_REVIEW shift for nhanvien02 (keeps nhanvien01 free for open_shift test!)
    shift_svc = getattr(services, "shifts", None)
    shift_repo = getattr(shift_svc, "_repo", None)
    if shift_repo is not None and hasattr(shift_repo, "_shifts") and len(shift_repo._shifts) <= 1:
        sid = shift_repo.open_shift(
            None, code="SHIFT-DEMO-002", store_id=1, employee_id=staff2, opening_cash=400_000
        )
        shift_repo._shifts[sid]["opened_at"] = now - timedelta(days=1, hours=10)
        shift_repo.add_entry(
            None,
            shift_id=sid,
            store_id=1,
            employee_id=staff2,
            kind="RECEIPT",
            payment_method="CASH",
            amount=680_000,
            source_type="TOP_UP",
            source_id="DEMO-HIST-1",
            note="Thu nạp ví tiền mặt ca chiều hôm qua",
        )
        shift_repo.add_entry(
            None,
            shift_id=sid,
            store_id=1,
            employee_id=staff2,
            kind="RECEIPT",
            payment_method="TRANSFER",
            amount=950_000,
            source_type="TOP_UP",
            source_id="DEMO-HIST-2",
            note="Thu chuyển khoản VietQR ca chiều hôm qua",
        )
        shift_repo.add_entry(
            None,
            shift_id=sid,
            store_id=1,
            employee_id=staff2,
            kind="EXPENSE",
            payment_method="CASH",
            amount=120_000,
            source_type="MANUAL",
            source_id="DEMO-HIST-3",
            note="Chi mua cốc nhựa và ống hút quầy bar",
        )
        shift_repo.submit_close(
            None,
            sid,
            expected_cash=960_000,
            counted_cash=955_000,
            variance=-5_000,
            requires_review=True,
        )

    # 3. Add low-stock ingredients + 1 pending stock count for Inventory role testing
    menu_repo = getattr(getattr(services, "menu", None), "_repo", None)
    inv_repo = getattr(menu_repo, "inventory_repo", None) if menu_repo is not None else None
    if inv_repo is not None and hasattr(inv_repo, "ingredients"):
        existing_ings = {i["name"] for i in inv_repo.ingredients.values()}
        if "Trà đào túi lọc" not in existing_ings:
            low_id = inv_repo.create_ingredient(
                None,
                store_id=1,
                code=f"DEMO-ING-{inv_repo._ids['ingredient'] + 1:02d}",
                name="Trà đào túi lọc",
                unit="each",
                reorder_point=30,
            )
            inv_repo.receive(
                None,
                ingredient=inv_repo.get_ingredient(None, low_id),
                quantity=12,
                reference_code="INIT-LOW-01",
                note="Tồn đầu kỳ (dưới mức cảnh báo 30 gói)",
                employee_id=inv_emp,
                idempotency_key="demo-low-01",
            )
            inv_repo.propose_count(
                None,
                ingredient=inv_repo.get_ingredient(None, low_id),
                counted_on_hand=10,
                reason="Kiểm kê cuối ca phát hiện thiếu 2 gói do pha hỏng",
                employee_id=inv_emp,
                request_id="demo-cnt-01",
            )
        if "Phô mai bột lắc" not in existing_ings:
            low_id2 = inv_repo.create_ingredient(
                None,
                store_id=1,
                code=f"DEMO-ING-{inv_repo._ids['ingredient'] + 1:02d}",
                name="Phô mai bột lắc",
                unit="g",
                reorder_point=500,
            )
            inv_repo.receive(
                None,
                ingredient=inv_repo.get_ingredient(None, low_id2),
                quantity=180,
                reference_code="INIT-LOW-02",
                note="Tồn còn thấp — cần đặt hàng NCC",
                employee_id=inv_emp,
                idempotency_key="demo-low-02",
            )

    # 4. Add 2 extra maintenance incidents (CRITICAL REPORTED + RESOLVED)
    maint_repo = getattr(getattr(services, "maintenance", None), "_repo", None)
    if maint_repo is not None and hasattr(maint_repo, "_incidents") and len(maint_repo._incidents) <= 2:
        pc08 = next((m for m in data.machines.values() if m.code == "PC08"), None)
        pc15 = next((m for m in data.machines.values() if m.code == "PC15"), None)
        if pc08 is not None:
            maint_repo.create(
                None,
                code="INC-DEMO-003",
                store_id=1,
                machine_id=pc08.id,
                employee_id=staff1,
                severity="CRITICAL",
                title="Màn hình 240Hz chớp tắt cổng DisplayPort",
                description="Màn hình bị mất tín hiệu sau 10 phút chơi Valorant, nghi lỏng dây DP hoặc nguồn.",
            )
        if pc15 is not None:
            inc4 = maint_repo.create(
                None,
                code="INC-DEMO-004",
                store_id=1,
                machine_id=pc15.id,
                employee_id=staff2,
                severity="MEDIUM",
                title="Chuột Gaming double-click nút trái",
                description="Khách báo chuột bị click đúp khi ngắm bắn FPS.",
            )
            maint_repo.transition(
                None,
                maint_repo.get_incident(None, inc4),
                target="VERIFIED",
                employee_id=staff1,
                assigned_to=staff1,
                note="Đã thay switch Omron mới và nghiệm thu ổn định.",
                resolution="Thay switch chuột trái Omron 20M và vệ sinh mắt đọc.",
                labor_cost=50_000,
                parts=[{"name": "Switch Omron 20M", "quantity": 1, "unit_cost": 35_000}],
            )

    # 5. Seed realistic security audit trail so the Audit Log Viewer is immediately informative
    if hasattr(mgmt_repo, "audit_timestamps") and not data.management_audit:
        by_user = {e.username: e.id for e in data.employees.values()}
        seed_audits = (
            (by_user.get("giamdoc01", 1), 1, "VIETQR_BANK_ACCOUNT_UPDATE", 1, 18),
            (by_user.get("admin01", 1), 1, "EMPLOYEE_SAVE", by_user.get("nhanvien02", 2), 12),
            (by_user.get("quanly01", 1), 1, "INVOICE_EXPORT_CSV", 1, 6),
            (by_user.get("nhanvien01", 1), 1, "CUSTOMER_PHONE_REVEAL", 1, 3),
            (by_user.get("nhanvien01", 1), 1, "EMPLOYEE_SELF_PROFILE_UPDATE", by_user.get("nhanvien01", 1), 1),
        )
        for emp_id, st_id, action, ent_id, hrs_ago in seed_audits:
            data.management_audit.append((emp_id, st_id, action, ent_id))
            mgmt_repo.audit_timestamps.append(now - timedelta(hours=hrs_ago))


def _seed_game_leaderboard_and_vouchers(
    services: Any,
    data: Any,
    now: datetime,
    new_customers: dict[str, Customer],
) -> None:
    games_svc = getattr(services, "games", None)
    game_repo = getattr(games_svc, "_repo", None)
    if game_repo is not None and hasattr(game_repo, "sessions") and not game_repo.sessions:
        # Keep nguyenvanan (0 coins) and hoangvanem (3 spins left) untouched for tests!
        tier_draws = (
            ("vuminhduc", [(100, "100 xu", 5, 48), (100, "100 xu", 5, 26), (50, "50 xu", 4, 8), (50, "50 xu", 4, 2)]),
            ("nguyenthao", [(100, "100 xu", 5, 40), (50, "50 xu", 4, 18), (50, "50 xu", 4, 6)]),
            ("tranhunganh", [(100, "100 xu", 5, 52), (50, "50 xu", 4, 15), (20, "20 xu", 3, 4)]),
            ("dangquanghuy", [(50, "50 xu", 4, 36), (50, "50 xu", 4, 12), (20, "20 xu", 3, 5)]),
            ("buikhanhtrang", [(50, "50 xu", 4, 30), (20, "20 xu", 3, 14), (20, "20 xu", 3, 3)]),
            ("lethibinh", [(50, "50 xu", 4, 42), (20, "20 xu", 3, 11)]),
            ("phamgiahuy", [(20, "20 xu", 3, 24), (20, "20 xu", 3, 7)]),
            ("dothimailinh", [(20, "20 xu", 3, 19), (10, "10 xu", 2, 5)]),
        )
        by_uname = {c.account.username: c.account.id for c in data.customers.values()}
        for uname, draws in tier_draws:
            aid = by_uname.get(uname)
            if aid is None:
                continue
            total = 0
            for coins, label, prize_idx, hrs in draws:
                game_repo.insert_session(
                    None,
                    account_id=aid,
                    game_id=game_repo.game.id,
                    prize_index=prize_idx,
                    prize_label=label,
                    coins=coins,
                    created_at=now - timedelta(hours=hrs),
                )
                total += coins
            game_repo.set_balance(None, aid, total)

    # Give active vouchers to new customers so Counter Voucher Redemption & Customer Portal are rich
    voucher_repo = getattr(getattr(services, "vouchers", None), "_repo", None)
    if voucher_repo is not None and hasattr(voucher_repo, "catalog"):
        by_code = {c.code: c for c in voucher_repo.catalog.values()}
        for uname, rcode in (
            ("vuminhduc", "GIAM20K"),
            ("vuminhduc", "NUOCFREE"),
            ("nguyenthao", "GIO10K"),
            ("dangquanghuy", "DIEM50"),
            ("hoangvanem", "GIO10K"),
        ):
            cust = new_customers.get(uname) or next(
                (c for c in data.customers.values() if c.account.username == uname), None
            )
            reward = by_code.get(rcode)
            if cust is None or reward is None:
                continue
            voucher_repo.insert_voucher(
                None,
                code=f"CH-{uname[:3].upper()}-{rcode[:4]}",
                catalog=reward,
                account_id=cust.account.id,
                source=VoucherSource.MANUAL,
                source_ref=None,
                issued_by=None,
                issued_at=now - timedelta(days=1),
                expires_at=now + timedelta(days=14),
            )


def _seed_vietqr_history(
    runtime: ApiRuntime,
    data: Any,
    now: datetime,
    new_customers: dict[str, Customer],
) -> None:
    vq = runtime.vietqr
    if not vq.is_demo or vq._intents:
        return

    bank = vq.get_store_account(1)
    if bank is None:
        return

    staff1 = next((e.id for e in data.employees.values() if e.username == "nhanvien01"), 2)
    samples = (
        ("vuminhduc", "VQSEPA01", 500_000, 500_000, "PAID", "WEBHOOK_SEPAY", "FT2633500881", 190),
        ("nguyenthao", "VQPAYO02", 200_000, 200_000, "PAID", "WEBHOOK_PAYOS", "PAYOS26120188", 125),
        ("dangquanghuy", "VQMANU03", 100_000, 100_000, "PAID", "MANUAL_STAFF", None, 75),
        ("phamgiahuy", "VQUNDR04", 200_000, 50_000, "UNDERPAID", None, "FT2633500999", 22),
    )
    for uname, code, expected, received, status, settled_via, ext_tx, mins_ago in samples:
        cust = new_customers.get(uname)
        if cust is None:
            continue
        created = now - timedelta(minutes=mins_ago)
        memo = f"{bank.transfer_prefix} {code}"
        qr_payload, qr_size, qr_path = build_vietqr_svg_data(
            bank_bin=bank.bank_bin,
            account_number=bank.account_number,
            amount=expected,
            transfer_content=memo,
        )
        iid = vq._next_intent_id
        vq._next_intent_id += 1
        rec = PaymentIntentRecord(
            id=iid,
            code=code,
            store_id=1,
            purpose="TOP_UP",
            customer_id=cust.id,
            account_id=cust.account.id,
            customer_name=cust.full_name,
            pos_order_id=None,
            pos_order_code=None,
            created_by_employee_id=staff1,
            expected_amount=expected,
            received_amount=received,
            status=status,
            bank_bin=bank.bank_bin,
            bank_short_name=bank.bank_short_name,
            bank_name=bank.bank_name,
            account_number=bank.account_number,
            account_holder=bank.account_holder,
            transfer_content=memo,
            qr_payload=qr_payload,
            qr_size=qr_size,
            qr_path=qr_path,
            settled_via=settled_via,
            external_tx_id=ext_tx,
            settled_by_employee_id=staff1 if status == "PAID" else None,
            expires_at=created + timedelta(minutes=15),
            paid_at=created + timedelta(seconds=18) if status == "PAID" else None,
            created_at=created,
            updated_at=created + timedelta(seconds=20),
        )
        vq._intents[iid] = rec
        vq._intents_by_code[code] = iid


def _seed_seat_reservations(
    runtime: ApiRuntime, data: Any, now: datetime, new_customers: dict[str, Any]
) -> None:
    if not hasattr(runtime, "reservations") or runtime.reservations is None:
        return
    machines = {m.code: m for m in data.machines.values() if m.store_id == 1}
    samples = (
        ("PC15", "VIP", "RESVIP01", "phamgiahuy", 22_000, 11, "Giữ máy VIP OLED RTX 5070 luyện rank đội tuyển"),
        ("PC18", "COUPLE", "RESCPL02", "tranhunganh", 25_000, 13, "Đặt phòng Couple hẹn trước cuối tuần"),
        ("PC31", "VIP", "RESSCR03", "ngogiadat", 24_000, 14, "Giữ máy VIP Scrim 360Hz tập bắn đội"),
        ("PC47", "SUPER_VIP", "RESSTR04", "doanminhkhue", 55_000, 15, "Phòng Streamer RTX 5090 · Livestream giải VALORANT"),
    )
    for m_code, room_type, res_code, uname, deposit, mins_left, note in samples:
        machine = machines.get(m_code)
        cust = new_customers.get(uname)
        if machine is None or cust is None or machine.status != MachineStatus.AVAILABLE:
            continue
        acc = getattr(cust, "account", None)
        if acc is None:
            continue
        runtime.reservations._seed_memory_record(
            SeatReservationRecord(
                id=0,
                code=res_code,
                store_id=1,
                machine_id=int(machine.id),
                machine_code=str(machine.code),
                machine_name=str(machine.name),
                customer_id=int(cust.id),
                account_id=int(acc.id),
                customer_name=str(cust.full_name),
                room_type=room_type,
                status="CONFIRMED",
                deposit_amount=deposit,
                deposit_method="WALLET",
                payment_intent_id=None,
                hold_minutes=15,
                reserved_for_at=now - timedelta(minutes=15 - mins_left),
                expires_at=now + timedelta(minutes=mins_left),
                checked_in_session_id=None,
                note=note,
                created_by_employee_id=None,
                cancelled_by_employee_id=None,
                cancel_reason=None,
                created_at=now - timedelta(minutes=15 - mins_left),
                updated_at=now - timedelta(minutes=15 - mins_left),
            )
        )

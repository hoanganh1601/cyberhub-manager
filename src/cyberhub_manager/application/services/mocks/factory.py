"""Factory tạo ServiceBundle mock cho UI, gallery và test."""

from __future__ import annotations
from contextlib import contextmanager

from cyberhub_manager.application.services.contracts import ServiceBundle

from cyberhub_manager.application.services.mocks.application_services import (
    MockAuthService,
    MockCustomerService,
    MockMachineService,
    MockReportService,
    MockSessionService,
    MockWalletService,
)
from cyberhub_manager.application.services.mocks.clock import MockClock
from cyberhub_manager.application.services.mocks.demo_data import DEMO_PASSWORD, MockDataStore, MockScenario, seed_empty, seed_success
from cyberhub_manager.application.services.mocks.repositories import (
    MemoryAdRepository,
    MemoryGameRepository,
    MemoryInventoryRepository,
    MemoryMenuRepository,
    MemoryManagementRepository,
    MemoryVoucherRepository,
)


# Demo prices in VND per hour for each PC. Change these values, restart the
# demo server and sign in again to create a workspace with the new rates.
# Real MySQL machine prices are managed separately in Machine management.
DEMO_ROOM_HOURLY_RATES = {
    "STANDARD": 10_000,
    "VIP": 20_000,
    "COUPLE": 25_000,
    "SUPER_VIP": 35_000,
}


def build_mock_services(
    scenario: MockScenario = MockScenario.SUCCESS,
    *,
    clock: MockClock | None = None,
    include_chain_admin: bool = False,
    customer_offers: bool = False,
    pos_samples: bool = False,
) -> ServiceBundle:
    """Tạo một bộ dữ liệu demo mới và các service dùng chung bộ dữ liệu đó.

    Mỗi lần gọi trả bundle độc lập; gọi lại factory để reset dữ liệu.
    Truyền `clock` khi cần điều khiển thời gian từ bên ngoài.
    """

    scenario = MockScenario(scenario)
    if clock is None:
        clock = MockClock()
    data = MockDataStore()
    seed = seed_empty if scenario == MockScenario.EMPTY else seed_success
    seed(data, clock.now())
    from cyberhub_manager.domain.loyalty import invoice_award
    data.invoice_loyalty.update({i.id:invoice_award(i.usage_cost,data.invoice_bonus.get(i.id,0),data.loyalty_settings) for i in data.invoices.values()})
    from cyberhub_manager.application.services.management_service import ManagementService
    from cyberhub_manager.application.services.portal_service import PortalService
    if include_chain_admin:
        from cyberhub_manager.domain.models import Employee, Store
        from cyberhub_manager.domain.enums import EmployeeStatus, Role, StoreStatus
        from cyberhub_manager.infrastructure.security import hash_password
        admin_id = data.next_id("employee")
        data.employees[admin_id] = Employee(admin_id,data.make_code("employee",admin_id),"Quản trị CyberHub",1,"admin01",Role.ADMIN,EmployeeStatus.ACTIVE)
        data.employee_passwords["admin01"] = DEMO_PASSWORD
        director_id = data.next_id("employee")
        data.employees[director_id] = Employee(director_id,data.make_code("employee",director_id),"Giám đốc CyberHub",1,"giamdoc01",Role.DIRECTOR,EmployeeStatus.ACTIVE)
        data.employee_passwords["giamdoc01"] = DEMO_PASSWORD
        store_id = data.next_id("store")
        data.stores[store_id] = Store(store_id,data.make_code("store",store_id),"CyberHub Hà Đông","Hà Đông, Hà Nội",StoreStatus.ACTIVE,clock.now(),clock.now())
        password_hash = hash_password(DEMO_PASSWORD)
        data.customer_password_hashes.update({c.account.id:password_hash for c in data.customers.values()})
        if customer_offers:
            from datetime import timedelta
            from cyberhub_manager.domain.policies import Promotion

            for code, threshold, percent in (("DEMO100", 100000, 10), ("DEMO200", 200000, 20)):
                entity_id = data.next_id("promotion")
                data.promotions[entity_id] = Promotion(
                    entity_id, code, "CyberHub " + str(percent) + "%", None,
                    threshold, percent, clock.now()-timedelta(days=1), clock.now()+timedelta(days=7))
    repo = MemoryManagementRepository(data)
    if customer_offers and data.customers:
        from cyberhub_manager.domain.policies import Promotion
        from datetime import timedelta
        entity_id=data.next_id('promotion')
        data.promotions[entity_id]=Promotion(entity_id,'DEMO-PERSONAL','Ưu đãi thành viên CyberHub',None,300000,25,
            clock.now()-timedelta(days=1),clock.now()+timedelta(days=7),True,'BRONZE',5,1)
    if include_chain_admin:
        # Demo location: eight standard PCs, two four-PC VIP rooms, one
        # two-PC couple room and two private single-PC super-VIP rooms.
        repo.room_types.update({machine.id: (
            "SUPER_VIP" if machine.id in (19, 20) else
            "COUPLE" if machine.id in (17, 18) else
            "VIP" if 9 <= machine.id <= 16 else
            "STANDARD"
        ) for machine in data.machines.values()})
        for machine in data.machines.values():
            machine.update_info(
                machine.name, DEMO_ROOM_HOURLY_RATES[repo.room_types[machine.id]]
            )
    # F&B POS menu catalog and inventory ledger sharing transactional lock with management store.
    from cyberhub_manager.application.services.menu_service import MenuService
    menu_repo = MemoryMenuRepository(data, repo, clock=clock.now)
    menu_repo.seed_demo()
    inventory_repo = MemoryInventoryRepository(menu_repo, clock.now)
    menu_repo.inventory_repo = inventory_repo
    inventory_repo.seed_demo()
    if pos_samples and scenario == MockScenario.SUCCESS:
        menu_repo.seed_pos_orders()
    # Reward catalog and voucher ledger.
    from cyberhub_manager.application.services.voucher_service import VoucherService
    voucher_repo = MemoryVoucherRepository(data, repo, clock=clock.now)
    voucher_repo.seed_demo()
    menu_repo.voucher_repo = voucher_repo
    @contextmanager
    def food_voucher_transaction():
        with menu_repo.transaction() as conn, voucher_repo.transaction():
            yield conn
    vouchers = VoucherService(repo=voucher_repo, management_repo=repo, menu_repo=menu_repo,
                              transaction_factory=food_voucher_transaction, clock=clock.now)
    # Lucky wheel game & coin wallet; shares voucher transaction for atomic coin-to-voucher redemption.
    from cyberhub_manager.application.services.game_service import GameService
    game_repo = MemoryGameRepository(data, voucher_repo)
    # Rewarded advertising; ad events live in game_repo so wheel bonus spins stay consistent.
    from cyberhub_manager.application.services.ad_service import AdService
    ad_repo = MemoryAdRepository(data, game_repo)

    class _MemoryIdentityService:
        def resolve(self, employee_id, auth_version, store_id=None):
            if (
                type(employee_id) is not int
                or employee_id <= 0
                or type(auth_version) is not int
                or auth_version < 0
            ):
                return None
            with repo.lock:
                employee = data.employees.get(employee_id)
                if employee is None:
                    return None
                base = data.to_employee_session(employee)
                target_store = (
                    store_id
                    if type(store_id) is int and store_id > 0
                    else data.operating_stores.get(employee_id, base.store_id)
                )
                from dataclasses import replace as _replace
                from cyberhub_manager.domain.exceptions import PermissionDeniedError

                candidate = _replace(base, store_id=target_store, auth_version=auth_version)
                try:
                    return repo.resolve_actor(candidate)
                except PermissionDeniedError:
                    return None

    from cyberhub_manager.application.services.cash_shift_service import CashShiftService
    from cyberhub_manager.application.services.commercial_service import CommercialService
    from cyberhub_manager.application.services.invoice_refund_service import InvoiceRefundService
    from cyberhub_manager.application.services.maintenance_service import MaintenanceService
    from cyberhub_manager.application.services.mocks.repositories import (
        MemoryCashShiftRepository,
        MemoryCommercialRepository,
        MemoryMaintenanceRepository,
        MemoryOperationalAuthAdapter,
        MemoryProcurementRepository,
    )
    from cyberhub_manager.application.services.procurement_service import ProcurementService

    op_auth = MemoryOperationalAuthAdapter(data, repo)
    shift_repo = MemoryCashShiftRepository(data, repo, clock.now)
    shift_repo.seed_demo()
    shifts_service = CashShiftService(
        repo=shift_repo, auth_repo=op_auth, audit_repo=repo, transaction_factory=repo.transaction
    )
    maint_repo = MemoryMaintenanceRepository(data, repo, clock.now)
    maint_repo.seed_demo()
    maint_service = MaintenanceService(
        repo=maint_repo, auth_repo=op_auth, audit_repo=repo, transaction_factory=repo.transaction
    )
    proc_repo = MemoryProcurementRepository(data, repo, inventory_repo, clock.now)
    proc_repo.seed_demo()
    proc_service = ProcurementService(
        repo=proc_repo, shifts=shifts_service, auth_repo=op_auth, audit_repo=repo, transaction_factory=repo.transaction
    )
    comm_repo = MemoryCommercialRepository(data, repo, clock.now)
    comm_repo.seed_demo()
    comm_service = CommercialService(
        repo=comm_repo, clock=clock.now, auth_repo=op_auth, audit_repo=repo, transaction_factory=repo.transaction
    )

    return ServiceBundle(
        auth=MockAuthService(data, clock, scenario),
        customers=MockCustomerService(data, clock, scenario),
        wallet=MockWalletService(data, clock, scenario),
        machines=MockMachineService(data, clock, scenario),
        sessions=MockSessionService(data, clock, scenario, menu_repo=menu_repo),
        reports=MockReportService(data, clock, scenario),
        identity=_MemoryIdentityService(),
        management=ManagementService(repo=repo,transaction_factory=repo.transaction),
        portal=PortalService(repo=repo,transaction_factory=repo.transaction,clock=clock.now),
        menu=MenuService(repo=menu_repo, management_repo=repo, inventory_repo=inventory_repo,
                         transaction_factory=menu_repo.transaction, clock=clock.now),
        vouchers=vouchers,
        games=GameService(repo=game_repo, management_repo=repo, vouchers=vouchers,
                          transaction_factory=game_repo.transaction, clock=clock.now),
        ads=AdService(repo=ad_repo, game_repo=game_repo, vouchers=vouchers, management_repo=repo,
                      transaction_factory=ad_repo.transaction, clock=clock.now),
        shifts=shifts_service,
        maintenance=maint_service,
        procurement=proc_service,
        commercial=comm_service,
        refunds=InvoiceRefundService(
            memory_data=data,
            memory_mgmt_repo=repo,
            clock=clock.now,
        ),
    )

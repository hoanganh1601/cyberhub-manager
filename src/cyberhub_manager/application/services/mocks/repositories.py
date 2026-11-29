"""Public namespace for in-memory repository adapters.

Each bounded context owns a focused repository adapter module; composition code
imports them through this boundary instead of mixing repositories with service
doubles.
"""

from cyberhub_manager.application.services.mocks.ad import MemoryAdRepository
from cyberhub_manager.application.services.mocks.cash_shift import MemoryCashShiftRepository
from cyberhub_manager.application.services.mocks.commercial import MemoryCommercialRepository
from cyberhub_manager.application.services.mocks.game import MemoryGameRepository
from cyberhub_manager.application.services.mocks.inventory import MemoryInventoryRepository
from cyberhub_manager.application.services.mocks.maintenance import MemoryMaintenanceRepository
from cyberhub_manager.application.services.mocks.management import MemoryManagementRepository
from cyberhub_manager.application.services.mocks.menu import MemoryMenuRepository
from cyberhub_manager.application.services.mocks.operational_auth import MemoryOperationalAuthAdapter
from cyberhub_manager.application.services.mocks.procurement import MemoryProcurementRepository
from cyberhub_manager.application.services.mocks.voucher import MemoryVoucherRepository

__all__ = [
    "MemoryAdRepository",
    "MemoryCashShiftRepository",
    "MemoryCommercialRepository",
    "MemoryGameRepository",
    "MemoryInventoryRepository",
    "MemoryMaintenanceRepository",
    "MemoryManagementRepository",
    "MemoryMenuRepository",
    "MemoryOperationalAuthAdapter",
    "MemoryProcurementRepository",
    "MemoryVoucherRepository",
]

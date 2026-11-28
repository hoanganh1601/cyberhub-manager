"""Mock SessionService: xem trước/mở phiên và xem trước/hoàn tất checkout.

Phí dùng lại công thức của UsageSession (SES-07); số dư tối thiểu đủ 30 phút
(SES-01); số phút ước tính theo SES-04. Mock không mô phỏng locking SQL.
"""

from __future__ import annotations

from datetime import datetime

from cyberhub_manager.domain.dtos import (
    CheckoutPreview,
    CheckoutResult,
    EmployeeSession,
    OpenSessionPreview,
    SessionSegmentSummary,
    SessionSummary,
    TransferMachineResult,
    UnsettledPosOrderSummary,
)
from cyberhub_manager.domain.enums import (
    AccountStatus,
    CustomerStatus,
    InvoiceStatus,
    MachineStatus,
    PaymentMethod,
    SessionStatus,
    TransactionType,
)
from cyberhub_manager.domain.exceptions import (
    ConflictError,
    InsufficientBalanceError,
    SettlementRequiredError,
    ValidationError,
)
from cyberhub_manager.domain.models import (
    Customer,
    Invoice,
    Machine,
    UsageSession,
    MINIMUM_SESSION_MINUTES,
    estimate_play_minutes,
    minimum_balance,
)

from cyberhub_manager.domain.usage_models import calculate_segment_charge
from cyberhub_manager.application.services.mocks.base import MockServiceBase, cash_method_error, raise_if_errors


def _conflict(field: str, message: str) -> ConflictError:
    return ConflictError(message, field_errors={field: message})


class MockSessionService(MockServiceBase):
    def __init__(self, data, clock, scenario, menu_repo=None) -> None:
        super().__init__(data, clock, scenario)
        self._menu_repo = menu_repo

    def preview_open(
        self,
        customer_id: int,
        machine_id: int,
        actor: EmployeeSession,
    ) -> OpenSessionPreview:
        self._require_actor(actor)
        self._check_scenario("preview_open")
        customer, machine = self._check_can_open(customer_id, machine_id, actor)
        balance = customer.account.balance
        rate = machine.hourly_rate
        required = minimum_balance(rate)
        can_open = balance >= required
        return OpenSessionPreview(
            customer_id=customer.id,
            machine_id=machine.id,
            balance=balance,
            hourly_rate=rate,
            minimum_balance=required,
            estimated_minutes=estimate_play_minutes(balance, rate),
            can_open=can_open,
            blocked_reason=(
                None
                if can_open
                else f"Số dư chưa đủ cho {MINIMUM_SESSION_MINUTES} phút sử dụng"
            ),
            as_of=self._clock.now(),
        )

    def open_session(
        self,
        customer_id: int,
        machine_id: int,
        actor: EmployeeSession,
    ) -> SessionSummary:
        employee = self._require_actor(actor)
        self._check_scenario("open_session")
        customer, machine = self._check_can_open(customer_id, machine_id, actor)
        balance = customer.account.balance
        required = minimum_balance(machine.hourly_rate)
        if balance < required:
            raise InsufficientBalanceError(
                details={
                    "balance": balance,
                    "minimum_balance": required,
                    "required_top_up": required - balance,
                }
            )

        now = self._clock.now()
        session_id = self._data.next_id("session")
        session = UsageSession(
            id=session_id,
            code=self._data.make_code("session", session_id),
            customer_id=customer.id,
            machine_id=machine.id,
            opened_by=employee.id,
            closed_by=None,
            started_at=now,
            ended_at=None,
            hourly_rate=machine.hourly_rate,
            cost=None,
            status=SessionStatus.ACTIVE,
        )
        machine.start_session()
        self._data.touch_machine(machine.id, now)
        self._data.sessions[session_id] = session
        return self._data.to_session_summary(session)

    def preview_checkout(
        self,
        machine_id: int,
        current_time: datetime,
    ) -> CheckoutPreview:
        self._check_scenario("preview_checkout")
        if not isinstance(current_time, datetime) or current_time.tzinfo is None:
            raise ValidationError(
                field_errors={"current_time": "Thời gian tính phí phải có timezone"}
            )
        session = self._active_session_on(machine_id)
        return self._build_checkout_preview(session, current_time)

    def complete_checkout(
        self,
        machine_id: int,
        actor: EmployeeSession,
        settlement_amount: int,
        method: PaymentMethod | None,
    ) -> CheckoutResult:
        employee = self._require_actor(actor)
        self._check_scenario("complete_checkout")
        machine = self._data.get_machine(machine_id)
        self._require_store(actor, machine.store_id)
        session = self._active_session_on(machine_id)
        self._validate_settlement_input(settlement_amount, method)
        unsettled = self._unsettled_pos_orders(session.id)
        if unsettled:
            raise _conflict(
                "machine_id",
                "Phiên còn đơn đồ ăn/nước chưa thanh toán. Vui lòng tất toán hoặc hủy đơn POS trước khi checkout.",
            )

        # Tính lại tại thời điểm hoàn tất; preview trước đó chỉ là ước tính.
        segments = self._data.session_segments.get(session.id, [])
        floor_time = segments[-1].ended_at if segments else session.started_at
        now = max(self._clock.now(), floor_time)
        preview = self._build_checkout_preview(session, now)
        if settlement_amount < preview.settlement_required:
            message = "Tiền bù chưa đủ để số dư không âm"
            raise SettlementRequiredError(
                field_errors={"settlement_amount": message},
                details={
                    "settlement_required": preview.settlement_required,
                    "usage_cost": preview.usage_cost,
                    "balance_before": preview.balance_before,
                },
            )
        if settlement_amount > preview.usage_cost:
            raise ValidationError(
                field_errors={
                    "settlement_amount": "Tiền bù không được lớn hơn phí sử dụng"
                }
            )

        # Dựng mọi bản ghi mới trước; chỉ thay đổi kho khi tất cả đã hợp lệ.
        account = self._data.get_customer(session.customer_id).account
        cost = preview.usage_cost
        bonus_used = min(account.bonus_balance,cost)
        new_transactions = []
        if settlement_amount:
            new_transactions.append(
                self._new_transaction(
                    account.id,
                    employee.id,
                    session.id,
                    TransactionType.DEBT_SETTLEMENT,
                    settlement_amount,
                    method,
                    now,
                )
            )
        new_transactions.append(
            self._new_transaction(
                account.id,
                employee.id,
                session.id,
                TransactionType.USAGE_PAYMENT,
                -cost,
                PaymentMethod.ACCOUNT_BALANCE,
                now,
            )
        )
        invoice_id = self._data.next_id("invoice")
        invoice = Invoice(
            id=invoice_id,
            code=self._data.make_code("invoice", invoice_id),
            session_id=session.id,
            customer_id=session.customer_id,
            employee_id=employee.id,
            store_id=machine.store_id,
            usage_cost=cost,
            settlement_amount=settlement_amount,
            total_amount=cost,
            status=InvoiceStatus.PAID,
            created_at=now,
        )

        if segments:
            session.complete_with_cost(employee.id, now, cost)
        else:
            session.complete(employee.id, now)
        machine.finish_session()
        self._data.touch_machine(machine.id, now)
        if settlement_amount:
            account.credit(settlement_amount)
        account.debit(cost)
        for transaction in new_transactions:
            self._data.transactions[transaction.id] = transaction
            self._data.transaction_stores[transaction.id] = machine.store_id
        self._data.invoices[invoice_id] = invoice
        self._data.invoice_bonus[invoice_id] = bonus_used
        from cyberhub_manager.domain.loyalty import invoice_award
        self._data.invoice_loyalty[invoice_id]=invoice_award(cost,bonus_used,self._data.loyalty_settings)
        return CheckoutResult(
            invoice=self._data.to_invoice_detail(invoice),
            balance_after=account.balance,
            bonus_used=bonus_used,
            bonus_balance_after=account.bonus_balance,
        )

    def cancel_session(
        self,
        machine_id: int,
        actor: EmployeeSession,
    ) -> SessionSummary:
        employee = self._require_actor(actor)
        self._check_scenario("cancel_session")
        machine = self._data.get_machine(machine_id)
        self._require_store(actor, machine.store_id)
        session = self._active_session_on(machine_id)
        if self._menu_repo is not None:
            open_orders = [
                o
                for o in self._menu_repo.orders.values()
                if self._menu_repo.order_sessions.get(o.id) == session.id
                and o.status.value not in ("CANCELLED", "REFUNDED")
            ]
        else:
            open_orders = [
                o
                for o in getattr(self._data, "menu_orders", {}).values()
                if getattr(o, "session_id", None) == session.id
                and o.status.value not in ("CANCELLED", "REFUNDED")
            ]
        if open_orders:
            raise _conflict("machine_id", "Không thể hủy phiên đã phát sinh đơn gọi món chưa hủy")
        now = max(self._clock.now(), session.started_at)
        session.cancel(employee.id, now)
        machine.finish_session()
        self._data.touch_machine(machine.id, now)
        return self._data.to_session_summary(session)

    def transfer_machine(
        self,
        source_machine_id: int,
        target_machine_id: int,
        actor: EmployeeSession,
    ) -> TransferMachineResult:
        self._require_actor(actor)
        self._check_scenario("transfer_machine")
        if source_machine_id == target_machine_id:
            raise ValidationError(
                field_errors={"target_machine_id": "Máy đích phải khác máy đang sử dụng"}
            )
        src = self._data.get_machine(source_machine_id)
        dst = self._data.get_machine(target_machine_id)
        self._require_store(actor, src.store_id)
        self._require_store(actor, dst.store_id)
        if not dst.is_active:
            raise _conflict("target_machine_id", "Máy đã ngừng sử dụng")
        if dst.status == MachineStatus.MAINTENANCE:
            raise _conflict("target_machine_id", "Máy đang bảo trì")
        if dst.status != MachineStatus.AVAILABLE or self._data.active_session_for_machine(dst.id):
            raise _conflict("target_machine_id", "Máy đang được sử dụng")

        session = self._active_session_on(src.id)
        prior = list(self._data.session_segments.get(session.id, []))
        seg_start = prior[-1].ended_at if prior else session.started_at
        now = max(self._clock.now(), seg_start)
        old_rate = session.hourly_rate
        seg_minutes, seg_cost = calculate_segment_charge(
            seg_start, now, old_rate, allow_zero_minutes=True
        )
        closed = SessionSegmentSummary(
            seq_no=len(prior) + 1,
            machine_id=src.id,
            machine_code=src.code,
            machine_name=src.name,
            hourly_rate=old_rate,
            started_at=seg_start,
            ended_at=now,
            billed_minutes=seg_minutes,
            segment_cost=seg_cost,
        )
        prior.append(closed)
        self._data.session_segments[session.id] = prior
        session.transfer_to(dst.id, dst.hourly_rate)
        src.finish_session()
        dst.start_session()
        self._data.touch_machine(src.id, now)
        self._data.touch_machine(dst.id, now)
        return TransferMachineResult(
            session=self._data.to_session_summary(session),
            from_machine_id=src.id,
            from_machine_code=src.code,
            to_machine_id=dst.id,
            to_machine_code=dst.code,
            closed_segment=closed,
            segments=tuple(prior),
        )

    def _unsettled_pos_orders(self, session_id: int) -> tuple[UnsettledPosOrderSummary, ...]:
        orders = []
        if self._menu_repo is not None:
            for o in self._menu_repo.orders.values():
                if (
                    self._menu_repo.order_sessions.get(o.id) == session_id
                    and o.status.value not in ("PAID", "CANCELLED", "REFUNDED")
                ):
                    orders.append(
                        UnsettledPosOrderSummary(
                            order_id=o.id,
                            order_code=o.code,
                            status=o.status.value,
                            total_amount=int(getattr(o, "total_amount", getattr(o, "total", 0))),
                            created_at=o.created_at,
                        )
                    )
        orders.sort(key=lambda item: item.order_id)
        return tuple(orders)

    # ----- Nội bộ --------------------------------------------------------

    def _check_can_open(
        self,
        customer_id: int,
        machine_id: int,
        actor: EmployeeSession,
    ) -> tuple[Customer, Machine]:
        """Mọi điều kiện mở phiên trừ số dư; vi phạm thì raise exception."""

        customer = self._data.get_customer(customer_id)
        machine = self._data.get_machine(machine_id)
        self._require_store(actor, machine.store_id)
        if customer.status != CustomerStatus.ACTIVE:
            raise _conflict("customer_id", "Khách hàng đã ngừng hoạt động")
        if customer.account.status != AccountStatus.ACTIVE:
            raise _conflict("customer_id", "Tài khoản khách hàng đã bị khóa")
        if self._data.active_session_for_customer(customer.id) is not None:
            raise _conflict("customer_id", "Khách hàng đang có phiên khác")
        if not machine.is_active:
            raise _conflict("machine_id", "Máy đã ngừng sử dụng")
        if machine.status == MachineStatus.MAINTENANCE:
            raise _conflict("machine_id", "Máy đang bảo trì")
        if machine.status == MachineStatus.IN_USE:
            raise _conflict("machine_id", "Máy đang được sử dụng")
        return customer, machine

    def _active_session_on(self, machine_id: int) -> UsageSession:
        self._data.get_machine(machine_id)
        session = self._data.active_session_for_machine(machine_id)
        if session is None:
            raise _conflict("machine_id", "Máy không có phiên đang hoạt động")
        return session

    def _build_checkout_preview(
        self, session: UsageSession, at: datetime
    ) -> CheckoutPreview:
        balance = self._data.get_customer(session.customer_id).account.balance
        bonus = self._data.get_customer(session.customer_id).account.bonus_balance
        machine = self._data.get_machine(session.machine_id)
        closed_segments = list(self._data.session_segments.get(session.id, []))
        unsettled = self._unsettled_pos_orders(session.id)
        pos_total = sum(o.total_amount for o in unsettled)

        if closed_segments:
            tail_start = closed_segments[-1].ended_at
            effective_at = max(at, tail_start)
            tail_minutes, tail_cost = calculate_segment_charge(
                tail_start, effective_at, session.hourly_rate, allow_zero_minutes=True
            )
            all_segments = tuple(
                [
                    *closed_segments,
                    SessionSegmentSummary(
                        seq_no=len(closed_segments) + 1,
                        machine_id=machine.id,
                        machine_code=machine.code,
                        machine_name=machine.name,
                        hourly_rate=session.hourly_rate,
                        started_at=tail_start,
                        ended_at=effective_at,
                        billed_minutes=tail_minutes,
                        segment_cost=tail_cost,
                    ),
                ]
            )
            billed_minutes = max(1, sum(seg.billed_minutes for seg in all_segments))
            cost = sum(seg.segment_cost for seg in all_segments)
            elapsed = session.elapsed_seconds(effective_at)
        else:
            billed_minutes = session.calculate_billed_minutes(at)
            cost = session.calculate_cost(at)
            elapsed = session.elapsed_seconds(at)
            all_segments = ()

        projected = balance - cost
        can_checkout = len(unsettled) == 0
        blocked_reason = (
            None
            if can_checkout
            else f"Còn {len(unsettled)} đơn POS chưa thanh toán (tổng {pos_total:,} ₫). Vui lòng tất toán trước khi checkout."
        )
        return CheckoutPreview(
            session=self._data.to_session_summary(session),
            calculated_at=at,
            elapsed_seconds=elapsed,
            billed_minutes=billed_minutes,
            usage_cost=cost,
            balance_before=balance,
            projected_balance=projected,
            settlement_required=max(0, -projected),
            bonus_balance=bonus,
            bonus_used=min(bonus, cost),
            segments=all_segments,
            unsettled_pos_orders=unsettled,
            unsettled_pos_total=pos_total,
            can_checkout=can_checkout,
            blocked_reason=blocked_reason,
        )

    @staticmethod
    def _validate_settlement_input(
        settlement_amount: int, method: PaymentMethod | None
    ) -> None:
        if (
            not isinstance(settlement_amount, int)
            or isinstance(settlement_amount, bool)
            or settlement_amount < 0
        ):
            raise_if_errors(
                {"settlement_amount": "Tiền bù phải là số nguyên không âm"}
            )
        if settlement_amount > 0:
            method_error = cash_method_error(method)
        elif method is not None:
            method_error = "Không chọn phương thức khi không có tiền bù"
        else:
            method_error = None
        raise_if_errors({"method": method_error})

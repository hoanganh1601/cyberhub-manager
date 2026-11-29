"""NG-03 — Card máy theo Stitch export (lưới Dashboard).

Cùng API với MachineCard (NG-01) để có thể thay thế nhau:
render(machine, actor), set_busy(busy), set_on_open/set_on_checkout/set_on_maintenance(cb).
Callback nhận machine_id: int.

Quy tắc hiển thị:
- Cảnh báo âm dùng active_session.projected_balance, không dùng account_balance.
- STAFF thấy máy bảo trì nhưng không có nút "Kết thúc bảo trì".
- Trạng thái luôn có chữ, không chỉ có màu.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import customtkinter as ctk

from cyberhub_manager.domain.dtos import EmployeeSession, MachineSummary
from cyberhub_manager.domain.enums import MachineStatus
from cyberhub_manager.domain.policies import Permission, can
from cyberhub_manager.presentation.desktop.formatters import format_duration, format_money
from cyberhub_manager.presentation.desktop.i18n import UIStrings
from cyberhub_manager.presentation.desktop.messages import MSG_PROCESSING
from cyberhub_manager.presentation.desktop.theme import (
    FONT_UI_BODY,
    FONT_UI_BODY_STRONG,
    FONT_UI_CARD_CODE,
    FONT_UI_MONO_11,
    FONT_UI_MONO_VALUE,
    FONT_UI_MONO_XS,
    FONT_UI_MONO_XS_STRONG,
    UI_AMBER,
    UI_AMBER_HOVER,
    UI_BADGE_DANGER_BG,
    UI_BADGE_DANGER_BORDER,
    UI_BADGE_SUCCESS_BG,
    UI_BADGE_SUCCESS_BORDER,
    UI_BADGE_WARNING_BG,
    UI_BADGE_WARNING_BORDER,
    UI_CARD_BG,
    UI_CARD_BORDER,
    UI_DANGER,
    UI_EMERALD,
    UI_EMERALD_HOVER,
    UI_INFO_BOX_BG,
    UI_INFO_BOX_BORDER,
    UI_MACHINE_CARD_HEIGHT,
    UI_MAINT_BOX_BG,
    UI_RADIUS,
    UI_RADIUS_LG,
    UI_ROSE,
    UI_ROSE_HOVER,
    UI_SUCCESS,
    UI_TEXT,
    UI_TEXT_MUTED,
    UI_TEXT_ON_CYAN,
    UI_TEXT_STRONG,
    UI_WARNING,
)

# status -> (nhãn, chữ, nền badge, viền badge)
_BADGE_STYLE: dict[MachineStatus, tuple[str, str, str, str]] = {
    MachineStatus.AVAILABLE: ("Trống", UI_SUCCESS, UI_BADGE_SUCCESS_BG, UI_BADGE_SUCCESS_BORDER),
    MachineStatus.IN_USE: ("Đang dùng", UI_DANGER, UI_BADGE_DANGER_BG, UI_BADGE_DANGER_BORDER),
    MachineStatus.MAINTENANCE: ("Bảo trì", UI_WARNING, UI_BADGE_WARNING_BG, UI_BADGE_WARNING_BORDER),
}

# action -> (nhãn nút, nền, hover, chữ)
_ACTIONS: dict[str, tuple[str, str, str, str]] = {
    "open": ("Mở phiên", UI_EMERALD, UI_EMERALD_HOVER, UI_TEXT_ON_CYAN),
    "checkout": ("Thanh toán", UI_ROSE, UI_ROSE_HOVER, UI_TEXT_STRONG),
    "maintenance": ("Kết thúc bảo trì", UI_AMBER, UI_AMBER_HOVER, UI_TEXT_ON_CYAN),
}


def card_action(machine: MachineSummary, actor: EmployeeSession) -> str | None:
    """Hành động của nút trên card: 'open' | 'checkout' | 'maintenance' | None (không có nút)."""
    if machine.status == MachineStatus.AVAILABLE:
        return "open"
    if machine.status == MachineStatus.IN_USE:
        return "checkout"
    if machine.status == MachineStatus.MAINTENANCE and can(actor.role, Permission.MANAGE_MACHINES):
        return "maintenance"
    return None


class WorkstationTile(ctk.CTkFrame):
    """Card một máy: mã + badge, tên, hộp thông tin, nút hành động."""

    def __init__(
        self,
        master: Any,
        machine: MachineSummary | None = None,
        actor: EmployeeSession | None = None,
        *,
        on_open: Callable[[int], None] | None = None,
        on_checkout: Callable[[int], None] | None = None,
        on_cancel: Callable[[int], None] | None = None,
        on_maintenance: Callable[[int], None] | None = None,
        language: str = "vi",
        **kwargs: Any,
    ) -> None:
        super().__init__(
            master,
            fg_color=UI_CARD_BG,
            border_width=1,
            border_color=UI_CARD_BORDER,
            corner_radius=UI_RADIUS_LG,
            height=UI_MACHINE_CARD_HEIGHT,
            **kwargs,
        )
        self.pack_propagate(False)
        self._t = UIStrings(language)
        self._machine: MachineSummary | None = None
        self._action: str | None = None
        self._can_cancel = False
        self._busy = False
        self._callbacks: dict[str, Callable[[int], None] | None] = {
            "open": on_open,
            "checkout": on_checkout,
            "cancel": on_cancel,
            "maintenance": on_maintenance,
        }

        inner = ctk.CTkFrame(self, fg_color="transparent")
        inner.pack(fill="both", expand=True, padx=12, pady=12)

        head = ctk.CTkFrame(inner, fg_color="transparent")
        head.pack(fill="x")
        self._code_label = ctk.CTkLabel(
            head, text="", font=FONT_UI_CARD_CODE, text_color=UI_TEXT_STRONG, height=20
        )
        self._code_label.pack(side="left")
        self._badge = ctk.CTkFrame(head, border_width=1, corner_radius=UI_RADIUS)
        self._badge.pack(side="right")
        self._badge_label = ctk.CTkLabel(self._badge, text="", font=FONT_UI_MONO_XS_STRONG, height=16)
        self._badge_label.pack(padx=8, pady=1)

        self._name_label = ctk.CTkLabel(
            inner, text="", font=FONT_UI_BODY, text_color=UI_TEXT_MUTED, anchor="w", height=16
        )
        self._name_label.pack(fill="x", pady=(2, 8))

        self._info_box = ctk.CTkFrame(inner, border_width=1, corner_radius=UI_RADIUS)
        self._info_box.pack(fill="x")

        # Nút luôn nằm ở đáy card.
        self._action_row = ctk.CTkFrame(inner, fg_color="transparent")
        self._button = ctk.CTkButton(
            self._action_row,
            text="",
            height=30,
            corner_radius=UI_RADIUS,
            font=FONT_UI_BODY_STRONG,
            command=self._on_click,
        )
        self._cancel_button = ctk.CTkButton(
            self._action_row,
            text=self._t("Hủy phiên"),
            width=78,
            height=30,
            corner_radius=UI_RADIUS,
            fg_color=UI_BADGE_DANGER_BG,
            hover_color=UI_ROSE_HOVER,
            border_width=1,
            border_color=UI_BADGE_DANGER_BORDER,
            text_color=UI_DANGER,
            font=FONT_UI_BODY_STRONG,
            command=self._on_cancel_click,
        )
        self._note_label = ctk.CTkLabel(
            inner, text=self._t('▲  Đang bảo trì'), font=FONT_UI_BODY_STRONG, text_color=UI_WARNING, height=30
        )

        if machine is not None and actor is not None:
            self.render(machine, actor)

    # ------------------------------------------------------------------
    # API giống MachineCard
    # ------------------------------------------------------------------
    def set_on_open(self, callback: Callable[[int], None] | None) -> None:
        self._callbacks["open"] = callback

    def set_on_checkout(self, callback: Callable[[int], None] | None) -> None:
        self._callbacks["checkout"] = callback

    def set_on_cancel(self, callback: Callable[[int], None] | None) -> None:
        self._callbacks["cancel"] = callback

    def set_on_maintenance(self, callback: Callable[[int], None] | None) -> None:
        self._callbacks["maintenance"] = callback

    @property
    def machine(self) -> MachineSummary | None:
        return self._machine

    @property
    def action(self) -> str | None:
        return self._action

    @property
    def action_button(self) -> ctk.CTkButton:
        return self._button

    @property
    def cancel_button(self) -> ctk.CTkButton:
        return self._cancel_button

    @property
    def is_busy(self) -> bool:
        return self._busy

    def set_busy(self, busy: bool) -> None:
        """Chặn double click khi đang gọi service; trả nhãn gốc khi xong."""
        self._busy = busy
        if self._action is None:
            return
        label = _ACTIONS[self._action][0]
        self._button.configure(
            text=MSG_PROCESSING if busy else self._t(label),
            state="disabled" if busy else "normal",
        )
        self._cancel_button.configure(
            text=self._t("Hủy phiên"),
            state="disabled" if busy else "normal",
        )

    def render(self, machine: MachineSummary, actor: EmployeeSession) -> None:
        self._machine = machine
        self._can_cancel = can(actor.role, Permission.OPERATE)
        self._code_label.configure(text=machine.machine_code)
        self._name_label.configure(text=machine.name)

        label, color, bg, border = _BADGE_STYLE.get(
            machine.status, (str(machine.status), UI_TEXT_MUTED, UI_CARD_BG, UI_CARD_BORDER)
        )
        self._badge.configure(fg_color=bg, border_color=border)
        self._badge_label.configure(text=self._t(label), text_color=color)

        self._render_info(machine)
        self._render_action(card_action(machine, actor))

    # ------------------------------------------------------------------
    # Nội bộ
    # ------------------------------------------------------------------
    def _render_info(self, machine: MachineSummary) -> None:
        for child in self._info_box.winfo_children():
            child.destroy()
        box = self._info_box

        if machine.status == MachineStatus.MAINTENANCE:
            box.configure(fg_color=UI_MAINT_BOX_BG, border_color=UI_BADGE_WARNING_BORDER)
            self._caption(box, self._t('TRẠNG THÁI'), UI_WARNING).pack(fill="x", padx=8, pady=(8, 0))
            ctk.CTkLabel(
                box, text=self._t('Máy tạm ngừng phục vụ'), font=FONT_UI_BODY, text_color=UI_TEXT, anchor="w"
            ).pack(fill="x", padx=8, pady=(0, 8))
            return

        box.configure(fg_color=UI_INFO_BOX_BG, border_color=UI_INFO_BOX_BORDER)
        active = machine.active_session
        if machine.status == MachineStatus.IN_USE and active is not None:
            balance = active.projected_balance
            rows = (
                (self._t('Khách:'), active.session.customer_name, UI_TEXT_STRONG, FONT_UI_BODY_STRONG),
                (self._t('Thời gian:'), format_duration(active.elapsed_seconds, language=self._t.language), UI_TEXT, FONT_UI_MONO_11),
                (
                    self._t('Số dư dự kiến:'),
                    format_money(balance, language=self._t.language),
                    UI_DANGER if balance < 0 else UI_SUCCESS,
                    FONT_UI_MONO_XS_STRONG,
                ),
            )
            for index, (caption, value, color, font) in enumerate(rows):
                row = ctk.CTkFrame(box, fg_color="transparent")
                row.pack(fill="x", padx=8, pady=(8 if index == 0 else 0, 8 if index == 2 else 0))
                self._caption(row, caption, UI_TEXT_MUTED).pack(side="left")
                ctk.CTkLabel(row, text=value, font=font, text_color=color, height=18).pack(side="right")
            return

        self._caption(box, self._t('ĐƠN GIÁ ÁP DỤNG'), UI_TEXT_MUTED).pack(fill="x", padx=8, pady=(8, 0))
        ctk.CTkLabel(
            box,
            text=self._t('{v0}/giờ', v0=f'{format_money(machine.hourly_rate, language=self._t.language)}'),
            font=FONT_UI_MONO_VALUE,
            text_color=UI_TEXT_STRONG,
            anchor="w",
        ).pack(fill="x", padx=8, pady=(0, 8))

    @staticmethod
    def _caption(master: Any, text: str, color: str) -> ctk.CTkLabel:
        return ctk.CTkLabel(master, text=text, font=FONT_UI_MONO_XS, text_color=color, anchor="w", height=16)

    def _render_action(self, action: str | None) -> None:
        self._action = action
        self._action_row.pack_forget()
        self._button.pack_forget()
        self._cancel_button.pack_forget()
        self._note_label.pack_forget()
        if action is None:
            self._note_label.pack(side="bottom", fill="x")
            return
        _label, bg, hover, text_color = _ACTIONS[action]
        self._button.configure(fg_color=bg, hover_color=hover, text_color=text_color)
        self._action_row.pack(side="bottom", fill="x")
        if action == "checkout" and self._can_cancel and self._callbacks.get("cancel") is not None:
            self._button.pack(side="left", fill="x", expand=True, padx=(0, 6))
            self._cancel_button.pack(side="right")
        else:
            self._button.pack(side="left", fill="x", expand=True)
        self.set_busy(self._busy)  # gắn nhãn đúng: "Processing…" nếu đang bận, ngược lại nhãn gốc

    def _on_click(self) -> None:
        if self._busy or self._machine is None or self._action is None:
            return
        callback = self._callbacks.get(self._action)
        if callback is not None:
            callback(self._machine.machine_id)

    def _on_cancel_click(self) -> None:
        if self._busy or self._machine is None or self._action != "checkout" or not self._can_cancel:
            return
        callback = self._callbacks.get("cancel")
        if callback is not None:
            callback(self._machine.machine_id)

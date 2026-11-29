"""Khung dialog modal theo Stitch, dùng chung cho các dialog NG-04 trở đi.

- Header: ô icon (bỏ được: icon="") + tiêu đề + phụ đề + nút ✕ (Stitch: header nền tối hơn, gạch dưới).
- Body: `self.body` để lớp con xếp nội dung.
- Footer: gợi ý phím tắt bên trái ("Nhấn Enter để … • Esc để hủy"), nút Hủy + nút chính bên phải.
- Enter = nút chính, Esc / ✕ = Hủy; đang gửi thì khóa Hủy/✕ và nút chính hiện "Processing…".
"""

from __future__ import annotations

import tkinter as tk
from collections.abc import Callable
from typing import Any

import customtkinter as ctk

from cyberhub_manager.presentation.desktop.components.action_button import ActionButton
from cyberhub_manager.presentation.desktop.components.themed_button import themed_button
from cyberhub_manager.presentation.desktop.window_position import center_dialog
from cyberhub_manager.presentation.desktop.i18n import UIStrings
from cyberhub_manager.presentation.desktop.theme import (
    FONT_UI_BODY,
    FONT_UI_BODY_STRONG,
    FONT_UI_LABEL_CAPS,
    FONT_UI_MONO_11,
    FONT_UI_MONO_SM,
    FONT_UI_MONO_XS_STRONG,
    FONT_UI_PAGE_TITLE,
    UI_BG_CANVAS,
    UI_BG_CHROME,
    UI_BORDER,
    UI_CARD_BG,
    UI_CYAN,
    UI_DANGER,
    UI_ICON_CYAN_BG,
    UI_ICON_CYAN_BORDER,
    UI_ICON_DANGER_BG,
    UI_ICON_DANGER_BORDER,
    UI_ICON_SUCCESS_BG,
    UI_ICON_SUCCESS_BORDER,
    UI_INPUT_BORDER,
    UI_RADIUS,
    UI_RADIUS_LG,
    UI_SUCCESS,
    UI_TAB_HOVER,
    UI_TEXT,
    UI_TEXT_DIM,
    UI_TEXT_MUTED,
    UI_TEXT_STRONG,
)

# tone -> (màu icon, nền ô icon, viền ô icon)
_ICON_TONES = {
    "cyan": (UI_CYAN, UI_ICON_CYAN_BG, UI_ICON_CYAN_BORDER),
    "danger": (UI_DANGER, UI_ICON_DANGER_BG, UI_ICON_DANGER_BORDER),
    "success": (UI_SUCCESS, UI_ICON_SUCCESS_BG, UI_ICON_SUCCESS_BORDER),
}


def divider(master: Any, *, pady: tuple[int, int] = (0, 0)) -> None:
    ctk.CTkFrame(master, fg_color=UI_BORDER, height=1, corner_radius=0).pack(fill="x", pady=pady)


def chip(master: Any, text: str, color: str, bg: str, border: str, *, pill: bool = False) -> ctk.CTkFrame:
    """Nhãn trạng thái nhỏ "● Hoạt động"."""
    box = ctk.CTkFrame(master, fg_color=bg, border_width=1, border_color=border, corner_radius=10 if pill else UI_RADIUS)
    ctk.CTkLabel(box, text=f"● {text}", font=FONT_UI_MONO_XS_STRONG, text_color=color, height=18).pack(padx=8)
    return box


def info_panel(master: Any, title: str = "", *, right_note: str = "", locked: bool = False) -> ctk.CTkFrame:
    """Hộp thông tin nền tối viền mảnh (Stitch: "THÔNG TIN HỆ THỐNG…"). Trả frame nội dung."""
    panel = ctk.CTkFrame(master, fg_color=UI_BG_CANVAS, border_width=1, border_color=UI_BORDER, corner_radius=UI_RADIUS_LG)
    panel.pack(fill="x")
    inner = ctk.CTkFrame(panel, fg_color="transparent")
    inner.pack(fill="x", padx=14, pady=10)
    if title:
        head = ctk.CTkFrame(inner, fg_color="transparent")
        head.pack(fill="x")
        prefix = "🔒 " if locked else "● "
        ctk.CTkLabel(head, text=prefix, font=FONT_UI_LABEL_CAPS, text_color=UI_TEXT_MUTED if locked else UI_CYAN, height=16).pack(side="left")
        ctk.CTkLabel(head, text=title.upper(), font=FONT_UI_LABEL_CAPS, text_color=UI_TEXT, height=16).pack(side="left")
        if right_note:
            ctk.CTkLabel(head, text=right_note.upper(), font=FONT_UI_LABEL_CAPS, text_color=UI_TEXT_DIM, height=16).pack(side="right")
        divider(inner, pady=(8, 6))
    return inner


def info_row(master: Any, label: str, value: Any, *, value_color: str = UI_TEXT, mono: bool = True, italic: bool = False) -> None:
    """Một dòng "Nhãn: giá trị" trong info_panel; value là chuỗi hoặc widget tạo bởi hàm (master) -> widget."""
    line = ctk.CTkFrame(master, fg_color="transparent")
    line.pack(fill="x", pady=2)
    ctk.CTkLabel(line, text=label, font=FONT_UI_BODY, text_color=UI_TEXT_MUTED, height=20).pack(side="left")
    if callable(value):
        value(line).pack(side="right")
        return
    font = FONT_UI_MONO_11 if italic else (FONT_UI_MONO_SM if mono else FONT_UI_BODY_STRONG)
    ctk.CTkLabel(line, text=value, font=font, text_color=value_color, height=20).pack(side="right")


class ModalDialog(ctk.CTkToplevel):
    """Dialog modal theo Stitch. Lớp con dựng nội dung trong `self.body` rồi gọi `self.finish()`."""

    def __init__(
        self,
        parent: Any,
        *,
        title: str,
        subtitle: str,
        icon: str,
        icon_tone: str = "cyan",
        width: int = 560,
        hint: str = "",
        confirm_text: str = "Lưu",
        confirm_kind: str = "primary",
        cancel_text: str = "Hủy",
        badge: str = "",
        min_height: int = 0,
        language: str = "vi",
    ) -> None:
        super().__init__(parent)
        self._t = UIStrings(language)
        self._submitting = False
        self._width = width
        self._min_height = min_height
        self._owner = parent
        self._fit_after: str | None = None
        self._layout_closed = False
        self._requested_size: tuple[int, int] | None = None
        self.title(title)
        self.configure(fg_color=UI_BG_CANVAS)
        self.resizable(False, False)
        self.transient(parent)

        shell = ctk.CTkFrame(self, width=width, fg_color=UI_CARD_BG, border_width=1, border_color=UI_INPUT_BORDER, corner_radius=12)
        shell.pack(fill="both", expand=True, padx=8, pady=8)

        # Header
        header = ctk.CTkFrame(shell, fg_color="transparent")
        header.pack(fill="x", padx=22, pady=(18, 14))
        color, bg, border = _ICON_TONES.get(icon_tone, _ICON_TONES["cyan"])
        if icon:  # Stitch "Mở phiên" không có ô icon
            icon_box = ctk.CTkFrame(header, width=40, height=40, fg_color=bg, border_width=1, border_color=border, corner_radius=UI_RADIUS_LG)
            icon_box.pack(side="left")
            icon_box.pack_propagate(False)
            ctk.CTkLabel(icon_box, text=icon, font=("Segoe UI Symbol", 16), text_color=color).pack(expand=True)
        titles = ctk.CTkFrame(header, fg_color="transparent")
        titles.pack(side="left", padx=12 if icon else 0, fill="x", expand=True)
        title_row = ctk.CTkFrame(titles, fg_color="transparent")
        title_row.pack(fill="x")
        ctk.CTkLabel(title_row, text=title, font=FONT_UI_PAGE_TITLE, text_color=UI_TEXT_STRONG, anchor="w", height=24).pack(side="left")
        if badge:  # chip cạnh tiêu đề, vd. "ĐÃ THANH TOÁN" (màu theo icon_tone)
            badge_box = ctk.CTkFrame(title_row, fg_color=bg, border_width=1, border_color=border, corner_radius=UI_RADIUS)
            badge_box.pack(side="left", padx=(10, 0))
            ctk.CTkLabel(badge_box, text=badge, font=FONT_UI_MONO_XS_STRONG, text_color=color, height=18).pack(padx=8)
        ctk.CTkLabel(titles, text=subtitle, font=FONT_UI_BODY, text_color=UI_TEXT_MUTED, anchor="w", height=18).pack(fill="x")
        self._close_button = ctk.CTkButton(
            header,
            text="✕",
            width=30,
            height=30,
            corner_radius=UI_RADIUS_LG,
            fg_color="transparent",
            hover_color=UI_TAB_HOVER,
            text_color=UI_TEXT_MUTED,
            font=FONT_UI_BODY_STRONG,
            command=self.cancel,
        )
        self._close_button.pack(side="right", anchor="n")
        divider(shell)

        self.body = ctk.CTkFrame(shell, fg_color="transparent")
        self.body.pack(fill="both", expand=True, padx=22, pady=16)

        # Footer
        divider(shell)
        footer = ctk.CTkFrame(shell, fg_color=UI_BG_CHROME, corner_radius=0)
        footer.pack(fill="x", padx=1, pady=(0, 12))
        inner = ctk.CTkFrame(footer, fg_color="transparent")
        inner.pack(fill="x", padx=22, pady=(12, 0))
        self.footer_actions = inner  # lớp con thêm nút phụ (vd. "Nạp tiền" của NG-05)
        self._hint_label = ctk.CTkLabel(inner, text=self._t(hint), font=FONT_UI_MONO_11, text_color=UI_TEXT_DIM)
        self._hint_label.pack(side="left")
        self.confirm_button: ActionButton = themed_button(inner, confirm_text, kind=confirm_kind, command=self.submit, width=160, height=34)
        self.confirm_button.pack(side="right")
        self.cancel_button: ActionButton = themed_button(inner, self._t(cancel_text), kind="secondary", command=self.cancel, width=72, height=34)
        self.cancel_button.pack(side="right", padx=(0, 10))

        self.bind("<Escape>", lambda _e: self.cancel())
        self.protocol("WM_DELETE_WINDOW", self.cancel)

    # ------------------------------------------------------------------
    def finish(self, focus: Callable[[], None] | None = None) -> None:
        """Gọi cuối __init__ của lớp con: chốt kích thước, grab và focus ô đầu tiên."""
        self.minsize(self._width, 1)
        self.bind("<Return>", lambda _e: self.submit())
        self.bind("<Configure>", self._queue_fit, add="+")

        def grab() -> None:
            center_dialog(self, self._owner, width=self._width, min_height=self._min_height)
            self._requested_size = (self.winfo_reqwidth(), self.winfo_reqheight())
            try:
                self.grab_set()
            except tk.TclError:
                pass  # Cửa sổ chưa hiện (vd. trong test) — bỏ qua.
            if focus is not None:
                focus()

        self.after_idle(grab)

    def _queue_fit(self, event: Any) -> None:
        # Child layout changes (validation, eligibility, payment method) can
        # increase the natural height after a dialog has already been centered.
        if self._layout_closed or event.widget is self or self._fit_after:
            return
        self._fit_after = self.after_idle(self._fit_content)

    def _fit_content(self) -> None:
        self._fit_after = None
        if self._layout_closed:
            return
        requested = (self.winfo_reqwidth(), self.winfo_reqheight())
        if requested != self._requested_size:
            self._requested_size = requested
            center_dialog(self, self._owner, width=self._width, min_height=self._min_height)

    def destroy(self) -> None:
        self._layout_closed = True
        if self._fit_after:
            self.after_cancel(self._fit_after)
            self._fit_after = None
        super().destroy()

    @property
    def hint(self) -> str:
        return self._hint_label.cget("text")

    def set_hint(self, text: str) -> None:
        self._hint_label.configure(text=self._t(text))

    @property
    def is_submitting(self) -> bool:
        return self._submitting

    def set_submitting(self, submitting: bool) -> None:
        self._submitting = submitting
        self.confirm_button.set_busy(submitting)
        self.cancel_button.set_enabled(not submitting)
        self._close_button.configure(state="disabled" if submitting else "normal")

    def submit(self) -> None:  # lớp con ghi đè
        raise NotImplementedError

    def cancel(self) -> None:
        if not self._submitting:
            self.close()

    def close(self) -> None:
        try:
            self.grab_release()
        except tk.TclError:
            pass
        self.destroy()

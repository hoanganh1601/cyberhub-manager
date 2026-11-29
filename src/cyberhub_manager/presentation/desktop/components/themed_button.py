"""Nút theo Stitch, dựa trên ActionButton (NG-01) để giữ set_busy/set_enabled chống double click."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from cyberhub_manager.presentation.desktop.theme import (
    FONT_UI_BODY_STRONG,
    UI_CHIP_BG,
    UI_CHIP_BORDER,
    UI_CYAN,
    UI_DANGER,
    UI_DANGER_SOFT_BG,
    UI_NAV_ACTIVE_BORDER,
    UI_RADIUS,
    UI_ROSE,
    UI_TAB_HOVER,
    UI_TEXT,
    UI_TEXT_ON_CYAN,
)
from cyberhub_manager.presentation.desktop.components.action_button import ActionButton

# kind -> (nền, hover, chữ, viền)
_STYLES: dict[str, tuple[str, str, str, str]] = {
    "primary": (UI_CYAN, "#33D1FF", UI_TEXT_ON_CYAN, UI_CYAN),
    "secondary": (UI_CHIP_BG, UI_TAB_HOVER, UI_TEXT, UI_CHIP_BORDER),
    "danger": (UI_DANGER_SOFT_BG, "#3A1D2C", UI_DANGER, UI_ROSE),
    "ghost": ("transparent", UI_TAB_HOVER, UI_TEXT, UI_NAV_ACTIVE_BORDER),
}


def themed_button(
    master: Any,
    text: str,
    *,
    kind: str = "secondary",
    command: Callable[[], None] | None = None,
    width: int = 110,
    height: int = 30,
) -> ActionButton:
    fg, hover, text_color, border = _STYLES[kind]
    button = ActionButton(master, text=text, command=command, width=width, height=height)
    button.configure(
        fg_color=fg,
        hover_color=hover,
        text_color=text_color,
        border_width=1,
        border_color=border,
        corner_radius=UI_RADIUS,
        font=FONT_UI_BODY_STRONG,
    )
    return button

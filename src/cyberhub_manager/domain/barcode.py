"""Genuine ISO/IEC 15417 Code 128B barcode encoder producing scannable crisp SVG.

Zero external dependencies:
- Full 107-symbol ISO/IEC 15417 pattern table (Start Code B = 104, ASCII 32..126,
  exact Modulo-103 check character, Stop = 106 `2331112`).
- Standard 10-module quiet zones on both sides and `shape-rendering="crispEdges"`
  pure-black bars for instant recognition on USB POS scanners & smartphone cameras.
"""

from __future__ import annotations

from html import escape

CODE128_PATTERNS: tuple[str, ...] = (
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
    "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
    "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
    "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
    "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
    "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
    "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
    "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
    "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
    "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
    "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
)

START_B = 104
STOP_CODE = 106
QUIET_ZONE_MODULES = 10


def sanitize_code128b(raw: str) -> str:
    """Keep printable ASCII 32..126 characters valid for Code 128B."""
    cleaned = "".join(ch for ch in (raw or "").strip() if 32 <= ord(ch) <= 126)
    return cleaned or "CYBERHUB"


def encode_code128b_bars(raw: str) -> tuple[str, int, list[tuple[int, int]]]:
    """Encode string into Code 128B returning `(text, total_modules, [(x, width), ...])`."""
    text = sanitize_code128b(raw)
    values = [ord(ch) - 32 for ch in text]
    checksum = (START_B + sum((idx + 1) * val for idx, val in enumerate(values))) % 103
    symbol_codes = [START_B, *values, checksum, STOP_CODE]

    x = QUIET_ZONE_MODULES
    bars: list[tuple[int, int]] = []
    for code in symbol_codes:
        pattern = CODE128_PATTERNS[code]
        for idx, digit in enumerate(pattern):
            w = int(digit)
            if idx % 2 == 0:
                bars.append((x, w))
            x += w
    total_modules = x + QUIET_ZONE_MODULES
    return text, total_modules, bars


def render_code128b_svg(
    raw: str,
    *,
    bar_height: int = 38,
    max_width: int = 236,
    show_text: bool = True,
) -> str:
    """Render a standards-compliant, crisp monochrome Code 128B SVG."""
    text, total_modules, bars = encode_code128b_bars(raw)
    module_px = 2
    svg_w = total_modules * module_px
    top_pad = 3
    text_area = 15 if show_text else 3
    svg_h = top_pad + bar_height + text_area
    display_w = min(max_width, svg_w)
    display_h = max(40, round(svg_h * (display_w / svg_w)))

    path_cmds = "".join(
        f"M{x * module_px} {top_pad}h{w * module_px}v{bar_height}h-{w * module_px}z"
        for x, w in bars
    )
    esc_text = escape(text, quote=True)
    text_el = (
        f'<text x="{svg_w / 2:.1f}" y="{top_pad + bar_height + 12}" text-anchor="middle" '
        f'font-family="JetBrains Mono, Consolas, monospace" font-size="11" font-weight="700" '
        f'letter-spacing="2.2" fill="#0f172a">{esc_text}</text>'
        if show_text
        else ""
    )
    return (
        f'<svg viewBox="0 0 {svg_w} {svg_h}" width="{display_w}" height="{display_h}" '
        f'xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" role="img" '
        f'aria-label="Barcode {esc_text}">'
        f'<rect x="0" y="0" width="{svg_w}" height="{svg_h}" fill="#ffffff"/>'
        f'<path d="{path_cmds}" fill="#000000"/>'
        f"{text_el}"
        f"</svg>"
    )

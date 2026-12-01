"""Portable, XSS-escaped CyberHub signature branded HTML invoices and Excel-safe CSV export."""

from __future__ import annotations

import csv
from datetime import timedelta, timezone
from html import escape
from io import StringIO

_CYBERHUB_EMBLEM_SVG = (
    '<svg viewBox="0 0 64 64" width="44" height="44" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
    '<defs>'
    '<linearGradient id="ch-g" x1="0%" y1="0%" x2="100%" y2="100%">'
    '<stop offset="0%" stop-color="#22d3ee"/>'
    '<stop offset="55%" stop-color="#38bdf8"/>'
    '<stop offset="100%" stop-color="#818cf8"/>'
    '</linearGradient>'
    '</defs>'
    '<rect x="2" y="2" width="60" height="60" rx="16" fill="#0b1730" stroke="url(#ch-g)" stroke-width="2.2"/>'
    '<path d="M12 18 C14 11 21 10 25 16 L32 13 L39 16 C43 10 50 11 52 18 C47 17 44 20 43 24 L46 35 L32 51 L18 35 L21 24 C20 20 17 17 12 18 Z" '
    'fill="none" stroke="url(#ch-g)" stroke-width="2.6" stroke-linejoin="round"/>'
    '<path d="M24 29 L29 31 L25 34 Z M40 29 L35 31 L39 34 Z" fill="#22d3ee"/>'
    '<path d="M27 40 L32 43 L37 40" fill="none" stroke="#a5f3fc" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'
    '<circle cx="32" cy="22" r="2.2" fill="#38bdf8"/>'
    '<path d="M32 15 V19 M26 22 H29 M35 22 H38" stroke="#38bdf8" stroke-width="1.6" stroke-linecap="round"/>'
    '</svg>'
)


def _barcode_svg(code: str) -> str:
    """Generate a crisp, deterministic monochrome SVG barcode without external assets."""
    clean = "".join(ch for ch in (code or "CYBERHUB").upper() if ch.isalnum() or ch in "-_") or "CYBERHUB"
    bits: list[int] = [1, 0, 1, 1, 0, 1]  # start guard
    for ch in clean:
        val = ord(ch)
        for shift in range(7):
            bits.append((val >> shift) & 1)
        bits.append(0)
    bits.extend([1, 1, 0, 1, 0, 1])  # stop guard

    x = 10
    rects: list[str] = []
    for idx, bit in enumerate(bits):
        w = 2 if bit else 1.5
        if bit:
            h = 34 if (idx < 6 or idx >= len(bits) - 6) else 30
            rects.append(f'<rect x="{x:.1f}" y="2" width="{w:.1f}" height="{h}" fill="#0f172a"/>')
        x += w + 1.2
    total_w = int(x + 10)
    spaced = escape(" ".join(clean), quote=True)
    return (
        f'<svg viewBox="0 0 {total_w} 50" width="{min(240, total_w)}" height="46" '
        f'xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Barcode {escape(clean, quote=True)}">'
        + "".join(rects)
        + f'<text x="{total_w / 2:.1f}" y="47" text-anchor="middle" '
        f'font-family="JetBrains Mono, Consolas, monospace" font-size="10" font-weight="700" fill="#334155">{spaced}</text>'
        + "</svg>"
    )


def invoice_html(detail, language="vi", auto_print=False):
    en = language == "en"
    inv, session = detail.invoice, detail.session
    label = lambda vi, english: english if en else vi
    esc = lambda value: escape(str(value), quote=True)
    money = lambda value: f"{value:,} VND" if en else f"{value:,} VND".replace(",", ".")

    format_datetime = lambda value: value.astimezone(
        timezone(timedelta(hours=7))
    ).strftime("%H:%M · %d/%m/%Y")

    principal_used = max(0, inv.usage_cost - inv.bonus_used - inv.settlement_amount)
    void = str(inv.status) == "VOID"
    status_text = (
        label("ĐÃ HỦY — KHÔNG GHI NHẬN DOANH THU", "VOID — EXCLUDED FROM REVENUE")
        if void
        else label("ĐÃ THANH TOÁN", "PAID")
    )
    status_short = label("ĐÃ HỦY (VOID)", "VOIDED") if void else label("ĐÃ THANH TOÁN", "PAID")
    seal_text = "VOID" if void else "VERIFIED · PAID"

    session_meta = [
        (label("Cơ sở", "Store"), inv.store_name),
        (label("Máy / Phiên", "Machine / Session"), f"{session.machine_code} · {session.session_code}"),
        (label("Bắt đầu", "Started"), format_datetime(session.started_at)),
        (label("Kết thúc", "Ended"), format_datetime(detail.ended_at)),
        (label("Thời lượng tính phí", "Billed duration"), f"{detail.billed_minutes} " + label("phút", "min")),
        (label("Đơn giá / giờ", "Hourly rate"), money(session.hourly_rate)),
    ]
    customer_meta = [
        (label("Khách hàng", "Customer"), f"{session.customer_name} · {session.customer_code}"),
        (label("Thu ngân", "Cashier"), inv.employee_name),
        (label("Ngày lập phiếu", "Issued at"), format_datetime(inv.created_at)),
        (label("Tình trạng chứng từ", "Document status"), status_text),
    ]
    payment_rows = [
        (label("Phí sử dụng", "Usage cost"), money(inv.usage_cost), False),
        (label("Đã dùng tiền khuyến mãi", "Paid from bonus"), money(inv.bonus_used), inv.bonus_used > 0),
        (label("Đã dùng số dư chính", "Paid from principal"), money(principal_used), False),
        (label("Tiền bù đã thu", "Settlement received"), money(inv.settlement_amount), False),
    ]

    render_kv = lambda items: "".join(
        f'<div class="kv"><span class="kv-k">{esc(k)}</span><span class="kv-v">{esc(v)}</span></div>'
        for k, v in items
    )
    render_pay = "".join(
        f'<tr><th>{esc(k)}</th><td class="{"bonus" if is_bonus else ""}">{esc(v)}</td></tr>'
        for k, v, is_bonus in payment_rows
    )

    accent_badge_bg = "rgba(244,63,94,0.18)" if void else "rgba(16,185,129,0.18)"
    accent_badge_border = "rgba(251,113,133,0.55)" if void else "rgba(52,211,153,0.55)"
    accent_badge_color = "#fda4af" if void else "#6ee7b7"
    seal_color = "rgba(225,29,72,0.12)" if void else "rgba(6,182,212,0.10)"
    seal_border = "rgba(225,29,72,0.38)" if void else "rgba(6,182,212,0.35)"
    seal_text_color = "#be123c" if void else "#0e7490"

    # Zero <script> tags: 100% compatible with strict CSP (`script-src 'none'`).
    return f"""<!doctype html>
<html lang="{'en' if en else 'vi'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{esc(inv.invoice_code)} · CyberHub Manager</title>
<style>
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0;
    padding: 0;
    font-family: 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif;
    color: #0f172a;
    background-color: #091122;
    background-image:
      radial-gradient(circle at 12% 10%, rgba(6,182,212,0.18), transparent 40%),
      radial-gradient(circle at 88% 90%, rgba(99,102,241,0.18), transparent 42%),
      radial-gradient(rgba(148,163,184,0.14) 1px, transparent 1px);
    background-size: auto, auto, 24px 24px;
    -webkit-font-smoothing: antialiased;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }}
  .page {{
    max-width: 720px;
    margin: 28px auto 40px;
    padding: 0 16px;
  }}
  .print-tip {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
    padding: 10px 16px;
    border-radius: 14px;
    background: rgba(15, 23, 42, 0.85);
    border: 1px solid rgba(56, 189, 248, 0.28);
    color: #cbd5e1;
    font-size: 13px;
  }}
  .print-tip strong {{ color: #38bdf8; }}
  .kbd {{
    display: inline-block;
    padding: 2px 7px;
    border-radius: 6px;
    background: rgba(255,255,255,0.08);
    border: 1px solid rgba(255,255,255,0.18);
    color: #f8fafc;
    font-family: 'JetBrains Mono', Consolas, monospace;
    font-size: 12px;
    font-weight: 700;
  }}
  .sheet {{
    position: relative;
    background: #ffffff;
    border-radius: 22px;
    overflow: hidden;
    box-shadow: 0 28px 70px -18px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(148, 163, 184, 0.22);
  }}
  .top-stripe {{
    height: 5px;
    background: linear-gradient(90deg, #06b6d4 0%, #3b82f6 48%, #a855f7 100%);
  }}
  .hero {{
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 18px;
    padding: 26px 32px 24px;
    background: linear-gradient(135deg, #071124 0%, #0e1e3d 56%, #14264d 100%);
    color: #f8fafc;
    overflow: hidden;
  }}
  .hero::before {{
    content: "";
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(56,189,248,0.06) 1px, transparent 1px),
      linear-gradient(90deg, rgba(56,189,248,0.06) 1px, transparent 1px);
    background-size: 22px 22px;
    pointer-events: none;
  }}
  .brand {{
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 14px;
  }}
  .brand-name {{
    margin: 0;
    font-size: 22px;
    font-weight: 900;
    letter-spacing: -0.02em;
    line-height: 1.1;
  }}
  .brand-name span {{ color: #22d3ee; }}
  .brand-sub {{
    margin: 4px 0 0;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #94a3b8;
  }}
  .doc-meta {{
    position: relative;
    z-index: 1;
    text-align: right;
  }}
  .doc-kind {{
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #38bdf8;
  }}
  .doc-code {{
    margin: 3px 0 8px;
    font-family: 'JetBrains Mono', Consolas, monospace;
    font-size: 26px;
    font-weight: 900;
    letter-spacing: 0.04em;
    color: #ffffff;
  }}
  .status-pill {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 12px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    background: {accent_badge_bg};
    border: 1px solid {accent_badge_border};
    color: {accent_badge_color};
  }}
  .ticket-tear {{
    position: relative;
    height: 22px;
    background: #ffffff;
    display: flex;
    align-items: center;
  }}
  .ticket-tear::before, .ticket-tear::after {{
    content: "";
    position: absolute;
    width: 22px;
    height: 22px;
    border-radius: 999px;
    background: #091122;
    top: 0;
  }}
  .ticket-tear::before {{ left: -11px; }}
  .ticket-tear::after {{ right: -11px; }}
  .ticket-dash {{
    width: 100%;
    margin: 0 22px;
    border-top: 2px dashed #cbd5e1;
  }}
  .content {{
    position: relative;
    padding: 16px 32px 28px;
  }}
  .grid-2 {{
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
    margin-bottom: 22px;
  }}
  .info-card {{
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 14px;
    padding: 14px 16px;
  }}
  .card-title {{
    font-size: 11px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: #0284c7;
    margin: 0 0 10px;
    padding-bottom: 7px;
    border-bottom: 1px solid #e2e8f0;
  }}
  .kv {{
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 10px;
    padding: 4px 0;
    font-size: 13px;
  }}
  .kv-k {{ color: #64748b; font-weight: 500; white-space: nowrap; }}
  .kv-v {{
    color: #0f172a;
    font-weight: 700;
    text-align: right;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
  }}
  .billing-box {{
    border: 1px solid #e2e8f0;
    border-radius: 16px;
    overflow: hidden;
    margin-bottom: 20px;
  }}
  .billing-head {{
    display: flex;
    justify-content: space-between;
    padding: 10px 18px;
    background: #f1f5f9;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #475569;
  }}
  table {{
    width: 100%;
    border-collapse: collapse;
  }}
  th, td {{
    padding: 11px 18px;
    border-bottom: 1px solid #edf2f7;
    font-size: 14px;
    font-variant-numeric: tabular-nums;
  }}
  tr:last-child th, tr:last-child td {{ border-bottom: none; }}
  th {{
    text-align: left;
    font-weight: 500;
    color: #475569;
  }}
  td {{
    text-align: right;
    font-family: 'JetBrains Mono', Consolas, monospace;
    font-weight: 700;
    color: #0f172a;
  }}
  td.bonus {{ color: #059669; }}
  .total-hero {{
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 18px 22px;
    border-radius: 16px;
    background: linear-gradient(135deg, #ecfeff 0%, #eff6ff 55%, #f5f3ff 100%);
    border: 1.5px solid #67e8f9;
    border-left: 6px solid #0891b2;
  }}
  .total-label {{
    font-size: 12px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: #0e7490;
  }}
  .total-sub {{
    margin-top: 3px;
    font-size: 12px;
    color: #475569;
  }}
  .total-amount {{
    font-family: 'JetBrains Mono', Consolas, monospace;
    font-size: 30px;
    font-weight: 900;
    letter-spacing: -0.02em;
    color: #0c4a6e;
    font-variant-numeric: tabular-nums;
  }}
  .verify-row {{
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    margin-top: 22px;
    padding-top: 18px;
    border-top: 1.5px dashed #cbd5e1;
  }}
  .seal {{
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 8px 16px;
    border-radius: 12px;
    border: 2px solid {seal_border};
    background: {seal_color};
    color: {seal_text_color};
    transform: rotate(-3deg);
    font-family: 'JetBrains Mono', Consolas, monospace;
    font-weight: 900;
    letter-spacing: 0.1em;
    font-size: 12px;
  }}
  .seal small {{
    font-size: 9px;
    letter-spacing: 0.14em;
    opacity: 0.85;
    margin-top: 2px;
  }}
  .barcode {{
    text-align: right;
  }}
  .barcode-cap {{
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: #64748b;
    margin-bottom: 4px;
  }}
  footer {{
    background: #f8fafc;
    border-top: 1px solid #e2e8f0;
    padding: 14px 32px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: #64748b;
  }}
  footer strong {{ color: #0f172a; }}
  @media (max-width: 620px) {{
    .hero, .content, footer {{ padding-left: 18px; padding-right: 18px; }}
    .grid-2 {{ grid-template-columns: 1fr; }}
    .doc-meta {{ text-align: left; }}
    .total-amount {{ font-size: 24px; }}
  }}
  @media print {{
    html, body {{ background: #ffffff !important; }}
    .page {{ max-width: none; margin: 0; padding: 0; }}
    .print-tip {{ display: none !important; }}
    .sheet {{ border-radius: 0; box-shadow: none; border: 1px solid #cbd5e1; }}
    .ticket-tear::before, .ticket-tear::after {{ background: #ffffff; border: 1px solid #cbd5e1; }}
    @page {{ size: A5 portrait; margin: 7mm; }}
  }}
</style>
</head>
<body>
  <div class="page">
    <div class="print-tip">
      <span><strong>CyberHub Official E-Receipt</strong> · {esc(inv.invoice_code)}</span>
      <span>{label('In hoặc lưu PDF:', 'Print / Save PDF:')} <span class="kbd">Ctrl + P</span></span>
    </div>
    <main class="sheet">
      <div class="top-stripe"></div>
      <header class="hero">
        <div class="brand">
          {_CYBERHUB_EMBLEM_SVG}
          <div>
            <h1 class="brand-name">CYBERHUB <span>MANAGER</span></h1>
            <p class="brand-sub">{label('HỆ THỐNG PHÒNG MÁY ESPORTS CHUYÊN NGHIỆP', 'ESPORTS ARENA &amp; GAMING LOUNGE')}</p>
          </div>
        </div>
        <div class="doc-meta">
          <div class="doc-kind">{label('BIÊN LAI DỊCH VỤ', 'SERVICE RECEIPT')}</div>
          <div class="doc-code">{esc(inv.invoice_code)}</div>
          <span class="status-pill">{'✕' if void else '✓'} {esc(status_short)}</span>
        </div>
      </header>

      <div class="ticket-tear" aria-hidden="true"><div class="ticket-dash"></div></div>

      <section class="content">
        <div class="grid-2">
          <div class="info-card">
            <h2 class="card-title">{label('Thông tin phiên chơi', 'Session Details')}</h2>
            {render_kv(session_meta)}
          </div>
          <div class="info-card">
            <h2 class="card-title">{label('Hội viên &amp; Xác thực', 'Member &amp; Cashier')}</h2>
            {render_kv(customer_meta)}
          </div>
        </div>

        <div class="billing-box">
          <div class="billing-head">
            <span>{label('Chi tiết thanh toán', 'Billing Breakdown')}</span>
            <span>{label('Số tiền (VND)', 'Amount (VND)')}</span>
          </div>
          <table>{render_pay}</table>
        </div>

        <div class="total-hero">
          <div>
            <div class="total-label">{label('Tổng thanh toán', 'Grand Total')}</div>
            <div class="total-sub">{esc(status_text)}</div>
          </div>
          <div class="total-amount">{money(inv.total_amount)}</div>
        </div>

        <div class="verify-row">
          <div class="seal">
            <span>CYBERHUB</span>
            <small>{esc(seal_text)}</small>
          </div>
          <div class="barcode">
            <div class="barcode-cap">{label('Mã đối soát hóa đơn', 'Invoice Verification Code')}</div>
            {_barcode_svg(inv.invoice_code)}
          </div>
        </div>
      </section>

      <footer>
        <span><strong>CyberHub Manager v2</strong> · {label('Cảm ơn quý khách! Tiền khuyến mãi không quy đổi thành tiền mặt.', 'Thank you! Promotional credit cannot be redeemed for cash.')}</span>
        <span>{label('Hóa đơn điện tử hợp lệ khi đối soát tại quầy.', 'Official digital receipt.')}</span>
      </footer>
    </main>
  </div>
</body>
</html>"""


def invoice_csv(detail):
    inv = detail.invoice
    output = StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(
        [
            "invoice_code",
            "store",
            "customer",
            "status",
            "usage_cost_vnd",
            "bonus_used_vnd",
            "settlement_vnd",
            "created_at",
        ]
    )
    # Prefix spreadsheet formulas in all text cells; amounts remain numeric.
    safe = lambda value: (
        "'" + str(value)
        if str(value).lstrip().startswith(("=", "+", "-", "@"))
        else str(value)
    )
    writer.writerow(
        [
            safe(inv.invoice_code),
            safe(inv.store_name),
            safe(inv.customer_name),
            str(inv.status),
            inv.usage_cost,
            inv.bonus_used,
            inv.settlement_amount,
            inv.created_at.isoformat(),
        ]
    )
    return "\ufeff" + output.getvalue()

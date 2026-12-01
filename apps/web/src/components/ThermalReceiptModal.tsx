import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Printer, Receipt, Sparkles } from "lucide-react";
import { Button, Modal } from "@/components/ui";
import type { ThermalTicketData } from "@/lib/printExport";

interface ThermalReceiptModalProps {
  ticket: ThermalTicketData | null;
  onClose: () => void;
}

type ReceiptMode = "branded" | "thermal";

function CyberHubEmblemSvg({ mono = false, size = 44 }: { mono?: boolean; size?: number }) {
  if (mono) {
    return (
      <svg
        viewBox="0 0 64 64"
        width={size}
        height={size}
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="mx-auto shrink-0"
      >
        <rect
          x="3"
          y="3"
          width="58"
          height="58"
          rx="14"
          fill="#ffffff"
          stroke="#020617"
          strokeWidth="3"
        />
        <path
          d="M12 18 C14 11 21 10 25 16 L32 13 L39 16 C43 10 50 11 52 18 C47 17 44 20 43 24 L46 35 L32 51 L18 35 L21 24 C20 20 17 17 12 18 Z"
          fill="none"
          stroke="#020617"
          strokeWidth="3.2"
          strokeLinejoin="round"
        />
        <path d="M24 29 L29 31 L25 34 Z M40 29 L35 31 L39 34 Z" fill="#020617" />
        <path
          d="M27 40 L32 43 L37 40"
          fill="none"
          stroke="#020617"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="32" cy="22" r="2.4" fill="#020617" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id="ch-emblem-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#22d3ee" />
          <stop offset="55%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#818cf8" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="16"
        fill="#0b1730"
        stroke="url(#ch-emblem-grad)"
        strokeWidth="2.2"
      />
      <path
        d="M12 18 C14 11 21 10 25 16 L32 13 L39 16 C43 10 50 11 52 18 C47 17 44 20 43 24 L46 35 L32 51 L18 35 L21 24 C20 20 17 17 12 18 Z"
        fill="none"
        stroke="url(#ch-emblem-grad)"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <path d="M24 29 L29 31 L25 34 Z M40 29 L35 31 L39 34 Z" fill="#22d3ee" />
      <path
        d="M27 40 L32 43 L37 40"
        fill="none"
        stroke="#a5f3fc"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="22" r="2.2" fill="#38bdf8" />
      <path
        d="M32 15 V19 M26 22 H29 M35 22 H38"
        stroke="#38bdf8"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CyberBarcodeSvg({ code, compact = false }: { code: string; compact?: boolean }) {
  const clean =
    (code || "CYBERHUB")
      .toUpperCase()
      .replace(/[^A-Z0-9\-_]/g, "") || "CYBERHUB";

  const bits: number[] = [1, 0, 1, 1, 0, 1];
  for (let i = 0; i < clean.length; i += 1) {
    const val = clean.charCodeAt(i);
    for (let shift = 0; shift < 7; shift += 1) {
      bits.push((val >> shift) & 1);
    }
    bits.push(0);
  }
  bits.push(1, 1, 0, 1, 0, 1);

  let x = 8;
  const bars: { x: number; w: number; h: number }[] = [];
  bits.forEach((bit, idx) => {
    const w = bit ? 2 : 1.5;
    if (bit) {
      const h = idx < 6 || idx >= bits.length - 6 ? 32 : 28;
      bars.push({ x, w, h });
    }
    x += w + 1.15;
  });
  const totalW = Math.ceil(x + 8);
  const spaced = clean.split("").join(" ");

  return (
    <svg
      viewBox={`0 0 ${totalW} 48`}
      width={Math.min(compact ? 196 : 226, totalW)}
      height={compact ? 40 : 44}
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={`Barcode ${clean}`}
      className="mx-auto block shrink-0"
    >
      {bars.map((b, i) => (
        <rect key={i} x={b.x} y={2} width={b.w} height={b.h} fill="#0f172a" />
      ))}
      <text
        x={totalW / 2}
        y={44}
        textAnchor="middle"
        fontFamily="JetBrains Mono, Consolas, monospace"
        fontSize="9.5"
        fontWeight="700"
        fill="#334155"
      >
        {spaced}
      </text>
    </svg>
  );
}

function getStatusTone(badge?: string): "void" | "paid" | "active" {
  const upper = (badge ?? "").toUpperCase();
  if (upper.includes("VOID") || upper.includes("HỦY") || upper.includes("HOÀN")) {
    return "void";
  }
  if (upper.includes("THANH TOÁN") || upper.includes("PAID")) {
    return "paid";
  }
  return "active";
}

function CyberHubBrandedInvoicePaper({ ticket }: { ticket: ThermalTicketData }) {
  const tone = getStatusTone(ticket.statusBadge);
  const heroSummary = ticket.summary.find((r) => r.bold) ?? ticket.summary[ticket.summary.length - 1];
  const detailSummary = ticket.summary.filter((r) => r !== heroSummary);

  const badgeStyle =
    tone === "void"
      ? "border-rose-400/55 bg-rose-500/20 text-rose-200"
      : tone === "paid"
        ? "border-emerald-400/55 bg-emerald-500/20 text-emerald-200"
        : "border-cyan-400/55 bg-cyan-500/20 text-cyan-200";

  const sealStyle =
    tone === "void"
      ? "border-rose-500/45 bg-rose-500/10 text-rose-700"
      : "border-cyan-600/45 bg-cyan-500/10 text-cyan-800";

  const sealLabel =
    tone === "void"
      ? "VOID · HỦY CHỨNG TỪ"
      : ticket.kind === "KITCHEN_TICKET"
        ? "CYBERHUB · KDS ORDER"
        : "CYBERHUB VERIFIED · PAID";

  return (
    <div className="mx-auto w-full max-w-[600px] overflow-hidden rounded-[20px] border border-slate-200 bg-white text-slate-900 shadow-xl">
      {/* CyberHub Neon Accent Stripe */}
      <div className="h-1.5 bg-gradient-to-r from-cyan-400 via-blue-500 to-fuchsia-500" />

      {/* Dark Esports Hero Header */}
      <div
        className="relative overflow-hidden bg-gradient-to-br from-[#071124] via-[#0e1e3d] to-[#14264d] px-6 py-5 text-white"
        style={{
          backgroundImage:
            "linear-gradient(rgba(56,189,248,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(56,189,248,0.06) 1px, transparent 1px), linear-gradient(135deg, #071124 0%, #0e1e3d 56%, #14264d 100%)",
          backgroundSize: "20px 20px, 20px 20px, 100% 100%",
        }}
      >
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <CyberHubEmblemSvg size={46} />
            <div>
              <div className="text-[20px] font-black tracking-tight leading-none">
                CYBER<span className="text-cyan-400">HUB</span>
              </div>
              <div className="mt-1 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                Gaming &amp; Esports Lounge
              </div>
              <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-cyan-400/25 bg-slate-950/60 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-200">
                {ticket.storeName}
              </div>
            </div>
          </div>

          <div className="text-right">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-cyan-300">
              {ticket.title}
            </div>
            <div className="mt-0.5 font-mono text-[24px] font-black tracking-wide text-white leading-tight">
              {ticket.code}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5">
              {ticket.heroBadge && (
                <span className="rounded-md bg-cyan-400 px-2 py-0.5 font-mono text-[11px] font-black tracking-wider text-slate-950">
                  {ticket.heroBadge}
                </span>
              )}
              {ticket.statusBadge && (
                <span
                  className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${badgeStyle}`}
                >
                  {ticket.statusBadge}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Perforated Gaming Ticket Tear Divider */}
      <div className="relative flex h-5 items-center bg-white">
        <span className="absolute -left-2.5 h-5 w-5 rounded-full border border-slate-200 bg-slate-100" />
        <div className="mx-5 w-full border-t-2 border-dashed border-slate-300" />
        <span className="absolute -right-2.5 h-5 w-5 rounded-full border border-slate-200 bg-slate-100" />
      </div>

      {/* Main Content */}
      <div className="px-6 pt-2 pb-6">
        {ticket.subtitle && (
          <p className="mb-3 text-center text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
            {ticket.subtitle}
          </p>
        )}

        {/* Metadata Cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50/90 px-3.5 py-3">
            <div className="mb-2 border-b border-slate-200 pb-1.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-sky-700">
              Thông tin chứng từ
            </div>
            <div className="space-y-1.5 text-[12px]">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Mã phiếu</span>
                <span className="font-mono font-bold text-slate-900">{ticket.code}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Thời gian</span>
                <span className="font-mono font-semibold text-slate-800 tabular-nums">
                  {ticket.createdAt}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Cơ sở</span>
                <span className="text-right font-semibold text-slate-800">{ticket.storeName}</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/90 px-3.5 py-3">
            <div className="mb-2 border-b border-slate-200 pb-1.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-sky-700">
              Khách hàng &amp; Vận hành
            </div>
            <div className="space-y-1.5 text-[12px]">
              {ticket.meta.map((m) => (
                <div key={m.label} className="flex justify-between gap-2">
                  <span className="shrink-0 text-slate-500">{m.label}</span>
                  <span className="text-right font-bold text-slate-900">{m.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Service Lines Table */}
        <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
          <div className="flex items-center justify-between bg-slate-100 px-4 py-2 text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-600">
            <span>Nội dung dịch vụ</span>
            {ticket.lines.some((l) => l.amount) && <span>Thành tiền</span>}
          </div>
          <div className="divide-y divide-slate-100 bg-white">
            {ticket.lines.map((line, idx) => (
              <div
                key={`${line.label}-${idx}`}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]"
              >
                <span className="font-semibold text-slate-800">
                  {typeof line.qty === "number" && (
                    <span className="mr-2 inline-flex min-w-[26px] justify-center rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-black text-white">
                      x{line.qty}
                    </span>
                  )}
                  {line.label}
                </span>
                {line.amount && (
                  <span className="shrink-0 font-mono font-bold text-slate-900 tabular-nums">
                    {line.amount}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Kitchen Note */}
        {ticket.note && (
          <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-[12px] text-amber-950">
            <span className="font-extrabold uppercase tracking-wider text-amber-800">
              Ghi chú bếp:{" "}
            </span>
            <span className="font-semibold">{ticket.note}</span>
          </div>
        )}

        {/* Summary & Highlighted CyberHub Total Hero */}
        <div className="mt-4 space-y-2">
          {detailSummary.length > 0 && (
            <div className="space-y-1 rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-2.5 text-[12px]">
              {detailSummary.map((row) => (
                <div key={row.label} className="flex justify-between gap-2 text-slate-600">
                  <span>{row.label}</span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          )}

          {heroSummary && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-[#081226] via-[#0e1f3e] to-[#132952] px-5 py-3.5 text-white shadow-sm">
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-cyan-300">
                  {heroSummary.label}
                </div>
                <div className="text-[11px] text-slate-400">
                  Chứng từ điện tử · Hệ thống CyberHub Manager
                </div>
              </div>
              <div className="font-mono text-[22px] font-black tracking-tight text-cyan-300 tabular-nums">
                {heroSummary.value}
              </div>
            </div>
          )}
        </div>

        {/* Official CyberHub Verification Seal + Barcode Footer */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-dashed border-slate-200 pt-4">
          <div className="space-y-2">
            <div
              className={`inline-flex -rotate-2 items-center rounded-lg border-2 border-dashed px-3 py-1 font-mono text-[10px] font-black uppercase tracking-[0.14em] ${sealStyle}`}
            >
              {sealLabel}
            </div>
            <div className="max-w-[290px] text-[11px] leading-relaxed text-slate-600">
              {ticket.footer}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2">
            <CyberBarcodeSvg code={ticket.code} />
          </div>
        </div>
      </div>
    </div>
  );
}

function ThermalTicketPaper({ ticket }: { ticket: ThermalTicketData }) {
  return (
    <div className="mx-auto w-[302px] rounded-xl border border-slate-300 bg-white px-4 py-5 font-mono text-[12px] leading-relaxed text-slate-950 shadow-md">
      {/* CyberHub Monochrome Thermal Brand Header */}
      <div className="border-b-2 border-dashed border-slate-900 pb-3 text-center">
        <CyberHubEmblemSvg mono size={36} />
        <div className="mt-1.5 inline-block rounded bg-slate-950 px-2.5 py-0.5 text-[11px] font-black uppercase tracking-[0.16em] text-white">
          CYBERHUB MANAGER
        </div>
        <div className="mt-1 text-[13px] font-extrabold uppercase tracking-wide">
          {ticket.storeName}
        </div>
        <div className="mt-0.5 text-[13px] font-black uppercase">{ticket.title}</div>
        {ticket.subtitle && <div className="text-[10px] text-slate-600">{ticket.subtitle}</div>}
        {ticket.heroBadge && (
          <div className="mt-2 inline-block rounded bg-slate-950 px-3.5 py-1 text-[16px] font-black tracking-wider text-white">
            {ticket.heroBadge}
          </div>
        )}
      </div>

      {/* Metadata */}
      <div className="space-y-1 border-b border-dashed border-slate-400 py-2.5 text-[11px]">
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Mã phiếu:</span>
          <strong className="text-right font-bold">{ticket.code}</strong>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Thời gian:</span>
          <span className="text-right">{ticket.createdAt}</span>
        </div>
        {ticket.meta.map((m) => (
          <div key={m.label} className="flex justify-between gap-2">
            <span className="text-slate-600">{m.label}:</span>
            <span className="text-right font-semibold">{m.value}</span>
          </div>
        ))}
      </div>

      {/* Line items */}
      <div className="space-y-1.5 border-b border-dashed border-slate-400 py-2.5">
        <div className="flex justify-between text-[10px] font-bold uppercase text-slate-500">
          <span>Nội dung</span>
          {ticket.lines.some((l) => l.amount) && <span>Thành tiền</span>}
        </div>
        {ticket.lines.map((line, idx) => (
          <div key={`${line.label}-${idx}`} className="flex items-start justify-between gap-2">
            <span className="font-semibold">
              {typeof line.qty === "number" && (
                <span className="mr-1.5 inline-block rounded bg-slate-950 px-1.5 py-0.2 text-[11px] font-black text-white">
                  x{line.qty}
                </span>
              )}
              {line.label}
            </span>
            {line.amount && <span className="shrink-0 tabular-nums">{line.amount}</span>}
          </div>
        ))}
      </div>

      {/* Kitchen Note */}
      {ticket.note && (
        <div className="my-2.5 rounded border-2 border-slate-950 bg-slate-100 px-2.5 py-2 text-[11px]">
          <div className="font-black uppercase">GHI CHÚ BẾP:</div>
          <div className="mt-0.5 font-semibold">{ticket.note}</div>
        </div>
      )}

      {/* Totals */}
      <div className="space-y-1 border-b-2 border-dashed border-slate-900 py-2.5">
        {ticket.summary.map((row) => (
          <div
            key={row.label}
            className={
              row.bold
                ? "mt-1 flex justify-between border-t border-slate-400 pt-1.5 text-[14px] font-black"
                : "flex justify-between text-[11px]"
            }
          >
            <span>{row.label}</span>
            <span className="tabular-nums">{row.value}</span>
          </div>
        ))}
      </div>

      {/* Status, Barcode & Footer */}
      <div className="pt-3 text-center">
        {ticket.statusBadge && (
          <div className="mb-2 inline-block rounded border-2 border-slate-950 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider">
            {ticket.statusBadge}
          </div>
        )}
        <div className="my-1.5">
          <CyberBarcodeSvg code={ticket.code} compact />
        </div>
        <div className="text-[11px] text-slate-700">{ticket.footer}</div>
        <div className="mt-2 text-[10px] tracking-widest text-slate-400">
          - - - - - - - ✂ - - - - - - -
        </div>
      </div>
    </div>
  );
}

export function ThermalReceiptModal({ ticket, onClose }: ThermalReceiptModalProps) {
  const [mode, setMode] = useState<ReceiptMode>("branded");

  useEffect(() => {
    if (ticket) {
      setMode(ticket.kind === "KITCHEN_TICKET" ? "thermal" : "branded");
    }
  }, [ticket]);

  useEffect(() => {
    const cleanup = () => {
      document.body.classList.remove("ch-printing-receipt", "ch-print-a5");
    };
    window.addEventListener("afterprint", cleanup);
    return () => {
      window.removeEventListener("afterprint", cleanup);
      cleanup();
    };
  }, []);

  function handlePrint() {
    document.body.classList.add("ch-printing-receipt");
    if (mode === "branded") {
      document.body.classList.add("ch-print-a5");
    } else {
      document.body.classList.remove("ch-print-a5");
    }
    window.print();
    // Fallback cleanup for browsers that don't fire `afterprint` reliably
    window.setTimeout(() => {
      document.body.classList.remove("ch-printing-receipt", "ch-print-a5");
    }, 1500);
  }

  return (
    <>
      <Modal
        open={Boolean(ticket)}
        onClose={onClose}
        maxWidthClass="max-w-2xl"
        title={ticket ? `Hóa đơn CyberHub — ${ticket.code}` : "Xem trước & In hóa đơn"}
        subtitle={
          mode === "branded"
            ? "Mẫu hóa đơn nhận diện thương hiệu CyberHub (khổ A5 / xuất PDF chất lượng cao)."
            : "Mẫu phiếu in nhiệt khổ 80mm tối ưu tương phản cho Xprinter, Epson TM-T82 & Bếp KDS."
        }
      >
        {ticket && (
          <div className="space-y-4">
            {/* Template Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-elevated/70 p-1.5">
              <div className="flex flex-1 gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode("branded")}
                  className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-bold transition cursor-pointer ${
                    mode === "branded"
                      ? "bg-slate-950 text-cyan-300 shadow-sm ring-1 ring-cyan-500/40"
                      : "text-fg-muted hover:text-fg"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Hóa đơn CyberHub (A5 / PDF)
                </button>
                <button
                  type="button"
                  onClick={() => setMode("thermal")}
                  className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-bold transition cursor-pointer ${
                    mode === "thermal"
                      ? "bg-slate-950 text-cyan-300 shadow-sm ring-1 ring-cyan-500/40"
                      : "text-fg-muted hover:text-fg"
                  }`}
                >
                  <Receipt className="h-3.5 w-3.5" />
                  Phiếu nhiệt 80mm
                </button>
              </div>
            </div>

            {/* Live Preview Stage */}
            <div className="max-h-[60vh] overflow-y-auto rounded-2xl border border-border bg-slate-950/[0.04] px-3 py-4 dark:bg-slate-950/60">
              {mode === "branded" ? (
                <CyberHubBrandedInvoicePaper ticket={ticket} />
              ) : (
                <ThermalTicketPaper ticket={ticket} />
              )}
            </div>

            {/* Action Footer */}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>
                Đóng
              </Button>
              <Button variant="primary" onClick={handlePrint}>
                <Printer className="h-4 w-4" />
                {mode === "branded" ? "In hóa đơn CyberHub (A5)" : "In phiếu nhiệt 80mm"}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Dedicated print-only portal shown strictly during @media print */}
      {ticket &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id="cyberhub-thermal-print-root"
            data-print-mode={mode}
            className="hidden"
            aria-hidden="true"
          >
            {mode === "branded" ? (
              <CyberHubBrandedInvoicePaper ticket={ticket} />
            ) : (
              <ThermalTicketPaper ticket={ticket} />
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

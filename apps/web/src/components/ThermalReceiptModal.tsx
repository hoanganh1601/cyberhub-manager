import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Printer } from "lucide-react";
import { Button, Modal } from "@/components/ui";
import type { ThermalTicketData } from "@/lib/printExport";

interface ThermalReceiptModalProps {
  ticket: ThermalTicketData | null;
  onClose: () => void;
}

function ThermalTicketPaper({ ticket }: { ticket: ThermalTicketData }) {
  return (
    <div className="mx-auto w-[302px] rounded-xl border border-slate-300 bg-white px-4 py-5 font-mono text-[12px] leading-relaxed text-slate-950 shadow-md">
      {/* Header */}
      <div className="border-b border-dashed border-slate-400 pb-3 text-center">
        <div className="text-[14px] font-extrabold uppercase tracking-wide">{ticket.storeName}</div>
        <div className="mt-0.5 text-[13px] font-bold uppercase">{ticket.title}</div>
        {ticket.subtitle && <div className="text-[11px] text-slate-600">{ticket.subtitle}</div>}
        {ticket.heroBadge && (
          <div className="mt-2 inline-block rounded border-2 border-slate-950 px-3 py-0.5 text-[16px] font-black tracking-wider">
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
                <span className="mr-1.5 inline-block rounded bg-slate-900 px-1.5 py-0.2 text-[11px] font-black text-white">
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
        <div className="my-2.5 rounded border border-slate-900 bg-slate-100 px-2.5 py-2 text-[11px]">
          <div className="font-extrabold uppercase">GHI CHÚ BẾP:</div>
          <div className="mt-0.5 font-semibold">{ticket.note}</div>
        </div>
      )}

      {/* Totals */}
      <div className="space-y-1 border-b border-dashed border-slate-400 py-2.5">
        {ticket.summary.map((row) => (
          <div
            key={row.label}
            className={
              row.bold
                ? "mt-1 flex justify-between border-t border-slate-300 pt-1.5 text-[14px] font-black"
                : "flex justify-between text-[11px]"
            }
          >
            <span>{row.label}</span>
            <span className="tabular-nums">{row.value}</span>
          </div>
        ))}
      </div>

      {/* Status & Footer */}
      <div className="pt-3 text-center">
        {ticket.statusBadge && (
          <div className="mb-1.5 inline-block rounded border border-slate-800 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider">
            {ticket.statusBadge}
          </div>
        )}
        <div className="text-[11px] text-slate-700">{ticket.footer}</div>
        <div className="mt-2 text-[10px] tracking-widest text-slate-400">
          - - - - - - - ✂ - - - - - - -
        </div>
      </div>
    </div>
  );
}

export function ThermalReceiptModal({ ticket, onClose }: ThermalReceiptModalProps) {
  useEffect(() => {
    const cleanup = () => document.body.classList.remove("ch-printing-receipt");
    window.addEventListener("afterprint", cleanup);
    return () => {
      window.removeEventListener("afterprint", cleanup);
      cleanup();
    };
  }, []);

  function handlePrint() {
    document.body.classList.add("ch-printing-receipt");
    window.print();
    // Fallback cleanup for browsers that don't fire `afterprint` reliably
    window.setTimeout(() => {
      document.body.classList.remove("ch-printing-receipt");
    }, 1500);
  }

  return (
    <>
      <Modal
        open={Boolean(ticket)}
        onClose={onClose}
        title={ticket ? `Xem trước bản in 80mm — ${ticket.code}` : "In phiếu 80mm"}
        subtitle="Định dạng giấy in nhiệt chuẩn khổ 80mm (tương thích Xprinter, Epson TM-T82 và in PDF)."
      >
        {ticket && (
          <div className="space-y-4">
            <div className="max-h-[62vh] overflow-y-auto rounded-2xl border border-border bg-surface-elevated/65 py-4">
              <ThermalTicketPaper ticket={ticket} />
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>
                Đóng
              </Button>
              <Button variant="primary" onClick={handlePrint}>
                <Printer className="h-4 w-4" />
                In phiếu 80mm
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Dedicated print-only portal shown strictly during @media print */}
      {ticket &&
        typeof document !== "undefined" &&
        createPortal(
          <div id="cyberhub-thermal-print-root" className="hidden" aria-hidden="true">
            <ThermalTicketPaper ticket={ticket} />
          </div>,
          document.body,
        )}
    </>
  );
}

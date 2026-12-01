import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  QrCode,
  Radio,
  ShieldCheck,
  Sparkles,
  XCircle,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import type { PaymentIntentDTO } from "@cyberhub/api-contract";
import { Button, Modal } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useSse } from "@/lib/sse";
import { cn, formatVnd } from "@/lib/utils";

interface VietQrPaymentModalProps {
  intent: PaymentIntentDTO | null;
  allowManualConfirm?: boolean;
  onSettled?: (intent: PaymentIntentDTO) => void;
  onClose: () => void;
}

const SETTLED_VIA_LABEL: Record<string, string> = {
  WEBHOOK_SEPAY: "Tự động qua Webhook SePay",
  WEBHOOK_PAYOS: "Tự động qua Webhook PayOS",
  WEBHOOK_GENERIC: "Tự động qua Bank Webhook",
  DEMO_WEBHOOK: "Tự động qua Webhook (Demo)",
  MANUAL_STAFF: "Thu ngân xác nhận tại quầy",
};

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((new Date(expiresAtIso).getTime() - nowMs) / 1000));
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function VietQrPaymentModal({
  intent: initialIntent,
  allowManualConfirm = false,
  onSettled,
  onClose,
}: VietQrPaymentModalProps) {
  const qc = useQueryClient();
  const { lastEvent, status: sseStatus } = useSse();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notifiedPaidId, setNotifiedPaidId] = useState<number | null>(null);

  const intentId = initialIntent?.id ?? null;

  const liveQuery = useQuery({
    queryKey: ["payment-intent", intentId],
    queryFn: () => api.payments.getIntent(intentId!),
    enabled: Boolean(intentId),
    initialData: initialIntent ?? undefined,
    refetchInterval: (query) => {
      const st = query.state.data?.status;
      return st === "PENDING" || st === "UNDERPAID" ? 4000 : false;
    },
  });

  const current = liveQuery.data ?? initialIntent;

  // Tick countdown clock every second while pending
  useEffect(() => {
    if (!current || (current.status !== "PENDING" && current.status !== "UNDERPAID")) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [current?.id, current?.status]);

  // React instantly to Realtime SSE `payment.intent_updated`
  useEffect(() => {
    if (!intentId || !lastEvent || lastEvent.event !== "payment.intent_updated") return;
    if (Number(lastEvent.payload.intent_id) === intentId) {
      void qc.invalidateQueries({ queryKey: ["payment-intent", intentId] });
    }
  }, [intentId, lastEvent, qc]);

  // Notify parent once when intent transitions to PAID
  useEffect(() => {
    if (current && current.status === "PAID" && notifiedPaidId !== current.id) {
      setNotifiedPaidId(current.id);
      void qc.invalidateQueries({ queryKey: ["customers"] });
      void qc.invalidateQueries({ queryKey: ["pos"] });
      void qc.invalidateQueries({ queryKey: ["portal"] });
      void qc.invalidateQueries({ queryKey: ["revenue"] });
      onSettled?.(current);
    }
  }, [current, notifiedPaidId, onSettled, qc]);

  const manualConfirmMutation = useMutation({
    mutationFn: () => api.payments.confirmManual(current!.id),
    onSuccess: (res) => {
      if (res.intent) {
        qc.setQueryData(["payment-intent", res.intent.id], res.intent);
      }
      toast.success(`Đã xác nhận thanh toán chuyển khoản ${current?.code}`);
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể xác nhận giao dịch"),
  });

  const simulateWebhookMutation = useMutation({
    mutationFn: (customAmount?: number) =>
      api.payments.simulateWebhook(current!.id, customAmount ? { amount: customAmount } : {}),
    onSuccess: (res) => {
      if (res.intent) {
        qc.setQueryData(["payment-intent", res.intent.id], res.intent);
      }
      if (res.outcome === "SETTLED") {
        toast.success(`Webhook ngân hàng đã tự động duyệt mã ${current?.code}!`);
      } else if (res.outcome === "UNDERPAID") {
        toast.warning("Webhook phát hiện chuyển thiếu tiền — hệ thống đã chặn tự duyệt!");
      }
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể giả lập webhook"),
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.payments.cancelIntent(current!.id),
    onSuccess: (updated) => {
      qc.setQueryData(["payment-intent", updated.id], updated);
      toast.info(`Đã hủy mã VietQR ${updated.code}`);
      onClose();
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể hủy mã QR"),
  });

  function copyField(key: string, value: string, label: string) {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    toast.success(`Đã sao chép ${label}`);
    window.setTimeout(() => setCopiedKey(null), 1800);
  }

  function downloadQrSvg() {
    if (!current) return;
    const pad = 4;
    const vb = current.qr_size + pad * 2;
    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${vb} ${vb}" width="512" height="512" shape-rendering="crispEdges">`,
      `<rect x="${-pad}" y="${-pad}" width="${vb}" height="${vb}" fill="#ffffff"/>`,
      `<path d="${current.qr_path}" fill="#000000"/>`,
      `</svg>`,
    ].join("");
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `CyberHub-VietQR-${current.code}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const isPending = current?.status === "PENDING";
  const isPaid = current?.status === "PAID";
  const isUnderpaid = current?.status === "UNDERPAID";
  const isEnded = current?.status === "EXPIRED" || current?.status === "CANCELLED";

  return (
    <Modal
      open={Boolean(initialIntent)}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      title={
        current
          ? current.purpose === "POS_ORDER"
            ? `VietQR Thanh toán POS — ${current.pos_order_code ?? current.code}`
            : `VietQR Nạp ví — ${current.customer_name}`
          : "Thanh toán VietQR"
      }
      subtitle="Quét mã chuẩn NAPAS 24/7 trên mọi ứng dụng ngân hàng VN · Tự động đối soát qua Realtime SSE."
    >
      {current && (
        <div className="space-y-3">
          {/* Status Header Pill */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-elevated/70 px-3.5 py-2 text-xs">
            <div className="flex items-center gap-2">
              {isPaid ? (
                <span className="inline-flex items-center gap-1.5 font-bold text-emerald-600 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  ĐÃ THANH TOÁN THÀNH CÔNG
                </span>
              ) : isUnderpaid ? (
                <span className="inline-flex items-center gap-1.5 font-bold text-amber-600 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4" />
                  CHUYỂN THIẾU TIỀN — CHỜ ĐỐI SOÁT
                </span>
              ) : isEnded ? (
                <span className="inline-flex items-center gap-1.5 font-bold text-rose-600 dark:text-rose-300">
                  <XCircle className="h-4 w-4" />
                  {current.status === "EXPIRED" ? "MÃ QR ĐÃ HẾT HẠN" : "MÃ QR ĐÃ HỦY"}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-bold text-cyan-600 dark:text-cyan-300">
                  <span className="h-2 w-2 rounded-full bg-cyan-400 animate-pulse" />
                  ĐANG CHỜ CHUYỂN KHOẢN
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 font-mono">
              {isPending && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2 py-0.5 font-bold text-fg tabular-nums">
                  <Clock className="h-3.5 w-3.5 text-amber-500" />
                  {formatCountdown(current.expires_at, nowMs)}
                </span>
              )}
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold",
                  sseStatus === "live"
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                    : "bg-amber-500/15 text-amber-600 dark:text-amber-300",
                )}
              >
                <Radio className="h-3 w-3" />
                {sseStatus === "live" ? "SSE Live" : "Auto-sync"}
              </span>
            </div>
          </div>

          {/* PAID Celebration State */}
          {isPaid ? (
            <div className="rounded-3xl border border-emerald-500/40 bg-gradient-to-br from-emerald-500/15 via-cyan-500/10 to-slate-900/10 p-6 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-500 ring-4 ring-emerald-500/20">
                <CheckCircle2 className="h-9 w-9" />
              </div>
              <h3 className="mt-3 font-display text-xl font-black text-fg">
                Thanh toán VietQR thành công!
              </h3>
              <p className="mt-1 font-mono text-2xl font-black text-emerald-600 dark:text-emerald-300 tabular-nums">
                +{formatVnd(current.received_amount || current.expected_amount)}
              </p>
              <div className="mt-4 space-y-1.5 rounded-2xl border border-border bg-surface/90 p-3.5 text-left text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-fg-muted">Mã đối soát</span>
                  <span className="font-mono font-bold text-fg">{current.code}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-fg-muted">Hình thức xác nhận</span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-300">
                    {SETTLED_VIA_LABEL[current.settled_via ?? ""] ?? current.settled_via ?? "Đã xác nhận"}
                  </span>
                </div>
                {current.external_tx_id && (
                  <div className="flex justify-between gap-2">
                    <span className="text-fg-muted">Mã tham chiếu ngân hàng</span>
                    <span className="font-mono font-semibold text-fg">{current.external_tx_id}</span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* CyberHub Branded VietQR Ticket Card */
            <div className="overflow-hidden rounded-2xl border border-cyan-500/30 bg-gradient-to-br from-[#071124] via-[#0d1c39] to-[#132247] text-white shadow-xl">
              <div className="h-1 bg-gradient-to-r from-cyan-400 via-sky-500 to-fuchsia-500" />
              <div className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-400/35">
                      <QrCode className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="text-xs font-black tracking-wide">
                        CYBER<span className="text-cyan-400">HUB</span> · VIETQR 24/7
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Chuẩn NAPAS EMVCo · Tự động đối soát
                      </div>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-cyan-200">
                    <Building2 className="h-3.5 w-3.5" />
                    {current.bank_short_name} · {current.bank_bin}
                  </span>
                </div>

                {isUnderpaid && (
                  <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                    <div>
                      <strong>Phát hiện chuyển thiếu tiền:</strong> Ngân hàng báo nhận{" "}
                      <span className="font-mono font-bold text-amber-200">
                        {formatVnd(current.received_amount)}
                      </span>{" "}
                      / yêu cầu{" "}
                      <span className="font-mono font-bold text-white">
                        {formatVnd(current.expected_amount)}
                      </span>
                      . Hệ thống đã chặn tự duyệt để bảo vệ quỹ — vui lòng kiểm tra với thu ngân.
                    </div>
                  </div>
                )}

                <div className="mt-3.5 grid grid-cols-1 items-center gap-4 sm:grid-cols-12">
                  {/* Genuine Scannable NAPAS VietQR SVG (4-module ISO quiet zone + crispEdges) */}
                  <div className="flex flex-col items-center sm:col-span-5">
                    <div className="relative rounded-2xl bg-white p-2.5 shadow-[0_12px_32px_-8px_rgba(34,211,238,0.45)]">
                      <svg
                        viewBox={`-4 -4 ${current.qr_size + 8} ${current.qr_size + 8}`}
                        className="h-48 w-48"
                        shapeRendering="crispEdges"
                        role="img"
                        aria-label={`Mã VietQR ${current.code}`}
                      >
                        <rect
                          x={-4}
                          y={-4}
                          width={current.qr_size + 8}
                          height={current.qr_size + 8}
                          fill="#ffffff"
                        />
                        <path d={current.qr_path} fill="#000000" />
                      </svg>
                    </div>
                    <button
                      type="button"
                      onClick={downloadQrSvg}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-400/40 hover:text-cyan-200 cursor-pointer"
                    >
                      <Download className="h-3 w-3" />
                      Tải ảnh mã QR
                    </button>
                  </div>

                  {/* Copyable Bank Transfer Details */}
                  <div className="space-y-2 text-xs sm:col-span-7">
                    <div className="rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Ngân hàng nhận
                      </div>
                      <div className="mt-0.5 truncate font-semibold text-white">
                        {current.bank_name}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Số tài khoản · Chủ TK
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                          <span className="font-mono text-sm font-black tracking-wide text-white">
                            {current.account_number}
                          </span>
                          <span className="truncate text-[11px] font-semibold text-slate-300">
                            {current.account_holder}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyField("acc", current.account_number, "số tài khoản")}
                        className="shrink-0 rounded-lg border border-white/15 bg-white/[0.08] p-1.5 text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-300 cursor-pointer"
                        title="Sao chép số tài khoản"
                      >
                        {copiedKey === "acc" ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Số tiền chính xác
                        </div>
                        <div className="mt-0.5 font-mono text-lg font-black leading-tight text-cyan-300 tabular-nums">
                          {formatVnd(current.expected_amount)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          copyField("amt", String(current.expected_amount), "số tiền chuyển khoản")
                        }
                        className="shrink-0 rounded-lg border border-white/15 bg-white/[0.08] p-1.5 text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-300 cursor-pointer"
                        title="Sao chép số tiền"
                      >
                        {copiedKey === "amt" ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-xl border border-cyan-400/45 bg-cyan-500/15 px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-200">
                          Nội dung CK (bắt buộc giữ nguyên)
                        </div>
                        <div className="mt-0.5 truncate font-mono text-sm font-black tracking-wider text-white">
                          {current.transfer_content}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          copyField("memo", current.transfer_content, "nội dung chuyển khoản")
                        }
                        className="shrink-0 rounded-lg border border-cyan-300/40 bg-cyan-400/20 p-1.5 text-cyan-100 transition hover:bg-cyan-400/35 cursor-pointer"
                        title="Sao chép nội dung chuyển khoản"
                      >
                        {copiedKey === "memo" ? (
                          <Check className="h-3.5 w-3.5 text-emerald-300" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Demo Bank Webhook Simulator (strictly shown only in Demo mode while not yet settled) */}
          {current.demo_mode && (isPending || isUnderpaid) && (
            <div className="rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/[0.07] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-fuchsia-400" />
                    <span className="font-bold text-fg">
                      Mô phỏng Webhook Ngân hàng (DEMO)
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-fg-muted">
                    Tách mã <code className="font-mono text-fg">{current.code}</code> → ACID transaction → SSE Realtime.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={simulateWebhookMutation.isPending}
                    onClick={() =>
                      simulateWebhookMutation.mutate(
                        Math.max(1000, Math.floor(current.expected_amount / 2)),
                      )
                    }
                    title="Kiểm thử cơ chế chặn tự duyệt khi khách cố tình chuyển thiếu tiền"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                    Thử chuyển thiếu
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={simulateWebhookMutation.isPending}
                    onClick={() => simulateWebhookMutation.mutate(undefined)}
                  >
                    <Zap className="h-3.5 w-3.5" />
                    {simulateWebhookMutation.isPending
                      ? "Đang gửi..."
                      : "Giả lập NH báo có"}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* Action Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
            <div>
              {(isPending || isUnderpaid) && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={cancelMutation.isPending}
                  onClick={() => cancelMutation.mutate()}
                  className="text-rose-500 hover:bg-rose-500/10"
                >
                  Hủy mã QR
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {allowManualConfirm && (isPending || isUnderpaid) && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={manualConfirmMutation.isPending}
                  onClick={() => manualConfirmMutation.mutate()}
                >
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  {manualConfirmMutation.isPending
                    ? "Đang xác nhận..."
                    : "Thu ngân xác nhận đã nhận"}
                </Button>
              )}
              <Button size="sm" variant={isPaid ? "primary" : "secondary"} onClick={onClose}>
                {isPaid ? "Hoàn tất" : "Đóng"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

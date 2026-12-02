import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  Monitor,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  ShieldAlert,
  User,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { InvoiceRefund, InvoiceSummary } from "@cyberhub/api-contract";
import { ThermalReceiptModal } from "@/components/ThermalReceiptModal";
import { Button, Modal, Skeleton, VndInput } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  buildInvoiceThermalTicket,
  downloadExcelCsv,
  type ThermalTicketData,
} from "@/lib/printExport";
import { cn, formatDateTime, formatVnd } from "@/lib/utils";

export function BillingRefundsPage() {
  const { actor, can } = useAuth();
  const [activeTab, setActiveTab] = useState<"invoices" | "refunds">("invoices");
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | "PAID" | "VOID">("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceSummary | null>(null);
  const [printTicket, setPrintTicket] = useState<ThermalTicketData | null>(null);
  const [refundInvoice, setRefundInvoice] = useState<InvoiceSummary | null>(null);
  const [decideTarget, setDecideTarget] = useState<{
    refund: InvoiceRefund;
    approve: boolean;
  } | null>(null);

  const invoicesQuery = useQuery({
    queryKey: ["invoices", keyword, statusFilter, dateFrom, dateTo],
    queryFn: () =>
      api.invoices.list({
        keyword: keyword.trim() || undefined,
        status: statusFilter || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
      }),
  });

  const refundsQuery = useQuery({
    queryKey: ["refunds"],
    queryFn: () => api.refunds.list(),
  });

  const items = invoicesQuery.data ?? [];
  const refunds = refundsQuery.data ?? [];
  const pendingRefundCount = refunds.filter((r) => r.status === "PENDING").length;
  const canDecideRefund =
    actor?.role === "MANAGER" || actor?.role === "DIRECTOR" || actor?.role === "ADMIN";

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium text-cyan-600 dark:text-cyan-400">
            <ReceiptText className="h-4 w-4" />
            <span>Hóa đơn &amp; Hoàn tiền 2 lớp (Maker-Checker)</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">
            Quản lý hóa đơn &amp; Hoàn tiền
          </h1>
          <p className="mt-1.5 text-sm text-fg-muted">
            Tra cứu chứng từ thanh toán, lập đề nghị hoàn tiền về ví/tiền mặt và duyệt kiểm soát 2
            người độc lập (SoD).
          </p>
        </div>

        {/* Tab switcher */}
        <div className="inline-flex rounded-xl border border-border bg-surface p-1">
          <button
            type="button"
            onClick={() => setActiveTab("invoices")}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer",
              activeTab === "invoices"
                ? "bg-surface-elevated text-fg shadow-xs"
                : "text-fg-muted hover:text-fg",
            )}
          >
            <ReceiptText className="h-4 w-4" />
            Danh sách hóa đơn
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("refunds")}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer",
              activeTab === "refunds"
                ? "bg-surface-elevated text-fg shadow-xs"
                : "text-fg-muted hover:text-fg",
            )}
          >
            <RotateCcw className="h-4 w-4" />
            Duyệt hoàn tiền
            {pendingRefundCount > 0 && (
              <span className="rounded-full bg-amber-500/20 px-2 py-0.5 font-mono text-xs font-bold text-amber-500">
                {pendingRefundCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === "invoices" ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface/85 p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                <input
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="Mã hóa đơn, khách hàng..."
                  className="h-10 w-64 rounded-xl border border-border bg-surface-elevated/75 pl-10 pr-3.5 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                title="Từ ngày"
                className="h-10 rounded-xl border border-border bg-surface-elevated px-3 font-mono text-xs text-fg focus:border-cyan-500 focus:outline-none"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                title="Đến ngày"
                className="h-10 rounded-xl border border-border bg-surface-elevated px-3 font-mono text-xs text-fg focus:border-cyan-500 focus:outline-none"
              />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as "" | "PAID" | "VOID")}
                className="h-10 rounded-xl border border-border bg-surface-elevated px-3 text-sm font-medium text-fg focus:border-cyan-500 focus:outline-none cursor-pointer"
              >
                <option value="">Tất cả trạng thái</option>
                <option value="PAID">Đã thanh toán (PAID)</option>
                <option value="VOID">Đã hủy / Đã hoàn (VOID)</option>
              </select>
            </div>

            {can("export_invoice") && (
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={items.length === 0}
                  onClick={() => {
                    downloadExcelCsv(
                      `cyberhub-hoa-don-${dateFrom || "all"}-${dateTo || "now"}.csv`,
                      [
                        "Mã hóa đơn",
                        "Cơ sở",
                        "Khách hàng",
                        "Thu ngân",
                        "Thời gian",
                        "Tiền giờ (VND)",
                        "Thu bổ sung (VND)",
                        "Khuyến mãi (VND)",
                        "Tổng thanh toán (VND)",
                        "Trạng thái",
                      ],
                      items.map((inv) => [
                        inv.invoice_code,
                        inv.store_name,
                        inv.customer_name,
                        inv.employee_name,
                        formatDateTime(inv.created_at),
                        inv.usage_cost,
                        inv.settlement_amount,
                        inv.bonus_used,
                        inv.total_amount,
                        inv.status,
                      ]),
                    );
                    toast.success(`Đã xuất ${items.length} hóa đơn sang CSV (chuẩn Excel UTF-8)`);
                  }}
                >
                  <Download className="h-4 w-4 text-cyan-500" />
                  Xuất Excel CSV ({items.length})
                </Button>
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-elevated/60 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                    <th className="px-4 py-3.5">Mã hóa đơn</th>
                    <th className="px-4 py-3.5">Khách hàng / Thu ngân</th>
                    <th className="px-4 py-3.5">Thời gian</th>
                    <th className="px-4 py-3.5 text-right">Tổng tiền</th>
                    <th className="px-4 py-3.5 text-center">Trạng thái</th>
                    <th className="px-4 py-3.5 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {invoicesQuery.isLoading ? (
                    Array.from({ length: 5 }).map((_, i) => (
                      <tr key={i}>
                        <td colSpan={6} className="px-4 py-3">
                          <Skeleton className="h-9" />
                        </td>
                      </tr>
                    ))
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-sm text-fg-muted">
                        Không có hóa đơn nào phù hợp điều kiện lọc.
                      </td>
                    </tr>
                  ) : (
                    items.map((inv) => (
                      <tr
                        key={inv.invoice_id}
                        className="transition-colors hover:bg-surface-elevated/40"
                      >
                        <td className="px-4 py-3.5 font-mono text-sm font-semibold text-fg">
                          {inv.invoice_code}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="font-semibold text-fg">{inv.customer_name}</div>
                          <div className="font-mono text-xs text-fg-subtle">
                            {inv.store_name} • {inv.employee_name}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-fg-muted tabular-nums">
                          {formatDateTime(inv.created_at)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-sm font-bold text-fg tabular-nums">
                          {formatVnd(inv.total_amount)}
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <span
                            className={cn(
                              "inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold",
                              inv.status === "PAID"
                                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                : "bg-rose-500/12 text-rose-600 dark:text-rose-300",
                            )}
                          >
                            {inv.status}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex justify-end gap-1.5">
                            {inv.status === "PAID" && inv.usage_cost > 0 && can("operate") && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setRefundInvoice(inv)}
                              >
                                <RotateCcw className="h-3.5 w-3.5 text-amber-500" />
                                Hoàn tiền
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Xem trước & in hóa đơn CyberHub (A5 / phiếu nhiệt 80mm)"
                              onClick={() => setPrintTicket(buildInvoiceThermalTicket(inv))}
                            >
                              <Printer className="h-3.5 w-3.5 text-cyan-500" />
                              In hóa đơn
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSelectedInvoice(inv)}
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Xem
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* Maker-Checker Refund Queue */
        <div className="space-y-4">
          <div className="flex items-center gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] px-4 py-3 text-sm text-fg-muted">
            <ShieldAlert className="h-4.5 w-4.5 shrink-0 text-amber-500" />
            <span>
              Nguyên tắc <strong className="text-fg">Maker-Checker (SoD)</strong>: Người phê duyệt
              hoàn tiền bắt buộc phải là Quản lý / Giám đốc <strong className="text-fg">khác</strong>{" "}
              người lập yêu cầu. Khi duyệt, hóa đơn chuyển <code className="font-mono">VOID</code>{" "}
              và hoàn tiền tự động vào sổ cái.
            </span>
          </div>

          <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-elevated/60 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                    <th className="px-4 py-3.5">Mã yêu cầu / HĐ</th>
                    <th className="px-4 py-3.5">Khách hàng &amp; Lý do</th>
                    <th className="px-4 py-3.5">Người lập (Maker)</th>
                    <th className="px-4 py-3.5 text-right">Số tiền &amp; Kênh</th>
                    <th className="px-4 py-3.5 text-center">Trạng thái</th>
                    <th className="px-4 py-3.5 text-right">Phê duyệt (Checker)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {refundsQuery.isLoading ? (
                    <tr>
                      <td colSpan={6} className="p-4">
                        <Skeleton className="h-14" />
                      </td>
                    </tr>
                  ) : refunds.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-14 text-center text-sm text-fg-muted">
                        Chưa có yêu cầu hoàn tiền nào tại cơ sở này.
                      </td>
                    </tr>
                  ) : (
                    refunds.map((ref) => {
                      const isSelf = actor?.employee_id === ref.requested_by;
                      return (
                        <tr
                          key={ref.refund_id}
                          className="transition-colors hover:bg-surface-elevated/40"
                        >
                          <td className="px-4 py-3.5">
                            <div className="font-mono text-sm font-bold text-fg">
                              {ref.refund_code}
                            </div>
                            <div className="font-mono text-xs text-fg-subtle">{ref.invoice_code}</div>
                          </td>
                          <td className="px-4 py-3.5 max-w-xs">
                            <div className="font-semibold text-fg">{ref.customer_name}</div>
                            <div className="truncate text-xs text-fg-muted">{ref.reason}</div>
                            {ref.decision_note && (
                              <div className="mt-0.5 text-xs italic text-fg-subtle">
                                Ghi chú duyệt: {ref.decision_note}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="text-sm text-fg">{ref.requested_by_name}</div>
                            <div className="font-mono text-xs text-fg-subtle">
                              {formatDateTime(ref.requested_at)}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <div className="font-mono text-sm font-bold text-amber-600 dark:text-amber-300 tabular-nums">
                              {formatVnd(ref.amount)}
                            </div>
                            <div className="font-mono text-xs text-fg-subtle">
                              {ref.refund_method === "WALLET"
                                ? "Hoàn vào Ví"
                                : ref.refund_method === "CASH"
                                  ? "Tiền mặt"
                                  : "Chuyển khoản"}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-center">
                            <span
                              className={cn(
                                "inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold",
                                ref.status === "PENDING" &&
                                  "bg-amber-500/15 text-amber-600 dark:text-amber-300",
                                ref.status === "APPROVED" &&
                                  "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
                                ref.status === "REJECTED" &&
                                  "bg-rose-500/15 text-rose-600 dark:text-rose-300",
                              )}
                            >
                              {ref.status}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            {ref.status === "PENDING" ? (
                              !canDecideRefund ? (
                                <span className="text-xs text-fg-subtle">Chờ quản lý duyệt</span>
                              ) : isSelf ? (
                                <span className="inline-flex rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-600 dark:text-amber-300">
                                  Chờ quản lý khác duyệt (SoD)
                                </span>
                              ) : (
                                <div className="flex justify-end gap-1.5">
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => setDecideTarget({ refund: ref, approve: true })}
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Duyệt
                                  </Button>
                                  <Button
                                    variant="danger"
                                    size="sm"
                                    onClick={() => setDecideTarget({ refund: ref, approve: false })}
                                  >
                                    <XCircle className="h-3.5 w-3.5" />
                                    Từ chối
                                  </Button>
                                </div>
                              )
                            ) : (
                              <div className="text-xs text-fg-subtle">
                                {ref.decided_by_name} • {formatDateTime(ref.decided_at)}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <InvoiceDetailModal
        summary={selectedInvoice}
        canVoid={can("view_revenue")}
        onPrintThermal={(ticket) => {
          setSelectedInvoice(null);
          setPrintTicket(ticket);
        }}
        onClose={() => setSelectedInvoice(null)}
      />
      <ThermalReceiptModal ticket={printTicket} onClose={() => setPrintTicket(null)} />
      <RequestRefundModal
        invoice={refundInvoice}
        onClose={() => setRefundInvoice(null)}
        onSubmitted={() => setActiveTab("refunds")}
      />
      <DecideRefundModal target={decideTarget} onClose={() => setDecideTarget(null)} />
    </div>
  );
}

function InvoiceDetailModal({
  summary,
  canVoid,
  onPrintThermal,
  onClose,
}: {
  summary: InvoiceSummary | null;
  canVoid: boolean;
  onPrintThermal: (ticket: ThermalTicketData) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();

  const detailQuery = useQuery({
    queryKey: ["invoice-detail", summary?.invoice_id],
    queryFn: () => api.invoices.get(summary!.invoice_id),
    enabled: Boolean(summary),
  });

  const voidMutation = useMutation({
    mutationFn: () => api.invoices.voidInvoice(summary!.invoice_id),
    onSuccess: (res) => {
      toast.success(`Đã hủy hóa đơn ${res.invoice.invoice_code}`);
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
      void queryClient.invalidateQueries({ queryKey: ["revenue"] });
      onClose();
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể hủy hóa đơn"),
  });

  const detail = detailQuery.data;
  const isPaid = detail?.invoice.status === "PAID";

  return (
    <Modal
      open={Boolean(summary)}
      onClose={onClose}
      maxWidthClass="max-w-xl"
      title={summary ? `Hóa đơn ${summary.invoice_code}` : "Chi tiết hóa đơn"}
      subtitle={summary ? `${summary.customer_name} • ${summary.store_name}` : undefined}
    >
      {detailQuery.isLoading || !detail ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : (
        <div className="space-y-4 text-sm">
          {/* CyberHub Branded Digital Receipt Card */}
          <div className="overflow-hidden rounded-2xl border border-cyan-500/25 bg-gradient-to-br from-surface-elevated/95 via-surface to-surface-elevated/80 shadow-lg dark:from-[#091326] dark:via-[#0d1a33] dark:to-[#112242]">
            <div className="h-1 bg-gradient-to-r from-cyan-400 via-sky-500 to-fuchsia-500" />
            <div className="space-y-4 p-4 sm:p-5">
              {/* Hero Header: Receipt ID, Status Badge & Total Amount */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 pb-3.5 dark:border-white/10">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/12 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
                      <ReceiptText className="h-3 w-3" />
                      CyberHub Receipt
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ring-inset",
                        isPaid
                          ? "bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/30"
                          : "bg-rose-500/12 text-rose-700 ring-rose-500/25 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/30",
                      )}
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          isPaid ? "bg-emerald-500" : "bg-rose-500",
                        )}
                      />
                      {isPaid ? "ĐÃ THANH TOÁN" : "ĐÃ HỦY (VOID)"}
                    </span>
                  </div>
                  <div className="font-mono text-xs text-fg-muted">
                    Lập lúc {formatDateTime(detail.invoice.created_at)}
                  </div>
                </div>

                <div className="text-left sm:text-right">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-fg-subtle">
                    Tổng thanh toán
                  </div>
                  <div className="font-mono text-2xl font-black leading-tight text-cyan-600 tabular-nums dark:text-cyan-300">
                    {formatVnd(detail.invoice.total_amount)}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-fg-muted tabular-nums">
                    {detail.billed_minutes} phút · {formatVnd(detail.session.hourly_rate)}/giờ
                  </div>
                </div>
              </div>

              {/* 2x2 Structured Metadata Grid */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-border/70 bg-surface/70 px-3 py-2.5 dark:border-white/10 dark:bg-slate-950/50">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-fg-subtle">
                    <User className="h-3 w-3 text-cyan-500" />
                    Khách hàng
                  </div>
                  <div className="mt-0.5 truncate font-semibold text-fg">
                    {detail.invoice.customer_name}
                  </div>
                </div>

                <div className="rounded-xl border border-border/70 bg-surface/70 px-3 py-2.5 dark:border-white/10 dark:bg-slate-950/50">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-fg-subtle">
                    <Building2 className="h-3 w-3 text-sky-500" />
                    Cơ sở · Thu ngân
                  </div>
                  <div className="mt-0.5 truncate font-semibold text-fg">
                    {detail.invoice.store_name}
                  </div>
                  <div className="truncate text-[11px] text-fg-muted">
                    Thu ngân: {detail.invoice.employee_name}
                  </div>
                </div>

                <div className="rounded-xl border border-border/70 bg-surface/70 px-3 py-2.5 dark:border-white/10 dark:bg-slate-950/50">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-fg-subtle">
                    <Monitor className="h-3 w-3 text-fuchsia-500" />
                    Máy trạm · Mã phiên
                  </div>
                  <div className="mt-0.5 font-mono font-bold text-fg">
                    {detail.session.machine_code}{" "}
                    <span className="font-normal text-fg-subtle">•</span>{" "}
                    <span className="text-cyan-600 dark:text-cyan-300">
                      {detail.session.session_code}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-border/70 bg-surface/70 px-3 py-2.5 dark:border-white/10 dark:bg-slate-950/50">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-fg-subtle">
                    <Clock className="h-3 w-3 text-amber-500" />
                    Khung giờ sử dụng
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-fg tabular-nums">
                    {formatDateTime(detail.session.started_at)} → {formatDateTime(detail.ended_at)}
                  </div>
                </div>
              </div>

              {/* Financial Breakdown with Receipt-Style Dashed Divider */}
              <div className="space-y-2 border-t border-dashed border-border-strong/80 pt-3.5 dark:border-white/15">
                <div className="flex items-center justify-between text-xs sm:text-sm">
                  <span className="text-fg-muted">Tiền giờ sử dụng ({detail.billed_minutes} phút)</span>
                  <span className="font-mono font-semibold text-fg tabular-nums">
                    {formatVnd(detail.invoice.usage_cost)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs sm:text-sm">
                  <span className="text-fg-muted">Khuyến mãi đã áp dụng</span>
                  <span
                    className={cn(
                      "font-mono font-semibold tabular-nums",
                      detail.invoice.bonus_used > 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-fg-muted",
                    )}
                  >
                    {detail.invoice.bonus_used > 0
                      ? `-${formatVnd(detail.invoice.bonus_used)}`
                      : formatVnd(0)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs sm:text-sm">
                  <span className="text-fg-muted">Thu bổ sung tại quầy</span>
                  <span className="font-mono font-semibold text-fg tabular-nums">
                    {formatVnd(detail.invoice.settlement_amount)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-border/70 pt-2.5 text-sm font-bold sm:text-base dark:border-white/10">
                  <span className="text-fg">Tổng cộng hóa đơn</span>
                  <span className="font-mono text-lg font-black text-cyan-600 tabular-nums dark:text-cyan-300">
                    {formatVnd(detail.invoice.total_amount)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Tier 1: Document Print & Export Bar (3 symmetrical, single-line controls) */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Button
              variant="primary"
              size="sm"
              className="w-full"
              onClick={() => onPrintThermal(buildInvoiceThermalTicket(detail.invoice, detail))}
            >
              <Printer className="h-4 w-4" />
              In hóa đơn
            </Button>
            <a
              href={api.invoices.exportUrl(detail.invoice.invoice_id, "html")}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3.5 text-[13px] font-medium text-cyan-700 transition hover:border-cyan-400/60 hover:bg-cyan-500/20 dark:text-cyan-300"
            >
              <ExternalLink className="h-4 w-4 shrink-0" />
              Bản HTML / PDF
            </a>
            <a
              href={api.invoices.exportUrl(detail.invoice.invoice_id, "csv")}
              download={`${detail.invoice.invoice_code}.csv`}
              className="inline-flex h-9 w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-border bg-surface-elevated px-3.5 text-[13px] font-medium text-fg transition hover:border-border-strong hover:bg-surface hover:text-cyan-500"
            >
              <Download className="h-4 w-4 shrink-0" />
              Tải CSV
            </a>
          </div>

          {/* Tier 2: Footer Controls (Destructive Void cleanly isolated on left, Close on right) */}
          <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3">
            <div>
              {canVoid && isPaid && (
                <Button
                  variant="danger"
                  size="sm"
                  disabled={voidMutation.isPending}
                  onClick={() => voidMutation.mutate()}
                >
                  <Ban className="h-3.5 w-3.5" />
                  {voidMutation.isPending ? "Đang hủy..." : "Hủy nhanh (VOID)"}
                </Button>
              )}
            </div>
            <Button variant="secondary" size="sm" onClick={onClose}>
              Đóng
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function RequestRefundModal({
  invoice,
  onClose,
  onSubmitted,
}: {
  invoice: InvoiceSummary | null;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<"WALLET" | "CASH" | "TRANSFER">("WALLET");
  const [reason, setReason] = useState("");

  const effectiveAmount = amount > 0 ? amount : invoice?.usage_cost ?? 0;

  const createMutation = useMutation({
    mutationFn: () =>
      api.refunds.request(invoice!.invoice_id, {
        amount: effectiveAmount,
        refund_method: method,
        reason: reason.trim(),
      }),
    onSuccess: (res) => {
      toast.success(`Đã tạo yêu cầu hoàn tiền ${res.refund_code}`, {
        description: "Yêu cầu đang chờ Quản lý / Giám đốc khác phê duyệt.",
      });
      void queryClient.invalidateQueries({ queryKey: ["refunds"] });
      setAmount(0);
      setReason("");
      onClose();
      onSubmitted();
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể tạo yêu cầu hoàn tiền"),
  });

  return (
    <Modal
      open={Boolean(invoice)}
      onClose={onClose}
      title={invoice ? `Đề nghị hoàn tiền — ${invoice.invoice_code}` : "Hoàn tiền"}
      subtitle={
        invoice ? `${invoice.customer_name} • Tối đa ${formatVnd(invoice.usage_cost)}` : undefined
      }
    >
      <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-fg">Số tiền hoàn (VND)</label>
          <div className="relative">
            <VndInput
              value={effectiveAmount || ""}
              onValueChange={(raw) => setAmount(Number(raw) || 0)}
              placeholder="50.000"
              className="h-10 w-full rounded-xl border border-border bg-surface-elevated pl-3.5 pr-9 font-mono text-sm font-bold text-fg focus:border-cyan-500 focus:outline-none"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-fg-subtle">
              ₫
            </span>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-fg">Kênh hoàn tiền</label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["WALLET", "Cộng lại Ví"],
                ["CASH", "Tiền mặt"],
                ["TRANSFER", "Chuyển khoản"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setMethod(val)}
                className={cn(
                  "rounded-xl border py-2 text-xs font-semibold transition cursor-pointer",
                  method === val
                    ? "border-cyan-500 bg-cyan-500/15 text-fg"
                    : "border-border bg-surface-elevated/60 text-fg-muted hover:text-fg",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-fg">
            Lý do hoàn tiền (tối thiểu 5 ký tự)
          </label>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="VD: Máy bị treo nguồn đột ngột, hoàn lại tiền giờ cho khách..."
            className="w-full rounded-xl border border-border bg-surface-elevated p-3 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Hủy
          </Button>
          <Button
            variant="primary"
            disabled={
              createMutation.isPending ||
              reason.trim().length < 5 ||
              effectiveAmount <= 0 ||
              effectiveAmount > (invoice?.usage_cost ?? 0)
            }
            onClick={() => createMutation.mutate()}
          >
            <RotateCcw className="h-4 w-4" />
            {createMutation.isPending ? "Đang gửi..." : "Gửi yêu cầu duyệt"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function DecideRefundModal({
  target,
  onClose,
}: {
  target: { refund: InvoiceRefund; approve: boolean } | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");

  const decideMutation = useMutation({
    mutationFn: () =>
      api.refunds.decide(target!.refund.refund_id, {
        approve: target!.approve,
        decision_note: note.trim(),
      }),
    onSuccess: (res) => {
      toast.success(
        res.status === "APPROVED"
          ? `Đã duyệt hoàn ${formatVnd(res.amount)} cho ${res.customer_name}`
          : `Đã từ chối yêu cầu ${res.refund_code}`,
      );
      void queryClient.invalidateQueries({ queryKey: ["refunds"] });
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      void queryClient.invalidateQueries({ queryKey: ["revenue"] });
      setNote("");
      onClose();
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể xử lý yêu cầu"),
  });

  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title={
        target
          ? target.approve
            ? `Phê duyệt hoàn tiền — ${target.refund.refund_code}`
            : `Từ chối yêu cầu — ${target.refund.refund_code}`
          : "Phê duyệt"
      }
      subtitle={
        target
          ? `${target.refund.customer_name} • ${formatVnd(target.refund.amount)} (${target.refund.refund_method})`
          : undefined
      }
    >
      <div className="space-y-4">
        {target?.approve && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-fg">
            Xác nhận duyệt sẽ chuyển hóa đơn{" "}
            <strong className="font-mono">{target.refund.invoice_code}</strong> sang{" "}
            <strong className="font-mono">VOID</strong>
            {target.refund.refund_method === "WALLET"
              ? ` và cộng ngay ${formatVnd(target.refund.amount)} vào ví khách hàng.`
              : ` và ghi nhận chi hoàn ${target.refund.refund_method}.`}
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-sm font-medium text-fg">
            Ghi chú phê duyệt {!target?.approve ? "(bắt buộc)" : "(tùy chọn)"}
          </label>
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              target?.approve ? "Đã kiểm tra chứng từ / camera quầy..." : "Nêu lý do từ chối..."
            }
            className="w-full rounded-xl border border-border bg-surface-elevated p-3 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button
            variant={target?.approve ? "primary" : "danger"}
            disabled={decideMutation.isPending || (!target?.approve && note.trim().length < 3)}
            onClick={() => decideMutation.mutate()}
          >
            {decideMutation.isPending
              ? "Đang xử lý..."
              : target?.approve
                ? "Xác nhận duyệt hoàn tiền"
                : "Xác nhận từ chối"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

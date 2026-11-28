import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Eye, ReceiptText, Search } from "lucide-react";
import { toast } from "sonner";
import type { InvoiceSummary } from "@cyberhub/api-contract";
import { Button, Modal, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDateTime, formatVnd } from "@/lib/utils";

export function InvoicesPage() {
  const { can } = useAuth();
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | "PAID" | "VOID">("");
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceSummary | null>(null);

  const invoicesQuery = useQuery({
    queryKey: ["invoices", keyword, statusFilter],
    queryFn: () =>
      api.invoices.list({
        keyword: keyword.trim() || undefined,
        status: statusFilter || undefined,
      }),
  });

  const items = invoicesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-cyan-600 dark:text-cyan-400">
            <ReceiptText className="h-3.5 w-3.5" />
            <span>Hóa đơn & Kiểm soát</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-fg">Quản lý hóa đơn</h1>
          <p className="mt-1 text-xs text-fg-muted">
            Tra cứu chứng từ thanh toán phiên chơi, tiền giờ, khuyến mãi và thao tác hủy kiểm soát.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Mã hóa đơn, máy, khách..."
              className="h-9 w-56 rounded-xl border border-border bg-surface pl-9 pr-3 text-xs text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "" | "PAID" | "VOID")}
            className="h-9 rounded-xl border border-border bg-surface px-3 text-xs font-medium text-fg focus:border-cyan-500 focus:outline-none cursor-pointer"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="PAID">Đã thanh toán (PAID)</option>
            <option value="VOID">Đã hủy (VOID)</option>
          </select>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-elevated/60 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                <th className="px-4 py-3">Mã hóa đơn</th>
                <th className="px-4 py-3">Khách hàng / Máy</th>
                <th className="px-4 py-3">Thời gian</th>
                <th className="px-4 py-3 text-right">Tổng tiền</th>
                <th className="px-4 py-3 text-center">Trạng thái</th>
                <th className="px-4 py-3 text-right">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {invoicesQuery.isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="px-4 py-3">
                      <Skeleton className="h-8" />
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
                    <td className="px-4 py-3.5 font-mono text-xs font-semibold text-fg">
                      {inv.invoice_code}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-fg">{inv.customer_name}</div>
                      <div className="font-mono text-[11px] text-fg-subtle">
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
                          "inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                          inv.status === "PAID"
                            ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                            : "bg-rose-500/12 text-rose-600 dark:text-rose-300",
                        )}
                      >
                        {inv.status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedInvoice(inv)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Xem
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <InvoiceDetailModal
        summary={selectedInvoice}
        canVoid={can("view_revenue")}
        onClose={() => setSelectedInvoice(null)}
      />
    </div>
  );
}

function InvoiceDetailModal({
  summary,
  canVoid,
  onClose,
}: {
  summary: InvoiceSummary | null;
  canVoid: boolean;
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

  return (
    <Modal
      open={Boolean(summary)}
      onClose={onClose}
      title={summary ? `Hóa đơn ${summary.invoice_code}` : "Chi tiết hóa đơn"}
      subtitle={summary ? `${summary.customer_name} • ${summary.store_name}` : undefined}
    >
      {detailQuery.isLoading || !detail ? (
        <Skeleton className="h-44" />
      ) : (
        <div className="space-y-4 text-xs">
          <div className="space-y-2 rounded-2xl border border-border bg-surface-elevated/60 p-4">
            <div className="flex justify-between">
              <span className="text-fg-muted">Cơ sở</span>
              <span className="font-medium text-fg">{detail.invoice.store_name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-fg-muted">Máy / Mã phiên</span>
              <span className="font-mono text-fg">
                {detail.session.machine_code} • {detail.session.session_code}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-fg-muted">Bắt đầu — Kết thúc</span>
              <span className="font-mono text-fg tabular-nums">
                {formatDateTime(detail.session.started_at)} → {formatDateTime(detail.ended_at)}
              </span>
            </div>
            <div className="flex justify-between border-t border-border pt-2">
              <span className="text-fg-muted">Tiền giờ</span>
              <span className="font-mono font-semibold text-fg tabular-nums">
                {formatVnd(detail.invoice.usage_cost)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-fg-muted">Thu bổ sung tại quầy</span>
              <span className="font-mono font-semibold text-fg tabular-nums">
                {formatVnd(detail.invoice.settlement_amount)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-fg-muted">Khuyến mãi áp dụng</span>
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {formatVnd(detail.invoice.bonus_used)}
              </span>
            </div>
            <div className="flex justify-between border-t border-border pt-2 text-sm font-bold">
              <span className="text-fg">Tổng cộng</span>
              <span className="font-mono text-cyan-600 dark:text-cyan-300 tabular-nums">
                {formatVnd(detail.invoice.total_amount)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            {canVoid && detail.invoice.status === "PAID" ? (
              <Button
                variant="danger"
                size="sm"
                disabled={voidMutation.isPending}
                onClick={() => voidMutation.mutate()}
              >
                <Ban className="h-3.5 w-3.5" />
                {voidMutation.isPending ? "Đang hủy..." : "Hủy hóa đơn (VOID)"}
              </Button>
            ) : (
              <span />
            )}
            <Button variant="secondary" onClick={onClose}>
              Đóng
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

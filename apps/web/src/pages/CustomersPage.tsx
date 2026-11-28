import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, PlusCircle, Search, Sparkles, Users, Wallet } from "lucide-react";
import { toast } from "sonner";
import type { Customer } from "@cyberhub/api-contract";
import { Button, Modal, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDateTime, formatVnd } from "@/lib/utils";

const QUICK_AMOUNTS = [50_000, 100_000, 200_000, 500_000];

export function CustomersPage() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [topUpTarget, setTopUpTarget] = useState<Customer | null>(null);
  const [historyTarget, setHistoryTarget] = useState<Customer | null>(null);

  const customersQuery = useQuery({
    queryKey: ["customers", search],
    queryFn: () => api.customers.list(search),
  });

  const items = customersQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium text-cyan-600 dark:text-cyan-400">
            <Users className="h-4 w-4" />
            <span>Hội viên &amp; Ví trả trước</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">
            Khách hàng &amp; Quản trị ví
          </h1>
          <p className="mt-1.5 text-sm text-fg-muted">
            Tách bạch số dư tiền mặt và thưởng khuyến mãi, tự động áp dụng ưu đãi khi nạp ví.
          </p>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên, SĐT, mã khách..."
            className="h-10 w-full rounded-xl border border-border bg-surface pl-10 pr-3.5 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-elevated/60 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                <th className="px-4 py-3">Hội viên</th>
                <th className="px-4 py-3">Tài khoản</th>
                <th className="px-4 py-3 text-right">Tiền mặt</th>
                <th className="px-4 py-3 text-right">Khuyến mãi</th>
                <th className="px-4 py-3 text-right">Tổng ví</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {customersQuery.isLoading ? (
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
                    Chưa tìm thấy hội viên nào phù hợp.
                  </td>
                </tr>
              ) : (
                items.map((c) => (
                  <tr key={c.customer_id} className="transition-colors hover:bg-surface-elevated/40">
                    <td className="px-4 py-3.5">
                      <div className="font-semibold text-fg">{c.full_name}</div>
                      <div className="font-mono text-[11px] text-fg-subtle">
                        {c.customer_code} • {c.phone}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-mono text-xs text-fg">@{c.username}</div>
                      <span
                        className={cn(
                          "mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold",
                          c.account_status === "ACTIVE"
                            ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"
                            : "bg-rose-500/12 text-rose-600 dark:text-rose-300",
                        )}
                      >
                        {c.account_status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs text-fg-muted tabular-nums">
                      {formatVnd(c.cash_balance)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs text-amber-600 dark:text-amber-300 tabular-nums">
                      {formatVnd(c.bonus_balance)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {formatVnd(c.balance)}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setHistoryTarget(c)}
                          title="Lịch sử giao dịch"
                        >
                          <History className="h-3.5 w-3.5" />
                        </Button>
                        {can("operate_wallet") && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => setTopUpTarget(c)}
                          >
                            <PlusCircle className="h-3.5 w-3.5" />
                            Nạp ví
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <TopUpModal customer={topUpTarget} onClose={() => setTopUpTarget(null)} />
      <TransactionHistoryModal customer={historyTarget} onClose={() => setHistoryTarget(null)} />
    </div>
  );
}

function TopUpModal({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState(100_000);
  const [method, setMethod] = useState<"CASH" | "TRANSFER">("CASH");

  const quoteQuery = useQuery({
    queryKey: ["topup-quote", customer?.customer_id, amount],
    queryFn: () => api.customers.previewTopUp(customer!.customer_id, amount),
    enabled: Boolean(customer && amount >= 10_000),
  });

  const topUpMutation = useMutation({
    mutationFn: () => api.customers.topUp(customer!.customer_id, { amount, method }),
    onSuccess: (res) => {
      toast.success(`Đã nạp thành công vào ví ${customer?.full_name}`, {
        description: `Số dư mới: ${formatVnd(res.balance_after)}`,
      });
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      onClose();
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể nạp tiền"),
  });

  const quote = quoteQuery.data;

  return (
    <Modal
      open={Boolean(customer)}
      onClose={onClose}
      title={customer ? `Nạp ví — ${customer.full_name}` : "Nạp ví"}
      subtitle={customer ? `Số dư hiện tại: ${formatVnd(customer.balance)}` : undefined}
    >
      <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-fg-muted">Mệnh giá nạp (VND)</label>
          <input
            type="number"
            min={10000}
            step={10000}
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value) || 0)}
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3 font-mono text-sm font-semibold text-fg tabular-nums focus:border-cyan-500 focus:outline-none"
          />
          <div className="mt-2 grid grid-cols-4 gap-2">
            {QUICK_AMOUNTS.map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setAmount(val)}
                className={cn(
                  "rounded-lg border py-1.5 font-mono text-xs font-medium transition cursor-pointer tabular-nums",
                  amount === val
                    ? "border-cyan-500 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300"
                    : "border-border bg-surface-elevated/60 text-fg-muted hover:text-fg",
                )}
              >
                {val / 1000}k
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {(["CASH", "TRANSFER"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMethod(m)}
              className={cn(
                "rounded-xl border py-2 text-xs font-semibold transition cursor-pointer",
                method === m
                  ? "border-cyan-500 bg-cyan-500/12 text-fg"
                  : "border-border bg-surface-elevated/50 text-fg-muted hover:text-fg",
              )}
            >
              {m === "CASH" ? "Tiền mặt" : "Chuyển khoản"}
            </button>
          ))}
        </div>

        {quote && (
          <div className="space-y-1.5 rounded-2xl border border-border bg-surface-elevated/60 p-4 text-xs">
            <div className="flex justify-between">
              <span className="text-fg-muted">Tiền nạp gốc</span>
              <span className="font-mono font-semibold text-fg tabular-nums">
                {formatVnd(quote.amount)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="flex items-center gap-1 text-amber-600 dark:text-amber-300">
                <Sparkles className="h-3.5 w-3.5" />
                Khuyến mãi {quote.promotion_name ? `(${quote.promotion_name})` : ""}
              </span>
              <span className="font-mono font-semibold text-amber-600 dark:text-amber-300 tabular-nums">
                +{formatVnd(quote.bonus_amount)}
              </span>
            </div>
            <div className="flex justify-between border-t border-border pt-2 text-sm font-bold">
              <span className="text-fg">Tổng cộng vào ví</span>
              <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                {formatVnd(quote.total_credit)}
              </span>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button
            variant="primary"
            disabled={amount < 10_000 || topUpMutation.isPending}
            onClick={() => topUpMutation.mutate()}
          >
            <Wallet className="h-3.5 w-3.5" />
            {topUpMutation.isPending ? "Đang nạp..." : "Xác nhận nạp tiền"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function TransactionHistoryModal({
  customer,
  onClose,
}: {
  customer: Customer | null;
  onClose: () => void;
}) {
  const txQuery = useQuery({
    queryKey: ["customer-transactions", customer?.customer_id],
    queryFn: () => api.customers.transactions(customer!.customer_id),
    enabled: Boolean(customer),
  });

  return (
    <Modal
      open={Boolean(customer)}
      onClose={onClose}
      title={customer ? `Lịch sử ví — ${customer.full_name}` : "Lịch sử ví"}
      subtitle={customer ? `Mã tài khoản ${customer.account_code}` : undefined}
      maxWidthClass="max-w-2xl"
    >
      <div className="max-h-[420px] space-y-2 overflow-y-auto">
        {txQuery.isLoading ? (
          <Skeleton className="h-32" />
        ) : (txQuery.data ?? []).length === 0 ? (
          <div className="py-10 text-center text-sm text-fg-muted">Chưa có giao dịch ví nào.</div>
        ) : (
          (txQuery.data ?? []).map((tx) => (
            <div
              key={tx.transaction_id}
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated/50 px-3.5 py-2.5 text-xs"
            >
              <div>
                <div className="font-semibold text-fg">{tx.type}</div>
                <div className="font-mono text-[11px] text-fg-subtle">
                  {tx.transaction_code} • {formatDateTime(tx.created_at)}
                </div>
              </div>
              <div className="text-right">
                <div
                  className={cn(
                    "font-mono text-sm font-bold tabular-nums",
                    tx.amount >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-500",
                  )}
                >
                  {tx.amount >= 0 ? "+" : ""}
                  {formatVnd(tx.amount)}
                </div>
                <div className="font-mono text-[11px] text-fg-subtle">
                  {tx.method} • {tx.employee_name}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Eye,
  EyeOff,
  History,
  Lock,
  Pencil,
  PlusCircle,
  QrCode,
  Search,
  Sparkles,
  Unlock,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import type { Customer, PaymentIntentDTO } from "@cyberhub/api-contract";
import { VietQrPaymentModal } from "@/components/VietQrPaymentModal";
import { Button, Modal, Skeleton, VndInput } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDateTime, formatVnd } from "@/lib/utils";

const QUICK_AMOUNTS = [50_000, 100_000, 200_000, 500_000];

export function CustomersWalletPage() {
  const { can } = useAuth();
  const queryClient = useQueryClient();

  const [rawSearch, setRawSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Customer | null>(null);
  const [topUpTarget, setTopUpTarget] = useState<Customer | null>(null);
  const [historyTarget, setHistoryTarget] = useState<Customer | null>(null);
  const [activeVietQr, setActiveVietQr] = useState<PaymentIntentDTO | null>(null);
  const [revealedPhones, setRevealedPhones] = useState<Record<number, string>>({});
  const [revealingId, setRevealingId] = useState<number | null>(null);

  async function handleToggleRevealPhone(customer: Customer) {
    if (revealedPhones[customer.customer_id]) {
      setRevealedPhones((prev) => {
        const next = { ...prev };
        delete next[customer.customer_id];
        return next;
      });
      return;
    }
    setRevealingId(customer.customer_id);
    try {
      const res = await api.customers.revealPhone(customer.customer_id);
      setRevealedPhones((prev) => ({ ...prev, [customer.customer_id]: res.phone }));
      toast.info(`Đã mở xem SĐT ${customer.full_name} (đã ghi Audit Log)`);
    } catch (err) {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể hiển thị SĐT");
    } finally {
      setRevealingId(null);
    }
  }

  // Smooth 220ms search debounce
  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedSearch(rawSearch), 220);
    return () => window.clearTimeout(id);
  }, [rawSearch]);

  const customersQuery = useQuery({
    queryKey: ["customers", debouncedSearch],
    queryFn: () => api.customers.list(debouncedSearch),
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ id, next }: { id: number; next: "ACTIVE" | "INACTIVE" }) =>
      api.customers.setStatus(id, next),
    onSuccess: (updated) => {
      toast.success(
        updated.customer_status === "ACTIVE"
          ? `Đã mở khóa tài khoản ${updated.full_name}`
          : `Đã khóa tài khoản ${updated.full_name}`,
      );
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể đổi trạng thái"),
  });

  const allItems = customersQuery.data ?? [];
  const items = useMemo(() => {
    if (statusFilter === "ALL") return allItems;
    return allItems.filter((c) => c.customer_status === statusFilter);
  }, [allItems, statusFilter]);

  const totals = useMemo(() => {
    let balance = 0;
    let bonus = 0;
    let locked = 0;
    for (const c of allItems) {
      balance += c.balance;
      bonus += c.bonus_balance;
      if (c.customer_status !== "ACTIVE" || c.account_status !== "ACTIVE") locked += 1;
    }
    return { count: allItems.length, balance, bonus, locked };
  }, [allItems]);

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
            Đăng ký hội viên tại quầy, cập nhật hồ sơ, khóa/mở tài khoản, nạp ví tự tính khuyến mãi
            và đối soát lịch sử sổ cái.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {can("create_customers") && (
            <Button variant="primary" size="md" onClick={() => setCreateOpen(true)}>
              <UserPlus className="h-4 w-4" />
              Thêm hội viên
            </Button>
          )}
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-surface p-4">
          <div className="text-xs font-medium text-fg-muted">Tổng hội viên</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-fg tabular-nums">
            {totals.count}
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-4">
          <div className="text-xs font-medium text-fg-muted">Tổng số dư ví hội viên</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {formatVnd(totals.balance)}
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-4">
          <div className="text-xs font-medium text-fg-muted">Số dư khuyến mãi (Bonus)</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-amber-600 dark:text-amber-300 tabular-nums">
            {formatVnd(totals.bonus)}
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-4">
          <div className="text-xs font-medium text-fg-muted">Tài khoản đang khóa</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-rose-500 tabular-nums">
            {totals.locked}
          </div>
        </div>
      </div>

      {/* Filter toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface/85 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
          <input
            value={rawSearch}
            onChange={(e) => setRawSearch(e.target.value)}
            placeholder="Tìm tên, SĐT, mã khách hoặc username..."
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated/75 pl-10 pr-3.5 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1.5">
          {(
            [
              ["ALL", "Tất cả"],
              ["ACTIVE", "Đang hoạt động"],
              ["INACTIVE", "Đã khóa"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setStatusFilter(val)}
              className={cn(
                "rounded-xl px-3.5 py-2 text-sm font-medium transition cursor-pointer",
                statusFilter === val
                  ? "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 ring-1 ring-cyan-500/30"
                  : "text-fg-muted hover:bg-surface-elevated hover:text-fg",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-elevated/60 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                <th className="px-4 py-3.5">Hội viên</th>
                <th className="px-4 py-3.5">Tài khoản</th>
                <th className="px-4 py-3.5 text-right">Tiền mặt</th>
                <th className="px-4 py-3.5 text-right">Khuyến mãi</th>
                <th className="px-4 py-3.5 text-right">Tổng ví</th>
                <th className="px-4 py-3.5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {customersQuery.isLoading ? (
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
                    Chưa tìm thấy hội viên nào phù hợp.
                  </td>
                </tr>
              ) : (
                items.map((c) => {
                  const isActive = c.customer_status === "ACTIVE" && c.account_status === "ACTIVE";
                  return (
                    <tr
                      key={c.customer_id}
                      className="transition-colors hover:bg-surface-elevated/40"
                    >
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-fg">{c.full_name}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-fg-subtle">
                          <span>
                            {c.customer_code} • {revealedPhones[c.customer_id] ?? c.phone}
                          </span>
                          {c.phone_masked && (
                            <button
                              type="button"
                              disabled={revealingId === c.customer_id}
                              onClick={() => void handleToggleRevealPhone(c)}
                              title={
                                revealedPhones[c.customer_id]
                                  ? "Ẩn số điện thoại"
                                  : "Xem SĐT đầy đủ (có ghi Audit Log)"
                              }
                              className="inline-flex items-center rounded p-0.5 text-fg-subtle transition hover:bg-surface-elevated hover:text-cyan-500 cursor-pointer disabled:opacity-50"
                            >
                              {revealedPhones[c.customer_id] ? (
                                <EyeOff className="h-3.5 w-3.5" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-mono text-xs text-fg">@{c.username}</div>
                        <span
                          className={cn(
                            "mt-0.5 inline-block rounded px-2 py-0.5 text-xs font-semibold",
                            isActive
                              ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"
                              : "bg-rose-500/12 text-rose-600 dark:text-rose-300",
                          )}
                        >
                          {isActive ? "ACTIVE" : "LOCKED"}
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
                            <History className="h-4 w-4" />
                          </Button>
                          {can("edit_customers") && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setEditTarget(c)}
                              title="Chỉnh sửa thông tin"
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                          )}
                          {can("lock_customers") && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={toggleStatusMutation.isPending}
                              onClick={() =>
                                toggleStatusMutation.mutate({
                                  id: c.customer_id,
                                  next: isActive ? "INACTIVE" : "ACTIVE",
                                })
                              }
                              title={isActive ? "Khóa tài khoản" : "Mở khóa tài khoản"}
                            >
                              {isActive ? (
                                <Lock className="h-4 w-4 text-rose-500" />
                              ) : (
                                <Unlock className="h-4 w-4 text-emerald-500" />
                              )}
                            </Button>
                          )}
                          {can("operate_wallet") && isActive && (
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
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <CreateCustomerModal open={createOpen} onClose={() => setCreateOpen(false)} />
      <EditCustomerModal customer={editTarget} onClose={() => setEditTarget(null)} />
      <TopUpModal
        customer={topUpTarget}
        onOpenVietQr={(intent) => {
          setTopUpTarget(null);
          setActiveVietQr(intent);
        }}
        onClose={() => setTopUpTarget(null)}
      />
      <VietQrPaymentModal
        intent={activeVietQr}
        allowManualConfirm
        onClose={() => setActiveVietQr(null)}
      />
      <TransactionHistoryModal customer={historyTarget} onClose={() => setHistoryTarget(null)} />
    </div>
  );
}

function CreateCustomerModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const createMutation = useMutation({
    mutationFn: () =>
      api.customers.create({
        full_name: fullName.trim(),
        phone: phone.trim(),
        username: username.trim(),
        password,
      }),
    onSuccess: (created) => {
      toast.success(`Đã tạo hội viên ${created.full_name} (@${created.username})`);
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      setFullName("");
      setPhone("");
      setUsername("");
      setPassword("");
      setFieldErrors({});
      onClose();
    },
    onError: (err) => {
      if (err instanceof CyberHubApiError) {
        setFieldErrors(err.fieldErrors);
        toast.error(err.message);
      } else {
        toast.error("Không thể tạo khách hàng");
      }
    },
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tạo hội viên mới tại quầy"
      subtitle="Hệ thống tự cấp mã hội viên và ví trả trước với số dư khởi tạo 0 ₫."
    >
      <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-fg">Họ và tên</label>
          <input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Nguyễn Văn An"
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 text-sm text-fg focus:border-cyan-500 focus:outline-none"
          />
          {fieldErrors.full_name && (
            <p className="mt-1 text-xs text-rose-500">{fieldErrors.full_name}</p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-fg">Số điện thoại</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0912345678"
              className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 font-mono text-sm text-fg focus:border-cyan-500 focus:outline-none"
            />
            {fieldErrors.phone && (
              <p className="mt-1 text-xs text-rose-500">{fieldErrors.phone}</p>
            )}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-fg">Tên đăng nhập</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="nguyenvanan"
              className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 font-mono text-sm text-fg focus:border-cyan-500 focus:outline-none"
            />
            {fieldErrors.username && (
              <p className="mt-1 text-xs text-rose-500">{fieldErrors.username}</p>
            )}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-fg">
            Mật khẩu khởi tạo (tối thiểu 8 ký tự)
          </label>
          <input
            type="password"
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 text-sm text-fg focus:border-cyan-500 focus:outline-none"
          />
          {fieldErrors.password && (
            <p className="mt-1 text-xs text-rose-500">{fieldErrors.password}</p>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Hủy
          </Button>
          <Button
            variant="primary"
            disabled={createMutation.isPending || !fullName.trim() || !phone.trim() || !username.trim() || password.length < 8}
            onClick={() => createMutation.mutate()}
          >
            <UserPlus className="h-4 w-4" />
            {createMutation.isPending ? "Đang tạo..." : "Tạo hội viên"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function EditCustomerModal({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");

  useEffect(() => {
    if (customer) {
      setFullName(customer.full_name);
      setPhone(customer.phone);
    }
  }, [customer]);

  const updateMutation = useMutation({
    mutationFn: () =>
      api.customers.update(customer!.customer_id, {
        full_name: fullName.trim(),
        phone: phone.trim(),
      }),
    onSuccess: (updated) => {
      toast.success(`Đã cập nhật hồ sơ ${updated.full_name}`);
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      onClose();
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể cập nhật thông tin"),
  });

  return (
    <Modal
      open={Boolean(customer)}
      onClose={onClose}
      title={customer ? `Chỉnh sửa — ${customer.customer_code}` : "Chỉnh sửa hội viên"}
      subtitle={customer ? `Tài khoản @${customer.username}` : undefined}
    >
      <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-fg">Họ và tên</label>
          <input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 text-sm text-fg focus:border-cyan-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-fg">Số điện thoại</label>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 font-mono text-sm text-fg focus:border-cyan-500 focus:outline-none"
          />
          {customer?.phone_masked && (
            <p className="mt-1 text-xs text-fg-subtle">
              SĐT đang được che để bảo mật. Giữ nguyên nếu chỉ đổi họ tên, hoặc nhập số 10 chữ số mới để cập nhật.
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button
            variant="primary"
            disabled={updateMutation.isPending || !fullName.trim() || !phone.trim()}
            onClick={() => updateMutation.mutate()}
          >
            {updateMutation.isPending ? "Đang lưu..." : "Lưu thay đổi"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function TopUpModal({
  customer,
  onOpenVietQr,
  onClose,
}: {
  customer: Customer | null;
  onOpenVietQr: (intent: PaymentIntentDTO) => void;
  onClose: () => void;
}) {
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

  const createVietQrMutation = useMutation({
    mutationFn: () =>
      api.payments.createIntent({
        purpose: "TOP_UP",
        customer_id: customer!.customer_id,
        amount,
      }),
    onSuccess: (intent) => {
      onOpenVietQr(intent);
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể tạo mã VietQR"),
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
          <label className="mb-1.5 block text-sm font-medium text-fg">Mệnh giá nạp (VND)</label>
          <div className="relative">
            <VndInput
              value={amount || ""}
              onValueChange={(raw) => setAmount(Number(raw) || 0)}
              placeholder="100.000"
              className="h-10 w-full rounded-xl border border-border bg-surface-elevated pl-3.5 pr-9 font-mono text-sm font-semibold text-fg focus:border-cyan-500 focus:outline-none"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-fg-subtle">
              ₫
            </span>
          </div>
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
                "rounded-xl border py-2.5 text-sm font-semibold transition cursor-pointer",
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
          <div className="space-y-1.5 rounded-2xl border border-border bg-surface-elevated/60 p-4 text-sm">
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
            <div className="flex justify-between border-t border-border pt-2 text-base font-bold">
              <span className="text-fg">Tổng cộng vào ví</span>
              <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                {formatVnd(quote.total_credit)}
              </span>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          {method === "TRANSFER" ? (
            <>
              <Button
                variant="secondary"
                disabled={amount < 10_000 || topUpMutation.isPending || createVietQrMutation.isPending}
                onClick={() => topUpMutation.mutate()}
                title="Xác nhận trực tiếp khi khách đã chuyển khoản xong"
              >
                <Wallet className="h-4 w-4" />
                Thu nhanh không QR
              </Button>
              <Button
                variant="primary"
                disabled={amount < 10_000 || createVietQrMutation.isPending}
                onClick={() => createVietQrMutation.mutate()}
              >
                <QrCode className="h-4 w-4" />
                {createVietQrMutation.isPending ? "Đang tạo QR..." : "Tạo mã VietQR động"}
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              disabled={amount < 10_000 || topUpMutation.isPending}
              onClick={() => topUpMutation.mutate()}
            >
              <Wallet className="h-4 w-4" />
              {topUpMutation.isPending ? "Đang nạp..." : "Xác nhận nạp tiền"}
            </Button>
          )}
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
                <div className="font-mono text-xs text-fg-subtle">
                  {tx.transaction_code} • {formatDateTime(tx.created_at)}
                </div>
              </div>
              <div className="text-right">
                <div
                  className={cn(
                    "font-mono text-sm font-bold tabular-nums",
                    tx.amount >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500",
                  )}
                >
                  {tx.amount >= 0 ? "+" : ""}
                  {formatVnd(tx.amount)}
                </div>
                <div className="font-mono text-xs text-fg-subtle">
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

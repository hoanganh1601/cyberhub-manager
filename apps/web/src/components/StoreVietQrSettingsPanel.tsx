import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Lock,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Webhook,
} from "lucide-react";
import { toast } from "sonner";
import type { Store } from "@cyberhub/api-contract";
import { Button, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { cn, formatDateTime, formatVnd } from "@/lib/utils";

interface StoreVietQrSettingsPanelProps {
  stores: Store[];
  defaultStoreId: number;
  canChooseAnyStore: boolean;
  canEditBankAccount?: boolean;
}

const INTENT_STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  PAID: {
    label: "Đã thanh toán",
    cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
  PENDING: {
    label: "Đang chờ CK",
    cls: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
  },
  UNDERPAID: {
    label: "Chuyển thiếu tiền",
    cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
  EXPIRED: {
    label: "Hết hạn",
    cls: "bg-slate-500/15 text-slate-600 dark:text-slate-400",
  },
  CANCELLED: {
    label: "Đã hủy",
    cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  },
};

export function StoreVietQrSettingsPanel({
  stores,
  defaultStoreId,
  canChooseAnyStore,
  canEditBankAccount = canChooseAnyStore,
}: StoreVietQrSettingsPanelProps) {
  const qc = useQueryClient();
  const [selectedStoreId, setSelectedStoreId] = useState<number>(defaultStoreId);
  const [bankBin, setBankBin] = useState("970422");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountHolder, setAccountHolder] = useState("");
  const [transferPrefix, setTransferPrefix] = useState("CYBERHUB");
  const [isActive, setIsActive] = useState(true);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const banksQuery = useQuery({
    queryKey: ["vietqr", "banks"],
    queryFn: () => api.payments.banks(),
    staleTime: 600_000,
  });

  const accountQuery = useQuery({
    queryKey: ["vietqr", "store-account", selectedStoreId],
    queryFn: () => api.payments.getStoreAccount(selectedStoreId),
    enabled: selectedStoreId > 0,
  });

  const intentsQuery = useQuery({
    queryKey: ["vietqr", "intents", selectedStoreId],
    queryFn: () => api.payments.listIntents(20),
  });

  useEffect(() => {
    const acc = accountQuery.data;
    if (!acc) return;
    setBankBin(acc.bank_bin || "970422");
    setAccountNumber(acc.account_number || "");
    setAccountHolder(acc.account_holder || "");
    setTransferPrefix(acc.transfer_prefix || "CYBERHUB");
    setIsActive(acc.configured ? acc.is_active : true);
  }, [accountQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      api.payments.saveStoreAccount({
        store_id: selectedStoreId,
        bank_bin: bankBin,
        account_number: accountNumber.trim(),
        account_holder: accountHolder.trim(),
        transfer_prefix: transferPrefix.trim() || "CYBERHUB",
        is_active: isActive,
      }),
    onSuccess: (saved) => {
      toast.success(
        `Đã lưu tài khoản VietQR (${saved.bank_short_name} · ${saved.account_number})`,
      );
      void qc.invalidateQueries({ queryKey: ["vietqr", "store-account", selectedStoreId] });
    },
    onError: (err) =>
      toast.error(
        err instanceof CyberHubApiError ? err.message : "Không thể lưu cấu hình VietQR",
      ),
  });

  const webhookUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/v1/webhooks/vietqr`
      : "/api/v1/webhooks/vietqr";

  function copyWebhookUrl() {
    void navigator.clipboard?.writeText(webhookUrl);
    setCopiedUrl(true);
    toast.success("Đã sao chép URL Webhook VietQR");
    window.setTimeout(() => setCopiedUrl(false), 1800);
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Store Bank Account Form */}
        <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-bold text-fg">
                <QrCode className="h-5 w-5 text-cyan-500" />
                Tài khoản nhận chuyển khoản VietQR NAPAS 24/7
              </h2>
              <p className="mt-1 text-xs text-fg-muted">
                Thông tin công khai dùng để tự sinh mã QR động EMVCo cho Nạp ví &amp; POS F&amp;B
                (không lưu mật khẩu ngân hàng).
              </p>
            </div>
            {canChooseAnyStore && stores.length > 1 && (
              <select
                value={selectedStoreId}
                onChange={(e) => setSelectedStoreId(Number(e.target.value))}
                className="h-9 rounded-xl border border-border bg-surface-elevated px-3 text-xs font-semibold text-fg focus:border-cyan-500 focus:outline-none"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {accountQuery.isLoading ? (
            <div className="mt-4 space-y-3">
              <Skeleton className="h-10 rounded-xl" />
              <Skeleton className="h-10 rounded-xl" />
              <Skeleton className="h-10 rounded-xl" />
            </div>
          ) : (
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (!canEditBankAccount) return;
                saveMutation.mutate();
              }}
              className="mt-5 space-y-4"
            >
              {!canEditBankAccount && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-200">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    <strong>Chế độ chỉ đọc (Kiểm soát luồng tiền):</strong> Chỉ{" "}
                    <strong>Giám đốc chuỗi (DIRECTOR)</strong> mới có quyền thay đổi số tài khoản
                    ngân hàng nhận chuyển khoản VietQR và mọi thay đổi đều được ghi Audit Log.
                  </span>
                </div>
              )}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-fg-muted">
                  Ngân hàng nhận tiền (NAPAS BIN)
                </label>
                <select
                  value={bankBin}
                  disabled={!canEditBankAccount}
                  onChange={(e) => setBankBin(e.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 text-sm font-medium text-fg focus:border-cyan-500 focus:outline-none disabled:opacity-65 disabled:cursor-not-allowed"
                >
                  {(banksQuery.data ?? []).map((b) => (
                    <option key={b.bin} value={b.bin}>
                      {b.short_name} — {b.name} ({b.bin})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-fg-muted">
                    Số tài khoản nhận tiền
                  </label>
                  <input
                    required
                    disabled={!canEditBankAccount}
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    placeholder="0901888999"
                    className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 font-mono text-sm font-semibold text-fg focus:border-cyan-500 focus:outline-none disabled:opacity-65 disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-fg-muted">
                    Tiền tố nội dung đối soát
                  </label>
                  <input
                    required
                    disabled={!canEditBankAccount}
                    value={transferPrefix}
                    onChange={(e) => setTransferPrefix(e.target.value.toUpperCase())}
                    placeholder="CYBERHUB"
                    maxLength={16}
                    className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 font-mono text-sm font-semibold uppercase text-fg focus:border-cyan-500 focus:outline-none disabled:opacity-65 disabled:cursor-not-allowed"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-fg-muted">
                  Tên chủ tài khoản (viết hoa không dấu)
                </label>
                <input
                  required
                  disabled={!canEditBankAccount}
                  value={accountHolder}
                  onChange={(e) => setAccountHolder(e.target.value)}
                  placeholder="CYBERHUB CAU GIAY"
                  className="h-10 w-full rounded-xl border border-border bg-surface-elevated px-3.5 text-sm font-semibold uppercase text-fg focus:border-cyan-500 focus:outline-none disabled:opacity-65 disabled:cursor-not-allowed"
                />
              </div>

              <label
                className={cn(
                  "flex items-center gap-2.5 text-sm text-fg",
                  canEditBankAccount ? "cursor-pointer" : "opacity-70 cursor-not-allowed",
                )}
              >
                <input
                  type="checkbox"
                  disabled={!canEditBankAccount}
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-cyan-500"
                />
                <span>Kích hoạt thanh toán VietQR tự động cho cơ sở này</span>
              </label>

              {canEditBankAccount && (
                <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                  <Button type="submit" variant="primary" disabled={saveMutation.isPending}>
                    <CheckCircle2 className="h-4 w-4" />
                    {saveMutation.isPending ? "Đang lưu..." : "Lưu tài khoản VietQR"}
                  </Button>
                </div>
              )}
            </form>
          )}
        </div>

        {/* Auto-Webhook Integration Guide Card */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-cyan-500/30 bg-surface p-5 shadow-xs">
            <div className="flex items-center gap-2 text-sm font-bold text-fg">
              <Webhook className="h-4.5 w-4.5 text-cyan-500" />
              Kết nối Webhook tự động (SePay / PayOS)
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-fg-muted">
              Để hệ thống tự động cộng ví &amp; gạch nợ đơn POS trong 2–5 giây ngay khi tiền vào
              tài khoản, dán Webhook URL dưới đây vào trang quản trị SePay hoặc PayOS:
            </p>
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-border bg-surface-elevated px-3 py-2">
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-cyan-600 dark:text-cyan-300">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={copyWebhookUrl}
                className="shrink-0 rounded-lg border border-border bg-surface p-1.5 text-fg-muted transition hover:text-fg cursor-pointer"
                title="Sao chép Webhook URL"
              >
                {copiedUrl ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            <ul className="mt-3.5 space-y-1.5 text-xs text-fg-muted">
              <li className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span>
                  Xác thực bằng <code className="font-mono">Authorization: Apikey &lt;secret&gt;</code>{" "}
                  (SePay) hoặc <code className="font-mono">X-CyberHub-Signature</code> (HMAC-SHA256).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span>
                  Chống cộng tiền 2 lần (Idempotency) &amp; chặn tự duyệt nếu khách chuyển thiếu tiền.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-500" />
                <span>
                  Cấu hình khóa bí mật qua biến môi trường{" "}
                  <code className="font-mono">CYBERHUB_VIETQR_WEBHOOK_SECRET</code>.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Recent VietQR Payment Intents Log */}
      <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
        <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold text-fg">
              Nhật ký mã VietQR &amp; đối soát gần đây ({intentsQuery.data?.length ?? 0})
            </h3>
            <p className="text-xs text-fg-muted">
              Theo dõi trạng thái các lệnh chuyển khoản VietQR theo thời gian thực.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void intentsQuery.refetch()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Làm mới
          </Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-surface-elevated/60 font-semibold uppercase tracking-wider text-fg-subtle">
                <th className="px-4 py-3">Mã đối soát</th>
                <th className="px-4 py-3">Mục đích / Hội viên</th>
                <th className="px-4 py-3 text-right">Số tiền</th>
                <th className="px-4 py-3 text-center">Trạng thái</th>
                <th className="px-4 py-3">Nguồn xác nhận</th>
                <th className="px-4 py-3 text-right">Thời gian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(intentsQuery.data ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-fg-muted">
                    Chưa có lệnh thanh toán VietQR nào trong phiên hiện tại.
                  </td>
                </tr>
              ) : (
                (intentsQuery.data ?? []).map((it) => {
                  const st = INTENT_STATUS_STYLE[it.status] ?? {
                    label: it.status,
                    cls: "bg-slate-500/15 text-slate-500",
                  };
                  return (
                    <tr key={it.id} className="hover:bg-surface-elevated/35">
                      <td className="px-4 py-3 font-mono font-bold text-fg">{it.code}</td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-fg">
                          {it.purpose === "POS_ORDER"
                            ? `POS ${it.pos_order_code ?? ""}`
                            : "Nạp ví hội viên"}{" "}
                          — {it.customer_name}
                        </div>
                        <div className="font-mono text-[11px] text-fg-subtle">
                          {it.transfer_content}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-fg tabular-nums">
                        <div>{formatVnd(it.expected_amount)}</div>
                        {it.received_amount > 0 && it.received_amount !== it.expected_amount && (
                          <div className="text-[11px] text-amber-500">
                            Nhận: {formatVnd(it.received_amount)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold",
                            st.cls,
                          )}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-fg-muted">
                        {it.settled_via ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-fg-subtle tabular-nums">
                        {formatDateTime(it.created_at)}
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
  );
}

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Eye,
  Filter,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Button, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, formatDateTime, ROLE_LABELS } from "@/lib/utils";

const SEVERITY_STYLE: Record<"HIGH" | "MEDIUM" | "INFO", { label: string; cls: string }> = {
  HIGH: {
    label: "Cao",
    cls: "border border-rose-500/35 bg-rose-500/12 text-rose-600 dark:text-rose-300",
  },
  MEDIUM: {
    label: "Trung bình",
    cls: "border border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300",
  },
  INFO: {
    label: "Thông tin",
    cls: "border border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
  },
};

const SCOPE_LABELS: Record<"CHAIN" | "STORE" | "IAM_ONLY", string> = {
  CHAIN: "Phạm vi: Toàn chuỗi (DIRECTOR)",
  STORE: "Phạm vi: Cơ sở đang quản lý (MANAGER)",
  IAM_ONLY: "Phạm vi: Nhật ký IAM & Bảo mật (ADMIN tách quyền)",
};

const ACTION_FILTER_OPTIONS = [
  { value: "", label: "Tất cả loại hành động" },
  { value: "VIETQR_BANK_ACCOUNT_UPDATE", label: "Cập nhật STK VietQR" },
  { value: "CUSTOMER_PHONE_REVEAL", label: "Mở xem SĐT khách hàng" },
  { value: "CUSTOMER_PHONE_REVEAL_BLOCKED", label: "Chặn DLP: mở xem SĐT vượt ngưỡng" },
  { value: "DLP_SESSION_AUTO_REVOKED", label: "Chặn DLP: tự động cắt phiên" },
  { value: "CUSTOMER_SEARCH_RATE_LIMITED", label: "Chặn DLP: quét khách vượt ngưỡng" },
  { value: "INVOICE_EXPORT_RATE_LIMITED", label: "Chặn DLP: xuất CSV vượt ngưỡng" },
  { value: "CUSTOMER_UPDATE", label: "Cập nhật hồ sơ khách" },
  { value: "CUSTOMER_STATUS_CHANGE", label: "Khóa / mở khóa khách" },
  { value: "INVOICE_EXPORT_CSV", label: "Xuất danh sách hóa đơn CSV" },
  { value: "EMPLOYEE_SAVE", label: "Cấp / sửa tài khoản nhân viên" },
  { value: "EMPLOYEE_PASSWORD_RESET", label: "Đặt lại mật khẩu nhân viên" },
  { value: "EMPLOYEE_2FA_ENABLED", label: "Bật 2FA Authenticator" },
  { value: "EMPLOYEE_2FA_DISABLED", label: "Tắt 2FA Authenticator" },
  { value: "EMPLOYEE_2FA_ADMIN_RESET", label: "ADMIN đặt lại 2FA khẩn cấp" },
  { value: "EMPLOYEE_2FA_RECOVERY_CODE_USED", label: "Dùng mã khôi phục 2FA" },
  { value: "BACKOFFICE_IP_BLOCKED", label: "Chặn Zero-Trust: IP lạ vào Backoffice" },
  { value: "EMPLOYEE_SELF_PROFILE_UPDATE", label: "Nhân viên tự sửa liên hệ" },
  { value: "AUTH_REVOKE_OTHER_SESSIONS", label: "Đăng xuất mọi máy khác" },
];

export function AuditLogViewerPanel() {
  const [actionFilter, setActionFilter] = useState("");
  const [keyword, setKeyword] = useState("");

  const auditQuery = useQuery({
    queryKey: ["backoffice", "audit-logs", actionFilter],
    queryFn: () => api.backoffice.auditLogs({ action: actionFilter || undefined, limit: 150 }),
    staleTime: 15_000,
  });

  const data = auditQuery.data;

  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    const q = keyword.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.actor_name.toLowerCase().includes(q) ||
        item.actor_username.toLowerCase().includes(q) ||
        item.action.toLowerCase().includes(q) ||
        item.action_label.toLowerCase().includes(q) ||
        item.store_name.toLowerCase().includes(q),
    );
  }, [data?.items, keyword]);

  return (
    <div className="space-y-5">
      {/* Header & KPI cards */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-semibold text-cyan-700 dark:text-cyan-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            {data ? SCOPE_LABELS[data.scope] : "Nhật ký kiểm toán bảo mật"}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={auditQuery.isFetching}
          onClick={() => void auditQuery.refetch()}
        >
          <RefreshCw className={cn("h-3.5 w-3.5", auditQuery.isFetching && "animate-spin")} />
          Làm mới nhật ký
        </Button>
      </div>

      {/* Anomaly Alert Banner */}
      {data && data.anomalies.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-rose-600 dark:text-rose-300">
            <ShieldAlert className="h-4.5 w-4.5 shrink-0" />
            Cảnh báo bất thường bảo mật ({data.anomalies.length})
          </div>
          {data.anomalies.map((a, idx) => (
            <div key={idx} className="flex items-start gap-2 text-xs text-rose-700 dark:text-rose-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{a.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-surface p-4">
          <div className="text-xs font-medium text-fg-muted">Tổng bản ghi kiểm toán</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-fg tabular-nums">
            {data?.summary.total ?? 0}
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-4">
          <div className="text-xs font-medium text-fg-muted">Thao tác nhạy cảm (Mức cao)</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-rose-500 tabular-nums">
            {data?.summary.high_severity ?? 0}
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-fg-muted">
            <Eye className="h-3.5 w-3.5 text-amber-500" />
            Lượt mở xem SĐT khách
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-amber-600 dark:text-amber-300 tabular-nums">
            {data?.summary.phone_reveals ?? 0}
          </div>
        </div>
      </div>

      {/* Filter toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="Tìm nhân sự, @username, hành động, cơ sở..."
            className="h-10 w-full rounded-xl border border-border bg-surface-elevated pl-10 pr-3.5 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <Filter className="h-4 w-4 text-fg-subtle shrink-0" />
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="h-10 rounded-xl border border-border bg-surface-elevated px-3 text-sm font-medium text-fg focus:border-cyan-500 focus:outline-none cursor-pointer"
          >
            {ACTION_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Audit table */}
      <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-elevated/60 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                <th className="px-4 py-3.5">Thời gian</th>
                <th className="px-4 py-3.5">Người thực hiện</th>
                <th className="px-4 py-3.5">Cơ sở</th>
                <th className="px-4 py-3.5">Hành động bảo mật</th>
                <th className="px-4 py-3.5">Mức độ</th>
                <th className="px-4 py-3.5 text-right">Đối tượng ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {auditQuery.isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="px-4 py-3">
                      <Skeleton className="h-9" />
                    </td>
                  </tr>
                ))
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-fg-muted">
                    Chưa ghi nhận bản ghi kiểm toán nào phù hợp bộ lọc.
                  </td>
                </tr>
              ) : (
                filteredItems.map((entry) => {
                  const sev = SEVERITY_STYLE[entry.severity] ?? SEVERITY_STYLE.INFO;
                  return (
                    <tr key={entry.id} className="transition hover:bg-surface-elevated/40">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-fg-muted">
                        {formatDateTime(entry.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-fg">{entry.actor_name}</div>
                        <div className="text-xs text-fg-subtle">
                          <span className="font-mono">@{entry.actor_username || `nv${entry.employee_id}`}</span>
                          {" • "}
                          {ROLE_LABELS[entry.actor_role] ?? entry.actor_role}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-fg-muted">
                        {entry.store_name}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-fg">{entry.action_label}</div>
                        <div className="font-mono text-[11px] text-fg-subtle">{entry.action}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap",
                            sev.cls,
                          )}
                        >
                          {sev.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-fg-muted">
                        #{entry.entity_id}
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

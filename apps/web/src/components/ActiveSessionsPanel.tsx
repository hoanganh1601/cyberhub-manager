import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Laptop, LogOut, RefreshCw, ShieldCheck, Smartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button, Skeleton } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { cn, formatDateTime } from "@/lib/utils";

interface ActiveSessionsPanelProps {
  enabled: boolean;
  variant?: "staff" | "customer";
}

export function ActiveSessionsPanel({ enabled, variant = "staff" }: ActiveSessionsPanelProps) {
  const qc = useQueryClient();
  const isCustomer = variant === "customer";

  const sessionsQuery = useQuery({
    queryKey: ["auth", "active-sessions"],
    queryFn: () => api.auth.sessions(),
    enabled,
    staleTime: 15_000,
  });

  const revokeOneMut = useMutation({
    mutationFn: (sessionId: string) => api.auth.revokeSession(sessionId),
    onSuccess: () => {
      toast.success("Đã thu hồi phiên đăng nhập trên thiết bị này");
      void qc.invalidateQueries({ queryKey: ["auth", "active-sessions"] });
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể thu hồi phiên"),
  });

  const revokeOthersMut = useMutation({
    mutationFn: () => api.auth.revokeOtherSessions(),
    onSuccess: (res) => {
      toast.success(
        res.revoked_count > 0
          ? `Đã đăng xuất khỏi ${res.revoked_count} thiết bị khác`
          : "Không có thiết bị nào khác đang đăng nhập",
      );
      void qc.invalidateQueries({ queryKey: ["auth", "active-sessions"] });
    },
    onError: (err) =>
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể đăng xuất thiết bị khác"),
  });

  const sessions = sessionsQuery.data ?? [];
  const otherCount = sessions.filter((s) => !s.is_current).length;

  return (
    <div
      className={cn(
        "rounded-2xl border p-4 space-y-3.5",
        isCustomer
          ? "border-white/10 bg-slate-900/70"
          : "border-border bg-surface-elevated/45",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div
            className={cn(
              "flex items-center gap-2 text-xs font-bold uppercase tracking-wider",
              isCustomer ? "text-cyan-300" : "text-fg",
            )}
          >
            <Laptop className="h-4 w-4 text-cyan-500" />
            Thiết bị &amp; Phiên đang đăng nhập ({sessions.length})
          </div>
          <p className={cn("mt-0.5 text-[11px]", isCustomer ? "text-slate-400" : "text-fg-subtle")}>
            Quên đăng xuất trên máy khác? Thu hồi ngay để bảo vệ tài khoản và ví.
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!enabled || sessionsQuery.isFetching}
            onClick={() => void sessionsQuery.refetch()}
            title="Làm mới danh sách thiết bị"
            className={cn(
              "rounded-lg border p-1.5 transition cursor-pointer disabled:opacity-50",
              isCustomer
                ? "border-white/10 bg-white/[0.04] text-slate-300 hover:text-white"
                : "border-border bg-surface text-fg-muted hover:text-fg",
            )}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", sessionsQuery.isFetching && "animate-spin")} />
          </button>
          <Button
            type="button"
            size="sm"
            variant="danger"
            disabled={!enabled || otherCount === 0 || revokeOthersMut.isPending}
            onClick={() => revokeOthersMut.mutate()}
          >
            <LogOut className="h-3.5 w-3.5" />
            {revokeOthersMut.isPending ? "Đang xử lý..." : "Đăng xuất máy khác"}
          </Button>
        </div>
      </div>

      {!enabled ? (
        <div className={cn("text-xs", isCustomer ? "text-slate-400" : "text-fg-subtle")}>
          Chế độ xem trước không tải danh sách phiên thực.
        </div>
      ) : sessionsQuery.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      ) : sessions.length === 0 ? (
        <div className={cn("text-xs", isCustomer ? "text-slate-400" : "text-fg-subtle")}>
          Chỉ có phiên hiện tại đang hoạt động.
        </div>
      ) : (
        <div className="space-y-2">
          {sessions.map((s) => {
            const isMobile = s.client_type === "MOBILE";
            return (
              <div
                key={s.session_id}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5",
                  isCustomer
                    ? "border-white/8 bg-slate-950/60"
                    : "border-border bg-surface",
                )}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                      s.is_current
                        ? "bg-emerald-500/15 text-emerald-400"
                        : isCustomer
                          ? "bg-white/[0.06] text-slate-300"
                          : "bg-surface-elevated text-fg-muted",
                    )}
                  >
                    {isMobile ? <Smartphone className="h-4 w-4" /> : <Laptop className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          "truncate text-xs font-semibold max-w-[230px]",
                          isCustomer ? "text-white" : "text-fg",
                        )}
                        title={s.device_label}
                      >
                        {s.device_label}
                      </span>
                      {s.is_current && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                          <ShieldCheck className="h-2.5 w-2.5" />
                          Thiết bị này
                        </span>
                      )}
                    </div>
                    <div className={cn("mt-0.5 font-mono text-[11px]", isCustomer ? "text-slate-400" : "text-fg-subtle")}>
                      {s.client_type} · Đăng nhập: {formatDateTime(s.created_at)}
                    </div>
                  </div>
                </div>

                {!s.is_current && (
                  <button
                    type="button"
                    disabled={revokeOneMut.isPending}
                    onClick={() => revokeOneMut.mutate(s.session_id)}
                    title="Thu hồi thiết bị này"
                    className="shrink-0 rounded-lg p-1.5 text-rose-400 transition hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

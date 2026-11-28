import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Flame,
  Gamepad2,
  LogOut,
  Sparkles,
  Trophy,
  UtensilsCrossed,
  Wallet,
  Zap,
} from "lucide-react";
import { Button, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatVnd } from "@/lib/utils";

export function PosPreviewPage() {
  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 text-xs font-medium text-amber-600 dark:text-amber-400">
          <UtensilsCrossed className="h-3.5 w-3.5" />
          <span>Lộ trình Chặng 4 — POS F&amp;B &amp; Kitchen Display System</span>
        </div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-fg">
          Hàng đợi bếp (KDS Kanban)
        </h1>
        <p className="mt-1 text-xs text-fg-muted">
          Khi triển khai Chặng 4, đơn đồ ăn từ máy trạm sẽ bắn trực tiếp vào Kanban qua SSE và khóa
          checkout khi còn đơn chưa thanh toán.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          {
            title: "Mới đặt (NEW)",
            badge: "border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300",
            sample: "PC12 • Mì cay xúc xích x1 + Sting đỏ x2",
          },
          {
            title: "Đang pha chế (PREPARING)",
            badge: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300",
            sample: "PC19 (S-VIP) • Cơm gà xối mỡ x1 + Trà đào x1",
          },
          {
            title: "Sẵn sàng phục vụ (READY)",
            badge: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
            sample: "PC04 • Bánh mì ốp la x2 — Giao tận máy",
          },
        ].map((col) => (
          <div key={col.title} className="rounded-2xl border border-border bg-surface p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${col.badge}`}>
                {col.title}
              </span>
              <span className="font-mono text-[11px] text-fg-subtle">SSE Live</span>
            </div>
            <div className="rounded-xl border border-dashed border-border-strong bg-surface-elevated/50 p-3.5 text-xs text-fg-muted">
              {col.sample}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CustomerPortalPage({ previewMode = false }: { previewMode?: boolean }) {
  const { customer, actor, logout } = useAuth();
  const navigate = useNavigate();

  const dashboardQuery = useQuery({
    queryKey: ["portal", "dashboard"],
    queryFn: () => api.portal.dashboard(30),
    enabled: Boolean(customer) && !previewMode,
  });

  const raw = dashboardQuery.data as
    | {
        wallet?: { balance?: number; bonus_balance?: number; cash_balance?: number };
        totals?: { spent?: number; paid_invoices?: number };
      }
    | undefined;

  const balance = raw?.wallet?.balance ?? 245_000;
  const bonus = raw?.wallet?.bonus_balance ?? 45_000;
  const cash = raw?.wallet?.cash_balance ?? 200_000;

  return (
    <div className="ch-gaming-mesh min-h-screen rounded-3xl p-6 text-slate-100 lg:p-10">
      <div className="mx-auto max-w-5xl space-y-8">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-fuchsia-500 via-purple-500 to-cyan-400 text-slate-950 shadow-[0_0_28px_-4px_rgba(168,85,247,0.75)]">
              <Gamepad2 className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold tracking-tight text-white">
                  CyberHub Arena
                </span>
                <span className="rounded-full border border-fuchsia-400/35 bg-fuchsia-500/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-fuchsia-300">
                  GAMER PORTAL
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {previewMode
                  ? "Xem trước giao diện Dual-Personality dành riêng cho Hội viên"
                  : `Xin chào chiến binh ${customer?.full_name ?? ""}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {previewMode && actor ? (
              <Button variant="secondary" size="sm" onClick={() => navigate("/")}>
                <ArrowLeft className="h-3.5 w-3.5" />
                Quay lại Staff Portal
              </Button>
            ) : (
              <Button
                variant="danger"
                size="sm"
                onClick={() => void logout().then(() => navigate("/login"))}
              >
                <LogOut className="h-3.5 w-3.5" />
                Đăng xuất
              </Button>
            )}
          </div>
        </div>

        {/* Hero Wallet Card */}
        {dashboardQuery.isLoading ? (
          <Skeleton className="h-44 rounded-3xl" />
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="relative overflow-hidden rounded-3xl border border-white/12 bg-gradient-to-br from-slate-900/90 via-purple-950/45 to-slate-900/90 p-7 shadow-2xl"
          >
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <div className="md:col-span-2">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-3 py-1 text-xs font-medium text-cyan-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  Ví Gaming Realtime
                </div>
                <div className="mt-4 font-mono text-4xl font-extrabold tracking-tight text-white tabular-nums">
                  {formatVnd(balance)}
                </div>
                <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5">
                    <Wallet className="h-3.5 w-3.5 text-cyan-400" />
                    Tiền gốc: <strong className="font-mono tabular-nums">{formatVnd(cash)}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Zap className="h-3.5 w-3.5 text-amber-400" />
                    Khuyến mãi:{" "}
                    <strong className="font-mono text-amber-300 tabular-nums">
                      {formatVnd(bonus)}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span className="flex items-center gap-1.5 font-semibold text-fuchsia-300">
                    <Trophy className="h-4 w-4" />
                    Hạng thành viên
                  </span>
                  <span className="font-mono text-cyan-300">PLATINUM</span>
                </div>
                <div className="my-3 h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div className="h-full w-3/4 rounded-full bg-gradient-to-r from-fuchsia-500 to-cyan-400" />
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <Flame className="h-3.5 w-3.5 text-orange-400" />
                  Chuỗi hoạt động ổn định — mở khóa Vòng quay may mắn ở Chặng 4!
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </div>
    </div>
  );
}

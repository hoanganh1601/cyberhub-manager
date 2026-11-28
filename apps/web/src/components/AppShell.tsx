import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  BarChart3,
  Building2,
  ChevronLeft,
  ChevronRight,
  Command,
  Gamepad2,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Radio,
  ReceiptText,
  Sun,
  Users,
  UtensilsCrossed,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSse } from "@/lib/sse";
import { useTheme } from "@/lib/theme";
import { cn, ROLE_LABELS } from "@/lib/utils";
import { CommandPalette } from "./CommandPalette";

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
  permission?: string;
  tag?: string;
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Vận hành quầy",
    items: [
      { to: "/", label: "Dàn máy", icon: Monitor, end: true },
      { to: "/customers", label: "Khách hàng & Ví", icon: Users },
      { to: "/invoices", label: "Hóa đơn", icon: ReceiptText },
    ],
  },
  {
    label: "Mở rộng v2",
    items: [
      { to: "/revenue", label: "Doanh thu", icon: BarChart3, permission: "view_revenue" },
      { to: "/pos", label: "POS & Bếp KDS", icon: UtensilsCrossed, tag: "S4" },
      { to: "/customer-preview", label: "Cổng Khách Gaming", icon: Gamepad2, tag: "UI" },
    ],
  },
];

export function AppShell() {
  const { actor, session, can, logout, switchStore } = useAuth();
  const { status: sseStatus, lastEvent } = useSse();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const storesQuery = useQuery({
    queryKey: ["stores"],
    queryFn: () => api.stores.list(),
    enabled: Boolean(actor),
    staleTime: 120_000,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  async function handleStoreChange(storeId: number) {
    if (!actor || storeId === actor.store_id) return;
    try {
      const updated = await switchStore(storeId);
      toast.success(`Đã chuyển sang ${updated.actor?.store_name ?? "cơ sở mới"}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Không thể chuyển cơ sở");
    }
  }

  async function handleLogout() {
    await logout();
    toast.success("Đã đăng xuất an toàn");
    navigate("/login", { replace: true });
  }

  const sseLabel =
    sseStatus === "live"
      ? "Realtime SSE"
      : sseStatus === "reconnecting"
        ? "Đang kết nối lại..."
        : "Đang kết nối";

  const sidebarContent = (
    <div className="flex h-full flex-col">
      {/* Brand header */}
      <div className="flex h-14 items-center justify-between border-b border-border px-3.5">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-sky-600 text-slate-950 shadow-[0_0_20px_-4px_rgba(34,211,238,0.65)]">
            <Zap className="h-4 w-4 fill-current" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-bold tracking-tight text-fg">CyberHub</span>
                <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-600 dark:text-cyan-300">
                  v2
                </span>
              </div>
              <div className="truncate text-[11px] text-fg-subtle">Operations Platform</div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="hidden rounded-lg p-1.5 text-fg-muted transition hover:bg-surface-elevated hover:text-fg lg:inline-flex cursor-pointer"
          title={collapsed ? "Mở rộng menu" : "Thu gọn menu"}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Store switcher */}
      {!collapsed && actor && (
        <div className="border-b border-border p-3">
          <label className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-fg-subtle">
            <Building2 className="h-3.5 w-3.5" />
            Cơ sở vận hành
          </label>
          {storesQuery.data && storesQuery.data.length > 1 ? (
            <select
              value={actor.store_id}
              onChange={(e) => void handleStoreChange(Number(e.target.value))}
              className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-fg focus:border-cyan-500 focus:outline-none cursor-pointer"
            >
              {storesQuery.data.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          ) : (
            <div className="truncate rounded-lg border border-border bg-surface-elevated/70 px-2.5 py-1.5 text-xs font-medium text-fg">
              {actor.store_name}
            </div>
          )}
        </div>
      )}

      {/* Navigation */}
      <nav className="flex-1 space-y-5 overflow-y-auto p-3">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter(
            (item) => !item.permission || can(item.permission),
          );
          if (!visibleItems.length) return null;
          return (
            <div key={group.label}>
              {!collapsed && (
                <div className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                  {group.label}
                </div>
              )}
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      title={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        cn(
                          "group flex items-center justify-between rounded-xl px-2.5 py-2 text-sm font-medium transition-all",
                          isActive
                            ? "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 shadow-[inset_0_0_0_1px_rgba(34,211,238,0.22)]"
                            : "text-fg-muted hover:bg-surface-elevated hover:text-fg",
                        )
                      }
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon className="h-4 w-4 shrink-0" />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </span>
                      {!collapsed && item.tag && (
                        <span className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-fg-subtle">
                          {item.tag}
                        </span>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Account footer */}
      {actor && (
        <div className="border-t border-border p-3">
          <div className={cn("flex items-center gap-2.5", collapsed && "justify-center")}>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500/25 to-cyan-500/25 font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-300 ring-1 ring-cyan-500/25">
              {actor.full_name.slice(0, 2).toUpperCase()}
            </div>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold text-fg">{actor.full_name}</div>
                <div className="truncate text-[11px] text-fg-subtle">
                  {ROLE_LABELS[actor.role] ?? actor.role}
                </div>
              </div>
            )}
            {!collapsed && (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="rounded-lg p-1.5 text-fg-muted transition hover:bg-rose-500/12 hover:text-rose-500 cursor-pointer"
                title="Đăng xuất"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen w-full">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 border-r border-border bg-surface/85 backdrop-blur-xl transition-all duration-200 lg:block",
          collapsed ? "w-[72px]" : "w-[248px]",
        )}
      >
        {sidebarContent}
      </aside>

      {/* Mobile sidebar drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
          />
          <aside className="relative z-10 h-full w-[260px] border-r border-border bg-surface">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-surface/75 px-4 backdrop-blur-xl lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-elevated hover:text-fg lg:hidden cursor-pointer"
              aria-label="Mở menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex items-center gap-2.5 rounded-xl border border-border bg-surface-elevated/70 px-3 py-1.5 text-xs text-fg-muted transition hover:border-border-strong hover:text-fg sm:w-72 cursor-pointer"
            >
              <Command className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
              <span className="flex-1 truncate text-left">Tìm máy, khách hoặc lệnh nhanh...</span>
              <kbd className="hidden rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-fg-subtle sm:inline">
                Ctrl K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {session?.mode === "demo" && (
              <span className="hidden rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-indigo-600 dark:text-indigo-300 md:inline-flex">
                DEMO MODE
              </span>
            )}
            <div
              title={
                lastEvent
                  ? `Sự kiện gần nhất: ${lastEvent.event} (${lastEvent.id})`
                  : "Kết nối Server-Sent Events thời gian thực"
              }
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium",
                sseStatus === "live"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  sseStatus === "live" ? "bg-emerald-400 animate-pulse" : "bg-amber-400",
                )}
              />
              <Radio className="h-3 w-3" />
              <span className="hidden sm:inline">{sseLabel}</span>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-fg-muted transition hover:border-border-strong hover:text-fg cursor-pointer"
              title={theme === "dark" ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 lg:px-8">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="mx-auto max-w-[1440px]"
          >
            <Outlet />
          </motion.div>
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}

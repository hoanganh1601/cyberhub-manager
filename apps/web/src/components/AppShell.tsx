import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  BarChart3,
  Bot,
  Briefcase,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Command,
  Gamepad2,
  KeyRound,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Radio,
  ReceiptText,
  Shield,
  Sun,
  UserRound,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  backofficeNavLabel,
  canAccessStaffRoute,
  isSeparatedAdminSession,
  type StaffRoutePath,
} from "@/lib/rbac";
import { useSse } from "@/lib/sse";
import { useTheme } from "@/lib/theme";
import { cn, ROLE_LABELS } from "@/lib/utils";
import { BrandLogo } from "./BrandLogo";
import { CommandPalette } from "./CommandPalette";
import { ErrorBoundary } from "./ErrorBoundary";
import { StaffProfileModal, type StaffProfileTab } from "./StaffProfileModal";

interface NavItem {
  to: StaffRoutePath;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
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
    label: "Phân tích & Hậu cần",
    items: [
      { to: "/pos", label: "POS & Bếp KDS", icon: UtensilsCrossed },
      { to: "/revenue", label: "Doanh thu & Dự báo", icon: BarChart3 },
      { to: "/backoffice", label: "Kho · Ca · Bảo trì", icon: Briefcase },
      { to: "/admin", label: "Quản trị & Nhân sự", icon: Shield },
      { to: "/assistant", label: "Trợ lý Gemini AI", icon: Bot, tag: "AI" },
      { to: "/customer-preview", label: "Cổng Khách Gaming", icon: Gamepad2, tag: "UI" },
    ],
  },
];

export function AppShell() {
  const { actor, session, can, logout, switchStore, changePassword } = useAuth();
  const { status: sseStatus, lastEvent } = useSse();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Unified Staff Profile & Security modal + header account dropdown
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileModalTab, setProfileModalTab] = useState<StaffProfileTab>("profile");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const mustChangePassword = Boolean(actor?.credential_update_required);

  function openProfileModal(tab: StaffProfileTab = "profile") {
    setAccountMenuOpen(false);
    setMobileMenuOpen(false);
    setProfileModalTab(tab);
    setProfileModalOpen(true);
  }

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAccountMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [accountMenuOpen]);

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

  const isSeparatedAdmin = isSeparatedAdminSession(actor, session);

  const sidebarContent = (
    <div className="flex h-full flex-col">
      {/* Brand header */}
      <div className="flex h-[76px] items-center justify-between border-b border-border px-3.5">
        <div className="min-w-0 overflow-hidden">
          <BrandLogo size="sm" compact={collapsed} />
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

      {/* Store switcher (operational staff) or Security Scope badge (separated ADMIN) */}
      {!collapsed && actor && (
        <div className="border-b border-border p-3.5">
          {isSeparatedAdmin ? (
            <>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-cyan-600 dark:text-cyan-400">
                <Shield className="h-3.5 w-3.5" />
                Phạm vi bảo mật RBAC
              </div>
              <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/[0.08] px-3 py-2 text-sm font-semibold text-fg">
                Phân quyền toàn chuỗi
              </div>
            </>
          ) : (
            <>
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-fg-subtle">
                <Building2 className="h-3.5 w-3.5" />
                Cơ sở vận hành
              </label>
              {storesQuery.data && storesQuery.data.length > 1 ? (
                <select
                  value={actor.store_id}
                  onChange={(e) => void handleStoreChange(Number(e.target.value))}
                  className="w-full rounded-xl border border-border bg-surface-elevated px-3 py-2 text-sm font-medium text-fg focus:border-cyan-500 focus:outline-none cursor-pointer"
                >
                  {storesQuery.data.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="truncate rounded-xl border border-border bg-surface-elevated/70 px-3 py-2 text-sm font-medium text-fg">
                  {actor.store_name}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Navigation */}
      <nav className="flex-1 space-y-6 overflow-y-auto p-3.5">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter((item) =>
            canAccessStaffRoute(item.to, actor, session, can),
          );
          if (!visibleItems.length) return null;
          const groupLabel = isSeparatedAdmin
            ? "Bảo mật & Phân quyền"
            : actor?.role === "INVENTORY"
              ? "Nghiệp vụ Thủ kho"
              : actor?.role === "KITCHEN"
                ? "Nghiệp vụ Bếp KDS"
                : group.label;
          return (
            <div key={group.label}>
              {!collapsed && (
                <div className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                  {groupLabel}
                </div>
              )}
              <div className="space-y-1">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const label =
                    isSeparatedAdmin && item.to === "/admin"
                      ? "Tài khoản & Phân quyền"
                      : item.to === "/backoffice"
                        ? backofficeNavLabel(actor?.role)
                        : item.label;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      title={collapsed ? label : undefined}
                      className={({ isActive }) =>
                        cn(
                          "group flex items-center justify-between rounded-xl px-3 py-2.5 text-[15px] font-medium transition-all",
                          isActive
                            ? "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 shadow-[inset_0_0_0_1px_rgba(34,211,238,0.22)]"
                            : "text-fg-muted hover:bg-surface-elevated hover:text-fg",
                        )
                      }
                    >
                      <span className="flex items-center gap-3 truncate">
                        <Icon className="h-4.5 w-4.5 shrink-0" />
                        {!collapsed && <span className="truncate">{label}</span>}
                      </span>
                      {!collapsed && item.tag && (
                        <span className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-xs text-fg-subtle">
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
          <div className={cn("flex items-center gap-1.5", collapsed && "justify-center")}>
            <button
              type="button"
              onClick={() => openProfileModal("profile")}
              title="Xem & cập nhật hồ sơ cá nhân"
              className={cn(
                "group flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1.5 text-left transition hover:bg-surface-elevated cursor-pointer",
                collapsed && "flex-none justify-center",
              )}
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500/25 to-cyan-500/25 font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-300 ring-1 ring-cyan-500/25 transition group-hover:ring-cyan-400/60">
                {actor.full_name.slice(0, 2).toUpperCase()}
              </div>
              {!collapsed && (
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-fg transition group-hover:text-cyan-600 dark:group-hover:text-cyan-300">
                    {actor.full_name}
                  </div>
                  <div className="truncate text-xs text-fg-subtle">
                    {ROLE_LABELS[actor.role] ?? actor.role}
                  </div>
                </div>
              )}
            </button>
            {!collapsed && (
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => openProfileModal("security")}
                  className="rounded-lg p-2 text-fg-muted transition hover:bg-cyan-500/12 hover:text-cyan-500 cursor-pointer"
                  title="Đổi mật khẩu"
                >
                  <KeyRound className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="rounded-lg p-2 text-fg-muted transition hover:bg-rose-500/12 hover:text-rose-500 cursor-pointer"
                  title="Đăng xuất"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen w-full overflow-x-clip">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 border-r border-border bg-surface/85 backdrop-blur-xl transition-all duration-200 lg:block",
          collapsed ? "w-[76px]" : "w-[268px]",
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
          <aside className="relative z-10 h-full w-[272px] border-r border-border bg-surface">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-border bg-surface/80 px-4 backdrop-blur-xl sm:gap-3 sm:px-5 lg:px-8">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="shrink-0 rounded-lg p-2 text-fg-muted hover:bg-surface-elevated hover:text-fg lg:hidden cursor-pointer"
              aria-label="Mở menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-surface-elevated/75 px-3 py-2 text-sm text-fg-muted transition hover:border-border-strong hover:text-fg sm:max-w-80 sm:px-3.5 cursor-pointer"
            >
              <Command className="h-4 w-4 shrink-0 text-fg-subtle" />
              <span className="min-w-0 flex-1 truncate text-left">
                {isSeparatedAdmin
                  ? "Tìm nhanh chức năng quản trị..."
                  : canAccessStaffRoute("/", actor, session, can)
                    ? "Tìm máy, khách hoặc lệnh nhanh..."
                    : actor?.role === "KITCHEN"
                      ? "Tìm nhanh Bếp KDS, kho hoặc lệnh..."
                      : actor?.role === "INVENTORY"
                        ? "Tìm nhanh kho, mua hàng hoặc lệnh..."
                        : "Tìm nhanh chức năng hoặc lệnh..."}
              </span>
              <kbd className="hidden rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-xs text-fg-subtle sm:inline">
                Ctrl K
              </kbd>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            {session?.mode === "demo" && (
              <span className="hidden rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 font-mono text-xs font-medium text-indigo-600 dark:text-indigo-300 md:inline-flex">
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
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium",
                sseStatus === "live"
                  ? "border-emerald-500/25 bg-emerald-500/8 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
              )}
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  sseStatus === "live" ? "bg-emerald-500 dark:bg-emerald-400 animate-pulse" : "bg-amber-400",
                )}
              />
              <Radio className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{sseLabel}</span>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-surface text-fg-muted transition hover:border-border-strong hover:text-fg cursor-pointer"
              title={theme === "dark" ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Staff Account Menu (Top-right quick access to My Profile & Security) */}
            {actor && (
              <div ref={accountMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((v) => !v)}
                  aria-label="Menu tài khoản nhân sự"
                  aria-expanded={accountMenuOpen}
                  aria-haspopup="menu"
                  className={cn(
                    "flex h-9 items-center gap-2 rounded-xl border px-2 text-left transition cursor-pointer",
                    accountMenuOpen
                      ? "border-cyan-500/45 bg-cyan-500/10 text-fg"
                      : "border-border bg-surface text-fg hover:border-border-strong hover:bg-surface-elevated",
                  )}
                >
                  <div className="flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500/25 to-cyan-500/25 font-mono text-[11px] font-bold text-cyan-600 dark:text-cyan-300 ring-1 ring-cyan-500/30">
                    {actor.full_name.slice(0, 2).toUpperCase()}
                  </div>
                  <span className="hidden max-w-[120px] truncate text-xs font-semibold md:inline">
                    {actor.full_name}
                  </span>
                  <ChevronDown
                    className={cn(
                      "hidden h-3.5 w-3.5 text-fg-subtle transition-transform sm:inline",
                      accountMenuOpen && "rotate-180",
                    )}
                  />
                </button>

                <AnimatePresence>
                  {accountMenuOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.97 }}
                      transition={{ duration: 0.14 }}
                      role="menu"
                      className="absolute right-0 mt-2 w-64 overflow-hidden rounded-2xl border border-border-strong bg-surface shadow-2xl z-50"
                    >
                      <div className="border-b border-border bg-surface-elevated/60 px-4 py-3">
                        <div className="truncate text-sm font-bold text-fg">{actor.full_name}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-fg-muted">
                          <span className="font-mono">@{actor.username}</span>
                          <span>•</span>
                          <span className="truncate">{ROLE_LABELS[actor.role] ?? actor.role}</span>
                        </div>
                        <div className="mt-1 truncate text-[11px] text-fg-subtle">
                          {isSeparatedAdmin ? "Phân quyền toàn chuỗi" : actor.store_name}
                        </div>
                      </div>

                      <div className="p-1.5">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => openProfileModal("profile")}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-fg transition hover:bg-surface-elevated cursor-pointer"
                        >
                          <UserRound className="h-4 w-4 text-cyan-500" />
                          Hồ sơ của tôi
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => openProfileModal("security")}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-fg transition hover:bg-surface-elevated cursor-pointer"
                        >
                          <KeyRound className="h-4 w-4 text-indigo-400" />
                          Bảo mật & Đổi mật khẩu
                        </button>
                      </div>

                      <div className="border-t border-border p-1.5">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            void handleLogout();
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-rose-500 transition hover:bg-rose-500/10 cursor-pointer"
                        >
                          <LogOut className="h-4 w-4" />
                          Đăng xuất
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </div>
        </header>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-7 lg:px-8 xl:px-10">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="mx-auto min-w-0 max-w-[1600px]"
          >
            <ErrorBoundary resetKey={location.pathname}>
              <Outlet />
            </ErrorBoundary>
          </motion.div>
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />

      <StaffProfileModal
        open={profileModalOpen}
        initialTab={profileModalTab}
        actor={actor}
        mustChangePassword={mustChangePassword}
        canManageHr={can("manage_employees") && !isSeparatedAdmin}
        onClose={() => setProfileModalOpen(false)}
        onOpenHrAdmin={() => navigate("/admin")}
        onChangePassword={changePassword}
        onLogout={handleLogout}
      />
    </div>
  );
}

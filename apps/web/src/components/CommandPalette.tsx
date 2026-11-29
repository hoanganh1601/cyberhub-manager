import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  BarChart3,
  Bot,
  Briefcase,
  Gamepad2,
  LogOut,
  Monitor,
  Moon,
  ReceiptText,
  Search,
  Shield,
  Sun,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import type { MachineList } from "@cyberhub/api-contract";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { cn, MACHINE_STATUS_META } from "@/lib/utils";

interface CommandItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  badge?: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { actor, session, logout, can } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const isSeparatedAdmin = session?.rbac_policy === "separated" && actor?.role === "ADMIN";

  const cachedMachines = queryClient.getQueryData<MachineList>(["machines"]);

  const items = useMemo<CommandItem[]>(() => {
    const navItems: CommandItem[] = isSeparatedAdmin
      ? [
          {
            id: "nav-admin",
            group: "Bảo mật & Phân quyền",
            title: "Tài khoản & Phân quyền nhân sự (ADMIN)",
            subtitle: "Cấp tài khoản từ Hồ sơ HR, phân vai trò, gán cơ sở phụ & đặt lại mật khẩu",
            icon: Shield,
            onSelect: () => navigate("/admin"),
          },
        ]
      : [
          {
            id: "nav-machines",
            group: "Điều hướng",
            title: "Tổng quan dàn máy",
            subtitle: "Theo dõi phiên chơi thời gian thực, mở máy & thanh toán",
            icon: Monitor,
            onSelect: () => navigate("/"),
          },
          {
            id: "nav-customers",
            group: "Điều hướng",
            title: "Khách hàng & Ví hội viên",
            subtitle: "Tra cứu hội viên, nạp tiền ví, lịch sử giao dịch",
            icon: Users,
            onSelect: () => navigate("/customers"),
          },
          {
            id: "nav-invoices",
            group: "Điều hướng",
            title: "Hóa đơn & Kiểm soát",
            subtitle: "Danh sách hóa đơn đã thu và hủy hóa đơn",
            icon: ReceiptText,
            onSelect: () => navigate("/invoices"),
          },
          ...(can("view_revenue")
            ? [
                {
                  id: "nav-revenue",
                  group: "Điều hướng",
                  title: "Báo cáo doanh thu",
                  subtitle: "Tổng hợp doanh thu theo ngày & hiệu suất dàn máy",
                  icon: BarChart3,
                  onSelect: () => navigate("/revenue"),
                },
              ]
            : []),
          {
            id: "nav-pos",
            group: "Điều hướng",
            title: "POS F&B & Bếp (KDS)",
            subtitle: "Hàng đợi bếp Kanban realtime SSE, thu tiền & quản lý thực đơn",
            icon: UtensilsCrossed,
            onSelect: () => navigate("/pos"),
          },
          {
            id: "nav-backoffice",
            group: "Điều hướng",
            title: "Hậu cần: Kho · Ca · Bảo trì · Mua hàng · Đối tác",
            subtitle: "Quản lý két tiền, nguyên liệu, kiểm kê, sự cố và nhà cung cấp",
            icon: Briefcase,
            onSelect: () => navigate("/backoffice"),
          },
          {
            id: "nav-admin",
            group: "Điều hướng",
            title: "Quản trị Chuỗi, Nhân sự & Khuyến mãi",
            subtitle: "Cơ sở, tài khoản HR, hạng thành viên, voucher & quảng cáo",
            icon: Shield,
            onSelect: () => navigate("/admin"),
          },
          {
            id: "nav-assistant",
            group: "Điều hướng",
            title: "Trợ lý Quản trị CyberHub AI (Gemini)",
            subtitle: "Phân tích doanh thu, cảnh báo kho & bảo trì theo quyền RBAC",
            icon: Bot,
            onSelect: () => navigate("/assistant"),
          },
          {
            id: "nav-customer-portal",
            group: "Điều hướng",
            title: "Cổng Khách hàng (Gaming UI)",
            subtitle: "Xem giao diện Dual-Personality cho hội viên",
            icon: Gamepad2,
            onSelect: () => navigate("/customer-preview"),
          },
        ];

    const machineItems: CommandItem[] = isSeparatedAdmin
      ? []
      : (cachedMachines?.items ?? []).map((m) => ({
          id: `machine-${m.machine_id}`,
          group: "Dàn máy đang hoạt động",
          title: `${m.machine_code} — ${m.name}`,
          subtitle: m.active_session
            ? `Đang chơi: ${m.active_session.session.customer_name}`
            : `${m.room_type} • ${m.hourly_rate.toLocaleString("vi-VN")} ₫/giờ`,
          badge: MACHINE_STATUS_META[m.status]?.label ?? m.status,
          icon: Monitor,
          onSelect: () => navigate(`/?focus=${encodeURIComponent(m.machine_code)}`),
        }));

    const actionItems: CommandItem[] = [
      {
        id: "act-theme",
        group: "Thao tác nhanh",
        title: theme === "dark" ? "Chuyển sang giao diện Sáng" : "Chuyển sang giao diện Tối",
        subtitle: "Đồng bộ toàn bộ bảng điều khiển",
        icon: theme === "dark" ? Sun : Moon,
        onSelect: toggleTheme,
      },
      {
        id: "act-logout",
        group: "Thao tác nhanh",
        title: "Đăng xuất khỏi phiên làm việc",
        subtitle: "Thu hồi refresh token và xóa cookie bảo mật",
        icon: LogOut,
        onSelect: () => {
          void logout().then(() => navigate("/login"));
        },
      },
    ];

    const all = [...navItems, ...machineItems, ...actionItems];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 12);
    return all
      .filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          (item.subtitle ?? "").toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q),
      )
      .slice(0, 14);
  }, [cachedMachines, query, navigate, can, theme, toggleTheme, logout, isSeparatedAdmin]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
      } else if (e.key === "Enter" && items[activeIndex]) {
        e.preventDefault();
        items[activeIndex].onSelect();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, items, activeIndex, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ type: "spring", stiffness: 460, damping: 34 }}
            className="relative z-10 w-full max-w-xl overflow-hidden rounded-2xl border border-border-strong bg-surface shadow-2xl"
          >
            <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
              <Search className="h-4 w-4 text-fg-muted shrink-0" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm máy (PC01, VIP...), chuyển trang hoặc chạy lệnh nhanh..."
                className="w-full bg-transparent text-sm text-fg placeholder:text-fg-subtle focus:outline-none"
              />
              <kbd className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
                ESC
              </kbd>
            </div>
            <div className="max-h-[380px] overflow-y-auto p-2">
              {items.length === 0 ? (
                <div className="py-10 text-center text-sm text-fg-muted">
                  Không tìm thấy kết quả phù hợp cho &ldquo;{query}&rdquo;.
                </div>
              ) : (
                items.map((item, idx) => {
                  const Icon = item.icon;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        item.onSelect();
                        onClose();
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer",
                        active ? "bg-cyan-500/12 text-fg" : "text-fg-muted hover:bg-surface-elevated",
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div
                          className={cn(
                            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border",
                            active
                              ? "border-cyan-500/35 bg-cyan-500/15 text-cyan-500 dark:text-cyan-300"
                              : "border-border bg-surface-elevated text-fg-muted",
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-fg">{item.title}</div>
                          {item.subtitle && (
                            <div className="truncate text-xs text-fg-muted">{item.subtitle}</div>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {item.badge && (
                          <span className="rounded-md bg-surface-elevated px-2 py-0.5 text-[11px] font-medium text-fg-muted">
                            {item.badge}
                          </span>
                        )}
                        <span className="text-[11px] text-fg-subtle">{item.group}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
            <div className="flex items-center justify-between border-t border-border bg-surface-elevated/50 px-4 py-2 text-[11px] text-fg-subtle">
              <div className="flex items-center gap-3">
                <span>↑↓ Di chuyển</span>
                <span>↵ Chọn</span>
              </div>
              <span className="font-mono">CyberHub Command Palette</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

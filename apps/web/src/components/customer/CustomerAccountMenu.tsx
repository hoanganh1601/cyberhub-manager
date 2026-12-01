import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Crown,
  LogOut,
  Monitor,
  ReceiptText,
  ShieldCheck,
  Sparkles,
  Ticket,
  UserCog,
  Wallet,
} from "lucide-react";
import type { PortalDashboard } from "@cyberhub/api-contract";
import { api } from "@/lib/api";
import { cn, formatVnd } from "@/lib/utils";

export type ProfileSection = "general" | "security";

interface CustomerAccountMenuProps {
  dash?: PortalDashboard;
  fallbackName?: string;
  fallbackUsername?: string;
  isLive: boolean;
  previewMode?: boolean;
  hasStaffActor?: boolean;
  isProfileActive: boolean;
  onOpenProfile: (section: ProfileSection) => void;
  onOpenInvoices: () => void;
  onOpenVouchers: () => void;
  onReturnStaff?: () => void;
  onLogout: () => void;
}

const TIER_VISUAL: Record<
  string,
  { label: string; ring: string; badge: string; text: string }
> = {
  PLATINUM: {
    label: "Hạng Bạch Kim",
    ring: "ring-cyan-300/80 shadow-[0_0_14px_rgba(34,211,238,0.45)]",
    badge: "border-cyan-400/40 bg-cyan-500/15 text-cyan-200",
    text: "text-cyan-300",
  },
  GOLD: {
    label: "Hạng Vàng",
    ring: "ring-amber-400/80 shadow-[0_0_14px_rgba(251,191,36,0.4)]",
    badge: "border-amber-400/40 bg-amber-500/15 text-amber-200",
    text: "text-amber-300",
  },
  SILVER: {
    label: "Hạng Bạc",
    ring: "ring-sky-300/70 shadow-[0_0_12px_rgba(56,189,248,0.35)]",
    badge: "border-sky-400/35 bg-sky-500/15 text-sky-200",
    text: "text-sky-300",
  },
  BRONZE: {
    label: "Hạng Đồng",
    ring: "ring-orange-400/60",
    badge: "border-orange-400/35 bg-orange-500/15 text-orange-200",
    text: "text-orange-300",
  },
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return (name.trim().slice(0, 2) || "CH").toUpperCase();
}

export function CustomerAccountMenu({
  dash,
  fallbackName = "Hội viên CyberHub",
  fallbackUsername = "member",
  isLive,
  previewMode = false,
  hasStaffActor = false,
  isProfileActive,
  onOpenProfile,
  onOpenInvoices,
  onOpenVouchers,
  onReturnStaff,
  onLogout,
}: CustomerAccountMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const displayName = dash?.profile.full_name || fallbackName;
  const username = dash?.profile.username || fallbackUsername;
  const tierKey = (dash?.member.tier ?? "BRONZE").toUpperCase();
  const tierMeta = TIER_VISUAL[tierKey] ?? TIER_VISUAL.BRONZE;
  const activeSession = dash?.active_sessions?.[0];
  const avatarSrc = dash?.avatar_version && isLive ? api.portal.avatarUrl(dash.avatar_version) : null;

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      {/* Top-Right Profile Trigger Pill */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Menu tài khoản hội viên"
        aria-expanded={open}
        aria-haspopup="menu"
        className={cn(
          "group flex items-center gap-2.5 rounded-2xl border px-2 py-1.5 pr-2.5 text-left transition-all cursor-pointer",
          open || isProfileActive
            ? "border-cyan-400/55 bg-gradient-to-r from-cyan-500/18 via-slate-900/90 to-fuchsia-500/15 shadow-[0_0_24px_-8px_rgba(34,211,238,0.55)]"
            : "border-white/12 bg-white/[0.05] hover:border-cyan-400/35 hover:bg-white/[0.09]",
        )}
      >
        {/* Avatar with Tier Ring + Online Pulse Dot */}
        <div className="relative shrink-0">
          {avatarSrc ? (
            <img
              src={avatarSrc}
              alt={displayName}
              className={cn("h-8 w-8 rounded-full object-cover ring-2", tierMeta.ring)}
            />
          ) : (
            <div
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-cyan-500/35 via-sky-500/30 to-fuchsia-500/35 font-mono text-xs font-black text-white ring-2",
                tierMeta.ring,
              )}
            >
              {getInitials(displayName)}
            </div>
          )}
          <span
            className={cn(
              "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-slate-950",
              activeSession ? "bg-emerald-400 animate-pulse" : "bg-emerald-400",
            )}
          />
        </div>

        {/* Name & Rank Subtitle (Desktop / Tablet) */}
        <div className="hidden min-w-0 max-w-[148px] sm:block">
          <div className="truncate text-[13px] font-bold leading-tight text-white">
            {displayName}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] leading-none">
            <span className={cn("font-semibold", tierMeta.text)}>{tierMeta.label}</span>
            {activeSession && (
              <>
                <span className="text-slate-600">•</span>
                <span className="font-mono font-bold text-emerald-300">
                  {activeSession.machine_code}
                </span>
              </>
            )}
          </div>
        </div>

        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 group-hover:text-white",
            open && "rotate-180 text-cyan-300",
          )}
        />
      </button>

      {/* Floating Glass Dropdown */}
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="absolute right-0 top-[calc(100%+10px)] z-50 w-[308px] origin-top-right overflow-hidden rounded-2xl border border-white/15 bg-slate-950/95 shadow-[0_24px_64px_-16px_rgba(0,0,0,0.85),0_0_0_1px_rgba(34,211,238,0.12)] backdrop-blur-2xl"
          >
            {/* Accent Top Hairline */}
            <div className="h-[2px] bg-gradient-to-r from-cyan-400 via-sky-500 to-fuchsia-500" />

            {/* Gamer Identity Header */}
            <div className="border-b border-white/10 bg-gradient-to-br from-slate-900/90 via-slate-950 to-indigo-950/40 p-4">
              <div className="flex items-center gap-3">
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt={displayName}
                    className={cn("h-11 w-11 rounded-2xl object-cover ring-2", tierMeta.ring)}
                  />
                ) : (
                  <div
                    className={cn(
                      "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/35 to-fuchsia-500/35 font-mono text-sm font-black text-white ring-2",
                      tierMeta.ring,
                    )}
                  >
                    {getInitials(displayName)}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-sm font-bold text-white">
                    {displayName}
                  </div>
                  <div className="truncate font-mono text-xs text-slate-400">@{username}</div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
                        tierMeta.badge,
                      )}
                    >
                      <Crown className="h-2.5 w-2.5" />
                      {tierMeta.label}
                    </span>
                    {activeSession && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                        <Monitor className="h-2.5 w-2.5" />
                        {activeSession.machine_code}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Compact Wallet & Points Strip */}
              {dash && (
                <div className="mt-3.5 grid grid-cols-2 gap-2">
                  <div className="rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-2">
                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <Wallet className="h-3 w-3 text-cyan-400" />
                      Số dư ví
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-extrabold text-white tabular-nums">
                      {formatVnd(dash.wallet.balance)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-2">
                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <Sparkles className="h-3 w-3 text-fuchsia-400" />
                      Điểm hạng
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-extrabold text-fuchsia-200 tabular-nums">
                      {dash.member.points.toLocaleString("vi-VN")} điểm
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Primary Account Actions */}
            <div className="p-2">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenProfile("general");
                }}
                className="group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/[0.07] cursor-pointer"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-400/25">
                  <UserCog className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold text-white">
                    Hồ sơ &amp; Ảnh đại diện
                  </span>
                  <span className="block text-[11px] text-slate-400">
                    Họ tên, SĐT, ảnh cá nhân
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-cyan-300" />
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenProfile("security");
                }}
                className="group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/[0.07] cursor-pointer"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/25">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold text-white">
                    Đổi mật khẩu &amp; Bảo mật
                  </span>
                  <span className="block text-[11px] text-slate-400">
                    Mật khẩu &amp; bảo vệ đa thiết bị
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-emerald-300" />
              </button>

              <div className="my-1.5 border-t border-white/8" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenInvoices();
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-slate-200 transition hover:bg-white/[0.07] hover:text-white cursor-pointer"
              >
                <ReceiptText className="h-4 w-4 text-sky-400" />
                Lịch sử &amp; Hóa đơn của tôi
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenVouchers();
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-slate-200 transition hover:bg-white/[0.07] hover:text-white cursor-pointer"
              >
                <Ticket className="h-4 w-4 text-fuchsia-400" />
                Kho Voucher &amp; Ưu đãi
              </button>
            </div>

            {/* Footer Logout / Staff Return */}
            <div className="border-t border-white/10 bg-white/[0.02] p-2">
              {previewMode && hasStaffActor && onReturnStaff ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onReturnStaff();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-cyan-300 transition hover:bg-cyan-500/12 cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Quay lại Staff Portal
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onLogout();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-rose-400 transition hover:bg-rose-500/12 hover:text-rose-300 cursor-pointer"
                >
                  <LogOut className="h-4 w-4" />
                  Đăng xuất tài khoản
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

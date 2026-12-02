import { useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  BadgeCheck,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Monitor,
  Phone,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  UserCog,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import type { PortalDashboard, PortalProfile } from "@cyberhub/api-contract";
import type { ProfileSection } from "./CustomerAccountMenu";
import { CustomerPrivacyPanel } from "./CustomerPrivacyPanel";
import { ActiveSessionsPanel } from "@/components/ActiveSessionsPanel";
import { Button } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, formatVnd } from "@/lib/utils";

interface CustomerProfileCenterProps {
  dash?: PortalDashboard;
  profile?: PortalProfile;
  isLive: boolean;
  section: ProfileSection;
  onSectionChange: (section: ProfileSection) => void;
  onBackToOverview: () => void;

  // Profile form controlled state
  fullName: string;
  onFullNameChange: (v: string) => void;
  phone: string;
  onPhoneChange: (v: string) => void;
  profilePassword: string;
  onProfilePasswordChange: (v: string) => void;
  savingProfile: boolean;
  onSubmitProfile: (e: FormEvent) => void;

  // Avatar actions
  uploadingAvatar: boolean;
  deletingAvatar: boolean;
  onUploadAvatar: (file: File) => void;
  onDeleteAvatar: () => void;

  // Password form controlled state
  curPw: string;
  onCurPwChange: (v: string) => void;
  newPw: string;
  onNewPwChange: (v: string) => void;
  confirmPw: string;
  onConfirmPwChange: (v: string) => void;
  savingPassword: boolean;
  onSubmitPassword: (e: FormEvent) => void;
}

const TIER_BADGE: Record<string, { label: string; gradient: string; pill: string }> = {
  PLATINUM: {
    label: "Hạng Bạch Kim",
    gradient: "from-cyan-400 via-sky-300 to-fuchsia-400",
    pill: "border-cyan-400/45 bg-cyan-500/15 text-cyan-200",
  },
  GOLD: {
    label: "Hạng Vàng",
    gradient: "from-amber-300 via-yellow-400 to-orange-400",
    pill: "border-amber-400/45 bg-amber-500/15 text-amber-200",
  },
  SILVER: {
    label: "Hạng Bạc",
    gradient: "from-slate-200 via-sky-300 to-indigo-300",
    pill: "border-sky-400/40 bg-sky-500/15 text-sky-200",
  },
  BRONZE: {
    label: "Hạng Đồng",
    gradient: "from-orange-300 via-amber-400 to-rose-400",
    pill: "border-orange-400/40 bg-orange-500/15 text-orange-200",
  },
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  return (name.trim().slice(0, 2) || "CH").toUpperCase();
}

function evaluatePasswordStrength(pw: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  color: string;
} {
  if (!pw) return { score: 0, label: "Nhập mật khẩu mới", color: "text-slate-400" };
  let score = 0;
  if (pw.length >= 6) score += 1;
  if (pw.length >= 10) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) score += 1;
  const clamped = Math.min(4, Math.max(1, score)) as 1 | 2 | 3 | 4;
  if (clamped === 1) return { score: 1, label: "Yếu", color: "text-rose-400" };
  if (clamped === 2) return { score: 2, label: "Trung bình", color: "text-amber-400" };
  if (clamped === 3) return { score: 3, label: "Khá mạnh", color: "text-cyan-300" };
  return { score: 4, label: "Rất mạnh", color: "text-emerald-400" };
}

export function CustomerProfileCenter({
  dash,
  profile,
  isLive,
  section,
  onSectionChange,
  onBackToOverview,
  fullName,
  onFullNameChange,
  phone,
  onPhoneChange,
  profilePassword,
  onProfilePasswordChange,
  savingProfile,
  onSubmitProfile,
  uploadingAvatar,
  deletingAvatar,
  onUploadAvatar,
  onDeleteAvatar,
  curPw,
  onCurPwChange,
  newPw,
  onNewPwChange,
  confirmPw,
  onConfirmPwChange,
  savingPassword,
  onSubmitPassword,
}: CustomerProfileCenterProps) {
  const [showProfilePw, setShowProfilePw] = useState(false);
  const [showCurPw, setShowCurPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [copiedUser, setCopiedUser] = useState(false);

  const displayName = fullName || profile?.full_name || dash?.profile.full_name || "Hội viên CyberHub";
  const username = profile?.username || dash?.profile.username || "member";
  const customerCode = profile?.customer_code || (dash ? `KH${String(dash.profile.customer_id).padStart(3, "0")}` : "KH001");
  const tierKey = (dash?.member.tier ?? "BRONZE").toUpperCase();
  const tierInfo = TIER_BADGE[tierKey] ?? TIER_BADGE.BRONZE;
  const activeSession = dash?.active_sessions?.[0];
  const avatarSrc = dash?.avatar_version && isLive ? api.portal.avatarUrl(dash.avatar_version) : null;

  const strength = evaluatePasswordStrength(newPw);
  const passwordsMatch = Boolean(newPw) && newPw === confirmPw;
  const hasMismatch = Boolean(confirmPw) && newPw !== confirmPw;

  function copyUsername() {
    void navigator.clipboard?.writeText(username);
    setCopiedUser(true);
    toast.success(`Đã sao chép tài khoản @${username}`);
    window.setTimeout(() => setCopiedUser(false), 1800);
  }

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToOverview}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-3 text-xs font-semibold text-slate-300 transition hover:border-cyan-400/40 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Về Tổng quan
          </button>
          <div>
            <h2 className="font-display text-xl font-bold tracking-tight text-white">
              Trung tâm Tài khoản &amp; Bảo mật
            </h2>
            <p className="text-xs text-slate-400">
              Quản lý hồ sơ hội viên CyberHub, ảnh đại diện và bảo mật đăng nhập.
            </p>
          </div>
        </div>
      </div>

      {/* Signature CyberHub Gamer Identity Banner */}
      <div
        className="relative overflow-hidden rounded-3xl border border-white/12 bg-gradient-to-br from-[#081229] via-[#0f1d3e] to-[#1b1238] shadow-[0_24px_60px_-24px_rgba(6,182,212,0.45)]"
        style={{
          backgroundImage:
            "radial-gradient(600px circle at 12% 0%, rgba(34,211,238,0.16), transparent 55%), radial-gradient(500px circle at 92% 100%, rgba(192,132,252,0.18), transparent 55%), linear-gradient(rgba(148,163,184,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.05) 1px, transparent 1px)",
          backgroundSize: "auto, auto, 28px 28px, 28px 28px",
        }}
      >
        <div className="h-1 bg-gradient-to-r from-cyan-400 via-sky-500 to-fuchsia-500" />
        <div className="p-6 sm:p-7">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            {/* Left: Interactive Avatar + Identity */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="relative w-fit shrink-0">
                <label
                  className={cn(
                    "group relative block h-22 w-22 overflow-hidden rounded-3xl p-[2.5px] transition",
                    `bg-gradient-to-br ${tierInfo.gradient}`,
                    isLive ? "cursor-pointer" : "cursor-not-allowed opacity-80",
                  )}
                  title={isLive ? "Nhấn để đổi ảnh đại diện" : "Chế độ xem trước"}
                >
                  <div className="relative h-full w-full overflow-hidden rounded-[21px] bg-slate-950">
                    {avatarSrc ? (
                      <img
                        src={avatarSrc}
                        alt={displayName}
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105 group-hover:brightness-75"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-cyan-500/25 via-slate-900 to-fuchsia-500/30 font-mono text-2xl font-black text-white">
                        {getInitials(displayName)}
                      </div>
                    )}
                    {isLive && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/60 opacity-0 transition group-hover:opacity-100">
                        <Camera className="h-5 w-5 text-cyan-300" />
                        <span className="mt-0.5 text-[10px] font-bold text-white">Đổi ảnh</span>
                      </div>
                    )}
                  </div>
                  <input
                    type="file"
                    disabled={!isLive || uploadingAvatar}
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onUploadAvatar(f);
                      e.target.value = "";
                    }}
                  />
                </label>
                <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-slate-950 bg-emerald-400 text-slate-950 shadow">
                  <BadgeCheck className="h-3.5 w-3.5" />
                </span>
              </div>

              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-2xl font-black tracking-tight text-white">
                    {displayName}
                  </h3>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider",
                      tierInfo.pill,
                    )}
                  >
                    <Crown className="h-3 w-3" />
                    {tierInfo.label}
                  </span>
                  {activeSession && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                      <Monitor className="h-3 w-3" />
                      Đang ngồi {activeSession.machine_code}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-300">
                  <button
                    type="button"
                    onClick={copyUsername}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1 font-mono text-xs text-cyan-200 transition hover:border-cyan-400/40 hover:bg-cyan-500/10 cursor-pointer"
                    title="Sao chép tên đăng nhập"
                  >
                    @{username}
                    {copiedUser ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3 text-slate-400" />
                    )}
                  </button>
                  <span className="font-mono text-slate-400">
                    Mã hội viên: <strong className="text-slate-200">{customerCode}</strong>
                  </span>
                  {dash?.stores?.[0]?.name && (
                    <span className="text-slate-400">• {dash.stores[0].name}</span>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Telemetry Pills */}
            {dash && (
              <div className="grid grid-cols-3 gap-2.5 sm:min-w-[330px]">
                <div className="rounded-2xl border border-white/10 bg-slate-950/55 px-3.5 py-2.5 backdrop-blur">
                  <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <Wallet className="h-3 w-3 text-cyan-400" />
                    Tổng ví
                  </div>
                  <div className="mt-1 font-mono text-sm font-black text-white tabular-nums">
                    {formatVnd(dash.wallet.balance)}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-slate-950/55 px-3.5 py-2.5 backdrop-blur">
                  <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <Sparkles className="h-3 w-3 text-fuchsia-400" />
                    Điểm hạng
                  </div>
                  <div className="mt-1 font-mono text-sm font-black text-fuchsia-200 tabular-nums">
                    {dash.member.points.toLocaleString("vi-VN")}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-slate-950/55 px-3.5 py-2.5 backdrop-blur">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Phiên chơi
                  </div>
                  <div className="mt-1 font-mono text-sm font-black text-emerald-300 tabular-nums">
                    {dash.totals.paid_invoices} hóa đơn
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Tier Progress Strip */}
          {dash?.member.enabled && dash.member.next_tier && (
            <div className="mt-5 border-t border-white/10 pt-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">
                  Tiến độ thăng hạng{" "}
                  <strong className="font-mono text-cyan-300">{dash.member.next_tier}</strong>
                </span>
                <span className="font-mono font-bold text-slate-200 tabular-nums">
                  {dash.member.progress_percent}% · còn{" "}
                  {formatVnd(dash.member.remaining_spend ?? 0)}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className={cn(
                    "h-full rounded-full bg-gradient-to-r transition-all duration-500",
                    tierInfo.gradient,
                  )}
                  style={{ width: `${Math.min(100, Math.max(4, dash.member.progress_percent))}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modern 2-Column Account Settings Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Navigation Rail */}
        <aside className="space-y-4 lg:col-span-4">
          <div className="rounded-3xl border border-white/12 bg-slate-900/75 p-3 backdrop-blur-xl">
            <div className="px-3 py-2 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">
              Danh mục cài đặt
            </div>
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => onSectionChange("general")}
                className={cn(
                  "flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left transition cursor-pointer",
                  section === "general"
                    ? "bg-gradient-to-r from-cyan-500/20 to-sky-500/10 text-white ring-1 ring-cyan-400/40"
                    : "text-slate-300 hover:bg-white/[0.05] hover:text-white",
                )}
              >
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                    section === "general"
                      ? "bg-cyan-500/20 text-cyan-300"
                      : "bg-white/[0.06] text-slate-400",
                  )}
                >
                  <UserCog className="h-4.5 w-4.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold">Thông tin cá nhân</span>
                  <span className="block text-xs text-slate-400">
                    Họ tên, số điện thoại &amp; ảnh đại diện
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => onSectionChange("security")}
                className={cn(
                  "flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left transition cursor-pointer",
                  section === "security"
                    ? "bg-gradient-to-r from-emerald-500/20 to-cyan-500/10 text-white ring-1 ring-emerald-400/40"
                    : "text-slate-300 hover:bg-white/[0.05] hover:text-white",
                )}
              >
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                    section === "security"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-white/[0.06] text-slate-400",
                  )}
                >
                  <ShieldCheck className="h-4.5 w-4.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold">Bảo mật &amp; Mật khẩu</span>
                  <span className="block text-xs text-slate-400">
                    Đổi mật khẩu &amp; bảo vệ phiên đăng nhập
                  </span>
                </span>
              </button>
            </div>
          </div>

          {/* Security Health Summary Card */}
          <div className="rounded-3xl border border-white/10 bg-slate-900/60 p-5 backdrop-blur-xl">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-emerald-300">
              <ShieldCheck className="h-4 w-4" />
              Trạng thái bảo mật
            </div>
            <ul className="mt-3.5 space-y-2.5 text-xs text-slate-300">
              <li className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Tài khoản</span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  Đang hoạt động
                </span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Thu hồi phiên cũ</span>
                <span className="font-semibold text-slate-200">Tự động khi đổi MK</span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Xác thực thay đổi</span>
                <span className="font-semibold text-slate-200">Mật khẩu hiện tại</span>
              </li>
            </ul>
          </div>
        </aside>

        {/* Right Content Panel */}
        <div className="lg:col-span-8">
          {section === "general" ? (
            <motion.div
              key="profile-general"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden rounded-3xl border border-white/12 bg-slate-900/75 backdrop-blur-xl"
            >
              <div className="border-b border-white/10 px-6 py-5">
                <h3 className="flex items-center gap-2.5 font-display text-lg font-bold text-white">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-400/30">
                    <User className="h-4 w-4" />
                  </span>
                  Thông tin hội viên &amp; Ảnh đại diện
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  Cập nhật tên hiển thị tại quầy, số điện thoại liên hệ và ảnh đại diện cá nhân.
                </p>
              </div>

              <div className="space-y-6 p-6">
                {/* Avatar Upload Bar */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-slate-950/55 p-4">
                  <div className="flex items-center gap-3.5">
                    {avatarSrc ? (
                      <img
                        src={avatarSrc}
                        alt={displayName}
                        className="h-14 w-14 rounded-2xl object-cover ring-2 ring-cyan-400/40"
                      />
                    ) : (
                      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/30 to-fuchsia-500/30 font-mono text-lg font-black text-white ring-1 ring-white/20">
                        {getInitials(displayName)}
                      </div>
                    )}
                    <div>
                      <div className="text-sm font-bold text-white">Ảnh đại diện hội viên</div>
                      <div className="text-xs text-slate-400">
                        Hỗ trợ PNG, JPG hoặc WebP · Khuyên dùng ảnh vuông rõ nét
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      className={cn(
                        "inline-flex h-9 items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3.5 text-xs font-bold text-cyan-200 transition hover:bg-cyan-500/25",
                        isLive ? "cursor-pointer" : "pointer-events-none opacity-50",
                      )}
                    >
                      <Camera className="h-3.5 w-3.5" />
                      {uploadingAvatar ? "Đang tải lên..." : "Tải ảnh mới"}
                      <input
                        type="file"
                        disabled={!isLive || uploadingAvatar}
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) onUploadAvatar(f);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {dash?.avatar_version && isLive && (
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={deletingAvatar}
                        onClick={onDeleteAvatar}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Xóa ảnh
                      </Button>
                    )}
                  </div>
                </div>

                {/* Profile Form */}
                <form onSubmit={onSubmitProfile} className="space-y-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                        Họ và tên hiển thị
                      </label>
                      <div className="relative">
                        <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                        <input
                          required
                          disabled={!isLive}
                          value={fullName || dash?.profile.full_name || ""}
                          onChange={(e) => onFullNameChange(e.target.value)}
                          placeholder="Nguyễn Văn An"
                          className="h-11 w-full rounded-xl border border-white/12 bg-slate-950/90 pl-10 pr-3.5 text-sm text-white transition placeholder:text-slate-500 focus:border-cyan-400/70 focus:outline-none focus:ring-2 focus:ring-cyan-400/20 disabled:opacity-60"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                        Số điện thoại (10 số)
                      </label>
                      <div className="relative">
                        <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                        <input
                          required
                          disabled={!isLive}
                          value={phone}
                          onChange={(e) => onPhoneChange(e.target.value)}
                          placeholder="0901000001"
                          className="h-11 w-full rounded-xl border border-white/12 bg-slate-950/90 pl-10 pr-3.5 font-mono text-sm text-white transition placeholder:text-slate-500 focus:border-cyan-400/70 focus:outline-none focus:ring-2 focus:ring-cyan-400/20 disabled:opacity-60"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                      Xác nhận bằng mật khẩu hiện tại
                    </label>
                    <div className="relative">
                      <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                      <input
                        type={showProfilePw ? "text" : "password"}
                        required
                        disabled={!isLive}
                        value={profilePassword}
                        onChange={(e) => onProfilePasswordChange(e.target.value)}
                        placeholder="Nhập mật khẩu để xác thực thay đổi"
                        className="h-11 w-full rounded-xl border border-white/12 bg-slate-950/90 pl-10 pr-11 text-sm text-white transition placeholder:text-slate-500 focus:border-cyan-400/70 focus:outline-none focus:ring-2 focus:ring-cyan-400/20 disabled:opacity-60"
                      />
                      <button
                        type="button"
                        onClick={() => setShowProfilePw((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 transition hover:text-white cursor-pointer"
                        aria-label={showProfilePw ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                      >
                        {showProfilePw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
                    <span className="text-xs text-slate-400">
                      Mọi thay đổi được đồng bộ tức thì tới quầy &amp; hóa đơn điện tử.
                    </span>
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={!isLive || savingProfile}
                      className="min-w-[156px]"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {savingProfile ? "Đang lưu..." : "Lưu thông tin"}
                    </Button>
                  </div>
                </form>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="profile-security"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden rounded-3xl border border-white/12 bg-slate-900/75 backdrop-blur-xl"
            >
              <div className="border-b border-white/10 px-6 py-5">
                <h3 className="flex items-center gap-2.5 font-display text-lg font-bold text-white">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  Đổi mật khẩu &amp; Bảo mật phiên đăng nhập
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  Bảo vệ số dư ví trả trước, điểm tích lũy và lịch sử sử dụng máy trạm của bạn.
                </p>
              </div>

              <div className="space-y-5 p-6">
                {/* Friendly Security Notice (No technical jargon) */}
                <div className="flex items-start gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-500/[0.08] p-4 text-xs leading-relaxed text-emerald-100">
                  <ShieldCheck className="mt-0.5 h-4.5 w-4.5 shrink-0 text-emerald-400" />
                  <div>
                    <strong className="font-bold text-emerald-200">
                      Bảo vệ đa thiết bị tự động:
                    </strong>{" "}
                    Ngay khi đổi mật khẩu thành công, hệ thống sẽ tự động đăng xuất toàn bộ các
                    thiết bị và máy trạm cũ để ngăn truy cập trái phép.
                  </div>
                </div>

                <form onSubmit={onSubmitPassword} className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                      Mật khẩu hiện tại
                    </label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                      <input
                        type={showCurPw ? "text" : "password"}
                        required
                        disabled={!isLive}
                        value={curPw}
                        onChange={(e) => onCurPwChange(e.target.value)}
                        placeholder="Nhập mật khẩu hiện tại"
                        className="h-11 w-full rounded-xl border border-white/12 bg-slate-950/90 pl-10 pr-11 text-sm text-white transition placeholder:text-slate-500 focus:border-emerald-400/70 focus:outline-none focus:ring-2 focus:ring-emerald-400/20 disabled:opacity-60"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurPw((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 transition hover:text-white cursor-pointer"
                        aria-label={showCurPw ? "Ẩn mật khẩu hiện tại" : "Hiện mật khẩu hiện tại"}
                      >
                        {showCurPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                        Mật khẩu mới (tối thiểu 8 ký tự)
                      </label>
                      <div className="relative">
                        <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                        <input
                          type={showNewPw ? "text" : "password"}
                          required
                          minLength={8}
                          disabled={!isLive}
                          value={newPw}
                          onChange={(e) => onNewPwChange(e.target.value)}
                          placeholder="Tối thiểu 8 ký tự"
                          className="h-11 w-full rounded-xl border border-white/12 bg-slate-950/90 pl-10 pr-11 text-sm text-white transition placeholder:text-slate-500 focus:border-emerald-400/70 focus:outline-none focus:ring-2 focus:ring-emerald-400/20 disabled:opacity-60"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPw((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 transition hover:text-white cursor-pointer"
                          aria-label={showNewPw ? "Ẩn mật khẩu mới" : "Hiện mật khẩu mới"}
                        >
                          {showNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                        Xác nhận mật khẩu mới
                      </label>
                      <div className="relative">
                        <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                        <input
                          type={showConfirmPw ? "text" : "password"}
                          required
                          minLength={8}
                          disabled={!isLive}
                          value={confirmPw}
                          onChange={(e) => onConfirmPwChange(e.target.value)}
                          placeholder="Nhập lại mật khẩu mới"
                          className={cn(
                            "h-11 w-full rounded-xl border bg-slate-950/90 pl-10 pr-11 text-sm text-white transition placeholder:text-slate-500 focus:outline-none focus:ring-2 disabled:opacity-60",
                            hasMismatch
                              ? "border-rose-500/70 focus:border-rose-400 focus:ring-rose-500/20"
                              : "border-white/12 focus:border-emerald-400/70 focus:ring-emerald-400/20",
                          )}
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPw((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 transition hover:text-white cursor-pointer"
                          aria-label={showConfirmPw ? "Ẩn xác nhận mật khẩu" : "Hiện xác nhận mật khẩu"}
                        >
                          {showConfirmPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      {hasMismatch && (
                        <p className="mt-1 text-[11px] font-medium text-rose-400">
                          Mật khẩu xác nhận chưa khớp.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Live Password Strength Meter */}
                  <div className="rounded-2xl border border-white/8 bg-slate-950/55 px-4 py-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Độ mạnh mật khẩu</span>
                      <span className={cn("font-bold", strength.color)}>{strength.label}</span>
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((step) => {
                        const active = strength.score >= step;
                        const barColor =
                          strength.score <= 1
                            ? "bg-rose-500"
                            : strength.score === 2
                              ? "bg-amber-400"
                              : strength.score === 3
                                ? "bg-cyan-400"
                                : "bg-emerald-400";
                        return (
                          <div
                            key={step}
                            className={cn(
                              "h-1.5 rounded-full transition-all duration-300",
                              active ? barColor : "bg-white/10",
                            )}
                          />
                        );
                      })}
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                      <span className={cn(newPw.length >= 8 && "text-emerald-300")}>
                        • Tối thiểu 8 ký tự
                      </span>
                      <span className={cn(/\d/.test(newPw) && "text-emerald-300")}>
                        • Có chữ số
                      </span>
                      <span className={cn(passwordsMatch && "text-emerald-300")}>
                        • Khớp mật khẩu xác nhận
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-3 border-t border-white/10 pt-4">
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={!isLive || savingPassword || hasMismatch}
                      className="min-w-[176px]"
                    >
                      <Lock className="h-4 w-4" />
                      {savingPassword ? "Đang cập nhật..." : "Đổi mật khẩu ngay"}
                    </Button>
                  </div>
                </form>
              </div>

              <div className="mt-5 space-y-5">
                <ActiveSessionsPanel enabled={isLive && section === "security"} variant="customer" />
                <CustomerPrivacyPanel isLive={isLive} />
              </div>
            </motion.div>
          )}
        </div>
      </div>
    </div>
  );
}

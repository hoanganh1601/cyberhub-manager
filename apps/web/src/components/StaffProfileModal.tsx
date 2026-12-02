import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Briefcase,
  Building2,
  Calendar,
  Clock,
  CreditCard,
  ExternalLink,
  HeartPulse,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Phone,
  RotateCcw,
  Save,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import type { EmployeeSession, SelfEmployeeProfileDTO } from "@cyberhub/api-contract";
import { Button, Modal, Skeleton } from "@/components/ui";
import { ActiveSessionsPanel } from "@/components/ActiveSessionsPanel";
import { StaffTwoFactorPanel } from "@/components/StaffTwoFactorPanel";
import { api, CyberHubApiError } from "@/lib/api";
import { cn, ROLE_LABELS } from "@/lib/utils";

export type StaffProfileTab = "profile" | "security";

interface StaffProfileModalProps {
  open: boolean;
  initialTab: StaffProfileTab;
  actor: EmployeeSession | null;
  mustChangePassword: boolean;
  canManageHr: boolean;
  onClose: () => void;
  onOpenHrAdmin?: () => void;
  onChangePassword: (payload: {
    current_password: string;
    new_password: string;
    confirm_password: string;
  }) => Promise<unknown>;
  onLogout: () => Promise<void>;
}

const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
  FULL_TIME: "Full-time",
  PART_TIME: "Part-time",
  PROBATION: "Thử việc",
};

const PRIMARY_SHIFT_LABELS: Record<string, string> = {
  MORNING: "Ca sáng",
  AFTERNOON: "Ca chiều",
  NIGHT: "Ca đêm",
  ROTATING: "Xoay ca",
};

const GENDER_LABELS: Record<string, string> = {
  MALE: "Nam",
  FEMALE: "Nữ",
  OTHER: "Khác",
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return (name.trim().slice(0, 2) || "NV").toUpperCase();
}

function formatViDate(isoDate?: string | null): string {
  if (!isoDate) return "Chưa cập nhật";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function StaffProfileModal({
  open,
  initialTab,
  actor,
  mustChangePassword,
  canManageHr,
  onClose,
  onOpenHrAdmin,
  onChangePassword,
  onLogout,
}: StaffProfileModalProps) {
  const qc = useQueryClient();
  const effectiveOpen = Boolean(actor) && (open || mustChangePassword);
  const [activeTab, setActiveTab] = useState<StaffProfileTab>(
    mustChangePassword ? "security" : initialTab,
  );

  // Sync tab when modal opens or forced-rotation triggers
  useEffect(() => {
    if (mustChangePassword) {
      setActiveTab("security");
    } else if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab, mustChangePassword]);

  // Contact self-service form state
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [emergencyName, setEmergencyName] = useState("");
  const [emergencyPhone, setEmergencyPhone] = useState("");
  const [contactError, setContactError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Security password form state
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confPw, setConfPw] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSubmitting, setPwSubmitting] = useState(false);

  const profileQuery = useQuery({
    queryKey: ["auth", "my-profile", actor?.employee_id],
    queryFn: () => api.auth.myProfile(),
    enabled: effectiveOpen && !mustChangePassword && Boolean(actor),
    staleTime: 30_000,
  });

  const profile: SelfEmployeeProfileDTO | undefined = profileQuery.data;

  function hydrateContactForm(data: SelfEmployeeProfileDTO) {
    setPhone(data.phone ?? "");
    setEmail(data.email ?? "");
    setAddress(data.address ?? "");
    setEmergencyName(data.emergency_contact_name ?? "");
    setEmergencyPhone(data.emergency_contact_phone ?? "");
    setContactError(null);
    setFieldErrors({});
  }

  useEffect(() => {
    if (profile) {
      hydrateContactForm(profile);
    }
  }, [profile]);

  const isDirty = Boolean(
    profile &&
      (phone.trim() !== (profile.phone ?? "") ||
        email.trim() !== (profile.email ?? "") ||
        address.trim() !== (profile.address ?? "") ||
        emergencyName.trim() !== (profile.emergency_contact_name ?? "") ||
        emergencyPhone.trim() !== (profile.emergency_contact_phone ?? "")),
  );

  const saveContactMutation = useMutation({
    mutationFn: () =>
      api.auth.updateMyProfile({
        phone: phone.trim() || null,
        email: email.trim() || null,
        address: address.trim() || null,
        emergency_contact_name: emergencyName.trim() || null,
        emergency_contact_phone: emergencyPhone.trim() || null,
      }),
    onSuccess: (updated) => {
      qc.setQueryData(["auth", "my-profile", actor?.employee_id], updated);
      void qc.invalidateQueries({ queryKey: ["backoffice", "employee-profiles"] });
      hydrateContactForm(updated);
      toast.success("Đã cập nhật thông tin liên hệ cá nhân");
    },
    onError: (err) => {
      if (err instanceof CyberHubApiError) {
        setContactError(err.message);
        setFieldErrors(err.fieldErrors ?? {});
      } else {
        setContactError("Không thể cập nhật hồ sơ. Vui lòng thử lại.");
        setFieldErrors({});
      }
    },
  });

  function handleContactSubmit(e: FormEvent) {
    e.preventDefault();
    setContactError(null);
    setFieldErrors({});
    saveContactMutation.mutate();
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setPwError(null);
    if (newPw.length < 8) {
      setPwError("Mật khẩu mới cần tối thiểu 8 ký tự.");
      return;
    }
    if (newPw !== confPw) {
      setPwError("Xác nhận mật khẩu mới không khớp.");
      return;
    }
    setPwSubmitting(true);
    try {
      await onChangePassword({
        current_password: curPw,
        new_password: newPw,
        confirm_password: confPw,
      });
      toast.success("Đã cập nhật mật khẩu đăng nhập an toàn");
      setCurPw("");
      setNewPw("");
      setConfPw("");
      onClose();
    } catch (err) {
      setPwError(err instanceof CyberHubApiError ? err.message : "Không thể đổi mật khẩu.");
    } finally {
      setPwSubmitting(false);
    }
  }

  const displayName = profile?.full_name ?? actor?.full_name ?? "";
  const roleLabel = ROLE_LABELS[profile?.role ?? actor?.role ?? ""] ?? actor?.role ?? "";

  return (
    <Modal
      open={effectiveOpen}
      onClose={() => {
        if (!mustChangePassword) onClose();
      }}
      dismissible={!mustChangePassword}
      maxWidthClass={mustChangePassword ? "max-w-lg" : "max-w-2xl"}
      title={mustChangePassword ? "Bắt buộc đổi mật khẩu mới" : "Hồ sơ cá nhân & Bảo mật"}
      subtitle={
        mustChangePassword
          ? "Quản trị hệ thống vừa cấp hoặc đặt lại mật khẩu tạm. Hãy thiết lập mật khẩu cá nhân trước khi vận hành."
          : `Tài khoản nội bộ: @${actor?.username ?? ""} • ${roleLabel}`
      }
    >
      {/* Tab switcher (hidden during mandatory password change) */}
      {!mustChangePassword && (
        <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-surface-elevated/70 p-1">
          <button
            type="button"
            onClick={() => setActiveTab("profile")}
            className={cn(
              "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition cursor-pointer whitespace-nowrap",
              activeTab === "profile"
                ? "bg-surface text-cyan-700 dark:text-cyan-300 shadow-sm ring-1 ring-cyan-500/25"
                : "text-fg-muted hover:text-fg",
            )}
          >
            <UserRound className="h-4 w-4 shrink-0" />
            Hồ sơ của tôi
          </button>
          <button
            type="button"
            onClick={() => {
              setPwError(null);
              setActiveTab("security");
            }}
            className={cn(
              "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition cursor-pointer whitespace-nowrap",
              activeTab === "security"
                ? "bg-surface text-cyan-700 dark:text-cyan-300 shadow-sm ring-1 ring-cyan-500/25"
                : "text-fg-muted hover:text-fg",
            )}
          >
            <KeyRound className="h-4 w-4 shrink-0" />
            Bảo mật & Mật khẩu
          </button>
        </div>
      )}

      {/* TAB 1: EMPLOYEE SELF-SERVICE PROFILE */}
      {activeTab === "profile" && !mustChangePassword && (
        <div className="space-y-5">
          {profileQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-24 w-full rounded-2xl" />
              <Skeleton className="h-36 w-full rounded-2xl" />
              <Skeleton className="h-44 w-full rounded-2xl" />
            </div>
          ) : profileQuery.isError ? (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-600 dark:text-rose-300">
              Không thể tải hồ sơ cá nhân.{" "}
              <button
                type="button"
                onClick={() => void profileQuery.refetch()}
                className="font-semibold underline cursor-pointer"
              >
                Thử tải lại
              </button>
            </div>
          ) : profile ? (
            <>
              {/* Identity Hero */}
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-gradient-to-br from-cyan-500/[0.07] via-surface-elevated/80 to-indigo-500/[0.07] p-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/25 to-indigo-500/30 font-mono text-base font-bold text-cyan-700 dark:text-cyan-200 ring-1 ring-cyan-500/30">
                    {getInitials(displayName)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-base font-bold text-fg">{profile.full_name}</h3>
                      <span
                        className={cn(
                          "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold",
                          profile.employment_status === "ACTIVE"
                            ? "border border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                            : "border border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300",
                        )}
                      >
                        {profile.employment_status === "ACTIVE" ? "Đang làm việc" : "Đã nghỉ việc"}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-fg-muted">
                      <span className="font-mono font-semibold text-cyan-700 dark:text-cyan-300">
                        {profile.code}
                      </span>
                      <span>•</span>
                      <span className="font-mono">@{profile.username}</span>
                      <span>•</span>
                      <span className="font-medium text-fg">{roleLabel}</span>
                    </div>
                  </div>
                </div>
                {canManageHr && onOpenHrAdmin && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      onClose();
                      onOpenHrAdmin();
                    }}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Mở quản trị HR
                  </Button>
                )}
              </div>

              {/* Section 1: HR-Managed Official Information (Read-only) */}
              <div className="rounded-2xl border border-border bg-surface-elevated/45 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-muted">
                    <Briefcase className="h-3.5 w-3.5 text-cyan-500" />
                    Thông tin công tác & định danh
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[11px] font-medium text-fg-subtle">
                    <Lock className="h-3 w-3" />
                    HR quản trị · Chỉ đọc
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="rounded-xl border border-border/80 bg-surface px-3 py-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
                      <Building2 className="h-3 w-3" />
                      Cơ sở chính
                    </div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-fg" title={profile.home_store_name}>
                      {profile.home_store_name}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/80 bg-surface px-3 py-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
                      <Briefcase className="h-3 w-3" />
                      Chức danh
                    </div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-fg" title={profile.job_title ?? ""}>
                      {profile.job_title || "Chưa phân công"}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/80 bg-surface px-3 py-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
                      <Clock className="h-3 w-3" />
                      Hình thức & Ca chính
                    </div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-fg">
                      {EMPLOYMENT_TYPE_LABELS[profile.employment_type] ?? profile.employment_type} ·{" "}
                      {PRIMARY_SHIFT_LABELS[profile.primary_shift] ?? profile.primary_shift}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/80 bg-surface px-3 py-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
                      <Calendar className="h-3 w-3" />
                      Ngày vào làm
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-fg">
                      {formatViDate(profile.hire_date)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/80 bg-surface px-3 py-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
                      <CreditCard className="h-3 w-3" />
                      Số CCCD / CMND
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs font-semibold text-fg">
                      {profile.national_id_masked ? (
                        <>
                          <span>{profile.national_id_masked}</span>
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                        </>
                      ) : (
                        <span className="font-sans font-normal text-fg-subtle">Chưa bổ sung</span>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/80 bg-surface px-3 py-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
                      <UserRound className="h-3 w-3" />
                      Ngày sinh · Giới tính
                    </div>
                    <div className="mt-0.5 text-xs font-semibold text-fg">
                      {formatViDate(profile.date_of_birth)}
                      {profile.gender ? ` · ${GENDER_LABELS[profile.gender] ?? profile.gender}` : ""}
                    </div>
                  </div>
                </div>

                <p className="mt-3 text-[11px] leading-relaxed text-fg-subtle">
                  {canManageHr
                    ? "Các trường pháp lý và phân công công tác được quản trị tập trung tại mục Quản trị & Nhân sự (/admin) nhằm đồng bộ hợp đồng và phân quyền."
                    : "Thông tin pháp lý (Họ tên, CCCD, Ngày sinh) và phân công công tác do Quản lý cơ sở / Giám đốc quản trị. Liên hệ quản lý nếu cần điều chỉnh."}
                </p>
              </div>

              {/* Section 2: Self-Service Editable Contact & Emergency Info */}
              <form onSubmit={handleContactSubmit} className="space-y-4 rounded-2xl border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
                    <Phone className="h-3.5 w-3.5" />
                    Liên hệ cá nhân & khẩn cấp
                  </div>
                  <span className="rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-medium text-cyan-700 dark:text-cyan-300">
                    Tự cập nhật · Có Audit Log
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-fg-muted">
                      <Phone className="h-3.5 w-3.5 text-fg-subtle" />
                      Số điện thoại cá nhân
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="VD: 0912345678"
                      maxLength={20}
                      className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
                    />
                    {fieldErrors.phone && (
                      <p className="mt-1 text-xs text-rose-500">{fieldErrors.phone}</p>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-fg-muted">
                      <Mail className="h-3.5 w-3.5 text-fg-subtle" />
                      Email cá nhân / công việc
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="VD: ten.nv@cyberhub.vn"
                      maxLength={120}
                      className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
                    />
                    {fieldErrors.email && (
                      <p className="mt-1 text-xs text-rose-500">{fieldErrors.email}</p>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-fg-muted">
                      <MapPin className="h-3.5 w-3.5 text-fg-subtle" />
                      Địa chỉ nơi ở hiện tại
                    </label>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Số nhà, đường, phường/xã, quận/huyện..."
                      maxLength={255}
                      className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
                    />
                    {fieldErrors.address && (
                      <p className="mt-1 text-xs text-rose-500">{fieldErrors.address}</p>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-fg-muted">
                      <HeartPulse className="h-3.5 w-3.5 text-rose-400" />
                      Người liên hệ khẩn cấp
                    </label>
                    <input
                      type="text"
                      value={emergencyName}
                      onChange={(e) => setEmergencyName(e.target.value)}
                      placeholder="VD: Nguyễn Văn A (Bố/Mẹ)"
                      maxLength={100}
                      className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
                    />
                    {fieldErrors.emergency_contact_name && (
                      <p className="mt-1 text-xs text-rose-500">{fieldErrors.emergency_contact_name}</p>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-fg-muted">
                      <Phone className="h-3.5 w-3.5 text-rose-400" />
                      SĐT liên hệ khẩn cấp
                    </label>
                    <input
                      type="tel"
                      value={emergencyPhone}
                      onChange={(e) => setEmergencyPhone(e.target.value)}
                      placeholder="VD: 0983112233"
                      maxLength={20}
                      className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
                    />
                    {fieldErrors.emergency_contact_phone && (
                      <p className="mt-1 text-xs text-rose-500">{fieldErrors.emergency_contact_phone}</p>
                    )}
                  </div>
                </div>

                {contactError && (
                  <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-300">
                    {contactError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!isDirty || saveContactMutation.isPending}
                    onClick={() => hydrateContactForm(profile)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Khôi phục
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="secondary" onClick={onClose}>
                      Đóng
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={!isDirty || saveContactMutation.isPending}
                    >
                      <Save className="h-4 w-4" />
                      {saveContactMutation.isPending ? "Đang lưu..." : "Lưu thông tin liên hệ"}
                    </Button>
                  </div>
                </div>
              </form>
            </>
          ) : null}
        </div>
      )}

      {/* TAB 2: SECURITY, 2FA & ACTIVE SESSIONS */}
      {(activeTab === "security" || mustChangePassword) && (
        <div className="space-y-5">
          <form onSubmit={(e) => void handleChangePassword(e)} className="space-y-3.5">
          {mustChangePassword ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Tài khoản của bạn đang dùng mật khẩu tạm do <strong>ADMIN</strong> cấp. Để bảo vệ phiên làm việc, bạn cần đổi sang mật khẩu mới tối thiểu 8 ký tự.
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated/60 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-fg-muted">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-500" />
                <span>
                  Đổi mật khẩu sẽ tự động đăng xuất các phiên cũ trên thiết bị khác để đảm bảo an toàn.
                </span>
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">
              {mustChangePassword ? "Mật khẩu tạm hiện tại" : "Mật khẩu hiện tại"}
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={curPw}
              onChange={(e) => setCurPw(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">
              Mật khẩu mới (≥ 8 ký tự)
            </label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">
              Xác nhận mật khẩu mới
            </label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confPw}
              onChange={(e) => setConfPw(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-strong bg-surface-elevated px-3 text-sm text-fg focus:border-cyan-500 focus:outline-none"
            />
          </div>

          {pwError && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-300">
              {pwError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            {mustChangePassword ? (
              <Button type="button" variant="ghost" onClick={() => void onLogout()}>
                Đăng xuất
              </Button>
            ) : (
              <Button type="button" variant="secondary" onClick={onClose}>
                Hủy
              </Button>
            )}
            <Button type="submit" variant="primary" disabled={pwSubmitting}>
              {pwSubmitting ? "Đang lưu..." : "Cập nhật mật khẩu"}
            </Button>
          </div>
        </form>

          {!mustChangePassword && (
            <>
              <StaffTwoFactorPanel enabled={effectiveOpen && activeTab === "security"} />
              <ActiveSessionsPanel enabled={effectiveOpen && activeTab === "security"} variant="staff" />
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Activity,
  ArrowRight,
  Clock,
  Gamepad2,
  Lock,
  Monitor,
  Moon,
  Phone,
  Radio,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
  UserPlus,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { BrandLogo } from "@/components/BrandLogo";
import { Button } from "@/components/ui";
import { CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const DEMO_ACCOUNTS = [
  { label: "Quản trị hệ thống", username: "admin01", kind: "staff" as const, roleTag: "ADMIN" },
  { label: "Giám đốc chuỗi", username: "giamdoc01", kind: "staff" as const, roleTag: "DIRECTOR" },
  { label: "Quản lý cơ sở", username: "quanly01", kind: "staff" as const, roleTag: "MANAGER" },
  { label: "Nhân viên quầy", username: "nhanvien01", kind: "staff" as const, roleTag: "STAFF" },
  { label: "Bếp KDS", username: "bep01", kind: "staff" as const, roleTag: "KITCHEN" },
  { label: "Thủ kho", username: "thukho01", kind: "staff" as const, roleTag: "INVENTORY" },
  { label: "Hội viên (ngồi PC05)", username: "hoangvanem", kind: "customer" as const, roleTag: "PC05" },
  { label: "Hội viên (Voucher)", username: "nguyenvanan", kind: "customer" as const, roleTag: "MEMBER" },
];

function defaultRouteForRole(role?: string): string {
  if (role === "ADMIN") return "/admin";
  if (role === "DIRECTOR") return "/revenue";
  if (role === "KITCHEN") return "/pos";
  if (role === "INVENTORY") return "/backoffice";
  return "/";
}

const PREVIEW_NODES = [
  { code: "PC01", zone: "STD", state: "available" as const, meta: "Sẵn sàng" },
  { code: "PC02", zone: "STD", state: "active" as const, meta: "01:42:18" },
  { code: "PC09", zone: "VIP", state: "active" as const, meta: "02:15:04" },
  { code: "PC10", zone: "VIP", state: "active" as const, meta: "00:54:12" },
  { code: "PC17", zone: "CPL", state: "active" as const, meta: "01:08:30" },
  { code: "PC19", zone: "S-VIP", state: "available" as const, meta: "35k / giờ" },
];

export function LoginPage() {
  const { actor, customer, session, login, register } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [kind, setKind] = useState<"staff" | "customer">("staff");
  const [customerMode, setCustomerMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("quanly01");
  const [password, setPassword] = useState("demo123");
  const [regFullName, setRegFullName] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regConfirm, setRegConfirm] = useState("");
  const [privacyConsent, setPrivacyConsent] = useState(true);
  const [showPrivacyInfo, setShowPrivacyInfo] = useState(false);
  const [totpRequired, setTotpRequired] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (actor) return <Navigate to={defaultRouteForRole(actor.role)} replace />;
  if (customer) return <Navigate to="/customer" replace />;

  const isRegistering = kind === "customer" && customerMode === "register";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);

    if (isRegistering) {
      if (!privacyConsent) {
        setErrorMessage("Vui lòng đồng ý với Chính sách Bảo mật & Nghị định 13/2023/NĐ-CP.");
        return;
      }
      if (password !== regConfirm) {
        setErrorMessage("Mật khẩu xác nhận không khớp.");
        return;
      }
      setSubmitting(true);
      try {
        const res = await register({
          full_name: regFullName.trim(),
          phone: regPhone.trim(),
          username: username.trim(),
          password,
          confirmation: regConfirm,
          privacy_consent: privacyConsent,
          device_label: "CyberHub Web Portal",
        });
        toast.success(`Đăng ký thành công! Chào mừng ${res.customer?.full_name ?? "hội viên mới"}`);
        navigate("/customer", { replace: true });
      } catch (err) {
        if (err instanceof CyberHubApiError) {
          setErrorMessage(err.message);
        } else {
          setErrorMessage("Không thể đăng ký tài khoản lúc này.");
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const res = await login({
        username: username.trim(),
        password,
        kind,
        totp_code: totpRequired && totpCode.trim() ? totpCode.trim() : undefined,
      });
      if (res.customer) {
        toast.success(`Chào mừng ${res.customer.full_name}`);
        navigate("/customer", { replace: true });
      } else {
        toast.success(`Xin chào ${res.actor?.full_name ?? "bạn"}`);
        navigate(defaultRouteForRole(res.actor?.role), { replace: true });
      }
    } catch (err) {
      if (err instanceof CyberHubApiError) {
        if (err.code === "TOTP_REQUIRED" || err.code === "TOTP_INVALID") {
          setTotpRequired(true);
        }
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Không thể kết nối đến máy chủ API.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-x-hidden px-5 py-10 lg:px-10">
      {/* Subtle full-bleed ambient mesh */}
      <div
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            theme === "dark"
              ? "radial-gradient(900px circle at 18% 20%, rgba(34,211,238,0.13), transparent 55%), radial-gradient(850px circle at 82% 80%, rgba(99,102,241,0.14), transparent 55%)"
              : "radial-gradient(900px circle at 18% 20%, rgba(14,165,233,0.10), transparent 55%), radial-gradient(850px circle at 82% 80%, rgba(99,102,241,0.08), transparent 55%)",
        }}
      />

      {/* Theme toggle */}
      <button
        type="button"
        onClick={toggleTheme}
        className="fixed right-6 top-6 z-20 flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface/85 text-fg-muted shadow-sm backdrop-blur-md transition hover:border-border-strong hover:text-fg cursor-pointer"
        title="Đổi giao diện Sáng / Tối"
      >
        {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>

      {/* Balanced centered 12-col stage — eliminates empty voids on 1080p/2K monitors */}
      <div className="mx-auto grid w-full max-w-[1280px] grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
        {/* Left showcase column (7 cols) */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
          className="hidden flex-col justify-between space-y-8 lg:col-span-7 lg:flex"
        >
          {/* Brand badge */}
          <div className="flex flex-col items-start gap-2">
            <BrandLogo size="lg" showVersion />
            <p className="text-sm text-fg-muted">Nền tảng điều hành chuỗi phòng máy chuyên nghiệp</p>
          </div>

          {/* Main headline */}
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300">
              <Sparkles className="h-3.5 w-3.5" />
              FastAPI + React 19 + Realtime SSE + OpenAPI 3.1
            </div>
            <h1 className="text-4xl font-extrabold leading-[1.16] tracking-tight text-fg xl:text-5xl">
              Điều hành phòng máy{" "}
              <span className="bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400 bg-clip-text text-transparent">
                sắc nét &amp; tức thì
              </span>{" "}
              từng mili-giây.
            </h1>
            <p className="max-w-2xl text-base leading-relaxed text-fg-muted">
              Quản lý dàn máy, mở phiên, thanh toán hóa đơn và ví hội viên đồng bộ thời gian thực
              giữa mọi quầy thu ngân — bảo vệ bằng xác thực kép Cookie HttpOnly + Mobile JWT.
            </p>
          </div>

          {/* Live Operations Telemetry Preview Card — anchors visual weight cleanly */}
          <div className="ch-dot-grid relative overflow-hidden rounded-3xl border border-border-strong bg-surface/85 p-6 shadow-2xl backdrop-blur-xl">
            <div className="mb-5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)] animate-pulse" />
                <span className="text-sm font-semibold text-fg">CyberHub Cầu Giấy — Live Floor</span>
              </div>
              <div className="flex items-center gap-3 font-mono text-xs text-fg-muted tabular-nums">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-cyan-500/12 px-2.5 py-1 font-semibold text-cyan-600 dark:text-cyan-300">
                  <Activity className="h-3.5 w-3.5" />
                  14/20 máy đang chơi
                </span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              {PREVIEW_NODES.map((node) => (
                <div
                  key={node.code}
                  className={cn(
                    "rounded-2xl border p-3.5 transition",
                    node.state === "active"
                      ? "border-cyan-500/35 bg-cyan-500/[0.07]"
                      : "border-border bg-surface-elevated/60",
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm font-bold text-fg">{node.code}</span>
                    <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-xs font-semibold text-fg-muted">
                      {node.zone}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center gap-1.5 font-mono text-xs tabular-nums">
                    {node.state === "active" ? (
                      <>
                        <Clock className="h-3.5 w-3.5 text-cyan-500" />
                        <span className="font-semibold text-cyan-600 dark:text-cyan-300">
                          {node.meta}
                        </span>
                      </>
                    ) : (
                      <>
                        <Monitor className="h-3.5 w-3.5 text-emerald-500" />
                        <span className="text-emerald-600 dark:text-emerald-400">{node.meta}</span>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Bottom telemetry strip */}
            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-border pt-4">
              <div className="flex items-center gap-3 rounded-xl bg-surface-elevated/60 px-3.5 py-2.5">
                <Radio className="h-4 w-4 shrink-0 text-cyan-500" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-fg">Realtime SSE Stream</div>
                  <div className="truncate text-xs text-fg-muted">
                    Đồng bộ dàn máy &amp; ví không cần F5
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3 rounded-xl bg-surface-elevated/60 px-3.5 py-2.5">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-500" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-fg">Dual Auth &amp; CSRF</div>
                  <div className="truncate text-xs text-fg-muted">
                    Cookie HttpOnly + xoay vòng refresh token
                  </div>
                </div>
              </div>
            </div>
          </div>
        </motion.div>

        {/* Right login card column (5 cols) */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.05 }}
          className="mx-auto w-full max-w-[480px] lg:col-span-5"
        >
          {/* Mobile brand header */}
          <div className="mb-6 flex items-center justify-center lg:hidden">
            <BrandLogo size="md" showVersion />
          </div>

          <div className="relative overflow-hidden rounded-3xl border border-border-strong bg-surface/95 p-8 shadow-2xl backdrop-blur-xl sm:p-9">
            {/* Subtle top highlight bar */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-cyan-400/70 to-transparent" />

            <div className="mb-6">
              <h2 className="text-2xl font-bold tracking-tight text-fg">
                {isRegistering ? "Đăng ký Hội viên mới" : "Đăng nhập hệ thống"}
              </h2>
              <p className="mt-1.5 text-sm text-fg-muted">
                {isRegistering
                  ? "Tạo tài khoản Gaming để tích điểm, quay thưởng và gọi món ngay tại máy."
                  : "Chọn vai trò vận hành quầy hoặc đăng nhập cổng hội viên phòng máy."}
              </p>
            </div>

            {/* Staff / Customer mode switch */}
            <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-2xl border border-border bg-surface-elevated p-1.5">
              <button
                type="button"
                onClick={() => {
                  setKind("staff");
                  setCustomerMode("login");
                  setErrorMessage(null);
                }}
                className={cn(
                  "flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition cursor-pointer",
                  kind === "staff"
                    ? "bg-surface text-fg shadow-sm ring-1 ring-border-strong"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                <ShieldCheck className="h-4 w-4 text-cyan-500" />
                Nhân viên quầy
              </button>
              <button
                type="button"
                onClick={() => {
                  setKind("customer");
                  setErrorMessage(null);
                }}
                className={cn(
                  "flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition cursor-pointer",
                  kind === "customer"
                    ? "bg-surface text-fg shadow-sm ring-1 ring-border-strong"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                <Gamepad2 className="h-4 w-4 text-fuchsia-400" />
                Hội viên Gaming
              </button>
            </div>

            {kind === "customer" && (
              <div className="mb-5 flex items-center justify-between rounded-xl border border-fuchsia-500/20 bg-fuchsia-500/[0.06] px-3 py-2 text-xs">
                <span className="text-fg-muted">
                  {isRegistering ? "Đã có tài khoản hội viên?" : "Chưa có tài khoản CyberHub?"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = isRegistering ? "login" : "register";
                    setCustomerMode(next);
                    setErrorMessage(null);
                    if (next === "register") {
                      setUsername("");
                      setPassword("");
                      setRegConfirm("");
                    }
                  }}
                  className="inline-flex items-center gap-1 font-semibold text-fuchsia-600 hover:underline dark:text-fuchsia-300 cursor-pointer"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {isRegistering ? "Quay lại đăng nhập" : "Đăng ký ngay"}
                </button>
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {isRegistering && (
                <>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-fg">Họ và tên</label>
                    <div className="relative">
                      <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                      <input
                        value={regFullName}
                        onChange={(e) => setRegFullName(e.target.value)}
                        required
                        minLength={2}
                        maxLength={100}
                        placeholder="Nguyễn Minh Khang"
                        className="h-11 w-full rounded-xl border border-border-strong bg-surface-elevated/75 pl-10 pr-4 text-[15px] text-fg placeholder:text-fg-subtle transition focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-fg">Số điện thoại</label>
                    <div className="relative">
                      <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                      <input
                        value={regPhone}
                        onChange={(e) => setRegPhone(e.target.value)}
                        required
                        minLength={10}
                        maxLength={15}
                        placeholder="0912345678"
                        className="h-11 w-full rounded-xl border border-border-strong bg-surface-elevated/75 pl-10 pr-4 font-mono text-[15px] text-fg placeholder:text-fg-subtle transition focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="mb-1.5 block text-sm font-medium text-fg">Tên đăng nhập</label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="username"
                    required
                    minLength={isRegistering ? 4 : 1}
                    placeholder={kind === "staff" ? "quanly01" : "minhkhang99"}
                    className="h-11 w-full rounded-xl border border-border-strong bg-surface-elevated/75 pl-10 pr-4 text-[15px] text-fg placeholder:text-fg-subtle transition focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium text-fg">
                  {isRegistering ? "Mật khẩu (tối thiểu 8 ký tự)" : "Mật khẩu"}
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={isRegistering ? "new-password" : "current-password"}
                    required
                    minLength={isRegistering ? 8 : 1}
                    placeholder="••••••••"
                    className="h-11 w-full rounded-xl border border-border-strong bg-surface-elevated/75 pl-10 pr-4 text-[15px] text-fg placeholder:text-fg-subtle transition focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                  />
                </div>
              </div>

              {isRegistering && (
                <>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-fg">Xác nhận mật khẩu</label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                      <input
                        type="password"
                        value={regConfirm}
                        onChange={(e) => setRegConfirm(e.target.value)}
                        autoComplete="new-password"
                        required
                        minLength={8}
                        placeholder="Nhập lại mật khẩu"
                        className="h-11 w-full rounded-xl border border-border-strong bg-surface-elevated/75 pl-10 pr-4 text-[15px] text-fg placeholder:text-fg-subtle transition focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                      />
                    </div>
                  </div>

                  {/* Decree 13/2023/ND-CP Customer Privacy Consent */}
                  <div className="rounded-xl border border-border bg-surface-elevated/55 p-3">
                    <label className="flex items-start gap-2.5 text-xs text-fg-muted cursor-pointer">
                      <input
                        type="checkbox"
                        checked={privacyConsent}
                        onChange={(e) => setPrivacyConsent(e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-border accent-cyan-500"
                      />
                      <span className="leading-relaxed">
                        Tôi đồng ý với{" "}
                        <button
                          type="button"
                          onClick={() => setShowPrivacyInfo((v) => !v)}
                          className="font-semibold text-cyan-600 underline dark:text-cyan-300 cursor-pointer"
                        >
                          Chính sách Bảo mật &amp; Xử lý dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP)
                        </button>
                        .
                      </span>
                    </label>
                    {showPrivacyInfo && (
                      <div className="mt-2.5 border-t border-border pt-2 text-[11px] leading-relaxed text-fg-subtle">
                        CyberHub chỉ thu thập Họ tên, SĐT và lịch sử giao dịch phục vụ vận hành ví hội viên &amp; chống gian lận. Bạn có toàn quyền xem, tải bản sao dữ liệu (JSON) hoặc yêu cầu ẩn danh hóa / đóng tài khoản bất cứ lúc nào trong Cổng Hội viên.
                      </div>
                    )}
                  </div>
                </>
              )}

              {kind === "staff" && totpRequired && (
                <div className="rounded-xl border border-cyan-500/40 bg-cyan-500/8 p-3.5">
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                    <ShieldCheck className="h-4 w-4" />
                    Mã xác thực 2 lớp (OTP 6 số hoặc mã khôi phục XXXX-XXXX)
                  </label>
                  <input
                    type="text"
                    autoComplete="one-time-code"
                    maxLength={12}
                    required
                    value={totpCode}
                    onChange={(e) =>
                      setTotpCode(e.target.value.replace(/[^A-Za-z0-9-]/g, "").toUpperCase().slice(0, 12))
                    }
                    placeholder="000000 hoặc XXXX-XXXX"
                    className="h-11 w-full rounded-xl border border-cyan-500/40 bg-surface px-4 text-center font-mono text-base font-bold tracking-[0.2em] text-fg focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              )}

              {errorMessage && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-sm font-medium text-rose-600 dark:text-rose-300">
                  {errorMessage}
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={submitting}
                className="h-12 w-full rounded-xl text-[15px] font-semibold"
              >
                {submitting
                  ? isRegistering
                    ? "Đang tạo tài khoản..."
                    : "Đang xác thực..."
                  : isRegistering
                    ? "Tạo tài khoản Hội viên"
                    : "Đăng nhập ngay"}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </Button>

              {kind === "customer" && !isRegistering && (
                <div className="flex items-center justify-between pt-0.5 text-xs">
                  <Link to="/reset-password" className="font-medium text-cyan-600 hover:underline dark:text-cyan-300">
                    Quên mật khẩu hội viên?
                  </Link>
                  <Link to="/activate" className="font-medium text-fg-muted hover:text-fg hover:underline">
                    Kích hoạt qua Email
                  </Link>
                </div>
              )}
            </form>

            {/* Demo quick-fill helper */}
            {(!session || session.mode === "demo") && !isRegistering && (
              <div className="mt-7 border-t border-border pt-6">
                <div className="mb-3 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-fg-muted">
                    <Wallet className="h-3.5 w-3.5 text-cyan-500" />
                    Chọn nhanh tài khoản Demo
                  </span>
                  <span className="rounded-md bg-surface-elevated px-2 py-0.5 font-mono text-xs text-fg-muted">
                    pass: demo123
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {DEMO_ACCOUNTS.map((acc) => {
                    const selected = username === acc.username && kind === acc.kind;
                    return (
                      <button
                        key={acc.username}
                        type="button"
                        onClick={() => {
                          setKind(acc.kind);
                          setCustomerMode("login");
                          setUsername(acc.username);
                          setPassword("demo123");
                          setErrorMessage(null);
                        }}
                        className={cn(
                          "flex flex-col rounded-xl border px-3 py-2 text-left transition cursor-pointer",
                          selected
                            ? "border-cyan-500/50 bg-cyan-500/10"
                            : "border-border bg-surface-elevated/60 hover:border-border-strong hover:bg-surface-elevated",
                        )}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate text-xs font-semibold text-fg">{acc.label}</span>
                          <span
                            className={cn(
                              "shrink-0 rounded px-1.5 py-0.5 font-mono text-xs font-bold",
                              acc.roleTag === "ADMIN"
                                ? "bg-rose-500/15 text-rose-500 dark:text-rose-300"
                                : acc.kind === "customer"
                                  ? "bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300"
                                  : "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
                            )}
                          >
                            {acc.roleTag}
                          </span>
                        </div>
                        <span className="mt-0.5 font-mono text-xs text-fg-muted">
                          @{acc.username}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <p className="mt-5 text-center font-mono text-xs text-fg-subtle">
            OpenAPI 3.1 Contract • Inter + Plus Jakarta Sans + JetBrains Mono
          </p>
        </motion.div>
      </div>
    </div>
  );
}

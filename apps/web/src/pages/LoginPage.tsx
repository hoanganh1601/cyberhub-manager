import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Gamepad2,
  Lock,
  Moon,
  Radio,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui";
import { CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const DEMO_ACCOUNTS = [
  { label: "Quản lý", username: "quanly01", kind: "staff" as const },
  { label: "Nhân viên", username: "nhanvien01", kind: "staff" as const },
  { label: "Giám đốc", username: "giamdoc01", kind: "staff" as const },
  { label: "Khách hàng", username: "nguyenvanan", kind: "customer" as const },
];

export function LoginPage() {
  const { actor, customer, session, login } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [kind, setKind] = useState<"staff" | "customer">("staff");
  const [username, setUsername] = useState("quanly01");
  const [password, setPassword] = useState("demo123");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (actor) return <Navigate to="/" replace />;
  if (customer) return <Navigate to="/customer" replace />;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const res = await login({ username: username.trim(), password, kind });
      if (res.customer) {
        toast.success(`Chào mừng ${res.customer.full_name}`);
        navigate("/customer", { replace: true });
      } else {
        toast.success(`Xin chào ${res.actor?.full_name ?? "bạn"}`);
        navigate("/", { replace: true });
      }
    } catch (err) {
      if (err instanceof CyberHubApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Không thể kết nối đến máy chủ API.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col lg:flex-row">
      {/* Theme switcher */}
      <button
        type="button"
        onClick={toggleTheme}
        className="fixed right-5 top-5 z-20 flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-surface/80 text-fg-muted backdrop-blur-md transition hover:border-border-strong hover:text-fg cursor-pointer"
        title="Đổi giao diện Sáng / Tối"
      >
        {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>

      {/* Left showcase panel */}
      <div className="relative hidden w-1/2 flex-col justify-between overflow-hidden border-r border-border bg-[#070b14] p-12 text-slate-100 lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-90"
          style={{
            background:
              "radial-gradient(650px circle at 15% 15%, rgba(34,211,238,0.20), transparent 55%), radial-gradient(600px circle at 85% 80%, rgba(99,102,241,0.22), transparent 55%)",
          }}
        />
        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-sky-600 text-slate-950 shadow-[0_0_28px_-4px_rgba(34,211,238,0.7)]">
            <Zap className="h-5 w-5 fill-current" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold tracking-tight">CyberHub Manager</span>
              <span className="rounded-md bg-cyan-400/15 px-2 py-0.5 font-mono text-xs font-semibold text-cyan-300 ring-1 ring-cyan-400/30">
                v2.0
              </span>
            </div>
            <p className="text-xs text-slate-400">Next-Gen Gaming Center Operations Platform</p>
          </div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: "easeOut" }}
          className="relative z-10 max-w-lg space-y-6"
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/25 bg-cyan-400/10 px-3 py-1 text-xs font-medium text-cyan-300">
            <Sparkles className="h-3.5 w-3.5" />
            FastAPI + React 19 + Realtime SSE + OpenAPI 3.1
          </div>
          <h1 className="text-4xl font-bold leading-tight tracking-tight text-white">
            Điều hành phòng máy mượt mà, sắc nét đến từng mili-giây.
          </h1>
          <p className="text-sm leading-relaxed text-slate-400">
            Kiến trúc tách biệt hoàn toàn với hợp đồng OpenAPI tự sinh TypeScript, xác thực kép Web
            Cookie HttpOnly + Mobile JWT, cập nhật dàn máy theo thời gian thực qua Server-Sent
            Events.
          </p>

          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 backdrop-blur-sm">
              <div className="mb-2 flex items-center gap-2 text-cyan-300">
                <Radio className="h-4 w-4" />
                <span className="text-xs font-semibold">Realtime SSE</span>
              </div>
              <p className="text-xs text-slate-400">
                Mở máy, thanh toán, nạp ví đồng bộ tức thì trên mọi quầy thu ngân.
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 backdrop-blur-sm">
              <div className="mb-2 flex items-center gap-2 text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
                <span className="text-xs font-semibold">Dual Auth & CSRF</span>
              </div>
              <p className="text-xs text-slate-400">
                Cookie HttpOnly chống XSS kết hợp xoay vòng refresh token chống tái sử dụng.
              </p>
            </div>
          </div>
        </motion.div>

        <div className="relative z-10 flex items-center justify-between text-xs text-slate-500">
          <span className="font-mono">OpenAPI 3.1 • Strict 4-Layer Architecture</span>
          <span>Be Vietnam Pro + JetBrains Mono</span>
        </div>
      </div>

      {/* Right login form */}
      <div className="flex flex-1 items-center justify-center px-6 py-12">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="w-full max-w-md"
        >
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-sky-600 text-slate-950">
              <Zap className="h-5 w-5 fill-current" />
            </div>
            <div>
              <div className="text-base font-bold text-fg">CyberHub Manager v2</div>
              <div className="text-xs text-fg-muted">Operations Platform</div>
            </div>
          </div>

          <div className="rounded-3xl border border-border bg-surface p-8 shadow-xl">
            <div className="mb-6">
              <h2 className="text-xl font-bold tracking-tight text-fg">Đăng nhập hệ thống</h2>
              <p className="mt-1 text-xs text-fg-muted">
                Chọn chế độ đăng nhập cho Nhân viên vận hành hoặc Hội viên phòng máy.
              </p>
            </div>

            {/* Staff / Customer switcher */}
            <div className="mb-6 grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-surface-elevated p-1">
              <button
                type="button"
                onClick={() => setKind("staff")}
                className={cn(
                  "flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition cursor-pointer",
                  kind === "staff"
                    ? "bg-surface text-fg shadow-sm ring-1 ring-border"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Nhân viên quầy
              </button>
              <button
                type="button"
                onClick={() => setKind("customer")}
                className={cn(
                  "flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition cursor-pointer",
                  kind === "customer"
                    ? "bg-surface text-fg shadow-sm ring-1 ring-border"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                <Gamepad2 className="h-3.5 w-3.5" />
                Hội viên Gaming
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-fg-muted">
                  Tên đăng nhập
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="username"
                    required
                    placeholder={kind === "staff" ? "quanly01" : "nguyenvanan"}
                    className="h-10 w-full rounded-xl border border-border bg-surface-elevated/70 pl-9 pr-3 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-fg-muted">Mật khẩu</label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                    placeholder="••••••••"
                    className="h-10 w-full rounded-xl border border-border bg-surface-elevated/70 pl-9 pr-3 text-sm text-fg placeholder:text-fg-subtle focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                  />
                </div>
              </div>

              {errorMessage && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:text-rose-300">
                  {errorMessage}
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={submitting}
                className="w-full"
              >
                {submitting ? "Đang xác thực..." : "Đăng nhập ngay"}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </Button>
            </form>

            {/* Demo quick-fill helper */}
            {(!session || session.mode === "demo") && (
              <div className="mt-6 border-t border-border pt-5">
                <div className="mb-2.5 flex items-center justify-between text-[11px] text-fg-subtle">
                  <span className="font-medium">Tài khoản Demo nhanh</span>
                  <span className="font-mono">pass: demo123</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {DEMO_ACCOUNTS.map((acc) => (
                    <button
                      key={acc.username}
                      type="button"
                      onClick={() => {
                        setKind(acc.kind);
                        setUsername(acc.username);
                        setPassword("demo123");
                        setErrorMessage(null);
                      }}
                      className="flex items-center justify-between rounded-xl border border-border bg-surface-elevated/60 px-3 py-2 text-left text-xs transition hover:border-cyan-500/40 hover:bg-surface-elevated cursor-pointer"
                    >
                      <span className="font-medium text-fg">{acc.label}</span>
                      <span className="font-mono text-[11px] text-fg-subtle">{acc.username}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
}

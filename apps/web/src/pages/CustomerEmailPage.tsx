import { useState, type FormEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, KeyRound, Mail, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { BrandLogo } from "@/components/BrandLogo";
import { Button } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

type EmailTab = "request" | "reset" | "activate";

export function CustomerEmailPage() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { session } = useAuth();

  const initialToken = searchParams.get("token") ?? "";
  const defaultTab: EmailTab =
    location.pathname === "/activate"
      ? "activate"
      : initialToken
        ? "reset"
        : "request";

  const [tab, setTab] = useState<EmailTab>(defaultTab);
  const [email, setEmail] = useState("");
  const [token, setToken] = useState(initialToken);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if ((tab === "reset" || tab === "activate") && password !== confirmation) {
      setErrorMessage("Mật khẩu xác nhận không khớp.");
      return;
    }

    setSubmitting(true);
    try {
      if (tab === "request") {
        await api.customerEmail.requestReset(email.trim());
        setStatusMessage(
          "Nếu email đã được xác thực trên hệ thống, liên kết đặt lại mật khẩu một lần đã được đưa vào hàng đợi gửi thư.",
        );
        toast.success("Đã ghi nhận yêu cầu đặt lại mật khẩu");
      } else if (tab === "activate") {
        await api.customerEmail.activate({ token: token.trim(), password, confirmation });
        setStatusMessage("Kích hoạt tài khoản thành công! Bạn có thể quay lại đăng nhập ngay bây giờ.");
        toast.success("Đã kích hoạt tài khoản hội viên");
      } else {
        await api.customerEmail.resetPassword({ token: token.trim(), password, confirmation });
        setStatusMessage("Đặt lại mật khẩu thành công! Mọi phiên đăng nhập cũ đã được thu hồi.");
        toast.success("Đặt lại mật khẩu thành công");
      }
    } catch (err) {
      setErrorMessage(err instanceof CyberHubApiError ? err.message : "Không thể xử lý yêu cầu lúc này.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendActivation() {
    if (!email.trim()) {
      setErrorMessage("Vui lòng nhập email để gửi lại liên kết kích hoạt.");
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    setSubmitting(true);
    try {
      await api.customerEmail.resendActivation(email.trim());
      setStatusMessage(
        "Nếu tài khoản của bạn đang chờ kích hoạt, hệ thống đã xếp hàng gửi lại email kích hoạt mới.",
      );
      toast.success("Đã yêu cầu gửi lại email kích hoạt");
    } catch (err) {
      setErrorMessage(err instanceof CyberHubApiError ? err.message : "Không thể gửi lại email kích hoạt.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-5 py-10">
      <div className="mb-6">
        <BrandLogo size="md" showVersion />
      </div>

      <div className="w-full max-w-[490px] rounded-3xl border border-border-strong bg-surface p-7 shadow-2xl sm:p-8">
        <div className="mb-5">
          <h1 className="text-xl font-bold text-fg">Email kích hoạt &amp; Khôi phục mật khẩu</h1>
          <p className="mt-1 text-xs text-fg-muted">
            Xác thực bằng mã thông báo một lần (HMAC-SHA256) qua hàng đợi SMTP bảo mật của CyberHub.
          </p>
        </div>

        {session?.mode === "demo" && (
          <div className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-200">
            Môi trường đang chạy <strong>Demo Mode</strong>. Luồng gửi thư kích hoạt / quên mật khẩu tự động kích hoạt khi triển khai với{" "}
            <code>CYBERHUB_API_MODE=mysql</code> + cấu hình SMTP &amp; <code>run_customer_email_worker</code>.
          </div>
        )}

        <div className="mb-5 grid grid-cols-3 gap-1 rounded-2xl border border-border bg-surface-elevated p-1 text-xs">
          {(
            [
              { id: "request", label: "Quên MK" },
              { id: "reset", label: "Đặt lại MK" },
              { id: "activate", label: "Kích hoạt" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setErrorMessage(null);
                setStatusMessage(null);
              }}
              className={cn(
                "rounded-xl py-2 font-semibold transition cursor-pointer",
                tab === t.id ? "bg-surface text-fg shadow-sm ring-1 ring-border-strong" : "text-fg-muted hover:text-fg",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {tab === "request" ? (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-fg">Email đã đăng ký</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="gamer@example.com"
                  className="h-11 w-full rounded-xl border border-border-strong bg-surface-elevated pl-10 pr-3 text-sm text-fg"
                />
              </div>
            </div>
          ) : (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-fg">Mã xác thực từ email (43 ký tự)</label>
                <div className="relative">
                  <ShieldCheck className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                  <input
                    required
                    minLength={16}
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="Dán mã token từ liên kết email..."
                    className="h-11 w-full rounded-xl border border-border-strong bg-surface-elevated pl-10 pr-3 font-mono text-xs text-fg"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-fg">Mật khẩu mới (≥ 8 ký tự)</label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="h-11 w-full rounded-xl border border-border-strong bg-surface-elevated pl-10 pr-3 text-sm text-fg"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-fg">Xác nhận mật khẩu</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  className="h-11 w-full rounded-xl border border-border-strong bg-surface-elevated px-3.5 text-sm text-fg"
                />
              </div>
            </>
          )}

          {errorMessage && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:text-rose-300">
              {errorMessage}
            </div>
          )}

          {statusMessage && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1">
            <Button type="submit" variant="primary" size="lg" disabled={submitting} className="w-full">
              {submitting
                ? "Đang xử lý..."
                : tab === "request"
                  ? "Gửi liên kết đặt lại mật khẩu"
                  : tab === "activate"
                    ? "Kích hoạt tài khoản ngay"
                    : "Cập nhật mật khẩu mới"}
            </Button>
            {tab === "request" && (
              <Button
                type="button"
                variant="secondary"
                disabled={submitting}
                onClick={() => void handleResendActivation()}
                className="w-full"
              >
                Gửi lại email kích hoạt tài khoản mới
              </Button>
            )}
          </div>
        </form>

        <div className="mt-6 border-t border-border pt-4 text-center">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Quay lại trang đăng nhập
          </Link>
        </div>
      </div>
    </div>
  );
}

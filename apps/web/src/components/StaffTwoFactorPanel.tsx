import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, QrCode, ShieldAlert, ShieldCheck, ShieldOff } from "lucide-react";
import { toast } from "sonner";
import type { TwoFactorSetupDTO } from "@cyberhub/api-contract";
import { Button } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";

interface StaffTwoFactorPanelProps {
  enabled: boolean;
}

export function StaffTwoFactorPanel({ enabled }: StaffTwoFactorPanelProps) {
  const qc = useQueryClient();
  const [setupPw, setSetupPw] = useState("");
  const [setupData, setSetupData] = useState<TwoFactorSetupDTO | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [disableMode, setDisableMode] = useState(false);
  const [disablePw, setDisablePw] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: ["auth", "2fa-status"],
    queryFn: () => api.auth.twoFactorStatus(),
    enabled,
    staleTime: 30_000,
  });

  const setupMut = useMutation({
    mutationFn: () => api.auth.setupTwoFactor(setupPw),
    onSuccess: (res) => {
      setSetupData(res);
      setSetupPw("");
      setErrMsg(null);
    },
    onError: (err) => {
      setErrMsg(err instanceof CyberHubApiError ? err.message : "Không thể khởi tạo 2FA");
    },
  });

  const enableMut = useMutation({
    mutationFn: () => api.auth.enableTwoFactor(otpCode.trim()),
    onSuccess: (res) => {
      toast.success("Đã kích hoạt xác thực 2 lớp (2FA Authenticator) thành công!");
      setSetupData(null);
      setOtpCode("");
      setRecoveryCodes(res.recovery_codes ?? null);
      setErrMsg(null);
      void qc.invalidateQueries({ queryKey: ["auth", "2fa-status"] });
    },
    onError: (err) => {
      setErrMsg(err instanceof CyberHubApiError ? err.message : "Mã OTP không hợp lệ");
    },
  });

  const disableMut = useMutation({
    mutationFn: () => api.auth.disableTwoFactor(disablePw, disableCode.trim()),
    onSuccess: () => {
      toast.success("Đã tắt xác thực 2 lớp (2FA)");
      setDisableMode(false);
      setDisablePw("");
      setDisableCode("");
      setErrMsg(null);
      void qc.invalidateQueries({ queryKey: ["auth", "2fa-status"] });
    },
    onError: (err) => {
      setErrMsg(err instanceof CyberHubApiError ? err.message : "Không thể tắt 2FA");
    },
  });

  const st = statusQuery.data;
  if (!st || !st.supported) return null;

  function copySecret(secret: string) {
    void navigator.clipboard?.writeText(secret);
    setCopiedSecret(true);
    toast.success("Đã sao chép khóa bí mật 2FA");
    window.setTimeout(() => setCopiedSecret(false), 1800);
  }

  return (
    <div className="space-y-3.5 rounded-2xl border border-border bg-surface-elevated/45 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-fg">
            <QrCode className="h-4 w-4 text-cyan-500" />
            Xác thực 2 lớp — 2FA (Authenticator)
          </div>
          <p className="mt-0.5 text-[11px] text-fg-subtle">
            Chuẩn RFC 6238 TOTP tương thích Google Authenticator, Microsoft Authenticator, Authy.
          </p>
        </div>

        {st.enabled ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            Đang bật 2FA
          </span>
        ) : st.required ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-bold text-rose-600 dark:text-rose-300">
            <ShieldAlert className="h-3.5 w-3.5" />
            Bắt buộc bật (Zero-Trust)
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
            <ShieldAlert className="h-3.5 w-3.5" />
            {st.recommended ? "Khuyến nghị bật" : "Chưa bật"}
          </span>
        )}
      </div>

      {/* State 1: Not enabled, not setting up yet */}
      {!st.enabled && !setupData && (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setErrMsg(null);
            setupMut.mutate();
          }}
          className="flex flex-col gap-2 sm:flex-row sm:items-center"
        >
          <input
            type="password"
            required
            value={setupPw}
            onChange={(e) => setSetupPw(e.target.value)}
            placeholder="Nhập mật khẩu hiện tại để tạo mã QR 2FA"
            className="h-9 flex-1 rounded-xl border border-border-strong bg-surface px-3 text-xs text-fg focus:border-cyan-500 focus:outline-none"
          />
          <Button type="submit" size="sm" variant="primary" disabled={setupMut.isPending || !setupPw}>
            <QrCode className="h-3.5 w-3.5" />
            {setupMut.isPending ? "Đang tạo..." : "Thiết lập 2FA"}
          </Button>
        </form>
      )}

      {/* State 2: QR Enrollment step */}
      {!st.enabled && setupData && (
        <div className="space-y-3 rounded-xl border border-cyan-500/30 bg-surface p-3.5">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            <div className="shrink-0 rounded-xl bg-white p-2 shadow-sm ring-1 ring-slate-200">
              <svg
                viewBox={`-4 -4 ${setupData.qr_size + 8} ${setupData.qr_size + 8}`}
                className="h-36 w-36"
                shapeRendering="crispEdges"
                role="img"
                aria-label="Mã QR thiết lập 2FA Authenticator"
              >
                <rect
                  x={-4}
                  y={-4}
                  width={setupData.qr_size + 8}
                  height={setupData.qr_size + 8}
                  fill="#FFFFFF"
                />
                <path d={setupData.qr_path} fill="#000000" />
              </svg>
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs leading-relaxed text-fg-muted">
                Quét mã QR bằng <strong>Google Authenticator</strong> hoặc nhập khóa thủ công:
              </p>
              <div className="flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5">
                <code className="min-w-0 flex-1 truncate font-mono text-[11px] font-bold text-cyan-600 dark:text-cyan-300">
                  {setupData.secret}
                </code>
                <button
                  type="button"
                  onClick={() => copySecret(setupData.secret)}
                  className="shrink-0 rounded p-1 text-fg-muted hover:text-fg cursor-pointer"
                  title="Sao chép khóa bí mật"
                >
                  {copiedSecret ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              <form
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  setErrMsg(null);
                  enableMut.mutate();
                }}
                className="flex flex-wrap items-center gap-2 pt-1"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="Mã 6 số"
                  className="h-9 w-32 rounded-xl border border-border-strong bg-surface-elevated px-3 text-center font-mono text-sm font-bold tracking-widest text-fg focus:border-cyan-500 focus:outline-none"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={enableMut.isPending || otpCode.length !== 6}
                >
                  {enableMut.isPending ? "Đang xác thực..." : "Xác nhận bật 2FA"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSetupData(null);
                    setOtpCode("");
                    setErrMsg(null);
                  }}
                >
                  Hủy
                </Button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* One-time Recovery Codes card shown immediately after enabling 2FA */}
      {recoveryCodes && recoveryCodes.length > 0 && (
        <div className="space-y-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-amber-700 dark:text-amber-300">
              Lưu 8 mã khôi phục 2FA dự phòng (chỉ hiển thị duy nhất 1 lần)
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(recoveryCodes.join("\n"));
                setCopiedRecovery(true);
                toast.success("Đã sao chép 8 mã khôi phục 2FA");
                window.setTimeout(() => setCopiedRecovery(false), 2000);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-surface px-2.5 py-1 text-[11px] font-semibold text-fg hover:bg-surface-elevated cursor-pointer"
            >
              {copiedRecovery ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              Sao chép tất cả
            </button>
          </div>
          <p className="text-[11px] text-fg-muted">
            Mỗi mã chỉ dùng được 1 lần để đăng nhập khẩn cấp nếu bạn mất điện thoại cài Authenticator. Hãy lưu ngoại tuyến ở nơi an toàn.
          </p>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {recoveryCodes.map((code) => (
              <code
                key={code}
                className="rounded-lg border border-border bg-surface px-2 py-1 text-center font-mono text-xs font-bold text-fg"
              >
                {code}
              </code>
            ))}
          </div>
          <div className="flex justify-end">
            <Button type="button" size="sm" variant="ghost" onClick={() => setRecoveryCodes(null)}>
              Tôi đã lưu an toàn
            </Button>
          </div>
        </div>
      )}

      {/* State 3: Enabled -> Option to disable */}
      {st.enabled && !disableMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
          <span>
            Tài khoản đã được bảo vệ bởi mã OTP 6 chữ số mỗi khi đăng nhập
            {typeof st.recovery_codes_remaining === "number"
              ? ` · Còn ${st.recovery_codes_remaining} mã khôi phục dự phòng.`
              : "."}
          </span>
          <Button type="button" size="sm" variant="danger" onClick={() => setDisableMode(true)}>
            <ShieldOff className="h-3.5 w-3.5" />
            Tắt 2FA
          </Button>
        </div>
      )}

      {st.enabled && disableMode && (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setErrMsg(null);
            disableMut.mutate();
          }}
          className="space-y-2.5 rounded-xl border border-rose-500/30 bg-surface p-3"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="password"
              required
              value={disablePw}
              onChange={(e) => setDisablePw(e.target.value)}
              placeholder="Mật khẩu hiện tại"
              className="h-9 rounded-xl border border-border-strong bg-surface-elevated px-3 text-xs text-fg"
            />
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="Mã OTP 6 số hiện tại"
              className="h-9 rounded-xl border border-border-strong bg-surface-elevated px-3 font-mono text-xs text-fg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setDisableMode(false);
                setErrMsg(null);
              }}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              size="sm"
              variant="danger"
              disabled={disableMut.isPending || !disablePw || disableCode.length !== 6}
            >
              {disableMut.isPending ? "Đang tắt..." : "Xác nhận tắt 2FA"}
            </Button>
          </div>
        </form>
      )}

      {errMsg && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-300">
          {errMsg}
        </div>
      )}
    </div>
  );
}

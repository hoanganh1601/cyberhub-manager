import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, Download, FileCheck2, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";

interface CustomerPrivacyPanelProps {
  isLive: boolean;
}

export function CustomerPrivacyPanel({ isLive }: CustomerPrivacyPanelProps) {
  const navigate = useNavigate();
  const [closeOpen, setCloseOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const privacyQuery = useQuery({
    queryKey: ["portal", "privacy-status"],
    queryFn: () => api.portal.privacyStatus(),
    enabled: isLive,
    staleTime: 120_000,
  });

  const closeMut = useMutation({
    mutationFn: () =>
      api.portal.closeAccount({
        current_password: password,
        confirmation_text: confirmText.trim(),
      }),
    onSuccess: () => {
      toast.success("Đã ẩn danh hóa dữ liệu cá nhân và đóng tài khoản theo Nghị định 13/2023/NĐ-CP");
      navigate("/login", { replace: true });
    },
    onError: (err) => {
      setErrorMsg(
        err instanceof CyberHubApiError ? err.message : "Không thể đóng tài khoản lúc này",
      );
    },
  });

  function handleExportData() {
    if (!isLive) {
      toast.info("Chế độ xem trước không tải dữ liệu thật.");
      return;
    }
    window.open(api.portal.privacyExportUrl(), "_blank", "noopener,noreferrer");
    toast.success("Đang tải bản sao dữ liệu cá nhân (JSON)");
  }

  return (
    <div className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/70 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <FileCheck2 className="h-4 w-4" />
            Quyền dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP)
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Bạn có quyền tải toàn bộ bản sao dữ liệu cá nhân (hồ sơ, ví, lịch sử giao dịch, hóa đơn)
            hoặc yêu cầu ẩn danh hóa &amp; đóng tài khoản khi số dư bằng 0 ₫.
          </p>
        </div>
        {privacyQuery.data && (
          <span className="shrink-0 rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
            {privacyQuery.data.version}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="button" size="sm" variant="secondary" disabled={!isLive} onClick={handleExportData}>
          <Download className="h-3.5 w-3.5" />
          Tải dữ liệu cá nhân (JSON)
        </Button>
        {!closeOpen && (
          <Button
            type="button"
            size="sm"
            variant="danger"
            disabled={!isLive}
            onClick={() => {
              setErrorMsg(null);
              setCloseOpen(true);
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Đóng &amp; Ẩn danh hóa tài khoản
          </Button>
        )}
      </div>

      {closeOpen && (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setErrorMsg(null);
            closeMut.mutate();
          }}
          className="space-y-3 rounded-xl border border-rose-500/35 bg-rose-950/25 p-3.5"
        >
          <div className="flex items-start gap-2 text-xs text-rose-200">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>
              <strong>Hành động không thể hoàn tác:</strong> Họ tên, SĐT, email và ảnh đại diện của
              bạn sẽ bị ẩn danh hóa vĩnh viễn và tài khoản bị khóa đăng nhập. Yêu cầu số dư tiền mặt
              trong ví bằng <strong>0 ₫</strong> và không có phiên chơi đang mở.
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-300">
                Mật khẩu hiện tại
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Nhập mật khẩu để xác thực"
                className="h-9 w-full rounded-xl border border-white/12 bg-slate-950/90 px-3 text-xs text-white focus:border-rose-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-300">
                Nhập chính xác: <code className="font-mono text-rose-300">XOA TAI KHOAN</code>
              </label>
              <input
                type="text"
                required
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="XOA TAI KHOAN"
                className="h-9 w-full rounded-xl border border-white/12 bg-slate-950/90 px-3 font-mono text-xs uppercase text-white focus:border-rose-400 focus:outline-none"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setCloseOpen(false);
                setPassword("");
                setConfirmText("");
                setErrorMsg(null);
              }}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              size="sm"
              variant="danger"
              disabled={
                closeMut.isPending ||
                !password ||
                confirmText.trim().toUpperCase() !== "XOA TAI KHOAN"
              }
            >
              {closeMut.isPending ? "Đang ẩn danh hóa..." : "Xác nhận đóng tài khoản"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

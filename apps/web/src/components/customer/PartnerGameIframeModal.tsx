import { ShieldCheck, ExternalLink, X } from "lucide-react";
import { Button } from "@/components/ui";

export interface LaunchedPartnerGame {
  placement_code: string;
  campaign_name: string;
  partner_name: string;
  reward_type: string;
  reward_amount: number;
  session_id: number;
  launch_token: string;
  embed_url: string;
  allowed_origin: string;
  sandbox: string;
  expires_at: string;
}

interface PartnerGameIframeModalProps {
  game: LaunchedPartnerGame | null;
  onClose: () => void;
}

export function PartnerGameIframeModal({ game, onClose }: PartnerGameIframeModalProps) {
  if (!game) return null;

  const sep = game.embed_url.includes("?") ? "&" : "?";
  const iframeSrc = `${game.embed_url}${sep}cyberhub_token=${encodeURIComponent(game.launch_token)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Game đối tác ${game.campaign_name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 backdrop-blur-md sm:p-6"
    >
      <div className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-cyan-400/35 bg-slate-950 shadow-2xl">
        {/* Top Security & Sandbox Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-slate-900/90 px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                IFRAME SANDBOX ({game.sandbox})
              </span>
              <span className="font-mono text-[11px] text-slate-400">{game.partner_name}</span>
              {game.reward_type !== "NONE" && game.reward_amount > 0 && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                  +{game.reward_amount} {game.reward_type} (SSV HMAC)
                </span>
              )}
            </div>
            <h3 className="mt-1 truncate font-display text-base font-bold text-white">
              {game.campaign_name}
            </h3>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={iframeSrc}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 text-xs font-medium text-slate-200 hover:bg-white/10"
              title="Mở URL nhúng ở tab mới"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Mở rộng
            </a>
            <Button size="sm" variant="secondary" onClick={onClose} aria-label="Đóng game đối tác">
              <X className="h-4 w-4" />
              Đóng
            </Button>
          </div>
        </div>

        {/* Sandboxed Iframe Stage */}
        <div className="relative flex-1 bg-slate-950">
          <iframe
            title={game.campaign_name}
            src={iframeSrc}
            sandbox={game.sandbox}
            referrerPolicy="no-referrer"
            allow="fullscreen"
            className="h-full w-full border-0 bg-slate-900"
          />
        </div>

        {/* Anti-Fraud Security Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-slate-900/80 px-4 py-2 text-[11px] text-slate-400 sm:px-6">
          <span>
            Origin cho phép: <strong className="font-mono text-cyan-300">{game.allowed_origin}</strong> • Phiên{" "}
            <strong className="font-mono text-white">#{game.session_id}</strong>
          </span>
          <span>
            Phần thưởng chỉ được cộng sau khi máy chủ đối tác gửi callback chữ ký HMAC-SHA256 hợp lệ.
          </span>
        </div>
      </div>
    </div>
  );
}

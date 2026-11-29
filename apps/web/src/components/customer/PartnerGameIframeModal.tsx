import { useMemo } from "react";
import { ShieldCheck, ExternalLink, Sparkles, X } from "lucide-react";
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

function isPlaceholderDemoUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === "example.com" ||
      host.endsWith(".example.com") ||
      host === "example.org" ||
      host.endsWith(".example.org") ||
      host === "example.net" ||
      host.endsWith(".example.net") ||
      host.endsWith(".example") ||
      host.endsWith(".invalid") ||
      host.endsWith(".test")
    );
  } catch {
    return true;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Self-contained HTML5 Esports Arena mini-game rendered inside the strict
 * `<iframe sandbox="allow-scripts allow-pointer-lock">` boundary whenever a
 * demo placement uses a reserved RFC 2606 placeholder host (e.g. arena.example.com).
 * Zero access to parent cookies, DOM, or localStorage.
 */
function buildDemoPartnerArenaSrcDoc(game: LaunchedPartnerGame): string {
  const safeCampaign = escapeHtml(game.campaign_name);
  const safePartner = escapeHtml(game.partner_name);
  const safeOrigin = escapeHtml(game.allowed_origin);
  const safeReward =
    game.reward_type !== "NONE" && game.reward_amount > 0
      ? `+${game.reward_amount} ${escapeHtml(game.reward_type)}`
      : "Danh hiệu sự kiện";
  const shortToken = escapeHtml(
    game.launch_token.length > 22
      ? `${game.launch_token.slice(0, 14)}…${game.launch_token.slice(-6)}`
      : game.launch_token,
  );
  const sessionId = Number(game.session_id) || 0;

  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeCampaign}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; }
  html, body {
    width: 100%; height: 100%; overflow: hidden;
    font-family: Inter, system-ui, -apple-system, sans-serif;
    background: radial-gradient(circle at 20% 15%, rgba(168,85,247,0.28), transparent 45%),
                radial-gradient(circle at 80% 85%, rgba(6,182,212,0.25), transparent 45%),
                #060a16;
    color: #f1f5f9;
  }
  .wrap {
    display: flex; flex-direction: column; height: 100%; padding: 18px 22px; gap: 14px;
  }
  .top {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;
    padding: 12px 16px; border-radius: 16px;
    background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(56, 189, 248, 0.28);
  }
  .badge {
    display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
    border-radius: 999px; font-size: 12px; font-weight: 700;
    background: rgba(217, 70, 239, 0.2); color: #f0abfc; border: 1px solid rgba(217, 70, 239, 0.4);
  }
  .title { font-size: 18px; font-weight: 800; color: #fff; margin-top: 4px; }
  .stats { display: flex; gap: 10px; }
  .stat {
    min-width: 92px; padding: 8px 12px; border-radius: 12px; text-align: center;
    background: rgba(2, 6, 23, 0.72); border: 1px solid rgba(148, 163, 184, 0.2);
  }
  .stat-k { font-size: 11px; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; }
  .stat-v { font-size: 20px; font-weight: 800; font-family: ui-monospace, monospace; margin-top: 2px; }
  .cyan { color: #22d3ee; } .amber { color: #fbbf24; } .emerald { color: #34d399; }
  .arena {
    position: relative; flex: 1; min-height: 260px; border-radius: 20px; overflow: hidden;
    background:
      linear-gradient(rgba(34,211,238,0.06) 1px, transparent 1px),
      linear-gradient(90deg, rgba(34,211,238,0.06) 1px, transparent 1px),
      rgba(2, 6, 23, 0.82);
    background-size: 32px 32px;
    border: 1px solid rgba(34, 211, 238, 0.3);
    cursor: crosshair;
  }
  .overlay {
    position: absolute; inset: 0; display: flex; flex-direction: column;
    align-items: center; justify-content: center; text-align: center; padding: 24px;
    background: rgba(2, 6, 23, 0.78); backdrop-filter: blur(6px); gap: 12px;
  }
  .overlay h2 { font-size: 24px; font-weight: 800; color: #fff; }
  .overlay p { max-width: 520px; font-size: 14px; line-height: 1.55; color: #cbd5e1; }
  .btn {
    border: 0; border-radius: 12px; padding: 12px 24px; font-size: 15px; font-weight: 700;
    background: linear-gradient(180deg, #22d3ee, #0284c7); color: #04101c;
    cursor: pointer; box-shadow: 0 8px 24px rgba(34, 211, 238, 0.35);
    transition: transform 0.12s ease, filter 0.12s ease;
  }
  .btn:hover { filter: brightness(1.1); transform: translateY(-1px); }
  .btn:active { transform: scale(0.97); }
  .target {
    position: absolute; width: 64px; height: 64px; border-radius: 999px;
    transform: translate(-50%, -50%);
    display: flex; align-items: center; justify-content: center; font-size: 26px;
    background: radial-gradient(circle at 35% 30%, #fde047, #ec4899 58%, #7e22ce 100%);
    border: 2px solid #fef08a;
    box-shadow: 0 0 26px rgba(236, 72, 153, 0.75);
    cursor: pointer; animation: pop 0.16s ease-out;
  }
  .target.boss {
    width: 76px; height: 76px; font-size: 30px;
    background: radial-gradient(circle at 35% 30%, #67e8f9, #0284c7 55%, #312e81 100%);
    border-color: #67e8f9; box-shadow: 0 0 32px rgba(34, 211, 238, 0.85);
  }
  @keyframes pop { from { transform: translate(-50%, -50%) scale(0.35); opacity: 0; } to { transform: translate(-50%, -50%) scale(1); opacity: 1; } }
  .float-pts {
    position: absolute; pointer-events: none; font-weight: 800; font-size: 16px;
    color: #fde047; text-shadow: 0 2px 8px #000; animation: rise 0.55s ease-out forwards;
  }
  @keyframes rise { from { transform: translate(-50%, 0); opacity: 1; } to { transform: translate(-50%, -36px); opacity: 0; } }
  .code-box {
    max-width: 580px; width: 100%; text-align: left; padding: 10px 14px; border-radius: 12px;
    background: rgba(15, 23, 42, 0.95); border: 1px solid rgba(52, 211, 153, 0.35);
    font-family: ui-monospace, monospace; font-size: 12px; color: #a7f3d0; line-height: 1.5;
    word-break: break-all;
  }
  .foot {
    display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px;
    font-size: 12px; color: #94a3b8;
  }
  .mono { font-family: ui-monospace, monospace; color: #7dd3fc; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <div>
        <span class="badge">🏆 ${safePartner} • DEMO SANDBOX SIMULATOR</span>
        <div class="title">${safeCampaign}</div>
      </div>
      <div class="stats">
        <div class="stat"><div class="stat-k">Mục tiêu</div><div class="stat-v cyan" id="hits">0 / 12</div></div>
        <div class="stat"><div class="stat-k">Thời gian</div><div class="stat-v amber" id="time">20.0s</div></div>
        <div class="stat"><div class="stat-k">Phần thưởng</div><div class="stat-v emerald" style="font-size:14px;padding-top:4px">${safeReward}</div></div>
      </div>
    </div>

    <div class="arena" id="arena">
      <div class="overlay" id="overlay">
        <h2>⚔️ Đấu Trường Đối Tác Sandbox</h2>
        <p>
          URL nhúng mẫu (<span class="mono">${safeOrigin}</span>) là tên miền thử nghiệm nên hệ thống tự động nạp
          <strong>Đấu Trường Mô Phỏng HTML5</strong> ngay trong khung <code>iframe sandbox</code> cô lập.
          Hãy hạ gục <strong>12 mục tiêu Cyber Core</strong> trong 20 giây để hoàn thành phiên thi đấu!
        </p>
        <button class="btn" id="startBtn" type="button">Bắt đầu trận đấu ngay</button>
      </div>
    </div>

    <div class="foot">
      <span>Phiên đối tác: <strong class="mono">#${sessionId}</strong> • Launch Token: <strong class="mono">${shortToken}</strong></span>
      <span>Cô lập hoàn toàn: <code>window.parent</code> &amp; Cookie bị chặn bởi Iframe Sandbox</span>
    </div>
  </div>

<script>
  (function () {
    const GOAL = 12;
    const DURATION_MS = 20000;
    const arena = document.getElementById("arena");
    const overlay = document.getElementById("overlay");
    const hitsEl = document.getElementById("hits");
    const timeEl = document.getElementById("time");
    let hits = 0;
    let running = false;
    let endAt = 0;
    let tickId = 0;

    function clearTargets() {
      arena.querySelectorAll(".target").forEach((n) => n.remove());
    }

    function spawnFloating(x, y, text) {
      const el = document.createElement("div");
      el.className = "float-pts";
      el.style.left = x + "px";
      el.style.top = y + "px";
      el.textContent = text;
      arena.appendChild(el);
      setTimeout(() => el.remove(), 560);
    }

    function spawnTarget() {
      if (!running) return;
      const rect = arena.getBoundingClientRect();
      const pad = 48;
      const x = pad + Math.random() * Math.max(40, rect.width - pad * 2);
      const y = pad + Math.random() * Math.max(40, rect.height - pad * 2);
      const isBoss = Math.random() < 0.25;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = isBoss ? "target boss" : "target";
      btn.style.left = x + "px";
      btn.style.top = y + "px";
      btn.textContent = isBoss ? "⚡" : "🎯";
      btn.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        if (!running) return;
        const gain = isBoss ? 2 : 1;
        hits = Math.min(GOAL, hits + gain);
        hitsEl.textContent = hits + " / " + GOAL;
        spawnFloating(x, y, "+" + gain);
        btn.remove();
        if (hits >= GOAL) {
          finish(true);
        } else {
          spawnTarget();
        }
      });
      arena.appendChild(btn);
    }

    function finish(won) {
      running = false;
      clearInterval(tickId);
      clearTargets();
      overlay.style.display = "flex";
      if (won) {
        overlay.innerHTML =
          '<h2>🏆 Hoàn thành Giải Đấu!</h2>' +
          '<p>Bạn đã đạt <strong>' + hits + '/' + GOAL + ' mục tiêu</strong> trong khung Sandbox cô lập. Trong môi trường Production, máy chủ <strong>${safePartner}</strong> sẽ gửi webhook ký <strong>HMAC-SHA256</strong> về CyberHub để cộng <strong>${safeReward}</strong>:</p>' +
          '<div class="code-box">POST /api/v1/webhooks/commercial/game-callback<br/>X-CyberHub-Signature: &lt;hmac-sha256-hex&gt;<br/>{"token": "${shortToken}", "outcome": "complete"}</div>' +
          '<button class="btn" id="replayBtn" type="button">Chơi lại trận mới</button>';
      } else {
        overlay.innerHTML =
          '<h2>⏱️ Hết giờ thi đấu!</h2>' +
          '<p>Bạn đạt <strong>' + hits + '/' + GOAL + ' mục tiêu</strong>. Bấm bên dưới để thử sức lại nhé!</p>' +
          '<button class="btn" id="replayBtn" type="button">Thử lại ngay</button>';
      }
      document.getElementById("replayBtn").addEventListener("click", startGame);
    }

    function startGame() {
      hits = 0;
      hitsEl.textContent = "0 / " + GOAL;
      timeEl.textContent = "20.0s";
      overlay.style.display = "none";
      clearTargets();
      running = true;
      endAt = Date.now() + DURATION_MS;
      spawnTarget();
      spawnTarget();
      tickId = setInterval(() => {
        const left = Math.max(0, endAt - Date.now());
        timeEl.textContent = (left / 1000).toFixed(1) + "s";
        if (left <= 0) finish(false);
      }, 100);
    }

    document.getElementById("startBtn").addEventListener("click", startGame);
  })();
</script>
</body>
</html>`;
}

export function PartnerGameIframeModal({ game, onClose }: PartnerGameIframeModalProps) {
  const isDemoPlaceholder = useMemo(
    () => (game ? isPlaceholderDemoUrl(game.embed_url) : false),
    [game],
  );
  const demoSrcDoc = useMemo(
    () => (game && isDemoPlaceholder ? buildDemoPartnerArenaSrcDoc(game) : undefined),
    [game, isDemoPlaceholder],
  );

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
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-slate-900/90 px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                IFRAME SANDBOX ({game.sandbox})
              </span>
              {isDemoPlaceholder && (
                <span className="inline-flex items-center gap-1 rounded-full border border-fuchsia-400/35 bg-fuchsia-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-fuchsia-200">
                  <Sparkles className="h-3.5 w-3.5" />
                  DEMO SIMULATOR
                </span>
              )}
              <span className="font-mono text-xs text-slate-300">{game.partner_name}</span>
              {game.reward_type !== "NONE" && game.reward_amount > 0 && (
                <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-amber-300">
                  +{game.reward_amount} {game.reward_type} (SSV HMAC)
                </span>
              )}
            </div>
            <h3 className="mt-1.5 truncate font-display text-lg font-bold text-white">
              {game.campaign_name}
            </h3>
          </div>

          <div className="flex items-center gap-2">
            {!isDemoPlaceholder && (
              <a
                href={iframeSrc}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-3 text-xs font-medium text-slate-200 hover:bg-white/12"
                title="Mở URL nhúng ở tab mới"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Mở rộng
              </a>
            )}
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
            src={isDemoPlaceholder ? undefined : iframeSrc}
            srcDoc={demoSrcDoc}
            sandbox={game.sandbox}
            referrerPolicy="no-referrer"
            allow="fullscreen"
            className="h-full w-full border-0 bg-slate-900"
          />
        </div>

        {/* Anti-Fraud Security Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-slate-900/80 px-4 py-2.5 text-xs text-slate-300 sm:px-6">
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

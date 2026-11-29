import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  Coins,
  Crown,
  Gift,
  Play,
  Sparkles,
  Trophy,
  Tv,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { AdStartResult, GameSpinResult, PortalGame } from "@cyberhub/api-contract";
import { Button } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { playCustomerChime } from "@/lib/sound";
import { cn, formatVnd } from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/* 1. Animated Number Ticker for Wallet Balance                               */
/* -------------------------------------------------------------------------- */
export function NumberTicker({ value, className }: { value: number; className?: string }) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const start = prevRef.current;
    const end = value;
    prevRef.current = value;
    if (start === end) return;

    const duration = 520;
    const t0 = performance.now();
    let raf = 0;

    const step = (now: number) => {
      const progress = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(start + (end - start) * eased));
      if (progress < 1) {
        raf = requestAnimationFrame(step);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return <span className={cn("font-mono tabular-nums", className)}>{formatVnd(display)}</span>;
}

/* -------------------------------------------------------------------------- */
/* 2. Metallic Holographic Membership Tier Card                               */
/* -------------------------------------------------------------------------- */
const TIER_STYLES: Record<
  string,
  { name: string; gradient: string; ring: string; badge: string; bar: string }
> = {
  BRONZE: {
    name: "Hạng Đồng",
    gradient: "from-amber-900/50 via-orange-950/50 to-slate-900/90",
    ring: "border-amber-600/40",
    badge: "bg-amber-500/20 text-amber-300 border-amber-500/40",
    bar: "from-amber-600 to-orange-400",
  },
  SILVER: {
    name: "Hạng Bạc",
    gradient: "from-slate-700/45 via-slate-800/60 to-slate-900/90",
    ring: "border-slate-300/35",
    badge: "bg-slate-200/15 text-slate-200 border-slate-300/40",
    bar: "from-slate-300 to-cyan-200",
  },
  GOLD: {
    name: "Hạng Vàng",
    gradient: "from-yellow-600/35 via-amber-900/45 to-slate-900/90",
    ring: "border-yellow-400/45",
    badge: "bg-yellow-400/20 text-yellow-200 border-yellow-400/45",
    bar: "from-yellow-400 to-amber-300",
  },
  PLATINUM: {
    name: "Hạng Bạch Kim",
    gradient: "from-cyan-500/30 via-fuchsia-900/45 to-slate-900/95",
    ring: "border-cyan-400/45",
    badge: "bg-cyan-400/20 text-cyan-200 border-cyan-300/45",
    bar: "from-fuchsia-400 via-cyan-400 to-sky-300",
  },
};

export function MetallicTierCard({
  tier,
  points,
  eligibleSpend,
  nextTier,
  remainingSpend,
  progressPercent,
}: {
  tier: string;
  points: number;
  eligibleSpend: number;
  nextTier?: string | null;
  remainingSpend: number;
  progressPercent: number;
}) {
  const style = TIER_STYLES[tier] ?? TIER_STYLES.BRONZE;
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl border bg-gradient-to-br p-5 shadow-xl",
        style.gradient,
        style.ring,
      )}
    >
      <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-white/10 blur-2xl" />
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
            <Crown className="h-4 w-4 text-amber-300" />
            Thành viên CyberHub
          </div>
          <div className="mt-1 font-display text-xl font-extrabold text-white">{style.name}</div>
        </div>
        <span className={cn("rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold", style.badge)}>
          {tier}
        </span>
      </div>

      <div className="mt-4 flex items-baseline justify-between">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Điểm tích lũy</div>
          <div className="mt-0.5 font-mono text-2xl font-extrabold text-white tabular-nums">
            {points.toLocaleString("vi-VN")} <span className="text-xs font-semibold text-cyan-300">PTS</span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Chi tiêu xét hạng</div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-slate-200 tabular-nums">
            {formatVnd(eligibleSpend)}
          </div>
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-300">
          <span>{nextTier ? `Tiến độ lên ${nextTier}` : "Đạt hạng cao nhất!"}</span>
          <span className="font-mono font-bold">{progressPercent}%</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-white/12">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${Math.min(100, Math.max(4, progressPercent))}%` }}
            transition={{ duration: 0.7, ease: "easeOut" }}
            className={cn("h-full rounded-full bg-gradient-to-r", style.bar)}
          />
        </div>
        {nextTier && remainingSpend > 0 && (
          <div className="mt-1.5 text-[11px] text-slate-400">
            Cần thêm <strong className="font-mono text-slate-200">{formatVnd(remainingSpend)}</strong> để thăng hạng{" "}
            <strong className="text-cyan-300">{nextTier}</strong>
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Interactive SVG + Framer Motion Lucky Wheel (Server CSPRNG)             */
/* -------------------------------------------------------------------------- */
const WHEEL_COLORS = [
  "#0891b2",
  "#4f46e5",
  "#0284c7",
  "#9333ea",
  "#0d9488",
  "#db2777",
  "#2563eb",
  "#d97706",
];

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function slicePath(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? "0" : "1";
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y} Z`;
}

export function LuckyWheelCard({
  gameData,
  previewMode,
  onSpun,
}: {
  gameData: PortalGame;
  previewMode?: boolean;
  onSpun?: (result: GameSpinResult) => void;
}) {
  const qc = useQueryClient();
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [lastWin, setLastWin] = useState<GameSpinResult | null>(null);

  const prizes = gameData.game.prizes;
  const sliceAngle = prizes.length > 0 ? 360 / prizes.length : 60;

  const spinMutation = useMutation({
    mutationFn: () => api.portal.spin(),
    onMutate: () => {
      setSpinning(true);
    },
    onSuccess: (res) => {
      // Align center of winning slice under the top pointer (0 deg)
      const targetIndex = prizes.findIndex((p) => p.index === res.prize_index);
      const safeIdx = targetIndex >= 0 ? targetIndex : 0;
      const sliceCenter = safeIdx * sliceAngle + sliceAngle / 2;
      const desiredMod = (360 - sliceCenter) % 360;
      setRotation((prev) => {
        const currentMod = ((prev % 360) + 360) % 360;
        const delta = (desiredMod - currentMod + 360) % 360;
        return prev + 360 * 5 + delta;
      });

      window.setTimeout(() => {
        setSpinning(false);
        setLastWin(res);
        playCustomerChime();
        if (res.coins > 0) {
          toast.success(`Chúc mừng! Bạn trúng ${res.label} (+${res.coins} xu)!`);
        } else {
          toast.info(`Kết quả: ${res.label} — thử lại nhé!`);
        }
        void qc.invalidateQueries({ queryKey: ["portal", "game"] });
        onSpun?.(res);
      }, 3300);
    },
    onError: (err) => {
      setSpinning(false);
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể quay lúc này");
    },
  });

  const canSpin =
    !previewMode &&
    !spinning &&
    gameData.game.is_active &&
    !gameData.wallet.is_locked &&
    gameData.spins_left > 0;

  return (
    <div className="relative overflow-hidden rounded-3xl border border-white/12 bg-slate-900/75 p-6 backdrop-blur-xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-400/35 bg-fuchsia-500/15 px-3 py-0.5 text-xs font-semibold text-fuchsia-300">
            <Sparkles className="h-3.5 w-3.5" />
            Server CSPRNG • Chống gian lận
          </div>
          <h3 className="mt-2 font-display text-xl font-bold text-white">{gameData.game.name}</h3>
        </div>
        <div className="flex items-center gap-2">
          <div className="rounded-xl border border-amber-400/30 bg-amber-400/12 px-3.5 py-2 text-right">
            <div className="text-[11px] text-amber-200/80">Ví Xu Game</div>
            <div className="flex items-center gap-1 font-mono text-lg font-extrabold text-amber-300 tabular-nums">
              <Coins className="h-4 w-4" />
              {gameData.wallet.balance.toLocaleString("vi-VN")}
            </div>
          </div>
          <div className="rounded-xl border border-cyan-400/30 bg-cyan-400/12 px-3.5 py-2 text-right">
            <div className="text-[11px] text-cyan-200/80">Lượt còn lại</div>
            <div className="font-mono text-lg font-extrabold text-cyan-300 tabular-nums">
              {gameData.spins_left}
              <span className="ml-1 text-xs font-medium text-slate-400">
                /{gameData.game.daily_limit + gameData.bonus_spins}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Wheel Canvas */}
      <div className="relative mx-auto my-4 flex max-w-[300px] items-center justify-center">
        {/* Top pointer */}
        <div className="pointer-events-none absolute -top-2 z-20 flex flex-col items-center">
          <div className="h-0 w-0 border-x-[12px] border-t-[22px] border-x-transparent border-t-amber-400 drop-shadow-[0_4px_10px_rgba(251,191,36,0.75)]" />
        </div>

        <motion.div
          animate={{ rotate: rotation }}
          transition={{ duration: 3.2, ease: [0.16, 1, 0.3, 1] }}
          className="h-[270px] w-[270px] rounded-full p-2 shadow-[0_0_50px_-10px_rgba(34,211,238,0.55)] ring-4 ring-white/15"
        >
          <svg viewBox="0 0 240 240" className="h-full w-full">
            {prizes.map((p, idx) => {
              const start = idx * sliceAngle;
              const end = start + sliceAngle;
              const mid = start + sliceAngle / 2;
              const labelPos = polarToCartesian(120, 120, 74, mid);
              return (
                <g key={p.index}>
                  <path
                    d={slicePath(120, 120, 114, start, end)}
                    fill={WHEEL_COLORS[idx % WHEEL_COLORS.length]}
                    stroke="#0f172a"
                    strokeWidth="2"
                  />
                  <text
                    x={labelPos.x}
                    y={labelPos.y}
                    fill="#ffffff"
                    fontSize="10.5"
                    fontWeight="700"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    transform={`rotate(${mid}, ${labelPos.x}, ${labelPos.y})`}
                  >
                    {p.label.length > 13 ? `${p.label.slice(0, 12)}…` : p.label}
                  </text>
                </g>
              );
            })}
            <circle cx="120" cy="120" r="26" fill="#0f172a" stroke="#22d3ee" strokeWidth="3" />
          </svg>
        </motion.div>

        {/* Center Spin button */}
        <button
          type="button"
          disabled={!canSpin}
          onClick={() => spinMutation.mutate()}
          className={cn(
            "absolute z-10 flex h-14 w-14 flex-col items-center justify-center rounded-full border-2 border-cyan-300 bg-gradient-to-b from-cyan-400 to-sky-600 text-[11px] font-extrabold text-slate-950 shadow-lg transition cursor-pointer",
            "hover:scale-105 active:scale-95 disabled:opacity-45 disabled:hover:scale-100",
          )}
        >
          {spinning ? "..." : "QUAY"}
        </button>
      </div>

      <div className="mt-4 flex flex-col items-center gap-2 text-center">
        {lastWin ? (
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-4 py-1.5 text-xs font-semibold text-emerald-200">
            <Trophy className="h-3.5 w-3.5 text-amber-300" />
            Vừa trúng: <strong>{lastWin.label}</strong>
            {lastWin.coins > 0 && ` (+${lastWin.coins} xu)`}
          </div>
        ) : (
          <p className="text-xs text-slate-400">
            {previewMode
              ? "Đăng nhập tài khoản Hội viên để quay thưởng nhận xu đổi voucher thật."
              : gameData.wallet.is_locked
                ? gameData.wallet.locked_reason || "Ví game đang tạm khóa."
                : gameData.spins_left === 0
                  ? "Bạn đã hết lượt hôm nay — xem quảng cáo ngắn để nhận thêm lượt!"
                  : `Còn ${gameData.spins_left} lượt quay hôm nay. Nhấn QUAY để thử vận may!`}
          </p>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Voluntary Rewarded Ad Countdown Modal                                   */
/* -------------------------------------------------------------------------- */
export function RewardedAdModal({
  adSession,
  onClose,
}: {
  adSession: AdStartResult | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!adSession) return;
    // Wait full duration + 1s buffer to guarantee server clock >= min_complete_at
    setSecondsLeft(adSession.duration_seconds + 1);
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [adSession]);

  const completeMutation = useMutation({
    mutationFn: () => api.portal.completeAd(adSession!.token),
    onSuccess: (res) => {
      playCustomerChime();
      toast.success(
        res.reward_type === "EXTRA_SPIN"
          ? `Tuyệt vời! Bạn nhận +${res.reward_amount} lượt quay miễn phí!`
          : `Tuyệt vời! Bạn nhận +${res.reward_amount} xu vào ví game!`,
      );
      void qc.invalidateQueries({ queryKey: ["portal", "game"] });
      void qc.invalidateQueries({ queryKey: ["portal", "ads"] });
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Chưa đủ thời gian xem quảng cáo");
    },
  });

  if (!adSession) return null;
  const total = adSession.duration_seconds + 1;
  const progress = Math.min(100, Math.round(((total - secondsLeft) / total) * 100));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md" />
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="relative z-10 w-full max-w-md overflow-hidden rounded-3xl border border-cyan-400/35 bg-gradient-to-br from-slate-900 via-indigo-950/80 to-slate-900 p-6 text-white shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/30 bg-cyan-400/15 px-3 py-1 text-xs font-semibold text-cyan-200">
            <Tv className="h-3.5 w-3.5" />
            Quảng cáo nhận thưởng
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-2xl border border-white/12 bg-white/[0.05] p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-fuchsia-300">
            <Gift className="h-4 w-4" />
            Phần thưởng: +{adSession.reward_amount}{" "}
            {adSession.reward_type === "EXTRA_SPIN" ? "lượt quay" : "xu game"}
          </div>
          <h4 className="mt-2 font-display text-lg font-bold text-white">
            {adSession.creative.title}
          </h4>
          <p className="mt-2 text-sm leading-relaxed text-slate-300">{adSession.creative.body}</p>
        </div>

        <div className="mt-5">
          <div className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
            <span>{secondsLeft > 0 ? "Đang xác minh thời lượng xem..." : "Đã hoàn thành!"}</span>
            <span className="font-mono font-bold text-cyan-300 tabular-nums">
              {secondsLeft > 0 ? `${secondsLeft}s` : "Sẵn sàng"}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-fuchsia-400 transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} className="text-slate-300">
            Hủy
          </Button>
          <Button
            variant="primary"
            disabled={secondsLeft > 0 || completeMutation.isPending}
            onClick={() => completeMutation.mutate()}
          >
            {secondsLeft > 0 ? (
              <>
                <Play className="h-4 w-4" /> Chờ {secondsLeft}s...
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4" />
                {completeMutation.isPending ? "Đang cộng thưởng..." : "Nhận thưởng ngay"}
              </>
            )}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}

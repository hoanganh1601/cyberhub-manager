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
          <div className="text-xs uppercase tracking-wider text-slate-400">Điểm tích lũy</div>
          <div className="mt-0.5 font-mono text-2xl font-extrabold text-white tabular-nums">
            {points.toLocaleString("vi-VN")} <span className="text-xs font-semibold text-cyan-300">PTS</span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-xs uppercase tracking-wider text-slate-400">Chi tiêu xét hạng</div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-slate-200 tabular-nums">
            {formatVnd(eligibleSpend)}
          </div>
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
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
          <div className="mt-1.5 text-xs text-slate-400">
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
const WHEEL_GRADIENTS: readonly [string, string][] = [
  ["#06b6d4", "#0369a1"], // Neon Cyan -> Deep Ocean
  ["#6366f1", "#3730a3"], // Indigo -> Royal Indigo
  ["#0ea5e9", "#1d4ed8"], // Sky -> Cobalt
  ["#a855f7", "#6b21a8"], // Violet -> Plum
  ["#14b8a6", "#0f766e"], // Teal -> Emerald Deep
  ["#f43f5e", "#9f1239"], // Rose -> Crimson Jackpot
  ["#3b82f6", "#1e3a8a"], // Blue -> Midnight
  ["#f59e0b", "#b45309"], // Amber -> Bronze Gold
];

function prizeIcon(coins: number, maxCoins: number): string {
  if (coins <= 0) return "🍀";
  if (maxCoins >= 50 && coins >= maxCoins) return "👑";
  if (coins >= 50) return "💎";
  if (coins >= 20) return "⚡";
  if (coins >= 10) return "🪙";
  return "✨";
}

function splitWheelLabel(label: string): string[] {
  const clean = label.trim();
  if (clean.length <= 8 || !clean.includes(" ")) {
    return [clean.length > 11 ? `${clean.slice(0, 10)}…` : clean];
  }
  const words = clean.split(/\s+/);
  // Balance words across 2 short lines so wide phrases (e.g. "Chúc may mắn") fit comfortably inside the wedge
  if (words.length === 2) return words;
  let bestSplit = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const l1 = words.slice(0, i).join(" ");
    const l2 = words.slice(i).join(" ");
    const diff = Math.abs(l1.length - l2.length);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i;
    }
  }
  const line1 = words.slice(0, bestSplit).join(" ");
  const line2 = words.slice(bestSplit).join(" ");
  return [
    line1.length > 10 ? `${line1.slice(0, 9)}…` : line1,
    line2.length > 10 ? `${line2.slice(0, 9)}…` : line2,
  ];
}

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

const WHEEL_BULBS = Array.from({ length: 24 }, (_, i) => i * 15);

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
  const [bulbPhase, setBulbPhase] = useState(0);

  const prizes = gameData.game.prizes;
  const sliceAngle = prizes.length > 0 ? 360 / prizes.length : 60;
  const maxCoins = prizes.reduce((acc, p) => Math.max(acc, p.coins), 0);

  useEffect(() => {
    const id = window.setInterval(
      () => setBulbPhase((prev) => (prev + 1) % 2),
      spinning ? 180 : 650,
    );
    return () => window.clearInterval(id);
  }, [spinning]);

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
        void qc.invalidateQueries({ queryKey: ["portal", "game-leaderboard"] });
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
    <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-3xl border border-white/12 bg-gradient-to-b from-slate-900/90 via-slate-900/80 to-indigo-950/60 p-6 shadow-2xl backdrop-blur-xl">
      {/* Subtle ambient background glow behind wheel */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-500/12 blur-3xl" />

      {/* Header + Stats */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-400/35 bg-fuchsia-500/15 px-3 py-1 text-xs font-semibold text-fuchsia-200">
            <Sparkles className="h-3.5 w-3.5" />
            Server CSPRNG • Chống gian lận
          </div>
          <h3 className="mt-2 font-display text-2xl font-bold text-white">{gameData.game.name}</h3>
        </div>
        <div className="flex items-center gap-2.5">
          <div className="rounded-2xl border border-amber-400/35 bg-amber-400/12 px-4 py-2 text-right">
            <div className="text-xs font-medium text-amber-200/85">Ví Xu Game</div>
            <div className="mt-0.5 flex items-center justify-end gap-1.5 font-mono text-xl font-extrabold text-amber-300 tabular-nums">
              <Coins className="h-4.5 w-4.5" />
              {gameData.wallet.balance.toLocaleString("vi-VN")}
            </div>
          </div>
          <div className="rounded-2xl border border-cyan-400/35 bg-cyan-400/12 px-4 py-2 text-right">
            <div className="text-xs font-medium text-cyan-200/85">Lượt còn lại</div>
            <div className="mt-0.5 font-mono text-xl font-extrabold text-cyan-300 tabular-nums">
              {gameData.spins_left}
              <span className="ml-1 text-xs font-medium text-slate-400">
                /{gameData.game.daily_limit + gameData.bonus_spins}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Hero Wheel Stage */}
      <div className="relative z-10 mx-auto my-6 flex items-center justify-center">
        {/* Ornate 3D Top Pointer at 12 o'clock */}
        <motion.div
          animate={spinning ? { rotate: [0, -10, 8, -7, 5, 0] } : { rotate: 0 }}
          transition={spinning ? { repeat: Infinity, duration: 0.32 } : { duration: 0.25 }}
          style={{ transformOrigin: "50% 15%" }}
          className="pointer-events-none absolute -top-3.5 z-30 drop-shadow-[0_6px_14px_rgba(251,191,36,0.85)]"
        >
          <svg width="42" height="48" viewBox="0 0 42 48" fill="none">
            <defs>
              <linearGradient id="ch-ptr-gold" x1="21" y1="0" x2="21" y2="48" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#fef08a" />
                <stop offset="55%" stopColor="#f59e0b" />
                <stop offset="100%" stopColor="#b45309" />
              </linearGradient>
            </defs>
            <path
              d="M21 46L5 15C3 11 5.5 4 11.5 3H30.5C36.5 4 39 11 37 15L21 46Z"
              fill="url(#ch-ptr-gold)"
              stroke="#fffbeb"
              strokeWidth="2"
            />
            <circle cx="21" cy="14" r="5" fill="#0f172a" stroke="#67e8f9" strokeWidth="2" />
            <circle cx="21" cy="14" r="2" fill="#67e8f9" />
          </svg>
        </motion.div>

        {/* Stationary Outer Arcade Bezel with 24 Chasing LED Bulbs */}
        <div className="relative flex h-[324px] w-[324px] items-center justify-center rounded-full bg-gradient-to-b from-slate-700 via-slate-900 to-slate-950 p-3.5 shadow-[0_0_80px_-12px_rgba(34,211,238,0.6),inset_0_2px_6px_rgba(255,255,255,0.22)] ring-2 ring-cyan-400/35 sm:h-[404px] sm:w-[404px] sm:p-4">
          {/* 24 LED Bulbs around rim */}
          <svg
            viewBox="0 0 360 360"
            className="pointer-events-none absolute inset-0 z-10 h-full w-full"
            aria-hidden="true"
          >
            <circle
              cx="180"
              cy="180"
              r="175"
              fill="none"
              stroke="rgba(251, 191, 36, 0.35)"
              strokeWidth="2"
            />
            {WHEEL_BULBS.map((deg, i) => {
              const pos = polarToCartesian(180, 180, 169, deg);
              const lit = (i + bulbPhase) % 2 === 0;
              return (
                <g key={deg}>
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={lit ? 4.4 : 3.2}
                    fill={lit ? "#fde047" : "#38bdf8"}
                    opacity={lit ? 1 : 0.45}
                  />
                  {lit && (
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={7.5}
                      fill="#fde047"
                      opacity={0.22}
                    />
                  )}
                </g>
              );
            })}
          </svg>

          {/* Rotating Prize Wheel */}
          <motion.div
            animate={{ rotate: rotation }}
            transition={{ duration: 3.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative h-full w-full rounded-full shadow-[inset_0_0_24px_rgba(0,0,0,0.65)] ring-2 ring-amber-300/40"
          >
            <svg viewBox="0 0 320 320" className="h-full w-full overflow-visible">
              <defs>
                {WHEEL_GRADIENTS.map(([from, to], idx) => (
                  <linearGradient
                    key={idx}
                    id={`ch-wheel-grad-${idx}`}
                    x1="0%"
                    y1="0%"
                    x2="100%"
                    y2="100%"
                  >
                    <stop offset="0%" stopColor={from} />
                    <stop offset="100%" stopColor={to} />
                  </linearGradient>
                ))}
                <linearGradient id="ch-wheel-jackpot" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#fbbf24" />
                  <stop offset="48%" stopColor="#ec4899" />
                  <stop offset="100%" stopColor="#9333ea" />
                </linearGradient>
                <radialGradient id="ch-wheel-gloss" cx="50%" cy="22%" r="68%">
                  <stop offset="0%" stopColor="rgba(255,255,255,0.22)" />
                  <stop offset="55%" stopColor="rgba(255,255,255,0.03)" />
                  <stop offset="100%" stopColor="rgba(0,0,0,0.22)" />
                </radialGradient>
                <filter id="ch-text-shadow" x="-20%" y="-20%" width="140%" height="140%">
                  <feDropShadow dx="0" dy="1.5" stdDeviation="1.5" floodColor="#020617" floodOpacity="0.85" />
                </filter>
              </defs>

              {prizes.map((p, idx) => {
                const start = idx * sliceAngle;
                const end = start + sliceAngle;
                const mid = start + sliceAngle / 2;
                const iconPos = polarToCartesian(160, 160, 123, mid);
                const labelPos = polarToCartesian(160, 160, 82, mid);
                const isJackpot = maxCoins >= 50 && p.coins >= maxCoins;
                const icon = prizeIcon(p.coins, maxCoins);
                const lines = splitWheelLabel(p.label);
                const labelFontSize =
                  lines.length > 1
                    ? prizes.length <= 6
                      ? "11.5"
                      : "10"
                    : prizes.length <= 6
                      ? "14"
                      : "12";

                return (
                  <g key={p.index}>
                    <path
                      d={slicePath(160, 160, 155, start, end)}
                      fill={
                        isJackpot
                          ? "url(#ch-wheel-jackpot)"
                          : `url(#ch-wheel-grad-${idx % WHEEL_GRADIENTS.length})`
                      }
                      stroke="#0f172a"
                      strokeWidth="2.5"
                    />
                    {/* Decorative inner arc highlight on Jackpot slice */}
                    {isJackpot && (
                      <path
                        d={slicePath(160, 160, 151, start + 1.5, end - 1.5)}
                        fill="none"
                        stroke="rgba(254, 240, 138, 0.55)"
                        strokeWidth="2"
                      />
                    )}
                    {/* Expressive Prize Emoji Icon */}
                    <text
                      x={iconPos.x}
                      y={iconPos.y}
                      fontSize={prizes.length <= 6 ? "25" : "20"}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      transform={`rotate(${mid}, ${iconPos.x}, ${iconPos.y})`}
                      filter="url(#ch-text-shadow)"
                    >
                      {icon}
                    </text>
                    {/* Crisp Prize Label (auto-wraps long labels cleanly onto 2 centered lines) */}
                    <text
                      x={labelPos.x}
                      y={labelPos.y}
                      fill={isJackpot ? "#fef9c3" : "#ffffff"}
                      fontSize={labelFontSize}
                      fontWeight="800"
                      textAnchor="middle"
                      dominantBaseline="middle"
                      transform={`rotate(${mid}, ${labelPos.x}, ${labelPos.y})`}
                      filter="url(#ch-text-shadow)"
                    >
                      {lines.length === 1 ? (
                        lines[0]
                      ) : (
                        <>
                          <tspan x={labelPos.x} dy="-0.48em">
                            {lines[0]}
                          </tspan>
                          <tspan x={labelPos.x} dy="1.15em">
                            {lines[1]}
                          </tspan>
                        </>
                      )}
                    </text>
                  </g>
                );
              })}

              {/* Glossy depth glaze & divider hub ring */}
              <circle cx="160" cy="160" r="155" fill="url(#ch-wheel-gloss)" pointerEvents="none" />
              <circle cx="160" cy="160" r="155" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="2" />
              <circle cx="160" cy="160" r="42" fill="#0b1222" stroke="#22d3ee" strokeWidth="3.5" />
              <circle cx="160" cy="160" r="35" fill="none" stroke="rgba(251,191,36,0.45)" strokeWidth="1.5" strokeDasharray="4 4" />
            </svg>
          </motion.div>

          {/* Center 3D Tactile Spin Medallion */}
          <button
            type="button"
            disabled={!canSpin}
            onClick={() => spinMutation.mutate()}
            className={cn(
              "group absolute z-20 flex h-20 w-20 flex-col items-center justify-center rounded-full border-[3px] border-cyan-200 bg-gradient-to-b from-cyan-300 via-sky-500 to-indigo-700 text-white shadow-[0_0_28px_rgba(34,211,238,0.75),inset_0_2px_4px_rgba(255,255,255,0.55)] transition sm:h-24 sm:w-24 cursor-pointer",
              "hover:scale-105 hover:brightness-110 active:scale-95 disabled:opacity-45 disabled:hover:scale-100 disabled:hover:brightness-100",
            )}
          >
            <span className="font-display text-base font-black tracking-wider drop-shadow sm:text-lg">
              {spinning ? "..." : "QUAY"}
            </span>
            <span className="mt-0.5 font-mono text-[10px] font-bold uppercase tracking-widest text-cyan-100/90">
              {spinning ? "ĐANG QUAY" : "NHẬN XU"}
            </span>
          </button>
        </div>
      </div>

      {/* Result Banner + Visual Prize Legend */}
      <div className="relative z-10 flex flex-col items-center gap-3 text-center">
        {lastWin ? (
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className={cn(
              "inline-flex items-center gap-2 rounded-2xl border px-4 py-2 text-sm font-semibold shadow-lg",
              lastWin.coins > 0
                ? "border-emerald-400/45 bg-emerald-500/18 text-emerald-100"
                : "border-white/15 bg-white/[0.06] text-slate-200",
            )}
          >
            <Trophy className="h-4.5 w-4.5 text-amber-300" />
            <span>
              Vừa trúng:{" "}
              <strong className="text-white">
                {prizeIcon(lastWin.coins, maxCoins)} {lastWin.label}
              </strong>
              {lastWin.coins > 0 && (
                <span className="ml-1.5 font-mono font-extrabold text-amber-300">
                  (+{lastWin.coins} xu)
                </span>
              )}
            </span>
          </motion.div>
        ) : (
          <p className="text-sm text-slate-300">
            {previewMode
              ? "Đăng nhập tài khoản Hội viên để quay thưởng nhận xu đổi voucher thật."
              : gameData.wallet.is_locked
                ? gameData.wallet.locked_reason || "Ví game đang tạm khóa."
                : gameData.spins_left === 0
                  ? "Bạn đã hết lượt hôm nay — xem quảng cáo ngắn để nhận thêm lượt!"
                  : `Còn ${gameData.spins_left} lượt quay hôm nay. Nhấn QUAY để săn giải Jackpot!`}
          </p>
        )}

        {/* Symmetrical Visual Prize Legend Grid (3x2 for 6 prizes, 4x2 for 8 prizes — no orphaned item) */}
        <div
          className={cn(
            "grid w-full max-w-md gap-2 pt-1",
            prizes.length > 0 && prizes.length % 4 === 0
              ? "grid-cols-2 sm:grid-cols-4"
              : "grid-cols-2 sm:grid-cols-3",
          )}
        >
          {prizes.map((p) => {
            const isWon = lastWin?.prize_index === p.index;
            const isJackpot = maxCoins >= 50 && p.coins >= maxCoins;
            return (
              <span
                key={p.index}
                className={cn(
                  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition",
                  isWon
                    ? "border-amber-300 bg-amber-400/20 text-amber-100 shadow-sm shadow-amber-400/30"
                    : isJackpot
                      ? "border-fuchsia-400/45 bg-fuchsia-500/18 text-fuchsia-100"
                      : "border-white/10 bg-white/[0.05] text-slate-200",
                )}
              >
                <span aria-hidden="true">{prizeIcon(p.coins, maxCoins)}</span>
                <span className="truncate">{p.label}</span>
              </span>
            );
          })}
        </div>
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

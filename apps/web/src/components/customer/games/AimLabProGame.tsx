import { useCallback, useEffect, useRef, useState } from "react";
import { Crosshair, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui";
import { playCustomerChime } from "@/lib/sound";
import { cn } from "@/lib/utils";

const TOTAL_SLOTS = 12; // 4 cols x 3 rows
const ACTIVE_TARGETS = 3;
const ROUND_SECONDS = 25;
const GOAL_HITS = 25;

function spawnUniqueSlots(exclude: Set<number>, count: number): number[] {
  const pool: number[] = [];
  for (let i = 0; i < TOTAL_SLOTS; i++) {
    if (!exclude.has(i)) pool.push(i);
  }
  const picked: number[] = [];
  while (picked.length < count && pool.length > 0) {
    const idx = Math.floor(Math.random() * pool.length);
    picked.push(pool.splice(idx, 1)[0]);
  }
  return picked;
}

export function AimLabProGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const [targets, setTargets] = useState<number[]>(() => spawnUniqueSlots(new Set(), ACTIVE_TARGETS));
  const [started, setStarted] = useState(false);
  const [timeLeft, setTimeLeft] = useState(ROUND_SECONDS);
  const [hits, setHits] = useState(0);
  const [misses, setMisses] = useState(0);
  const [combo, setCombo] = useState(0);
  const [avgMs, setAvgMs] = useState<number | null>(null);
  const [flashSlot, setFlashSlot] = useState<number | null>(null);

  const lastHitAtRef = useRef<number | null>(null);
  const reactionSumRef = useRef(0);
  const wonRef = useRef(false);

  const reset = useCallback(() => {
    setTargets(spawnUniqueSlots(new Set(), ACTIVE_TARGETS));
    setStarted(false);
    setTimeLeft(ROUND_SECONDS);
    setHits(0);
    setMisses(0);
    setCombo(0);
    setAvgMs(null);
    setFlashSlot(null);
    lastHitAtRef.current = null;
    reactionSumRef.current = 0;
    wonRef.current = false;
    onScore(0);
  }, [onScore]);

  useEffect(() => {
    if (!started || timeLeft <= 0) return;
    const id = window.setInterval(() => {
      setTimeLeft((t) => (t <= 1 ? 0 : t - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [started, timeLeft]);

  function handleSlotClick(slot: number) {
    if (timeLeft <= 0) return;
    const now = performance.now();
    if (!started) {
      setStarted(true);
      lastHitAtRef.current = now;
    }

    if (targets.includes(slot)) {
      if (lastHitAtRef.current !== null && hits > 0) {
        const dt = Math.min(2000, Math.round(now - lastHitAtRef.current));
        reactionSumRef.current += dt;
        setAvgMs(Math.round(reactionSumRef.current / hits));
      }
      lastHitAtRef.current = now;

      const nextHits = hits + 1;
      setHits(nextHits);
      setCombo((c) => c + 1);
      setFlashSlot(slot);
      window.setTimeout(() => setFlashSlot((cur) => (cur === slot ? null : cur)), 130);
      onScore(nextHits);
      playCustomerChime();

      if (!wonRef.current && nextHits >= GOAL_HITS) {
        wonRef.current = true;
        onWin();
      }

      const occupied = new Set(targets);
      const [replacement] = spawnUniqueSlots(occupied, 1);
      setTargets((prev) => prev.map((t) => (t === slot && replacement !== undefined ? replacement : t)));
    } else {
      setMisses((m) => m + 1);
      setCombo(0);
    }
  }

  const totalShots = hits + misses;
  const accuracy = totalShots > 0 ? Math.round((hits / totalShots) * 100) : 100;

  return (
    <div className="flex flex-col items-center gap-3.5">
      <div className="grid w-full max-w-[380px] grid-cols-4 gap-2 text-center text-xs">
        <div className="rounded-xl border border-white/10 bg-slate-950/70 py-2">
          <div className="text-[10px] text-slate-400">Thời gian</div>
          <div className={cn("font-mono text-base font-extrabold", timeLeft <= 5 ? "text-rose-400" : "text-cyan-300")}>
            {timeLeft}s
          </div>
        </div>
        <div className="rounded-xl border border-white/10 bg-slate-950/70 py-2">
          <div className="text-[10px] text-slate-400">Chuẩn xác</div>
          <div className="font-mono text-base font-extrabold text-emerald-300">{accuracy}%</div>
        </div>
        <div className="rounded-xl border border-white/10 bg-slate-950/70 py-2">
          <div className="text-[10px] text-slate-400">Combo</div>
          <div className="font-mono text-base font-extrabold text-amber-300">×{combo}</div>
        </div>
        <div className="rounded-xl border border-white/10 bg-slate-950/70 py-2">
          <div className="text-[10px] text-slate-400">Phản xạ</div>
          <div className="font-mono text-base font-extrabold text-fuchsia-300">
            {avgMs ? `${avgMs}ms` : "—"}
          </div>
        </div>
      </div>

      {/* 4x3 Gridshot Arena */}
      <div className="grid w-full max-w-[380px] grid-cols-4 gap-2.5 rounded-2xl border border-cyan-400/30 bg-slate-950/90 p-3.5 select-none">
        {Array.from({ length: TOTAL_SLOTS }, (_, slot) => {
          const active = targets.includes(slot);
          const flashed = flashSlot === slot;
          return (
            <button
              key={slot}
              type="button"
              disabled={timeLeft <= 0}
              onPointerDown={(e) => {
                e.preventDefault();
                handleSlotClick(slot);
              }}
              aria-label={active ? `Bắn mục tiêu ${slot + 1}` : `Ô trống ${slot + 1}`}
              className={cn(
                "relative flex aspect-square items-center justify-center rounded-xl border transition-all duration-75 cursor-crosshair",
                active
                  ? "border-cyan-300/60 bg-cyan-500/10"
                  : flashed
                    ? "border-emerald-400/50 bg-emerald-500/20"
                    : "border-white/6 bg-slate-900/60 hover:bg-white/[0.04]",
              )}
            >
              {active && (
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400 via-sky-500 to-fuchsia-500 shadow-[0_0_20px_rgba(34,211,238,0.75)] ring-2 ring-white/80 active:scale-90">
                  <Crosshair className="h-5 w-5 text-slate-950" />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-3 text-xs text-slate-400">
        <span>
          Trúng: <strong className="font-mono text-white">{hits}/{GOAL_HITS}</strong>
        </span>
        {!started && <span>• Chạm mục tiêu đầu tiên để bắt đầu!</span>}
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>

      {timeLeft <= 0 && hits < GOAL_HITS && (
        <div className="rounded-xl border border-amber-400/35 bg-amber-500/12 px-4 py-2 text-xs font-semibold text-amber-200">
          Hết giờ! Bạn đạt {hits}/{GOAL_HITS} mục tiêu ({accuracy}% chuẩn xác) — bấm <strong>Chơi lại</strong> nhé!
        </div>
      )}
    </div>
  );
}

import { useCallback, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Bomb, Gem, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui";
import { playComboChime, playExplosion } from "@/lib/sound";
import { cn } from "@/lib/utils";

const GRID_SIZE = 25; // 5x5
const MINE_COUNT = 4;
const GOAL_SAFE = 8;
const MULTIPLIERS = [1.0, 1.2, 1.45, 1.8, 2.25, 2.8, 3.5, 4.4, 5.6, 7.2, 9.5];
const SPARK_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

interface TileBurst {
  id: number;
  idx: number;
  danger: boolean;
  label?: string;
}

function generateMines(): Set<number> {
  const mines = new Set<number>();
  while (mines.size < MINE_COUNT) {
    mines.add(Math.floor(Math.random() * GRID_SIZE));
  }
  return mines;
}

export function NeonMinesGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const [mines, setMines] = useState<Set<number>>(generateMines);
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const [explodedAt, setExplodedAt] = useState<number | null>(null);
  const [won, setWon] = useState(false);
  const [bursts, setBursts] = useState<TileBurst[]>([]);
  const [shaking, setShaking] = useState(false);
  const burstIdRef = useRef(1);

  const reset = useCallback(() => {
    setMines(generateMines());
    setRevealed(new Set());
    setExplodedAt(null);
    setWon(false);
    setBursts([]);
    setShaking(false);
    onScore(0);
  }, [onScore]);

  function openTile(idx: number) {
    if (explodedAt !== null || revealed.has(idx)) return;
    const bid = burstIdRef.current++;
    if (mines.has(idx)) {
      setExplodedAt(idx);
      setShaking(true);
      playExplosion();
      setBursts((prev) => [...prev, { id: bid, idx, danger: true, label: "BOOM!" }]);
      window.setTimeout(() => setShaking(false), 360);
      window.setTimeout(() => setBursts((prev) => prev.filter((b) => b.id !== bid)), 760);
      return;
    }
    const next = new Set(revealed);
    next.add(idx);
    setRevealed(next);
    const safeCount = next.size;
    const nextMult = MULTIPLIERS[Math.min(safeCount, MULTIPLIERS.length - 1)];
    setBursts((prev) => [
      ...prev,
      { id: bid, idx, danger: false, label: `×${nextMult.toFixed(2)}` },
    ]);
    window.setTimeout(() => setBursts((prev) => prev.filter((b) => b.id !== bid)), 720);
    onScore(safeCount);
    playComboChime(Math.min(5, Math.ceil(safeCount / 2)));
    if (!won && safeCount >= GOAL_SAFE) {
      setWon(true);
      onWin();
    }
  }

  const safeCount = revealed.size;
  const mult = MULTIPLIERS[Math.min(safeCount, MULTIPLIERS.length - 1)];

  return (
    <div className="flex flex-col items-center gap-3.5">
      <div className="flex w-full max-w-[330px] items-center justify-between rounded-xl border border-white/10 bg-slate-950/75 px-3.5 py-2 text-xs">
        <span className="text-slate-300">
          Mìn ẩn: <strong className="font-mono text-rose-400">{MINE_COUNT}</strong>
        </span>
        <span className="text-slate-300">
          An toàn: <strong className="font-mono text-emerald-300">{safeCount}/{GOAL_SAFE}</strong>
        </span>
        <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 font-mono font-bold text-amber-300">
          ×{mult.toFixed(2)}
        </span>
      </div>

      {/* 5x5 Neon Vault */}
      <div
        className={cn(
          "grid w-full max-w-[330px] grid-cols-5 gap-2 select-none",
          shaking && "ch-animate-shake",
        )}
      >
        {Array.from({ length: GRID_SIZE }, (_, idx) => {
          const isMine = mines.has(idx);
          const isOpen = revealed.has(idx);
          const showMine = explodedAt !== null && isMine;
          const isHitMine = explodedAt === idx;
          const tileBursts = bursts.filter((b) => b.idx === idx);
          return (
            <motion.button
              key={idx}
              type="button"
              disabled={explodedAt !== null || isOpen}
              onClick={() => openTile(idx)}
              animate={
                isOpen || showMine
                  ? { rotateY: [90, 0], scale: isHitMine ? [1, 1.18, 1] : [0.85, 1.08, 1] }
                  : { rotateY: 0, scale: 1 }
              }
              transition={{ duration: 0.24, ease: "easeOut" }}
              aria-label={`Ô két ${idx + 1}`}
              className={cn(
                "relative flex aspect-square items-center justify-center rounded-xl border text-lg transition-colors duration-150 cursor-pointer",
                isOpen
                  ? "border-emerald-400/60 bg-gradient-to-br from-emerald-500/25 to-cyan-500/20 text-emerald-300 shadow-[0_0_14px_rgba(16,185,129,0.35)]"
                  : isHitMine
                    ? "border-rose-400 bg-rose-500/35 text-rose-100 shadow-[0_0_16px_rgba(244,63,94,0.6)]"
                    : showMine
                      ? "border-rose-500/35 bg-rose-500/15 text-rose-300"
                      : "border-white/12 bg-slate-800/85 text-slate-500 hover:-translate-y-0.5 hover:border-cyan-400/50 hover:bg-slate-700/85",
              )}
            >
              {isOpen ? (
                <Gem className="h-5 w-5 drop-shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
              ) : showMine ? (
                <Bomb className="h-5 w-5" />
              ) : (
                <span className="h-2 w-2 rounded-full bg-white/15" />
              )}

              {tileBursts.map((b) => (
                <div key={b.id} className="pointer-events-none absolute inset-0 z-20" aria-hidden="true">
                  <span
                    className="ch-animate-ring absolute left-1/2 top-1/2 h-10 w-10 rounded-full border-2"
                    style={{
                      borderColor: b.danger ? "#fb7185" : "#34d399",
                      boxShadow: `0 0 12px ${b.danger ? "#f43f5e" : "#10b981"}`,
                    }}
                  />
                  {SPARK_ANGLES.slice(0, b.danger ? 8 : 6).map((deg) => {
                    const rad = (deg * Math.PI) / 180;
                    const dist = b.danger ? 34 : 24;
                    return (
                      <span
                        key={deg}
                        className="ch-animate-particle absolute left-1/2 top-1/2 h-2 w-2 rounded-full"
                        style={
                          {
                            backgroundColor: b.danger ? "#fb7185" : "#34d399",
                            boxShadow: `0 0 8px ${b.danger ? "#f43f5e" : "#10b981"}`,
                            "--dx": `${Math.round(Math.cos(rad) * dist)}px`,
                            "--dy": `${Math.round(Math.sin(rad) * dist)}px`,
                          } as React.CSSProperties
                        }
                      />
                    );
                  })}
                  {b.label && (
                    <span
                      className={cn(
                        "ch-animate-float-score absolute left-1/2 top-1/2 font-mono text-xs font-black drop-shadow",
                        b.danger ? "text-rose-300" : "text-amber-300",
                      )}
                    >
                      {b.label}
                    </span>
                  )}
                </div>
              ))}
            </motion.button>
          );
        })}
      </div>

      <div className="flex items-center gap-3 text-xs text-slate-400">
        <span>Mở liên tiếp {GOAL_SAFE} viên đá quý để phá két!</span>
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>

      {explodedAt !== null && !won && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-4 py-2 text-xs font-semibold text-rose-200">
          Trúng mìn plasma rồi! Bấm <strong>Chơi lại</strong> để thử vận may mới.
        </div>
      )}
    </div>
  );
}

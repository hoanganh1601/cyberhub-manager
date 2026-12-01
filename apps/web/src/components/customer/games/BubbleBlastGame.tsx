import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui";
import { playBubblePop, playErrorBuzz } from "@/lib/sound";
import { cn } from "@/lib/utils";

const ROWS = 7;
const COLS = 7;
const MAX_MOVES = 15;
const GOAL_SCORE = 200;

const BUBBLE_STYLES = [
  {
    name: "Cyan",
    bg: "from-cyan-200 via-sky-500 to-blue-700",
    ring: "ring-cyan-300/90 shadow-cyan-500/50",
    hex: "#22d3ee",
  },
  {
    name: "Fuchsia",
    bg: "from-pink-200 via-fuchsia-500 to-purple-700",
    ring: "ring-fuchsia-300/90 shadow-fuchsia-500/50",
    hex: "#e879f9",
  },
  {
    name: "Amber",
    bg: "from-amber-200 via-orange-500 to-rose-600",
    ring: "ring-amber-300/90 shadow-amber-500/50",
    hex: "#fb923c",
  },
  {
    name: "Emerald",
    bg: "from-emerald-200 via-emerald-500 to-teal-700",
    ring: "ring-emerald-300/90 shadow-emerald-500/50",
    hex: "#34d399",
  },
  {
    name: "Violet",
    bg: "from-violet-200 via-indigo-500 to-blue-800",
    ring: "ring-violet-300/90 shadow-violet-500/50",
    hex: "#818cf8",
  },
] as const;

interface BubbleEntity {
  id: number;
  color: number;
  row: number;
  col: number;
  spawnRow: number;
}

interface BurstEffect {
  id: number;
  xPct: number;
  yPct: number;
  hex: string;
}

interface FloatingScore {
  id: number;
  xPct: number;
  yPct: number;
  text: string;
  big: boolean;
}

const PARTICLE_ANGLES = [0, 60, 120, 180, 240, 300];

function pointsForCluster(size: number): number {
  if (size < 2) return 0;
  return size * (size - 1) * 5;
}

function createInitialBubbles(nextId: () => number): BubbleEntity[] {
  const list: BubbleEntity[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      list.push({
        id: nextId(),
        color: Math.floor(Math.random() * BUBBLE_STYLES.length),
        row: r,
        col: c,
        spawnRow: r - ROWS * 0.55,
      });
    }
  }
  return list;
}

function toGrid(bubbles: BubbleEntity[]): (BubbleEntity | null)[][] {
  const grid: (BubbleEntity | null)[][] = Array.from({ length: ROWS }, () =>
    Array<BubbleEntity | null>(COLS).fill(null),
  );
  for (const b of bubbles) {
    if (b.row >= 0 && b.row < ROWS && b.col >= 0 && b.col < COLS) {
      grid[b.row][b.col] = b;
    }
  }
  return grid;
}

function findCluster(bubbles: BubbleEntity[], startR: number, startC: number): BubbleEntity[] {
  const grid = toGrid(bubbles);
  const start = grid[startR]?.[startC];
  if (!start) return [];
  const targetColor = start.color;
  const visited = new Set<string>();
  const stack: [number, number][] = [[startR, startC]];
  const cluster: BubbleEntity[] = [];

  while (stack.length > 0) {
    const [r, c] = stack.pop()!;
    const key = `${r},${c}`;
    if (visited.has(key)) continue;
    visited.add(key);
    const cell = grid[r]?.[c];
    if (!cell || cell.color !== targetColor) continue;
    cluster.push(cell);
    for (const [dr, dc] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && !visited.has(`${nr},${nc}`)) {
        if (grid[nr][nc]?.color === targetColor) stack.push([nr, nc]);
      }
    }
  }
  return cluster;
}

function collapseAndRefill(
  bubbles: BubbleEntity[],
  removedIds: Set<number>,
  nextId: () => number,
): BubbleEntity[] {
  const grid = toGrid(bubbles);
  const next: BubbleEntity[] = [];

  for (let c = 0; c < COLS; c++) {
    const survivors: BubbleEntity[] = [];
    for (let r = ROWS - 1; r >= 0; r--) {
      const b = grid[r][c];
      if (b && !removedIds.has(b.id)) {
        survivors.push(b);
      }
    }
    const missing = ROWS - survivors.length;
    // Surviving bubbles keep their exact entity ID so Framer Motion drops them smoothly under gravity
    survivors.forEach((b, idx) => {
      next.push({
        ...b,
        row: ROWS - 1 - idx,
        col: c,
        spawnRow: b.row,
      });
    });
    // Newly spawned bubbles cascade down from above the top edge
    for (let k = 0; k < missing; k++) {
      const targetRow = missing - 1 - k;
      next.push({
        id: nextId(),
        color: Math.floor(Math.random() * BUBBLE_STYLES.length),
        row: targetRow,
        col: c,
        spawnRow: -1.2 - k * 0.9,
      });
    }
  }
  return next;
}

export function BubbleBlastGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const idCounterRef = useRef(1);
  const nextId = useCallback(() => idCounterRef.current++, []);

  const [bubbles, setBubbles] = useState<BubbleEntity[]>(() => createInitialBubbles(nextId));
  const [poppingIds, setPoppingIds] = useState<Set<number>>(() => new Set());
  const [bursts, setBursts] = useState<BurstEffect[]>([]);
  const [floats, setFloats] = useState<FloatingScore[]>([]);
  const [shaking, setShaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [score, setScore] = useState(0);
  const [movesLeft, setMovesLeft] = useState(MAX_MOVES);
  const [lastPop, setLastPop] = useState<{ count: number; gained: number } | null>(null);
  const [hoveredCoord, setHoveredCoord] = useState<[number, number] | null>(null);
  const [won, setWon] = useState(false);

  const timersRef = useRef<number[]>([]);
  const onScoreRef = useRef(onScore);
  const onWinRef = useRef(onWin);
  onScoreRef.current = onScore;
  onWinRef.current = onWin;

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  const hoverClusterIds = useMemo(() => {
    if (!hoveredCoord || movesLeft <= 0 || busy) return new Set<number>();
    const cluster = findCluster(bubbles, hoveredCoord[0], hoveredCoord[1]);
    if (cluster.length < 2) return new Set<number>();
    return new Set(cluster.map((b) => b.id));
  }, [bubbles, hoveredCoord, movesLeft, busy]);

  const hoverPoints = pointsForCluster(hoverClusterIds.size);

  const reset = useCallback(() => {
    clearTimers();
    setBubbles(createInitialBubbles(nextId));
    setPoppingIds(new Set());
    setBursts([]);
    setFloats([]);
    setShaking(false);
    setBusy(false);
    setScore(0);
    setMovesLeft(MAX_MOVES);
    setLastPop(null);
    setHoveredCoord(null);
    setWon(false);
    onScoreRef.current(0);
  }, [clearTimers, nextId]);

  function popBubble(target: BubbleEntity) {
    if (movesLeft <= 0 || busy) return;
    const cluster = findCluster(bubbles, target.row, target.col);
    if (cluster.length < 2) {
      playErrorBuzz();
      return;
    }

    const removedIds = new Set(cluster.map((b) => b.id));
    const gained = pointsForCluster(cluster.length);
    const nextScore = score + gained;
    const nextMoves = movesLeft - 1;
    const hex = BUBBLE_STYLES[target.color].hex;

    // 1. Trigger shatter particles, shockwave rings, and floating score popup at cluster centroid
    setBusy(true);
    setHoveredCoord(null);
    setPoppingIds(removedIds);
    playBubblePop(cluster.length);

    const newBursts: BurstEffect[] = cluster.map((b) => ({
      id: nextId(),
      xPct: ((b.col + 0.5) / COLS) * 100,
      yPct: ((b.row + 0.5) / ROWS) * 100,
      hex,
    }));
    const avgCol = cluster.reduce((sum, b) => sum + b.col, 0) / cluster.length;
    const avgRow = cluster.reduce((sum, b) => sum + b.row, 0) / cluster.length;
    const floatItem: FloatingScore = {
      id: nextId(),
      xPct: Math.min(86, Math.max(14, ((avgCol + 0.5) / COLS) * 100)),
      yPct: Math.min(86, Math.max(14, ((avgRow + 0.5) / ROWS) * 100)),
      text: cluster.length >= 6 ? `MEGA ×${cluster.length}! +${gained}` : `+${gained}`,
      big: cluster.length >= 5,
    };

    setBursts((prev) => [...prev, ...newBursts]);
    setFloats((prev) => [...prev, floatItem]);
    if (cluster.length >= 6) {
      setShaking(true);
      schedule(() => setShaking(false), 320);
    }

    setScore(nextScore);
    setMovesLeft(nextMoves);
    setLastPop({ count: cluster.length, gained });
    onScoreRef.current(nextScore);
    if (!won && nextScore >= GOAL_SCORE) {
      setWon(true);
      onWinRef.current();
    }

    // 2. After bubble shatter completes (210ms), drop upper bubbles smoothly under gravity + refill from top
    schedule(() => {
      setBubbles((prev) => collapseAndRefill(prev, removedIds, nextId));
      setPoppingIds(new Set());
    }, 210);

    // 3. Re-enable input once falling bubbles begin settling
    schedule(() => {
      setBusy(false);
    }, 430);

    // 4. Garbage-collect finished VFX overlays
    const burstIds = new Set(newBursts.map((e) => e.id));
    schedule(() => {
      setBursts((prev) => prev.filter((e) => !burstIds.has(e.id)));
      setFloats((prev) => prev.filter((f) => f.id !== floatItem.id));
    }, 820);
  }

  return (
    <div className="flex flex-col items-center gap-3.5">
      <div className="flex w-full max-w-[368px] flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/75 px-3.5 py-2 text-xs">
        <span className="text-slate-300">
          Lượt còn: <strong className="font-mono text-cyan-300">{movesLeft}</strong>
        </span>
        <span className="text-slate-300">
          Mục tiêu: <strong className="font-mono text-emerald-300">{score}/{GOAL_SCORE}</strong>
        </span>
        {hoverPoints > 0 ? (
          <span className="rounded-lg bg-fuchsia-500/20 px-2 py-0.5 font-mono font-bold text-fuchsia-200">
            Cụm {hoverClusterIds.size} (+{hoverPoints})
          </span>
        ) : lastPop ? (
          <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-0.5 font-mono font-bold text-amber-200">
            <Sparkles className="h-3 w-3" />+{lastPop.gained}
          </span>
        ) : (
          <span className="font-mono text-slate-400">Chạm cụm ≥ 2</span>
        )}
      </div>

      {/* 7x7 Animated Neon Bubble Arena */}
      <div
        className={cn(
          "relative aspect-square w-full max-w-[368px] overflow-hidden rounded-2xl border border-cyan-400/25 bg-slate-950/90 p-2.5 shadow-inner select-none",
          shaking && "ch-animate-shake",
        )}
        onMouseLeave={() => setHoveredCoord(null)}
      >
        <div className="relative h-full w-full">
          {bubbles.map((b) => {
            const style = BUBBLE_STYLES[b.color];
            const isPopping = poppingIds.has(b.id);
            const highlighted = hoverClusterIds.has(b.id);
            const targetTop = `${(b.row / ROWS) * 100}%`;
            const targetLeft = `${(b.col / COLS) * 100}%`;
            const startTop = `${(b.spawnRow / ROWS) * 100}%`;
            const fallDistance = Math.max(0, b.row - b.spawnRow);

            return (
              <motion.button
                key={b.id}
                type="button"
                disabled={movesLeft <= 0 || busy}
                initial={{
                  top: startTop,
                  left: targetLeft,
                  scale: b.spawnRow < 0 ? 0.72 : 0.9,
                  opacity: b.spawnRow < 0 ? 0.35 : 1,
                }}
                animate={
                  isPopping
                    ? {
                        top: targetTop,
                        left: targetLeft,
                        scale: [1, 1.32, 0],
                        opacity: [1, 0.95, 0],
                      }
                    : {
                        top: targetTop,
                        left: targetLeft,
                        scale: highlighted ? 1.07 : 1,
                        opacity: 1,
                      }
                }
                transition={
                  isPopping
                    ? { duration: 0.21, ease: "easeOut" }
                    : {
                        top: {
                          type: "spring",
                          stiffness: 235,
                          damping: 19,
                          mass: 0.85 + Math.min(0.4, fallDistance * 0.06),
                        },
                        scale: { duration: 0.14 },
                        opacity: { duration: 0.18 },
                      }
                }
                onMouseEnter={() => setHoveredCoord([b.row, b.col])}
                onFocus={() => setHoveredCoord([b.row, b.col])}
                onClick={() => popBubble(b)}
                aria-label={`Bong bóng hàng ${b.row + 1} cột ${b.col + 1}`}
                style={{
                  position: "absolute",
                  width: `${100 / COLS}%`,
                  height: `${100 / ROWS}%`,
                  padding: "3px",
                }}
                className={cn(
                  "cursor-pointer focus:outline-none",
                  (movesLeft <= 0 || busy) && "cursor-default",
                )}
              >
                <span
                  className={cn(
                    "relative flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br shadow-inner transition-shadow",
                    style.bg,
                    highlighted
                      ? `ring-2 ${style.ring} shadow-lg brightness-115`
                      : "hover:brightness-110",
                    isPopping && "brightness-150",
                  )}
                >
                  {/* Glassy specular highlight */}
                  <span className="pointer-events-none absolute left-[20%] top-[16%] h-[24%] w-[24%] rounded-full bg-white/70 blur-[0.5px]" />
                  <span className="pointer-events-none absolute bottom-[16%] right-[22%] h-[14%] w-[26%] rounded-full bg-white/25 blur-[1px]" />
                </span>
              </motion.button>
            );
          })}

          {/* Shatter Particle Bursts & Shockwave Rings */}
          {bursts.map((burst) => (
            <div
              key={burst.id}
              className="pointer-events-none absolute inset-0"
              aria-hidden="true"
            >
              <span
                className="ch-animate-ring absolute rounded-full border-2"
                style={{
                  left: `${burst.xPct}%`,
                  top: `${burst.yPct}%`,
                  width: "34px",
                  height: "34px",
                  borderColor: burst.hex,
                  boxShadow: `0 0 12px ${burst.hex}`,
                }}
              />
              {PARTICLE_ANGLES.map((deg, idx) => {
                const rad = ((deg + (burst.id % 30)) * Math.PI) / 180;
                const dist = 24 + (idx % 2) * 12;
                const dx = Math.round(Math.cos(rad) * dist);
                const dy = Math.round(Math.sin(rad) * dist);
                return (
                  <span
                    key={deg}
                    className="ch-animate-particle absolute rounded-full"
                    style={
                      {
                        left: `${burst.xPct}%`,
                        top: `${burst.yPct}%`,
                        width: idx % 2 === 0 ? "8px" : "6px",
                        height: idx % 2 === 0 ? "8px" : "6px",
                        backgroundColor: burst.hex,
                        boxShadow: `0 0 8px ${burst.hex}`,
                        "--dx": `${dx}px`,
                        "--dy": `${dy}px`,
                      } as React.CSSProperties
                    }
                  />
                );
              })}
            </div>
          ))}

          {/* Floating Score Popups */}
          {floats.map((f) => (
            <div
              key={f.id}
              aria-hidden="true"
              style={{ left: `${f.xPct}%`, top: `${f.yPct}%` }}
              className={cn(
                "ch-animate-float-score pointer-events-none absolute z-20 whitespace-nowrap font-mono font-black drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]",
                f.big ? "text-lg text-amber-300" : "text-sm text-cyan-200",
              )}
            >
              {f.text}
            </div>
          ))}
        </div>
      </div>

      <div className="flex w-full max-w-[368px] items-center justify-between gap-2 text-xs text-slate-300">
        <span>
          {movesLeft === 0 && !won
            ? `Hết lượt (${score}/${GOAL_SCORE} điểm) — bấm Chơi lại!`
            : "Cụm bong bóng càng lớn, nổ combo & điểm nhân càng cao!"}
        </span>
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>
    </div>
  );
}

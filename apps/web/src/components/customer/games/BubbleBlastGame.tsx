import { useCallback, useMemo, useRef, useState } from "react";
import { RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui";
import { playCustomerChime } from "@/lib/sound";
import { cn } from "@/lib/utils";

const ROWS = 7;
const COLS = 7;
const MAX_MOVES = 15;
const GOAL_SCORE = 200;

const BUBBLE_STYLES = [
  {
    name: "Cyan",
    bg: "from-cyan-300 via-sky-500 to-blue-700",
    ring: "ring-cyan-300/80 shadow-cyan-500/40",
  },
  {
    name: "Fuchsia",
    bg: "from-pink-300 via-fuchsia-500 to-purple-700",
    ring: "ring-fuchsia-300/80 shadow-fuchsia-500/40",
  },
  {
    name: "Amber",
    bg: "from-amber-200 via-orange-500 to-rose-600",
    ring: "ring-amber-300/80 shadow-amber-500/40",
  },
  {
    name: "Emerald",
    bg: "from-emerald-200 via-emerald-500 to-teal-700",
    ring: "ring-emerald-300/80 shadow-emerald-500/40",
  },
  {
    name: "Violet",
    bg: "from-violet-300 via-indigo-500 to-blue-800",
    ring: "ring-violet-300/80 shadow-violet-500/40",
  },
] as const;

type Cell = number | null;

function createBoard(): Cell[][] {
  return Array.from({ length: ROWS }, () =>
    Array.from({ length: COLS }, () => Math.floor(Math.random() * BUBBLE_STYLES.length)),
  );
}

function findCluster(board: Cell[][], startR: number, startC: number): [number, number][] {
  const color = board[startR]?.[startC];
  if (color === null || color === undefined) return [];
  const visited = new Set<string>();
  const stack: [number, number][] = [[startR, startC]];
  const cluster: [number, number][] = [];
  while (stack.length > 0) {
    const [r, c] = stack.pop()!;
    const key = `${r},${c}`;
    if (visited.has(key)) continue;
    visited.add(key);
    if (board[r]?.[c] !== color) continue;
    cluster.push([r, c]);
    for (const [dr, dc] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && !visited.has(`${nr},${nc}`)) {
        if (board[nr][nc] === color) stack.push([nr, nc]);
      }
    }
  }
  return cluster;
}

function applyGravityAndRefill(board: Cell[][]): Cell[][] {
  const next: Cell[][] = Array.from({ length: ROWS }, () => Array<Cell>(COLS).fill(null));
  for (let c = 0; c < COLS; c++) {
    const colItems: number[] = [];
    for (let r = ROWS - 1; r >= 0; r--) {
      if (board[r][c] !== null) colItems.push(board[r][c]!);
    }
    // Refill from top with fresh plasma bubbles so arcade flow stays continuous
    while (colItems.length < ROWS) {
      colItems.push(Math.floor(Math.random() * BUBBLE_STYLES.length));
    }
    for (let i = 0; i < ROWS; i++) {
      next[ROWS - 1 - i][c] = colItems[i];
    }
  }
  return next;
}

function pointsForCluster(size: number): number {
  if (size < 2) return 0;
  return size * (size - 1) * 5;
}

export function BubbleBlastGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const [board, setBoard] = useState<Cell[][]>(createBoard);
  const [score, setScore] = useState(0);
  const [movesLeft, setMovesLeft] = useState(MAX_MOVES);
  const [lastPop, setLastPop] = useState<{ count: number; gained: number } | null>(null);
  const [hoveredCell, setHoveredCell] = useState<[number, number] | null>(null);
  const [won, setWon] = useState(false);

  const onScoreRef = useRef(onScore);
  const onWinRef = useRef(onWin);
  onScoreRef.current = onScore;
  onWinRef.current = onWin;

  const hoverClusterSet = useMemo(() => {
    if (!hoveredCell || movesLeft <= 0) return new Set<string>();
    const cluster = findCluster(board, hoveredCell[0], hoveredCell[1]);
    if (cluster.length < 2) return new Set<string>();
    return new Set(cluster.map(([r, c]) => `${r},${c}`));
  }, [board, hoveredCell, movesLeft]);

  const hoverPoints = pointsForCluster(hoverClusterSet.size);

  const reset = useCallback(() => {
    setBoard(createBoard());
    setScore(0);
    setMovesLeft(MAX_MOVES);
    setLastPop(null);
    setHoveredCell(null);
    setWon(false);
    onScoreRef.current(0);
  }, []);

  function popAt(r: number, c: number) {
    if (movesLeft <= 0) return;
    const cluster = findCluster(board, r, c);
    if (cluster.length < 2) return;

    const cleared = board.map((row) => [...row]);
    for (const [cr, cc] of cluster) {
      cleared[cr][cc] = null;
    }
    const refilled = applyGravityAndRefill(cleared);
    const gained = pointsForCluster(cluster.length);
    const nextScore = score + gained;
    const nextMoves = movesLeft - 1;

    setBoard(refilled);
    setScore(nextScore);
    setMovesLeft(nextMoves);
    setLastPop({ count: cluster.length, gained });
    onScoreRef.current(nextScore);
    playCustomerChime();

    if (!won && nextScore >= GOAL_SCORE) {
      setWon(true);
      onWinRef.current();
    }
  }

  return (
    <div className="flex flex-col items-center gap-3.5">
      <div className="flex w-full max-w-[360px] flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/75 px-3.5 py-2 text-xs">
        <span className="text-slate-300">
          Lượt còn: <strong className="font-mono text-cyan-300">{movesLeft}</strong>
        </span>
        <span className="text-slate-300">
          Mục tiêu: <strong className="font-mono text-emerald-300">{score}/{GOAL_SCORE}</strong>
        </span>
        {hoverPoints > 0 ? (
          <span className="rounded-lg bg-fuchsia-500/20 px-2 py-0.5 font-mono font-bold text-fuchsia-200">
            Cụm {hoverClusterSet.size} (+{hoverPoints})
          </span>
        ) : lastPop ? (
          <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-0.5 font-mono font-bold text-amber-200">
            <Sparkles className="h-3 w-3" />+{lastPop.gained}
          </span>
        ) : (
          <span className="font-mono text-slate-400">Chạm cụm ≥ 2</span>
        )}
      </div>

      {/* 7x7 Neon Bubble Grid */}
      <div
        className="grid w-full max-w-[360px] grid-cols-7 gap-1.5 rounded-2xl border border-cyan-400/25 bg-slate-950/85 p-2.5 select-none"
        onMouseLeave={() => setHoveredCell(null)}
      >
        {board.map((row, r) =>
          row.map((colorIdx, c) => {
            const key = `${r},${c}`;
            const style = colorIdx !== null ? BUBBLE_STYLES[colorIdx] : null;
            const highlighted = hoverClusterSet.has(key);
            return (
              <button
                key={key}
                type="button"
                disabled={movesLeft <= 0}
                onMouseEnter={() => setHoveredCell([r, c])}
                onFocus={() => setHoveredCell([r, c])}
                onClick={() => popAt(r, c)}
                aria-label={`Bong bóng hàng ${r + 1} cột ${c + 1}`}
                className={cn(
                  "relative flex aspect-square items-center justify-center rounded-full transition-all duration-150 cursor-pointer",
                  style && `bg-gradient-to-br ${style.bg} shadow-inner`,
                  highlighted
                    ? `scale-105 ring-2 ${style?.ring ?? ""} shadow-lg brightness-115`
                    : "hover:brightness-110",
                  movesLeft <= 0 && "opacity-60 cursor-not-allowed",
                )}
              >
                <span className="pointer-events-none absolute left-2 top-1.5 h-2 w-2 rounded-full bg-white/60 blur-[0.5px]" />
              </button>
            );
          }),
        )}
      </div>

      <div className="flex w-full max-w-[360px] items-center justify-between gap-2 text-xs text-slate-300">
        <span>
          {movesLeft === 0 && !won
            ? `Hết lượt (${score}/${GOAL_SCORE} điểm) — bấm Chơi lại!`
            : "Cụm bong bóng càng lớn, điểm combo nhân càng cao!"}
        </span>
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>
    </div>
  );
}

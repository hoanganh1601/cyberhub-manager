import { useCallback, useRef, useState } from "react";
import { RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui";
import { playCustomerChime } from "@/lib/sound";
import { cn } from "@/lib/utils";

const SIZE = 6;
const MAX_MOVES = 15;
const GOAL_SCORE = 180;

const CANDIES = [
  { icon: "🍬", cls: "border-pink-400/40 bg-pink-500/18" },
  { icon: "🍭", cls: "border-cyan-400/40 bg-cyan-500/18" },
  { icon: "🍩", cls: "border-amber-400/40 bg-amber-500/18" },
  { icon: "🧁", cls: "border-fuchsia-400/40 bg-fuchsia-500/18" },
  { icon: "🍓", cls: "border-rose-400/40 bg-rose-500/18" },
  { icon: "⭐", cls: "border-yellow-300/45 bg-yellow-400/18" },
] as const;

function randomCandy(): number {
  return Math.floor(Math.random() * CANDIES.length);
}

function findMatches(board: number[][]): Set<string> {
  const matched = new Set<string>();
  // Horizontal
  for (let r = 0; r < SIZE; r++) {
    let c = 0;
    while (c < SIZE) {
      const val = board[r][c];
      let end = c + 1;
      while (end < SIZE && board[r][end] === val) end++;
      if (end - c >= 3) {
        for (let k = c; k < end; k++) matched.add(`${r},${k}`);
      }
      c = end;
    }
  }
  // Vertical
  for (let c = 0; c < SIZE; c++) {
    let r = 0;
    while (r < SIZE) {
      const val = board[r][c];
      let end = r + 1;
      while (end < SIZE && board[end][c] === val) end++;
      if (end - r >= 3) {
        for (let k = r; k < end; k++) matched.add(`${k},${c}`);
      }
      r = end;
    }
  }
  return matched;
}

function hasAnyValidMove(board: number[][]): boolean {
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      for (const [dr, dc] of [
        [0, 1],
        [1, 0],
      ]) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= SIZE || nc >= SIZE) continue;
        const copy = board.map((row) => [...row]);
        [copy[r][c], copy[nr][nc]] = [copy[nr][nc], copy[r][c]];
        if (findMatches(copy).size > 0) return true;
      }
    }
  }
  return false;
}

function createCleanBoard(): number[][] {
  for (let attempt = 0; attempt < 30; attempt++) {
    const board = Array.from({ length: SIZE }, () =>
      Array.from({ length: SIZE }, () => randomCandy()),
    );
    // Break any initial 3-in-a-row
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        while (
          (c >= 2 && board[r][c] === board[r][c - 1] && board[r][c] === board[r][c - 2]) ||
          (r >= 2 && board[r][c] === board[r - 1][c] && board[r][c] === board[r - 2][c])
        ) {
          board[r][c] = (board[r][c] + 1) % CANDIES.length;
        }
      }
    }
    if (findMatches(board).size === 0 && hasAnyValidMove(board)) {
      return board;
    }
  }
  return Array.from({ length: SIZE }, (_, r) =>
    Array.from({ length: SIZE }, (_, c) => (r * 2 + c) % CANDIES.length),
  );
}

function resolveCascades(initial: number[][]): {
  board: number[][];
  gained: number;
  chains: number;
} {
  let current = initial.map((row) => [...row]);
  let totalGained = 0;
  let chains = 0;

  while (true) {
    const matches = findMatches(current);
    if (matches.size === 0) break;
    chains += 1;
    totalGained += matches.size * 10 * chains;

    // Drop remaining candies down and refill top with new candies
    for (let c = 0; c < SIZE; c++) {
      const kept: number[] = [];
      for (let r = SIZE - 1; r >= 0; r--) {
        if (!matches.has(`${r},${c}`)) kept.push(current[r][c]);
      }
      while (kept.length < SIZE) kept.push(randomCandy());
      for (let i = 0; i < SIZE; i++) {
        current[SIZE - 1 - i][c] = kept[i];
      }
    }
  }

  if (!hasAnyValidMove(current)) {
    current = createCleanBoard();
  }

  return { board: current, gained: totalGained, chains };
}

export function CandyMatchGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const [board, setBoard] = useState<number[][]>(createCleanBoard);
  const [selected, setSelected] = useState<[number, number] | null>(null);
  const [score, setScore] = useState(0);
  const [movesLeft, setMovesLeft] = useState(MAX_MOVES);
  const [comboText, setComboText] = useState<string | null>(null);
  const [won, setWon] = useState(false);

  const onScoreRef = useRef(onScore);
  const onWinRef = useRef(onWin);
  onScoreRef.current = onScore;
  onWinRef.current = onWin;

  const reset = useCallback(() => {
    setBoard(createCleanBoard());
    setSelected(null);
    setScore(0);
    setMovesLeft(MAX_MOVES);
    setComboText(null);
    setWon(false);
    onScoreRef.current(0);
  }, []);

  function handleSelect(r: number, c: number) {
    if (movesLeft <= 0) return;
    if (!selected) {
      setSelected([r, c]);
      return;
    }
    const [sr, sc] = selected;
    if (sr === r && sc === c) {
      setSelected(null);
      return;
    }
    const isAdjacent = Math.abs(sr - r) + Math.abs(sc - c) === 1;
    if (!isAdjacent) {
      setSelected([r, c]);
      return;
    }

    // Attempt swap
    const swapped = board.map((row) => [...row]);
    [swapped[sr][sc], swapped[r][c]] = [swapped[r][c], swapped[sr][sc]];
    const { board: resolved, gained, chains } = resolveCascades(swapped);

    setSelected(null);
    if (gained === 0) {
      setComboText("Không tạo hàng 3 — chọn cặp khác!");
      return;
    }

    const nextScore = score + gained;
    const nextMoves = movesLeft - 1;
    setBoard(resolved);
    setScore(nextScore);
    setMovesLeft(nextMoves);
    setComboText(chains > 1 ? `COMBO ×${chains}! +${gained} điểm` : `+${gained} điểm`);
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
          Lượt còn: <strong className="font-mono text-pink-300">{movesLeft}</strong>
        </span>
        <span className="text-slate-300">
          Mục tiêu: <strong className="font-mono text-emerald-300">{score}/{GOAL_SCORE}</strong>
        </span>
        {comboText ? (
          <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-0.5 font-mono font-bold text-amber-200">
            <Sparkles className="h-3 w-3" />
            {comboText}
          </span>
        ) : (
          <span className="font-mono text-slate-400">Hoán đổi 2 ô kề</span>
        )}
      </div>

      {/* 6x6 Cyber Candy Board */}
      <div className="grid w-full max-w-[360px] grid-cols-6 gap-1.5 rounded-2xl border border-fuchsia-400/25 bg-slate-950/85 p-2.5 select-none">
        {board.map((row, r) =>
          row.map((candyIdx, c) => {
            const candy = CANDIES[candyIdx];
            const isSel = selected?.[0] === r && selected?.[1] === c;
            return (
              <button
                key={`${r}-${c}`}
                type="button"
                disabled={movesLeft <= 0}
                onClick={() => handleSelect(r, c)}
                aria-label={`Kẹo hàng ${r + 1} cột ${c + 1}`}
                className={cn(
                  "flex aspect-square items-center justify-center rounded-xl border text-2xl transition-all duration-150 cursor-pointer",
                  candy.cls,
                  isSel
                    ? "scale-105 border-cyan-300 ring-2 ring-cyan-300/80 shadow-lg shadow-cyan-500/35"
                    : "hover:scale-105 hover:brightness-115",
                  movesLeft <= 0 && "opacity-60 cursor-not-allowed",
                )}
              >
                <span aria-hidden="true">{candy.icon}</span>
              </button>
            );
          }),
        )}
      </div>

      <div className="flex w-full max-w-[360px] items-center justify-between gap-2 text-xs text-slate-300">
        <span>
          {movesLeft === 0 && !won
            ? `Hết lượt (${score}/${GOAL_SCORE} điểm) — bấm Chơi lại!`
            : "Chọn 2 viên kẹo liền kề để ghép hàng 3+ tạo chuỗi combo!"}
        </span>
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>
    </div>
  );
}

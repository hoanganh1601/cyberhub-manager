import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui";
import { playComboChime, playErrorBuzz, playTileFlip } from "@/lib/sound";
import { cn } from "@/lib/utils";

const SIZE = 6;
const MAX_MOVES = 15;
const GOAL_SCORE = 180;

const CANDIES = [
  { icon: "🍬", cls: "border-pink-400/45 bg-pink-500/20", hex: "#f472b6" },
  { icon: "🍭", cls: "border-cyan-400/45 bg-cyan-500/20", hex: "#22d3ee" },
  { icon: "🍩", cls: "border-amber-400/45 bg-amber-500/20", hex: "#fbbf24" },
  { icon: "🧁", cls: "border-fuchsia-400/45 bg-fuchsia-500/20", hex: "#e879f9" },
  { icon: "🍓", cls: "border-rose-400/45 bg-rose-500/20", hex: "#fb7185" },
  { icon: "⭐", cls: "border-yellow-300/50 bg-yellow-400/20", hex: "#fde047" },
] as const;

const SPARK_ANGLES = [0, 72, 144, 216, 288];

interface CandyEntity {
  id: number;
  kind: number;
  row: number;
  col: number;
  spawnRow: number;
}

interface CandyBurst {
  id: number;
  xPct: number;
  yPct: number;
  hex: string;
}

interface CandyFloat {
  id: number;
  xPct: number;
  yPct: number;
  text: string;
  chain: number;
}

function randomKind(): number {
  return Math.floor(Math.random() * CANDIES.length);
}

function toGrid(items: CandyEntity[]): (CandyEntity | null)[][] {
  const g: (CandyEntity | null)[][] = Array.from({ length: SIZE }, () =>
    Array<CandyEntity | null>(SIZE).fill(null),
  );
  for (const item of items) {
    if (item.row >= 0 && item.row < SIZE && item.col >= 0 && item.col < SIZE) {
      g[item.row][item.col] = item;
    }
  }
  return g;
}

function findMatchedEntities(items: CandyEntity[]): CandyEntity[] {
  const g = toGrid(items);
  const matchedIds = new Set<number>();

  for (let r = 0; r < SIZE; r++) {
    let c = 0;
    while (c < SIZE) {
      const cell = g[r][c];
      if (!cell) {
        c++;
        continue;
      }
      let end = c + 1;
      while (end < SIZE && g[r][end]?.kind === cell.kind) end++;
      if (end - c >= 3) {
        for (let k = c; k < end; k++) matchedIds.add(g[r][k]!.id);
      }
      c = end;
    }
  }

  for (let c = 0; c < SIZE; c++) {
    let r = 0;
    while (r < SIZE) {
      const cell = g[r][c];
      if (!cell) {
        r++;
        continue;
      }
      let end = r + 1;
      while (end < SIZE && g[end][c]?.kind === cell.kind) end++;
      if (end - r >= 3) {
        for (let k = r; k < end; k++) matchedIds.add(g[k][c]!.id);
      }
      r = end;
    }
  }

  return items.filter((item) => matchedIds.has(item.id));
}

function hasAnyValidMove(items: CandyEntity[]): boolean {
  const g = toGrid(items);
  const kinds = g.map((row) => row.map((c) => c?.kind ?? -1));
  const checkMatches = (board: number[][]): boolean => {
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE - 2; c++) {
        if (board[r][c] >= 0 && board[r][c] === board[r][c + 1] && board[r][c] === board[r][c + 2]) {
          return true;
        }
      }
    }
    for (let c = 0; c < SIZE; c++) {
      for (let r = 0; r < SIZE - 2; r++) {
        if (board[r][c] >= 0 && board[r][c] === board[r + 1][c] && board[r][c] === board[r + 2][c]) {
          return true;
        }
      }
    }
    return false;
  };

  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      for (const [dr, dc] of [
        [0, 1],
        [1, 0],
      ]) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= SIZE || nc >= SIZE) continue;
        [kinds[r][c], kinds[nr][nc]] = [kinds[nr][nc], kinds[r][c]];
        const ok = checkMatches(kinds);
        [kinds[r][c], kinds[nr][nc]] = [kinds[nr][nc], kinds[r][c]];
        if (ok) return true;
      }
    }
  }
  return false;
}

function createCleanBoard(nextId: () => number): CandyEntity[] {
  for (let attempt = 0; attempt < 30; attempt++) {
    const kinds = Array.from({ length: SIZE }, () =>
      Array.from({ length: SIZE }, () => randomKind()),
    );
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        while (
          (c >= 2 && kinds[r][c] === kinds[r][c - 1] && kinds[r][c] === kinds[r][c - 2]) ||
          (r >= 2 && kinds[r][c] === kinds[r - 1][c] && kinds[r][c] === kinds[r - 2][c])
        ) {
          kinds[r][c] = (kinds[r][c] + 1) % CANDIES.length;
        }
      }
    }
    const items: CandyEntity[] = [];
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        items.push({
          id: nextId(),
          kind: kinds[r][c],
          row: r,
          col: c,
          spawnRow: r - SIZE * 0.45,
        });
      }
    }
    if (findMatchedEntities(items).length === 0 && hasAnyValidMove(items)) {
      return items;
    }
  }
  const fallback: CandyEntity[] = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      fallback.push({
        id: nextId(),
        kind: (r * 2 + c) % CANDIES.length,
        row: r,
        col: c,
        spawnRow: r - 2,
      });
    }
  }
  return fallback;
}

function swapTwo(items: CandyEntity[], aId: number, bId: number): CandyEntity[] {
  const a = items.find((x) => x.id === aId);
  const b = items.find((x) => x.id === bId);
  if (!a || !b) return items;
  return items.map((item) => {
    if (item.id === aId) return { ...item, row: b.row, col: b.col, spawnRow: a.row };
    if (item.id === bId) return { ...item, row: a.row, col: a.col, spawnRow: b.row };
    return item;
  });
}

function dropAndRefill(
  items: CandyEntity[],
  removedIds: Set<number>,
  nextId: () => number,
): CandyEntity[] {
  const g = toGrid(items);
  const next: CandyEntity[] = [];
  for (let c = 0; c < SIZE; c++) {
    const survivors: CandyEntity[] = [];
    for (let r = SIZE - 1; r >= 0; r--) {
      const cell = g[r][c];
      if (cell && !removedIds.has(cell.id)) survivors.push(cell);
    }
    const missing = SIZE - survivors.length;
    survivors.forEach((cell, idx) => {
      next.push({
        ...cell,
        row: SIZE - 1 - idx,
        col: c,
        spawnRow: cell.row,
      });
    });
    for (let k = 0; k < missing; k++) {
      next.push({
        id: nextId(),
        kind: randomKind(),
        row: missing - 1 - k,
        col: c,
        spawnRow: -1.1 - k * 0.9,
      });
    }
  }
  return next;
}

export function CandyMatchGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const idCounterRef = useRef(1);
  const nextId = useCallback(() => idCounterRef.current++, []);

  const [candies, setCandies] = useState<CandyEntity[]>(() => createCleanBoard(nextId));
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [poppingIds, setPoppingIds] = useState<Set<number>>(() => new Set());
  const [bursts, setBursts] = useState<CandyBurst[]>([]);
  const [floats, setFloats] = useState<CandyFloat[]>([]);
  const [shaking, setShaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [score, setScore] = useState(0);
  const [movesLeft, setMovesLeft] = useState(MAX_MOVES);
  const [comboText, setComboText] = useState<string | null>(null);
  const [won, setWon] = useState(false);

  const timersRef = useRef<number[]>([]);
  const runEpochRef = useRef(0);
  const scoreRef = useRef(0);
  const wonRef = useRef(false);
  const onScoreRef = useRef(onScore);
  const onWinRef = useRef(onWin);
  onScoreRef.current = onScore;
  onWinRef.current = onWin;

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const wait = useCallback(
    (ms: number) =>
      new Promise<void>((resolve) => {
        const id = window.setTimeout(() => {
          timersRef.current = timersRef.current.filter((t) => t !== id);
          resolve();
        }, ms);
        timersRef.current.push(id);
      }),
    [],
  );

  const reset = useCallback(() => {
    runEpochRef.current += 1;
    clearTimers();
    setCandies(createCleanBoard(nextId));
    setSelectedId(null);
    setPoppingIds(new Set());
    setBursts([]);
    setFloats([]);
    setShaking(false);
    setBusy(false);
    scoreRef.current = 0;
    wonRef.current = false;
    setScore(0);
    setMovesLeft(MAX_MOVES);
    setComboText(null);
    setWon(false);
    onScoreRef.current(0);
  }, [clearTimers, nextId]);

  async function runSwapAndCascade(first: CandyEntity, second: CandyEntity) {
    const epoch = runEpochRef.current;
    setBusy(true);
    setSelectedId(null);
    playTileFlip();

    // 1. Visually glide the two candies across each other
    let current = swapTwo(candies, first.id, second.id);
    setCandies(current);
    await wait(185);
    if (runEpochRef.current !== epoch) return;

    let matched = findMatchedEntities(current);
    if (matched.length === 0) {
      // Invalid swap: smoothly glide back + buzz + shake
      playErrorBuzz();
      setShaking(true);
      setComboText("Chưa ghép được hàng 3!");
      current = swapTwo(current, first.id, second.id);
      setCandies(current);
      await wait(240);
      if (runEpochRef.current !== epoch) return;
      setShaking(false);
      setBusy(false);
      return;
    }

    setMovesLeft((m) => Math.max(0, m - 1));

    // 2. Step-by-step cascade waves: Pop → Sparkle Burst → Gravity Fall → Re-check!
    let chain = 0;
    while (matched.length > 0) {
      chain += 1;
      const gained = matched.length * 10 * chain;
      const removedIds = new Set(matched.map((m) => m.id));

      setPoppingIds(removedIds);
      playComboChime(chain);

      const waveBursts: CandyBurst[] = matched.map((m) => ({
        id: nextId(),
        xPct: ((m.col + 0.5) / SIZE) * 100,
        yPct: ((m.row + 0.5) / SIZE) * 100,
        hex: CANDIES[m.kind].hex,
      }));
      const avgCol = matched.reduce((s, m) => s + m.col, 0) / matched.length;
      const avgRow = matched.reduce((s, m) => s + m.row, 0) / matched.length;
      const waveFloat: CandyFloat = {
        id: nextId(),
        xPct: Math.min(84, Math.max(16, ((avgCol + 0.5) / SIZE) * 100)),
        yPct: Math.min(84, Math.max(16, ((avgRow + 0.5) / SIZE) * 100)),
        text: chain > 1 ? `COMBO ×${chain}! +${gained}` : `+${gained}`,
        chain,
      };

      setBursts((prev) => [...prev, ...waveBursts]);
      setFloats((prev) => [...prev, waveFloat]);

      scoreRef.current += gained;
      setScore(scoreRef.current);
      setComboText(chain > 1 ? `COMBO ×${chain}! +${gained}` : `+${gained} điểm`);
      onScoreRef.current(scoreRef.current);
      if (!wonRef.current && scoreRef.current >= GOAL_SCORE) {
        wonRef.current = true;
        setWon(true);
        onWinRef.current();
      }

      if (chain >= 2) {
        setShaking(true);
      }

      // Let matched candies shatter visibly
      await wait(230);
      if (runEpochRef.current !== epoch) return;
      setShaking(false);

      // Drop surviving candies smoothly under gravity & refill from top
      current = dropAndRefill(current, removedIds, nextId);
      setPoppingIds(new Set());
      setCandies(current);

      // Clean up wave particles slightly later
      const bIds = new Set(waveBursts.map((b) => b.id));
      void wait(520).then(() => {
        if (runEpochRef.current !== epoch) return;
        setBursts((prev) => prev.filter((b) => !bIds.has(b.id)));
        setFloats((prev) => prev.filter((f) => f.id !== waveFloat.id));
      });

      // Let falling candies land before checking the next chain cascade!
      await wait(310);
      if (runEpochRef.current !== epoch) return;
      matched = findMatchedEntities(current);
    }

    if (!hasAnyValidMove(current)) {
      setComboText("Tự trộn bảng mới!");
      setCandies(createCleanBoard(nextId));
      await wait(240);
    }

    if (runEpochRef.current === epoch) {
      setBusy(false);
    }
  }

  function handleSelect(candy: CandyEntity) {
    if (movesLeft <= 0 || busy) return;
    if (selectedId === null) {
      setSelectedId(candy.id);
      playTileFlip();
      return;
    }
    if (selectedId === candy.id) {
      setSelectedId(null);
      return;
    }
    const first = candies.find((c) => c.id === selectedId);
    if (!first) {
      setSelectedId(candy.id);
      return;
    }
    const isAdjacent = Math.abs(first.row - candy.row) + Math.abs(first.col - candy.col) === 1;
    if (!isAdjacent) {
      setSelectedId(candy.id);
      playTileFlip();
      return;
    }
    void runSwapAndCascade(first, candy);
  }

  return (
    <div className="flex flex-col items-center gap-3.5">
      <div className="flex w-full max-w-[368px] flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/75 px-3.5 py-2 text-xs">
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

      {/* 6x6 Animated Cyber Candy Arena */}
      <div
        className={cn(
          "relative aspect-square w-full max-w-[368px] overflow-hidden rounded-2xl border border-fuchsia-400/25 bg-slate-950/90 p-2.5 shadow-inner select-none",
          shaking && "ch-animate-shake",
        )}
      >
        <div className="relative h-full w-full">
          {candies.map((c) => {
            const style = CANDIES[c.kind];
            const isSel = selectedId === c.id;
            const isPopping = poppingIds.has(c.id);
            const targetTop = `${(c.row / SIZE) * 100}%`;
            const targetLeft = `${(c.col / SIZE) * 100}%`;
            const startTop = `${(c.spawnRow / SIZE) * 100}%`;
            const fallDist = Math.max(0, c.row - c.spawnRow);

            return (
              <motion.button
                key={c.id}
                type="button"
                disabled={movesLeft <= 0 || busy}
                initial={{
                  top: startTop,
                  left: targetLeft,
                  scale: c.spawnRow < 0 ? 0.7 : 0.9,
                  opacity: c.spawnRow < 0 ? 0.3 : 1,
                }}
                animate={
                  isPopping
                    ? {
                        top: targetTop,
                        left: targetLeft,
                        scale: [1, 1.32, 0],
                        rotate: [0, 14, -18],
                        opacity: [1, 0.95, 0],
                      }
                    : {
                        top: targetTop,
                        left: targetLeft,
                        scale: isSel ? 1.1 : 1,
                        rotate: 0,
                        opacity: 1,
                      }
                }
                transition={
                  isPopping
                    ? { duration: 0.22, ease: "easeOut" }
                    : {
                        top: {
                          type: "spring",
                          stiffness: 250,
                          damping: 20,
                          mass: 0.8 + Math.min(0.35, fallDist * 0.06),
                        },
                        left: { type: "spring", stiffness: 320, damping: 24 },
                        scale: { duration: 0.14 },
                        opacity: { duration: 0.18 },
                      }
                }
                onClick={() => handleSelect(c)}
                aria-label={`Kẹo hàng ${c.row + 1} cột ${c.col + 1}`}
                style={{
                  position: "absolute",
                  width: `${100 / SIZE}%`,
                  height: `${100 / SIZE}%`,
                  padding: "3px",
                }}
                className={cn(
                  "cursor-pointer focus:outline-none",
                  (movesLeft <= 0 || busy) && "cursor-default",
                )}
              >
                <span
                  className={cn(
                    "flex h-full w-full items-center justify-center rounded-xl border text-2xl transition-shadow",
                    style.cls,
                    isSel
                      ? "border-cyan-300 ring-2 ring-cyan-300/85 shadow-lg shadow-cyan-500/40"
                      : "hover:brightness-115",
                    isPopping && "brightness-150",
                  )}
                >
                  <span aria-hidden="true">{style.icon}</span>
                </span>
              </motion.button>
            );
          })}

          {/* Match Sparkle Bursts */}
          {bursts.map((burst) => (
            <div key={burst.id} className="pointer-events-none absolute inset-0" aria-hidden="true">
              <span
                className="ch-animate-ring absolute rounded-full border-2"
                style={{
                  left: `${burst.xPct}%`,
                  top: `${burst.yPct}%`,
                  width: "36px",
                  height: "36px",
                  borderColor: burst.hex,
                  boxShadow: `0 0 12px ${burst.hex}`,
                }}
              />
              {SPARK_ANGLES.map((deg, idx) => {
                const rad = ((deg + (burst.id % 36)) * Math.PI) / 180;
                const dist = 22 + (idx % 2) * 12;
                return (
                  <span
                    key={deg}
                    className="ch-animate-particle absolute rounded-full"
                    style={
                      {
                        left: `${burst.xPct}%`,
                        top: `${burst.yPct}%`,
                        width: "7px",
                        height: "7px",
                        backgroundColor: burst.hex,
                        boxShadow: `0 0 8px ${burst.hex}`,
                        "--dx": `${Math.round(Math.cos(rad) * dist)}px`,
                        "--dy": `${Math.round(Math.sin(rad) * dist)}px`,
                      } as React.CSSProperties
                    }
                  />
                );
              })}
            </div>
          ))}

          {/* Floating Cascade Score Popups */}
          {floats.map((f) => (
            <div
              key={f.id}
              aria-hidden="true"
              style={{ left: `${f.xPct}%`, top: `${f.yPct}%` }}
              className={cn(
                "ch-animate-float-score pointer-events-none absolute z-20 whitespace-nowrap font-mono font-black drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]",
                f.chain >= 2 ? "text-lg text-amber-300" : "text-sm text-pink-200",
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
            : "Chọn 2 viên kẹo liền kề để ghép hàng 3+ tạo chuỗi combo rơi liên hoàn!"}
        </span>
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>
    </div>
  );
}

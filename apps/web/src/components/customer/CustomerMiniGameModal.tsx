import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Coins,
  Gamepad2,
  RotateCcw,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import {
  playComboChime,
  playCustomerChime,
  playErrorBuzz,
  playExplosion,
  playTileFlip,
  playVictoryFanfare,
} from "@/lib/sound";
import { cn } from "@/lib/utils";
import { PLAYABLE_MINI_GAMES, type MiniGameCode } from "./miniGameCatalog";

const AimLabProGame = lazy(() =>
  import("@/components/customer/games/AimLabProGame").then((m) => ({ default: m.AimLabProGame })),
);
const BubbleBlastGame = lazy(() =>
  import("@/components/customer/games/BubbleBlastGame").then((m) => ({ default: m.BubbleBlastGame })),
);
const CandyMatchGame = lazy(() =>
  import("@/components/customer/games/CandyMatchGame").then((m) => ({ default: m.CandyMatchGame })),
);
const CyberWordleGame = lazy(() =>
  import("@/components/customer/games/CyberWordleGame").then((m) => ({ default: m.CyberWordleGame })),
);
const FlappyCyberGame = lazy(() =>
  import("@/components/customer/games/FlappyCyberGame").then((m) => ({ default: m.FlappyCyberGame })),
);
const NeonMinesGame = lazy(() =>
  import("@/components/customer/games/NeonMinesGame").then((m) => ({ default: m.NeonMinesGame })),
);
const SuikaMergeGame = lazy(() =>
  import("@/components/customer/games/SuikaMergeGame").then((m) => ({ default: m.SuikaMergeGame })),
);

export { PLAYABLE_MINI_GAMES, type MiniGameCode };

/* -------------------------------------------------------------------------- */
/* 1. Cyber 2048                                                              */
/* -------------------------------------------------------------------------- */
function spawn2048Tile(board: number[]): number[] {
  const empty: number[] = [];
  board.forEach((v, i) => {
    if (v === 0) empty.push(i);
  });
  if (!empty.length) return board;
  const next = [...board];
  const idx = empty[Math.floor(Math.random() * empty.length)];
  next[idx] = Math.random() < 0.9 ? 2 : 4;
  return next;
}

function create2048Board(): number[] {
  return spawn2048Tile(spawn2048Tile(Array<number>(16).fill(0)));
}

function slide2048Line(line: number[]): { out: number[]; gained: number } {
  const vals = line.filter((v) => v > 0);
  let gained = 0;
  for (let i = 0; i < vals.length - 1; i++) {
    if (vals[i] === vals[i + 1]) {
      vals[i] *= 2;
      gained += vals[i];
      vals.splice(i + 1, 1);
    }
  }
  while (vals.length < 4) vals.push(0);
  return { out: vals, gained };
}

function canMove2048(board: number[]): boolean {
  if (board.some((v) => v === 0)) return true;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const v = board[r * 4 + c];
      if (c < 3 && board[r * 4 + c + 1] === v) return true;
      if (r < 3 && board[(r + 1) * 4 + c] === v) return true;
    }
  }
  return false;
}

const TILE_STYLES: Record<number, string> = {
  0: "bg-slate-900/70 text-transparent border-white/6",
  2: "bg-slate-800 text-slate-100 border-slate-600/50",
  4: "bg-sky-950/90 text-sky-200 border-sky-400/40",
  8: "bg-cyan-600/80 text-white border-cyan-300/50 shadow-sm shadow-cyan-500/30",
  16: "bg-teal-600/85 text-white border-teal-300/50 shadow-sm shadow-teal-500/30",
  32: "bg-indigo-600/85 text-white border-indigo-300/50 shadow-sm shadow-indigo-500/30",
  64: "bg-violet-600/90 text-white border-violet-300/60 shadow-md shadow-violet-500/40",
  128: "bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 border-amber-200 shadow-lg shadow-amber-500/40",
  256: "bg-gradient-to-br from-fuchsia-500 to-pink-500 text-white border-fuchsia-200 shadow-lg shadow-fuchsia-500/40",
};

function Cyber2048Game({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const [board, setBoard] = useState<number[]>(create2048Board);
  const [score, setScore] = useState(0);
  const [won, setWon] = useState(false);
  const [over, setOver] = useState(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const reset = useCallback(() => {
    setBoard(create2048Board());
    setScore(0);
    setWon(false);
    setOver(false);
    onScore(0);
  }, [onScore]);

  const move = useCallback(
    (dir: "left" | "right" | "up" | "down") => {
      if (over) return;
      setBoard((prev) => {
        const next = Array<number>(16).fill(0);
        let gainedTotal = 0;
        for (let n = 0; n < 4; n++) {
          const ids =
            dir === "left"
              ? [n * 4, n * 4 + 1, n * 4 + 2, n * 4 + 3]
              : dir === "right"
                ? [n * 4 + 3, n * 4 + 2, n * 4 + 1, n * 4]
                : dir === "up"
                  ? [n, n + 4, n + 8, n + 12]
                  : [n + 12, n + 8, n + 4, n];
          const { out, gained } = slide2048Line(ids.map((i) => prev[i]));
          gainedTotal += gained;
          ids.forEach((id, i) => {
            next[id] = out[i];
          });
        }
        if (next.join(",") === prev.join(",")) return prev;
        const spawned = spawn2048Tile(next);
        if (gainedTotal > 0) {
          playComboChime(gainedTotal >= 32 ? 3 : gainedTotal >= 16 ? 2 : 1);
          setScore((s) => {
            const updated = s + gainedTotal;
            onScore(updated);
            return updated;
          });
        } else {
          playTileFlip();
        }
        if (!won && spawned.some((v) => v >= 128)) {
          setWon(true);
          onWin();
        }
        if (!canMove2048(spawned)) {
          setOver(true);
          playErrorBuzz();
        }
        return spawned;
      });
    },
    [onScore, onWin, over, won],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const map: Record<string, "left" | "right" | "up" | "down"> = {
        ArrowLeft: "left",
        a: "left",
        A: "left",
        ArrowRight: "right",
        d: "right",
        D: "right",
        ArrowUp: "up",
        w: "up",
        W: "up",
        ArrowDown: "down",
        s: "down",
        S: "down",
      };
      const dir = map[e.key];
      if (dir) {
        e.preventDefault();
        move(dir);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move]);

  const maxTile = Math.max(...board);

  return (
    <div className="flex flex-col items-center gap-4">
      <div
        className="grid w-full max-w-[320px] grid-cols-4 gap-2.5 rounded-2xl border border-white/12 bg-slate-950/90 p-3 select-none touch-none"
        onPointerDown={(e) => {
          touchStart.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={(e) => {
          if (!touchStart.current) return;
          const dx = e.clientX - touchStart.current.x;
          const dy = e.clientY - touchStart.current.y;
          touchStart.current = null;
          if (Math.max(Math.abs(dx), Math.abs(dy)) > 24) {
            move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up");
          }
        }}
      >
        {board.map((val, idx) => (
          <div
            key={`${idx}-${val}`}
            className={cn(
              "flex aspect-square items-center justify-center rounded-xl border font-mono text-xl font-extrabold tabular-nums transition-all duration-150",
              val > 0 && "ch-animate-tile-pop",
              TILE_STYLES[Math.min(val, 256)] ?? TILE_STYLES[256],
            )}
          >
            {val > 0 ? val : ""}
          </div>
        ))}
      </div>

      {/* Directional controls for touch & mouse */}
      <div className="grid grid-cols-3 gap-1.5">
        <div />
        <button
          type="button"
          onClick={() => move("up")}
          aria-label="Lên"
          className="flex h-10 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-white hover:bg-cyan-500/20 cursor-pointer"
        >
          <ArrowUp className="h-4 w-4" />
        </button>
        <div />
        <button
          type="button"
          onClick={() => move("left")}
          aria-label="Trái"
          className="flex h-10 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-white hover:bg-cyan-500/20 cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => move("down")}
          aria-label="Xuống"
          className="flex h-10 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-white hover:bg-cyan-500/20 cursor-pointer"
        >
          <ArrowDown className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => move("right")}
          aria-label="Phải"
          className="flex h-10 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-white hover:bg-cyan-500/20 cursor-pointer"
        >
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      <div className="flex items-center gap-3 text-xs text-slate-400">
        <span>
          Ô lớn nhất: <strong className="font-mono text-cyan-300">{maxTile}</strong>
        </span>
        <span>•</span>
        <span>
          Điểm: <strong className="font-mono text-white">{score}</strong>
        </span>
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>

      {over && !won && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-4 py-2 text-xs font-semibold text-rose-200">
          Hết nước đi! Bấm <strong>Chơi lại</strong> để thử lại.
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Snake Arena                                                             */
/* -------------------------------------------------------------------------- */
interface GridPoint {
  x: number;
  y: number;
}

const SNAKE_GRID = 20;
const SNAKE_CELL = 18;
const SNAKE_GOAL = 5;

function randomFreeFood(snake: GridPoint[]): GridPoint {
  const occupied = new Set(snake.map((p) => `${p.x},${p.y}`));
  for (let attempt = 0; attempt < 100; attempt++) {
    const p = {
      x: Math.floor(Math.random() * SNAKE_GRID),
      y: Math.floor(Math.random() * SNAKE_GRID),
    };
    if (!occupied.has(`${p.x},${p.y}`)) return p;
  }
  return { x: 0, y: 0 };
}

function SnakeArenaGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [runId, setRunId] = useState(0);
  const [status, setStatus] = useState<"ready" | "playing" | "lost" | "won">("ready");
  const statusRef = useRef<"ready" | "playing" | "lost" | "won">("ready");
  const dirRef = useRef<GridPoint>({ x: 1, y: 0 });
  const queueRef = useRef<GridPoint[]>([]);
  const onScoreRef = useRef(onScore);
  const onWinRef = useRef(onWin);
  onScoreRef.current = onScore;
  onWinRef.current = onWin;

  const setDirection = useCallback((name: "up" | "down" | "left" | "right") => {
    const map: Record<string, GridPoint> = {
      up: { x: 0, y: -1 },
      down: { x: 0, y: 1 },
      left: { x: -1, y: 0 },
      right: { x: 1, y: 0 },
    };
    const d = map[name];
    if (!d) return;
    if (statusRef.current === "lost" || statusRef.current === "won") return;

    // Compare against the last queued direction (or current direction) to prevent 180-degree self-collision
    const refDir =
      queueRef.current.length > 0
        ? queueRef.current[queueRef.current.length - 1]
        : dirRef.current;

    if (statusRef.current === "ready") {
      // Initial body is horizontal to the left of head: (10,10), (9,10), (8,10), so ignore initial "left" into neck
      if (d.x === -1 && d.y === 0) return;
      dirRef.current = d;
      queueRef.current = [];
      statusRef.current = "playing";
      setStatus("playing");
      return;
    }

    if (d.x === -refDir.x && d.y === -refDir.y) return;
    if (d.x === refDir.x && d.y === refDir.y) return;
    if (queueRef.current.length < 2) {
      queueRef.current.push(d);
    }
  }, []);

  const restart = useCallback(() => {
    dirRef.current = { x: 1, y: 0 };
    queueRef.current = [];
    statusRef.current = "ready";
    setStatus("ready");
    onScoreRef.current(0);
    setRunId((n) => n + 1);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const map: Record<string, "up" | "down" | "left" | "right"> = {
        ArrowUp: "up",
        w: "up",
        W: "up",
        ArrowDown: "down",
        s: "down",
        S: "down",
        ArrowLeft: "left",
        a: "left",
        A: "left",
        ArrowRight: "right",
        d: "right",
        D: "right",
      };
      const d = map[e.key];
      if (d) {
        e.preventDefault();
        setDirection(d);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setDirection]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const snake: GridPoint[] = [
      { x: 10, y: 10 },
      { x: 9, y: 10 },
      { x: 8, y: 10 },
    ];
    let food: GridPoint = { x: 14, y: 7 };
    let score = 0;
    const sparks: { x: number; y: number; vx: number; vy: number; color: string; life: number }[] = [];
    const pops: { x: number; y: number; text: string; life: number }[] = [];
    let shake = 0;

    const draw = (ts: number) => {
      const size = SNAKE_GRID * SNAKE_CELL;
      ctx.save();
      if (shake > 0.2) {
        ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
        shake *= 0.82;
      }
      ctx.fillStyle = "#060d1a";
      ctx.fillRect(-12, -12, size + 24, size + 24);

      // Subtle cyber grid
      ctx.strokeStyle = "rgba(34, 211, 238, 0.06)";
      ctx.lineWidth = 1;
      for (let i = 1; i < SNAKE_GRID; i++) {
        const pos = i * SNAKE_CELL;
        ctx.beginPath();
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, size);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, pos);
        ctx.lineTo(size, pos);
        ctx.stroke();
      }

      // Pulsing energy orb
      const pulse = 1 + Math.sin(ts / 190) * 0.16;
      const fx = food.x * SNAKE_CELL + SNAKE_CELL / 2;
      const fy = food.y * SNAKE_CELL + SNAKE_CELL / 2;
      ctx.save();
      ctx.shadowColor = "rgba(251, 191, 36, 0.8)";
      ctx.shadowBlur = 14;
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(fx, fy, (SNAKE_CELL / 2 - 3) * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Glowing rounded snake segments with head eyes
      snake.forEach((seg, i) => {
        const sx = seg.x * SNAKE_CELL + 2;
        const sy = seg.y * SNAKE_CELL + 2;
        const sw = SNAKE_CELL - 4;
        ctx.save();
        if (i === 0) {
          ctx.shadowColor = "rgba(34, 211, 238, 0.75)";
          ctx.shadowBlur = 10;
          ctx.fillStyle = "#22d3ee";
        } else {
          const alpha = Math.max(0.45, 1 - i * 0.035);
          ctx.fillStyle = `rgba(16, 185, 129, ${alpha})`;
        }
        ctx.beginPath();
        ctx.roundRect(sx, sy, sw, sw, i === 0 ? 6 : 4);
        ctx.fill();
        if (i === 0) {
          ctx.fillStyle = "#060d1a";
          ctx.beginPath();
          ctx.arc(sx + sw * 0.35, sy + sw * 0.38, 1.8, 0, Math.PI * 2);
          ctx.arc(sx + sw * 0.68, sy + sw * 0.38, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      });

      // Eat & crash sparks
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        p.x += p.vx;
        p.y += p.vy;
        p.life -= 0.045;
        if (p.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1.2, 3.6 * p.life), 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Floating +1 popups
      for (let i = pops.length - 1; i >= 0; i--) {
        const pop = pops[i];
        pop.y -= 1.0;
        pop.life -= 0.03;
        if (pop.life <= 0) {
          pops.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = pop.life;
        ctx.fillStyle = "#fde047";
        ctx.font = "bold 14px monospace";
        ctx.textAlign = "center";
        ctx.fillText(pop.text, pop.x, pop.y);
        ctx.globalAlpha = 1;
      }

      if (statusRef.current === "ready") {
        ctx.fillStyle = "rgba(2, 6, 23, 0.72)";
        ctx.fillRect(24, size - 78, size - 48, 48);
        ctx.strokeStyle = "rgba(34, 211, 238, 0.45)";
        ctx.lineWidth = 1;
        ctx.strokeRect(24, size - 78, size - 48, 48);
        ctx.fillStyle = "#e2e8f0";
        ctx.font = "600 13px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("Bấm mũi tên / WASD hoặc nút để chạy!", size / 2, size - 50);
      }
      ctx.restore();
    };

    let rafId = 0;
    const renderLoop = (ts: number) => {
      draw(ts);
      rafId = window.requestAnimationFrame(renderLoop);
    };
    rafId = window.requestAnimationFrame(renderLoop);

    const timer = window.setInterval(() => {
      if (statusRef.current !== "playing") return;

      if (queueRef.current.length > 0) {
        dirRef.current = queueRef.current.shift()!;
      }

      const head: GridPoint = {
        x: snake[0].x + dirRef.current.x,
        y: snake[0].y + dirRef.current.y,
      };
      const willEat = head.x === food.x && head.y === food.y;
      const bodyToCheck = willEat ? snake : snake.slice(0, -1);

      if (
        head.x < 0 ||
        head.y < 0 ||
        head.x >= SNAKE_GRID ||
        head.y >= SNAKE_GRID ||
        bodyToCheck.some((p) => p.x === head.x && p.y === head.y)
      ) {
        statusRef.current = "lost";
        shake = 11;
        playExplosion();
        const cx = snake[0].x * SNAKE_CELL + SNAKE_CELL / 2;
        const cy = snake[0].y * SNAKE_CELL + SNAKE_CELL / 2;
        for (let k = 0; k < 16; k++) {
          const ang = (Math.PI * 2 * k) / 16;
          const spd = 1.6 + Math.random() * 3.0;
          sparks.push({
            x: cx,
            y: cy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            color: k % 2 === 0 ? "#fb7185" : "#22d3ee",
            life: 1,
          });
        }
        window.clearInterval(timer);
        setStatus("lost");
        return;
      }

      snake.unshift(head);
      if (willEat) {
        score += 1;
        const ex = head.x * SNAKE_CELL + SNAKE_CELL / 2;
        const ey = head.y * SNAKE_CELL + SNAKE_CELL / 2;
        for (let k = 0; k < 12; k++) {
          const ang = (Math.PI * 2 * k) / 12;
          const spd = 1.5 + Math.random() * 2.4;
          sparks.push({
            x: ex,
            y: ey,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            color: k % 2 === 0 ? "#fbbf24" : "#34d399",
            life: 1,
          });
        }
        pops.push({ x: ex, y: ey - 8, text: "+1", life: 1 });
        onScoreRef.current(score);
        playComboChime(score);
        if (score >= SNAKE_GOAL) {
          statusRef.current = "won";
          window.clearInterval(timer);
          setStatus("won");
          onWinRef.current();
        } else {
          food = randomFreeFood(snake);
        }
      } else {
        snake.pop();
      }
    }, 140);

    return () => {
      window.clearInterval(timer);
      window.cancelAnimationFrame(rafId);
    };
  }, [runId]);

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="overflow-hidden rounded-2xl border border-cyan-400/30 bg-slate-950 p-2 shadow-lg shadow-cyan-950/50">
        <canvas
          ref={canvasRef}
          width={SNAKE_GRID * SNAKE_CELL}
          height={SNAKE_GRID * SNAKE_CELL}
          className="block max-w-full rounded-xl"
        />
      </div>

      {/* Touch & mouse D-pad */}
      <div className="grid grid-cols-3 gap-1.5">
        <div />
        <button
          type="button"
          onClick={() => setDirection("up")}
          aria-label="Lên"
          className="flex h-10 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-white hover:bg-emerald-500/20 cursor-pointer"
        >
          <ArrowUp className="h-4 w-4" />
        </button>
        <div />
        <button
          type="button"
          onClick={() => setDirection("left")}
          aria-label="Trái"
          className="flex h-10 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-white hover:bg-emerald-500/20 cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setDirection("down")}
          aria-label="Xuống"
          className="flex h-10 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-white hover:bg-emerald-500/20 cursor-pointer"
        >
          <ArrowDown className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setDirection("right")}
          aria-label="Phải"
          className="flex h-10 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-white hover:bg-emerald-500/20 cursor-pointer"
        >
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      <div className="flex items-center gap-3">
        {status === "lost" && (
          <span className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-1.5 text-xs font-semibold text-rose-200">
            Va chạm! Thử lại nhé.
          </span>
        )}
        <Button size="sm" variant="secondary" onClick={restart}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Memory Match Puzzle                                                     */
/* -------------------------------------------------------------------------- */
const MEMORY_ICONS = ["🎮", "🖥️", "⚡", "🎧", "🏆", "💎"];

function shuffledMemoryDeck(): string[] {
  const deck = [...MEMORY_ICONS, ...MEMORY_ICONS];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function MemoryPuzzleGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const [deck, setDeck] = useState<string[]>(shuffledMemoryDeck);
  const [flipped, setFlipped] = useState<number[]>([]);
  const [matched, setMatched] = useState<number[]>([]);
  const [moves, setMoves] = useState(0);
  const [locked, setLocked] = useState(false);
  const [mismatchPair, setMismatchPair] = useState<number[]>([]);

  const restart = useCallback(() => {
    setDeck(shuffledMemoryDeck());
    setFlipped([]);
    setMatched([]);
    setMoves(0);
    setLocked(false);
    setMismatchPair([]);
    onScore(0);
  }, [onScore]);

  function handleFlip(index: number) {
    if (locked || flipped.includes(index) || matched.includes(index)) return;
    playTileFlip();
    const nextFlipped = [...flipped, index];
    setFlipped(nextFlipped);

    if (nextFlipped.length === 2) {
      const [first, second] = nextFlipped;
      const nextMoves = moves + 1;
      setMoves(nextMoves);
      if (deck[first] === deck[second]) {
        const nextMatched = [...matched, first, second];
        setMatched(nextMatched);
        setFlipped([]);
        const pairCount = nextMatched.length / 2;
        onScore(pairCount);
        playComboChime(pairCount);
        if (pairCount === MEMORY_ICONS.length) {
          onWin();
        }
      } else {
        setLocked(true);
        setMismatchPair([first, second]);
        playErrorBuzz();
        window.setTimeout(() => {
          setFlipped([]);
          setMismatchPair([]);
          setLocked(false);
        }, 620);
      }
    }
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="grid w-full max-w-[320px] grid-cols-4 gap-2.5">
        {deck.map((emoji, idx) => {
          const isMatched = matched.includes(idx);
          const isOpen = isMatched || flipped.includes(idx);
          const isMismatch = mismatchPair.includes(idx);
          return (
            <motion.button
              key={idx}
              type="button"
              onClick={() => handleFlip(idx)}
              animate={{
                rotateY: isOpen ? 0 : 180,
                scale: isMatched ? [1, 1.12, 0.96] : 1,
              }}
              transition={{ duration: 0.28, ease: "easeOut" }}
              aria-label={`Thẻ ${idx + 1}`}
              className={cn(
                "flex aspect-square items-center justify-center rounded-xl border text-2xl transition-colors duration-150 cursor-pointer",
                isMismatch && "ch-animate-shake border-rose-400/70 bg-rose-500/20",
                !isMismatch && isMatched
                  ? "border-emerald-400/60 bg-emerald-500/20 shadow-[0_0_16px_-4px_rgba(16,185,129,0.65)]"
                  : !isMismatch && isOpen
                    ? "border-cyan-400/65 bg-cyan-500/20"
                    : !isMismatch &&
                      "border-white/12 bg-slate-900/80 hover:border-cyan-400/40 hover:bg-slate-800/90",
              )}
            >
              {isOpen ? emoji : <Gamepad2 className="h-5 w-5 text-slate-600" />}
            </motion.button>
          );
        })}
      </div>

      <div className="flex items-center gap-3 text-xs text-slate-400">
        <span>
          Đã ghép:{" "}
          <strong className="font-mono text-emerald-300">
            {matched.length / 2}/{MEMORY_ICONS.length}
          </strong>
        </span>
        <span>•</span>
        <span>
          Số lượt: <strong className="font-mono text-white">{moves}</strong>
        </span>
        <Button size="sm" variant="secondary" onClick={restart}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Modal Shell + Server-Authoritative Reward Claim                            */
/* -------------------------------------------------------------------------- */
export function CustomerMiniGameModal({
  code,
  spinsLeft,
  previewMode,
  onClose,
}: {
  code: MiniGameCode | null;
  spinsLeft: number;
  previewMode?: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [score, setScore] = useState(0);
  const [won, setWon] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const handleWin = useCallback(() => {
    setWon(true);
    playVictoryFanfare();
  }, []);

  useEffect(() => {
    setScore(0);
    setWon(false);
    setClaimed(false);
  }, [code]);

  useEffect(() => {
    if (!code) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [code, onClose]);

  const claimMutation = useMutation({
    mutationFn: () => api.portal.spin(),
    onSuccess: (res) => {
      setClaimed(true);
      playCustomerChime();
      toast.success(
        res.coins > 0
          ? `Chúc mừng! Máy chủ thưởng +${res.coins} xu vào Ví Xu Game 🎉`
          : "Chúc bạn may mắn lần sau!",
      );
      void qc.invalidateQueries({ queryKey: ["portal", "game"] });
      void qc.invalidateQueries({ queryKey: ["portal", "game-leaderboard"] });
      void qc.invalidateQueries({ queryKey: ["portal", "dashboard"] });
    },
    onError: (err) => {
      toast.error(err instanceof CyberHubApiError ? err.message : "Không thể nhận thưởng lúc này");
    },
  });

  if (!code) return null;
  const meta = PLAYABLE_MINI_GAMES[code];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={meta.name}
        className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-white/15 bg-slate-900 shadow-2xl"
      >
        <div className={cn("flex items-center justify-between gap-3 border-b border-white/10 bg-gradient-to-r p-5", meta.accentClass)}>
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/15 bg-slate-950/60 text-2xl">
              {meta.icon}
            </div>
            <div>
              <h2 className="font-display text-xl font-bold text-white">{meta.name}</h2>
              <p className="mt-0.5 text-sm leading-snug text-slate-200">{meta.help}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng mini-game"
            className="rounded-xl p-2 text-slate-300 transition hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-slate-950/60 px-4 py-3 text-sm">
            <span className="font-mono font-bold text-cyan-300">
              {code === "memory"
                ? `Đã ghép: ${score}/6`
                : code === "mines"
                  ? `An toàn: ${score}/8`
                  : code === "flappy"
                    ? `Cổng vượt: ${score}/8`
                    : code === "aim"
                      ? `Trúng: ${score}/25`
                      : `Điểm: ${score}`}
            </span>
            <span className="font-semibold text-slate-200">{meta.goalLabel}</span>
            <span className="font-mono font-semibold text-amber-300">Lượt thưởng: {spinsLeft}</span>
          </div>

          <Suspense
            fallback={
              <div className="flex min-h-[260px] items-center justify-center rounded-2xl border border-white/10 bg-slate-950/60 text-sm text-slate-300">
                Đang tải trò chơi...
              </div>
            }
          >
            {code === "suika" && <SuikaMergeGame onScore={setScore} onWin={handleWin} />}
            {code === "aim" && <AimLabProGame onScore={setScore} onWin={handleWin} />}
            {code === "wordle" && <CyberWordleGame onScore={setScore} onWin={handleWin} />}
            {code === "flappy" && <FlappyCyberGame onScore={setScore} onWin={handleWin} />}
            {code === "mines" && <NeonMinesGame onScore={setScore} onWin={handleWin} />}
            {code === "2048" && <Cyber2048Game onScore={setScore} onWin={handleWin} />}
            {code === "snake" && <SnakeArenaGame onScore={setScore} onWin={handleWin} />}
            {code === "memory" && <MemoryPuzzleGame onScore={setScore} onWin={handleWin} />}
            {code === "bubble" && <BubbleBlastGame onScore={setScore} onWin={handleWin} />}
            {code === "candy" && <CandyMatchGame onScore={setScore} onWin={handleWin} />}
          </Suspense>

          {won && (
            <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/12 p-5 text-center">
              <div className="flex items-center justify-center gap-2 font-display text-base font-bold text-emerald-200">
                <Trophy className="h-5 w-5 shrink-0 text-amber-300" />
                <span>Hoàn thành thử thách! Bạn đã mở khóa lượt rút thưởng máy chủ.</span>
              </div>
              <p className="mt-1.5 text-sm text-slate-200">
                Xu do máy chủ bốc thăm CSPRNG chống gian lận theo giới hạn lượt trong ngày.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {!claimed && !previewMode && spinsLeft > 0 ? (
                  <Button
                    variant="primary"
                    disabled={claimMutation.isPending}
                    onClick={() => claimMutation.mutate()}
                  >
                    <Coins className="h-4 w-4" />
                    {claimMutation.isPending ? "Đang bốc thưởng..." : "Nhận thưởng từ máy chủ"}
                  </Button>
                ) : claimed ? (
                  <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 px-4 py-2 text-sm font-semibold text-emerald-200">
                    <Sparkles className="h-4 w-4" />
                    Đã nhận thưởng lượt này!
                  </span>
                ) : previewMode ? (
                  <span className="text-sm text-amber-200">
                    Chế độ xem thử giao diện — đăng nhập tài khoản hội viên để nhận xu thật.
                  </span>
                ) : (
                  <span className="text-sm text-amber-200">
                    Hết lượt nhận thưởng hôm nay — xem Quảng cáo nhận thưởng để nhận thêm lượt!
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

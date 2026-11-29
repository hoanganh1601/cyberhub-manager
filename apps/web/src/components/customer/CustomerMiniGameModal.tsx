import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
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
import { AimLabProGame } from "@/components/customer/games/AimLabProGame";
import { CyberWordleGame } from "@/components/customer/games/CyberWordleGame";
import { FlappyCyberGame } from "@/components/customer/games/FlappyCyberGame";
import { NeonMinesGame } from "@/components/customer/games/NeonMinesGame";
import { SuikaMergeGame } from "@/components/customer/games/SuikaMergeGame";
import { Button } from "@/components/ui";
import { api, CyberHubApiError } from "@/lib/api";
import { playCustomerChime } from "@/lib/sound";
import { cn } from "@/lib/utils";

export type MiniGameCode =
  | "2048"
  | "snake"
  | "memory"
  | "suika"
  | "aim"
  | "wordle"
  | "flappy"
  | "mines";

interface MiniGameMeta {
  code: MiniGameCode;
  name: string;
  icon: string;
  help: string;
  goalLabel: string;
  accentClass: string;
  badge?: string;
}

export const PLAYABLE_MINI_GAMES: Record<MiniGameCode, MiniGameMeta> = {
  suika: {
    code: "suika",
    name: "Suika Merge",
    icon: "🍉",
    help: "Di chuyển chuột/chạm để thả trái cây giống nhau ghép lên cấp lớn hơn. Đạt 200 điểm để mở thưởng!",
    goalLabel: "Mục tiêu: 200 điểm",
    accentClass: "from-rose-500/20 to-emerald-500/20 border-rose-400/35",
    badge: "HOT",
  },
  aim: {
    code: "aim",
    name: "Aim Lab Pro",
    icon: "🎯",
    help: "Luyện phản xạ Gridshot chuẩn Esports: bắn trúng 25 mục tiêu neon trong 25 giây!",
    goalLabel: "Mục tiêu: 25 mục tiêu / 25s",
    accentClass: "from-cyan-500/20 to-fuchsia-500/20 border-cyan-400/35",
    badge: "ESPORTS",
  },
  wordle: {
    code: "wordle",
    name: "Cyber Wordle",
    icon: "🔤",
    help: "Đoán từ tiếng Anh 5 chữ cái chủ đề Gaming/Tech trong tối đa 6 lượt theo gợi ý màu.",
    goalLabel: "Mục tiêu: Giải trong 6 lượt",
    accentClass: "from-indigo-500/20 to-emerald-500/20 border-indigo-400/35",
    badge: "TREND",
  },
  flappy: {
    code: "flappy",
    name: "Flappy Cyber",
    icon: "🚀",
    help: "Chạm màn hình hoặc nhấn Space/↑ điều khiển Drone Neon lách qua 8 cổng laser!",
    goalLabel: "Mục tiêu: 8 cổng laser",
    accentClass: "from-sky-500/20 to-fuchsia-500/20 border-sky-400/35",
    badge: "ARCADE",
  },
  mines: {
    code: "mines",
    name: "Neon Mines",
    icon: "💎",
    help: "Lật mở 8 ô kim cương an toàn trong két sắt 5×5 (tránh 4 quả mìn plasma) để mở thưởng!",
    goalLabel: "Mục tiêu: 8 ô an toàn",
    accentClass: "from-emerald-500/20 to-amber-500/20 border-emerald-400/35",
    badge: "TREND",
  },
  "2048": {
    code: "2048",
    name: "Cyber 2048",
    icon: "🔢",
    help: "Dùng phím mũi tên / WASD hoặc vuốt để ghép ô. Đạt ô 128 để mở khóa thưởng.",
    goalLabel: "Mục tiêu: Ô 128",
    accentClass: "from-violet-500/20 to-cyan-500/20 border-violet-400/35",
  },
  snake: {
    code: "snake",
    name: "Snake Arena",
    icon: "🐍",
    help: "Điều khiển rắn bằng phím mũi tên / WASD hoặc nút bên dưới ăn 5 mục tiêu.",
    goalLabel: "Mục tiêu: 5 điểm",
    accentClass: "from-emerald-500/20 to-teal-500/20 border-emerald-400/35",
  },
  memory: {
    code: "memory",
    name: "Puzzle ký ức",
    icon: "🧩",
    help: "Lật và ghép đủ 6 cặp biểu tượng CyberHub trong số lượt ít nhất.",
    goalLabel: "Mục tiêu: 6/6 cặp",
    accentClass: "from-amber-500/20 to-orange-500/20 border-amber-400/35",
  },
};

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
          setScore((s) => {
            const updated = s + gainedTotal;
            onScore(updated);
            return updated;
          });
        }
        if (!won && spawned.some((v) => v >= 128)) {
          setWon(true);
          onWin();
        }
        if (!canMove2048(spawned)) {
          setOver(true);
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
            key={idx}
            className={cn(
              "flex aspect-square items-center justify-center rounded-xl border font-mono text-xl font-extrabold tabular-nums transition-all duration-100",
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

    const draw = () => {
      const size = SNAKE_GRID * SNAKE_CELL;
      ctx.fillStyle = "#060d1a";
      ctx.fillRect(0, 0, size, size);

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

      // Target energy orb
      ctx.save();
      ctx.shadowColor = "rgba(251, 191, 36, 0.65)";
      ctx.shadowBlur = 10;
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(
        food.x * SNAKE_CELL + SNAKE_CELL / 2,
        food.y * SNAKE_CELL + SNAKE_CELL / 2,
        SNAKE_CELL / 2 - 3,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.restore();

      // Snake segments
      snake.forEach((seg, i) => {
        ctx.fillStyle = i === 0 ? "#22d3ee" : "#10b981";
        ctx.fillRect(
          seg.x * SNAKE_CELL + 2,
          seg.y * SNAKE_CELL + 2,
          SNAKE_CELL - 4,
          SNAKE_CELL - 4,
        );
      });

      if (statusRef.current === "ready") {
        ctx.fillStyle = "rgba(2, 6, 23, 0.68)";
        ctx.fillRect(24, size - 78, size - 48, 48);
        ctx.strokeStyle = "rgba(34, 211, 238, 0.4)";
        ctx.lineWidth = 1;
        ctx.strokeRect(24, size - 78, size - 48, 48);
        ctx.fillStyle = "#e2e8f0";
        ctx.font = "600 13px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("Bấm mũi tên / WASD hoặc nút để chạy!", size / 2, size - 50);
      }
    };

    draw();
    const timer = window.setInterval(() => {
      if (statusRef.current !== "playing") {
        draw();
        return;
      }

      if (queueRef.current.length > 0) {
        dirRef.current = queueRef.current.shift()!;
      }

      const head: GridPoint = {
        x: snake[0].x + dirRef.current.x,
        y: snake[0].y + dirRef.current.y,
      };
      const willEat = head.x === food.x && head.y === food.y;
      // Exclude tail cell from self-collision check when snake is not growing this tick
      const bodyToCheck = willEat ? snake : snake.slice(0, -1);

      if (
        head.x < 0 ||
        head.y < 0 ||
        head.x >= SNAKE_GRID ||
        head.y >= SNAKE_GRID ||
        bodyToCheck.some((p) => p.x === head.x && p.y === head.y)
      ) {
        statusRef.current = "lost";
        window.clearInterval(timer);
        setStatus("lost");
        draw();
        return;
      }

      snake.unshift(head);
      if (willEat) {
        score += 1;
        onScoreRef.current(score);
        playCustomerChime();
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
      draw();
    }, 140);

    return () => window.clearInterval(timer);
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

  const restart = useCallback(() => {
    setDeck(shuffledMemoryDeck());
    setFlipped([]);
    setMatched([]);
    setMoves(0);
    setLocked(false);
    onScore(0);
  }, [onScore]);

  function handleFlip(index: number) {
    if (locked || flipped.includes(index) || matched.includes(index)) return;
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
        playCustomerChime();
        if (pairCount === MEMORY_ICONS.length) {
          onWin();
        }
      } else {
        setLocked(true);
        window.setTimeout(() => {
          setFlipped([]);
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
          return (
            <button
              key={idx}
              type="button"
              onClick={() => handleFlip(idx)}
              aria-label={`Thẻ ${idx + 1}`}
              className={cn(
                "flex aspect-square items-center justify-center rounded-xl border text-2xl transition-all duration-150 cursor-pointer",
                isMatched
                  ? "border-emerald-400/50 bg-emerald-500/20 scale-95"
                  : isOpen
                    ? "border-cyan-400/60 bg-cyan-500/20"
                    : "border-white/12 bg-slate-900/80 hover:border-cyan-400/40 hover:bg-slate-800/90",
              )}
            >
              {isOpen ? emoji : <Gamepad2 className="h-5 w-5 text-slate-600" />}
            </button>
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
  const handleWin = useCallback(() => setWon(true), []);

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

          {code === "suika" && <SuikaMergeGame onScore={setScore} onWin={handleWin} />}
          {code === "aim" && <AimLabProGame onScore={setScore} onWin={handleWin} />}
          {code === "wordle" && <CyberWordleGame onScore={setScore} onWin={handleWin} />}
          {code === "flappy" && <FlappyCyberGame onScore={setScore} onWin={handleWin} />}
          {code === "mines" && <NeonMinesGame onScore={setScore} onWin={handleWin} />}
          {code === "2048" && <Cyber2048Game onScore={setScore} onWin={handleWin} />}
          {code === "snake" && <SnakeArenaGame onScore={setScore} onWin={handleWin} />}
          {code === "memory" && <MemoryPuzzleGame onScore={setScore} onWin={handleWin} />}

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

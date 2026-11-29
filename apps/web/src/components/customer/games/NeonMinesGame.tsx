import { useCallback, useState } from "react";
import { Bomb, Gem, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui";
import { playCustomerChime } from "@/lib/sound";
import { cn } from "@/lib/utils";

const GRID_SIZE = 25; // 5x5
const MINE_COUNT = 4;
const GOAL_SAFE = 8;
const MULTIPLIERS = [1.0, 1.2, 1.45, 1.8, 2.25, 2.8, 3.5, 4.4, 5.6, 7.2, 9.5];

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

  const reset = useCallback(() => {
    setMines(generateMines());
    setRevealed(new Set());
    setExplodedAt(null);
    setWon(false);
    onScore(0);
  }, [onScore]);

  function openTile(idx: number) {
    if (explodedAt !== null || revealed.has(idx)) return;
    if (mines.has(idx)) {
      setExplodedAt(idx);
      return;
    }
    const next = new Set(revealed);
    next.add(idx);
    setRevealed(next);
    const safeCount = next.size;
    onScore(safeCount);
    playCustomerChime();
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
      <div className="grid w-full max-w-[330px] grid-cols-5 gap-2 select-none">
        {Array.from({ length: GRID_SIZE }, (_, idx) => {
          const isMine = mines.has(idx);
          const isOpen = revealed.has(idx);
          const showMine = explodedAt !== null && isMine;
          const isHitMine = explodedAt === idx;
          return (
            <button
              key={idx}
              type="button"
              disabled={explodedAt !== null || isOpen}
              onClick={() => openTile(idx)}
              aria-label={`Ô két ${idx + 1}`}
              className={cn(
                "flex aspect-square items-center justify-center rounded-xl border text-lg transition-all duration-150 cursor-pointer",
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
                <Gem className="h-5 w-5" />
              ) : showMine ? (
                <Bomb className="h-5 w-5" />
              ) : (
                <span className="h-2 w-2 rounded-full bg-white/15" />
              )}
            </button>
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

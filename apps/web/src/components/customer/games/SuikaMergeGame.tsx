import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui";
import { playBubblePop, playTileFlip } from "@/lib/sound";

interface FruitTier {
  label: string;
  emoji: string;
  radius: number;
  color: string;
  glow: string;
  points: number;
}

const FRUITS: FruitTier[] = [
  { label: "Cherry", emoji: "🍒", radius: 14, color: "#f43f5e", glow: "rgba(244,63,94,0.45)", points: 4 },
  { label: "Dâu", emoji: "🍓", radius: 19, color: "#fb7185", glow: "rgba(251,113,133,0.45)", points: 8 },
  { label: "Nho", emoji: "🍇", radius: 24, color: "#a855f7", glow: "rgba(168,85,247,0.45)", points: 14 },
  { label: "Cam", emoji: "🍊", radius: 29, color: "#f97316", glow: "rgba(249,115,22,0.45)", points: 22 },
  { label: "Chanh", emoji: "🍋", radius: 34, color: "#eab308", glow: "rgba(234,179,8,0.45)", points: 34 },
  { label: "Táo", emoji: "🍏", radius: 40, color: "#22c55e", glow: "rgba(34,197,94,0.45)", points: 50 },
  { label: "Đào", emoji: "🍑", radius: 46, color: "#f472b6", glow: "rgba(244,114,182,0.45)", points: 75 },
  { label: "Dưa hấu", emoji: "🍉", radius: 54, color: "#10b981", glow: "rgba(16,185,129,0.5)", points: 120 },
];

interface Ball {
  id: number;
  tier: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  bornAt: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
}

interface MergeRing {
  x: number;
  y: number;
  r: number;
  maxR: number;
  color: string;
  life: number;
}

interface ScorePop {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

const WIDTH = 340;
const HEIGHT = 370;
const DANGER_Y = 58;
const GOAL_SCORE = 200;

function pickSpawnTier(): number {
  const r = Math.random();
  if (r < 0.42) return 0;
  if (r < 0.74) return 1;
  if (r < 0.92) return 2;
  return 3;
}

export function SuikaMergeGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ballsRef = useRef<Ball[]>([]);
  const sparksRef = useRef<Spark[]>([]);
  const ringsRef = useRef<MergeRing[]>([]);
  const popsRef = useRef<ScorePop[]>([]);
  const nextIdRef = useRef(1);
  const aimXRef = useRef(WIDTH / 2);
  const curTierRef = useRef(pickSpawnTier());
  const nextTierRef = useRef(pickSpawnTier());
  const lastDropRef = useRef(0);
  const scoreRef = useRef(0);
  const wonRef = useRef(false);
  const overRef = useRef(false);
  const onScoreRef = useRef(onScore);
  const onWinRef = useRef(onWin);
  onScoreRef.current = onScore;
  onWinRef.current = onWin;

  const [nextTier, setNextTier] = useState(nextTierRef.current);
  const [over, setOver] = useState(false);

  const reset = useCallback(() => {
    ballsRef.current = [];
    sparksRef.current = [];
    ringsRef.current = [];
    popsRef.current = [];
    scoreRef.current = 0;
    wonRef.current = false;
    overRef.current = false;
    curTierRef.current = pickSpawnTier();
    nextTierRef.current = pickSpawnTier();
    aimXRef.current = WIDTH / 2;
    setNextTier(nextTierRef.current);
    setOver(false);
    onScoreRef.current(0);
  }, []);

  const dropFruit = useCallback(() => {
    if (overRef.current) return;
    const now = performance.now();
    if (now - lastDropRef.current < 320) return;
    lastDropRef.current = now;

    const tier = curTierRef.current;
    const f = FRUITS[tier];
    const x = Math.max(f.radius + 6, Math.min(WIDTH - f.radius - 6, aimXRef.current));
    ballsRef.current.push({
      id: nextIdRef.current++,
      tier,
      x,
      y: 34,
      vx: (Math.random() - 0.5) * 0.4,
      vy: 0.6,
      r: f.radius,
      bornAt: now,
    });
    playTileFlip();
    curTierRef.current = nextTierRef.current;
    nextTierRef.current = pickSpawnTier();
    setNextTier(nextTierRef.current);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") {
        e.preventDefault();
        aimXRef.current = Math.max(24, aimXRef.current - 18);
      } else if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") {
        e.preventDefault();
        aimXRef.current = Math.min(WIDTH - 24, aimXRef.current + 18);
      } else if (e.key === " " || e.key === "Enter" || e.key === "ArrowDown") {
        e.preventDefault();
        dropFruit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dropFruit]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;

    const tick = () => {
      const balls = ballsRef.current;
      const sparks = sparksRef.current;
      const now = performance.now();

      if (!overRef.current) {
        // Gravity & integration
        for (const b of balls) {
          b.vy += 0.36;
          b.vx *= 0.992;
          b.vy *= 0.996;
          b.x += b.vx;
          b.y += b.vy;

          if (b.x - b.r < 4) {
            b.x = 4 + b.r;
            b.vx = Math.abs(b.vx) * 0.35;
          } else if (b.x + b.r > WIDTH - 4) {
            b.x = WIDTH - 4 - b.r;
            b.vx = -Math.abs(b.vx) * 0.35;
          }
          if (b.y + b.r > HEIGHT - 4) {
            b.y = HEIGHT - 4 - b.r;
            b.vy = -Math.abs(b.vy) * 0.22;
            b.vx *= 0.9;
          }
        }

        // Pairwise collision & merge
        const mergedIds = new Set<number>();
        const spawned: Ball[] = [];

        for (let iter = 0; iter < 4; iter++) {
          for (let i = 0; i < balls.length; i++) {
            const a = balls[i];
            if (mergedIds.has(a.id)) continue;
            for (let j = i + 1; j < balls.length; j++) {
              const b = balls[j];
              if (mergedIds.has(b.id)) continue;
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const distSq = dx * dx + dy * dy;
              const minDist = a.r + b.r;
              if (distSq < minDist * minDist) {
                if (iter === 0 && a.tier === b.tier && a.tier < FRUITS.length - 1) {
                  mergedIds.add(a.id);
                  mergedIds.add(b.id);
                  const nextT = a.tier + 1;
                  const meta = FRUITS[nextT];
                  const mx = Math.max(meta.radius + 4, Math.min(WIDTH - meta.radius - 4, (a.x + b.x) / 2));
                  const my = Math.min(HEIGHT - meta.radius - 4, (a.y + b.y) / 2);
                  spawned.push({
                    id: nextIdRef.current++,
                    tier: nextT,
                    x: mx,
                    y: my,
                    vx: (a.vx + b.vx) * 0.3,
                    vy: -1.6,
                    r: meta.radius,
                    bornAt: now,
                  });
                  for (let k = 0; k < 14; k++) {
                    const ang = (Math.PI * 2 * k) / 14;
                    const spd = 1.8 + Math.random() * 2.8;
                    sparks.push({
                      x: mx,
                      y: my,
                      vx: Math.cos(ang) * spd,
                      vy: Math.sin(ang) * spd,
                      color: meta.color,
                      life: 1,
                    });
                  }
                  ringsRef.current.push({
                    x: mx,
                    y: my,
                    r: meta.radius * 0.6,
                    maxR: meta.radius * 1.9,
                    color: meta.color,
                    life: 1,
                  });
                  popsRef.current.push({
                    x: mx,
                    y: my - meta.radius * 0.5,
                    text: `+${meta.points}`,
                    color: "#fde047",
                    life: 1,
                  });
                  scoreRef.current += meta.points;
                  onScoreRef.current(scoreRef.current);
                  playBubblePop(nextT + 2);
                  if (!wonRef.current && scoreRef.current >= GOAL_SCORE) {
                    wonRef.current = true;
                    onWinRef.current();
                  }
                  break;
                }
                const dist = Math.sqrt(distSq) || 0.001;
                const overlap = (minDist - dist) * 0.52;
                const nx = dx / dist;
                const ny = dy / dist;
                a.x -= nx * overlap;
                a.y -= ny * overlap;
                b.x += nx * overlap;
                b.y += ny * overlap;

                const rvx = b.vx - a.vx;
                const rvy = b.vy - a.vy;
                const velAlong = rvx * nx + rvy * ny;
                if (velAlong < 0) {
                  const impulse = -0.58 * velAlong;
                  a.vx -= impulse * nx;
                  a.vy -= impulse * ny;
                  b.vx += impulse * nx;
                  b.vy += impulse * ny;
                }
              }
            }
          }
        }

        if (mergedIds.size > 0) {
          ballsRef.current = balls.filter((b) => !mergedIds.has(b.id)).concat(spawned);
        }

        // Danger overflow check (only settled balls older than 1.4s)
        for (const b of ballsRef.current) {
          if (now - b.bornAt > 1400 && b.y - b.r < DANGER_Y && Math.abs(b.vy) < 0.7) {
            overRef.current = true;
            setOver(true);
            break;
          }
        }
      }

      // Render frame
      ctx.fillStyle = "#071020";
      ctx.fillRect(0, 0, WIDTH, HEIGHT);

      // Subtle background grid
      ctx.strokeStyle = "rgba(34,211,238,0.05)";
      ctx.lineWidth = 1;
      for (let x = 20; x < WIDTH; x += 28) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, HEIGHT);
        ctx.stroke();
      }

      // Danger line
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = "rgba(244,63,94,0.45)";
      ctx.beginPath();
      ctx.moveTo(6, DANGER_Y);
      ctx.lineTo(WIDTH - 6, DANGER_Y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Aim drop guide & current fruit preview
      if (!overRef.current) {
        const cur = FRUITS[curTierRef.current];
        const ax = Math.max(cur.radius + 6, Math.min(WIDTH - cur.radius - 6, aimXRef.current));
        ctx.strokeStyle = "rgba(34,211,238,0.22)";
        ctx.beginPath();
        ctx.moveTo(ax, 34);
        ctx.lineTo(ax, HEIGHT - 6);
        ctx.stroke();

        ctx.fillStyle = cur.color;
        ctx.beginPath();
        ctx.arc(ax, 30, cur.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = `${Math.max(14, Math.round(cur.radius * 1.15))}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(cur.emoji, ax, 31);
      }

      // Balls (with elastic pop-in scale on freshly merged fruit)
      for (const b of ballsRef.current) {
        const f = FRUITS[b.tier];
        const age = now - b.bornAt;
        const popScale = age < 190 ? 0.72 + Math.sin((age / 190) * Math.PI * 0.7) * 0.36 : 1;
        const drawR = b.r * popScale;
        ctx.save();
        ctx.shadowColor = f.glow;
        ctx.shadowBlur = 12;
        ctx.fillStyle = f.color;
        ctx.beginPath();
        ctx.arc(b.x, b.y, drawR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.strokeStyle = "rgba(255,255,255,0.35)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(b.x, b.y, Math.max(2, drawR - 1), 0, Math.PI * 2);
        ctx.stroke();

        ctx.font = `${Math.max(14, Math.round(drawR * 1.12))}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(f.emoji, b.x, b.y + 1);
      }

      // Expanding merge shockwave rings
      for (let i = ringsRef.current.length - 1; i >= 0; i--) {
        const rg = ringsRef.current[i];
        rg.r += (rg.maxR - rg.r) * 0.22;
        rg.life -= 0.06;
        if (rg.life <= 0) {
          ringsRef.current.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = rg.life * 0.85;
        ctx.strokeStyle = rg.color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Sparks
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.x += s.vx;
        s.y += s.vy;
        s.vy += 0.08;
        s.life -= 0.04;
        if (s.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = s.life;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 3.8 * s.life, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Floating +points popups
      for (let i = popsRef.current.length - 1; i >= 0; i--) {
        const p = popsRef.current[i];
        p.y -= 1.05;
        p.life -= 0.028;
        if (p.life <= 0) {
          popsRef.current.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.color;
        ctx.font = "bold 15px monospace";
        ctx.textAlign = "center";
        ctx.fillText(p.text, p.x, p.y);
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  function updateAimFromClientX(clientX: number) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const scale = WIDTH / rect.width;
    aimXRef.current = Math.max(18, Math.min(WIDTH - 18, (clientX - rect.left) * scale));
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex w-full max-w-[340px] items-center justify-between text-xs text-slate-300">
        <span className="flex items-center gap-1.5">
          Trái tiếp theo:{" "}
          <span className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-0.5 font-semibold text-white">
            {FRUITS[nextTier].emoji} {FRUITS[nextTier].label}
          </span>
        </span>
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>

      <canvas
        ref={canvasRef}
        width={WIDTH}
        height={HEIGHT}
        onPointerMove={(e) => updateAimFromClientX(e.clientX)}
        onPointerDown={(e) => {
          updateAimFromClientX(e.clientX);
          dropFruit();
        }}
        className="w-full max-w-[340px] cursor-crosshair rounded-2xl border border-cyan-400/30 shadow-lg touch-none select-none"
      />

      <div className="flex flex-wrap justify-center gap-1 text-xs text-slate-400">
        {FRUITS.map((f, i) => (
          <span key={f.label} className="rounded bg-white/[0.04] px-1.5 py-0.5">
            {f.emoji}
            {i < FRUITS.length - 1 ? "→" : ""}
          </span>
        ))}
      </div>

      {over && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-4 py-2 text-xs font-semibold text-rose-200">
          Tràn khay rồi! Bấm <strong>Chơi lại</strong> để ghép tiếp.
        </div>
      )}
    </div>
  );
}

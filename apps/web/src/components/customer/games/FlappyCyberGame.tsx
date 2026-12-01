import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui";
import { playComboChime, playExplosion, playTileFlip } from "@/lib/sound";

interface Gate {
  x: number;
  gapY: number;
  passed: boolean;
}

const WIDTH = 340;
const HEIGHT = 360;
const DRONE_X = 86;
const DRONE_R = 13;
const GATE_W = 48;
const GATE_GAP = 116;
const GOAL_GATES = 8;

export function FlappyCyberGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<"ready" | "playing" | "lost">("ready");
  const droneYRef = useRef(HEIGHT / 2);
  const droneVyRef = useRef(0);
  const gatesRef = useRef<Gate[]>([]);
  const trailRef = useRef<{ x: number; y: number; vx: number; vy: number; color: string; life: number }[]>([]);
  const popsRef = useRef<{ x: number; y: number; text: string; life: number }[]>([]);
  const shakeRef = useRef(0);
  const scoreRef = useRef(0);
  const wonRef = useRef(false);
  const onScoreRef = useRef(onScore);
  const onWinRef = useRef(onWin);
  onScoreRef.current = onScore;
  onWinRef.current = onWin;

  const [uiStatus, setUiStatus] = useState<"ready" | "playing" | "lost">("ready");

  const reset = useCallback(() => {
    stateRef.current = "ready";
    droneYRef.current = HEIGHT / 2;
    droneVyRef.current = 0;
    gatesRef.current = [];
    trailRef.current = [];
    popsRef.current = [];
    shakeRef.current = 0;
    scoreRef.current = 0;
    wonRef.current = false;
    setUiStatus("ready");
    onScoreRef.current(0);
  }, []);

  const flap = useCallback(() => {
    if (stateRef.current === "lost") {
      reset();
      return;
    }
    if (stateRef.current === "ready") {
      stateRef.current = "playing";
      setUiStatus("playing");
      gatesRef.current = [
        { x: WIDTH + 60, gapY: 110 + Math.random() * 140, passed: false },
        { x: WIDTH + 245, gapY: 110 + Math.random() * 140, passed: false },
      ];
    }
    droneVyRef.current = -6.2;
    playTileFlip();
    for (let i = 0; i < 5; i++) {
      trailRef.current.push({
        x: DRONE_X - 10,
        y: droneYRef.current + (Math.random() - 0.5) * 8,
        vx: -1.8 - Math.random() * 2.1,
        vy: 1.2 + Math.random() * 2.2,
        color: i % 2 === 0 ? "#38bdf8" : "#e879f9",
        life: 1,
      });
    }
  }, [reset]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "ArrowUp" || e.key === "w" || e.key === "W") {
        e.preventDefault();
        flap();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flap]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let lastTs = performance.now();
    let scrollX = 0;

    const frame = (ts: number) => {
      const dt = Math.min(2.2, (ts - lastTs) / 16.67);
      lastTs = ts;

      if (stateRef.current === "ready") {
        droneYRef.current = HEIGHT / 2 + Math.sin(ts / 260) * 8;
        scrollX = (scrollX + 0.8 * dt) % 28;
      } else if (stateRef.current === "playing") {
        scrollX = (scrollX + 2.4 * dt) % 28;
        droneVyRef.current += 0.34 * dt;
        droneYRef.current += droneVyRef.current * dt;

        const triggerCrash = () => {
          stateRef.current = "lost";
          setUiStatus("lost");
          shakeRef.current = 12;
          playExplosion();
          for (let k = 0; k < 18; k++) {
            const ang = (Math.PI * 2 * k) / 18;
            const spd = 2.0 + Math.random() * 3.8;
            trailRef.current.push({
              x: DRONE_X,
              y: droneYRef.current,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              color: k % 2 === 0 ? "#fb7185" : "#fbbf24",
              life: 1,
            });
          }
        };

        // Move & recycle laser gates
        for (const g of gatesRef.current) {
          g.x -= 2.4 * dt;
          if (!g.passed && g.x + GATE_W < DRONE_X) {
            g.passed = true;
            scoreRef.current += 1;
            onScoreRef.current(scoreRef.current);
            playComboChime(Math.min(4, scoreRef.current));
            popsRef.current.push({ x: DRONE_X + 16, y: droneYRef.current - 16, text: "+1", life: 1 });
            for (let k = 0; k < 8; k++) {
              const ang = (Math.PI * 2 * k) / 8;
              trailRef.current.push({
                x: DRONE_X,
                y: droneYRef.current,
                vx: Math.cos(ang) * 2.2,
                vy: Math.sin(ang) * 2.2,
                color: "#34d399",
                life: 0.9,
              });
            }
            if (!wonRef.current && scoreRef.current >= GOAL_GATES) {
              wonRef.current = true;
              onWinRef.current();
            }
          }
          // Collision check
          const inX = DRONE_X + DRONE_R - 2 > g.x && DRONE_X - DRONE_R + 2 < g.x + GATE_W;
          const hitTop = droneYRef.current - DRONE_R + 2 < g.gapY - GATE_GAP / 2;
          const hitBot = droneYRef.current + DRONE_R - 2 > g.gapY + GATE_GAP / 2;
          if (inX && (hitTop || hitBot)) {
            triggerCrash();
          }
        }

        if (gatesRef.current.length && gatesRef.current[0].x + GATE_W < -10) {
          const lastX = gatesRef.current[gatesRef.current.length - 1].x;
          gatesRef.current.shift();
          gatesRef.current.push({
            x: lastX + 185,
            gapY: 96 + Math.random() * (HEIGHT - 192),
            passed: false,
          });
        }

        if (droneYRef.current - DRONE_R < 0 || droneYRef.current + DRONE_R > HEIGHT) {
          triggerCrash();
        }
      }

      // Draw backdrop with subtle impact shake
      ctx.save();
      if (shakeRef.current > 0.2) {
        ctx.translate(
          (Math.random() - 0.5) * shakeRef.current,
          (Math.random() - 0.5) * shakeRef.current,
        );
        shakeRef.current *= 0.86;
      }
      ctx.fillStyle = "#060e1f";
      ctx.fillRect(-16, -16, WIDTH + 32, HEIGHT + 32);

      // Parallax cyber grid
      ctx.strokeStyle = "rgba(34,211,238,0.07)";
      ctx.lineWidth = 1;
      for (let x = -scrollX; x < WIDTH; x += 28) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, HEIGHT);
        ctx.stroke();
      }
      for (let y = 28; y < HEIGHT; y += 28) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(WIDTH, y);
        ctx.stroke();
      }

      // Laser gates
      for (const g of gatesRef.current) {
        const topH = Math.max(0, g.gapY - GATE_GAP / 2);
        const botY = g.gapY + GATE_GAP / 2;

        const grad = ctx.createLinearGradient(g.x, 0, g.x + GATE_W, 0);
        grad.addColorStop(0, "#6366f1");
        grad.addColorStop(0.5, "#e879f9");
        grad.addColorStop(1, "#6366f1");

        ctx.fillStyle = grad;
        ctx.fillRect(g.x, 0, GATE_W, topH);
        ctx.fillRect(g.x, botY, GATE_W, HEIGHT - botY);

        ctx.fillStyle = "#22d3ee";
        ctx.fillRect(g.x - 3, topH - 7, GATE_W + 6, 7);
        ctx.fillRect(g.x - 3, botY, GATE_W + 6, 7);
      }

      // Thruster & explosion particles
      for (let i = trailRef.current.length - 1; i >= 0; i--) {
        const t = trailRef.current[i];
        t.x += t.vx * dt;
        t.y += t.vy * dt;
        t.life -= 0.042 * dt;
        if (t.life <= 0) {
          trailRef.current.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = t.life;
        ctx.fillStyle = t.color;
        ctx.beginPath();
        ctx.arc(t.x, t.y, Math.max(1.5, 4.5 * t.life), 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Floating gate-clear +1 popups
      for (let i = popsRef.current.length - 1; i >= 0; i--) {
        const p = popsRef.current[i];
        p.y -= 1.1 * dt;
        p.life -= 0.03 * dt;
        if (p.life <= 0) {
          popsRef.current.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = p.life;
        ctx.fillStyle = "#34d399";
        ctx.font = "bold 16px monospace";
        ctx.textAlign = "center";
        ctx.fillText(p.text, p.x, p.y);
        ctx.globalAlpha = 1;
      }

      // Cyber Drone
      ctx.save();
      ctx.translate(DRONE_X, droneYRef.current);
      const tilt = Math.max(-0.45, Math.min(0.55, droneVyRef.current * 0.08));
      ctx.rotate(tilt);
      ctx.shadowColor = "rgba(34,211,238,0.85)";
      ctx.shadowBlur = 14;
      ctx.fillStyle = "#22d3ee";
      ctx.beginPath();
      ctx.arc(0, 0, DRONE_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.arc(4, -2, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(5, -2, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (stateRef.current === "ready") {
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        ctx.font = "bold 14px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("Chạm màn hình hoặc bấm SPACE để bay!", WIDTH / 2, HEIGHT / 2 + 56);
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  return (
    <div className="flex flex-col items-center gap-3">
      <canvas
        ref={canvasRef}
        width={WIDTH}
        height={HEIGHT}
        onPointerDown={(e) => {
          e.preventDefault();
          flap();
        }}
        className="w-full max-w-[340px] cursor-pointer rounded-2xl border border-cyan-400/30 shadow-lg touch-none select-none"
      />

      <div className="flex flex-wrap items-center justify-center gap-3 text-sm text-slate-300">
        <span>Chạm / Space / ↑ để tăng độ cao</span>
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" />
          Chơi lại
        </Button>
      </div>

      {uiStatus === "lost" && !wonRef.current && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-4 py-2.5 text-sm font-semibold text-rose-200">
          Va chạm cổng laser! Chạm màn hình hoặc bấm <strong>Chơi lại</strong> để bay tiếp.
        </div>
      )}
    </div>
  );
}

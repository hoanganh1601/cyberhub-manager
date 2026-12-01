/**
 * Zero-dependency Web Audio API chime synthesizer for Kitchen Display System (KDS)
 * and Customer Gaming Portal real-time SSE notifications.
 * Respects user mute preference stored in localStorage.
 */

const MUTE_KEY = "cyberhub_sound_muted";

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctor();
  }
  if (sharedCtx.state === "suspended") {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function isSoundMuted(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(MUTE_KEY) === "1";
}

export function setSoundMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  peakGain: number,
  type: OscillatorType = "sine",
) {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

/** Bright 3-note ascending kitchen service bell for incoming KDS orders. */
export function playKitchenBell(force = false): void {
  if (!force && isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playTone(ctx, 880, 0, 0.22, 0.16, "triangle"); // A5
    playTone(ctx, 1174.66, 0.12, 0.26, 0.18, "triangle"); // D6
    playTone(ctx, 1567.98, 0.25, 0.42, 0.16, "sine"); // G6
  } catch {
    // Ignore autoplay blocks prior to user gesture
  }
}

/** Soft neon chime for Customer Portal order status & reward updates. */
export function playCustomerChime(force = false): void {
  if (!force && isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playTone(ctx, 659.25, 0, 0.18, 0.12, "sine"); // E5
    playTone(ctx, 987.77, 0.11, 0.3, 0.14, "sine"); // B5
  } catch {
    // Ignore autoplay blocks prior to user gesture
  }
}

/** Juicy ascending water-bubble pop pitch-scaled by cluster size. */
export function playBubblePop(clusterSize = 2): void {
  if (isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const baseFreq = Math.min(760, 290 + clusterSize * 38);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(baseFreq * 0.72, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.65, now + 0.085);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.15, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);

    if (clusterSize >= 5) {
      playTone(ctx, baseFreq * 1.5, 0.055, 0.16, 0.1, "triangle");
    }
  } catch {
    // Ignore autoplay blocks
  }
}

/** Rising harmonic combo chord for Match-3 cascades, 2048 merges, and streaks. */
export function playComboChime(chain = 1): void {
  if (isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const semitoneShift = Math.min(12, Math.max(0, chain - 1) * 2);
    const mult = Math.pow(2, semitoneShift / 12);
    playTone(ctx, 523.25 * mult, 0, 0.14, 0.11, "triangle");
    playTone(ctx, 659.25 * mult, 0.055, 0.17, 0.12, "sine");
    if (chain >= 2) {
      playTone(ctx, 783.99 * mult, 0.11, 0.22, 0.13, "sine");
    }
  } catch {
    // Ignore autoplay blocks
  }
}

/** Subtle crisp tick for card flips, tile slides, and swaps. */
export function playTileFlip(): void {
  if (isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playTone(ctx, 420, 0, 0.05, 0.06, "triangle");
  } catch {
    // Ignore autoplay blocks
  }
}

/** Crisp neon laser hit ping for Aim Lab Pro, rising slightly with combo streak. */
export function playLaserHit(combo = 1): void {
  if (isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const freq = Math.min(1380, 620 + combo * 28);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.35, now + 0.06);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  } catch {
    // Ignore autoplay blocks
  }
}

/** Short tactile buzz for invalid swaps, misses, or mismatches. */
export function playErrorBuzz(): void {
  if (isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playTone(ctx, 185, 0, 0.12, 0.09, "sawtooth");
    playTone(ctx, 145, 0.07, 0.12, 0.08, "sawtooth");
  } catch {
    // Ignore autoplay blocks
  }
}

/** Deep arcade impact thump for mines explosion or collision crash. */
export function playExplosion(): void {
  if (isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.28);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.32);
  } catch {
    // Ignore autoplay blocks
  }
}

/** Joyful 4-note victory fanfare when unlocking a server reward draw. */
export function playVictoryFanfare(): void {
  if (isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playTone(ctx, 523.25, 0, 0.16, 0.12, "triangle"); // C5
    playTone(ctx, 659.25, 0.09, 0.16, 0.13, "triangle"); // E5
    playTone(ctx, 783.99, 0.18, 0.18, 0.14, "triangle"); // G5
    playTone(ctx, 1046.5, 0.28, 0.38, 0.16, "sine"); // C6
  } catch {
    // Ignore autoplay blocks
  }
}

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

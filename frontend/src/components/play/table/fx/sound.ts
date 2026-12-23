/*
 * Stand-in sounds for the effects lab, made in the browser with Web Audio: no files. They exist so the timing of an
 * effect can be judged with sound on its impact frame, which is most of what makes a landing feel heavy. They are
 * not the game's sounds; real recorded ones replace them later through the same event hooks.
 *
 * Every sound is a short mix of two things: a low sine whose pitch falls (the body, the "thud") and a burst of
 * filtered noise (the surface, card stock and grit). The browser only allows audio after the person has clicked or
 * pressed a key on the page, so nothing plays before that.
 */

import type { FxEvents } from "@/lib/play/fx";

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let master: GainNode | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!ctx) {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.connect(ctx.destination);
      const length = ctx.sampleRate;
      noise = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** A falling sine: the weight of a thing meeting the ground. */
function thud(at: number, from: number, to: number, seconds: number, level: number) {
  const a = audio();
  if (!a || !master || level <= 0) return;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + seconds);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  osc.connect(gain).connect(master);
  osc.start(at);
  osc.stop(at + seconds + 0.02);
}

/** Filtered noise: card stock, grit, air. `sweepTo` moves the filter over the sound (a swish). */
function hiss(at: number, freq: number, q: number, seconds: number, level: number, sweepTo?: number, attack = 0.003) {
  const a = audio();
  if (!a || !master || !noise || level <= 0) return;
  const src = a.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = 0.8 + Math.random() * 0.4;
  const filter = a.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.value = q;
  filter.frequency.setValueAtTime(freq, at);
  if (sweepTo) filter.frequency.exponentialRampToValueAtTime(sweepTo, at + seconds);
  const gain = a.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  src.connect(filter).connect(gain).connect(master);
  src.start(at, Math.random() * 0.5);
  src.stop(at + seconds + 0.02);
}

const now = () => (audio()?.currentTime ?? 0) + 0.005;
const vary = (v: number, by = 0.08) => v * (1 + (Math.random() * 2 - 1) * by);

export function setVolume(volume: number) {
  if (master) master.gain.value = volume;
}

/** Wakes the audio on the first click or key, as browsers require. */
export function unlock() {
  audio();
}

/** Sounds for the lab's events. `on` is read on every call, so the switch takes effect at once. */
export function soundEvents(on: () => { enabled: boolean; volume: number }): FxEvents {
  const go = () => {
    const s = on();
    if (!s.enabled) return false;
    audio();
    setVolume(s.volume);
    return true;
  };
  return {
    onLift: () => { if (go()) hiss(now(), 2600, 1.2, 0.07, 0.05, 4200); },
    onLand: (_card, strength) => {
      if (!go()) return;
      const t = now();
      const k = Math.min(1.3, strength);
      // Card stock slapping the ground, then the ground answering below it.
      hiss(t, vary(1800), 0.9, 0.05 + 0.04 * k, 0.12 + 0.22 * k);
      if (k > 0.3) thud(t, vary(120 + 40 * k), 42, 0.12 + 0.14 * k, 0.25 + 0.45 * k);
      if (k > 0.8) hiss(t + 0.01, vary(500), 0.7, 0.25 * k, 0.08 * k); // grit settling
    },
    onTap: (_card, tapped) => { if (go()) hiss(now(), tapped ? 3200 : 3600, 2, 0.06, 0.06, tapped ? 2200 : 4600); },
    onDraw: () => { if (go()) hiss(now(), 1400, 1, 0.16, 0.07, 3800, 0.04); },
    onCast: () => {
      if (!go()) return;
      const t = now();
      hiss(t, 300, 0.8, 0.45, 0.12, 1400, 0.12);
    },
    onResolve: () => { if (go()) hiss(now(), 900, 1, 0.12, 0.06, 500); },
    onBolt: () => { if (go()) hiss(now(), 5000, 0.6, 0.18, 0.12, 1200, 0.01); },
    onImpact: (_target, strength) => {
      if (!go()) return;
      const t = now();
      hiss(t, 2600, 0.6, 0.12, 0.25 * strength);
      thud(t, 160, 50, 0.22, 0.4 * strength);
    },
    onDestroy: (_card, variant) => {
      if (!go()) return;
      const t = now();
      if (variant === "shatter") {
        for (let i = 0; i < 6; i += 1) hiss(t + i * 0.025 + Math.random() * 0.02, vary(4500, 0.3), 6, 0.08, 0.08);
        thud(t, 140, 60, 0.15, 0.2);
      } else {
        hiss(t, 600, 0.6, 1.1, 0.12, 2400, 0.15); // flame catching and roaring up
        thud(t, 90, 40, 0.3, 0.2);
      }
    },
    onExile: () => { if (go()) hiss(now(), 6000, 0.7, 0.6, 0.08, 300, 0.05); },
    onArrive: () => { if (go()) hiss(now(), 1600, 1, 0.05, 0.06); },
    onWipe: (stage) => {
      if (!go()) return;
      if (stage === "flash") {
        const t = now();
        thud(t, 70, 28, 1.2, 0.6);
        hiss(t, 400, 0.5, 1.4, 0.2, 120, 0.02);
      } else hiss(now(), 200, 0.6, 1, 0.06, 90, 0.4);
    },
    onInspect: (_card, open) => { if (go()) hiss(now(), open ? 1800 : 2400, 1.5, 0.09, 0.04, open ? 3400 : 1200); },
  };
}

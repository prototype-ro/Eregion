/*
 * How fast the table plays: one setting, Slow / Normal / Fast, kept on the device, and the one multiplier everything
 * timed reads from it. The durations written in the code (lib/play/fx.ts, lib/play/beats.ts, lib/play/reflow.ts, the
 * stage's own constants, the table's timers) are the Fast ones; Normal and Slow stretch them. The style sheets read the
 * same number as the custom property `--play-pace`.
 *
 * No DOM: tested in beats.test.ts.
 */

export type Speed = "slow" | "normal" | "fast";

export const SPEEDS: readonly Speed[] = ["slow", "normal", "fast"];
export const SPEED_KEY = "eregion.play.speed";
export const DEFAULT_SPEED: Speed = "normal";

/** What every duration is multiplied by. */
export const SPEED_FACTOR: Record<Speed, number> = { fast: 1, normal: 1.6, slow: 2.4 };

/** The name of the custom property the style sheets multiply their durations by. */
export const PACE_VAR = "--play-pace";

export function loadSpeed(saved: string | null): Speed {
  return saved === "slow" || saved === "normal" || saved === "fast" ? saved : DEFAULT_SPEED;
}

export function storeSpeed(speed: Speed): string {
  return speed;
}

/** The next speed in the menu's order, round and round. */
export function nextSpeed(speed: Speed): Speed {
  return SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
}

export function paceOf(speed: Speed): number {
  return SPEED_FACTOR[speed];
}

/** A duration at the player's speed. */
export function paced(ms: number, pace: number): number {
  return ms * pace;
}

/*
 * How much the painted table draws, stepped down when frames stay slow and back up when they recover. The look does
 * not change: the same materials, light and motion at every level; only how many pixels are drawn and how fine the
 * shadow map is. Pure: the stage (components/play/table/painted.ts) feeds it its own frame measurements and applies
 * the level it answers. Tested in quality.test.ts.
 *
 * Hysteresis, so the picture never flickers between two levels:
 *   - down only after SLOW_WINDOWS windows in a row were slow (about two seconds of play);
 *   - up only after `patience` good windows in a row, and `patience` doubles each time a step up had to be taken
 *     back soon after, up to a limit. A table that cannot hold the higher level stops trying for a long while.
 */

/** 0: everything. 1: at most 1.5 device pixels per pixel. 2: one device pixel per pixel and a half-size shadow map. */
export type QualityLevel = 0 | 1 | 2;

export interface QualityState {
  level: QualityLevel;
  /** Slow windows in a row, good windows in a row. */
  slow: number;
  good: number;
  /** Good windows in a row needed before a step up. */
  patience: number;
  /** Windows since the last step up; a step down within RELAPSE_WINDOWS of it doubles the patience. */
  sinceUp: number;
}

/** Frames that make one window: averaged, so one slow frame (a picture arriving) decides nothing. */
export const QUALITY_WINDOW = 45;
export const SLOW_WINDOWS = 3;
export const BASE_PATIENCE = 8;
export const MAX_PATIENCE = 128;
export const RELAPSE_WINDOWS = 16;

export const initialQuality: QualityState = { level: 0, slow: 0, good: 0, patience: BASE_PATIENCE, sinceUp: Infinity };

export interface QualitySample {
  /** Mean time from one drawn frame to the next over the window, in ms, counting only frames drawn at full rate. */
  frameMs: number;
  /** Mean time the frame's own script took, in ms. */
  workMs: number;
  /** The display's own frame time as far as it was seen: the shortest steady interval, in ms (16.7 at 60 Hz). */
  refreshMs: number;
}

/** A window is slow when it misses about every second frame of the display, or the script alone eats most of a frame. */
export function isSlow(sample: QualitySample): boolean {
  return sample.frameMs > Math.max(sample.refreshMs * 1.6, 24) || sample.workMs > Math.max(sample.refreshMs * 0.7, 10);
}

/** A window is good when frames come at the display's pace and the script leaves room. */
export function isGood(sample: QualitySample): boolean {
  return sample.frameMs < Math.max(sample.refreshMs * 1.15, 18) && sample.workMs < Math.max(sample.refreshMs * 0.35, 5);
}

/** The state after one more window. */
export function stepQuality(state: QualityState, sample: QualitySample): QualityState {
  const sinceUp = state.sinceUp + 1;
  if (isSlow(sample)) {
    const slow = state.slow + 1;
    if (slow < SLOW_WINDOWS || state.level >= 2) return { ...state, slow: Math.min(slow, SLOW_WINDOWS), good: 0, sinceUp };
    // The step up just taken did not hold: wait twice as long before the next try.
    const relapsed = state.sinceUp < RELAPSE_WINDOWS;
    return { level: (state.level + 1) as QualityLevel, slow: 0, good: 0, patience: relapsed ? Math.min(MAX_PATIENCE, state.patience * 2) : state.patience, sinceUp: Infinity };
  }
  if (isGood(sample)) {
    const good = state.good + 1;
    if (good < state.patience || state.level <= 0) return { ...state, slow: 0, good: Math.min(good, state.patience), sinceUp };
    return { level: (state.level - 1) as QualityLevel, slow: 0, good: 0, patience: state.patience, sinceUp: 0 };
  }
  // Neither: the run of either kind is broken, nothing changes.
  return { ...state, slow: 0, good: 0, sinceUp };
}

/** Device pixels drawn per CSS pixel at a level, for a screen of `device` pixels per pixel (never above 2). */
export function pixelRatioAt(level: QualityLevel, device: number): number {
  const full = Math.min(Math.max(1, device || 1), 2);
  return level === 0 ? full : level === 1 ? Math.min(full, 1.5) : 1;
}

/** The shadow map's side at a level, from its full side. */
export function shadowSizeAt(level: QualityLevel, full: number): number {
  return level >= 2 ? Math.max(512, Math.round(full / 2)) : full;
}

/** The slowest the loop draws when nothing moves and no effect runs: the fire, the mist and the motes at 30 a second. */
export const IDLE_FRAME_MS = 1000 / 30;
/** After the last thing moved, the loop stays at full rate this long, so an ease's tail is never cut to 30. */
export const IDLE_AFTER_MS = 300;

/**
 * Whether the loop draws on this tick of the display. Something moving draws every tick; with nothing moving, once
 * IDLE_FRAME_MS has passed since the last frame (less a little slack, so a 60 Hz display draws every second tick
 * rather than every third).
 */
export function drawsNow(active: boolean, elapsedMs: number): boolean {
  return active || elapsedMs >= IDLE_FRAME_MS - 3;
}

/*
 * What is laid out in screen pixels: the local hand, held up to the player along the bottom of the screen in every
 * view. Pure arithmetic, no three.js and no DOM. Where things lie on the table itself is in tableWorld.ts.
 */

import type { ObjectId } from "./protocol.ts";

export const CARD_RATIO = 1.4;
export const NARROW_BELOW = 720;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export interface HandSlot {
  id: ObjectId;
  x: number;
  y: number;
  w: number;
  /** Lean of the card in the fan, in radians, positive clockwise. */
  lean: number;
}

/** The height the hand needs at the bottom of the screen. */
export function handHeight(width: number, height: number): number {
  return width < NARROW_BELOW ? 92 : clamp(height * 0.2, 128, 190);
}

export function planHand(ids: ObjectId[], width: number, height: number, raised: ObjectId | null = null): HandSlot[] {
  const narrow = width < NARROW_BELOW;
  const band = handHeight(width, height);
  const w = narrow ? clamp(width / 5.2, 62, 84) : (band - 18) / CARD_RATIO;
  const h = w * CARD_RATIO;
  const room = narrow ? width - 20 : Math.min(width * 0.46, 820);
  const count = ids.length;
  const step = count > 1 ? Math.min(w * 0.94, (room - w) / (count - 1)) : 0;
  const start = width / 2 - (step * (count - 1)) / 2;
  const mid = (count - 1) / 2;
  // On a phone the cards run off the bottom edge a little, to leave the table more room.
  const baseY = narrow ? height - band + h / 2 + 6 : height - band / 2 - 14;
  return ids.map((id, order) => {
    const off = order - mid;
    const up = id === raised;
    return { id, x: start + order * step, y: baseY + off * off * (narrow ? 0.9 : 1.4) - (up ? h * (narrow ? 0.34 : 0.22) : 0), w, lean: up ? 0 : off * (narrow ? 0.03 : 0.035) };
  });
}

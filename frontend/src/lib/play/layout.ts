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

/** `lifted`: cards held a little above the rest (chosen to discard). */
export function planHand(ids: ObjectId[], width: number, height: number, raised: ObjectId | null = null, lifted: ReadonlySet<ObjectId> = new Set()): HandSlot[] {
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
    const chosen = lifted.has(id);
    return { id, x: start + order * step, y: baseY + off * off * (narrow ? 0.9 : 1.4) - (up ? h * (narrow ? 0.34 : 0.22) : 0) - (chosen ? h * (narrow ? 0.3 : 0.26) : 0), w, lean: up || chosen ? 0 : off * (narrow ? 0.03 : 0.035) };
  });
}

/** The stack as a column at the right edge of a wide screen: one entry for each object, its picture over its words. */
export interface StackPlan {
  /** The column's width, and how far its right edge is from the screen's. */
  width: number;
  right: number;
  /** Where the first entry starts. */
  top: number;
  /** One entry's whole height, and its picture's share of it. */
  pitch: number;
  thumb: number;
  /** How many lines a name may take. */
  nameLines: 1 | 2;
  /** How many entries are written out; the rest are counted in one line under them. */
  shown: number;
  /** The middle of each object's picture, top of the stack first. Those not written out share the last line. */
  slots: { x: number; y: number }[];
}

/**
 * Plans the stack column between the top band and the hand. `top` and `bottom` are what the bands take (the table's
 * inset). The drawing and the words are laid out from this one plan, so a card flying to the stack lands on its entry.
 */
export function planStack(count: number, width: number, height: number, top: number, bottom: number): StackPlan {
  const short = height < 860;
  const thumb = short ? 44 : 54;
  const nameLines = short ? 1 : 2;
  const gap = short ? 10 : 12;
  const pitch = thumb + 4 + nameLines * 17 + 28 + gap;
  const first = top + 46;
  const room = height - bottom - first;
  const fit = Math.max(1, Math.floor((room + gap) / pitch));
  // When not all fit, the last place is given to the line that counts the rest.
  const shown = count <= fit ? count : Math.max(1, fit - 1);
  // The field keeps 150px clear at the right (Table's inset): the column stays inside that, so it never lies over the
  // zone slots or the rows, whatever the screen.
  const colWidth = 124;
  const right = 14;
  const x = width - right - colWidth / 2;
  const slots = Array.from({ length: count }, (_, order) => ({ x, y: first + Math.min(order, shown) * pitch + (order < shown ? thumb / 2 : 8) }));
  return { width: colWidth, right, top: first, pitch, thumb, nameLines, shown, slots };
}

/*
 * Keeping out of the way while a spell is cast. A card held or dropped on the field, the words about it and the
 * answers beside it must never lie over the player's own permanents, and above all never over a source the player
 * may tap to pay. Everything here works on screen rectangles, in pixels, and draws nothing.
 */

/** A rectangle by its top left corner. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Something not to cover. `weight` says how bad covering it is: a source that can pay is far worse than a card. */
export interface Obstacle extends Box {
  weight?: number;
}

/** How much a lit source counts against a place, next to a plain permanent's 1. */
export const LIT_WEIGHT = 12;

/** A box from a centre and a size. */
export const boxAt = (x: number, y: number, width: number, height: number): Box => ({ left: x - width / 2, top: y - height / 2, width, height });

/** The area two boxes share, in square pixels. */
export function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/** How badly a box covers the obstacles, each grown by `pad` so a near miss counts a little too. */
export function coverScore(box: Box, obstacles: readonly Obstacle[], pad = 0): number {
  let score = 0;
  for (const one of obstacles) {
    const grown = { left: one.left - pad, top: one.top - pad, width: one.width + pad * 2, height: one.height + pad * 2 };
    score += overlapArea(box, grown) * (one.weight ?? 1);
  }
  return score;
}

const inside = (box: Box, bounds: Box) => box.left >= bounds.left && box.top >= bounds.top && box.left + box.width <= bounds.left + bounds.width && box.top + box.height <= bounds.top + bounds.height;

function clampInto(box: Box, bounds: Box): Box {
  const left = Math.max(bounds.left, Math.min(bounds.left + bounds.width - box.width, box.left));
  const top = Math.max(bounds.top, Math.min(bounds.top + bounds.height - box.height, box.top));
  return { ...box, left, top };
}

/**
 * The nearest place for a card of the given box that covers nothing, kept inside `bounds`. Places are tried on rings
 * of growing distance; on each ring up is preferred, then toward `lean` (the stack's side, +1 right, -1 left). When
 * nowhere is clear, the place that covers least (lit sources counted heavily) wins, the nearer first.
 * Returns the box's new centre.
 */
export function clearPlace(want: Box, obstacles: readonly Obstacle[], bounds: Box, options: { pad?: number; lean?: 1 | -1; step?: number } = {}): { x: number; y: number } {
  const pad = options.pad ?? 8;
  const lean = options.lean ?? 1;
  const step = options.step ?? Math.max(16, Math.min(want.width, want.height) * 0.35);
  const start = clampInto(want, bounds);
  const centre = (box: Box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  if (coverScore(start, obstacles, pad) === 0) return centre(start);
  let best = start;
  let bestScore = coverScore(start, obstacles, pad);
  const reach = Math.max(bounds.width, bounds.height);
  for (let ring = 1; ring * step <= reach; ring += 1) {
    const r = ring * step;
    // Up first, then up-toward the stack, the side, down last.
    const toward = lean > 0 ? 0 : 180;
    const angles = [-90, -90 + 30 * lean, -90 - 30 * lean, -90 + 60 * lean, -90 - 60 * lean, toward, 180 - toward, 90 - 60 * lean, 90 + 60 * lean, 90];
    for (const degrees of angles) {
      const a = (degrees * Math.PI) / 180;
      const box = { ...want, left: want.left + Math.cos(a) * r, top: want.top + Math.sin(a) * r };
      if (!inside(box, bounds)) continue;
      const score = coverScore(box, obstacles, pad);
      if (score === 0) return centre(box);
      if (score < bestScore - 1) {
        best = box;
        bestScore = score;
      }
    }
  }
  return centre(best);
}

/**
 * Which side of a card a block of words (or an answer, or Undo) goes: right, left, above or below, whichever covers
 * least, kept on the screen. Ties keep the order given, so the usual side wins when it is clear.
 */
export function besideClear(card: Box, block: { width: number; height: number }, obstacles: readonly Obstacle[], bounds: Box, options: { gap?: number; order?: readonly ("right" | "left" | "above" | "below")[] } = {}): Box & { side: "right" | "left" | "above" | "below" } {
  const gap = options.gap ?? 22;
  const order = options.order ?? (["right", "left", "above", "below"] as const);
  const midY = card.top + card.height / 2 - block.height / 2;
  const midX = card.left + card.width / 2 - block.width / 2;
  const places = {
    right: { left: card.left + card.width + gap, top: card.top },
    left: { left: card.left - gap - block.width, top: card.top },
    above: { left: midX, top: card.top - gap / 2 - block.height },
    below: { left: midX, top: card.top + card.height + gap / 2 },
  };
  let best: (Box & { side: "right" | "left" | "above" | "below" }) | null = null;
  let bestScore = Infinity;
  for (const side of order) {
    const raw = { ...places[side], width: block.width, height: block.height };
    // Right and left keep the words level with the card's top, moved only as far as the screen asks.
    const box = clampInto(side === "right" || side === "left" ? { ...raw, top: Math.min(raw.top, Math.max(card.top, midY)) } : raw, bounds);
    // A side that had to be pushed back over the card is no side at all.
    const onCard = overlapArea(box, card) > 0 ? 1e9 : 0;
    const score = coverScore(box, obstacles, 4) + onCard;
    if (score < bestScore - 1) {
      best = { ...box, side };
      bestScore = score;
    }
  }
  return best!;
}

/** Of several ways to stand a row of buttons (an arc over the card, a wider one, one under it), the first that covers no lit source. */
export function firstClear<T extends { x: number; y: number }[]>(options: readonly T[], size: number, obstacles: readonly Obstacle[]): T {
  let best = options[0];
  let bestScore = Infinity;
  for (const points of options) {
    const score = points.reduce((sum, point) => sum + coverScore(boxAt(point.x, point.y, size, size), obstacles, 2), 0);
    if (score === 0) return points;
    if (score < bestScore) {
      best = points;
      bestScore = score;
    }
  }
  return best;
}

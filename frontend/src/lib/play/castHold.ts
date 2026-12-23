import { boxAt, clearPlace, coverScore, type Box, type Obstacle } from "./placement.ts";

/*
 * Where the card being cast is held while its spell waits on payment, targets or choices. Under trial in
 * /dev/cast-hold-lab; the table plays "stay" (the card lies where it was dropped) until the owner picks one.
 */

export type CastHold =
  /** A. It lies where it was let go (today). */
  | "stay"
  /** B. It glides to the nearest clear ground, off the player's permanents. */
  | "aside"
  /** C. It rises toward the camera above the player's rows, smaller, its shadow on the ground below. */
  | "rise"
  /** D. It goes to one fixed casting place, the same every time. */
  | "spot"
  /** E. It stays where it was let go, faint, so what lies under it shows. */
  | "ghost"
  /** F. It waits raised just above the hand, then goes to the field once paid. */
  | "hand"
  /**
   * Chosen (B with E as fallback): every card the player casts, dragged or clicked, waits on the field, a little raised
   * with a faint light under it; where it would cover their permanents it glides to clear ground close by, and where
   * there is none close by it turns faint where it is. It resolves there.
   */
  | "clear";

export const CAST_HOLDS: readonly CastHold[] = ["stay", "aside", "rise", "spot", "ghost", "hand", "clear"];

/** Where the spell's words and Undo go beside the held card, in order of preference. */
export type WordsSide = "beside" | "above" | "below";

export interface CastHoldOptions {
  mode: CastHold;
  /** Size of the held card against its size on the field, 0.5 to 1.2. */
  size: number;
  words: WordsSide;
}

export const TODAY_HOLD: CastHoldOptions = { mode: "stay", size: 1, words: "beside" };
/** What the table plays. */
export const CHOSEN_HOLD: CastHoldOptions = { mode: "clear", size: 1, words: "beside" };

/** Cards cast by the player go to the field (not the floating stack place) and resolve there. */
export const castsOnField = (mode: CastHold): boolean => mode === "clear";

/** How far, in card heights on the screen, a card may glide to find clear ground before it turns faint instead. */
export const GLIDE_REACH = 2.5;

/** The sides tried for a block of words beside the held card. */
export function wordsOrder(words: WordsSide): Array<"right" | "left" | "above" | "below"> {
  if (words === "above") return ["above", "right", "left", "below"];
  if (words === "below") return ["below", "right", "left", "above"];
  return ["right", "left", "above", "below"];
}

/** The held card is drawn in the air rather than on the ground. */
export const heldInAir = (mode: CastHold): boolean => mode === "rise" || mode === "spot" || mode === "hand";

export interface ClearHold {
  /** stay: where it was let go is clear. glide: to clear ground close by. ghost: faint where it was let go. */
  kind: "stay" | "glide" | "ghost";
  /** The centre, in screen pixels. */
  x: number;
  y: number;
}

/**
 * Where a card cast onto the field waits (castHold "clear"): `home` is where it was let go, `now` where it waits at
 * present (kept while it is still clear, so it does not wander as lands are tapped). It may glide at most `reach` card
 * heights to clear ground; past that it stays where it was let go, faint.
 */
export function clearHold(home: Box, now: Box | null, obstacles: readonly Obstacle[], bounds: Box, reach = GLIDE_REACH, rowsTop: number | null = null): ClearHold {
  const centre = (box: Box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  const pad = 6;
  // Above the floor of the ground (the hand, or a prompt across the bottom): a spot sunk under it is no spot.
  const above = (box: Box) => box.top + box.height <= bounds.top + bounds.height + 2;
  const fine = (box: Box) => above(box) && coverScore(box, obstacles, pad) === 0;
  if (now && fine(now)) {
    const at = centre(now);
    const from = centre(home);
    return { kind: Math.hypot(at.x - from.x, at.y - from.y) < 2 ? "stay" : "glide", ...at };
  }
  if (fine(home)) return { kind: "stay", ...centre(home) };
  const to = clearPlace(home, obstacles, bounds, { pad: 10, lean: 1 });
  const from = centre(home);
  const there = boxAt(to.x, to.y, home.width, home.height);
  if (fine(there) && Math.hypot(to.x - from.x, to.y - from.y) <= reach * home.height) return { kind: "glide", x: to.x, y: to.y };
  // Nothing clear near: up above the player's rows, toward the far side, however far that is (never down past the lands).
  if (rowsTop !== null && rowsTop - home.height - 8 >= bounds.top) {
    const lifted = boxAt(from.x, rowsTop - home.height / 2 - 8, home.width, home.height);
    const up = clearPlace(lifted, obstacles, { ...bounds, height: Math.max(home.height, rowsTop - bounds.top) }, { pad: 10, lean: 1 });
    const upBox = boxAt(up.x, up.y, home.width, home.height);
    if (fine(upBox) && upBox.top + upBox.height <= rowsTop + 2) return { kind: "glide", x: up.x, y: up.y };
  }
  // Faint where it was let go, but never sunk under the floor.
  return { kind: "ghost", x: from.x, y: Math.min(from.y, bounds.top + bounds.height - home.height / 2) };
}

/**
 * The stack order beside the player's cards waiting on the field, once more than one thing is on the stack: 1 is the
 * top (resolves first).
 */
export function fieldDepths(stack: readonly { id: string }[], onField: (id: string) => boolean): Array<{ id: string; depth: number }> {
  if (stack.length < 2) return [];
  return stack.map((object, index) => ({ id: object.id, depth: index + 1 })).filter((one) => onField(one.id));
}

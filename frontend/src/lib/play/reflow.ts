/*
 * Holding a battlefield's layout while cards leave it.
 *
 * A card that leaves the battlefield (destroyed, exiled, bounced, sacrificed, a token ceasing to exist) plays its exit
 * where it lies. The cards around it must not slide into its place while it burns, shatters or turns to ash: its slot
 * is held, empty in the game (the card is gone from the state, nothing can click it), until its exit has played, and
 * then the row closes up once. Several leaving together (a board wipe) hold together and release together, so the
 * board reflows once, not in a ripple. A card arriving meanwhile takes a place at the end of its row, so nothing that
 * is holding moves, and joins the one reflow.
 *
 * Pure: the table (painted.ts, stage.ts) keeps the returned state and asks again on every layout.
 */

import type { GameObject, ObjectId } from "./protocol.ts";

/** A held slot: the object as it was on the battlefield, when it left, and the id it has now (null when unseen). */
export interface HeldSlot {
  object: GameObject;
  since: number;
  to: ObjectId | null;
}

export interface ReflowState {
  /** The ids in the order they were last laid out (the layout's own order, rows and piles included). */
  order: ObjectId[];
  holds: Map<ObjectId, HeldSlot>;
}

export const emptyReflow = (): ReflowState => ({ order: [], holds: new Map() });

/**
 * Longest a slot is held after its card left, whatever its exit is doing; with reduced motion, a short beat. Seconds
 * at the Fast speed: the player's speed (lib/play/pace.ts) stretches all three, as it stretches the exits themselves.
 */
export const HOLD_CAP = 1.4;
export const HOLD_CAP_CALM = 0.3;
/** Never longer than this, even when an exit waits on a blow still flying. */
export const HOLD_LIMIT = 2.6;

export interface ReflowInput {
  /** The battlefield as it was last laid out, and as it is now. */
  before: readonly GameObject[];
  after: readonly GameObject[];
  /** Seconds, any clock. */
  now: number;
  /** Where an object that left can be seen now (its new id), when it can. */
  movedTo?: ReadonlyMap<ObjectId, ObjectId>;
  /**
   * The exit of a held card: when it started (null while it waits, say for the blow that kills it) and whether it
   * has played out. A card with no exit at all (it simply went) is done.
   */
  exit: (id: ObjectId) => { started: number | null; done: boolean };
  calm?: boolean;
  /** The speed multiplier (lib/play/pace.ts); 1 when absent. */
  pace?: number;
}

export interface ReflowPlan {
  state: ReflowState;
  /** What to lay out, in this order; `keepOrder`: lay it out in exactly this order (no sorting) while holding. */
  arrange: GameObject[];
  /** Arrived while holding: placed past the end of their rows (worlds.appendLate), not among the held. */
  late: GameObject[];
  keepOrder: boolean;
  /** The ids in `arrange` that are held slots: laid out for their place only, nothing is drawn for them. */
  ghosts: Set<ObjectId>;
  /** True when the holds were let go on this call: the one reflow. */
  released: boolean;
}

/** Whether every held slot has finished: then they are all let go together. */
export function holdsDone(holds: ReadonlyMap<ObjectId, HeldSlot>, now: number, exit: ReflowInput["exit"], calm = false, pace = 1): boolean {
  const cap = (calm ? HOLD_CAP_CALM : HOLD_CAP) * pace;
  for (const [id, slot] of holds) {
    if (now - slot.since >= HOLD_LIMIT * pace) continue;
    const { started, done } = exit(id);
    if (done) continue;
    if (started !== null && now - started >= cap) continue;
    if (calm && now - slot.since >= HOLD_CAP_CALM * pace) continue;
    return false;
  }
  return true;
}

/**
 * The next layout of one battlefield. `state` is what the last call returned (emptyReflow() at first); `laidOut` is
 * the order the layout then actually used, given back with remember() so the next hold keeps exactly those places.
 */
export function planReflow(state: ReflowState, input: ReflowInput): ReflowPlan {
  const { before, after, now, movedTo, exit, calm = false, pace = 1 } = input;
  const afterIds = new Map(after.map((object) => [object.id, object]));
  const holds = new Map(state.holds);

  // What left since the last layout starts holding its slot.
  for (const object of before) {
    if (afterIds.has(object.id) || holds.has(object.id)) continue;
    holds.set(object.id, { object, since: now, to: movedTo?.get(object.id) ?? null });
  }
  // Follow each held card through its moves (battlefield to exile to battlefield again has two new ids).
  for (const [id, slot] of holds) {
    const to = slot.to !== null ? movedTo?.get(slot.to) : undefined;
    if (to) holds.set(id, { ...slot, to });
  }
  // A card that came back (the same id, or its new self on this battlefield: a blink) holds nothing.
  for (const [id, slot] of holds) {
    if (afterIds.has(id) || (slot.to !== null && afterIds.has(slot.to))) holds.delete(id);
  }

  const released = holds.size > 0 && holdsDone(holds, now, exit, calm, pace);
  if (holds.size === 0 || released) {
    return { state: { order: state.order, holds: new Map() }, arrange: [...after], late: [], keepOrder: false, ghosts: new Set(), released: released || state.holds.size > 0 };
  }

  // Holding: the last order, the held slots in their places, what is new at the end.
  const arrange: GameObject[] = [];
  const ghosts = new Set<ObjectId>();
  const seen = new Set<ObjectId>();
  for (const id of state.order) {
    const object = afterIds.get(id);
    if (object) arrange.push(object);
    else {
      const slot = holds.get(id);
      if (!slot) continue;
      arrange.push(slot.object);
      ghosts.add(id);
    }
    seen.add(id);
  }
  const late = after.filter((object) => !seen.has(object.id));
  // A held slot the last order did not have (it arrived and left between layouts): at the end, where it would be.
  for (const [id, slot] of holds) {
    if (seen.has(id) || ghosts.has(id)) continue;
    arrange.push(slot.object);
    ghosts.add(id);
  }
  return { state: { order: state.order, holds }, arrange, late, keepOrder: true, ghosts, released: false };
}

/** The order the layout used this time (the late cards placed past the rows left out), kept for the next hold. */
export function remember(state: ReflowState, laidOut: readonly ObjectId[]): ReflowState {
  return { order: [...laidOut], holds: state.holds };
}

/** The piles last laid out, kept to what is laid out now (held slots included), for a layout that is holding. */
export function heldPiles(last: ReadonlyMap<ObjectId, readonly ObjectId[]>, arrange: readonly GameObject[]): Map<ObjectId, readonly ObjectId[]> {
  const ids = new Set(arrange.map((object) => object.id));
  const out = new Map<ObjectId, readonly ObjectId[]>();
  for (const [top, rest] of last) {
    if (!ids.has(top)) continue;
    const kept = rest.filter((id) => ids.has(id));
    if (kept.length > 0) out.set(top, kept);
  }
  return out;
}

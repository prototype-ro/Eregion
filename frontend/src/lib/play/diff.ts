/*
 * Compares two snapshots so the table can animate what changed. The protocol sends whole states and lets an object's
 * id change when it changes zone, so a card that moved from a hand to the stack may arrive as "one object gone, one
 * new". matchMoves pairs those up again by what the card is, and the stage flies the same card across instead of
 * popping one out and another in.
 */

import type { GameObject, ObjectId, SeatId, TableState } from "./protocol.ts";

export type ZoneName = "hand" | "battlefield" | "graveyard" | "exile" | "command" | "stack";

export interface Placed {
  object: GameObject;
  /** The seat whose zone holds it; for the stack, its controller. */
  seat: SeatId;
  zone: ZoneName;
  /** Position within the zone. */
  order: number;
}

const SEAT_ZONES: Exclude<ZoneName, "stack">[] = ["hand", "battlefield", "graveyard", "exile", "command"];

/** Every object the snapshot shows, by id. */
export function indexState(state: TableState): Map<ObjectId, Placed> {
  const placed = new Map<ObjectId, Placed>();
  state.stack.forEach((object, order) => placed.set(object.id, { object, seat: object.controller, zone: "stack", order }));
  for (const seat of state.seats) {
    for (const zone of SEAT_ZONES) {
      (seat[zone] ?? []).forEach((object, order) => placed.set(object.id, { object, seat: seat.id, zone, order }));
    }
  }
  return placed;
}

/** What makes two objects "the same card" across an id change. Hidden cards have no identity. */
function identity(object: GameObject): string | null {
  if (!object.name) return null;
  return `${object.owner}|${object.name}|${object.image?.normal ?? ""}|${object.kind === "token" ? "token" : "card"}`;
}

/**
 * Pairs objects that appeared with objects that vanished in the same step. The result maps the new id to the old one.
 * An ability on the stack is never the continuation of a card: it is a new thing its source made.
 */
export function matchMoves(before: Map<ObjectId, Placed>, after: Map<ObjectId, Placed>): Map<ObjectId, ObjectId> {
  const gone = new Map<string, ObjectId[]>();
  for (const [id, placed] of before) {
    if (after.has(id) || placed.object.kind === "ability") continue;
    const key = identity(placed.object);
    if (key) gone.set(key, [...(gone.get(key) ?? []), id]);
  }
  const moves = new Map<ObjectId, ObjectId>();
  for (const [id, placed] of after) {
    if (before.has(id) || placed.object.kind === "ability") continue;
    const key = identity(placed.object);
    const candidates = key ? gone.get(key) : undefined;
    const from = candidates?.shift();
    if (from) moves.set(id, from);
  }
  return moves;
}

export interface SeatChange {
  seat: SeatId;
  life: number;
  lost: boolean;
}

/** Life totals that moved and seats that just lost, for the plates to mark. */
export function seatChanges(before: TableState | null, after: TableState): SeatChange[] {
  if (!before) return [];
  const changes: SeatChange[] = [];
  for (const seat of after.seats) {
    const old = before.seats.find((candidate) => candidate.id === seat.id);
    if (!old) continue;
    const life = seat.life - old.life;
    const lost = seat.lost && !old.lost;
    if (life !== 0 || lost) changes.push({ seat: seat.id, life, lost });
  }
  return changes;
}

/**
 * Where a card that shows up from nowhere most likely came from, so it can fly in from there: a hidden hand when
 * that seat's hand shrank, otherwise its library.
 */
export function originOf(placed: Placed, before: TableState | null, after: TableState): { seat: SeatId; from: "hand" | "library" } {
  const seat = placed.zone === "stack" ? placed.object.controller : placed.seat;
  const old = before?.seats.find((candidate) => candidate.id === seat);
  const now = after.seats.find((candidate) => candidate.id === seat);
  if (old && now && now.handCount < old.handCount && placed.zone !== "hand") return { seat, from: "hand" };
  return { seat, from: placed.zone === "hand" || (old && now && now.libraryCount < old.libraryCount) ? "library" : "hand" };
}

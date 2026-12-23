/*
 * What happened between two snapshots, as events the table's effects can play. The protocol sends whole states and no
 * events, so everything here is read off the difference: a card that is on the battlefield now and was not, a spell
 * that left the stack, damage that rose, a creature that left play and where it went.
 *
 * Damage comes with its source only when the snapshots say so:
 *   - a spell or ability that left the stack this step, for each of its targets that took damage, lost life or left
 *     the battlefield;
 *   - combat, from the combat groups of the step before, once combat damage is dealt: attacker and blocker hit each
 *     other, an unblocked attacker hits the player (or planeswalker) it attacked.
 * Anything else that took damage is reported without a source: the table shows the hit, no bolt. Nothing is guessed.
 *
 * A spell that only taps its target is not a hit: the tap is the whole event. A hit is damage, lost life, lost
 * loyalty, or a target that left the battlefield.
 *
 * The cause of combat damage is read from the combat groups of the snapshot BEFORE: a table that jumps from a snapshot
 * taken before combat straight to one taken after it has no groups to read, and the damage then has no source. The
 * beat queue (lib/play/beats.ts) hands the stage every snapshot that matters, in order, so this does not happen on
 * the client; it can still happen when the sender itself drops a frame.
 *
 * No three.js, no DOM: tested in fxEvents.test.ts.
 */

import { manaLight } from "./fx.ts";
import { isTurnOver, type Placed, type ZoneName } from "./diff.ts";
import type { GameObject, ObjectId, SeatId, TableState } from "./protocol.ts";

/** Where a card that left the battlefield went. "gone": no longer anywhere this player can see (a token, a hidden zone). */
export type LeftTo = "graveyard" | "exile" | "hand" | "command" | "library" | "battlefield" | "gone";

export type FxEvent =
  /** A spell or ability arrived on the stack. */
  | { kind: "cast"; id: ObjectId; seat: SeatId; name: string; colour: string; ability: boolean }
  /** A spell or ability left the stack: `to` is its new id, `zone` where that is (null: gone, as an ability goes). */
  | { kind: "resolve"; id: ObjectId; to: ObjectId | null; zone: ZoneName | null; name: string; colour: string; permanent: boolean }
  /** A permanent arrived on the battlefield. `from` is where it was, as far as the snapshots tell. */
  | { kind: "land"; id: ObjectId; seat: SeatId; from: ZoneName | "none"; prior: ObjectId | null; name: string }
  | { kind: "tap"; id: ObjectId; tapped: boolean; name: string }
  /** A card came into a hand the player can see, from the library. */
  | { kind: "draw"; id: ObjectId; seat: SeatId; name: string }
  /** A permanent left the battlefield. `id` is its old id; `to` its new one when it can still be seen. */
  | { kind: "leave"; id: ObjectId; seat: SeatId; where: LeftTo; to: ObjectId | null; name: string; creature: boolean; token: boolean }
  /**
   * Damage, or a loss of life, or a permanent destroyed by a spell. `source` is the object it came from, by the id it
   * had in the step before (a spell that has left the stack), or null when the snapshots do not say. `lethal`: the
   * target left the battlefield in this same step. `group`: for combat damage, which combat group it belongs to (the
   * index in the step before's list), so the groups can play one after another.
   */
  | { kind: "damage"; target: ObjectId | SeatId; seat: boolean; amount: number; source: ObjectId | null; colour: string; lethal: boolean; combat: boolean; group?: number }
  /** Several creatures died at once. */
  | { kind: "wipe"; count: number };

/** How many creatures leaving at once make a board wipe. */
export const WIPE_AT = 3;

const isCreature = (object: GameObject) => object.typeLine.includes("Creature");
/** A creature's power as a number, 0 when it has none the table can read ("*", unknown). */
const powerOf = (object: GameObject | undefined): number => {
  const power = Number(object?.power);
  return object?.power != null && Number.isFinite(power) && power > 0 ? power : 0;
};

/**
 * The events between two snapshots, in the order they should play: casts, resolutions and their hits, combat hits,
 * other hits, then what left and what arrived, taps and draws. `moves` pairs new ids with old ones (diff.matchMoves).
 */
export function detectFx(before: TableState | null, after: TableState, was: Map<ObjectId, Placed>, now: Map<ObjectId, Placed>, moves: Map<ObjectId, ObjectId>): FxEvent[] {
  if (!before) return [];
  const events: FxEvent[] = [];
  const movedTo = new Map<ObjectId, ObjectId>();
  for (const [to, from] of moves) movedTo.set(from, to);
  /** Where an object of the step before is now: its own id if it kept it, else the id it was matched to. */
  const whereNow = (id: ObjectId): { id: ObjectId; placed: Placed } | null => {
    const same = now.get(id);
    if (same) return { id, placed: same };
    const next = movedTo.get(id);
    const placed = next ? now.get(next) : undefined;
    return next && placed ? { id: next, placed } : null;
  };
  const seatBefore = new Map(before.seats.map((seat) => [seat.id, seat]));
  const seatAfter = new Map(after.seats.map((seat) => [seat.id, seat]));
  const lifeLost = (seat: SeatId) => {
    const a = seatBefore.get(seat);
    const b = seatAfter.get(seat);
    return a && b ? Math.max(0, a.life - b.life) : 0;
  };
  const onField = (map: Map<ObjectId, Placed>, id: ObjectId) => map.get(id)?.zone === "battlefield";
  /** A permanent of the step before that is no longer on the battlefield. */
  const leftField = (id: ObjectId) => onField(was, id) && !onField(now, id) && whereNow(id)?.placed.zone !== "battlefield";
  const damageRise = (id: ObjectId) => {
    const a = was.get(id)?.object;
    const b = now.get(id)?.object;
    return a && b && onField(now, id) ? Math.max(0, b.damage - a.damage) : 0;
  };
  const loyaltyDrop = (id: ObjectId) => {
    const a = Number(was.get(id)?.object.loyalty);
    const b = Number(now.get(id)?.object.loyalty);
    return Number.isFinite(a) && Number.isFinite(b) && onField(now, id) ? Math.max(0, a - b) : 0;
  };

  // ---- The stack ----
  const stackBefore = new Set(before.stack.map((object) => object.id));
  const stackAfter = new Set(after.stack.map((object) => object.id));
  for (const object of after.stack) {
    if (stackBefore.has(object.id)) continue;
    events.push({ kind: "cast", id: object.id, seat: object.controller, name: object.name, colour: manaLight(object.manaCost), ability: object.kind === "ability" });
  }
  /** Targets already explained, so combat or the plain hits do not report them again. */
  const claimed = new Set<string>();
  const hits: FxEvent[] = [];
  for (const object of before.stack) {
    if (stackAfter.has(object.id)) continue;
    const next = object.kind === "ability" ? null : whereNow(object.id);
    const permanent = next?.placed.zone === "battlefield";
    const colour = manaLight(object.manaCost);
    events.push({ kind: "resolve", id: object.id, to: next?.id ?? null, zone: next?.placed.zone ?? null, name: object.name, colour, permanent });
    // A spell that was countered went to the graveyard as well; its targets show nothing, so it hits nothing.
    for (const target of object.targets) {
      if (seatBefore.has(target)) {
        const lost = lifeLost(target);
        if (lost > 0 && !claimed.has(target)) {
          claimed.add(target);
          hits.push({ kind: "damage", target, seat: true, amount: lost, source: object.id, colour, lethal: false, combat: false });
        }
        continue;
      }
      if (!onField(was, target) || claimed.has(target)) continue;
      const lethal = leftField(target);
      const amount = lethal ? 1 : damageRise(target) || loyaltyDrop(target);
      if (!lethal && amount <= 0) continue;
      claimed.add(target);
      hits.push({ kind: "damage", target, seat: false, amount, source: object.id, colour, lethal, combat: false });
    }
  }

  // ---- Combat: once damage is dealt, the groups of the step before say who hit whom ----
  const dealt = after.combat.length === 0 || after.phase !== "combat" || /damage/i.test(after.step ?? "");
  const groups = dealt ? before.combat : [];
  /** Life a defending player lost that no attacker has been shown dealing yet, and the last hit on that player. */
  const owed = new Map<SeatId, number>();
  const lastAt = new Map<SeatId, Extract<FxEvent, { kind: "damage" }>>();
  for (const [g, group] of groups.entries()) {
    const attacker = was.get(group.attacker)?.object;
    if (!attacker) continue;
    const colour = manaLight(attacker.manaCost);
    const hit = (target: ObjectId, source: ObjectId) => {
      if (claimed.has(target)) return;
      const lethal = leftField(target);
      const from = was.get(source)?.object;
      // What killed it is gone from the snapshot with it: the amount is the power that struck, or 0 when unknown.
      const amount = lethal ? powerOf(from) : damageRise(target) || loyaltyDrop(target);
      if (!lethal && amount <= 0) return;
      claimed.add(target);
      hits.push({ kind: "damage", target, seat: false, amount, source, colour: from ? manaLight(from.manaCost) : colour, lethal, combat: true, group: g });
    };
    // The attacker is struck back: each blocker for its own power, as far as the damage on the attacker goes. When the
    // attacker died the damage on it cannot be read, and each blocker is shown for its power.
    const attackerDied = leftField(group.attacker);
    let back = attackerDied ? Infinity : damageRise(group.attacker);
    if (group.blockers.length === 0) {
      if (seatBefore.has(group.defending)) {
        // Several attackers at one player: each is shown hitting for its own power, as far as the life lost goes; what
        // the powers do not explain (double strike, a pump the snapshot missed) goes to the last one.
        const left = owed.get(group.defending) ?? lifeLost(group.defending);
        const power = Number(attacker.power);
        const share = Number.isFinite(power) && power > 0 ? Math.min(power, left) : left;
        owed.set(group.defending, left - share);
        if (share > 0) {
          const event: Extract<FxEvent, { kind: "damage" }> = { kind: "damage", target: group.defending, seat: true, amount: share, source: group.attacker, colour, lethal: false, combat: true, group: g };
          hits.push(event);
          lastAt.set(group.defending, event);
        }
      } else hit(group.defending, group.attacker);
      continue;
    }
    for (const blocker of group.blockers) {
      hit(blocker, group.attacker);
      if (back <= 0 || claimed.has(`${group.attacker}<${blocker}`)) continue;
      const from = was.get(blocker)?.object;
      const power = powerOf(from);
      const last = blocker === group.blockers[group.blockers.length - 1];
      // A blocker with no power dealt nothing, unless nobody else is left to have dealt what the attacker took.
      const share = attackerDied ? power : power > 0 ? Math.min(power, back) : last ? back : 0;
      if (share <= 0 && !(attackerDied && last && !hits.some((one) => one.kind === "damage" && one.combat && one.target === group.attacker))) continue;
      claimed.add(`${group.attacker}<${blocker}`);
      if (!attackerDied) back -= share;
      hits.push({ kind: "damage", target: group.attacker, seat: false, amount: share, source: blocker, colour: from ? manaLight(from.manaCost) : colour, lethal: attackerDied, combat: true, group: g });
    }
    if (group.blockers.length > 0) claimed.add(group.attacker);
  }
  for (const [seat, left] of owed) {
    const last = lastAt.get(seat);
    if (left > 0 && last) last.amount += left;
  }

  // ---- Damage from nothing the snapshots name ----
  for (const [id, placed] of now) {
    if (placed.zone !== "battlefield" || claimed.has(id)) continue;
    const amount = damageRise(id);
    if (amount > 0) hits.push({ kind: "damage", target: id, seat: false, amount, source: null, colour: manaLight(""), lethal: false, combat: false });
  }
  events.push(...hits);

  // ---- What left the battlefield ----
  let dead = 0;
  for (const [id, placed] of was) {
    if (placed.zone !== "battlefield" || !leftField(id)) continue;
    const next = whereNow(id);
    const object = placed.object;
    const zone = next?.placed.zone;
    const where: LeftTo = zone === "graveyard" || zone === "exile" || zone === "hand" || zone === "command" || zone === "battlefield" ? zone : "gone";
    // A card that went into a library is not seen again; the library grew.
    const library = !next && (seatAfter.get(placed.seat)?.libraryCount ?? 0) > (seatBefore.get(placed.seat)?.libraryCount ?? 0) && object.kind !== "token";
    const token = object.kind === "token";
    events.push({ kind: "leave", id, seat: placed.seat, where: library ? "library" : where, to: next?.id ?? null, name: object.name, creature: isCreature(object), token });
    if (isCreature(object) && (where === "graveyard" || where === "command" || (where === "gone" && token))) dead += 1;
  }
  if (dead >= WIPE_AT) events.push({ kind: "wipe", count: dead });

  // ---- What arrived, what turned, what was drawn ----
  for (const [id, placed] of now) {
    if (placed.zone === "battlefield") {
      if (onField(was, id)) {
        const old = was.get(id)!.object;
        if (old.tapped !== placed.object.tapped) events.push({ kind: "tap", id, tapped: placed.object.tapped, name: placed.object.name });
        continue;
      }
      const prior = was.has(id) ? id : (moves.get(id) ?? null);
      // A card turned face down or up under a new id (diff.matchMoves) went nowhere: it neither left nor arrived.
      const priorPlaced = prior ? was.get(prior) : undefined;
      if (priorPlaced && prior !== id && isTurnOver(priorPlaced, placed)) {
        if (priorPlaced.object.tapped !== placed.object.tapped) events.push({ kind: "tap", id, tapped: placed.object.tapped, name: placed.object.name });
        continue;
      }
      const from = prior ? (was.get(prior)?.zone ?? "none") : "none";
      events.push({ kind: "land", id, seat: placed.seat, from, prior, name: placed.object.name });
      continue;
    }
    if (placed.zone === "hand" && !was.has(id) && !moves.has(id)) {
      const seat = seatAfter.get(placed.seat);
      const old = seatBefore.get(placed.seat);
      if (seat && old && seat.libraryCount < old.libraryCount) events.push({ kind: "draw", id, seat: placed.seat, name: placed.object.name });
    }
  }
  return events;
}

import type { SeatId, ObjectId, TableState, Seat, GameObject, CombatGroup } from "../protocol.ts";

export type CueId =
  | "cardDraw"
  | "cardPlay"
  | "landPlay"
  | "spellCast"
  | "abilityTrigger"
  | "resolve"
  | "tap"
  | "untap"
  | "attack"
  | "block"
  | "damageSmall"
  | "damageBig"
  | "lifeGain"
  | "tokenCreate"
  | "counterAdd"
  | "destroy"
  | "exile"
  | "shuffle"
  | "yourTurn"
  | "yourPriority"
  | "turnPass"
  | "playerLost"
  | "victory"
  | "defeat"
  | "mulligan"
  | "error";

export interface Cue {
  id: CueId;
  seat: SeatId | null;
  volume: number;
  pan: number;
  atMs: number;
}

export interface SoundPrefs {
  master: number;
  muted: boolean;
  perCue: Partial<Record<CueId, boolean>>;
}

export const ALL_CUES: readonly CueId[] = [
  "cardDraw",
  "cardPlay",
  "landPlay",
  "spellCast",
  "abilityTrigger",
  "resolve",
  "tap",
  "untap",
  "attack",
  "block",
  "damageSmall",
  "damageBig",
  "lifeGain",
  "tokenCreate",
  "counterAdd",
  "destroy",
  "exile",
  "shuffle",
  "yourTurn",
  "yourPriority",
  "turnPass",
  "playerLost",
  "victory",
  "defeat",
  "mulligan",
  "error",
];

export const DEFAULT_PREFS: SoundPrefs = {
  master: 1,
  muted: false,
  perCue: {},
};

interface LocatedObject {
  obj: GameObject;
  zone: "hand" | "battlefield" | "graveyard" | "exile" | "command" | "stack";
  seat: SeatId | null;
}

interface PendingCue {
  id: CueId;
  seat: SeatId | null;
  order: number;
}

const PRIORITY: readonly CueId[] = [
  "victory",
  "defeat",
  "playerLost",
  "yourTurn",
  "damageBig",
  "attack",
  "block",
  "spellCast",
];

function collectLocatedObjects(state: TableState): LocatedObject[] {
  const result: LocatedObject[] = [];
  const seen = new Set<ObjectId>();
  const add = (obj: GameObject, zone: LocatedObject["zone"], seat: SeatId | null) => {
    if (!seen.has(obj.id)) {
      seen.add(obj.id);
      result.push({ obj, zone, seat });
    }
  };
  for (const seat of state.seats) {
    if (seat.hand !== null) {
      for (const obj of seat.hand) add(obj, "hand", seat.id);
    }
    for (const obj of seat.battlefield) add(obj, "battlefield", seat.id);
    for (const obj of seat.graveyard) add(obj, "graveyard", seat.id);
    for (const obj of seat.exile) add(obj, "exile", seat.id);
    for (const obj of seat.command) add(obj, "command", seat.id);
  }
  for (const obj of state.stack) add(obj, "stack", null);
  return result;
}

function totalCounters(counters: Record<string, number>): number {
  return Object.values(counters).reduce((sum, value) => sum + value, 0);
}

function priorityIndex(id: CueId): number {
  const index = PRIORITY.indexOf(id);
  return index === -1 ? PRIORITY.length : index;
}

function volumeForSeat(seat: SeatId | null, listener: SeatId | null): number {
  if (seat === null) return 0.6;
  return seat === listener ? 1.0 : 0.6;
}

function panForSeat(seat: SeatId | null, seats: readonly Seat[], listener: SeatId | null): number {
  if (seat === null || listener === null) return 0;
  if (seat === listener) return 0;
  const allIds = seats.map((s) => s.id);
  const listenerIndex = allIds.indexOf(listener);
  if (listenerIndex === -1) return 0;
  const otherIds: SeatId[] = [];
  for (let offset = 1; offset <= allIds.length; offset++) {
    const index = (listenerIndex + offset) % allIds.length;
    if (allIds[index] !== listener) otherIds.push(allIds[index]);
  }
  const seatIndex = otherIds.indexOf(seat);
  if (seatIndex === -1) return 0;
  const count = otherIds.length;
  if (count === 0) return 0;
  if (count === 1) return 0;
  return -0.8 + (1.6 * seatIndex) / (count - 1);
}

function groupKey(group: CombatGroup): string {
  return `${group.attacker}|${group.defending}`;
}

export function cuesBetween(
  prev: TableState | null,
  next: TableState,
  listener: SeatId | null,
  opts?: { bigDamage?: number },
): Cue[] {
  if (prev === null) return [];
  const bigDamage = opts?.bigDamage ?? 5;
  const pending: PendingCue[] = [];
  let order = 0;
  const push = (id: CueId, seat: SeatId | null) => {
    pending.push({ id, seat, order: order++ });
  };

  const prevSeats = new Map<string, Seat>();
  for (const seat of prev.seats) prevSeats.set(seat.id, seat);
  const nextSeats = new Map<string, Seat>();
  for (const seat of next.seats) nextSeats.set(seat.id, seat);

  // Card draw per seat when hand increases and library decreases.
  for (const nextSeat of next.seats) {
    const prevSeat = prevSeats.get(nextSeat.id);
    if (!prevSeat) continue;
    if (nextSeat.handCount > prevSeat.handCount && nextSeat.libraryCount < prevSeat.libraryCount) {
      push("cardDraw", nextSeat.id);
    }
  }

  // Battlefield entries.
  const prevBattlefieldIds = new Set<ObjectId>();
  for (const seat of prev.seats) {
    for (const obj of seat.battlefield) prevBattlefieldIds.add(obj.id);
  }
  for (const seat of next.seats) {
    for (const obj of seat.battlefield) {
      if (!prevBattlefieldIds.has(obj.id)) {
        if (obj.typeLine.includes("Land")) push("landPlay", obj.controller);
        else if (obj.kind === "token") push("tokenCreate", obj.controller);
        else push("cardPlay", obj.controller);
      }
    }
  }

  // New stack objects.
  const prevStackIds = new Set<ObjectId>();
  for (const obj of prev.stack) prevStackIds.add(obj.id);
  for (const obj of next.stack) {
    if (!prevStackIds.has(obj.id)) {
      if (obj.kind === "spell") push("spellCast", obj.controller);
      else if (obj.kind === "ability") push("abilityTrigger", obj.controller);
    }
  }

  // Stack resolved.
  if (next.stack.length < prev.stack.length) {
    push("resolve", null);
  }

  // Tap / untap by seat.
  const prevObjectsArr = collectLocatedObjects(prev);
  const prevObjectsMap = new Map(prevObjectsArr.map((located) => [located.obj.id, located]));
  const nextObjectsArr = collectLocatedObjects(next);
  const nextObjectsMap = new Map(nextObjectsArr.map((located) => [located.obj.id, located]));

  const tappedSeats = new Set<SeatId>();
  const untappedSeats = new Set<SeatId>();
  for (const located of nextObjectsArr) {
    const prevLocated = prevObjectsMap.get(located.obj.id);
    if (!prevLocated) continue;
    const prevObj = prevLocated.obj;
    const nextObj = located.obj;
    if (nextObj.tapped && !prevObj.tapped) {
      tappedSeats.add(nextObj.controller);
    } else if (!nextObj.tapped && prevObj.tapped) {
      untappedSeats.add(nextObj.controller);
    }
  }
  for (const seat of next.seats) {
    if (tappedSeats.has(seat.id)) push("tap", seat.id);
  }
  for (const seat of next.seats) {
    if (untappedSeats.has(seat.id)) push("untap", seat.id);
  }

  // Combat: attacks and blockers.
  const prevCombatKeys = new Map<string, CombatGroup>();
  for (const group of prev.combat) prevCombatKeys.set(groupKey(group), group);

  const attackSeats = new Set<SeatId>();
  for (const group of next.combat) {
    if (!prevCombatKeys.has(groupKey(group))) {
      const attacker = nextObjectsMap.get(group.attacker)?.obj;
      if (attacker) attackSeats.add(attacker.controller);
    }
  }
  for (const seat of next.seats) {
    if (attackSeats.has(seat.id)) push("attack", seat.id);
  }

  for (const group of next.combat) {
    const key = groupKey(group);
    const prevGroup = prevCombatKeys.get(key);
    if (prevGroup && group.blockers.length > prevGroup.blockers.length) {
      let blockSeat: SeatId | null = null;
      if (nextSeats.has(group.defending)) {
        blockSeat = group.defending as SeatId;
      } else {
        const defendingObj = nextObjectsMap.get(group.defending)?.obj;
        blockSeat = defendingObj ? defendingObj.controller : null;
      }
      push("block", blockSeat);
      break;
    }
  }

  // Life changes.
  for (const nextSeat of next.seats) {
    const prevSeat = prevSeats.get(nextSeat.id);
    if (!prevSeat) continue;
    if (nextSeat.life < prevSeat.life) {
      const drop = prevSeat.life - nextSeat.life;
      push(drop >= bigDamage ? "damageBig" : "damageSmall", nextSeat.id);
    } else if (nextSeat.life > prevSeat.life) {
      push("lifeGain", nextSeat.id);
    }
  }

  // Destroy and exile from battlefield to owner's graveyard or exile.
  const destroySeats = new Set<SeatId>();
  const exileSeats = new Set<SeatId>();
  for (const seat of next.seats) {
    for (const obj of seat.graveyard) {
      if (prevBattlefieldIds.has(obj.id)) destroySeats.add(obj.owner);
    }
    for (const obj of seat.exile) {
      if (prevBattlefieldIds.has(obj.id)) exileSeats.add(obj.owner);
    }
  }
  for (const seat of next.seats) {
    if (destroySeats.has(seat.id)) push("destroy", seat.id);
  }
  for (const seat of next.seats) {
    if (exileSeats.has(seat.id)) push("exile", seat.id);
  }

  // Counter increase.
  for (const located of nextObjectsArr) {
    const prevLocated = prevObjectsMap.get(located.obj.id);
    if (!prevLocated) continue;
    if (totalCounters(located.obj.counters) > totalCounters(prevLocated.obj.counters)) {
      push("counterAdd", located.obj.controller);
      break;
    }
  }

  // Active seat change.
  let yourTurnEmitted = false;
  if (prev.activeSeat !== next.activeSeat && next.activeSeat !== null) {
    const activeSeat = next.activeSeat;
    if (activeSeat === listener) {
      push("yourTurn", activeSeat);
      yourTurnEmitted = true;
    } else {
      push("turnPass", activeSeat);
    }
  }

  // Priority seat becoming the listener.
  if (
    listener !== null &&
    next.prioritySeat === listener &&
    prev.prioritySeat !== listener &&
    !yourTurnEmitted
  ) {
    push("yourPriority", listener);
  }

  // Seats becoming lost.
  for (const nextSeat of next.seats) {
    const prevSeat = prevSeats.get(nextSeat.id);
    if (!prevSeat) continue;
    if (nextSeat.lost && !prevSeat.lost) {
      if (nextSeat.id === listener) push("defeat", nextSeat.id);
      else push("playerLost", nextSeat.id);
    }
  }

  // Stage over.
  if (prev.stage !== "over" && next.stage === "over") {
    if (listener !== null) {
      const listenerSeat = nextSeats.get(listener);
      if (listenerSeat && !listenerSeat.lost) {
        push("victory", listener);
      }
    }
  }

  // Mulligans in pregame.
  if (next.stage === "pregame") {
    for (const nextSeat of next.seats) {
      const prevSeat = prevSeats.get(nextSeat.id);
      if (prevSeat && nextSeat.handCount < prevSeat.handCount) {
        push("mulligan", nextSeat.id);
      }
    }
  }

  const sorted = [...pending].sort(
    (a, b) => priorityIndex(a.id) - priorityIndex(b.id) || a.order - b.order,
  );
  const selected = sorted.slice(0, 8);
  const seats = next.seats;
  return selected.map((pendingCue, index) => ({
    id: pendingCue.id,
    seat: pendingCue.seat,
    volume: volumeForSeat(pendingCue.seat, listener),
    pan: panForSeat(pendingCue.seat, seats, listener),
    atMs: index * 70,
  }));
}

export function applyPrefs(cues: Cue[], prefs: SoundPrefs): Cue[] {
  if (prefs.muted) return [];
  return cues
    .filter((cue) => prefs.perCue[cue.id] !== false)
    .map((cue) => ({
      ...cue,
      volume: Math.max(0, Math.min(1, cue.volume * prefs.master)),
    }));
}

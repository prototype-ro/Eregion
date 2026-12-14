import type { GameObject, ObjectId, Seat, SeatId, TableState } from '../protocol.ts';
import type { AutoReaction } from './types.ts';

type ChargeReaction = Extract<AutoReaction, { kind: 'charge' }>;

/** Finds one object by id across battlefield, command, stack, graveyard, exile and visible hands. */
export function findObject(state: TableState, id: ObjectId): GameObject | null {
  for (const seat of state.seats) {
    const found = seat.battlefield.find((object) => object.id === id);
    if (found !== undefined) return found;
  }
  for (const seat of state.seats) {
    const found = seat.command.find((object) => object.id === id);
    if (found !== undefined) return found;
  }
  const stackFound = state.stack.find((object) => object.id === id);
  if (stackFound !== undefined) return stackFound;
  for (const seat of state.seats) {
    const found = seat.graveyard.find((object) => object.id === id);
    if (found !== undefined) return found;
  }
  for (const seat of state.seats) {
    const found = seat.exile.find((object) => object.id === id);
    if (found !== undefined) return found;
  }
  for (const seat of state.seats) {
    if (seat.hand === null) continue;
    const found = seat.hand.find((object) => object.id === id);
    if (found !== undefined) return found;
  }
  return null;
}

/** Returns the controller of the object with the given id, or null when it is not visible. */
export function controllerOf(state: TableState, id: ObjectId): SeatId | null {
  return findObject(state, id)?.controller ?? null;
}

function findOnBattlefield(state: TableState, id: ObjectId): GameObject | null {
  for (const seat of state.seats) {
    const found = seat.battlefield.find((object) => object.id === id);
    if (found !== undefined) return found;
  }
  return null;
}

function seatIndex(state: TableState, id: SeatId): number {
  return state.seats.findIndex((seat) => seat.id === id);
}

function sortBySeat<T extends { seat: SeatId }>(reactions: T[], state: TableState): T[] {
  return [...reactions].sort((a, b) => seatIndex(state, a.seat) - seatIndex(state, b.seat));
}

function sortCharges(charges: ChargeReaction[], state: TableState): ChargeReaction[] {
  return [...charges].sort((a, b) => {
    const aSeat = seatIndex(state, a.seat);
    const bSeat = seatIndex(state, b.seat);
    if (aSeat !== bSeat) return aSeat - bSeat;
    return seatIndex(state, a.toward) - seatIndex(state, b.toward);
  });
}

/** Derives deterministic automatic reactions from two consecutive table states. */
export function reactionsBetween(
  prev: TableState | null,
  next: TableState,
  opts: { flinchAt?: number; cheerAt?: number } = {},
): AutoReaction[] {
  if (prev === null) return [];

  const flinchAt = opts.flinchAt ?? 1;
  const cheerAt = opts.cheerAt ?? 5;

  const prevSeats = new Map<SeatId, Seat>();
  for (const seat of prev.seats) {
    prevSeats.set(seat.id, seat);
  }

  const falls: { kind: 'fall'; seat: SeatId }[] = [];
  for (const seat of next.seats) {
    const prevSeat = prevSeats.get(seat.id);
    if (seat.lost && (prevSeat === undefined || !prevSeat.lost)) {
      falls.push({ kind: 'fall', seat: seat.id });
    }
  }

  const prevAttackerIds = new Set<ObjectId>();
  for (const group of prev.combat) {
    prevAttackerIds.add(group.attacker);
  }

  const charges: ChargeReaction[] = [];
  const emittedCharges: { seat: SeatId; toward: SeatId }[] = [];
  for (const group of next.combat) {
    if (prevAttackerIds.has(group.attacker)) continue;
    const attacker = findOnBattlefield(next, group.attacker);
    if (attacker === null) continue;
    const controller = attacker.controller;
    if (seatIndex(next, controller) === -1) continue;

    let toward: SeatId | null = null;
    if (seatIndex(next, group.defending) !== -1) {
      toward = group.defending;
    } else {
      const defenderController = controllerOf(next, group.defending);
      if (defenderController !== null && seatIndex(next, defenderController) !== -1) {
        toward = defenderController;
      }
    }
    if (toward === null) continue;

    const towardSeat = toward;
    const already = emittedCharges.some(
      (pair) => pair.seat === controller && pair.toward === towardSeat,
    );
    if (!already) {
      emittedCharges.push({ seat: controller, toward: towardSeat });
      charges.push({ kind: 'charge', seat: controller, toward: towardSeat });
    }
  }

  const fallSeats = new Set(falls.map((fall) => fall.seat));
  const flinches: { kind: 'flinch'; seat: SeatId; amount: number }[] = [];
  const cheers: { kind: 'cheer'; seat: SeatId }[] = [];
  for (const seat of next.seats) {
    const prevSeat = prevSeats.get(seat.id);
    if (prevSeat === undefined) continue;

    if (prevSeat.life > seat.life && !fallSeats.has(seat.id)) {
      const amount = prevSeat.life - seat.life;
      if (amount >= flinchAt) {
        flinches.push({ kind: 'flinch', seat: seat.id, amount });
      }
    }

    if (seat.life > prevSeat.life) {
      const amount = seat.life - prevSeat.life;
      if (amount >= cheerAt) {
        cheers.push({ kind: 'cheer', seat: seat.id });
      }
    }
  }

  if (next.stage === 'over' && prev.stage !== 'over') {
    for (const seat of next.seats) {
      if (!seat.lost) {
        cheers.push({ kind: 'cheer', seat: seat.id });
      }
    }
  }

  const readies: { kind: 'ready'; seat: SeatId }[] = [];
  if (
    next.stage === 'playing' &&
    next.activeSeat !== null &&
    next.activeSeat !== prev.activeSeat &&
    seatIndex(next, next.activeSeat) !== -1
  ) {
    readies.push({ kind: 'ready', seat: next.activeSeat });
  }

  return [
    ...sortBySeat(falls, next),
    ...sortCharges(charges, next),
    ...sortBySeat(flinches, next),
    ...sortBySeat(cheers, next),
    ...sortBySeat(readies, next),
  ];
}

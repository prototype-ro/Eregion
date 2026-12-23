/*
 * The game's story for the summary at the end: each player's life turn by turn, taken from the snapshots as they came,
 * and the facts the last snapshot holds. Pure functions over protocol shapes.
 */

import type { SeatId, TableState } from "../protocol.ts";

/** Each seat's life at the end of each turn seen, in turn order; and when the game was first and last seen. */
export interface LifeTrack {
  turns: number[];
  life: Record<SeatId, number[]>;
  /** The turn on which each seat was first seen out of the game. */
  outOn: Record<SeatId, number>;
  firstAt: number | null;
  lastAt: number | null;
}

export const emptyTrack: LifeTrack = { turns: [], life: {}, outOn: {}, firstAt: null, lastAt: null };

/** Adds a snapshot. The same object back when nothing changed. Pregame snapshots count as turn 0. */
export function track(previous: LifeTrack, state: TableState | null, now: number): LifeTrack {
  if (!state) return previous;
  const turn = Math.max(0, state.turn | 0);
  const at = previous.turns.indexOf(turn);
  let changed = false;
  const turns = at >= 0 ? previous.turns : [...previous.turns, turn];
  const index = at >= 0 ? at : turns.length - 1;
  if (at < 0) changed = true;
  const life: Record<SeatId, number[]> = { ...previous.life };
  const outOn: Record<SeatId, number> = { ...previous.outOn };
  for (const seat of state.seats) {
    const row = life[seat.id] ? [...life[seat.id]] : [];
    // A seat first seen late has nothing for the turns before: it starts at its first value.
    while (row.length < index) row.push(row.length > 0 ? row[row.length - 1] : seat.life);
    if (row[index] !== seat.life) {
      row[index] = seat.life;
      changed = true;
    }
    life[seat.id] = row;
    if (seat.lost && outOn[seat.id] === undefined) {
      outOn[seat.id] = turn;
      changed = true;
    }
  }
  const firstAt = previous.firstAt ?? now;
  if (!changed && previous.firstAt !== null) return previous;
  return { turns, life, outOn, firstAt, lastAt: now };
}

export interface SeatSummary {
  id: SeatId;
  name: string;
  life: number;
  won: boolean;
  /** The lowest life seen. */
  lowest: number;
  /** The most commander damage taken from one commander. */
  commanderDamage: number;
  outOn: number | null;
  /** Life at the end of each turn seen. */
  curve: number[];
  you: boolean;
}

export interface GameSummary {
  turns: number;
  minutes: number | null;
  seats: SeatSummary[];
  /** The highest life anyone had, for drawing the curves on one scale. */
  top: number;
}

export function summarize(state: TableState, winners: readonly SeatId[], history: LifeTrack, you: SeatId | null, endedAt: number): GameSummary {
  const seats = state.seats.map((seat): SeatSummary => {
    const curve = history.life[seat.id]?.length ? history.life[seat.id] : [seat.life];
    const commander = Object.values(seat.commanderDamage ?? {}).reduce((most, amount) => Math.max(most, amount), 0);
    return {
      id: seat.id,
      name: seat.name,
      life: seat.life,
      won: winners.includes(seat.id),
      lowest: Math.min(seat.life, ...curve),
      commanderDamage: commander,
      outOn: history.outOn[seat.id] ?? (seat.lost ? state.turn : null),
      curve,
      you: seat.id === you,
    };
  });
  // Winners first, then the order players went out, the last out first.
  seats.sort((a, b) => Number(b.won) - Number(a.won) || (b.outOn ?? Infinity) - (a.outOn ?? Infinity));
  const top = Math.max(1, ...seats.flatMap((seat) => seat.curve), ...seats.map((seat) => seat.life));
  const minutes = history.firstAt !== null ? Math.max(1, Math.round((endedAt - history.firstAt) / 60_000)) : null;
  return { turns: state.turn, minutes, seats, top };
}

/** An SVG path for a life curve in a box, on the summary's common scale. Lives below zero sit on the floor. */
export function curvePath(curve: readonly number[], top: number, width: number, height: number): string {
  if (curve.length === 0) return "";
  const points = curve.length === 1 ? [curve[0], curve[0]] : curve;
  const step = width / (points.length - 1);
  return points
    .map((life, i) => {
      const y = height - (Math.max(0, Math.min(top, life)) / top) * height;
      return `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

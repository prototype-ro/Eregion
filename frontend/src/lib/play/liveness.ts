/*
 * The table's side of "Limits, liveness and lost games" (docs/play/protocol.md): which seat the table is waiting on
 * and may be nudged, what a nudged player is shown, which refusals end the visit and how each is worded. No DOM, no
 * clock of its own: tested in liveness.test.ts.
 */

import type { CopyKey } from "./copy.ts";
import type { Seat, SeatId, TableState } from "./protocol.ts";

/** A nudge is taken at most once every 20 s; the button rests that long after a press. */
export const NUDGE_EVERY_MS = 20_000;

/**
 * The seat the table is waiting on, for the Nudge action: never the viewer, never a spectator's to press, never while
 * the viewer has a question of their own open. Before the game: the first seat still deciding its opening hand. In
 * the game: the seat with priority, or else the one whose turn it is.
 */
export function waitedSeat(state: TableState | null, you: SeatId | null, asked: boolean, over = false): Seat | null {
  if (!state || you === null || asked || over || state.stage === "over") return null;
  const me = state.seats.find((seat) => seat.id === you);
  if (!me || me.lost) return null;
  if (state.stage === "pregame") {
    return state.seats.find((seat) => seat.id !== you && !seat.lost && (seat.pregame?.state === "deciding" || seat.pregame?.state === "bottom")) ?? null;
  }
  const id = state.prioritySeat ?? state.activeSeat;
  const seat = id === null ? undefined : state.seats.find((one) => one.id === id);
  return seat && seat.id !== you && !seat.lost ? seat : null;
}

/** Whether the Nudge button may be pressed: not again within the bridge's 20 s of the last one sent. */
export function canNudge(lastAt: number | null, now: number): boolean {
  return lastAt === null || now - lastAt >= NUDGE_EVERY_MS;
}

/** What a nudged player is shown: who nudged, and when the adapter starts answering for them. */
export interface Nudged {
  by: SeatId;
  /** The table's own clock (Date.now()) at which `awayInMs` runs out. */
  until: number;
}

/** The `nudged` message as the table keeps it. A time that makes no sense counts as none left. */
export function nudgedFrom(message: { by: SeatId; awayInMs: number }, now: number): Nudged {
  const left = Number.isFinite(message.awayInMs) ? Math.max(0, message.awayInMs) : 0;
  return { by: message.by, until: now + left };
}

/** The time left as "1:05" or "0:09"; "0:00" once it has run out. */
export function countdown(until: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Refusals the table words itself, by the bridge's code. */
const ERROR_COPY: Record<string, CopyKey> = {
  game_lost: "error.gameLost",
  bridge_full: "error.bridgeFull",
  too_many_rooms: "error.tooManyRooms",
  too_many_connections: "error.tooManyConnections",
  flooding: "error.flooding",
  rollback_refused: "error.rollbackRefused",
  request_refused: "error.requestRefused",
  nudge_refused: "nudge.refused",
};

/** The copy key for a refusal the table words itself, or null: then the bridge's own message is shown. */
export function errorCopy(code: string | null): CopyKey | null {
  return code ? (ERROR_COPY[code] ?? null) : null;
}

/** Refusals that close the link for good (the protocol's close-code table): the table stops and says so. */
const FATAL = new Set(["game_lost", "bridge_full", "too_many_rooms", "too_many_connections", "flooding"]);
/** Of those, the ones where the same seat may be tried again later, by the player, never by the table itself. */
const AGAIN = new Set(["bridge_full", "too_many_connections", "flooding"]);

export function isFatal(code: string | null): boolean {
  return !!code && FATAL.has(code);
}

export function mayTryAgain(code: string | null): boolean {
  return !!code && AGAIN.has(code);
}

/** A refusal shown as a quiet note, not as an error: the game goes on exactly as it was. */
export function isQuiet(code: string | null): boolean {
  return code === "nudge_refused";
}

/**
 * Why the take-back offer cannot be asked right now, under hidden steps. A rollback needs priority, and the bridge
 * only asks a seat for priority (a) with something on the stack it can respond to, (b) in its own main phase with an
 * empty stack, (c) in a combat it is part of, or (d) with Hold on. So after the player's own spell:
 *   - in their own turn a priority prompt still comes (the main phase it resolved in, or the one after combat):
 *     "askLater";
 *   - in another player's turn with something still on the stack, one may come (if they can respond): "askLater";
 *   - in another player's turn with an empty stack and Hold off, none comes before the turn (and the offer) ends:
 *     "askNever", said plainly, with the one way there is (Hold).
 */
export function takeBackWhy(at: { canAsk: boolean; ownTurn: boolean; hold: boolean; stackSize: number }): CopyKey | null {
  if (at.canAsk) return null;
  if (at.ownTurn || at.hold || at.stackSize > 0) return "takeBack.askLater";
  return "takeBack.askNever";
}

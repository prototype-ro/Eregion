/*
 * Which part of the table is looked at. There is one table and three kinds of view of it: one seat's table (the local
 * seat's is "my table"), any other player's, and the overview of all of them. This module decides, without drawing
 * anything, where the view should go when the game asks for something, and which seats have news.
 */

import type { ObjectId, Prompt, Seat, SeatId, TableState } from "./protocol.ts";

export type TableView = { kind: "seat"; index: number } | { kind: "overview" };

export const sameView = (a: TableView, b: TableView) => a.kind === b.kind && (a.kind === "overview" || a.index === (b as { index: number }).index);

/** The seat the local player sits at; a spectator stands behind the first seat. */
export function homeIndex(state: TableState, you: SeatId | null): number {
  const index = state.seats.findIndex((seat) => seat.id === you);
  return index < 0 ? 0 : index;
}

/** The seats whose tables hold these objects (battlefield, graveyard, exile, command zone). The stack is on screen in every view. */
function boardsOf(state: TableState, ids: readonly string[], seats: readonly SeatId[] = []): number[] {
  // A choice may name a player as well as a card ("target player"): a seat id among the ids counts as that seat's table.
  const wanted = new Set<string>(ids);
  const named = new Set<string>([...seats, ...ids]);
  const found: number[] = [];
  state.seats.forEach((seat, index) => {
    if (named.has(seat.id) || [seat.battlefield, seat.graveyard, seat.exile, seat.command].some((zone) => zone.some((object) => wanted.has(object.id)))) found.push(index);
  });
  return found;
}

/** Whether any of these objects is a card in the local player's hand. */
function inOwnHand(state: TableState, you: SeatId | null, ids: readonly string[]): boolean {
  const hand = state.seats.find((seat) => seat.id === you)?.hand;
  return !!hand && hand.some((card) => ids.includes(card.id));
}

/**
 * Whether this view draws the local player's hand face up. Only their own table does: at another player's table the
 * hand on show is that player's, as sleeve backs, and over all the tables every hand is backs at its own seat. Another
 * player's cards are never drawn face up, whatever an adapter sends.
 */
export function showsOwnHand(view: TableView, state: TableState | null, you: SeatId | null): boolean {
  if (!state || you === null || view.kind !== "seat") return false;
  return state.seats[view.index]?.id === you;
}

const toBoards = (boards: number[]): TableView | null => (boards.length === 0 ? null : boards.length === 1 ? { kind: "seat", index: boards[0] } : { kind: "overview" });

/**
 * Where "follow the action" takes the view, or null to leave it where it is.
 *
 * A prompt comes first: what the player is asked about is never left out of sight. Choices on one board go to that
 * board, choices spread over several go to the overview. Attacking and blocking are done from the player's own table:
 * attackers stand at the front edge of whoever they attack, so both sides of a combat are on the defender's table.
 * With nothing asked, a combat against someone else is watched at that player's table.
 */
export function actionView(state: TableState, prompt: Prompt | null, you: SeatId | null): TableView | null {
  const home = homeIndex(state, you);
  const mine: TableView = { kind: "seat", index: home };
  if (prompt) {
    switch (prompt.kind) {
      case "mulligan":
      case "attackers":
      case "blockers":
      case "mana":
        return mine;
      case "priority":
        // On the player's own turn their table is where they play. On someone else's they may be watching: stay.
        return state.activeSeat === you && state.combat.length === 0 ? mine : null;
      case "pick":
        // Cards of the player's own hand are only drawn at their own table: a choice among them is made there.
        if (inOwnHand(state, you, prompt.objects)) return mine;
        // Players are chosen where their names are, in the bands: only the cards' tables move the view.
        return toBoards(boardsOf(state, prompt.objects));
      case "order":
        if (inOwnHand(state, you, prompt.objects)) return mine;
        return toBoards(boardsOf(state, prompt.objects));
      case "distribute":
        return toBoards(boardsOf(state, prompt.among));
      default:
        return null;
    }
  }
  if (state.combat.length > 0) {
    const defenders = new Set<number>();
    for (const group of state.combat) {
      const direct = state.seats.findIndex((seat) => seat.id === group.defending);
      const index = direct >= 0 ? direct : state.seats.findIndex((seat) => seat.battlefield.some((object) => object.id === group.defending));
      if (index >= 0) defenders.add(index);
    }
    return toBoards([...defenders]);
  }
  return null;
}

/** The next view when cycling through the players: around the table in turn order, the overview not included. */
export function cycleView(state: TableState, view: TableView, you: SeatId | null, step: 1 | -1): TableView {
  const count = state.seats.length;
  if (count === 0) return view;
  const from = view.kind === "seat" ? view.index : homeIndex(state, you) - step;
  return { kind: "seat", index: (((from + step) % count) + count) % count };
}

const ids = (zone: readonly { id: ObjectId }[]) => zone.map((object) => object.id).join(",");

/** What a seat's table looks like, as one string: when it changes, something happened there. */
export function boardMark(seat: Seat): string {
  return [seat.life, seat.lost, ids(seat.graveyard), ids(seat.exile), ids(seat.command), seat.battlefield.map((object) => `${object.id}${object.tapped ? "t" : ""}${object.damage}${object.power ?? ""}${object.toughness ?? ""}`).join(",")].join("|");
}

/** The seats whose tables changed between two snapshots. */
export function boardNews(before: TableState | null, after: TableState): SeatId[] {
  if (!before) return [];
  const old = new Map(before.seats.map((seat) => [seat.id, boardMark(seat)]));
  return after.seats.filter((seat) => old.has(seat.id) && old.get(seat.id) !== boardMark(seat)).map((seat) => seat.id);
}

/** Whether a view shows a seat's table. */
export const shows = (view: TableView, index: number) => view.kind === "overview" || view.index === index;

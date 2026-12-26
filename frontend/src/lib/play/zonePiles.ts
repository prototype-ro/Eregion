/*
 * The four piles of a seat (graveyard, exile, command zone, library) as the table names them: which pile a point of
 * the ground lies on, whether a pile is named when the pointer is over it, and what the floating name says ("Graveyard
 * · 7", "Maren's exile · 2", "Library · 63", "Commander"). The piles lie on the ground with no frame by default
 * (worlds.ts zoneFrames), so the name is how a player learns which pile is which.
 *
 * No DOM and no drawing: the stages ask `pileUnder` with their own geometry, the label asks `pileText`.
 */

import { t, type CopyKey } from "./copy.ts";
import type { Seat, SeatId, TableState } from "./protocol.ts";

export type PileKind = "graveyard" | "exile" | "command" | "library";

export const PILE_KINDS: readonly PileKind[] = ["graveyard", "exile", "command", "library"];

/** A pile of one seat. */
export interface PileRef {
  seat: SeatId;
  kind: PileKind;
}

/** A pile under the pointer, and the screen point its name is written above (the middle of the pile's far edge). */
export interface PileAt extends PileRef {
  x: number;
  y: number;
}

/** A pile's footprint on the ground, in the units of whoever asks: its middle, its width and its depth. */
export interface PileBox {
  kind: PileKind;
  x: number;
  z: number;
  w: number;
  d: number;
}

/** The pile a ground point lies on, or null. A little slack around each, so the edge of a card counts. */
export function pileUnder(boxes: readonly PileBox[], x: number, z: number, slack = 0): PileKind | null {
  for (const box of boxes) if (Math.abs(x - box.x) <= box.w / 2 + slack && Math.abs(z - box.z) <= box.d / 2 + slack) return box.kind;
  return null;
}

/** How many cards a pile holds. */
export function pileCount(seat: Pick<Seat, "graveyard" | "exile" | "command" | "libraryCount">, kind: PileKind): number {
  return kind === "library" ? seat.libraryCount : seat[kind].length;
}

/**
 * Whether a pile answers the pointer with its name. A pile with cards always does; an empty one only while its frame
 * is drawn, since without frames an empty pile is bare ground and there is nothing to point at.
 */
export function pileNamed(count: number, frames: boolean): boolean {
  return count > 0 || frames;
}

const MINE: Record<PileKind, CopyKey> = { graveyard: "pile.graveyard", exile: "pile.exile", command: "pile.command", library: "pile.library" };
const THEIRS: Record<PileKind, CopyKey> = { graveyard: "pile.graveyard.theirs", exile: "pile.exile.theirs", command: "pile.command.theirs", library: "pile.library.theirs" };

/**
 * The floating name of a pile: what it is, whose when it is not the viewer's (`owner` null means the viewer's own),
 * and how many cards. The command zone is not counted: its cards lie side by side in plain sight.
 */
export function pileLabel(pile: { kind: PileKind; owner: string | null; count: number }): string {
  const name = pile.owner === null ? t(MINE[pile.kind]) : t(THEIRS[pile.kind], { player: pile.owner });
  return pile.kind === "command" || pile.count <= 0 ? name : t("pile.count", { pile: name, count: pile.count });
}

/** The name for a pile of this table as `you` see it, or null when its seat is gone. A watcher owns none. */
export function pileText(state: Pick<TableState, "seats">, you: SeatId | null, pile: PileRef): string | null {
  const seat = state.seats.find((each) => each.id === pile.seat);
  if (!seat) return null;
  return pileLabel({ kind: pile.kind, owner: seat.id === you ? null : seat.name, count: pileCount(seat, pile.kind) });
}

/** Whether two answers name the same pile at the same place: the label is told only when this changes. */
export function samePile(a: PileAt | null, b: PileAt | null): boolean {
  return a === b || (!!a && !!b && a.seat === b.seat && a.kind === b.kind && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1);
}

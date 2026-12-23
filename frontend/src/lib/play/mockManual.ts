/*
 * Manual mode in the mock engine: which actions by hand a snapshot offers, by the bridge's own rule
 * (play-bridge Manual.java, keysFor). The mock carries them out in lib/play/mockGame.ts.
 */

import type { GameObject, ManualKey, SeatId, SeatManualKey, TableState } from "./protocol.ts";

export type MockManualLevel = "relaxed" | "free";

/** The keys of one object in one zone, for this viewer (the bridge's rule, without transform and flip). */
export function mockObjectKeys(object: GameObject, zone: string, zoneIsMine: boolean, viewer: SeatId): ManualKey[] {
  if (object.kind === "ability" || object.kind === "spell" || object.kind === "emblem") return [];
  const hidden = object.faceDown && !object.name;
  const controls = object.controller === viewer;
  const owns = object.owner === viewer;
  const keys: ManualKey[] = [];
  switch (zone) {
    case "hand":
      if (zoneIsMine) keys.push("toBattlefield", "toBattlefieldFaceDown", "toGraveyard", "toExile", "toLibraryTop", "toLibraryBottom", "reveal");
      break;
    case "battlefield":
      keys.push(object.tapped ? "untap" : "tap", "counters");
      if (hidden && !controls) return keys;
      keys.push("toHand", "toGraveyard", "toExile", "toLibraryTop", "toLibraryBottom", "pt", "control");
      if (!object.faceDown) keys.push("tokenCopy");
      if (controls) {
        if (object.faceDown) keys.push("faceUp");
        else if (!object.otherFace) keys.push("faceDown");
      }
      break;
    case "graveyard":
      keys.push("toHand", "toBattlefield", "toExile", "toLibraryTop", "toLibraryBottom", "tokenCopy");
      break;
    case "exile":
      if (hidden && !owns) return keys;
      keys.push("toHand", "toGraveyard", "toBattlefield", "toLibraryTop", "toLibraryBottom", "counters");
      if (!object.faceDown) keys.push("tokenCopy");
      break;
    case "command":
      if (owns && object.kind === "card") keys.push("toHand", "toBattlefield");
      break;
  }
  const enter = keys.indexOf("toBattlefield");
  const back = object.otherFace;
  if (enter >= 0 && !object.faceDown && back && !/Instant|Sorcery/.test(back.typeLine)) keys.splice(enter + 1, 0, "toBattlefieldBack");
  return keys;
}

/** Adds the `manual` fields to a snapshot, as the bridge does when the table is not strict. */
export function annotateManual(state: TableState, viewer: SeatId | null, level: MockManualLevel): TableState {
  if (viewer === null) return state;
  state.manual = { level, ask: level === "relaxed" };
  if (state.stage !== "playing") return state;
  for (const seat of state.seats) {
    const mine = seat.id === viewer;
    const keys: SeatManualKey[] = seat.lost ? [] : ["life", "counters"];
    if (mine && !seat.lost) keys.push("draw", "mill", "scry", "surveil", "shuffle", "untapAll", "token");
    seat.manual = keys;
    for (const zone of ["hand", "battlefield", "graveyard", "exile", "command"] as const) {
      const list = seat[zone];
      if (!list) continue;
      for (const object of list) {
        const objectKeys = seat.lost ? [] : mockObjectKeys(object, zone, mine, viewer);
        if (objectKeys.length > 0) object.manual = objectKeys;
      }
    }
  }
  return state;
}

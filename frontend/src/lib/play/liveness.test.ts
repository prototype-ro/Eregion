import assert from "node:assert/strict";
import { test } from "node:test";
import { t } from "./copy.ts";
import { canNudge, countdown, errorCopy, isFatal, isQuiet, mayTryAgain, NUDGE_EVERY_MS, nudgedFrom, takeBackWhy, waitedSeat } from "./liveness.ts";
import type { Seat, TableState } from "./protocol.ts";
import { sessionReducer, initialSession } from "./session.ts";

function seat(id: string, overrides: Partial<Seat> = {}): Seat {
  return {
    id, name: `P${id}`, userId: null, connected: true, lost: false, life: 40, counters: {}, commanderDamage: {}, manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    handCount: 0, libraryCount: 50, sleeve: null, playmat: null, hand: null, battlefield: [], graveyard: [], exile: [], command: [], ...overrides,
  };
}
const table = (seats: Seat[], patch: Partial<TableState> = {}): TableState => ({ stage: "playing", turn: 3, phase: "main1", step: "Main", activeSeat: "0", prioritySeat: "1", seats, stack: [], combat: [], ...patch });

test("the seat to nudge is the one the table waits on, never the viewer", () => {
  const state = table([seat("0"), seat("1"), seat("2")]);
  assert.equal(waitedSeat(state, "0", false)?.id, "1");
  // The viewer holds priority, or has a question open: nobody to nudge.
  assert.equal(waitedSeat(state, "1", false), null);
  assert.equal(waitedSeat(state, "0", true), null);
  // No priority seat named: the player whose turn it is.
  assert.equal(waitedSeat(table([seat("0"), seat("1")], { prioritySeat: null, activeSeat: "1" }), "0", false)?.id, "1");
  // A spectator, a player who is out, a game that is over: no nudge.
  assert.equal(waitedSeat(state, null, false), null);
  assert.equal(waitedSeat(table([seat("0", { lost: true }), seat("1")]), "0", false), null);
  assert.equal(waitedSeat(state, "0", false, true), null);
  assert.equal(waitedSeat(table([seat("0"), seat("1")], { stage: "over" }), "0", false), null);
  assert.equal(waitedSeat(null, "0", false), null);
});

test("before the game the seat to nudge is one still deciding its opening hand", () => {
  const state = table([seat("0", { pregame: { state: "kept", mulligans: 0 } }), seat("1", { pregame: { state: "kept", mulligans: 0 } }), seat("2", { pregame: { state: "bottom", mulligans: 1 } })], { stage: "pregame", activeSeat: null, prioritySeat: null, phase: null, step: null, turn: 0 });
  assert.equal(waitedSeat(state, "0", false)?.id, "2");
  const all = table([seat("0", { pregame: { state: "kept", mulligans: 0 } }), seat("1", { pregame: { state: "kept", mulligans: 0 } })], { stage: "pregame", activeSeat: null, prioritySeat: null });
  assert.equal(waitedSeat(all, "0", false), null);
});

test("a nudge rests for the bridge's 20 s", () => {
  assert.equal(canNudge(null, 5), true);
  assert.equal(canNudge(1000, 1000 + NUDGE_EVERY_MS - 1), false);
  assert.equal(canNudge(1000, 1000 + NUDGE_EVERY_MS), true);
});

test("the nudged player's countdown comes from awayInMs", () => {
  const nudged = nudgedFrom({ by: "2", awayInMs: 65_000 }, 10_000);
  assert.deepEqual(nudged, { by: "2", until: 75_000 });
  assert.equal(countdown(nudged.until, 10_000), "1:05");
  assert.equal(countdown(nudged.until, 66_001), "0:09");
  assert.equal(countdown(nudged.until, 80_000), "0:00");
  assert.equal(nudgedFrom({ by: "2", awayInMs: Number.NaN }, 10).until, 10);
  assert.equal(nudgedFrom({ by: "2", awayInMs: -5 }, 10).until, 10);
});

test("the refusals of the liveness section are worded by the table, without em-dashes", () => {
  for (const code of ["game_lost", "bridge_full", "too_many_rooms", "too_many_connections", "flooding", "rollback_refused", "request_refused", "nudge_refused"]) {
    const key = errorCopy(code);
    assert.ok(key, code);
    const text = t(key);
    assert.ok(text.length > 20 && !text.includes("\u2014"), code);
  }
  assert.equal(errorCopy("engine_message"), null);
  assert.equal(errorCopy(null), null);
});

test("which refusals end the visit, and which of those the player may try again", () => {
  for (const code of ["game_lost", "bridge_full", "too_many_rooms", "too_many_connections", "flooding"]) assert.equal(isFatal(code), true, code);
  for (const code of ["rollback_refused", "request_refused", "nudge_refused", "cannot_cancel", null]) assert.equal(isFatal(code), false, String(code));
  assert.deepEqual(["game_lost", "bridge_full", "too_many_rooms", "too_many_connections", "flooding"].filter(mayTryAgain), ["bridge_full", "too_many_connections", "flooding"]);
  assert.equal(isQuiet("nudge_refused"), true);
  assert.equal(isQuiet("rollback_refused"), false);
});

test("take back under hidden steps: when it can still be asked, and where it cannot", () => {
  assert.equal(takeBackWhy({ canAsk: true, ownTurn: false, hold: false, stackSize: 0 }), null);
  // Own turn: a main-phase prompt still comes.
  assert.equal(takeBackWhy({ canAsk: false, ownTurn: true, hold: false, stackSize: 0 }), "takeBack.askLater");
  // Another player's turn: only with Hold, or while something is still on the stack to respond to.
  assert.equal(takeBackWhy({ canAsk: false, ownTurn: false, hold: true, stackSize: 0 }), "takeBack.askLater");
  assert.equal(takeBackWhy({ canAsk: false, ownTurn: false, hold: false, stackSize: 2 }), "takeBack.askLater");
  assert.equal(takeBackWhy({ canAsk: false, ownTurn: false, hold: false, stackSize: 0 }), "takeBack.askNever");
});

test("the session ignores beat and nudged: they change nothing the table draws from", () => {
  const ready = sessionReducer(initialSession, { type: "message", message: { t: "hello", protocol: 1, you: "0" } });
  assert.equal(sessionReducer(ready, { type: "message", message: { t: "beat" } }), ready);
  assert.equal(sessionReducer(ready, { type: "message", message: { t: "nudged", by: "1", awayInMs: 9000 } }), ready);
});

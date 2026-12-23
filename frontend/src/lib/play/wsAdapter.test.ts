import assert from "node:assert/strict";
import { test } from "node:test";
import { afterFailure, BEAT_MS, BEAT_SILENCE_MS, beatSilent, FINAL_CLOSE_CODES, retryDelay } from "./wsAdapter.ts";

test("a lost socket is opened again, with a longer wait each time up to a limit", () => {
  assert.equal(afterFailure({ cause: "socket", opened: true, first: false, code: 1006 }), "retry");
  assert.equal(afterFailure({ cause: "socket", opened: true, first: true, code: 1001 }), "retry");
  assert.equal(afterFailure({ cause: "socket", opened: true, first: false }), "retry");
  assert.deepEqual([0, 1, 2, 3, 4, 5, 40].map(retryDelay), [500, 1000, 2000, 4000, 8000, 8000, 8000]);
});

test("a close the bridge means is not fought: no reconnect on the terminal codes", () => {
  // The protocol's close-code table: ticket, seat, a spectator's missing game, flooding, the three limits, a lost room, a full bridge.
  const terminal = [4401, 4403, 4404, 4428, 4429, 4430, 4431, 4500, 4503];
  assert.deepEqual([...FINAL_CLOSE_CODES].sort(), terminal);
  for (const code of terminal) {
    assert.equal(afterFailure({ cause: "socket", opened: true, first: false, code }), "stop", String(code));
    assert.equal(afterFailure({ cause: "socket", opened: true, first: true, code }), "stop", String(code));
  }
});

test("4408 beat_missed and 1013 are opened again: the page slept, or read too slowly", () => {
  for (const code of [4408, 1013]) {
    assert.equal(afterFailure({ cause: "socket", opened: true, first: false, code }), "retry", String(code));
    assert.equal(afterFailure({ cause: "socket", opened: true, first: true, code }), "retry", String(code));
  }
});

test("the heartbeat is inside the protocol's 15 to 20 s, and silence through three beats gives the link up", () => {
  assert.ok(BEAT_MS >= 15_000 && BEAT_MS <= 20_000);
  // Well inside the bridge's own 100 s, so the table notices first.
  assert.ok(BEAT_SILENCE_MS > 2 * BEAT_MS && BEAT_SILENCE_MS < 100_000);
  assert.equal(beatSilent(1000, 1000 + BEAT_MS), false);
  assert.equal(beatSilent(1000, 1000 + BEAT_SILENCE_MS), false);
  assert.equal(beatSilent(1000, 1001 + BEAT_SILENCE_MS), true);
});

test("4409, the seat opened somewhere else: wait for the player, never reconnect by itself", () => {
  assert.equal(afterFailure({ cause: "socket", opened: true, first: false, code: 4409 }), "elsewhere");
  assert.equal(afterFailure({ cause: "socket", opened: true, first: true, code: 4409 }), "elsewhere");
});

test("the first connection that never opens fails plainly, so the table can say why", () => {
  assert.equal(afterFailure({ cause: "socket", opened: false, first: true, code: 1006 }), "reject");
  assert.equal(afterFailure({ cause: "ticket", opened: false, first: true }), "reject");
});

test("a ticket that cannot be fetched during a reconnect is tried again like a lost socket", () => {
  assert.equal(afterFailure({ cause: "ticket", opened: false, first: false }), "retry");
  // A socket that never opened on a reconnect, too.
  assert.equal(afterFailure({ cause: "socket", opened: false, first: false, code: 1006 }), "retry");
});

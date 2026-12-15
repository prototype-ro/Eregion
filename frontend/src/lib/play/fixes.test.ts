import { test } from "node:test";
import assert from "node:assert/strict";
import { initialSession, sessionReducer } from "./session.ts";
import { togglePick } from "./selection.ts";
import { usable } from "./wsAdapter.ts";
import { boardMark } from "./views.ts";
import type { Prompt, Seat } from "./protocol.ts";

test("a prompt does not survive a lost connection", () => {
  const prompt = { id: "p1", kind: "priority" } as unknown as Prompt;
  const open = sessionReducer({ ...initialSession, ready: true, link: "open" }, { type: "message", message: { t: "prompt", prompt } });
  assert.equal(open.prompt?.id, "p1");
  assert.equal(sessionReducer(open, { type: "link", status: "connecting" }).prompt, null);
  assert.equal(sessionReducer(open, { type: "link", status: "closed" }).prompt, null);
  assert.equal(sessionReducer(open, { type: "link", status: "open" }).prompt?.id, "p1");
});

test("nothing can be picked when the maximum is zero", () => {
  assert.deepEqual(togglePick([], "a", 0), []);
  assert.deepEqual(togglePick([], "a", 1), ["a"]);
});

test("frames that would break the table are dropped", () => {
  assert.equal(usable({ t: "state" }), false);
  assert.equal(usable({ t: "state", state: {} }), false);
  assert.equal(usable({ t: "state", state: { seats: [], stack: [], combat: [] } }), true);
  assert.equal(usable({ t: "prompt", prompt: null }), true);
  assert.equal(usable({ t: "prompt", prompt: { kind: "pick" } }), false);
  assert.equal(usable({ t: "log", seq: 1, text: "x" }), true);
  assert.equal(usable("state"), false);
  assert.equal(usable(null), false);
});

test("cards swapping between graveyard and exile count as news", () => {
  const seat = (graveyard: string, exile: string) => ({ life: 40, lost: false, graveyard: [{ id: graveyard }], exile: [{ id: exile }], command: [], battlefield: [] }) as unknown as Seat;
  assert.notEqual(boardMark(seat("a", "b")), boardMark(seat("b", "a")));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prompt } from "./protocol.ts";
import { answerFor, distributeRow, startSelection } from "./selection.ts";

type Distribute = Extract<Prompt, { kind: "distribute" }>;
const prompt = (over: Partial<Distribute>): Distribute => ({ id: "p", text: "", source: null, cancellable: false, kind: "distribute", total: 5, among: ["a", "b"], min: 0, ...over });

test("two blockers: the engine's starting amounts are used and can be confirmed", () => {
  const p = prompt({ totalMin: 5, limits: [{ min: 0, max: 5, start: 3 }, { min: 0, max: 5, start: 2 }] });
  const selection = startSelection(p);
  assert.deepEqual(selection.amounts, { a: 3, b: 2 });
  assert.deepEqual(answerFor(p, selection), { kind: "distribute", amounts: { a: 3, b: 2 } });
});

test("trample: less than the total may go to the blocker, the rest to the player", () => {
  const p = prompt({ total: 5, totalMin: 5, among: ["blocker", "seat2"], limits: [{ min: 2, max: 5, start: 2 }, { min: 0, max: 3, start: 3 }] });
  const selection = { ...startSelection(p), amounts: { blocker: 2, seat2: 3 } };
  assert.ok(answerFor(p, selection));
  assert.equal(answerFor(p, { ...selection, amounts: { blocker: 1, seat2: 4 } }), null); // under the blocker's least, over the player's most
});

test("a sum under the total is an answer when the engine allows it", () => {
  const p = prompt({ total: 5, totalMin: 0, limits: [{ min: 0, max: 5, start: 0 }, { min: 0, max: 5, start: 0 }] });
  assert.ok(answerFor(p, { ...startSelection(p), amounts: { a: 1, b: 0 } }));
});

test("starts that do not add up are repaired from the least amounts", () => {
  const p = prompt({ total: 5, totalMin: 5, limits: [{ min: 1, max: 5, start: 0 }, { min: 1, max: 2, start: 0 }] });
  assert.deepEqual(startSelection(p).amounts, { a: 4, b: 1 });
});

test("an older bridge without limits behaves as before", () => {
  const p = prompt({ total: 5, among: ["a", "b", "c"], min: 1 });
  assert.deepEqual(startSelection(p).amounts, { a: 3, b: 1, c: 1 });
  assert.deepEqual(distributeRow(p, 1), { min: 1, max: 5, start: 1 });
});

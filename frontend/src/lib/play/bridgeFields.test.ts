import assert from "node:assert/strict";
import { test } from "node:test";
import { keyOutcome, promptLines, shouldAutoPay, stripSelected } from "./flow.ts";
import type { Prompt } from "./protocol.ts";
import { answerFor, chooseKey, keyCounts, keepSelection, setKeyCount, startSelection } from "./selection.ts";

test("held: a question carrying held is never paid for the player either", () => {
  const mountain = { typeLine: "Basic Land — Mountain", rulesText: "({T}: Add {R}.)" };
  const mana = { id: "m1", kind: "mana", text: "", source: null, cancellable: true, cost: "{R}", payable: ["a"], pool: [] } as Prompt;
  const input = { enabled: true, byHand: false, tried: false, sources: [mountain], pool: {} };
  assert.equal(shouldAutoPay({ ...input, prompt: mana }), true);
  assert.equal(shouldAutoPay({ ...input, prompt: { ...mana, held: true } as unknown as Prompt }), false);
});

const modes = (extra: Partial<Extract<Prompt, { kind: "choice" }>> = {}): Extract<Prompt, { kind: "choice" }> => ({
  id: "c1",
  kind: "choice",
  text: "Choose three. You may choose the same mode more than once.",
  source: null,
  cancellable: true,
  options: [
    { key: "k1", label: "1 damage to each creature" },
    { key: "k2", label: "2 damage to each opponent" },
    { key: "k3", label: "Destroy target artifact" },
  ],
  min: 3,
  max: 3,
  ...extra,
});

test("repeats: a mode can be taken more than once, up to max keys in all", () => {
  const prompt = modes({ repeats: true });
  let keys: string[] = [];
  keys = chooseKey(prompt, keys, "k2");
  keys = chooseKey(prompt, keys, "k2");
  keys = chooseKey(prompt, keys, "k2");
  assert.deepEqual(keys, ["k2", "k2", "k2"]);
  // Full: a fourth press changes nothing.
  assert.deepEqual(chooseKey(prompt, keys, "k1"), ["k2", "k2", "k2"]);
  assert.deepEqual(keyCounts(keys), { k2: 3 });
  // Steppers: down one, then another mode up.
  keys = setKeyCount(keys, "k2", 2, prompt.max);
  keys = setKeyCount(keys, "k1", 5, prompt.max);
  assert.deepEqual(keys.slice().sort(), ["k1", "k2", "k2"]);
  assert.deepEqual(answerFor(prompt, { ...startSelection(prompt), keys }), { kind: "choice", keys });
  // Fewer than min is not an answer yet.
  assert.equal(answerFor(prompt, { ...startSelection(prompt), keys: ["k2", "k2"] }), null);
  // A prompt that comes back after a refusal keeps the repeated keys.
  assert.deepEqual(keepSelection(prompt, { ...startSelection(prompt), keys: ["k2", "k2", "k3"] }).keys, ["k2", "k2", "k3"]);
});

test("repeats off: an option is in or out", () => {
  const prompt = modes({ min: 1, max: 2 });
  let keys = chooseKey(prompt, [], "k1");
  keys = chooseKey(prompt, keys, "k1");
  assert.deepEqual(keys, []);
  keys = chooseKey(prompt, chooseKey(prompt, chooseKey(prompt, [], "k1"), "k2"), "k3");
  assert.deepEqual(keys, ["k1", "k2"]);
});

test("min 0: no keys is the answer 'choose none'; elsewhere it is no answer", () => {
  const none = modes({ min: 0, max: 3 });
  assert.deepEqual(answerFor(none, startSelection(none)), { kind: "choice", keys: [] });
  // Enter answers it, the same as the confirm.
  assert.deepEqual(keyOutcome(none, startSelection(none), { key: "Enter", code: "Enter", shift: false }), { do: "answer", answer: { kind: "choice", keys: [] } });
  const some = modes({ min: 1, max: 3 });
  assert.equal(answerFor(some, startSelection(some)), null);
  assert.equal(keyOutcome(some, startSelection(some), { key: "Enter", code: "Enter", shift: false }), null);
});

test("choose up to one (min 0, max 1, a colour of Command Tower): a number answers at once", () => {
  const colour = modes({ min: 0, max: 1, options: [{ key: "W", label: "White" }, { key: "B", label: "Black" }] });
  assert.deepEqual(keyOutcome(colour, startSelection(colour), { key: "2", code: "Digit2", shift: false }), { do: "answer", answer: { kind: "choice", keys: ["B"] } });
});

test("the engine's static count is taken out of a choice's words", () => {
  assert.equal(stripSelected("Choose three (selected 0 of 3, min 3)"), "Choose three");
  assert.equal(promptLines("Choose modes (selected 1 of 3)\nMore").title, "Choose modes");
  assert.equal(stripSelected("Plain words"), "Plain words");
});

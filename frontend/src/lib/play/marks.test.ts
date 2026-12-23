import assert from "node:assert/strict";
import { test } from "node:test";
import { cardMarks, marksKey, tabHeight } from "./marks.ts";
import { WORLDS, worldVars } from "./worlds.ts";

const card = (patch: Partial<Parameters<typeof cardMarks>[0]> = {}) => ({ power: null, toughness: null, loyalty: null, counters: {}, damage: 0, ...patch });

test("a creature as printed shows its numbers plainly, and nothing else", () => {
  assert.deepEqual(cardMarks(card({ power: "4", toughness: "4" })), { figure: { text: "4/4", tone: "plain" }, counters: [] });
  assert.deepEqual(cardMarks(card()), { figure: null, counters: [] });
});

test("+1/+1 counters raise the figure and hang on the left as one tab", () => {
  const marks = cardMarks(card({ power: "3", toughness: "3", counters: { "+1/+1": 2, charge: 0 } }));
  assert.deepEqual(marks.figure, { text: "3/3", tone: "raised" });
  assert.deepEqual(marks.counters, [{ name: "+1/+1", count: 2, plus: true }]);
});

test("damage shows the toughness that is left, and wins over raised", () => {
  assert.deepEqual(cardMarks(card({ power: "5", toughness: "5", damage: 3 })).figure, { text: "5/2", tone: "hurt" });
  assert.deepEqual(cardMarks(card({ power: "5", toughness: "5", damage: 9, counters: { "+1/+1": 1 } })).figure, { text: "5/0", tone: "hurt" });
  assert.deepEqual(cardMarks(card({ power: "*", toughness: "*", damage: 1 })).figure, { text: "*/*", tone: "hurt" });
});

test("with the printed values, anything above them is raised, whatever raised it", () => {
  // An Equipment or a pump: no counter to see.
  assert.deepEqual(cardMarks(card({ power: "4", toughness: "1", basePower: "2", baseToughness: "1" })).figure, { text: "4/1", tone: "raised" });
  assert.deepEqual(cardMarks(card({ power: "2", toughness: "5", basePower: "2", baseToughness: "2" })).figure, { text: "2/5", tone: "raised" });
  assert.deepEqual(cardMarks(card({ power: "4", toughness: "4", basePower: "2", baseToughness: "2", counters: { "+1/+1": 2 } })).figure, { text: "4/4", tone: "raised" });
  // One side up and one down: raised.
  assert.deepEqual(cardMarks(card({ power: "3", toughness: "1", basePower: "2", baseToughness: "2" })).figure, { text: "3/1", tone: "raised" });
});

test("with the printed values, a creature below them is lowered, and one that matches them is plain", () => {
  assert.deepEqual(cardMarks(card({ power: "2", toughness: "2", basePower: "3", baseToughness: "3", counters: { "-1/-1": 1 } })).figure, { text: "2/2", tone: "lowered" });
  assert.deepEqual(cardMarks(card({ power: "0", toughness: "3", basePower: "1", baseToughness: "3" })).figure, { text: "0/3", tone: "lowered" });
  assert.deepEqual(cardMarks(card({ power: "-1", toughness: "2", basePower: "1", baseToughness: "2" })).figure, { text: "-1/2", tone: "lowered" });
  assert.deepEqual(cardMarks(card({ power: "3", toughness: "3", basePower: "3", baseToughness: "3" })).figure, { text: "3/3", tone: "plain" });
  // A +1/+1 counter cancelled by a -1/-1 effect: the printed values say it is as printed.
  assert.deepEqual(cardMarks(card({ power: "3", toughness: "3", basePower: "3", baseToughness: "3", counters: { "+1/+1": 1 } })).figure?.tone, "plain");
});

test("damage wins over raised and lowered, and the toughness left is never below 0", () => {
  assert.deepEqual(cardMarks(card({ power: "4", toughness: "4", basePower: "2", baseToughness: "2", damage: 1 })).figure, { text: "4/3", tone: "hurt" });
  assert.deepEqual(cardMarks(card({ power: "2", toughness: "2", basePower: "3", baseToughness: "3", damage: 1 })).figure, { text: "2/1", tone: "hurt" });
  assert.deepEqual(cardMarks(card({ power: "2", toughness: "1", basePower: "2", baseToughness: "1", damage: 1 })).figure, { text: "2/0", tone: "hurt" });
  assert.deepEqual(cardMarks(card({ power: "2", toughness: "1", basePower: "2", baseToughness: "1", damage: 4 })).figure, { text: "2/0", tone: "hurt" });
  assert.deepEqual(cardMarks(card({ power: "2", toughness: "-1", damage: 2 })).figure, { text: "2/0", tone: "hurt" });
});

test("without the printed values the counter rule stays", () => {
  assert.equal(cardMarks(card({ power: "3", toughness: "3", basePower: null, baseToughness: null, counters: { "+1/+1": 1 } })).figure?.tone, "raised");
  assert.equal(cardMarks(card({ power: "3", toughness: "3", basePower: null, baseToughness: null })).figure?.tone, "plain");
  assert.equal(cardMarks(card({ power: "3", toughness: "3", counters: { "-1/-1": 1 } })).figure?.tone, "plain");
  // A "*" has nothing printed to compare with; a side that can be compared still is.
  assert.equal(cardMarks(card({ power: "*", toughness: "*", basePower: null, baseToughness: null, counters: { p1p1: 1 } })).figure?.tone, "raised");
  assert.equal(cardMarks(card({ power: "*", toughness: "5", basePower: null, baseToughness: "4" })).figure?.tone, "raised");
  assert.equal(cardMarks(card({ power: "2", toughness: "2", basePower: "*", baseToughness: "" })).figure?.tone, "plain");
});

test("the key tells lowered from plain", () => {
  const plain = cardMarks(card({ power: "2", toughness: "2", basePower: "2", baseToughness: "2" }));
  const lowered = cardMarks(card({ power: "2", toughness: "2", basePower: "3", baseToughness: "3" }));
  assert.notEqual(marksKey(plain), marksKey(lowered));
});

test("loyalty and defense use the same tab, and are not repeated as counters", () => {
  assert.deepEqual(cardMarks(card({ loyalty: "4", counters: { loyalty: 4 } })), { figure: { text: "4", tone: "plain" }, counters: [] });
  assert.deepEqual(cardMarks(card({ counters: { Defense: 5, charge: 1 } })), { figure: { text: "5", tone: "plain" }, counters: [{ name: "charge", count: 1, plus: false }] });
});

test("other counters are one tab for each kind, in the order given", () => {
  const marks = cardMarks(card({ counters: { charge: 3, age: 1 } }));
  assert.equal(marks.figure, null);
  assert.deepEqual(marks.counters.map((one) => [one.name, one.count, one.plus]), [["charge", 3, false], ["age", 1, false]]);
});

test("the key changes when the marks do", () => {
  const a = cardMarks(card({ power: "2", toughness: "2" }));
  const b = cardMarks(card({ power: "2", toughness: "2", damage: 1 }));
  const c = cardMarks(card({ power: "2", toughness: "2", counters: { charge: 1 } }));
  assert.equal(marksKey(a), marksKey(cardMarks(card({ power: "2", toughness: "2" }))));
  assert.notEqual(marksKey(a), marksKey(b));
  assert.notEqual(marksKey(a), marksKey(c));
});

test("a tab stays readable on a card at half size", () => {
  assert.ok(tabHeight(45, false) >= 17);
  assert.ok(tabHeight(24, true) >= 15);
  assert.ok(tabHeight(400, false) <= 28);
  assert.ok(tabHeight(100, false) > tabHeight(60, false));
});

test("every world lends the interface a light, a fire and a shadow", () => {
  for (const world of WORLDS) {
    assert.match(world.accent, /^#[0-9a-f]{6}$/);
    assert.match(world.hot, /^#[0-9a-f]{6}$/);
    assert.equal(world.deep.length, 3);
    assert.ok(world.deep.every((part) => part >= 0 && part <= 40), `${world.key} shadow is dark`);
    assert.deepEqual(Object.keys(worldVars(world)), ["--w-accent", "--w-hot", "--w-deep"]);
  }
  assert.equal(worldVars(WORLDS.find((world) => world.key === "drevan")!)["--w-deep"], "18, 11, 8");
});

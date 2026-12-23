import assert from "node:assert/strict";
import { test } from "node:test";
import { markOf, plainLabel, searchOptions, splitChoice, subtypesOf } from "./longChoice.ts";
import type { GameObject, Seat } from "./protocol.ts";

const card = (name: string, typeLine: string, over: Partial<GameObject> = {}): GameObject => ({
  id: name,
  name,
  faceDown: false,
  kind: "card",
  typeLine,
  manaCost: "",
  rulesText: "",
  power: null,
  toughness: null,
  loyalty: null,
  owner: "me",
  controller: "me",
  tapped: false,
  summoningSick: false,
  counters: {},
  damage: 0,
  attachedTo: null,
  targets: [],
  isCommander: false,
  image: null,
  canAct: false,
  ...over,
});
const seat = (over: Partial<Seat>): Seat =>
  ({ id: "me", name: "Me", life: 40, counters: {}, commanderDamage: {}, manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, handCount: 0, libraryCount: 60, sleeve: null, playmat: null, hand: [], battlefield: [], graveyard: [], exile: [], command: [], connected: true, lost: false, ...over }) as unknown as Seat;
const TYPES = ["Advisor", "Angel", "Demon", "Dragon", "Goblin", "Human", "Time Lord", "Warrior", "Zombie"].map((label) => ({ key: label, label }));

test("the subtypes are what follows the type line's dash", () => {
  assert.equal(subtypesOf("Legendary Creature \u2014 Human Warrior"), "Human Warrior");
  assert.equal(subtypesOf("Creature - Goblin"), "Goblin");
  assert.equal(subtypesOf("Instant"), "");
});

test("the player's own creature types come first, the most common first, from every zone the table can see", () => {
  const me = seat({
    command: [card("Kaalia of the Vast", "Legendary Creature \u2014 Human Cleric")],
    battlefield: [card("Angel A", "Creature \u2014 Angel"), card("Angel B", "Creature \u2014 Angel Warrior")],
    hand: [card("Demon", "Creature \u2014 Demon"), card("Bolt", "Instant")],
    graveyard: [card("Dragon", "Creature \u2014 Dragon")],
  });
  const { yours, label } = splitChoice(TYPES, me, "Choose a creature type");
  assert.equal(label, "Your types");
  assert.deepEqual(
    yours.map((one) => one.key),
    ["Angel", "Demon", "Dragon", "Human", "Warrior"],
  );
});

test("a type of two words counts, and a word inside another type does not", () => {
  const me = seat({ battlefield: [card("The Doctor", "Legendary Creature \u2014 Time Lord Doctor"), card("Lord", "Creature \u2014 Elf")] });
  assert.deepEqual(
    splitChoice(TYPES, me, "Choose a creature type").yours.map((one) => one.key),
    ["Time Lord"],
  );
});

test("another player's cards on the player's side are not theirs; no seat gives no group", () => {
  const me = seat({ battlefield: [card("Stolen", "Creature \u2014 Zombie", { owner: "you", controller: "you" })] });
  assert.deepEqual(splitChoice(TYPES, me).yours, []);
  assert.deepEqual(splitChoice(TYPES, null).yours, []);
});

test("a choice of card names groups the player's own cards", () => {
  const names = ["Lightning Bolt", "Shock", "Counterspell"].map((label) => ({ key: label, label }));
  const me = seat({ hand: [card("Shock", "Instant")] });
  const split = splitChoice(names, me, "Choose a card name");
  assert.equal(split.label, "Your cards");
  assert.deepEqual(
    split.yours.map((one) => one.key),
    ["Shock"],
  );
});

test("search finds what starts with the words first, then what holds them", () => {
  assert.deepEqual(
    searchOptions(TYPES, "xyz").map((one) => one.key),
    [],
  );
  assert.deepEqual(
    searchOptions(TYPES, "d").map((one) => one.key),
    ["Demon", "Dragon", "Advisor", "Time Lord"],
  );
  assert.equal(searchOptions(TYPES, "  ").length, TYPES.length);
});

test("the engine's own mark of the player's types counts, and is read without it", () => {
  const options = [{ key: "Robot", label: "Robot" }, { key: "Goblin", label: "Goblin (opponent)" }, { key: "Cat", label: "Cat (me)" }, { key: "Human", label: "Human" }];
  const me = seat({ command: [card("Kaalia of the Vast", "Legendary Creature - Human Cleric")], hand: [card("Lions", "Creature - Cat")] });
  // Cat twice (in hand, and marked by the engine), Human once.
  assert.deepEqual(
    splitChoice(options, me, "Choose a creature type").yours.map((one) => one.key),
    ["Cat", "Human"],
  );
  assert.deepEqual(splitChoice(options, seat({}), "Choose a creature type").yours.map((one) => one.key), ["Cat"]);
  assert.deepEqual(markOf("Goblin (opponent)"), { word: "goblin", mark: "opponent" });
  assert.equal(plainLabel("Cat (me)"), "Cat");
  assert.equal(plainLabel("Goblin (opponent)"), "Goblin (opponent)");
});

test("the bridge's suggestions come first, in its order, before what the table can see", () => {
  const options = ["Angel", "Cat", "Demon", "Human"].map((label) => ({ key: label, label }));
  const split = splitChoice(options, null, "Choose a creature type", ["Demon", "Angel"]);
  assert.deepEqual(split.yours.map((one) => one.key), ["Demon", "Angel"]);
});

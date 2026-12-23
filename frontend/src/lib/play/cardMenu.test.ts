import assert from "node:assert/strict";
import { test } from "node:test";
import { cardMenu, faceUp, hasOtherFace } from "./cardMenu.ts";
import type { GameObject, Prompt } from "./protocol.ts";
import { startSelection } from "./selection.ts";

const card = (over: Partial<GameObject> = {}): GameObject => ({
  id: "c1",
  name: "Lightning Bolt",
  faceDown: false,
  kind: "card",
  typeLine: "Instant",
  manaCost: "{R}",
  rulesText: "Lightning Bolt deals 3 damage to any target.",
  power: null,
  toughness: null,
  loyalty: null,
  owner: "1",
  controller: "1",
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
const base = { id: "p1", text: "", source: null, cancellable: false } as const;
const priority: Prompt = { ...base, kind: "priority", canPass: true, passUntil: ["nextStep"] };
const keys = (entries: { key: string }[]) => entries.map((entry) => entry.key);

test("with nothing asked, a card can only be read", () => {
  const entries = cardMenu({ object: card(), zone: "graveyard", prompt: null, selection: startSelection(null), autoPay: true });
  assert.deepEqual(keys(entries), ["inspect", "inspect:text"]);
});

test("a card the engine lets the player cast offers the cast, the cast that holds priority and the cast paid by hand", () => {
  const entries = cardMenu({ object: card({ canAct: true }), zone: "hand", prompt: priority, selection: startSelection(priority), autoPay: true });
  assert.deepEqual(keys(entries), ["act", "act:hold", "act:byHand", "inspect", "inspect:text"]);
  assert.deepEqual(entries[0].run, { do: "act" });
  assert.deepEqual(entries[1].run, { do: "act", hold: true });
  assert.deepEqual(entries[2].run, { do: "act", byHand: true });
  // Not lit: nothing to do with it.
  assert.deepEqual(keys(cardMenu({ object: card(), zone: "hand", prompt: priority, selection: startSelection(priority), autoPay: true })), ["inspect", "inspect:text"]);
});

test("each ability the engine lists is its own entry, sent back by its key", () => {
  const object = card({ canAct: true, typeLine: "Artifact", actions: [{ key: "a1", label: "{T}: Add {C}{C}." }, { key: "a2", label: "{2}, {T}: Draw a card." }] });
  const entries = cardMenu({ object, zone: "battlefield", prompt: priority, selection: startSelection(priority), autoPay: true });
  assert.deepEqual(keys(entries), ["act:a1", "act:a2", "inspect", "inspect:text"]);
  assert.deepEqual(entries[1].run, { do: "act", ability: "a2" });
  assert.equal(entries[1].engine, true);
  // One ability: holding priority uses it.
  const one = cardMenu({ object: { ...object, actions: [{ key: "a2", label: "Draw" }] }, zone: "battlefield", prompt: priority, selection: startSelection(priority), autoPay: true });
  assert.deepEqual(one.find((entry) => entry.key === "act:hold")?.run, { do: "act", ability: "a2", hold: true });
});

test("a land is played, never held on the stack nor paid by hand", () => {
  const land = card({ canAct: true, typeLine: "Basic Land — Forest", rulesText: "" });
  assert.deepEqual(keys(cardMenu({ object: land, zone: "hand", prompt: priority, selection: startSelection(priority), autoPay: true })), ["act", "inspect"]);
});

test("attack, block, mana and picks toggle what a left click does", () => {
  const attackers: Prompt = { ...base, kind: "attackers", canAttack: ["c1"], defenders: ["2"] };
  const selection = startSelection(attackers);
  assert.equal(cardMenu({ object: card(), zone: "battlefield", prompt: attackers, selection, autoPay: true })[0].label, "Attack");
  assert.equal(cardMenu({ object: card(), zone: "battlefield", prompt: attackers, selection: { ...selection, attacks: { c1: "2" } }, autoPay: true })[0].label, "Hold back");
  assert.deepEqual(cardMenu({ object: card(), zone: "battlefield", prompt: attackers, selection, autoPay: true })[0].run, { do: "choose" });
  const blockers: Prompt = { ...base, kind: "blockers", canBlock: ["c1"], attackers: ["x"] };
  assert.equal(cardMenu({ object: card(), zone: "battlefield", prompt: blockers, selection: startSelection(blockers), autoPay: true })[0].label, "Block");
  const mana: Prompt = { ...base, kind: "mana", cost: "{R}", payable: ["c1"], pool: [] };
  assert.equal(cardMenu({ object: card(), zone: "battlefield", prompt: mana, selection: startSelection(mana), autoPay: true })[0].label, "Tap for mana");
  // A card that is not eligible gets no entry for it.
  assert.deepEqual(keys(cardMenu({ object: card({ id: "other" }), zone: "battlefield", prompt: mana, selection: startSelection(mana), autoPay: true })), ["inspect", "inspect:text"]);
  // The mulligan's cards to the bottom are hand cards in an ordinary pick.
  const bottom: Prompt = { ...base, kind: "pick", min: 1, max: 1, objects: ["c1"], seats: [], optional: false, shown: [], purpose: "mulliganBottom" };
  assert.equal(cardMenu({ object: card(), zone: "hand", prompt: bottom, selection: startSelection(bottom), autoPay: true })[0].label, "Choose");
});

test("a two-faced card offers its other face, named for the face that is up", () => {
  const image = { setCode: "isd", collectorNumber: "51", normal: "front.jpg", artCrop: null, back: "back.jpg" };
  const front = card({ image: { ...image, face: "front" } });
  assert.equal(hasOtherFace(front), true);
  assert.equal(faceUp(front), "front");
  assert.equal(cardMenu({ object: front, zone: "battlefield", prompt: null, selection: startSelection(null), autoPay: true }).find((entry) => entry.key === "inspect:back")?.label, "Show back face");
  const flipped = card({ image: { ...image, face: "back" } });
  assert.equal(cardMenu({ object: flipped, zone: "battlefield", prompt: null, selection: startSelection(null), autoPay: true }).find((entry) => entry.key === "inspect:back")?.label, "Show front face");
  // An adventure: no second picture, but the engine sends the other face's words.
  const adventure = card({ otherFace: { name: "Stomp", typeLine: "Instant — Adventure", manaCost: "{1}{R}", rulesText: "Stomp deals 2 damage to any target.", power: null, toughness: null, loyalty: null } });
  assert.equal(hasOtherFace(adventure), true);
  assert.equal(hasOtherFace(card()), false);
});

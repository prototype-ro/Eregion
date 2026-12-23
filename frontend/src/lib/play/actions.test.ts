import assert from "node:assert/strict";
import { test } from "node:test";
import { aboutTop, announcements, arcPoints, engineLost, fizzled, offerStands, secondsLeft, pileMarks, returnedToHand, castingSpot, dropsOnField, groupPiles, isColourChoice, isHandDiscard, liftsOnClick, liftVerb, loadTokenStacks, manaColourOf, overLimit, ownResolved, pileAttackers, pileKey, pileMap, planSpot, setPileAttack, stackKind } from "./actions.ts";
import type { GameObject, Prompt, TableState } from "./protocol.ts";
import { leftTop as leftTopOf } from "./actions.ts";

let next = 0;
const obj = (over: Partial<GameObject> = {}): GameObject => ({
  id: `o${(next += 1)}`,
  name: "Treasure",
  faceDown: false,
  kind: "token",
  typeLine: "Token Artifact — Treasure",
  manaCost: "",
  rulesText: "",
  power: null,
  toughness: null,
  loyalty: null,
  owner: "0",
  controller: "0",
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

test("token piles: identical non-creature tokens stack, creatures and differences stay apart", () => {
  const a = obj();
  const b = obj();
  const c = obj();
  const tapped = obj({ tapped: true });
  const other = obj({ controller: "1" });
  const soldier1 = obj({ name: "Soldier", typeLine: "Token Creature — Soldier", power: "1", toughness: "1" });
  const soldier2 = obj({ name: "Soldier", typeLine: "Token Creature — Soldier", power: "1", toughness: "1" });
  const card = obj({ kind: "card", name: "Sol Ring", typeLine: "Artifact" });
  const field = [a, soldier1, b, tapped, c, other, soldier2, card];
  const piles = groupPiles(field, "noncreature");
  assert.equal(piles.length, 1);
  assert.deepEqual(piles[0].ids, [a.id, b.id, c.id]);
  assert.equal(piles[0].top, a.id);
  // "all" stacks the creature tokens too; "spread" nothing.
  assert.equal(groupPiles(field, "all").length, 2);
  assert.equal(groupPiles(field, "spread").length, 0);
  // The viewer's own choice for a name wins over the setting, both ways.
  assert.equal(groupPiles(field, "noncreature", { Treasure: "spread" }).length, 0);
  assert.equal(groupPiles(field, "noncreature", { Soldier: "stack" }).length, 2);
  // The drawing's map: the top token, and the rest under it.
  assert.deepEqual(pileMap(piles).get(a.id), [b.id, c.id]);
});

test("token piles: counters, damage, attachments and attacking split a pile", () => {
  const plain = obj({ name: "Clue", typeLine: "Token Artifact — Clue" });
  const countered = obj({ name: "Clue", typeLine: "Token Artifact — Clue", counters: { charge: 1 } });
  const carried = obj({ name: "Clue", typeLine: "Token Artifact — Clue" });
  const aura = obj({ kind: "card", name: "Aura", typeLine: "Enchantment — Aura", attachedTo: carried.id });
  const twin = obj({ name: "Clue", typeLine: "Token Artifact — Clue" });
  assert.notEqual(pileKey(plain, false), pileKey(countered, false));
  assert.notEqual(pileKey(plain, false), pileKey(plain, true));
  const piles = groupPiles([plain, countered, carried, aura, twin], "noncreature");
  assert.deepEqual(piles.map((pile) => pile.ids), [[plain.id, twin.id]]);
});

test("token piles: attacking with N of a pile sends N attacker ids", () => {
  const goblins = [1, 2, 3, 4].map(() => obj({ name: "Goblin", typeLine: "Token Creature — Goblin", power: "1", toughness: "1" }));
  const [pile] = groupPiles(goblins, "all");
  const can = goblins.slice(0, 3).map((one) => one.id);
  assert.deepEqual(pileAttackers(pile, can, 2), can.slice(0, 2));
  assert.deepEqual(pileAttackers(pile, can, 9), can);
  const lone = obj({ name: "Dragon", kind: "card" });
  let attacks: Record<string, string> = { [lone.id]: "1" };
  attacks = setPileAttack(attacks, pile, can, 2, "2");
  assert.deepEqual(attacks, { [lone.id]: "1", [can[0]]: "2", [can[1]]: "2" });
  attacks = setPileAttack(attacks, pile, can, 0, "2");
  assert.deepEqual(attacks, { [lone.id]: "1" });
  assert.equal(loadTokenStacks("all"), "all");
  assert.equal(loadTokenStacks("junk"), "noncreature");
});

const priority: Prompt = { id: "p", kind: "priority", text: "", source: null, cancellable: false, canPass: true, passUntil: [] };

test("confirm: a playable card in the hand or command zone lifts; the battlefield acts at once", () => {
  const bolt = obj({ kind: "card", name: "Lightning Bolt", typeLine: "Instant", canAct: true });
  const land = obj({ kind: "card", name: "Mountain", typeLine: "Basic Land — Mountain", canAct: true });
  assert.equal(liftsOnClick(bolt, "hand", priority), true);
  assert.equal(liftsOnClick(bolt, "command", priority), true);
  assert.equal(liftsOnClick(bolt, "battlefield", priority), false);
  assert.equal(liftsOnClick({ ...bolt, canAct: false }, "hand", priority), false);
  assert.equal(liftsOnClick(bolt, "hand", null), false);
  assert.equal(liftVerb(bolt), "Cast");
  assert.equal(liftVerb(land), "Play");
  const spot = castingSpot(1440, 900, false, 180);
  assert.equal(spot.x, 720);
  assert.ok(spot.y + (spot.w * 1.4) / 2 <= 900 - 180, "the lifted card sits above the hand");
  const phone = castingSpot(390, 844, true, 92);
  assert.ok(phone.x + phone.w / 2 <= 390 - 10 && phone.y + (phone.w * 1.4) / 2 <= 844 - 92 - 132);
  assert.equal(dropsOnField(300, 900, 180), true);
  assert.equal(dropsOnField(860, 900, 180), false);
});

test("choices: mana colours are read from the engine's labels; an arc stays on the screen", () => {
  assert.equal(manaColourOf("Add {R}"), "R");
  assert.equal(manaColourOf("{G}"), "G");
  assert.equal(manaColourOf("Blue"), "U");
  assert.equal(manaColourOf("Add one green mana"), "G");
  assert.equal(manaColourOf("Destroy target artifact."), null);
  const colours: Prompt = { id: "c", kind: "choice", text: "Choose a color", source: "t1", cancellable: true, options: ["White", "Blue", "Black", "Red", "Green"].map((label, i) => ({ key: `${i}`, label })), min: 1, max: 1 };
  assert.equal(isColourChoice(colours), true);
  assert.equal(isColourChoice({ ...colours, max: 2 }), false);
  const points = arcPoints({ x: 20, y: 400, h: 90 }, 5, { width: 390, top: 90 });
  assert.equal(points.length, 5);
  assert.ok(points.every((point) => point.x - 24 >= 0 && point.x + 24 <= 390), "moved in from the edge");
  assert.ok(points.every((point) => point.y < 400), "above the card");
  const under = arcPoints({ x: 200, y: 120, h: 90 }, 3, { width: 390, top: 90 });
  assert.ok(under.every((point) => point.y > 120), "under the card when there is no room above");
});

test("spotlight: a stage between the rows, at the owner's size, off the targets", () => {
  const inset = { top: 60, right: 150, bottom: 200, left: 24 };
  const plain = planSpot({ width: 1440, height: 900, narrow: false }, inset, 38);
  assert.ok(Math.abs(plain.card.h - Math.min(900 * 0.38, (900 - 260) * 0.62, 300)) < 1);
  const target = { x: plain.card.x, y: plain.card.y, w: 120, h: 160 };
  const moved = planSpot({ width: 1440, height: 900, narrow: false }, inset, 38, [target]);
  assert.notEqual(moved.card.x, plain.card.x);
  const phone = planSpot({ width: 390, height: 844, narrow: true }, { top: 94, right: 6, bottom: 230, left: 6 }, 38);
  assert.ok(phone.text.left + phone.text.width <= 390);
  assert.equal(stackKind(obj({ kind: "ability", typeLine: "Triggered ability" })), "Trigger");
  assert.equal(stackKind(obj({ kind: "ability", typeLine: "Activated ability" })), "Ability");
  assert.equal(stackKind(obj({ kind: "spell" })), "Spell");
});

test("spotlight on a phone: an opponent's spell keeps off the player's own card waiting on the field", () => {
  const inset = { top: 94, right: 6, bottom: 230, left: 6 };
  const rows = Array.from({ length: 5 }, (_, i) => ({ x: 40 + i * 78, y: 430, w: 72, h: 100, weight: 12 }));
  for (const waitY of [420, 520]) {
    const waiting = { x: 150, y: waitY, w: 110, h: 130, weight: 60 };
    const plan = planSpot({ width: 390, height: 844, narrow: true }, inset, 38, [...rows, waiting]);
    const top = plan.card.y - plan.card.h / 2;
    const bottom = plan.card.y + plan.card.h / 2;
    assert.ok(bottom <= waiting.y - waiting.h / 2 || top >= waiting.y + waiting.h / 2, `clear of a card waiting at ${waitY}: ${top}..${bottom}`);
  }
});

const table = (stack: GameObject[]): TableState => ({ stage: "playing", turn: 3, phase: "main1", step: "Main", activeSeat: "0", prioritySeat: "0", seats: [], stack, combat: [] });

test("announcements: triggers and the others' spells, not the player's own casts; take-back after one's own resolves", () => {
  const mine = obj({ kind: "spell", name: "Abrade", controller: "0" });
  const theirs = obj({ kind: "spell", name: "Lightning Bolt", controller: "1" });
  const trigger = obj({ kind: "ability", name: "Honden", typeLine: "Triggered ability", controller: "0" });
  assert.deepEqual(announcements(table([]), table([mine]), "0", false), []);
  assert.deepEqual(announcements(table([mine]), table([theirs, mine]), "0", true).map((one) => one.tag), ["Response"]);
  assert.deepEqual(announcements(table([]), table([theirs]), "0", true).map((one) => one.tag), ["Cast"]);
  assert.deepEqual(announcements(table([]), table([trigger]), "0", true).map((one) => one.tag), ["Trigger"]);
  // A quiet trigger: it resolved with nothing asked, so it is said briefly.
  assert.deepEqual(announcements(table([trigger]), table([]), "0", false).map((one) => one.tag), ["Resolved"]);
  assert.equal(ownResolved(table([mine]), table([]), "0")?.id, mine.id);
  assert.equal(ownResolved(table([theirs]), table([]), "0"), null);
  assert.equal(ownResolved(table([mine]), table([mine]), "0"), null);
});

test("hand: over seven, and a discard from the hand", () => {
  assert.equal(overLimit(9), 2);
  assert.equal(overLimit(7), 0);
  const hand = [obj({ kind: "card" }), obj({ kind: "card" })];
  const discard: Prompt = { id: "d", kind: "pick", text: "Discard a card.", source: null, cancellable: false, min: 1, max: 1, objects: hand.map((card) => card.id), seats: [], optional: false, shown: [] };
  assert.equal(isHandDiscard(discard, hand), true);
  assert.equal(isHandDiscard({ ...discard, text: "Choose a creature." }, hand), false);
  assert.equal(isHandDiscard({ ...discard, purpose: "mulliganBottom" }, hand), false);
});

test("a cast given up is no resolution: no linger, no take-back, no banner", () => {
  const abrade = obj({ kind: "spell", name: "Abrade", controller: "0" });
  const seat = (hand: GameObject[]) => ({ id: "0", name: "A", userId: null, connected: true, lost: false, life: 40, counters: {}, commanderDamage: {}, manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, handCount: hand.length, libraryCount: 90, hand, battlefield: [], graveyard: [], exile: [], command: [], sleeve: null, playmat: null });
  const before: TableState = { ...table([abrade]), seats: [seat([])] };
  const back: TableState = { ...table([]), seats: [seat([{ ...abrade, id: "o99", kind: "card" }])] };
  const resolved: TableState = { ...table([]), seats: [seat([])] };
  assert.equal(returnedToHand(before, back, abrade), true);
  assert.equal(ownResolved(before, back, "0"), null);
  assert.equal(leftTopOf(before, back), null);
  assert.equal(ownResolved(before, resolved, "0")?.id, abrade.id);
  // Another player's hand is hidden: its count says it.
  const theirs = obj({ kind: "spell", name: "Bolt", controller: "1" });
  const hidden = (count: number): TableState => ({ ...table([]), seats: [{ ...seat([]), id: "1", hand: null, handCount: count }] });
  assert.equal(returnedToHand({ ...hidden(3), stack: [theirs] }, hidden(4), theirs), true);
  assert.equal(returnedToHand({ ...hidden(3), stack: [theirs] }, hidden(3), theirs), false);
});

test("a spell whose every target is gone fizzles: no take-back", () => {
  const creature = obj({ kind: "card", name: "Bear", typeLine: "Creature" });
  const seat = { id: "0", name: "A", userId: null, connected: true, lost: false, life: 40, counters: {}, commanderDamage: {}, manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, handCount: 0, libraryCount: 90, hand: [], battlefield: [creature], graveyard: [], exile: [], command: [], sleeve: null, playmat: null };
  const bolt = obj({ kind: "spell", name: "Bolt", controller: "0", targets: [creature.id] });
  const alive: TableState = { ...table([bolt]), seats: [seat] };
  const gone: TableState = { ...table([bolt]), seats: [{ ...seat, battlefield: [] }] };
  assert.equal(fizzled(alive, bolt), false);
  assert.equal(fizzled(gone, bolt), true);
  assert.equal(ownResolved(gone, { ...gone, stack: [] }, "0"), null);
  assert.equal(fizzled(alive, obj({ kind: "spell", targets: [] })), false);
});

test("a pile's count hangs at the lower left, apart from power and toughness", () => {
  const marks = pileMarks({ figure: { text: "1/1", tone: "plain" }, counters: [{ name: "+1/+1", count: 1, plus: true }] }, 2);
  assert.deepEqual(marks.figure, { text: "1/1", tone: "plain" });
  assert.deepEqual(marks.counters[0], { name: "pile", count: 3, plus: true });
  assert.equal(marks.counters.length, 2);
  assert.deepEqual(pileMarks({ figure: null, counters: [] }, 0), { figure: null, counters: [] });
});

test("a take-back offer stands for its own turn only, and counts down", () => {
  const offer = { name: "Bolt", turn: 4, key: 1000 };
  assert.equal(offerStands(offer, { turn: 4, stage: "playing" }), true);
  assert.equal(offerStands(offer, { turn: 5, stage: "playing" }), false);
  assert.equal(offerStands(offer, { turn: 4, stage: "over" }), false);
  assert.equal(offerStands(null, { turn: 4, stage: "playing" }), false);
  assert.equal(secondsLeft(offer, 1000, 6000), 6);
  assert.equal(secondsLeft(offer, 6500, 6000), 1);
  assert.equal(secondsLeft(offer, 9000, 6000), 0);
});

test("the engine is lost after its failure is followed by a long silence", () => {
  const base = { code: "engine_message", errorAt: 1000, newsAt: 500, now: 1000 + 12_000, over: false };
  assert.equal(engineLost(base), true);
  assert.equal(engineLost({ ...base, now: 5000 }), false);
  // Something came after the failure: the game goes on.
  assert.equal(engineLost({ ...base, newsAt: 2000 }), false);
  assert.equal(engineLost({ ...base, code: "bad_answer" }), false);
  assert.equal(engineLost({ ...base, over: true }), false);
  assert.equal(engineLost({ ...base, errorAt: null }), false);
});

test("a question is about the spotlight's ability when it names the ability or the permanent it comes from", () => {
  const bmc = obj({ kind: "card", name: "Black Market Connections", controller: "0" });
  const trigger = obj({ kind: "ability", name: "Black Market Connections ability", controller: "0" });
  assert.equal(aboutTop(trigger.id, trigger, trigger), true);
  assert.equal(aboutTop(bmc.id, trigger, bmc), true);
  assert.equal(aboutTop(bmc.id, trigger, { ...bmc, controller: "1" }), false);
  assert.equal(aboutTop(bmc.id, obj({ kind: "spell", name: "Black Market Connections ability" }), bmc), false);
  assert.equal(aboutTop(null, trigger, null), false);
});

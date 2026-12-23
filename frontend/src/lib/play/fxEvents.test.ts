import assert from "node:assert/strict";
import { test } from "node:test";
import { indexState, matchMoves } from "./diff.ts";
import { applyFxJson, FX_DEFAULTS, manaLight, MANA_LIGHT } from "./fx.ts";
import { detectFx, type FxEvent } from "./fxEvents.ts";
import type { GameObject, Seat, TableState } from "./protocol.ts";

function obj(id: string, overrides: Partial<GameObject> = {}): GameObject {
  // The picture goes by the card's name, so a card that changes zone (and id) is still the same card.
  const name = overrides.name ?? `Card ${id}`;
  return {
    id, name: `Card ${id}`, faceDown: false, kind: "card", typeLine: "Creature", manaCost: "{1}{R}", rulesText: "", power: "2", toughness: "2", loyalty: null,
    owner: "a", controller: "a", tapped: false, summoningSick: false, counters: {}, damage: 0, attachedTo: null, targets: [], isCommander: false,
    image: { setCode: "x", collectorNumber: "1", normal: `https://cards.scryfall.io/${name}.jpg`, artCrop: null, back: null }, canAct: false, ...overrides,
  };
}

function seat(id: string, overrides: Partial<Seat> = {}): Seat {
  return {
    id, name: id, userId: null, connected: true, lost: false, life: 40, counters: {}, commanderDamage: {}, manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    handCount: 0, libraryCount: 50, sleeve: null, playmat: null, hand: null, battlefield: [], graveyard: [], exile: [], command: [], ...overrides,
  };
}

function table(seats: Seat[], patch: Partial<TableState> = {}): TableState {
  return { stage: "playing", turn: 3, phase: "main1", step: "Main", activeSeat: "a", prioritySeat: "a", seats, stack: [], combat: [], ...patch };
}

/** Runs detection as the stage does: index both, pair moved cards, read the events. */
function events(before: TableState, after: TableState): FxEvent[] {
  const was = indexState(before);
  const now = indexState(after);
  return detectFx(before, after, was, now, matchMoves(was, now));
}
const of = <K extends FxEvent["kind"]>(list: FxEvent[], kind: K) => list.filter((event): event is Extract<FxEvent, { kind: K }> => event.kind === kind);

test("nothing is reported for a first snapshot or an unchanged one", () => {
  const state = table([seat("a", { battlefield: [obj("1")] }), seat("b")]);
  assert.deepEqual(detectFx(null, state, new Map(), indexState(state), new Map()), []);
  assert.deepEqual(events(state, state), []);
});

test("a spell cast from the hand is a cast; resolving onto the battlefield is a resolve and a land from the stack", () => {
  const card = obj("10", { name: "Hill Giant", manaCost: "{3}{R}" });
  const inHand = table([seat("a", { hand: [card], handCount: 1 }), seat("b")]);
  const onStack = table([seat("a", { hand: [], handCount: 0 }), seat("b")], { stack: [{ ...card, id: "11", kind: "spell" }] });
  const cast = events(inHand, onStack);
  assert.deepEqual(of(cast, "cast").map((event) => [event.id, event.colour]), [["11", MANA_LIGHT.R]]);
  const landed = table([seat("a", { battlefield: [{ ...card, id: "12" }] }), seat("b")]);
  const resolved = events(onStack, landed);
  assert.deepEqual(of(resolved, "resolve").map((event) => [event.id, event.to, event.zone, event.permanent]), [["11", "12", "battlefield", true]]);
  assert.deepEqual(of(resolved, "land").map((event) => [event.id, event.from, event.prior]), [["12", "stack", "11"]]);
});

test("a land played from the hand lands from the hand; one from nowhere lands from none", () => {
  const land = obj("20", { name: "Mountain", typeLine: "Basic Land - Mountain", manaCost: "", power: null, toughness: null });
  const before = table([seat("a", { hand: [land], handCount: 1 }), seat("b")]);
  const after = table([seat("a", { battlefield: [{ ...land, id: "21" }] }), seat("b")]);
  assert.deepEqual(of(events(before, after), "land").map((event) => event.from), ["hand"]);
  const token = obj("30", { kind: "token", name: "Soldier" });
  assert.deepEqual(of(events(after, table([seat("a", { battlefield: [{ ...land, id: "21" }, token] }), seat("b")])), "land").map((event) => [event.id, event.from]), [["30", "none"]]);
});

test("tapping and untapping the same permanent are taps", () => {
  const before = table([seat("a", { battlefield: [obj("1"), obj("2", { tapped: true })] }), seat("b")]);
  const after = table([seat("a", { battlefield: [obj("1", { tapped: true }), obj("2")] }), seat("b")]);
  assert.deepEqual(of(events(before, after), "tap").map((event) => [event.id, event.tapped]), [["1", true], ["2", false]]);
});

test("a card that arrives in a visible hand while the library shrinks is a draw; one returned from play is not", () => {
  const before = table([seat("a", { hand: [], libraryCount: 50, battlefield: [obj("5")] }), seat("b")]);
  const drawn = table([seat("a", { hand: [obj("6", { name: "Opt" })], libraryCount: 49, battlefield: [obj("5")] }), seat("b")]);
  assert.deepEqual(of(events(before, drawn), "draw").map((event) => event.id), ["6"]);
  const bounced = table([seat("a", { hand: [obj("7", { name: "Card 5" })], libraryCount: 50 }), seat("b")]);
  const list = events(before, bounced);
  assert.equal(of(list, "draw").length, 0);
  assert.deepEqual(of(list, "leave").map((event) => [event.id, event.where, event.to]), [["5", "hand", "7"]]);
});

test("a creature that dies goes to the graveyard; exiled goes to exile; a token simply goes", () => {
  const before = table([seat("a", { battlefield: [obj("1"), obj("2"), obj("3", { kind: "token", name: "Spirit" })] }), seat("b")]);
  const after = table([seat("a", { graveyard: [obj("8", { name: "Card 1" })], exile: [obj("9", { name: "Card 2" })] }), seat("b")]);
  const left = of(events(before, after), "leave");
  assert.deepEqual(left.map((event) => [event.id, event.where, event.to, event.token]), [["1", "graveyard", "8", false], ["2", "exile", "9", false], ["3", "gone", null, true]]);
});

test("three or more creatures dying at once is a wipe; two is not", () => {
  const field = [obj("1"), obj("2"), obj("3"), obj("4", { typeLine: "Artifact" })];
  const before = table([seat("a", { battlefield: field }), seat("b")]);
  const three = table([seat("a", { graveyard: [obj("11", { name: "Card 1" }), obj("12", { name: "Card 2" }), obj("13", { name: "Card 3" }), obj("14", { name: "Card 4", typeLine: "Artifact" })] }), seat("b")]);
  assert.deepEqual(of(events(before, three), "wipe"), [{ kind: "wipe", count: 3 }]);
  const two = table([seat("a", { battlefield: [obj("3")], graveyard: [obj("11", { name: "Card 1" }), obj("12", { name: "Card 2" })] }), seat("b")]);
  assert.equal(of(events(before, two), "wipe").length, 0);
});

test("a burn spell that resolves hits its creature target: damage from the spell, in its colour", () => {
  const giant = obj("1", { controller: "b", owner: "b", toughness: "3" });
  const bolt = obj("50", { name: "Lightning Bolt", kind: "spell", typeLine: "Instant", manaCost: "{R}", targets: ["1"] });
  const before = table([seat("a"), seat("b", { battlefield: [giant] })], { stack: [bolt] });
  const hurt = table([seat("a", { graveyard: [obj("51", { name: "Lightning Bolt", typeLine: "Instant", manaCost: "{R}" })] }), seat("b", { battlefield: [{ ...giant, damage: 3 }] })]);
  const list = events(before, hurt);
  assert.deepEqual(of(list, "damage"), [{ kind: "damage", target: "1", seat: false, amount: 3, source: "50", colour: MANA_LIGHT.R, lethal: false, combat: false }]);
  // The spell itself went to its owner's graveyard.
  assert.deepEqual(of(list, "resolve").map((event) => [event.zone, event.permanent]), [["graveyard", false]]);
});

test("a spell that only taps its target (Frost Breath) is a tap, not a hit", () => {
  const giant = obj("1", { controller: "b", owner: "b", toughness: "3" });
  const breath = obj("50", { name: "Frost Breath", kind: "spell", typeLine: "Instant", manaCost: "{2}{U}", targets: ["1"] });
  const before = table([seat("a"), seat("b", { battlefield: [giant] })], { stack: [breath] });
  const after = table([seat("a", { graveyard: [obj("51", { name: "Frost Breath", typeLine: "Instant", manaCost: "{2}{U}" })] }), seat("b", { battlefield: [{ ...giant, tapped: true }] })]);
  const list = events(before, after);
  assert.deepEqual(of(list, "damage"), []);
  assert.deepEqual(of(list, "tap").map((event) => [event.id, event.tapped]), [["1", true]]);
  // A target that was already tapped shows nothing.
  const already = table([seat("a"), seat("b", { battlefield: [{ ...giant, tapped: true }] })], { stack: [breath] });
  assert.deepEqual(of(events(already, after), "damage"), []);
  assert.deepEqual(of(events(already, after), "tap"), []);
});

test("a spell that kills its target reports the hit as lethal, and the death", () => {
  const elf = obj("1", { controller: "b", owner: "b", name: "Elf", toughness: "1" });
  const bolt = obj("50", { name: "Lightning Bolt", kind: "spell", typeLine: "Instant", manaCost: "{R}", targets: ["1"] });
  const before = table([seat("a"), seat("b", { battlefield: [elf] })], { stack: [bolt] });
  const after = table([seat("a", { graveyard: [obj("51", { name: "Lightning Bolt", typeLine: "Instant", manaCost: "{R}" })] }), seat("b", { graveyard: [obj("52", { name: "Elf", owner: "b", controller: "b" })] })]);
  const list = events(before, after);
  assert.deepEqual(of(list, "damage").map((event) => [event.target, event.source, event.lethal]), [["1", "50", true]]);
  assert.deepEqual(of(list, "leave").map((event) => [event.id, event.where]), [["1", "graveyard"]]);
});

test("a spell at a player who loses life hits the player", () => {
  const bolt = obj("50", { name: "Lightning Bolt", kind: "spell", manaCost: "{R}", targets: ["b"] });
  const before = table([seat("a"), seat("b", { life: 40 })], { stack: [bolt] });
  const after = table([seat("a"), seat("b", { life: 37 })]);
  assert.deepEqual(of(events(before, after), "damage").map((event) => [event.target, event.seat, event.amount, event.source]), [["b", true, 3, "50"]]);
});

test("a countered spell hits nothing: its target is unchanged", () => {
  const bolt = obj("50", { name: "Lightning Bolt", kind: "spell", manaCost: "{R}", targets: ["b"] });
  const before = table([seat("a"), seat("b")], { stack: [bolt] });
  const after = table([seat("a", { graveyard: [obj("51", { name: "Lightning Bolt", manaCost: "{R}" })] }), seat("b")]);
  assert.equal(of(events(before, after), "damage").length, 0);
});

test("combat damage: blocker and attacker hit each other; an unblocked attacker hits its player", () => {
  const attacker = obj("1", { name: "Giant", manaCost: "{2}{R}" });
  const other = obj("2", { name: "Bear", manaCost: "{1}{G}" });
  const blocker = obj("3", { controller: "b", owner: "b", name: "Knight", manaCost: "{W}" });
  const before = table([seat("a", { battlefield: [attacker, other] }), seat("b", { battlefield: [blocker], life: 40 })], {
    phase: "combat", step: "Declare blockers", combat: [{ attacker: "1", defending: "b", blockers: ["3"] }, { attacker: "2", defending: "b", blockers: [] }],
  });
  const after = table([seat("a", { battlefield: [{ ...attacker, damage: 1 }, other] }), seat("b", { battlefield: [{ ...blocker, damage: 2 }], life: 38 })], { phase: "combat", step: "Combat damage", combat: [] });
  const hits = of(events(before, after), "damage").map((event) => [event.source, event.target, event.combat, event.colour]);
  assert.deepEqual(hits, [["1", "3", true, MANA_LIGHT.R], ["3", "1", true, MANA_LIGHT.W], ["2", "b", true, MANA_LIGHT.G]]);
});

test("combat damage names its group, and attackers at one player share the life lost by their power", () => {
  const giant = obj("1", { name: "Giant", power: "5" });
  const bear = obj("2", { name: "Bear", power: "2" });
  const knight = obj("3", { controller: "b", owner: "b", name: "Knight" });
  const before = table([seat("a", { battlefield: [giant, bear] }), seat("b", { battlefield: [knight], life: 40 })], {
    phase: "combat", step: "Declare blockers", combat: [{ attacker: "1", defending: "b", blockers: [] }, { attacker: "2", defending: "b", blockers: [] }],
  });
  const after = table([seat("a", { battlefield: [giant, bear] }), seat("b", { battlefield: [knight], life: 33 })], { phase: "combat", step: "Combat damage", combat: [] });
  assert.deepEqual(of(events(before, after), "damage").map((event) => [event.source, event.amount, event.group]), [["1", 5, 0], ["2", 2, 1]]);
  // Life lost that the powers do not explain goes to the last attacker shown; one that dealt nothing is not shown.
  const more = table([seat("a", { battlefield: [giant, bear] }), seat("b", { battlefield: [knight], life: 30 })], { phase: "combat", step: "Combat damage", combat: [] });
  assert.deepEqual(of(events(before, more), "damage").map((event) => [event.source, event.amount]), [["1", 5], ["2", 5]]);
  const less = table([seat("a", { battlefield: [giant, bear] }), seat("b", { battlefield: [knight], life: 36 })], { phase: "combat", step: "Combat damage", combat: [] });
  assert.deepEqual(of(events(before, less), "damage").map((event) => [event.source, event.amount]), [["1", 4]]);
});

test("combat amounts: a blow that kills is its dealer's power; blockers share what the attacker took", () => {
  const attacker = obj("1", { name: "Giant", power: "4", toughness: "4" });
  const wall = obj("3", { controller: "b", owner: "b", name: "Wall", power: "0", toughness: "3" });
  const knight = obj("4", { controller: "b", owner: "b", name: "Knight", power: "3", toughness: "3" });
  const before = table([seat("a", { battlefield: [attacker] }), seat("b", { battlefield: [wall, knight] })], { phase: "combat", step: "Declare blockers", combat: [{ attacker: "1", defending: "b", blockers: ["3", "4"] }] });
  // The wall dies to the giant; the giant takes 3, all of it from the knight.
  const after = table([seat("a", { battlefield: [{ ...attacker, damage: 3 }] }), seat("b", { battlefield: [knight], graveyard: [obj("9", { name: "Wall", owner: "b", controller: "b" })] })], { phase: "combat", step: "Combat damage", combat: [] });
  const hits = of(events(before, after), "damage").map((event) => [event.source, event.target, event.amount, event.lethal]);
  assert.deepEqual(hits, [["1", "3", 4, true], ["4", "1", 3, false]]);
  // The attacker dies: each blocker with power is shown for it.
  const dead = table([seat("a", { graveyard: [obj("8", { name: "Giant" })] }), seat("b", { battlefield: [wall, knight] })], { phase: "combat", step: "Combat damage", combat: [] });
  assert.deepEqual(of(events(before, dead), "damage").map((event) => [event.source, event.target, event.amount, event.lethal]), [["4", "1", 3, true]]);
});

test("a table that jumps over combat has no groups to read: the damage has no source", () => {
  const attacker = obj("1");
  const blocker = obj("3", { controller: "b", owner: "b" });
  const before = table([seat("a", { battlefield: [attacker] }), seat("b", { battlefield: [blocker] })], { phase: "main1", step: "Main" });
  const after = table([seat("a", { battlefield: [attacker] }), seat("b", { battlefield: [{ ...blocker, damage: 2 }] })], { phase: "main2", step: "Main" });
  assert.deepEqual(of(events(before, after), "damage").map((event) => [event.target, event.source, event.combat]), [["3", null, false]]);
});

test("before combat damage is dealt, a combat step reports no combat hits", () => {
  const attacker = obj("1");
  const before = table([seat("a", { battlefield: [attacker] }), seat("b")], { phase: "combat", step: "Declare attackers", combat: [{ attacker: "1", defending: "b", blockers: [] }] });
  const after = table([seat("a", { battlefield: [attacker] }), seat("b", { life: 39 })], { phase: "combat", step: "Declare blockers", combat: [{ attacker: "1", defending: "b", blockers: [] }] });
  assert.equal(of(events(before, after), "damage").length, 0);
});

test("damage with no source the snapshots name is reported without a source", () => {
  const before = table([seat("a", { battlefield: [obj("1")] }), seat("b")]);
  const after = table([seat("a", { battlefield: [obj("1", { damage: 1 })] }), seat("b")]);
  assert.deepEqual(of(events(before, after), "damage").map((event) => [event.target, event.source]), [["1", null]]);
});

test("an ability that resolves leaves the stack and goes nowhere", () => {
  const ability = obj("60", { kind: "ability", name: "Card 1", typeLine: "", manaCost: "" });
  const before = table([seat("a", { battlefield: [obj("1")] }), seat("b")], { stack: [ability] });
  const after = table([seat("a", { battlefield: [obj("1")] }), seat("b")]);
  assert.deepEqual(of(events(before, after), "resolve").map((event) => [event.to, event.zone]), [[null, null]]);
});

test("settings: the lab's copied JSON is laid over the defaults, unknown keys dropped, wrong types ignored", () => {
  const lab = JSON.stringify({ world: "drevan", drag: { variant: "stiff" }, play: { variant: "heavy", intensity: 1.4, ms: "fast" }, bolt: { colour: "U", variant: "beam" }, sound: { enabled: true } });
  const fx = applyFxJson(lab);
  assert.equal(fx.play.variant, "heavy");
  assert.equal(fx.play.intensity, 1.4);
  assert.equal(fx.play.ms, FX_DEFAULTS.play.ms);
  assert.equal(fx.bolt.variant, "beam");
  assert.equal("colour" in fx.bolt, false);
  assert.equal("world" in fx, false);
  assert.equal(fx.sound.enabled, true);
  assert.deepEqual(applyFxJson("not json"), FX_DEFAULTS);
  assert.deepEqual(applyFxJson(null), FX_DEFAULTS);
  assert.equal(FX_DEFAULTS.sound.enabled, false);
  // The rendered spells are the default, picked from the card that caused the hit; a saved choice forces one.
  assert.equal(FX_DEFAULTS.bolt.spell, "auto");
  assert.equal(applyFxJson(JSON.stringify({ bolt: { spell: "freeze" } })).bolt.spell, "freeze");
});

test("a card's light is its first coloured mana; colourless and lands are plain", () => {
  assert.equal(manaLight("{2}{U}{B}"), MANA_LIGHT.U);
  assert.equal(manaLight("{3}"), manaLight(""));
});

// ---- Face-down ids ("Limits, liveness and lost games" in docs/play/protocol.md) ----

test("a face-down card turned face up under a new id neither leaves nor arrives", () => {
  const hidden = obj("fd-1", { name: "", faceDown: true, image: null, controller: "b", owner: "b", manaCost: "" });
  const other = obj("b-2", { name: "Hill Giant", controller: "b", owner: "b" });
  const before = table([seat("a"), seat("b", { battlefield: [other, hidden] })]);
  const after = table([seat("a"), seat("b", { battlefield: [other, obj("up-9", { name: "Exalted Angel", controller: "b", owner: "b" })] })]);
  const was = indexState(before);
  const now = indexState(after);
  assert.deepEqual([...matchMoves(was, now)], [["up-9", "fd-1"]]);
  const list = events(before, after);
  assert.deepEqual(of(list, "leave"), []);
  assert.deepEqual(of(list, "land"), []);
  assert.deepEqual(of(list, "wipe"), []);
});

test("a card turned face down under a new id is the same card too, and a tap that came with it is still a tap", () => {
  const up = obj("c-1", { name: "Akroma, Angel of Fury", controller: "b", owner: "b" });
  const before = table([seat("a"), seat("b", { battlefield: [up] })]);
  const after = table([seat("a"), seat("b", { battlefield: [obj("fd-7", { name: "", faceDown: true, image: null, controller: "b", owner: "b", tapped: true })] })]);
  const list = events(before, after);
  assert.deepEqual(of(list, "leave"), []);
  assert.deepEqual(of(list, "land"), []);
  assert.deepEqual(of(list, "tap").map((event) => [event.id, event.tapped]), [["fd-7", true]]);
});

test("three face-down creatures turned up at once are no board wipe", () => {
  const hidden = (id: string) => obj(id, { name: "", faceDown: true, image: null, controller: "b", owner: "b" });
  const before = table([seat("a"), seat("b", { battlefield: [hidden("h1"), hidden("h2"), hidden("h3")] })]);
  const after = table([seat("a"), seat("b", { battlefield: [obj("u1", { name: "One", controller: "b", owner: "b" }), obj("u2", { name: "Two", controller: "b", owner: "b" }), obj("u3", { name: "Three", controller: "b", owner: "b" })] })]);
  // Each takes the one that lay in its place.
  assert.deepEqual([...matchMoves(indexState(before), indexState(after))], [["u1", "h1"], ["u2", "h2"], ["u3", "h3"]]);
  assert.deepEqual(events(before, after), []);
});

test("a face-down creature that really died still leaves: nothing arrived with that player in its place", () => {
  const hidden = obj("fd-1", { name: "", faceDown: true, image: null, controller: "b", owner: "b" });
  const before = table([seat("a", { battlefield: [obj("a-1", { name: "Mine" })] }), seat("b", { battlefield: [hidden] })]);
  // It is in its owner's graveyard face up under another id, and a card arrived with ANOTHER player in the same step.
  const after = table([seat("a", { battlefield: [obj("a-1", { name: "Mine" }), obj("a-2", { name: "New" })] }), seat("b", { battlefield: [], graveyard: [obj("g-1", { name: "Exalted Angel", controller: "b", owner: "b" })] })]);
  const list = events(before, after);
  assert.deepEqual(of(list, "leave").map((event) => [event.id, event.seat]), [["fd-1", "b"]]);
  assert.deepEqual(of(list, "land").map((event) => event.id), ["a-2"]);
});

test("two face-up cards that swap ids with one player are not a turn-over", () => {
  const before = table([seat("a"), seat("b", { battlefield: [obj("x", { name: "Old", controller: "b", owner: "b" })] })]);
  const after = table([seat("a"), seat("b", { battlefield: [obj("y", { name: "New", controller: "b", owner: "b" })] })]);
  assert.equal(matchMoves(indexState(before), indexState(after)).size, 0);
  assert.equal(of(events(before, after), "leave").length, 1);
  assert.equal(of(events(before, after), "land").length, 1);
});

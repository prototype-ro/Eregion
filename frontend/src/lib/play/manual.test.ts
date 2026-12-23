import assert from "node:assert/strict";
import { test } from "node:test";
import { cardMenu } from "./cardMenu.ts";
import { actionLabel, actionTarget, approvalOf, cardManualEntries, clampCount, controlChoices, counterChoices, counterName, diceOffered, EMPTY_TOKEN, manualLevel, manualLine, moveEntries, seatManualEntries, seatOffer, statusWords, tokenAction } from "./manual.ts";
import { annotateManual } from "./mockManual.ts";
import { MockGame } from "./mockGame.ts";
import type { GameObject, ManualKey, Prompt, Seat, TableState } from "./protocol.ts";
import { startSelection } from "./selection.ts";

const card = (over: Partial<GameObject> = {}): GameObject => ({
  id: "c1",
  name: "Sol Ring",
  faceDown: false,
  kind: "card",
  typeLine: "Artifact",
  manaCost: "{1}",
  rulesText: "{T}: Add {C}{C}.",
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
const seat = (id: string, over: Partial<Seat> = {}): Seat => ({
  id,
  name: ["Rodrigo", "Ana", "Bea"][Number(id)] ?? `P${id}`,
  userId: null,
  connected: true,
  lost: false,
  life: 40,
  counters: {},
  commanderDamage: {},
  manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
  handCount: 0,
  libraryCount: 50,
  sleeve: null,
  playmat: null,
  hand: null,
  battlefield: [],
  graveyard: [],
  exile: [],
  command: [],
  ...over,
});
const table = (over: Partial<TableState> = {}): TableState => ({ stage: "playing", turn: 3, phase: "main1", step: "Main", activeSeat: "0", prioritySeat: "0", seats: [seat("0"), seat("1"), seat("2")], stack: [], combat: [], ...over });
const keys = (entries: { key: string }[]) => entries.map((entry) => entry.key);

test("a card offers by hand only what its manual list holds, and nothing without one", () => {
  assert.deepEqual(cardManualEntries(card(), "battlefield"), []);
  const tapped = cardManualEntries(card({ manual: ["untap", "counters"] }), "battlefield");
  assert.deepEqual(keys(tapped), ["untap", "panel:counters"]);
  assert.deepEqual(tapped[0].run, { do: "manual", action: { kind: "tap", object: "c1", tapped: false } });
});

test("a battlefield card with every key: tap, the moves as a panel, the panels, then the direct ones", () => {
  const all: ManualKey[] = ["tap", "counters", "toHand", "toGraveyard", "toExile", "toLibraryTop", "toLibraryBottom", "pt", "control", "tokenCopy", "faceDown", "transform", "flip"];
  const entries = cardManualEntries(card({ manual: all }), "battlefield");
  assert.deepEqual(keys(entries), ["tap", "panel:move", "panel:counters", "panel:pt", "panel:control", "tokenCopy", "faceDown", "transform", "flip"]);
  assert.deepEqual(entries.find((entry) => entry.key === "tokenCopy")?.run, { do: "manual", action: { kind: "token", copyOf: "c1", count: 1 } });
  assert.deepEqual(entries.find((entry) => entry.key === "faceDown")?.run, { do: "manual", action: { kind: "face", object: "c1", down: true } });
  assert.deepEqual(entries.find((entry) => entry.key === "transform")?.run, { do: "manual", action: { kind: "transform", object: "c1" } });
});

test("two moves or fewer are listed straight in the menu", () => {
  // toBattlefield gives the plain and the tapped way: with toHand that is three moves, so a panel.
  assert.deepEqual(keys(cardManualEntries(card({ manual: ["toHand", "toBattlefield"] }), "command")), ["panel:move"]);
  assert.deepEqual(keys(cardManualEntries(card({ manual: ["toHand", "toExile"] }), "exile")), ["move:hand", "move:exile"]);
  const hand = cardManualEntries(card({ manual: ["reveal"] }), "hand");
  assert.deepEqual(hand[0].run, { do: "manual", action: { kind: "reveal", object: "c1" } });
  const one = cardManualEntries(card({ manual: ["toExile"] }), "graveyard");
  assert.deepEqual(one.map((entry) => [entry.key, entry.label]), [["move:exile", "Exile"]]);
  assert.deepEqual(one[0].run, { do: "manual", action: { kind: "move", object: "c1", to: "exile" } });
});

test("each move sends its destination, tapped or face down where asked", () => {
  const moves = moveEntries(card({ manual: ["toHand", "toGraveyard", "toLibraryTop", "toLibraryBottom", "toBattlefield", "toBattlefieldFaceDown"] }), "hand");
  const actions = moves.map((entry) => (entry.run.do === "manual" ? entry.run.action : null));
  assert.deepEqual(actions, [
    { kind: "move", object: "c1", to: "hand" },
    { kind: "move", object: "c1", to: "graveyard" },
    { kind: "move", object: "c1", to: "libraryTop" },
    { kind: "move", object: "c1", to: "libraryBottom" },
    { kind: "move", object: "c1", to: "battlefield" },
    { kind: "move", object: "c1", to: "battlefield", tapped: true },
    { kind: "move", object: "c1", to: "battlefield", faceDown: true },
  ]);
  assert.deepEqual(
    moves.map((entry) => entry.label),
    ["Put into hand", "Discard", "Put on top of library", "Put on bottom of library", "Put onto the battlefield", "Put onto the battlefield tapped", "Put onto the battlefield face down"],
  );
});

test("a two-faced card offers one more way in, as its other face by name", () => {
  const otherFace = { name: "Insectile Aberration", typeLine: "Creature — Human Insect", manaCost: "", rulesText: "Flying", power: "3", toughness: "2", loyalty: null };
  const object = card({ name: "Delver of Secrets", otherFace, manual: ["toBattlefield", "toBattlefieldBack", "toBattlefieldFaceDown"] });
  const moves = moveEntries(object, "hand");
  assert.deepEqual(moves.map((entry) => entry.label), ["Put onto the battlefield", "Put onto the battlefield as Insectile Aberration", "Put onto the battlefield tapped", "Put onto the battlefield face down"]);
  assert.equal(moves[1].key, "move:battlefield:back");
  assert.deepEqual(moves[1].run, { do: "manual", action: { kind: "move", object: "c1", to: "battlefield", back: true } });
  // Without the key, or without a face to name, there is no such entry.
  assert.equal(moveEntries(card({ otherFace, manual: ["toBattlefield"] }), "hand").length, 2);
  assert.equal(moveEntries(card({ manual: ["toBattlefield", "toBattlefieldBack"] }), "hand").length, 2);
});

test("the mock offers the back of a two-faced card by the bridge's rule", () => {
  const otherFace = { name: "Grimclimb Pathway", typeLine: "Land", manaCost: "", rulesText: "", power: null, toughness: null, loyalty: null };
  const state = table({ seats: [seat("0", { hand: [card({ otherFace }), card({ id: "c2" }), card({ id: "c3", otherFace: { ...otherFace, name: "Stomp", typeLine: "Instant — Adventure" } })] })] });
  annotateManual(state, "0", "free");
  const hand = state.seats[0].hand ?? [];
  assert.deepEqual(hand.map((object) => object.manual?.includes("toBattlefieldBack")), [true, false, false]);
});

test("the card menu puts the By hand group last, under its heading, and leaves it out for a spectator", () => {
  const object = card({ manual: ["tap", "counters"] });
  const entries = cardMenu({ object, zone: "battlefield", prompt: null, selection: startSelection(null), autoPay: true });
  assert.deepEqual(keys(entries), ["inspect", "inspect:text", "hand:tap", "hand:panel:counters"]);
  assert.equal(entries[2].group, "By hand");
  assert.equal(entries[3].group, "By hand");
  assert.deepEqual(keys(cardMenu({ object, zone: "battlefield", prompt: null, selection: startSelection(null), autoPay: true, manual: false })), ["inspect", "inspect:text"]);
});

test("a player's menu: life and counters for anyone listed, the library and tokens only for oneself", () => {
  const state = table({ manual: { level: "relaxed", ask: true }, seats: [seat("0", { manual: ["life", "counters", "draw", "mill", "scry", "surveil", "shuffle", "untapAll", "token"] }), seat("1", { manual: ["life", "counters"] }), seat("2", { manual: [] })] });
  const own = seatManualEntries(state.seats[0], state, "0");
  assert.deepEqual(keys(own), ["panel:life", "panel:seatCounters", "panel:library", "shuffle", "untapAll", "panel:token", "panel:dice", "coin", "seat:1"]);
  assert.equal(own.find((entry) => entry.key === "panel:library")?.label, "Draw, mill, scry, surveil");
  assert.deepEqual(own.find((entry) => entry.key === "coin")?.run, { do: "manual", action: { kind: "coin", count: 1 } });
  assert.deepEqual(own.find((entry) => entry.key === "seat:1")?.run, { do: "seat", seat: "1" });
  assert.deepEqual(keys(seatManualEntries(state.seats[1], state, "0")), ["panel:life", "panel:seatCounters"]);
  assert.deepEqual(seatManualEntries(state.seats[2], state, "0"), []);
  // A key for another seat's library is never offered, whatever the list says.
  assert.deepEqual(seatOffer(seat("1", { manual: ["draw", "shuffle"] }), "0").library, []);
});

test("a strict table offers nothing by hand; dice wait until the adapter has shown it speaks manual mode", () => {
  const strict = table();
  assert.equal(manualLevel(strict), "strict");
  assert.deepEqual(seatManualEntries(strict.seats[0], strict, "0"), []);
  assert.equal(diceOffered(strict, "0"), false);
  assert.deepEqual(keys(seatManualEntries(strict.seats[0], strict, "0", true)), ["panel:dice", "coin"]);
  // Not for a spectator, not in the opening hands.
  assert.equal(diceOffered(strict, null, true), false);
  assert.equal(diceOffered(table({ stage: "pregame" }), "0", true), false);
});

test("control goes to anyone in the game but the controller", () => {
  const state = table({ seats: [seat("0"), seat("1"), seat("2", { lost: true })] });
  assert.deepEqual(controlChoices(card({ controller: "0" }), state).map((one) => one.id), ["1"]);
});

test("counts and names are held to what the bridge takes", () => {
  assert.equal(clampCount("7", 1, 20), 7);
  assert.equal(clampCount("99", 1, 20), 20);
  assert.equal(clampCount("x", 1, 20), 1);
  assert.equal(clampCount("2.7", 1, 20), 2);
  assert.equal(counterName(" +1/+1 "), "+1/+1");
  assert.equal(counterName("time"), "time");
  assert.equal(counterName("<b>"), null);
  assert.equal(counterName("a".repeat(25)), null);
  assert.deepEqual(counterChoices(["+1/+1", "charge"], { charge: 2, Lore: 1, gone: 0 }), ["+1/+1", "charge", "Lore"]);
});

test("a token form becomes one token action, or says what is wrong", () => {
  assert.deepEqual(tokenAction({ ...EMPTY_TOKEN, name: "Treasure", count: 3 }), { kind: "token", name: "Treasure", count: 3 });
  assert.deepEqual(tokenAction({ ...EMPTY_TOKEN, name: "zombie", count: 2, tapped: true }), { kind: "token", name: "zombie", count: 2, tapped: true, power: 2, toughness: 2, colors: "B", types: "Creature - Zombie" });
  assert.deepEqual(tokenAction({ ...EMPTY_TOKEN, name: "Elf Warrior", count: 40, power: "1", toughness: "1", colors: "gg w", types: "Creature - Elf Warrior" }), { kind: "token", name: "Elf Warrior", count: 20, power: 1, toughness: 1, colors: "GW", types: "Creature - Elf Warrior" });
  assert.deepEqual(tokenAction({ ...EMPTY_TOKEN, name: "" }), { error: "Name the token (up to 40 letters)." });
  assert.deepEqual(tokenAction({ ...EMPTY_TOKEN, name: "Golem", power: "3" }), { error: "Give both power and toughness, or neither." });
  assert.ok("error" in tokenAction({ ...EMPTY_TOKEN, name: "Golem", types: "Creature; DROP" }));
});

test("statuses read plainly, the bridge's words first", () => {
  assert.equal(statusWords({ status: "asking", message: "Waiting for Ana to allow it." }), "Waiting for Ana to allow it.");
  assert.equal(statusWords({ status: "asking", message: null }), "Waiting for the others to allow it.");
  assert.equal(statusWords({ status: "denied", message: "Ana did not allow it." }), "Ana did not allow it.");
  assert.equal(statusWords({ status: "refused", message: null }), "That cannot be done here.");
  assert.equal(statusWords({ status: "done", message: null }), "Done.");
  assert.equal(statusWords({ status: "queued", message: null }), "It is done when you next get priority.");
});

test("an action names what it is about, for its status line", () => {
  const name = (id: string) => ({ c1: "Sol Ring", "1": "Ana" })[id] ?? id;
  assert.equal(actionLabel({ kind: "tap", object: "c1", tapped: true }, name), "Tap Sol Ring");
  assert.equal(actionLabel({ kind: "life", seat: "1", delta: -5 }, name), "Ana: life -5");
  assert.equal(actionLabel({ kind: "counters", object: "c1", counter: "charge", delta: 2 }, name), "Add 2 charge counters on Sol Ring");
  assert.equal(actionLabel({ kind: "roll", sides: 20, count: 1 }, name), "Roll a d20");
  assert.deepEqual(actionTarget({ kind: "life", seat: "1", delta: 1 }, "0"), { object: null, seat: "1" });
  assert.deepEqual(actionTarget({ kind: "draw", count: 2 }, "0"), { object: null, seat: "0" });
  assert.deepEqual(actionTarget({ kind: "move", object: "c1", to: "hand" }, "0"), { object: "c1", seat: null });
});

test("the approval prompt is read for who asks and what", () => {
  const prompt: Prompt = { id: "1-r1", text: "Rodrigo asks to move Sol Ring from the battlefield to its owner's hand (manual). Allow it?", source: "c1", cancellable: false, kind: "yesNo", yes: "Allow", no: "Refuse", purpose: "manualApproval" };
  assert.deepEqual(approvalOf(prompt), { prompt, actor: "Rodrigo", what: "move Sol Ring from the battlefield to its owner's hand" });
  // Another yesNo is no approval; odd text keeps the whole sentence.
  assert.equal(approvalOf({ ...prompt, purpose: undefined }), null);
  assert.deepEqual(approvalOf({ ...prompt, text: "Allow?" })?.what, "Allow?");
});

test("log lines done by hand are told apart and lose the mark", () => {
  assert.deepEqual(manualLine("Rodrigo taps Sol Ring (manual)"), { manual: true, text: "Rodrigo taps Sol Ring" });
  assert.deepEqual(manualLine("Rodrigo rolls a d20: 17 (manual)"), { manual: true, text: "Rodrigo rolls a d20: 17" });
  assert.deepEqual(manualLine("Ana casts Lightning Bolt."), { manual: false, text: "Ana casts Lightning Bolt." });
});

test("the mock annotates a snapshot by the bridge's rule", () => {
  const state = table({ seats: [seat("0", { hand: [card({ id: "h1" })], battlefield: [card({ id: "b1", tapped: true })] }), seat("1", { battlefield: [card({ id: "b2", owner: "1", controller: "1", faceDown: true, name: "" })] })] });
  annotateManual(state, "0", "relaxed");
  assert.deepEqual(state.manual, { level: "relaxed", ask: true });
  assert.deepEqual(state.seats[0].hand?.[0].manual, ["toBattlefield", "toBattlefieldFaceDown", "toGraveyard", "toExile", "toLibraryTop", "toLibraryBottom", "reveal"]);
  assert.deepEqual(state.seats[0].battlefield[0].manual?.slice(0, 2), ["untap", "counters"]);
  // Another player's hidden face-down permanent: tap and counters only.
  assert.deepEqual(state.seats[1].battlefield[0].manual, ["tap", "counters"]);
  assert.deepEqual(state.seats[1].manual, ["life", "counters"]);
});

test("the mock carries out an action by hand and answers it by its id", () => {
  const game = new MockGame({ seats: 3, manual: "relaxed", setup: "developed" });
  game.start();
  // Keep the opening hand, then play on until the local seat has priority on an empty stack.
  let prompt = game.openPrompt;
  for (let step = 0; step < 60 && prompt && !(prompt.kind === "priority" && game.snapshot().stack.length === 0); step += 1) {
    const answer = prompt.kind === "mulligan" ? { kind: "mulligan" as const, keep: true } : prompt.kind === "pick" ? { kind: "pick" as const, ids: [...prompt.seats, ...prompt.objects].slice(0, Math.max(1, prompt.min)) } : prompt.kind === "order" ? { kind: "order" as const, ids: prompt.objects } : { kind: "pass" as const };
    game.receive({ t: "answer", id: prompt.id, answer });
    prompt = game.openPrompt;
  }
  const before = game.snapshot();
  assert.equal(before.stage, "playing");
  const life = before.seats[0].life;
  const out = game.receive({ t: "manual", id: "a1", action: { kind: "life", seat: "0", delta: -3 } });
  assert.deepEqual(out.filter((message) => message.t === "manual"), [{ t: "manual", id: "a1", status: "done" }]);
  assert.equal(game.snapshot().seats[0].life, life - 3);
  assert.ok(out.some((message) => message.t === "log" && message.text.endsWith("(manual)")));
  // The third seat refuses what is asked of it.
  const denied = game.receive({ t: "manual", id: "a2", action: { kind: "life", seat: "2", delta: 1 } }).filter((message) => message.t === "manual");
  assert.deepEqual(denied.map((message) => message.t === "manual" && message.status), ["asking", "denied"]);
  // One's own draw asks nobody; an object the snapshot does not show is refused.
  const drawn = game.receive({ t: "manual", id: "a3", action: { kind: "draw", count: 1 } }).filter((message) => message.t === "manual");
  assert.equal(drawn.length, 1);
  assert.equal(drawn[0].t === "manual" && drawn[0].status, "done");
  const wrong = game.receive({ t: "manual", id: "a4", action: { kind: "tap", object: "nope", tapped: true } }).filter((message) => message.t === "manual");
  assert.equal(wrong[0].t === "manual" && wrong[0].status, "refused");
});

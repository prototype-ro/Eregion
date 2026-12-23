import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanLabel, covers, flowButtons, isQuickPick, keyHints, keyOutcome, lineHints, loadSwitch, manaSource, oneLineRules, passingOver, payKey, pickCount, plainCost, promptLines, shouldAutoPay, storeSwitch, typedNumber, type KeyPress } from "./flow.ts";
import type { Prompt } from "./protocol.ts";
import { startSelection } from "./selection.ts";

const base = { id: "p1", text: "", source: null, cancellable: false } as const;
const priority: Prompt = { ...base, kind: "priority", canPass: true, passUntil: ["stackEmpty", "endOfTurn", "myTurn"] };
const mana = (cost: string, payable: string[] = ["a", "b"], pool: ("W" | "U" | "B" | "R" | "G" | "C")[] = []): Prompt => ({ ...base, kind: "mana", cost, payable, pool, source: "spell", cancellable: true });
const press = (key: string, code = "", shift = false): KeyPress => ({ key, code: code || (key.length === 1 ? `Key${key.toUpperCase()}` : key), shift });

const mountain = { typeLine: "Basic Land — Mountain", rulesText: "({T}: Add {R}.)" };
const island = { typeLine: "Basic Land — Island", rulesText: "" };
const solRing = { typeLine: "Artifact", rulesText: "{T}: Add {C}{C}." };
const treasure = { typeLine: "Token Artifact — Treasure", rulesText: "{T}, Sacrifice this artifact: Add one mana of any color." };
const painLand = { typeLine: "Land", rulesText: "{T}: Add {C}.\n{T}: Add {U} or {R}. Shivan Reef deals 1 damage to you." };
const command = { typeLine: "Land", rulesText: "{T}: Add one mana of any color in your commander's color identity." };

test("settings are on unless saved as off", () => {
  assert.equal(loadSwitch(null), true);
  assert.equal(loadSwitch("on"), true);
  assert.equal(loadSwitch("off"), false);
  assert.equal(loadSwitch(storeSwitch(false)), false);
  assert.equal(loadSwitch(storeSwitch(true)), true);
});

test("a plain cost is numbers and colour symbols only", () => {
  assert.deepEqual(plainCost("{2}{R}{R}"), { generic: 2, colored: ["R", "R"] });
  assert.deepEqual(plainCost("{C}"), { generic: 0, colored: ["C"] });
  assert.equal(plainCost("{X}{R}"), null);
  assert.equal(plainCost("{W/U}{1}"), null);
  assert.equal(plainCost("{2/W}"), null);
  assert.equal(plainCost("{B/P}"), null);
  assert.equal(plainCost("{S}"), null);
  assert.equal(plainCost(""), null);
  assert.equal(plainCost("{0}"), null);
  assert.equal(plainCost("2R"), null);
  assert.equal(plainCost("{1} and a life"), null);
});

test("mana sources are read from text, and from a basic land type without text", () => {
  assert.deepEqual(manaSource(mountain), { amount: 1, colors: ["R"], plain: true });
  assert.deepEqual(manaSource(island), { amount: 1, colors: ["U"], plain: true });
  assert.deepEqual(manaSource(solRing), { amount: 2, colors: ["C"], plain: true });
  assert.equal(manaSource(treasure).plain, false);
  assert.equal(manaSource(painLand).plain, false);
  assert.equal(manaSource(command).plain, true);
  assert.deepEqual(manaSource(command).colors, ["W", "U", "B", "R", "G"]);
  assert.equal(manaSource({ typeLine: "Land", rulesText: "{T}: Add {R} or {G}." }).amount, 1);
  assert.equal(manaSource({ typeLine: "Land", rulesText: "{T}: Add {R}{G}." }).amount, 1);
  assert.equal(manaSource({ typeLine: "Creature — Elf", rulesText: "{T}: Add {G}{G}{G}." }).amount, 3);
  assert.equal(manaSource({ typeLine: "Land", rulesText: "{1}, {T}: Add {R}{W}." }).plain, false);
  assert.equal(manaSource({ typeLine: "Land", rulesText: "{T}: Add {B}. You lose 1 life." }).plain, false);
  assert.equal(manaSource({ typeLine: "Creature", rulesText: "Flying" }).plain, false);
  assert.equal(manaSource({ typeLine: "Land", rulesText: "{T}: Add X mana of any one color." }).amount, 1);
});

test("covering a cost places coloured symbols before generic", () => {
  assert.equal(covers({ generic: 1, colored: ["R"] }, [["R"], ["U"]]), true);
  assert.equal(covers({ generic: 1, colored: ["R"] }, [["U"], ["U"]]), false);
  assert.equal(covers({ generic: 0, colored: ["U", "R"] }, [["U", "R"], ["R"]]), true);
  assert.equal(covers({ generic: 0, colored: ["U", "R"] }, [["U", "R"], ["U"]]), true);
  assert.equal(covers({ generic: 0, colored: ["U", "U"] }, [["U", "R"], ["R"]]), false);
  assert.equal(covers({ generic: 3, colored: [] }, [["C"], ["C"]]), false);
  assert.equal(covers({ generic: 0, colored: ["C"] }, [["R"]]), false);
});

test("a cost is paid without asking only when nothing in it is a choice", () => {
  const input = { enabled: true, byHand: false, tried: false, pool: {} };
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{1}{R}"), sources: [mountain, island] }), true);
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{1}{R}"), sources: [mountain, island], enabled: false }), false);
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{1}{R}"), sources: [mountain, island], byHand: true }), false);
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{1}{R}"), sources: [mountain, island], tried: true }), false);
  assert.equal(shouldAutoPay({ ...input, prompt: priority, sources: [] }), false);
  assert.equal(shouldAutoPay({ ...input, prompt: null, sources: [] }), false);
  // X, hybrid and Phyrexian are the player's to decide.
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{X}{R}"), sources: [mountain, island] }), false);
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{U/R}"), sources: [mountain, island] }), false);
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{R/P}"), sources: [mountain, island] }), false);
  // Not enough, or not the colour.
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{2}{R}"), sources: [mountain, island] }), false);
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{R}{R}"), sources: [mountain, island] }), false);
  // Sol Ring gives two.
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{2}{R}"), sources: [mountain, solRing] }), true);
  // A source with a price of its own, or one the table does not know, leaves the question open.
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{1}"), sources: [mountain, treasure] }), false);
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{1}"), sources: [mountain, painLand] }), false);
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{1}"), sources: [mountain, null] }), false);
  // Floating mana counts, as many as the pool holds.
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{1}{R}", [], ["R"]), sources: [], pool: { R: 2 } }), true);
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{1}{R}", [], ["R"]), sources: [], pool: { R: 1 } }), false);
  assert.equal(shouldAutoPay({ ...input, prompt: mana("{1}{R}", ["a"], ["R"]), sources: [island], pool: { R: 1 } }), true);
});

test("the same payment coming back is told from the next one", () => {
  assert.equal(payKey(mana("{1}{R}")), "spell|{1}{R}");
  assert.notEqual(payKey(mana("{1}{R}")), payKey(mana("{R}")));
  assert.equal(payKey(priority), "");
});

test("End turn is over when the turn has changed", () => {
  const state = { turn: 4, activeSeat: "2", stack: [{}] };
  assert.equal(passingOver({ until: "endOfTurn", turn: 4 }, state), false);
  assert.equal(passingOver({ until: "endOfTurn", turn: 4 }, { ...state, turn: 5 }), true);
  assert.equal(passingOver({ until: "stackEmpty", turn: 4 }, state), false);
  assert.equal(passingOver({ until: "stackEmpty", turn: 4 }, { ...state, stack: [] }), true);
});

const flowed = (flow: string): Prompt => ({ ...priority, flow } as Prompt);
const shape = (prompt: Prompt | null, stack = 0) => flowButtons(prompt, stack).map((button) => `${button.id}${button.main ? "*" : ""}${button.key ? `[${button.key}]` : ""}`);

test("the buttons of a priority prompt come from its flow", () => {
  // Something on the stack: OK lets it resolve.
  assert.deepEqual(shape(flowed("respond"), 1), ["ok*[Space]"]);
  assert.deepEqual(flowButtons(flowed("respond"), 1)[0].answer, { kind: "pass" });
  // Own turn before combat: Attack is the main button, End turn beside it.
  assert.deepEqual(shape(flowed("main")), ["endTurn[E]", "attack*[Space]"]);
  assert.deepEqual(flowButtons(flowed("main")).map((button) => button.answer), [{ kind: "pass", until: "endOfTurn" }, { kind: "pass" }]);
  // After combat, or with no legal attackers: End turn only, and it is the main button.
  assert.deepEqual(shape(flowed("afterCombat")), ["endTurn*[Space]"]);
  assert.deepEqual(flowButtons(flowed("afterCombat"))[0].answer, { kind: "pass", until: "endOfTurn" });
  // Asked because Hold is on, or in combat with a trick to play: OK moves on.
  for (const flow of ["held", "combat"]) {
    assert.deepEqual(shape(flowed(flow)), ["ok*[Space]"], flow);
    assert.deepEqual(flowButtons(flowed(flow))[0].answer, { kind: "pass" }, flow);
  }
  assert.deepEqual(flowButtons(null), []);
  assert.deepEqual(flowButtons({ ...base, kind: "yesNo", yes: "Yes", no: "No" }), []);
});

test("a flow this table does not know is a single OK, a plain pass", () => {
  assert.deepEqual(shape(flowed("somethingNew"), 3), ["ok*[Space]"]);
  assert.deepEqual(flowButtons(flowed("somethingNew"))[0].answer, { kind: "pass" });
});

test("OK to all is offered beside OK when the stack holds two or more", () => {
  assert.deepEqual(shape(flowed("respond"), 2), ["okAll", "ok*[Space]"]);
  assert.deepEqual(flowButtons(flowed("respond"), 20)[0].answer, { kind: "pass", until: "stackEmpty" });
  // Only when responding: a held or combat question never passes a whole stack away.
  assert.deepEqual(shape(flowed("held"), 5), ["ok*[Space]"]);
  assert.deepEqual(shape(flowed("respond"), 0), ["ok*[Space]"]);
});

test("an older bridge sends no flow: one Pass, and End turn when it offers that pass", () => {
  assert.deepEqual(shape(priority, 1), ["endTurn[E]", "pass*[Space]"]);
  assert.deepEqual(flowButtons(priority).map((button) => button.answer), [{ kind: "pass", until: "endOfTurn" }, { kind: "pass" }]);
  assert.deepEqual(shape({ ...priority, passUntil: ["nextStep"] } as Prompt), ["pass*[Space]"]);
});

test("priority keys: Space is the main button, E ends the turn, nothing else passes", () => {
  const none = startSelection(priority);
  const space = press(" ", "Space");
  assert.deepEqual(keyOutcome(flowed("respond"), none, space), { do: "answer", answer: { kind: "pass" } });
  assert.deepEqual(keyOutcome(flowed("main"), none, space), { do: "answer", answer: { kind: "pass" } });
  assert.deepEqual(keyOutcome(flowed("main"), none, press("e")), { do: "answer", answer: { kind: "pass", until: "endOfTurn" } });
  assert.deepEqual(keyOutcome(flowed("afterCombat"), none, space), { do: "answer", answer: { kind: "pass", until: "endOfTurn" } });
  assert.deepEqual(keyOutcome(flowed("afterCombat"), none, press("E")), { do: "answer", answer: { kind: "pass", until: "endOfTurn" } });
  // E ends a turn only where End turn is on offer.
  for (const flow of ["respond", "held", "combat", "somethingNew"]) assert.equal(keyOutcome(flowed(flow), none, press("e")), null, flow);
  // Shift changes nothing: there is one main button.
  assert.deepEqual(keyOutcome(flowed("respond"), none, press(" ", "Space", true)), { do: "answer", answer: { kind: "pass" } });
  // The keys of the long passes are gone.
  for (const key of ["r", "t", "p", "d", "b"]) for (const flow of ["respond", "main", "afterCombat", "held"]) assert.equal(keyOutcome(flowed(flow), none, press(key)), null, `${key} ${flow}`);
  for (const key of ["r", "t", "p", "d", "b"]) assert.equal(keyOutcome(priority, none, press(key)), null, key);
  // No flow: Space passes, E ends the turn.
  assert.deepEqual(keyOutcome(priority, none, space), { do: "answer", answer: { kind: "pass" } });
  assert.deepEqual(keyOutcome(priority, none, press("E")), { do: "answer", answer: { kind: "pass", until: "endOfTurn" } });
  assert.equal(keyOutcome(priority, none, press("y")), null);
  assert.equal(keyOutcome(priority, none, press("Enter")), null);
  assert.equal(keyOutcome(priority, none, press("Escape")), null);
  assert.equal(keyOutcome(null, none, space), null);
});

test("yes or no, mulligan, options and piles have their keys", () => {
  const yesNo: Prompt = { ...base, kind: "yesNo", yes: "Yes", no: "No" };
  assert.deepEqual(keyOutcome(yesNo, startSelection(yesNo), press("y")), { do: "answer", answer: { kind: "yesNo", value: true } });
  assert.deepEqual(keyOutcome(yesNo, startSelection(yesNo), press("N")), { do: "answer", answer: { kind: "yesNo", value: false } });
  assert.equal(keyOutcome(yesNo, startSelection(yesNo), press("Enter")), null);
  const mulligan: Prompt = { ...base, kind: "mulligan", handSize: 7 };
  assert.deepEqual(keyOutcome(mulligan, startSelection(mulligan), press("k")), { do: "answer", answer: { kind: "mulligan", keep: true } });
  assert.deepEqual(keyOutcome(mulligan, startSelection(mulligan), press("m")), { do: "answer", answer: { kind: "mulligan", keep: false } });
  const one: Prompt = { ...base, kind: "choice", min: 1, max: 1, options: [{ key: "a", label: "A" }, { key: "b", label: "B" }], cancellable: true };
  assert.deepEqual(keyOutcome(one, startSelection(one), press("2", "Digit2")), { do: "answer", answer: { kind: "choice", keys: ["b"] } });
  assert.deepEqual(keyOutcome(one, startSelection(one), press("!", "Numpad1")), { do: "answer", answer: { kind: "choice", keys: ["a"] } });
  assert.equal(keyOutcome(one, startSelection(one), press("3", "Digit3")), null);
  assert.equal(keyOutcome(one, startSelection(one), press("Enter")), null);
  assert.deepEqual(keyOutcome(one, startSelection(one), press("Escape")), { do: "cancel" });
  const some: Prompt = { ...one, min: 1, max: 2 };
  assert.deepEqual(keyOutcome(some, startSelection(some), press("1", "Digit1")), { do: "toggle", key: "a" });
  assert.equal(keyOutcome(some, startSelection(some), press("Enter")), null);
  assert.deepEqual(keyOutcome(some, { ...startSelection(some), keys: ["a"] }, press("Enter")), { do: "answer", answer: { kind: "choice", keys: ["a"] } });
  const piles: Prompt = { ...base, kind: "piles", piles: [["a"], ["b"]], shown: [] };
  assert.deepEqual(keyOutcome(piles, startSelection(piles), press("2", "Digit2")), { do: "answer", answer: { kind: "piles", pile: 1 } });
  assert.equal(keyOutcome(piles, startSelection(piles), press("3", "Digit3")), null);
});

test("Enter confirms attackers, blockers and a finished pick, and pays the rest of a cost", () => {
  const attackers: Prompt = { ...base, kind: "attackers", canAttack: ["a", "b"], defenders: ["2"] };
  assert.deepEqual(keyOutcome(attackers, { ...startSelection(attackers), attacks: { a: "2" } }, press("Enter")), { do: "answer", answer: { kind: "attackers", attacks: [{ attacker: "a", defender: "2" }] } });
  assert.deepEqual(keyOutcome(attackers, startSelection(attackers), press("Enter")), { do: "answer", answer: { kind: "attackers", attacks: [] } });
  const blockers: Prompt = { ...base, kind: "blockers", canBlock: ["a"], attackers: ["x"] };
  assert.deepEqual(keyOutcome(blockers, { ...startSelection(blockers), blocks: { a: "x" } }, press("Enter")), { do: "answer", answer: { kind: "blockers", blocks: [{ blocker: "a", attacker: "x" }] } });
  const two: Prompt = { ...base, kind: "pick", min: 2, max: 2, objects: ["a", "b", "c"], seats: [], optional: false, shown: [] };
  assert.equal(keyOutcome(two, { ...startSelection(two), picks: ["a"] }, press("Enter")), null);
  assert.deepEqual(keyOutcome(two, { ...startSelection(two), picks: ["a", "b"] }, press("Enter")), { do: "answer", answer: { kind: "pick", ids: ["a", "b"] } });
  assert.deepEqual(keyOutcome(mana("{1}"), startSelection(mana("{1}")), press("Enter")), { do: "answer", answer: { kind: "mana", done: true } });
  assert.deepEqual(keyOutcome(mana("{1}"), startSelection(mana("{1}")), press("Escape")), { do: "cancel" });
  assert.equal(keyOutcome(attackers, startSelection(attackers), press("Escape")), null);
});

test("a pick of one at most is answered by the first tap", () => {
  const pick = (min: number, max: number): Prompt => ({ ...base, kind: "pick", min, max, objects: ["a"], seats: [], optional: false, shown: [] });
  assert.equal(isQuickPick(pick(1, 1)), true);
  assert.equal(isQuickPick(pick(0, 1)), true);
  assert.equal(isQuickPick(pick(1, 2)), false);
  assert.equal(isQuickPick(pick(2, 2)), false);
  assert.equal(isQuickPick(priority), false);
  assert.equal(isQuickPick(null), false);
});

test("the keys line names the keys of the open prompt", () => {
  assert.deepEqual(keyHints(flowed("main"), true).map((hint) => `${hint.keys}:${hint.hint}`), ["E:endTurn", "Space:attack", "Shift+click:byHand"]);
  assert.deepEqual(keyHints(flowed("afterCombat"), true).map((hint) => `${hint.keys}:${hint.hint}`), ["Space:endTurn", "Shift+click:byHand"]);
  assert.deepEqual(keyHints(flowed("respond"), false).map((hint) => `${hint.keys}:${hint.hint}`), ["Space:ok", "Shift+click:byHand"]);
  assert.deepEqual(keyHints(priority, true).map((hint) => `${hint.keys}:${hint.hint}`), ["E:endTurn", "Space:pass", "Shift+click:byHand"]);
  assert.deepEqual(keyHints({ ...priority, passUntil: ["nextStep", "endOfTurn"] } as Prompt, false).map((hint) => `${hint.keys}:${hint.hint}`), ["E:nextTurn", "Space:pass", "Shift+click:byHand"]);
  assert.deepEqual(keyHints({ ...base, kind: "yesNo", yes: "Yes", no: "No" }, true).map((hint) => hint.keys), ["Y", "N"]);
  const choice: Prompt = { ...base, kind: "choice", min: 1, max: 1, options: Array.from({ length: 12 }, (_, i) => ({ key: `${i}`, label: `${i}` })), cancellable: true };
  assert.deepEqual(keyHints(choice, true).map((hint) => hint.keys), ["1-9", "Esc"]);
  assert.deepEqual(keyHints(mana("{1}"), true).map((hint) => `${hint.keys}:${hint.hint}`), ["Enter:pay", "Esc:cancel"]);
  assert.deepEqual(keyHints({ ...base, kind: "pick", min: 1, max: 1, objects: [], seats: [], optional: false, shown: [] }, true), []);
  assert.deepEqual(keyHints({ ...base, kind: "attackers", canAttack: [], defenders: [] }, true).map((hint) => hint.keys), ["Enter"]);
  assert.deepEqual(keyHints(null, true), []);
});

test("the keys line holds what no answer shows: paying by hand, and walking round the tables", () => {
  assert.deepEqual(lineHints(priority, true, true).map((hint) => hint.keys), ["Shift+click", "Tab", "O"]);
  assert.deepEqual(lineHints(priority, true, false).map((hint) => hint.keys), ["Tab", "O"]);
  assert.deepEqual(lineHints(mana("{1}"), true, true).map((hint) => hint.keys), ["Tab", "O"]);
  assert.deepEqual(lineHints(null, true, true), []);
});

test("the engine's numbering is taken off option labels", () => {
  assert.equal(cleanLabel("1. {1}{R}: Mishra's Factory becomes a 2/2 creature."), "{1}{R}: Mishra's Factory becomes a 2/2 creature.");
  assert.equal(cleanLabel("12. Cancel"), "Cancel");
  assert.equal(cleanLabel("2) {T}: Add {C}."), "{T}: Add {C}.");
  assert.equal(cleanLabel("Destroy target artifact."), "Destroy target artifact.");
  assert.equal(cleanLabel("1.5 damage"), "1.5 damage");
  assert.equal(cleanLabel("3 cards"), "3 cards");
});

test("a prompt's second line is dropped when it only names the card shown beside it", () => {
  assert.deepEqual(promptLines("Choose spell or ability to play\nMishra's Factory", "Mishra's Factory"), { title: "Choose spell or ability to play", rest: null });
  assert.deepEqual(promptLines("Choose spell or ability to play\nMishra's Factory"), { title: "Choose spell or ability to play", rest: "Mishra's Factory" });
  assert.deepEqual(promptLines("Pay {1}{R}."), { title: "Pay {1}{R}.", rest: null });
  assert.deepEqual(promptLines(""), { title: "", rest: null });
});

test("a pick's count reads naturally with no least", () => {
  assert.deepEqual(pickCount(1, 2, 2), { key: "table.hint.chosen", values: { chosen: 1, need: 2 } });
  assert.deepEqual(pickCount(1, 0, 1), { key: "table.hint.chosenUpTo", values: { chosen: 1, max: 1 } });
  assert.deepEqual(pickCount(0, 2, 4), { key: "table.hint.chosenRange", values: { chosen: 0, min: 2, max: 4 } });
});

test("rules text for one line loses its reminder text", () => {
  assert.equal(oneLineRules("Haste (This creature can attack and {T} as soon as it comes under your control.)"), "Haste");
  assert.equal(oneLineRules("Flying\n{R}: This creature gets +1/+0 until end of turn."), "Flying · {R}: This creature gets +1/+0 until end of turn.");
  assert.equal(oneLineRules(""), "");
});

test("Enter does not choose nothing while the cast can still be backed out of", () => {
  const target: Prompt = { ...base, kind: "pick", min: 0, max: 1, objects: ["a", "b"], seats: [], optional: true, shown: [], cancellable: true };
  const none = startSelection(target);
  assert.equal(keyOutcome(target, none, press("Enter")), null);
  assert.deepEqual(keyOutcome(target, { ...none, picks: ["a"] }, press("Enter")), { do: "answer", answer: { kind: "pick", ids: ["a"] } });
  // Not cancellable, several wanted: choosing nothing is an ordinary answer.
  const several: Prompt = { ...target, max: 2, cancellable: false };
  assert.deepEqual(keyOutcome(several, startSelection(several), press("Enter")), { do: "answer", answer: { kind: "pick", ids: [] } });
});

test("a search for up to one card is answered by the first tap", () => {
  const search = { id: "p", text: "", source: null, cancellable: false, kind: "pick", min: 0, max: 1, objects: ["a", "b"], seats: [], optional: true, shown: [] } satisfies Prompt;
  assert.equal(isQuickPick(search), true);
  assert.equal(isQuickPick({ ...search, max: 2 }), false);
  assert.equal(isQuickPick({ ...search, min: 1, optional: false }), true);
});

test("Enter never fails a search with nothing chosen", () => {
  const search = { id: "p", text: "", source: null, cancellable: false, kind: "pick", min: 0, max: 1, objects: ["a"], seats: [], optional: true, shown: [] } satisfies Prompt;
  assert.equal(keyOutcome(search, startSelection(search), press("Enter")), null);
});

test("a typed count is kept between the least and the most, and anything else is not a number", () => {
  assert.equal(typedNumber("40", 0, 99), 40);
  assert.equal(typedNumber(" 7 ", 0, 99), 7);
  assert.equal(typedNumber("400", 0, 40), 40);
  assert.equal(typedNumber("0", 1, 40), 1);
  assert.equal(typedNumber("-3", 0, 40), 0);
  assert.equal(typedNumber("99999999999999999999999999", 0, 40), 40);
  for (const text of ["", "x", "4.5", "1e3", "four"]) assert.equal(typedNumber(text, 0, 40), null, text);
});

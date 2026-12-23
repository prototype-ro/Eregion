import assert from "node:assert/strict";
import { test } from "node:test";
import { fanBox, fanPoses, listNames, mulliganView, mulliganWords, namedIn, otherWords } from "./mulligan.ts";
import type { GameObject, Prompt, Seat, TableState } from "./protocol.ts";

const card = (id: string): GameObject => ({ id, name: `Card ${id}`, faceDown: false, kind: "card", typeLine: "Instant", manaCost: "{R}", rulesText: "", power: null, toughness: null, loyalty: null, owner: "0", controller: "0", tapped: false, summoningSick: false, counters: {}, damage: 0, attachedTo: null, targets: [], isCommander: false, image: null, canAct: false });
const hand = ["a", "b", "c", "d", "e", "f", "g"].map(card);
const seat = (id: string, name: string, over: Partial<Seat> = {}): Seat => ({ id, name, userId: null, connected: true, lost: false, life: 40, counters: {}, commanderDamage: {}, manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, handCount: 7, libraryCount: 92, hand: null, battlefield: [], graveyard: [], exile: [], command: [], sleeve: null, playmat: null, ...over });
const state = (over: Partial<TableState> = {}): TableState => ({
  stage: "pregame",
  turn: 0,
  phase: null,
  step: null,
  activeSeat: null,
  prioritySeat: null,
  seats: [seat("0", "Aldis", { hand, pregame: { state: "deciding", mulligans: 0 } }), seat("1", "Mirel", { pregame: { state: "kept", mulligans: 1 }, handCount: 6 }), seat("2", "Thane", { pregame: { state: "deciding", mulligans: 2 } })],
  stack: [],
  combat: [],
  startingSeat: "1",
  ...over,
});
const mulligan = (over: Partial<Extract<Prompt, { kind: "mulligan" }>> = {}): Prompt => ({ id: "m", kind: "mulligan", text: "Keep?", source: null, cancellable: false, handSize: 7, mulligans: 0, bottomIfKept: 0, nextFree: true, hand: hand.map((one) => one.id), ...over });

test("keep: honest counts from the prompt, the free mulligan named", () => {
  const view = mulliganView(state(), mulligan(), "0")!;
  assert.equal(view.moment, "keep");
  assert.equal(view.hand.length, 7);
  assert.equal(view.bottom, 0);
  assert.equal(view.nextBottom, 0);
  const words = mulliganWords(view, 0);
  assert.equal(words.title, "Your opening hand");
  assert.equal(words.keep, "Keep 7");
  assert.equal(words.mulligan, "Mulligan, free");
  assert.match(words.details.join(" "), /first mulligan is free/);
  assert.deepEqual(view.first, { id: "1", name: "Mirel", you: false });
  assert.equal(view.twoPlayers, false);

  const second = mulliganView(state(), mulligan({ mulligans: 2, bottomIfKept: 1, nextFree: false }), "0")!;
  const said = mulliganWords(second, 0);
  assert.equal(said.title, "Mulligan 2: 7 new cards");
  assert.equal(said.keep, "Keep 7, bottom 1");
  assert.equal(said.mulligan, "Mulligan");
  assert.match(said.details[0], /put 1 of these 7 on the bottom and play with 6/);
  assert.match(said.details[1], /put 2 on the bottom when you keep/);
});

test("keep: an older adapter without the counts gets no promised numbers", () => {
  const view = mulliganView(state(), { id: "m", kind: "mulligan", text: "", source: null, cancellable: false, handSize: 7 }, "0")!;
  assert.equal(view.bottom, null);
  const words = mulliganWords(view, 0);
  assert.equal(words.keep, "Keep 7");
  assert.doesNotMatch(words.details.join(" "), /bottom/);
});

test("keep: a mulligan that would leave nothing is not offered", () => {
  const view = mulliganView(state(), mulligan({ mulligans: 6, bottomIfKept: 6, nextFree: false }), "0")!;
  assert.equal(view.canMulligan, false);
});

test("bottom: the pick with purpose, counted down; the order explained", () => {
  const pick: Prompt = { id: "b", kind: "pick", text: "", source: null, cancellable: false, min: 2, max: 2, objects: hand.map((one) => one.id), seats: [], optional: false, shown: [], purpose: "mulliganBottom" };
  const view = mulliganView(state(), pick, "0")!;
  assert.equal(view.moment, "bottom");
  assert.equal(view.need, 2);
  assert.match(mulliganWords(view, 1).details[0], /^Choose 1 more\./);
  assert.match(mulliganWords(view, 2).details[0], /last one chosen ends at the very bottom/);
  assert.equal(mulliganWords(view, 0).confirm, "Put 2 on the bottom");
});

test("waiting and the others' progress; the opening-hand question", () => {
  const view = mulliganView(state(), null, "0")!;
  assert.equal(view.moment, "waiting");
  assert.equal(mulliganWords(view, 0).details[0], "Waiting for Thane. You can still look at your hand.");
  const [mirel, thane] = view.others;
  assert.equal(otherWords(mirel, false), "Kept 6");
  assert.equal(otherWords(thane, false), "Mulligan 2, deciding");
  assert.equal(otherWords({ ...thane, state: "waiting" }, false), "Not yet asked");
  assert.equal(listNames(["A", "B", "C"]), "A, B and C");
  const leyline: Prompt = { id: "y", kind: "yesNo", text: "", source: "c", cancellable: false, yes: "Yes", no: "No" };
  const reveal = mulliganView(state(), leyline, "0")!;
  assert.equal(reveal.moment, "reveal");
  assert.equal(reveal.reveal?.name, "Card c");
  assert.equal(mulliganView(state({ stage: "playing" }), null, "0"), null);
});

test("fan: one arc on a wide screen, two arcs on a phone that overlap by a third at most", () => {
  const wide = fanPoses(fanBox(1440, 900), 7, Array(7).fill(-1), -1, "keep");
  assert.equal(new Set(wide.map((pose) => Math.round(pose.y))).size > 1, true, "an arc, not a line");
  assert.ok(wide.every((pose) => pose.x - pose.w / 2 >= 0 && pose.x + pose.w / 2 <= 1440));
  const box = fanBox(390, 844);
  assert.equal(box.narrow, true);
  const phone = fanPoses(box, 7, Array(7).fill(-1), -1, "keep");
  const upper = phone.slice(0, 4);
  const lower = phone.slice(4);
  const h = phone[0].w * (88 / 63);
  const rowGap = Math.min(...lower.map((pose) => pose.y)) - Math.min(...upper.map((pose) => pose.y));
  assert.ok(rowGap >= h * 0.6, `rows ${rowGap} apart for cards ${h} tall`);
  assert.ok(phone.every((pose) => pose.y + (pose.w * 88) / 63 / 2 <= 844 - box.bottom + 40), "above the question");
  // Chosen for the bottom: the card drops out of the arc and dims; the focused card rises.
  const picked = fanPoses(fanBox(1440, 900), 7, [-1, 0, -1, -1, -1, -1, -1], 3, "bottom");
  assert.ok(picked[1].y > wide[1].y && picked[1].dim > 0);
  assert.ok(picked[3].y < wide[3].y && picked[3].scale > 1);
});

test("before the game: only the bottom pick is a bottom pick; the opening-hand question finds its card by name", () => {
  const choose: Prompt = { id: "c", kind: "pick", text: "Select a card for opening hand action", source: null, cancellable: false, min: 0, max: 1, objects: [hand[0].id], seats: [], optional: true, shown: [] };
  // Asked by the table as usual (the hand shows), not as the mulligan screen.
  assert.equal(mulliganView(state(), choose, "0"), null);
  const named = [...hand.slice(0, 6), { ...hand[6], name: "Leyline of Anticipation" }];
  const yes: Prompt = { id: "y", kind: "yesNo", text: "Put Leyline of Anticipation on the battlefield?", source: null, cancellable: false, yes: "Yes", no: "No" };
  const view = mulliganView(state({ seats: [seat("0", "Aldis", { hand: named }), seat("1", "Mirel")] }), yes, "0")!;
  assert.equal(view.moment, "reveal");
  assert.equal(view.reveal?.name, "Leyline of Anticipation");
  assert.equal(namedIn("Nothing here", named), null);
});

test("before the game: choosing who starts is a seat pick, asked plainly, never a bottom pick", () => {
  const who: Prompt = { id: "s", kind: "pick", text: "Select a starting player", source: null, cancellable: false, min: 1, max: 1, objects: [], seats: ["0", "1"], shown: [] };
  assert.equal(mulliganView(state(), who, "0"), null);
});

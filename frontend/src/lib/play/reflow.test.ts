import assert from "node:assert/strict";
import { test } from "node:test";
import type { GameObject, ObjectId } from "./protocol.ts";
import { emptyReflow, heldPiles, HOLD_CAP, HOLD_LIMIT, planReflow, remember, type ReflowInput, type ReflowState } from "./reflow.ts";
import { appendLate, arrangeRows, layoutOf } from "./worlds.ts";

let made = 0;
function card(typeLine: string, extra: Partial<GameObject> = {}): GameObject {
  made += 1;
  const creature = typeLine.includes("Creature");
  return { id: `r${made}`, name: `Card ${made}`, faceDown: false, kind: "card", typeLine, manaCost: "", rulesText: "", power: creature ? "2" : null, toughness: creature ? "2" : null, loyalty: null, owner: "0", controller: "0", tapped: false, summoningSick: false, counters: {}, damage: 0, attachedTo: null, targets: [], isCommander: false, image: null, canAct: false, ...extra };
}

const layout = layoutOf("right");
/** Lays a plan out the way the table does, and remembers the order used. */
function lay(state: ReflowState, input: ReflowInput) {
  const plan = planReflow(state, input);
  const laid = arrangeRows(plan.arrange, layout, 1, new Set(), new Map(), plan.keepOrder);
  const cards = [...laid, ...appendLate(laid, plan.late, 1)];
  const at = new Map(cards.map((each) => [each.id, each.x]));
  // Only what was laid out among the rest is remembered: a late card stays late until the reflow.
  return { plan, at, state: remember(plan.state, laid.map((each) => each.id)) };
}
const exits = (table: Record<string, { started: number | null; done: boolean }>) => (id: ObjectId) => table[id] ?? { started: null, done: true };

test("a card that leaves keeps its slot while its exit plays: nothing beside it moves", () => {
  const row = [card("Creature"), card("Creature"), card("Creature"), card("Creature")];
  const first = lay(emptyReflow(), { before: [], after: row, now: 0, exit: exits({}) });
  const after = row.filter((_, i) => i !== 1);
  const held = lay(first.state, { before: row, after, now: 1, exit: exits({ [row[1].id]: { started: 1, done: false } }) });
  assert.deepEqual([...held.plan.ghosts], [row[1].id]);
  for (const object of after) assert.equal(held.at.get(object.id), first.at.get(object.id), `${object.id} moved while the slot was held`);
  // Its exit is over: the row closes up, once.
  const done = lay(held.state, { before: after, after, now: 1.9, exit: exits({ [row[1].id]: { started: 1, done: true } }) });
  assert.equal(done.plan.released, true);
  assert.equal(done.plan.ghosts.size, 0);
  assert.notEqual(done.at.get(row[2].id), first.at.get(row[2].id));
  // And then nothing more to release.
  assert.equal(lay(done.state, { before: after, after, now: 2, exit: exits({}) }).plan.released, false);
});

test("a board wipe holds every slot until the last exit ends, then reflows once", () => {
  const row = [card("Creature"), card("Creature"), card("Creature"), card("Artifact")];
  const first = lay(emptyReflow(), { before: [], after: row, now: 0, exit: exits({}) });
  const after = [row[3]];
  const [a, b, c] = row.map((each) => each.id);
  const table: Record<string, { started: number | null; done: boolean }> = { [a]: { started: 0, done: false }, [b]: { started: 0, done: false }, [c]: { started: 0.2, done: false } };
  let step = lay(first.state, { before: row, after, now: 0, exit: exits(table) });
  assert.equal(step.plan.ghosts.size, 3);
  table[a].done = true;
  table[b].done = true;
  step = lay(step.state, { before: after, after, now: 0.8, exit: exits(table) });
  assert.equal(step.plan.released, false, "one exit still playing holds them all");
  assert.equal(step.plan.ghosts.size, 3);
  assert.equal(step.at.get(row[3].id), first.at.get(row[3].id));
  table[c].done = true;
  step = lay(step.state, { before: after, after, now: 1.1, exit: exits(table) });
  assert.equal(step.plan.released, true);
});

test("a hold never outlasts its cap, nor the limit when the exit has not started", () => {
  const row = [card("Creature"), card("Creature")];
  const first = lay(emptyReflow(), { before: [], after: row, now: 0, exit: exits({}) });
  const after = [row[1]];
  const playing = exits({ [row[0].id]: { started: 0.5, done: false } });
  let step = lay(first.state, { before: row, after, now: 0.5, exit: playing });
  step = lay(step.state, { before: after, after, now: 0.5 + HOLD_CAP - 0.01, exit: playing });
  assert.equal(step.plan.released, false);
  assert.equal(lay(step.state, { before: after, after, now: 0.5 + HOLD_CAP, exit: playing }).plan.released, true);
  const waiting = exits({ [row[0].id]: { started: null, done: false } });
  step = lay(first.state, { before: row, after, now: 0, exit: waiting });
  assert.equal(lay(step.state, { before: after, after, now: HOLD_LIMIT - 0.01, exit: waiting }).plan.released, false);
  assert.equal(lay(step.state, { before: after, after, now: HOLD_LIMIT, exit: waiting }).plan.released, true);
});

test("a slower speed stretches the cap and the limit with the exits it waits for", () => {
  const row = [card("Creature"), card("Creature")];
  const first = lay(emptyReflow(), { before: [], after: row, now: 0, exit: exits({}) });
  const after = [row[1]];
  const running = exits({ [row[0].id]: { started: 1, done: false } });
  const held = lay(first.state, { before: row, after, now: 1, exit: running, pace: 2.4 });
  // Past the Fast cap, the slot is still held at Slow; past the stretched cap it is let go.
  assert.equal(lay(held.state, { before: after, after, now: 1 + HOLD_CAP + 0.1, exit: running, pace: 2.4 }).plan.released, false);
  assert.equal(lay(held.state, { before: after, after, now: 1 + HOLD_CAP + 0.1, exit: running }).plan.released, true);
  assert.equal(lay(held.state, { before: after, after, now: 1 + HOLD_CAP * 2.4 + 0.1, exit: running, pace: 2.4 }).plan.released, true);
  const waiting = exits({ [row[0].id]: { started: null, done: false } });
  assert.equal(lay(held.state, { before: after, after, now: 1 + HOLD_LIMIT + 0.1, exit: waiting, pace: 2.4 }).plan.released, false);
  assert.equal(lay(held.state, { before: after, after, now: 1 + HOLD_LIMIT * 2.4 + 0.1, exit: waiting, pace: 2.4 }).plan.released, true);
});

test("with reduced motion the hold is a short beat", () => {
  const row = [card("Creature"), card("Creature")];
  const first = lay(emptyReflow(), { before: [], after: row, now: 0, exit: exits({}) });
  const playing = exits({ [row[0].id]: { started: 0, done: false } });
  const step = lay(first.state, { before: row, after: [row[1]], now: 0, exit: playing, calm: true });
  assert.equal(step.plan.released, false);
  assert.equal(lay(step.state, { before: [row[1]], after: [row[1]], now: 0.31, exit: playing, calm: true }).plan.released, true);
});

test("a card arriving during a hold goes to the end of its row and moves nothing that is holding", () => {
  const lands = [card("Basic Land", { name: "Island" }), card("Basic Land", { name: "Mountain" }), card("Basic Land", { name: "Swamp" })];
  const first = lay(emptyReflow(), { before: [], after: lands, now: 0, exit: exits({}) });
  // The Mountain leaves; a Forest arrives (by name it would sort between the Island and the Mountain).
  const forest = card("Basic Land", { name: "Forest" });
  const after = [lands[0], lands[2], forest];
  const held = lay(first.state, { before: lands, after, now: 0, exit: exits({ [lands[1].id]: { started: 0, done: false } }) });
  assert.equal(held.at.get(lands[0].id), first.at.get(lands[0].id));
  assert.equal(held.at.get(lands[2].id), first.at.get(lands[2].id));
  assert.ok((held.at.get(forest.id) ?? 0) > (held.at.get(lands[2].id) ?? 0), "the newcomer is placed after the rest");
  // Still holding on the next layout: still nothing moves, the newcomer still last.
  const again = lay(held.state, { before: after, after, now: 0.5, exit: exits({ [lands[1].id]: { started: 0, done: false } }) });
  assert.equal(again.at.get(lands[2].id), first.at.get(lands[2].id));
  assert.equal(again.at.get(forest.id), held.at.get(forest.id));
  // At the reflow it takes its sorted place.
  const done = lay(held.state, { before: after, after, now: 1, exit: exits({}) });
  assert.ok((done.at.get(forest.id) ?? 0) < (done.at.get(lands[0].id) ?? 0));
});

test("a card that comes back during its hold (a blink) holds nothing", () => {
  const row = [card("Creature"), card("Creature"), card("Creature")];
  const first = lay(emptyReflow(), { before: [], after: row, now: 0, exit: exits({}) });
  const after = [row[0], row[2]];
  const held = lay(first.state, { before: row, after, now: 0, movedTo: new Map([[row[1].id, "new1"]]), exit: exits({ [row[1].id]: { started: 0, done: false } }) });
  assert.equal(held.plan.ghosts.size, 1);
  const back = { ...row[1], id: "new1" };
  const blink = lay(held.state, { before: after, after: [row[0], row[2], back], now: 0.2, exit: exits({ [row[1].id]: { started: 0, done: false } }) });
  assert.equal(blink.plan.ghosts.size, 0);
  assert.equal(blink.plan.keepOrder, false);
});

test("a token pile that loses its top keeps its place while the top's slot is held", () => {
  const tokens = [1, 2, 3].map(() => card("Token Creature", { name: "Soldier" }));
  const other = card("Creature");
  const field = [...tokens, other];
  const piles = new Map([[tokens[2].id, [tokens[0].id, tokens[1].id]]]);
  const first = arrangeRows(field, layout, 1, new Set(), piles);
  let state = remember(emptyReflow(), first.map((each) => each.id));
  const after = [tokens[0], tokens[1], other];
  const plan = planReflow(state, { before: field, after, now: 0, exit: exits({ [tokens[2].id]: { started: 0, done: false } }) });
  const held = heldPiles(piles, plan.arrange);
  assert.deepEqual([...held.get(tokens[2].id)!], [tokens[0].id, tokens[1].id]);
  const laid = arrangeRows(plan.arrange, layout, 1, new Set(), held, plan.keepOrder);
  const x = (cards: typeof laid, id: string) => cards.find((each) => each.id === id)!.x;
  for (const id of [tokens[0].id, tokens[1].id, other.id]) assert.equal(x(laid, id), x(first, id));
  state = remember(plan.state, laid.map((each) => each.id));
  assert.equal(state.holds.size, 1);
});

test("a card exiled and returned with yet another id (a blink through exile) ends the hold", () => {
  const row = [card("Creature"), card("Creature"), card("Creature")];
  const first = lay(emptyReflow(), { before: [], after: row, now: 0, exit: exits({}) });
  const after = [row[0], row[2]];
  const playing = exits({ [row[1].id]: { started: 0, done: false } });
  const held = lay(first.state, { before: row, after, now: 0, movedTo: new Map([[row[1].id, "inExile"]]), exit: playing });
  assert.equal(held.plan.ghosts.size, 1);
  const back = { ...row[1], id: "backAgain" };
  const blink = lay(held.state, { before: after, after: [...after, back], now: 0.25, movedTo: new Map([["inExile", "backAgain"]]), exit: playing });
  assert.equal(blink.plan.ghosts.size, 0);
  assert.equal(blink.plan.state.holds.size, 0);
});

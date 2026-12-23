import assert from "node:assert/strict";
import test from "node:test";
import { castsOnField, CHOSEN_HOLD, clearHold, fieldDepths, TODAY_HOLD, wordsOrder } from "./castHold.ts";
import { boxAt, coverScore, LIT_WEIGHT, type Obstacle } from "./placement.ts";

const field = { left: 0, top: 60, width: 1440, height: 620 };
const lands: Obstacle[] = Array.from({ length: 10 }, (_, i) => ({ ...boxAt(330 + i * 80, 520, 72, 100), weight: LIT_WEIGHT }));
const creatures: Obstacle[] = Array.from({ length: 4 }, (_, i) => boxAt(560 + i * 90, 390, 72, 100));

test("the table casts onto the field; today's hold does not", () => {
  assert.equal(castsOnField(CHOSEN_HOLD.mode), true);
  assert.equal(castsOnField(TODAY_HOLD.mode), false);
  assert.deepEqual(wordsOrder("above").slice(0, 1), ["above"]);
});

test("let go on clear ground, the card stays where it was let go", () => {
  const home = boxAt(200, 250, 72, 100);
  assert.deepEqual(clearHold(home, null, [...lands, ...creatures], field), { kind: "stay", x: 200, y: 250 });
});

test("let go on a land, it glides a short way to clear ground, off every permanent", () => {
  const home = boxAt(650, 515, 72, 100);
  const held = clearHold(home, null, [...lands, ...creatures], field);
  assert.equal(held.kind, "glide");
  assert.equal(coverScore(boxAt(held.x, held.y, 72, 100), [...lands, ...creatures], 6), 0);
  assert.ok(Math.hypot(held.x - 650, held.y - 515) <= 2.5 * 100);
});

test("where it waits stays put while it is still clear (lands being tapped do not move it)", () => {
  const home = boxAt(650, 515, 72, 100);
  const first = clearHold(home, null, [...lands, ...creatures], field);
  const again = clearHold(home, boxAt(first.x, first.y, 72, 100), [...lands, ...creatures], field);
  assert.deepEqual(again, first);
});

test("with no clear ground within reach it turns faint where it was let go", () => {
  // A field packed edge to edge with permanents.
  const packed: Obstacle[] = [];
  for (let x = 0; x < 1440; x += 74) for (let y = 60; y < 700; y += 102) packed.push({ ...boxAt(x + 36, y + 50, 72, 100), weight: LIT_WEIGHT });
  const home = boxAt(650, 400, 72, 100);
  assert.deepEqual(clearHold(home, null, packed, field), { kind: "ghost", x: 650, y: 400 });
  // A clear place too far away does not count.
  const far = clearHold(home, null, packed.filter((one) => one.left > 100 || one.top > 200), field, 0.5);
  assert.equal(far.kind, "ghost");
});

test("a prompt rising across the bottom (a phone) lifts a waiting card above it", () => {
  const phone = { left: 0, top: 60, width: 390, height: 440 };
  const rows: Obstacle[] = Array.from({ length: 5 }, (_, i) => ({ ...boxAt(40 + i * 78, 430, 72, 100), weight: LIT_WEIGHT }));
  const home = boxAt(150, 540, 72, 100);
  const held = clearHold(home, home, rows, phone);
  assert.notEqual(held.kind, "stay");
  assert.ok(held.y + 50 <= 502);
});

test("let go on a full land row with no room near, it rises above the player's rows before it turns faint", () => {
  // A phone: two full rows across the width, open ground above them.
  const phone = { left: 0, top: 90, width: 390, height: 400 };
  const rows: Obstacle[] = [];
  for (let i = 0; i < 6; i++) rows.push({ ...boxAt(30 + i * 66, 340, 62, 80), weight: 1 });
  for (let i = 0; i < 7; i++) rows.push({ ...boxAt(28 + i * 56, 430, 52, 74), weight: LIT_WEIGHT });
  const home = boxAt(190, 430, 52, 74);
  assert.equal(clearHold(home, null, rows, phone, 0.5).kind, "ghost");
  const up = clearHold(home, null, rows, phone, 0.5, 300);
  assert.equal(up.kind, "glide");
  assert.ok(up.y + 37 <= 302, `bottom ${up.y + 37}`);
  assert.equal(coverScore(boxAt(up.x, up.y, 52, 74), rows, 6), 0);
});

test("stack depth beside cards waiting on the field, only when something else is on the stack", () => {
  const stack = [{ id: "theirs" }, { id: "mine" }];
  assert.deepEqual(fieldDepths(stack, (id) => id === "mine"), [{ id: "mine", depth: 2 }]);
  assert.deepEqual(fieldDepths([{ id: "mine" }], () => true), []);
});

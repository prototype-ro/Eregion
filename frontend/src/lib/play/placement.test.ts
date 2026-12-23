import assert from "node:assert/strict";
import test from "node:test";
import { besideClear, boxAt, clearPlace, coverScore, firstClear, LIT_WEIGHT, overlapArea, type Obstacle } from "./placement.ts";

const screen = { left: 0, top: 0, width: 1440, height: 680 };
/** A land row of eight cards at the bottom of the field, all lit, and a row of creatures above it. */
const lands: Obstacle[] = Array.from({ length: 8 }, (_, i) => ({ ...boxAt(480 + i * 92, 520, 76, 106), weight: LIT_WEIGHT }));
const creatures: Obstacle[] = Array.from({ length: 5 }, (_, i) => boxAt(560 + i * 92, 390, 76, 106));
const crowd = [...lands, ...creatures];

test("overlap is the shared area, zero when apart or touching", () => {
  assert.equal(overlapArea({ left: 0, top: 0, width: 10, height: 10 }, { left: 5, top: 5, width: 10, height: 10 }), 25);
  assert.equal(overlapArea({ left: 0, top: 0, width: 10, height: 10 }, { left: 10, top: 0, width: 10, height: 10 }), 0);
  assert.equal(coverScore(boxAt(480, 520, 76, 106), lands), 76 * 106 * LIT_WEIGHT);
});

test("a card dropped on the land row glides to the nearest clear place, up first", () => {
  const dropped = boxAt(792, 520, 76, 106);
  const to = clearPlace(dropped, crowd, screen);
  const placed = boxAt(to.x, to.y, 76, 106);
  assert.equal(coverScore(placed, crowd, 8), 0);
  // Above both rows, not far off.
  assert.ok(to.y < 390 - 53, `went up: ${to.y}`);
  assert.ok(Math.abs(to.x - 792) < 300, `stayed near: ${to.x}`);
});

test("a drop that covers nothing stays where it was let go", () => {
  const free = boxAt(300, 200, 76, 106);
  assert.deepEqual(clearPlace(free, crowd, screen), { x: 300, y: 200 });
});

test("with nowhere clear, the place covering least wins, and lit sources weigh most", () => {
  const tight = { left: 400, top: 380, width: 800, height: 220 };
  const to = clearPlace(boxAt(792, 520, 76, 106), crowd, tight);
  const placed = boxAt(to.x, to.y, 76, 106);
  assert.ok(coverScore(placed, lands) < coverScore(boxAt(792, 520, 76, 106), lands));
});

test("the words beside a card take the side that covers nothing", () => {
  const card = boxAt(792, 200, 90, 126);
  // Usual side, right, is clear: it is taken.
  assert.equal(besideClear(card, { width: 300, height: 120 }, crowd, screen).side, "right");
  // A lit row to the right: the words go left.
  const right: Obstacle[] = [{ ...boxAt(1000, 210, 300, 120), weight: LIT_WEIGHT }];
  assert.equal(besideClear(card, { width: 300, height: 120 }, right, screen).side, "left");
  // Both sides taken: above.
  const sides: Obstacle[] = [...right, { ...boxAt(560, 210, 300, 120), weight: LIT_WEIGHT }];
  const above = besideClear(card, { width: 300, height: 100 }, sides, screen);
  assert.equal(above.side, "above");
  assert.equal(coverScore(above, sides), 0);
});

test("of the ways to stand the colour orbs, the first that covers no lit source", () => {
  const over = [{ x: 480, y: 520 }];
  const clear = [{ x: 480, y: 300 }];
  assert.equal(firstClear([over, clear], 48, lands), clear);
  assert.equal(firstClear([clear, over], 48, lands), clear);
});

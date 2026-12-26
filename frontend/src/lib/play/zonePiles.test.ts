import assert from "node:assert/strict";
import { test } from "node:test";

import type { GameObject, Seat, TableState } from "./protocol.ts";
import { PILE_KINDS, pileCount, pileLabel, pileNamed, pileText, pileUnder, samePile, type PileBox } from "./zonePiles.ts";

const cards = (count: number) => Array.from({ length: count }, (_, order) => ({ id: `c${order}` }) as GameObject);
const seat = (id: string, name: string, piles: { graveyard?: number; exile?: number; command?: number; library?: number } = {}) =>
  ({ id, name, graveyard: cards(piles.graveyard ?? 0), exile: cards(piles.exile ?? 0), command: cards(piles.command ?? 0), libraryCount: piles.library ?? 0 }) as unknown as Seat;
const table = (...seats: Seat[]) => ({ seats }) as Pick<TableState, "seats">;

test("the four piles are the graveyard, exile, command zone and library", () => {
  assert.deepEqual([...PILE_KINDS].sort(), ["command", "exile", "graveyard", "library"]);
});

test("a pile's own name with its count; the command zone is not counted", () => {
  assert.equal(pileLabel({ kind: "graveyard", owner: null, count: 7 }), "Graveyard \u00b7 7");
  assert.equal(pileLabel({ kind: "exile", owner: null, count: 1 }), "Exile \u00b7 1");
  assert.equal(pileLabel({ kind: "library", owner: null, count: 63 }), "Library \u00b7 63");
  assert.equal(pileLabel({ kind: "command", owner: null, count: 1 }), "Commander");
  assert.equal(pileLabel({ kind: "command", owner: null, count: 2 }), "Commander");
});

test("another player's pile says whose it is", () => {
  assert.equal(pileLabel({ kind: "exile", owner: "Maren", count: 2 }), "Maren's exile \u00b7 2");
  assert.equal(pileLabel({ kind: "graveyard", owner: "Maren", count: 12 }), "Maren's graveyard \u00b7 12");
  assert.equal(pileLabel({ kind: "library", owner: "Ilse", count: 80 }), "Ilse's library \u00b7 80");
  assert.equal(pileLabel({ kind: "command", owner: "Ilse", count: 1 }), "Ilse's commander");
});

test("an empty pile is named without a count", () => {
  assert.equal(pileLabel({ kind: "graveyard", owner: null, count: 0 }), "Graveyard");
  assert.equal(pileLabel({ kind: "exile", owner: "Maren", count: 0 }), "Maren's exile");
});

test("no em-dash and no colon in a pile's name", () => {
  for (const kind of PILE_KINDS) for (const owner of [null, "Maren"]) assert.doesNotMatch(pileLabel({ kind, owner, count: 3 }), /[\u2014:]/);
});

test("counts are read off the seat", () => {
  const mine = seat("a", "Ana", { graveyard: 7, exile: 2, command: 1, library: 63 });
  assert.equal(pileCount(mine, "graveyard"), 7);
  assert.equal(pileCount(mine, "exile"), 2);
  assert.equal(pileCount(mine, "command"), 1);
  assert.equal(pileCount(mine, "library"), 63);
});

test("the text for a pile of the table: yours plainly, another's with the name, a watcher owns none", () => {
  const state = table(seat("a", "Ana", { graveyard: 7, library: 63, command: 1 }), seat("b", "Maren", { exile: 2 }));
  assert.equal(pileText(state, "a", { seat: "a", kind: "graveyard" }), "Graveyard \u00b7 7");
  assert.equal(pileText(state, "a", { seat: "a", kind: "library" }), "Library \u00b7 63");
  assert.equal(pileText(state, "a", { seat: "a", kind: "command" }), "Commander");
  assert.equal(pileText(state, "a", { seat: "b", kind: "exile" }), "Maren's exile \u00b7 2");
  assert.equal(pileText(state, "b", { seat: "a", kind: "graveyard" }), "Ana's graveyard \u00b7 7");
  assert.equal(pileText(state, null, { seat: "a", kind: "graveyard" }), "Ana's graveyard \u00b7 7");
  assert.equal(pileText(state, "a", { seat: "gone", kind: "exile" }), null);
});

test("a pile with cards is always named; an empty one only while its frame is drawn", () => {
  assert.equal(pileNamed(3, false), true);
  assert.equal(pileNamed(3, true), true);
  assert.equal(pileNamed(0, true), true);
  assert.equal(pileNamed(0, false), false);
});

test("the pile under a ground point, with slack at the edges", () => {
  const boxes: PileBox[] = [
    { kind: "exile", x: 10, z: -4, w: 2, d: 3 },
    { kind: "graveyard", x: 10, z: 0, w: 2, d: 3 },
    { kind: "library", x: 7, z: 4, w: 2, d: 3 },
  ];
  assert.equal(pileUnder(boxes, 10, 0), "graveyard");
  assert.equal(pileUnder(boxes, 10.9, -5.4), "exile");
  assert.equal(pileUnder(boxes, 7, 4), "library");
  assert.equal(pileUnder(boxes, 0, 0), null);
  assert.equal(pileUnder(boxes, 11.2, 0), null);
  assert.equal(pileUnder(boxes, 11.2, 0, 0.25), "graveyard");
  assert.equal(pileUnder([], 0, 0), null);
});

test("the label is told again only when the pile or its place changes", () => {
  const here = { seat: "a", kind: "graveyard" as const, x: 100, y: 200 };
  assert.equal(samePile(null, null), true);
  assert.equal(samePile(here, null), false);
  assert.equal(samePile(here, { ...here }), true);
  assert.equal(samePile(here, { ...here, x: 100.4 }), true);
  assert.equal(samePile(here, { ...here, y: 230 }), false);
  assert.equal(samePile(here, { ...here, kind: "exile" }), false);
  assert.equal(samePile(here, { ...here, seat: "b" }), false);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { copyQuery, entryName, entryOf, nextEntry, parseProxyKey, proxyKey, splitCards } from "./entries.ts";

test("a line without an entry number is the first entry", () => {
  assert.equal(entryOf({}), 1);
  assert.equal(entryOf({ copy: null }), 1);
  assert.equal(entryOf({ copy: 3 }), 3);
});

test("only further entries carry their number in the name", () => {
  assert.equal(entryName("Nazgûl", 1), "Nazgûl");
  assert.equal(entryName("Nazgûl", undefined), "Nazgûl");
  assert.equal(entryName("Nazgûl", 2), "Nazgûl #2");
});

test("a new entry takes the number after the highest one on any board", () => {
  const lines = [
    { cardId: "n", copy: 1 },
    { cardId: "n", copy: 3 },
    { cardId: "n" },
    { cardId: "s", copy: 5 },
  ];
  assert.equal(nextEntry(lines, "n"), 4);
  assert.equal(nextEntry(lines, "x"), 1);
});

test("a card is split only when it has more than one entry", () => {
  const lines = [{ cardId: "n" }, { cardId: "n", copy: 2 }, { cardId: "s" }, { cardId: "s", copy: 1 }];
  assert.deepEqual([...splitCards(lines)], ["n"]);
});

test("the first entry's proxy key is the card id, and keys read back", () => {
  assert.equal(proxyKey("abc"), "abc");
  assert.equal(proxyKey("abc", 1), "abc");
  assert.equal(proxyKey("abc", 2), "abc#2");
  assert.deepEqual(parseProxyKey("abc#2"), { cardId: "abc", copy: 2 });
  assert.deepEqual(parseProxyKey("abc"), { cardId: "abc", copy: 1 });
  assert.equal(copyQuery(1), "");
  assert.equal(copyQuery(2), "?copy=2");
});

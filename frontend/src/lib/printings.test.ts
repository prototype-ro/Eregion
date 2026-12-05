import assert from "node:assert/strict";
import { test } from "node:test";
import { sortPrintings } from "./printings.ts";
import type { Printing } from "./types";

const p = (setName: string, collectorNumber: string, releasedAt: string | null, priceUsd: number | null) =>
  ({ scryfallId: setName + collectorNumber, setName, setCode: setName.slice(0, 3), collectorNumber, releasedAt, priceUsd }) as Printing;

const list = [p("Beta", "10", "1993-10-01", 50), p("Alpha", "2", "1993-08-05", null), p("Alpha", "10", "1993-08-05", 100), p("Zendikar", "1", null, 0.2)];
const ids = (sorted: Printing[]) => sorted.map((x) => x.scryfallId);

test("release date runs newest or oldest first, undated last", () => {
  assert.deepEqual(ids(sortPrintings(list, "released", "desc")), ["Beta10", "Alpha2", "Alpha10", "Zendikar1"]);
  assert.deepEqual(ids(sortPrintings(list, "released", "asc")), ["Alpha2", "Alpha10", "Beta10", "Zendikar1"]);
});

test("set sorts by set name, then collector number as a number", () => {
  assert.deepEqual(ids(sortPrintings(list, "set", "asc")), ["Alpha2", "Alpha10", "Beta10", "Zendikar1"]);
  assert.deepEqual(ids(sortPrintings(list, "set", "desc")).slice(0, 2), ["Zendikar1", "Beta10"]);
});

test("price sorts both ways and keeps unpriced printings last", () => {
  assert.deepEqual(ids(sortPrintings(list, "price", "desc")), ["Alpha10", "Beta10", "Zendikar1", "Alpha2"]);
  assert.deepEqual(ids(sortPrintings(list, "price", "asc")), ["Zendikar1", "Beta10", "Alpha10", "Alpha2"]);
});

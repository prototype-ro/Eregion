import assert from "node:assert/strict";
import { test } from "node:test";
import { hexOf, MAX_PALETTE, PRESETS, SWATCHES, toggleColour } from "./palettes.ts";

test("a colour toggles in and out, and a full palette lets its oldest colour go", () => {
  assert.deepEqual(toggleColour([], "rust"), ["rust"]);
  assert.deepEqual(toggleColour(["rust", "bone white"], "rust"), ["bone white"]);
  assert.deepEqual(toggleColour(["a", "b", "c"], "d"), ["b", "c", "d"]);
});

test("every preset uses named swatches and fits the palette size", () => {
  for (const preset of PRESETS) {
    assert.ok(preset.palette.length <= MAX_PALETTE, preset.name);
    for (const colour of [...preset.palette, preset.background]) assert.ok(hexOf(colour), `${preset.name}: ${colour}`);
  }
  assert.equal(new Set(SWATCHES.map((s) => s.name)).size, SWATCHES.length);
});

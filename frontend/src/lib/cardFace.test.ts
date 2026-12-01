import assert from "node:assert/strict";
import { test } from "node:test";
import { backImage } from "./cardFace.ts";

const delver = "https://cards.scryfall.io/normal/front/1/1/11bf83bb-c95b-4b4f-9a56-ce7a1816307a.jpg?1689994333";

test("a double-faced card's back is the same picture address with /back/", () => {
  assert.equal(backImage(delver, true), "https://cards.scryfall.io/normal/back/1/1/11bf83bb-c95b-4b4f-9a56-ce7a1816307a.jpg?1689994333");
});

test("a single-faced card, or one the catalog has not marked yet, has no back", () => {
  assert.equal(backImage(delver, false), null);
  assert.equal(backImage(delver, undefined), null);
});

test("the player's own art has no back, even on a double-faced card", () => {
  assert.equal(backImage("/api/custom-printings/7c1d/image", true), null);
});

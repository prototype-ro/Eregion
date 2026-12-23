import assert from "node:assert/strict";
import { test } from "node:test";
import { spellFor, spellLookOf } from "./fx.ts";

const card = (manaCost: string, rulesText = "") => ({ manaCost, rulesText });

test("a hit's spell is read off its card: red lightning, black dark, blue frost, the rest the plain bolt", () => {
  assert.equal(spellLookOf(card("{R}", "Lightning Bolt deals 3 damage to any target.")), "lightning");
  assert.equal(spellLookOf(card("{1}{B}{B}", "Destroy target creature.")), "dark");
  assert.equal(spellLookOf(card("{W}", "Exile target creature. Its controller gains life equal to its power.")), "current");
  assert.equal(spellLookOf(card("{2}{G}", "Target creature you control fights target creature you don't control.")), "current");
  assert.equal(spellLookOf(card("{3}", "Destroy target artifact.")), "current");
  assert.equal(spellLookOf(card("", "")), "current");
  assert.equal(spellLookOf(null), "current");
  assert.equal(spellLookOf(card("{1}{U}", "Return target creature to its owner's hand.")), "freeze");
});

test("black and red together is lightning; black with any other colour is dark; hybrid and Phyrexian count", () => {
  assert.equal(spellLookOf(card("{B}{R}", "Destroy target creature or planeswalker. It can't be regenerated.")), "lightning");
  assert.equal(spellLookOf(card("{1}{W}{B}", "Destroy target creature.")), "dark");
  assert.equal(spellLookOf(card("{U}{B}", "Destroy target creature.")), "dark");
  assert.equal(spellLookOf(card("{B/R}{B/R}", "Deals 2 damage.")), "lightning");
  assert.equal(spellLookOf(card("{1}{B/P}", "Destroy target creature.")), "dark");
});

test("a tap that holds is frost whatever the colour; a blue tap is frost", () => {
  assert.equal(spellLookOf(card("{2}{U}", "Tap up to two target creatures. Those creatures don't untap during their controller's next untap step.")), "freeze");
  assert.equal(spellLookOf(card("{2}{U}{U}", "Tap all creatures target player controls. Those creatures don't untap during that player's next untap step.")), "freeze");
  assert.equal(spellLookOf(card("{1}{W}", "Tap target creature. Put a stun counter on it.")), "freeze");
  assert.equal(spellLookOf(card("{U}", "Tap target creature.")), "freeze");
  assert.equal(spellLookOf(card("{R}", "Tap target creature. It doesn\u2019t untap during its controller's next untap step.")), "freeze");
  // Tapping that does not hold, on a white card: the plain bolt.
  assert.equal(spellLookOf(card("{W}", "Tap target creature.")), "current");
});

test("the setting: auto reads the card, anything else is forced", () => {
  assert.equal(spellFor("auto", card("{R}")), "lightning");
  assert.equal(spellFor("freeze", card("{R}")), "freeze");
  assert.equal(spellFor("current", card("{B}")), "current");
  assert.equal(spellFor("auto", null), "current");
});

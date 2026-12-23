import assert from "node:assert/strict";
import test from "node:test";
import type { GameObject } from "./protocol.ts";
import { harmful, legalLine, notLegalWhy, ownTargetQuestion, pickTitle, respondLine } from "./targets.ts";

const obj = (over: Partial<GameObject>): GameObject =>
  ({ id: "x", name: "Card", kind: "card", controller: "0", owner: "0", typeLine: "Creature — Goblin", manaCost: "", rulesText: "", tapped: false, counters: {}, attachedTo: null, targets: [], canAct: false, ...over }) as GameObject;

const bolt = obj({ id: "b", kind: "spell", name: "Lightning Bolt", typeLine: "Instant", rulesText: "Lightning Bolt deals 3 damage to any target." });
const giant = obj({ id: "g", kind: "spell", name: "Giant Growth", typeLine: "Instant", rulesText: "Target creature gets +3/+3 until end of turn." });

test("harmful: damage, destroy, exile, -N/-N; a pump is not", () => {
  assert.equal(harmful(bolt), true);
  assert.equal(harmful(obj({ rulesText: "Destroy target creature." })), true);
  assert.equal(harmful(obj({ rulesText: "Exile target creature. Its controller gains life equal to its power." })), true);
  assert.equal(harmful(obj({ rulesText: "Target creature gets -2/-2 until end of turn." })), true);
  assert.equal(harmful(obj({ rulesText: "Target creature gets -X/-X until end of turn." })), true);
  assert.equal(harmful(giant), false);
  assert.equal(harmful(null), false);
});

test("own target: a harmful spell at the player's own permanent or at themselves asks first", () => {
  const mine = obj({ id: "m", name: "Raging Goblin", controller: "0" });
  const theirs = obj({ id: "t", name: "Raging Goblin", controller: "1" });
  assert.equal(ownTargetQuestion({ object: mine }, "0", bolt), "Target your own Raging Goblin?");
  assert.equal(ownTargetQuestion({ object: theirs }, "0", bolt), null);
  assert.equal(ownTargetQuestion({ seat: "0" }, "0", bolt), "Target yourself?");
  assert.equal(ownTargetQuestion({ seat: "1" }, "0", bolt), null);
  assert.equal(ownTargetQuestion({ object: mine }, "0", giant), null);
});

test("the pick says what is legal", () => {
  const creature = obj({ id: "c", typeLine: "Creature — Goblin" });
  const walker = obj({ id: "w", typeLine: "Legendary Planeswalker — Chandra" });
  assert.equal(legalLine([creature], 2), "a creature or player on the battlefield");
  assert.equal(legalLine([creature, walker], 2), "a creature, planeswalker or player on the battlefield");
  assert.equal(legalLine([creature], 0), "a creature on the battlefield");
  assert.equal(legalLine([], 2), "a player");
  assert.equal(legalLine([], 0), null);
  assert.equal(pickTitle("Select any target", "a creature or player on the battlefield"), "Choose any target: a creature or player on the battlefield");
  assert.equal(pickTitle("Lightning Bolt: choose any target.\nTap one.", "a player"), "Lightning Bolt: choose any target: a player\nTap one.");
  assert.equal(pickTitle("Choose a creature: a creature on the battlefield", "a creature on the battlefield"), "Choose a creature: a creature on the battlefield");
  assert.equal(pickTitle("Select any target", null), "Select any target");
  assert.equal(pickTitle("Abrade: choose a creature.", "a creature on the battlefield"), "Abrade: choose a creature.");
  assert.equal(pickTitle("Select a creature", "a creature on the battlefield"), "Choose a creature");
  assert.equal(legalLine([creature, obj({ id: "q", typeLine: "Token" })], 0), "a creature on the battlefield");
});

test("a spell still on the stack is no target for a pick that does not offer it", () => {
  const spell = obj({ id: "s", kind: "spell", name: "Raging Goblin" });
  assert.equal(notLegalWhy(spell, "stack", ["c"]), "Not a legal target: it's still on the stack");
  assert.equal(notLegalWhy(spell, "stack", ["s"]), null);
  assert.equal(notLegalWhy(obj({ id: "c" }), "battlefield", []), null);
});

test("a respond moment in one sentence", () => {
  const goblin = obj({ id: "s", kind: "spell", name: "Raging Goblin", controller: "1" });
  const ability = obj({ id: "a", kind: "ability", name: "Krenko, Mob Boss ability", controller: "1", typeLine: "Activated ability" });
  assert.equal(respondLine(goblin, "0", 1), "Raging Goblin is being cast. You can respond, or press OK.");
  assert.equal(respondLine(goblin, "0", 0), "Raging Goblin is being cast. Nothing to respond with: OK lets it resolve.");
  assert.equal(respondLine(ability, "0", 2), "Krenko, Mob Boss ability is on the stack. You can respond, or press OK.");
  assert.equal(respondLine({ ...goblin, controller: "0" }, "0", 1), "Your Raging Goblin is on the stack. OK lets it resolve.");
  assert.equal(respondLine(null, "0", 1), null);
});

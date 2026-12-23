import assert from "node:assert/strict";
import { test } from "node:test";
import * as priorityModule from "./priority.ts";
import { inCombat, isManaOnly, onlyFreeMana, playableCount, playableSplit, stepKey } from "./priority.ts";

test("steps from XMage, the mock and phase-only fallbacks get one key", () => {
  assert.equal(stepKey("Upkeep"), "upkeep");
  assert.equal(stepKey("Precombat Main"), "main1");
  assert.equal(stepKey("PRECOMBAT_MAIN"), "main1");
  assert.equal(stepKey("Postcombat Main", "main2"), "main2");
  assert.equal(stepKey("Begin Combat"), "beginCombat");
  assert.equal(stepKey("Declare Attackers"), "declareAttackers");
  assert.equal(stepKey("Declare Blockers"), "declareBlockers");
  assert.equal(stepKey("Combat Damage"), "combatDamage");
  assert.equal(stepKey("End Turn"), "endStep");
  assert.equal(stepKey("Cleanup"), "cleanup");
  assert.equal(stepKey("Main", "main1"), "main1");
  assert.equal(stepKey("Main", "main2"), "main2");
  assert.equal(stepKey("Declare attackers"), "declareAttackers");
  assert.equal(stepKey("Combat damage"), "combatDamage");
  assert.equal(stepKey(null), null);
  assert.equal(stepKey("Something new"), null);
});

test("the table has no auto-pass of its own: the bridge decides when a player is asked", () => {
  for (const gone of ["shouldAutoPass", "loadAutoPass", "storeAutoPass", "AUTO_PASS_KEY", "loadStops", "storeStops", "STOPS_KEY", "STOP_STEPS", "STEP_STRIP"]) assert.equal(gone in priorityModule, false, gone);
});

test("combat is told from the phase, or from the step when the phase is missing", () => {
  assert.equal(inCombat({ phase: "combat", step: "Declare Attackers" }), true);
  assert.equal(inCombat({ phase: null, step: "Combat Damage" }), true);
  assert.equal(inCombat({ phase: "main1", step: "Precombat Main" }), false);
  assert.equal(inCombat({ phase: "ending", step: "End Turn" }), false);
  assert.equal(inCombat(null), false);
});

test("cards and abilities are counted apart, mana sources in neither", () => {
  const split = playableSplit([
    { object: { canAct: true, typeLine: "Instant", rulesText: "Deal 3 damage to any target." }, zone: "hand" },
    { object: { canAct: true, typeLine: "Legendary Creature", rulesText: "Flying" }, zone: "command" },
    { object: { canAct: true, typeLine: "Land", rulesText: "{T}: Add {C}.\n{1}: This land becomes a 2/2 creature until end of turn." }, zone: "battlefield" },
    { object: { canAct: true, typeLine: "Basic Land — Mountain", rulesText: "" }, zone: "battlefield" },
    { object: { canAct: false, typeLine: "Instant", rulesText: "" }, zone: "hand" },
  ]);
  assert.deepEqual(split, { cards: 2, abilities: 1 });
});

test("only mana abilities on the battlefield do not count as something to do", () => {
  const mountain = { canAct: true, typeLine: "Basic Land — Mountain", rulesText: "" };
  const solRing = { canAct: true, typeLine: "Artifact", rulesText: "{T}: Add {C}{C}." };
  const fetchLand = { canAct: true, typeLine: "Land", rulesText: "{T}, Pay 1 life, Sacrifice this land: Search your library for a Plains card." };
  const bolt = { canAct: true, typeLine: "Instant", rulesText: "Lightning Bolt deals 3 damage to any target." };
  assert.equal(isManaOnly(mountain, "battlefield"), true);
  assert.equal(isManaOnly(solRing, "battlefield"), true);
  assert.equal(isManaOnly(mountain, "hand"), false);
  assert.equal(isManaOnly(fetchLand, "battlefield"), false);
  assert.equal(isManaOnly(bolt, "hand"), false);
  // A mana ability with a real cost is a play in response (sacrifice for death triggers, CR 605.3a).
  assert.equal(isManaOnly({ typeLine: "Artifact", rulesText: "Sacrifice a creature: Add {C}{C}." }, "battlefield"), false);
  assert.equal(isManaOnly({ typeLine: "Token Artifact — Treasure", rulesText: "{T}, Sacrifice this artifact: Add one mana of any color." }, "battlefield"), false);
  assert.equal(isManaOnly({ typeLine: "Land", rulesText: "{T}, Pay 1 life: Add {W} or {B}." }, "battlefield"), false);
  assert.equal(isManaOnly({ typeLine: "Artifact", rulesText: "{T}: Add {C}{C}." }, "battlefield"), true);
  assert.equal(playableCount([{ object: mountain, zone: "battlefield" }, { object: solRing, zone: "battlefield" }]), 0);
  assert.equal(playableCount([{ object: mountain, zone: "battlefield" }, { object: bolt, zone: "hand" }, { object: fetchLand, zone: "battlefield" }]), 2);
});

test("a click does not float mana: permanents whose only uses are free mana abilities", () => {
  const land = (rulesText: string, actions?: { label: string }[]) => ({ typeLine: "Basic Land - Plains", rulesText, actions });
  assert.equal(onlyFreeMana(land("{T}: Add {W}.", [{ label: "{T}: Add {W}." }]), "battlefield"), true);
  assert.equal(onlyFreeMana(land("{T}: Add {W}."), "battlefield"), true);
  // The engine's labels are cut at 50 characters, after the cost.
  assert.equal(onlyFreeMana({ typeLine: "Land", rulesText: "", actions: [{ label: "{T}: Add one mana of any color in your commander'..." }] }, "battlefield"), true);
  // In the hand it is a land drop, not a mana ability.
  assert.equal(onlyFreeMana(land("{T}: Add {W}."), "hand"), false);
  // A land with another ability, a sacrifice for mana, a creature with a real ability: the click still acts.
  assert.equal(onlyFreeMana({ typeLine: "Land", rulesText: "", actions: [{ label: "{T}: Add {C}." }, { label: "{2}, {T}: Draw a card." }] }, "battlefield"), false);
  assert.equal(onlyFreeMana({ typeLine: "Artifact - Treasure", rulesText: "", actions: [{ label: "{T}, Sacrifice this artifact: Add one mana of any color." }] }, "battlefield"), false);
  assert.equal(onlyFreeMana({ typeLine: "Creature", rulesText: "{T}: Create X 1/1 red Goblin creature tokens." }, "battlefield"), false);
});

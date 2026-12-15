import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prompt } from "./protocol.ts";
import { AUTO_PASS_KEY, STOPS_KEY, isManaOnly, loadAutoPass, loadStops, playableCount, shouldAutoPass, stepKey, storeAutoPass, storeStops } from "./priority.ts";

const priority: Prompt = { id: "p1", kind: "priority", text: "", source: null, cancellable: false, canPass: true, passUntil: ["nextStep", "stackEmpty", "endOfTurn", "myTurn"] };
const pick: Prompt = { id: "p1", kind: "pick", text: "", source: null, cancellable: false, min: 1, max: 1, objects: [], seats: [], optional: false, shown: [] };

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

test("auto pass defaults on and is remembered per device", () => {
  assert.equal(loadAutoPass(null), true);
  assert.equal(loadAutoPass(storeAutoPass(true)), true);
  assert.equal(loadAutoPass(storeAutoPass(false)), false);
  assert.equal(AUTO_PASS_KEY, "eregion.play.autoPass");
});

test("stops survive storage, drop unknown steps and survive broken storage", () => {
  assert.deepEqual(loadStops(null), []);
  assert.deepEqual(loadStops("not json"), []);
  assert.deepEqual(loadStops(JSON.stringify(["upkeep", "bogus", "endStep", "upkeep"])), ["upkeep", "endStep"]);
  assert.deepEqual(loadStops(storeStops(["endStep", "upkeep"])), ["upkeep", "endStep"]);
  assert.equal(STOPS_KEY, "eregion.play.stops");
});

test("priority with nothing to play auto-passes unless it is a stop or auto pass is off", () => {
  const base = { prompt: priority, playable: 0, step: "main1" as const, stops: [], enabled: true };
  assert.equal(shouldAutoPass(base), true);
  assert.equal(shouldAutoPass({ ...base, playable: 1 }), false);
  assert.equal(shouldAutoPass({ ...base, stops: ["main1"] }), false);
  assert.equal(shouldAutoPass({ ...base, enabled: false }), false);
  assert.equal(shouldAutoPass({ ...base, prompt: pick }), false);
  assert.equal(shouldAutoPass({ ...base, prompt: null }), false);
  assert.equal(shouldAutoPass({ ...base, step: null }), true);
});

test("an opponent's empty turn skips empty steps with an instant held, but stops at the end step and on the stack", () => {
  const base = { prompt: priority, playable: 1, step: "main1" as const, stops: [], enabled: true, opponentQuiet: true };
  assert.equal(shouldAutoPass(base), true);
  assert.equal(shouldAutoPass({ ...base, step: "endStep" }), false);
  assert.equal(shouldAutoPass({ ...base, opponentQuiet: false }), false);
  assert.equal(shouldAutoPass({ ...base, stops: ["main1"] }), false);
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
  assert.equal(playableCount([{ object: mountain, zone: "battlefield" }, { object: solRing, zone: "battlefield" }]), 0);
  assert.equal(playableCount([{ object: mountain, zone: "battlefield" }, { object: bolt, zone: "hand" }, { object: fetchLand, zone: "battlefield" }]), 2);
});

/*
 * Priority helpers: which step a game is in, and what a player can really do right now. When a player is asked is the
 * bridge's decision (docs/play/protocol.md); nothing here passes for them. Pure, so it can be tested without a browser.
 */

export type StepKey =
  | "untap"
  | "upkeep"
  | "draw"
  | "main1"
  | "beginCombat"
  | "declareAttackers"
  | "declareBlockers"
  | "firstStrikeDamage"
  | "combatDamage"
  | "endCombat"
  | "main2"
  | "endStep"
  | "cleanup";

const ALIASES: Record<string, StepKey> = {
  untap: "untap",
  upkeep: "upkeep",
  draw: "draw",
  precombatmain: "main1",
  main1: "main1",
  firstmain: "main1",
  begincombat: "beginCombat",
  beginningofcombat: "beginCombat",
  declareattackers: "declareAttackers",
  attackers: "declareAttackers",
  atk: "declareAttackers",
  declareblockers: "declareBlockers",
  blockers: "declareBlockers",
  blk: "declareBlockers",
  firstcombatdamage: "firstStrikeDamage",
  firststrikedamage: "firstStrikeDamage",
  endcombat: "endCombat",
  endofcombat: "endCombat",
  postcombatmain: "main2",
  main2: "main2",
  secondmain: "main2",
  endturn: "endStep",
  endstep: "endStep",
  end: "endStep",
  cleanup: "cleanup",
};

/** The engine may call a step by its enum name, its display name or a short mock name; all become one key. */
export function stepKey(step: string | null | undefined, phase?: string | null): StepKey | null {
  if (!step) return null;
  const plain = step.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!plain) return null;
  if (plain === "main") return phase === "main2" ? "main2" : "main1";
  if (plain === "combatdamage") return "combatDamage";
  if (plain === "damage" || plain === "dmg") return "combatDamage";
  if (plain === "firststrike" || plain === "fs") return "firstStrikeDamage";
  if (plain === "endc") return "endCombat";
  return ALIASES[plain] ?? null;
}

/** True while the game is in combat, whatever the step is called. */
export function inCombat(state: { phase?: string | null; step?: string | null } | null | undefined): boolean {
  if (!state) return false;
  if (state.phase === "combat") return true;
  const step = stepKey(state.step ?? null, state.phase ?? null);
  return step === "beginCombat" || step === "declareAttackers" || step === "declareBlockers" || step === "firstStrikeDamage" || step === "combatDamage" || step === "endCombat";
}

/** A permanent whose only action is adding mana is not something to do by itself. */
export interface PlayableCandidate {
  object: { canAct: boolean; typeLine: string; rulesText: string };
  zone: string;
}

export function isManaOnly(object: { typeLine: string; rulesText: string }, zone: string): boolean {
  if (zone !== "battlefield") return false;
  const lines = (object.rulesText ?? "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const abilities = lines.filter((line) => line.includes(":"));
  if (abilities.length === 0) return /Land/i.test(object.typeLine);
  return abilities.every((line) => /:\s*add\b/i.test(line) && freeManaCost(line));
}

/**
 * True when a mana ability's cost is only tapping/untapping and mana. A mana ability that sacrifices, discards,
 * exiles, pays life or removes counters (Ashnod's Altar, Treasure, Food Chain) is a real play in response
 * (CR 605.3a: death triggers, saving a creature from exile), so it never counts as "nothing to respond with".
 */
function freeManaCost(line: string): boolean {
  const cost = line.slice(0, line.indexOf(":"));
  return /^(\s|,|\{[^}]*\})*$/.test(cost);
}

/**
 * True when every way to use this permanent right now is a free mana ability, by the engine's own list of its
 * abilities when it sent one (labels may be cut short, after the cost), else by its rules text. A plain click on such
 * a permanent with no payment open would only float mana that empties at the end of the step, so the table does not
 * do it; the card's menu still offers the ability.
 */
export function onlyFreeMana(object: { typeLine: string; rulesText: string; actions?: { label: string }[] }, zone: string): boolean {
  if (zone !== "battlefield") return false;
  const actions = object.actions ?? [];
  if (actions.length > 0) return actions.every((action) => /:\s*add\b/i.test(action.label) && freeManaCost(action.label));
  return isManaOnly(object, zone);
}

/** How many things the player can really do right now: playable cards and abilities, not just untapped mana sources. */
export function playableCount(placed: Iterable<PlayableCandidate>): number {
  let count = 0;
  for (const item of placed) {
    if (item.object.canAct && !isManaOnly(item.object, item.zone)) count += 1;
  }
  return count;
}

/** The same count, split: cards that can be played from hand or the command zone, and abilities of permanents in play. */
export function playableSplit(placed: Iterable<PlayableCandidate>): { cards: number; abilities: number } {
  let cards = 0;
  let abilities = 0;
  for (const item of placed) {
    if (!item.object.canAct || isManaOnly(item.object, item.zone)) continue;
    if (item.zone === "battlefield") abilities += 1;
    else cards += 1;
  }
  return { cards, abilities };
}

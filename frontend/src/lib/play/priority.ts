/*
 * Priority flow helpers: which step a game is in, which steps the player wants to stop at, and when the table can pass
 * priority by itself instead of asking for a click. Pure, so the rules can be tested without a browser.
 */

import type { Prompt } from "./protocol.ts";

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

/** The steps drawn in the top bar, in game order. */
export const STEP_STRIP: readonly StepKey[] = [
  "untap",
  "upkeep",
  "draw",
  "main1",
  "beginCombat",
  "declareAttackers",
  "declareBlockers",
  "combatDamage",
  "main2",
  "endStep",
  "cleanup",
];

/** The steps a player can choose to always stop at. */
export const STOP_STEPS: readonly StepKey[] = ["upkeep", "draw", "main1", "beginCombat", "declareAttackers", "declareBlockers", "main2", "endStep"];

export const AUTO_PASS_KEY = "eregion.play.autoPass";
export const STOPS_KEY = "eregion.play.stops";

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

/** Auto pass is on unless the device saved it as off. */
export function loadAutoPass(saved: string | null): boolean {
  return saved !== "off";
}

export function storeAutoPass(on: boolean): string {
  return on ? "on" : "off";
}

/** Saved stops are filtered to real steps; anything unreadable falls back to none. */
export function loadStops(saved: string | null): StepKey[] {
  if (!saved) return [];
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];
    return STOP_STEPS.filter((key) => parsed.includes(key));
  } catch {
    return [];
  }
}

export function storeStops(stops: readonly StepKey[]): string {
  return JSON.stringify(STOP_STEPS.filter((key) => stops.includes(key)));
}

/** A permanent whose only action is adding mana should not stop auto pass by itself. */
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
  return abilities.every((line) => /:\s*add\b/i.test(line));
}

/** How many things the player can really do right now: playable cards and abilities, not just untapped mana sources. */
export function playableCount(placed: Iterable<PlayableCandidate>): number {
  let count = 0;
  for (const item of placed) {
    if (item.object.canAct && !isManaOnly(item.object, item.zone)) count += 1;
  }
  return count;
}

export interface AutoPassInput {
  prompt: Prompt | null;
  /** How many real actions the player has right now (see playableCount). */
  playable: number;
  step: StepKey | null;
  stops: readonly StepKey[];
  enabled: boolean;
  /**
   * The opponent's turn with an empty stack: only instant-speed responses could happen here, so an empty step is
   * skipped even when the player is holding one. The end step still stops when there is something to cast.
   */
  opponentQuiet?: boolean;
}

/**
 * True when the table can pass priority without asking. A priority question with nothing to play is skipped, never on
 * a stop, and any other kind of question always goes to the player.
 */
export function shouldAutoPass({ prompt, playable, step, stops, enabled, opponentQuiet = false }: AutoPassInput): boolean {
  if (!enabled || !prompt || prompt.kind !== "priority") return false;
  if (step && stops.includes(step)) return false;
  if (playable > 0 && !(opponentQuiet && step !== "endStep")) return false;
  return true;
}

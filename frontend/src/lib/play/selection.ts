/*
 * What the player has chosen so far for the open prompt, before confirming. It belongs to one prompt: a new prompt id
 * starts from that prompt's own defaults.
 */

import type { Answer, ObjectId, Prompt } from "./protocol.ts";

export interface Selection {
  promptId: string | null;
  /** pick: chosen objects and seats, in the order chosen. */
  picks: string[];
  /** attackers: attacker to defender. */
  attacks: Record<ObjectId, string>;
  /** attackers: who the next creature tapped will attack. */
  defender: string | null;
  /** blockers: blocker to attacker. */
  blocks: Record<ObjectId, ObjectId>;
  /** blockers: the blocker waiting for its attacker to be tapped. */
  armed: ObjectId | null;
  value: number;
  keys: string[];
  order: ObjectId[];
  amounts: Record<string, number>;
}

type Distribute = Extract<Prompt, { kind: "distribute" }>;

/** One row's least, most and starting amount. An older bridge sends no rows: `min` to `total`, as it always was. */
export function distributeRow(prompt: Distribute, index: number): { min: number; max: number; start: number } {
  return prompt.limits?.[index] ?? { min: prompt.min, max: prompt.total, start: prompt.min };
}

/** The least the amounts may add up to. */
export const distributeLeast = (prompt: Distribute): number => prompt.totalMin ?? prompt.total;

function startAmounts(prompt: Distribute): Record<string, number> {
  const rows = prompt.among.map((_, index) => distributeRow(prompt, index));
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  let values = rows.map((row) => row.start);
  if (!prompt.limits || sum(values) < distributeLeast(prompt) || sum(values) > prompt.total) {
    // The least each, then what is still owed goes to the rows in order, as far as each may take.
    values = rows.map((row) => row.min);
    let owed = Math.max(0, (prompt.limits ? distributeLeast(prompt) : prompt.total) - sum(values));
    values = values.map((value, index) => {
      const more = Math.min(owed, rows[index].max - value);
      owed -= more;
      return value + more;
    });
  }
  return Object.fromEntries(prompt.among.map((id, index) => [id, values[index]]));
}

export function startSelection(prompt: Prompt | null): Selection {
  const selection: Selection = { promptId: prompt?.id ?? null, picks: [], attacks: {}, defender: null, blocks: {}, armed: null, value: 0, keys: [], order: [], amounts: {} };
  if (!prompt) return selection;
  if (prompt.kind === "number") selection.value = prompt.min;
  if (prompt.kind === "order") selection.order = [...prompt.objects];
  if (prompt.kind === "attackers") selection.defender = prompt.defenders[0] ?? null;
  if (prompt.kind === "distribute") selection.amounts = startAmounts(prompt);
  return selection;
}

/**
 * The selection for a prompt that came back after the engine refused the last answer: what the player had chosen is
 * kept, as far as it still fits the prompt.
 */
export function keepSelection(prompt: Prompt, old: Selection): Selection {
  const next = startSelection(prompt);
  switch (prompt.kind) {
    case "pick": {
      const legal = new Set<string>([...prompt.objects, ...prompt.seats]);
      next.picks = old.picks.filter((id) => legal.has(id)).slice(0, Math.max(prompt.max, 0));
      break;
    }
    case "choice": {
      const keys = new Set(prompt.options.map((option) => option.key));
      next.keys = old.keys.filter((key) => keys.has(key)).slice(0, prompt.max);
      break;
    }
    case "number":
      next.value = Math.min(prompt.max, Math.max(prompt.min, old.value));
      break;
    case "attackers":
      next.attacks = Object.fromEntries(Object.entries(old.attacks).filter(([attacker, defender]) => prompt.canAttack.includes(attacker) && prompt.defenders.includes(defender)));
      if (old.defender && prompt.defenders.includes(old.defender)) next.defender = old.defender;
      break;
    case "blockers":
      next.blocks = Object.fromEntries(Object.entries(old.blocks).filter(([blocker, attacker]) => prompt.canBlock.includes(blocker) && prompt.attackers.includes(attacker)));
      break;
    case "order":
      if (old.order.length === prompt.objects.length && old.order.every((id) => prompt.objects.includes(id))) next.order = [...old.order];
      break;
    case "distribute":
      if (prompt.among.every((id) => id in old.amounts) && Object.keys(old.amounts).length === prompt.among.length) next.amounts = { ...old.amounts };
      break;
    default:
      break;
  }
  return next;
}

/** Adds or removes a pick. With room for one only, a new pick replaces the old. */
export function togglePick(picks: string[], id: string, max: number): string[] {
  if (picks.includes(id)) return picks.filter((picked) => picked !== id);
  if (max <= 0) return picks;
  if (max <= 1) return [id];
  return picks.length >= max ? picks : [...picks, id];
}

/** How many times each key is chosen, for a choice whose keys may repeat. */
export function keyCounts(keys: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const key of keys) counts[key] = (counts[key] ?? 0) + 1;
  return counts;
}

/**
 * A choice's keys after the player takes or drops one option. Without `repeats` an option is in or out (a new one past
 * `max` is not taken). With `repeats` (Confluences) a press adds the option once more, up to `max` keys in all; drop
 * with `setKeyCount`.
 */
export function chooseKey(prompt: { max: number; repeats?: boolean }, keys: readonly string[], key: string): string[] {
  if (prompt.repeats) return keys.length < prompt.max ? [...keys, key] : [...keys];
  if (keys.includes(key)) return keys.filter((one) => one !== key);
  return keys.length < prompt.max ? [...keys, key] : [...keys];
}

/** Sets how many times one key is chosen, keeping the others, never past `max` keys in all. */
export function setKeyCount(keys: readonly string[], key: string, count: number, max: number): string[] {
  const others = keys.filter((one) => one !== key);
  const room = Math.max(0, max - others.length);
  const n = Math.max(0, Math.min(room, Math.floor(count)));
  // The key keeps its first place among the others, so the answer reads in the order the modes were chosen.
  const first = keys.indexOf(key);
  const at = first < 0 ? others.length : keys.slice(0, first).filter((one) => one !== key).length;
  return [...others.slice(0, at), ...Array.from({ length: n }, () => key), ...others.slice(at)];
}

export function moveInOrder(order: ObjectId[], id: ObjectId, by: -1 | 1): ObjectId[] {
  const at = order.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= order.length) return order;
  const next = [...order];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}

/** The answer the selection amounts to, or null while it is not a complete answer yet. */
export function answerFor(prompt: Prompt, selection: Selection): Answer | null {
  switch (prompt.kind) {
    case "pick":
      return selection.picks.length >= (prompt.optional ? 0 : prompt.min) && selection.picks.length <= prompt.max && (selection.picks.length === 0 || selection.picks.length >= prompt.min) ? { kind: "pick", ids: selection.picks } : null;
    case "choice":
      return selection.keys.length >= prompt.min && selection.keys.length <= prompt.max ? { kind: "choice", keys: selection.keys } : null;
    case "number":
      return Number.isInteger(selection.value) && selection.value >= prompt.min && selection.value <= prompt.max ? { kind: "number", value: selection.value } : null;
    case "attackers":
      return { kind: "attackers", attacks: Object.entries(selection.attacks).map(([attacker, defender]) => ({ attacker, defender })) };
    case "blockers":
      return { kind: "blockers", blocks: Object.entries(selection.blocks).map(([blocker, attacker]) => ({ blocker, attacker })) };
    case "order":
      return selection.order.length === prompt.objects.length ? { kind: "order", ids: selection.order } : null;
    case "distribute": {
      const total = prompt.among.reduce((sum, id) => sum + (selection.amounts[id] ?? 0), 0);
      const inRows = prompt.among.every((id, index) => {
        const row = distributeRow(prompt, index);
        const amount = selection.amounts[id] ?? 0;
        return amount >= row.min && amount <= row.max;
      });
      return total >= distributeLeast(prompt) && total <= prompt.total && inRows ? { kind: "distribute", amounts: selection.amounts } : null;
    }
    default:
      return null;
  }
}

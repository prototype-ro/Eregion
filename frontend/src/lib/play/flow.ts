/*
 * Game flow helpers that save clicks: when a mana cost is paid without asking, which key answers which prompt, how a
 * long pass is tracked, and how the engine's own wording is tidied before it is shown. Pure, so the rules can be tested
 * without a browser.
 */

import { LONG_CHOICE } from "./longChoice.ts";
import type { Answer, ManaColor, Prompt } from "./protocol.ts";
import { answerFor, type Selection } from "./selection.ts";

export const AUTO_PAY_KEY = "eregion.play.autoPay";
export const KEY_HINTS_KEY = "eregion.play.keyHints";

/** Both settings are on unless the device saved them as off. */
export function loadSwitch(saved: string | null): boolean {
  return saved !== "off";
}

export function storeSwitch(on: boolean): string {
  return on ? "on" : "off";
}

// ---- Paying mana without asking ----

const COLORS: readonly ManaColor[] = ["W", "U", "B", "R", "G", "C"];
const BASIC_TYPES: [RegExp, ManaColor][] = [
  [/\bPlains\b/, "W"],
  [/\bIsland\b/, "U"],
  [/\bSwamp\b/, "B"],
  [/\bMountain\b/, "R"],
  [/\bForest\b/, "G"],
  [/\bWastes\b/, "C"],
];

/** A cost with no choice in it: only numbers and plain colour symbols. Null for X, hybrid, Phyrexian, snow, or nothing. */
export function plainCost(cost: string): { generic: number; colored: ManaColor[] } | null {
  const symbols = [...cost.matchAll(/\{([^}]*)\}/g)].map((match) => match[1].toUpperCase());
  if (symbols.length === 0 || cost.replace(/\{[^}]*\}/g, "").trim() !== "") return null;
  const parsed = { generic: 0, colored: [] as ManaColor[] };
  for (const symbol of symbols) {
    if (/^\d+$/.test(symbol)) parsed.generic += Number(symbol);
    else if ((COLORS as readonly string[]).includes(symbol)) parsed.colored.push(symbol as ManaColor);
    else return null;
  }
  return parsed.generic + parsed.colored.length > 0 ? parsed : null;
}

/** What one permanent adds when tapped for mana, as far as its text says. */
export interface ManaSource {
  /** How many mana one use gives, counted low when the text is not plain. */
  amount: number;
  colors: ManaColor[];
  /** Nothing but tapping it is asked, and nothing else happens: no sacrifice, life, damage or other cost. */
  plain: boolean;
}

/**
 * Reads a permanent's mana abilities from its text. A basic land type counts even with no text. When the text gives
 * no mana ability this can read, the source is not plain, so nothing is paid with it unasked.
 */
export function manaSource(object: { typeLine: string; rulesText: string }): ManaSource {
  const colors = new Set<ManaColor>();
  let amount = 0;
  let plain = true;
  let found = false;
  for (const raw of (object.rulesText ?? "").split(/\n+/)) {
    const line = raw.replace(/^\(|\)$/g, "").trim();
    const at = line.search(/:\s*add\b/i);
    if (at < 0) continue;
    found = true;
    const cost = line.slice(0, at).trim();
    const effect = line.slice(at + 1);
    if (!/^\{T\}$/i.test(cost)) plain = false;
    if (/damage to you|lose|sacrifice|only (?:to|for)|spend this mana/i.test(effect)) plain = false;
    const first = effect.split(/\.\s/)[0];
    const symbols = [...first.matchAll(/\{([WUBRGC])\}/gi)].map((match) => match[1].toUpperCase() as ManaColor);
    const anyColor = /any (?:one )?(?:color|type)|any combination/i.test(first);
    if (anyColor) for (const color of COLORS) if (color !== "C") colors.add(color);
    symbols.forEach((color) => colors.add(color));
    const same = symbols.length > 0 && symbols.every((color) => color === symbols[0]) && !/\bor\b/i.test(first);
    amount = Math.max(amount, same ? symbols.length : symbols.length > 0 || anyColor ? 1 : 0);
  }
  if (!found) {
    for (const [type, color] of BASIC_TYPES) if (type.test(object.typeLine)) colors.add(color);
    if (colors.size === 0) return { amount: 0, colors: [], plain: false };
    return { amount: 1, colors: [...colors], plain: true };
  }
  return { amount, colors: [...colors], plain: plain && amount > 0 };
}

/** Whether these units of mana (each one of the listed colours) pay the cost: coloured symbols first, any for the rest. */
export function covers(cost: { generic: number; colored: ManaColor[] }, units: ManaColor[][]): boolean {
  if (units.length < cost.generic + cost.colored.length) return false;
  const left = [...units];
  const place = (at: number): boolean => {
    if (at === cost.colored.length) return left.filter(Boolean).length >= cost.generic;
    const want = cost.colored[at];
    const tried = new Set<string>();
    for (let i = 0; i < left.length; i += 1) {
      const unit = left[i];
      if (!unit || !unit.includes(want)) continue;
      const key = [...unit].sort().join("");
      if (tried.has(key)) continue;
      tried.add(key);
      left[i] = null as unknown as ManaColor[];
      if (place(at + 1)) return true;
      left[i] = unit;
    }
    return false;
  };
  return place(0);
}

export interface AutoPayInput {
  prompt: Prompt | null;
  /** The setting. */
  enabled: boolean;
  /** The player asked to pay this one by hand. */
  byHand: boolean;
  /** This same payment was already answered automatically and came back, so the engine could not finish it. */
  tried: boolean;
  /** The permanents the prompt lists as payable, in the prompt's order. An id that is not on the table is null. */
  sources: ({ typeLine: string; rulesText: string } | null)[];
  /** The player's floating mana. */
  pool: Partial<Record<ManaColor, number>>;
}

/**
 * True when a mana prompt can be answered "pay the rest" without asking. That is only when nothing in it is a choice
 * the player might care about:
 * - the cost is plain numbers and colour symbols (no X, hybrid, Phyrexian or snow);
 * - every source on offer only taps for mana (no sacrifice, life, damage or mana with a condition);
 * - the sources on offer and the floating mana pay the whole cost.
 */
export function shouldAutoPay({ prompt, enabled, byHand, tried, sources, pool }: AutoPayInput): boolean {
  if (!enabled || byHand || tried || !prompt || prompt.kind !== "mana") return false;
  // A question shown while the player holds priority is never answered for them.
  if ((prompt as { held?: boolean }).held) return false;
  const cost = plainCost(prompt.cost);
  if (!cost) return false;
  const units: ManaColor[][] = [];
  for (const color of prompt.pool) for (let i = 0; i < (pool[color] ?? 0); i += 1) units.push([color]);
  for (const object of sources) {
    if (!object) return false;
    const source = manaSource(object);
    if (!source.plain) return false;
    for (let i = 0; i < source.amount; i += 1) units.push(source.colors);
  }
  return covers(cost, units);
}

/** What tells one payment from the next: the same card and the same cost left means nothing was paid in between. */
export function payKey(prompt: Prompt): string {
  return prompt.kind === "mana" ? `${prompt.source ?? ""}|${prompt.cost}` : "";
}

// ---- The buttons of a priority prompt ----

export type FlowButtonId = "ok" | "okAll" | "attack" | "endTurn" | "pass";

export interface FlowButton {
  id: FlowButtonId;
  answer: Answer;
  /** The key written beside it. E also ends the turn wherever End turn is on offer. */
  key: "Space" | "E" | null;
  /** The one main button: Space presses it. */
  main: boolean;
}

const PASS: Answer = { kind: "pass" };
const END_TURN: Answer = { kind: "pass", until: "endOfTurn" };

/**
 * The answers a priority prompt shows, the main one last (it sits at the right). The bridge decides when a player is
 * asked and says why in `flow` (docs/play/protocol.md):
 * - `respond`: something is on the stack. OK lets it resolve; with two or more on the stack, "OK to all" lets them all;
 * - `main`: the player's turn, before combat. Attack, and End turn beside it;
 * - `afterCombat`: the player's turn, after combat or with nothing to attack with. End turn;
 * - `combat`, `held`, and any value this table does not know: OK, a plain pass.
 * An older bridge sends no `flow`: one Pass, and End turn when it offers that pass.
 */
export function flowButtons(prompt: Prompt | null, stackSize = 0): FlowButton[] {
  if (!prompt || prompt.kind !== "priority") return [];
  const ok: FlowButton = { id: "ok", answer: PASS, key: "Space", main: true };
  switch (prompt.flow as string | undefined) {
    case undefined:
      return [...(prompt.passUntil.includes("endOfTurn") ? [{ id: "endTurn", answer: END_TURN, key: "E", main: false } as FlowButton] : []), { id: "pass", answer: PASS, key: "Space", main: true }];
    case "main":
      return [
        { id: "endTurn", answer: END_TURN, key: "E", main: false },
        { id: "attack", answer: PASS, key: "Space", main: true },
      ];
    case "afterCombat":
      return [{ id: "endTurn", answer: END_TURN, key: "Space", main: true }];
    case "respond":
      return stackSize >= 2 ? [{ id: "okAll", answer: { kind: "pass", until: "stackEmpty" }, key: null, main: false }, ok] : [ok];
    default:
      return [ok];
  }
}

// ---- End turn under way ----

export interface Passing {
  until: "endOfTurn" | "stackEmpty";
  /** The turn the pass was made in. */
  turn: number;
}

export interface PassingView {
  turn: number;
  stack: unknown[];
}

/** True when a pass that runs on (End turn, OK to all) has run its course, going by what the table shows. A new question also ends it. */
export function passingOver(passing: Passing, state: PassingView): boolean {
  return passing.until === "stackEmpty" ? state.stack.length === 0 : state.turn !== passing.turn;
}

// ---- Keys ----

export interface KeyPress {
  /** `KeyboardEvent.key`. */
  key: string;
  /** `KeyboardEvent.code`. */
  code: string;
  shift: boolean;
}

export type KeyOutcome = { do: "answer"; answer: Answer } | { do: "cancel" } | { do: "toggle"; key: string } | null;

/**
 * What a key does to the open prompt, or null when it does nothing.
 * Space presses the main button of a priority prompt and E ends the turn where that is on offer; Y and N answer yes or
 * no; 1 to 9 take an option or a pile; K and M keep or mulligan; Enter confirms what is chosen, or pays the rest of a
 * cost; Escape backs out where the engine allows it.
 */
export function keyOutcome(prompt: Prompt | null, selection: Selection, press: KeyPress): KeyOutcome {
  if (!prompt) return null;
  const letter = press.key.length === 1 ? press.key.toUpperCase() : press.key;
  const digit = /^[1-9]$/.test(press.key) ? Number(press.key) : /^(?:Digit|Numpad)[1-9]$/.test(press.code) ? Number(press.code.slice(-1)) : 0;
  if (press.key === "Escape") return prompt.cancellable ? { do: "cancel" } : null;
  const enter = press.key === "Enter";
  switch (prompt.kind) {
    case "priority": {
      const buttons = flowButtons(prompt);
      const pressed = press.code === "Space" ? buttons.find((button) => button.main) : letter === "E" ? buttons.find((button) => button.id === "endTurn") : undefined;
      return pressed ? { do: "answer", answer: pressed.answer } : null;
    }
    case "yesNo":
      if (letter === "Y") return { do: "answer", answer: { kind: "yesNo", value: true } };
      if (letter === "N") return { do: "answer", answer: { kind: "yesNo", value: false } };
      return null;
    case "mulligan":
      if (letter === "K") return { do: "answer", answer: { kind: "mulligan", keep: true } };
      if (letter === "M") return { do: "answer", answer: { kind: "mulligan", keep: false } };
      return null;
    case "choice": {
      // A long list (a creature type) is not in the engine's order on screen and has no numbers: no digit answers it.
      const option = digit && prompt.options.length < LONG_CHOICE ? prompt.options[digit - 1] : undefined;
      // One at most (a colour of mana, "choose up to one"): the number answers at once.
      if (option) return prompt.max === 1 && prompt.min <= 1 ? { do: "answer", answer: { kind: "choice", keys: [option.key] } } : { do: "toggle", key: option.key };
      break;
    }
    case "piles":
      if (digit && digit <= prompt.piles.length) return { do: "answer", answer: { kind: "piles", pile: digit - 1 } };
      return null;
    case "mana":
      return enter ? { do: "answer", answer: { kind: "mana", done: true } } : null;
    default:
      break;
  }
  if (!enter) return null;
  // While backing out is still possible, Enter never means "choose nothing": that would cast a spell with no target.
  if (prompt.kind === "pick" && prompt.cancellable && selection.picks.length === 0) return null;
  // A pick answered by a tap has nothing for Enter to confirm: "find nothing" is only ever its own button.
  if (isQuickPick(prompt) && selection.picks.length === 0) return null;
  const ready = answerFor(prompt, selection);
  return ready ? { do: "answer", answer: ready } : null;
}

/** A pick that is answered by the first tap: one thing at most is wanted, so there is nothing to count. */
export function isQuickPick(prompt: Prompt | null): boolean {
  return !!prompt && prompt.kind === "pick" && prompt.max === 1 && prompt.min <= 1;
}

export type KeyHint = "pass" | "ok" | "attack" | "endTurn" | "nextTurn" | "hold" | "yes" | "no" | "option" | "pile" | "confirm" | "pay" | "keep" | "mulligan" | "cancel" | "byHand" | "tables" | "overview";

/** Keys that work whatever is asked: walking round the tables. They have no answer to be written beside. */
export const TABLE_KEYS: readonly { keys: string; hint: KeyHint }[] = [
  { keys: "Tab", hint: "tables" },
  { keys: "O", hint: "overview" },
];

/**
 * The keys that do something for this prompt. `ownTurn` words the pass to the next turn. Most of them are written
 * beside the answer they give; `lineHints` are the ones that have no answer to sit beside.
 */
export function keyHints(prompt: Prompt | null, ownTurn: boolean): { keys: string; hint: KeyHint }[] {
  if (!prompt) return [];
  const hints: { keys: string; hint: KeyHint }[] = [];
  switch (prompt.kind) {
    case "priority":
      for (const button of flowButtons(prompt)) if (button.key && button.id !== "okAll") hints.push({ keys: button.key, hint: button.id === "endTurn" && !ownTurn ? "nextTurn" : button.id });
      hints.push({ keys: "Shift+click", hint: "byHand" });
      break;
    case "yesNo":
      hints.push({ keys: "Y", hint: "yes" }, { keys: "N", hint: "no" });
      break;
    case "mulligan":
      hints.push({ keys: "K", hint: "keep" }, { keys: "M", hint: "mulligan" });
      break;
    case "choice":
      hints.push({ keys: prompt.options.length > 1 ? `1-${Math.min(9, prompt.options.length)}` : "1", hint: "option" });
      if (!(prompt.max === 1 && prompt.min <= 1)) hints.push({ keys: "Enter", hint: "confirm" });
      break;
    case "piles":
      hints.push({ keys: `1-${Math.min(9, prompt.piles.length)}`, hint: "pile" });
      break;
    case "mana":
      hints.push({ keys: "Enter", hint: "pay" });
      break;
    case "pick":
      if (!isQuickPick(prompt)) hints.push({ keys: "Enter", hint: "confirm" });
      break;
    default:
      hints.push({ keys: "Enter", hint: "confirm" });
      break;
  }
  if (prompt.cancellable) hints.push({ keys: "Esc", hint: "cancel" });
  return hints;
}

/** The one-line reminder: the keys of this prompt that no answer shows, then the keys that always work. */
export function lineHints(prompt: Prompt | null, ownTurn: boolean, autoPay: boolean): { keys: string; hint: KeyHint }[] {
  if (!prompt) return [];
  return [...keyHints(prompt, ownTurn).filter((one) => one.hint === "byHand" && autoPay), ...TABLE_KEYS];
}

// ---- A number typed into a count ----

/** What a typed number comes to, kept between the least and the most allowed; null when it is not a whole number. */
export function typedNumber(text: string, min: number, max: number): number | null {
  const plain = text.trim();
  if (!/^[+-]?\d+$/.test(plain)) return null;
  const value = Number(plain);
  if (!Number.isFinite(value)) return max >= min ? max : null;
  return Math.max(min, Math.min(max, value));
}

// ---- Wording ----

/** An option as the engine words it, without the engine's own "1. " numbering: the table numbers options itself. */
export function cleanLabel(label: string): string {
  return stripSelected(label.replace(/^\s*\d{1,2}[.)]\s+/, "").trim());
}

/**
 * A prompt's text as a title and what follows it. Engines put the card's name on a second line; when the card is
 * shown beside the question that line is dropped.
 */
export function promptLines(text: string, sourceName?: string | null): { title: string; rest: string | null } {
  const lines = stripSelected(text)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const title = lines[0] ?? "";
  const rest = lines.slice(1).filter((line) => !sourceName || line.toLowerCase() !== sourceName.toLowerCase());
  return { title, rest: rest.length > 0 ? rest.join(" ") : null };
}

/** The engine's own count in a choice's words, "(selected 0 of 3, min 3)", which never changes: the table counts live. */
export function stripSelected(text: string): string {
  // Never trusted to be there: a missing text must not take the table down.
  return String(text ?? "").replace(/\s*\(\s*selected\s+\d+\s+of\s+\d+(?:\s*,\s*min\s+\d+)?\s*\)/gi, "").trim();
}

/** How a pick's count is worded, as a copy key and its values: "Chosen 1 of 2.", "Chosen 1. Up to 3.", "Chosen 1. Choose 2 to 4." */
export function pickCount(chosen: number, min: number, max: number): { key: "table.hint.chosen" | "table.hint.chosenUpTo" | "table.hint.chosenRange"; values: Record<string, number> } {
  if (min === max) return { key: "table.hint.chosen", values: { chosen, need: max } };
  if (min <= 0) return { key: "table.hint.chosenUpTo", values: { chosen, max } };
  return { key: "table.hint.chosenRange", values: { chosen, min, max } };
}

/** The first sentence or line of a card's rules text, without reminder text, to sit on one line beside a question. */
export function oneLineRules(text: string): string {
  const plain = text
    .replace(/\([^)]*\)/g, "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  return plain.join(" · ");
}

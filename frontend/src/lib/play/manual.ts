/*
 * Manual mode, the table's side (docs/play/protocol.md, "Manual mode"): what a card's or a player's menu offers by
 * hand, the action each entry sends, and how an action's statuses read. Pure, so it can be tested without a browser.
 *
 * The rule is the bridge's: an entry is offered only when its key is in the object's or the seat's `manual` list. A
 * strict table sends no lists, so it offers nothing by hand but dice and coins (which change nothing in the game).
 */

import { t } from "./copy.ts";
import type { GameObject, ManualAction, ManualKey, ManualMoveTo, ManualStatus, Prompt, Seat, SeatId, SeatManualKey, TableState } from "./protocol.ts";

export type ManualLevel = "strict" | "relaxed" | "free";

/** Manual mode's interface words that are not built from an action (kept here until they join docs/play/copy/en.json). */
export const MANUAL_COPY = {
  back: "Back",
  byHand: "By hand",
  openSeat: "Actions by hand",
  count: "How many",
  add: "Add",
  remove: "Remove",
  set: "Set",
  reset: "Reset to printed",
  apply: "Apply",
  customCounter: "Other counter",
  counterName: "Counter name",
  power: "Power",
  toughness: "Toughness",
  life: "Life",
  changeBy: "Change by",
  tokenName: "Token name",
  tokenColors: "Colours (W U B R G C)",
  tokenTypes: "Types",
  tapped: "Tapped",
  create: "Create",
  sides: "Sides",
  dice: "Dice",
  roll: "Roll",
  approvalTag: "Asks by hand",
  approvalNote: "Allow lets it happen. Refuse stops it. No answer in a minute refuses it.",
  approvalAtCard: "Answer at the card.",
  allow: "Allow",
  refuse: "Refuse",
  logTag: "By hand",
} as const;

/** The table's rule level as the state says it: no `manual` is strict. */
export function manualLevel(state: TableState | null | undefined): ManualLevel {
  const level = state?.manual?.level;
  return level === "relaxed" || level === "free" ? level : "strict";
}

/** The object's keys, as a set; none when the state says nothing. */
export function objectKeys(object: GameObject): ReadonlySet<ManualKey> {
  return new Set(Array.isArray(object.manual) ? object.manual : []);
}

/** The seat's keys, as a set. */
export function seatKeys(seat: Seat | null | undefined): ReadonlySet<SeatManualKey> {
  return new Set(seat && Array.isArray(seat.manual) ? seat.manual : []);
}

// ---- Limits (the bridge checks them again) ----

export const MAX_DELTA = 99;
export const MAX_LIFE_DELTA = 999;
export const MAX_COUNT = 20;
export const MAX_DICE = 10;
export const MAX_SIDES = 1000;
export const MAX_COUNTER_NAME = 24;
export const MAX_TOKEN_NAME = 40;
export const MAX_TOKEN_TYPES = 60;

/** Whole numbers only, held inside [min, max]; anything else is the fallback. */
export function clampCount(raw: string | number, min: number, max: number, fallback = min): number {
  const value = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

/** A counter's name as the bridge takes it (letters, digits, spaces, + - / '), or null when it would be refused. */
export function counterName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name || name.length > MAX_COUNTER_NAME || !/^[A-Za-z0-9+/\- ']+$/.test(name)) return null;
  return name;
}

/** A token's name as the bridge takes it, or null. */
export function tokenName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name || name.length > MAX_TOKEN_NAME || !/^[\p{L}\p{N} ,.'\-/+]+$/u.test(name)) return null;
  return name;
}

/** Token types as the bridge takes them ("Artifact Creature - Golem"), or null. Empty is fine. */
export function tokenTypes(raw: string): string | null {
  const types = raw.trim().replace(/\s+/g, " ");
  if (types.length > MAX_TOKEN_TYPES || !/^[\p{L} \-—']*$/u.test(types)) return null;
  return types;
}

/** Counters most often put on a permanent, then on a player. A table also lists the ones already there. */
export const OBJECT_COUNTERS = ["+1/+1", "-1/-1", "loyalty", "charge"] as const;
export const SEAT_COUNTERS = ["poison", "energy", "experience"] as const;

/** The counter names a menu lists for something: the usual ones first, then any others it already has. */
export function counterChoices(usual: readonly string[], present: Record<string, number> | undefined): string[] {
  const names = [...usual];
  for (const [name, count] of Object.entries(present ?? {})) if (count > 0 && !names.some((one) => one.toLowerCase() === name.toLowerCase())) names.push(name);
  return names;
}

// ---- Tokens ----

export interface TokenPreset {
  name: string;
  /** Only for the ones the engine does not know by name: what the token is. */
  power?: number;
  toughness?: number;
  colors?: string;
  types?: string;
}

/**
 * Names the engine knows as tokens make that token with its abilities (Treasure, Food, Clue, Blood). The creatures are
 * sent with their usual size and colour, so they come out right whichever way the engine reads the name.
 */
export const TOKEN_PRESETS: readonly TokenPreset[] = [
  { name: "Treasure" },
  { name: "Food" },
  { name: "Clue" },
  { name: "Blood" },
  { name: "Soldier", power: 1, toughness: 1, colors: "W", types: "Creature - Soldier" },
  { name: "Zombie", power: 2, toughness: 2, colors: "B", types: "Creature - Zombie" },
  { name: "Spirit", power: 1, toughness: 1, colors: "W", types: "Creature - Spirit" },
];

export interface TokenForm {
  name: string;
  count: number;
  tapped: boolean;
  /** Custom only: blank power and toughness make a token with none. */
  power: string;
  toughness: string;
  colors: string;
  types: string;
}

export const EMPTY_TOKEN: TokenForm = { name: "", count: 1, tapped: false, power: "", toughness: "", colors: "", types: "" };

/** The token action for a form, or the reason it cannot be sent. */
export function tokenAction(form: TokenForm): ManualAction | { error: string } {
  const name = tokenName(form.name);
  if (!name) return { error: "Name the token (up to 40 letters)." };
  const preset = TOKEN_PRESETS.find((one) => one.name.toLowerCase() === name.toLowerCase());
  const action: Extract<ManualAction, { kind: "token" }> = { kind: "token", name, count: clampCount(form.count, 1, MAX_COUNT, 1) };
  if (form.tapped) action.tapped = true;
  const hasPower = form.power.trim() !== "";
  const hasToughness = form.toughness.trim() !== "";
  if (hasPower !== hasToughness) return { error: "Give both power and toughness, or neither." };
  if (hasPower) {
    const power = Number(form.power);
    const toughness = Number(form.toughness);
    if (![power, toughness].every((value) => Number.isInteger(value) && value >= 0 && value <= MAX_DELTA)) return { error: "Power and toughness go from 0 to 99." };
    action.power = power;
    action.toughness = toughness;
  } else if (preset?.power !== undefined) {
    action.power = preset.power;
    action.toughness = preset.toughness;
  }
  const colors = [...new Set(form.colors.toUpperCase().replace(/[^WUBRGC]/g, ""))].join("") || preset?.colors || "";
  if (colors) action.colors = colors;
  const types = tokenTypes(form.types);
  if (types === null) return { error: "Types are words, such as Artifact Creature - Golem." };
  if (types || preset?.types) action.types = types || preset?.types;
  return action;
}

// ---- What a card's menu offers by hand ----

/** A step of a "By hand" menu: send at once, open a panel to say more, or open another player's menu. */
export type ManualRun = { do: "manual"; action: ManualAction } | { do: "panel"; panel: ManualPanel } | { do: "seat"; seat: SeatId };
export type CardPanel = "move" | "counters" | "pt" | "control";
export type SeatPanel = "life" | "seatCounters" | "library" | "token" | "dice";
export type ManualPanel = CardPanel | SeatPanel;

export interface ManualEntry {
  key: string;
  label: string;
  run: ManualRun;
  /** The heading of its group in a player's menu. */
  group?: string;
}

const MOVES: { key: ManualKey; to: ManualMoveTo; tapped?: boolean; faceDown?: boolean; back?: boolean }[] = [
  { key: "toHand", to: "hand" },
  { key: "toGraveyard", to: "graveyard" },
  { key: "toExile", to: "exile" },
  { key: "toLibraryTop", to: "libraryTop" },
  { key: "toLibraryBottom", to: "libraryBottom" },
  { key: "toBattlefield", to: "battlefield" },
  { key: "toBattlefieldBack", to: "battlefield", back: true },
  { key: "toBattlefield", to: "battlefield", tapped: true },
  { key: "toBattlefieldFaceDown", to: "battlefield", faceDown: true },
];

/** The words for a move, from where the card is. */
export function moveLabel(to: ManualMoveTo, zone: string, how: { tapped?: boolean; faceDown?: boolean } = {}): string {
  switch (to) {
    case "hand":
      return zone === "battlefield" ? "Return to hand" : "Put into hand";
    case "graveyard":
      return zone === "hand" ? "Discard" : "Put into graveyard";
    case "exile":
      return "Exile";
    case "libraryTop":
      return "Put on top of library";
    case "libraryBottom":
      return "Put on bottom of library";
    case "battlefield":
      return how.faceDown ? "Put onto the battlefield face down" : how.tapped ? "Put onto the battlefield tapped" : "Put onto the battlefield";
  }
}

/** The moves an object offers, in the order a menu lists them. */
export function moveEntries(object: GameObject, zone: string): ManualEntry[] {
  const keys = objectKeys(object);
  // The back of a two-faced card is offered by that face's name, so it needs one.
  const other = object.otherFace?.name;
  return MOVES.filter((move) => keys.has(move.key) && (!move.back || !!other)).map((move) => {
    const action: ManualAction = { kind: "move", object: object.id, to: move.to };
    if (move.tapped) action.tapped = true;
    if (move.faceDown) action.faceDown = true;
    if (move.back) action.back = true;
    const label = move.back ? t("card.menu.battlefieldBack", { card: other ?? "" }) : moveLabel(move.to, zone, move);
    return { key: `move:${move.to}${move.tapped ? ":tapped" : ""}${move.faceDown ? ":down" : ""}${move.back ? ":back" : ""}`, label, run: { do: "manual", action } };
  });
}

/**
 * The "By hand" group of a card's menu: only what the object's `manual` list holds. A card with a couple of moves lists
 * them; one with more opens them as a panel, so the menu stays short.
 */
export function cardManualEntries(object: GameObject, zone: string): ManualEntry[] {
  const keys = objectKeys(object);
  if (keys.size === 0) return [];
  const id = object.id;
  const entries: ManualEntry[] = [];
  if (keys.has("tap")) entries.push({ key: "tap", label: "Tap", run: { do: "manual", action: { kind: "tap", object: id, tapped: true } } });
  if (keys.has("untap")) entries.push({ key: "untap", label: "Untap", run: { do: "manual", action: { kind: "tap", object: id, tapped: false } } });
  const moves = moveEntries(object, zone);
  if (moves.length > 0 && moves.length <= 2) entries.push(...moves);
  else if (moves.length > 2) entries.push({ key: "panel:move", label: "Move to", run: { do: "panel", panel: "move" } });
  if (keys.has("counters")) entries.push({ key: "panel:counters", label: "Counters", run: { do: "panel", panel: "counters" } });
  if (keys.has("pt")) entries.push({ key: "panel:pt", label: "Power and toughness", run: { do: "panel", panel: "pt" } });
  if (keys.has("control")) entries.push({ key: "panel:control", label: "Give control to", run: { do: "panel", panel: "control" } });
  if (keys.has("tokenCopy")) entries.push({ key: "tokenCopy", label: "Create a token copy", run: { do: "manual", action: { kind: "token", copyOf: id, count: 1 } } });
  if (keys.has("faceDown")) entries.push({ key: "faceDown", label: "Turn face down", run: { do: "manual", action: { kind: "face", object: id, down: true } } });
  if (keys.has("faceUp")) entries.push({ key: "faceUp", label: "Turn face up", run: { do: "manual", action: { kind: "face", object: id, down: false } } });
  if (keys.has("transform")) entries.push({ key: "transform", label: "Transform", run: { do: "manual", action: { kind: "transform", object: id } } });
  if (keys.has("flip")) entries.push({ key: "flip", label: "Flip", run: { do: "manual", action: { kind: "flip", object: id } } });
  if (keys.has("reveal")) entries.push({ key: "reveal", label: "Reveal to everyone", run: { do: "manual", action: { kind: "reveal", object: id } } });
  return entries;
}

/** The players control of a permanent may be given to: everyone in the game but its controller. */
export function controlChoices(object: GameObject, state: TableState): Seat[] {
  return state.seats.filter((seat) => !seat.lost && seat.id !== object.controller);
}

// ---- What a player's menu offers by hand ----

export interface SeatOffer {
  life: boolean;
  counters: boolean;
  /** Draw, mill, scry, surveil: the ones on offer. */
  library: ("draw" | "mill" | "scry" | "surveil")[];
  shuffle: boolean;
  untapAll: boolean;
  token: boolean;
  /** Dice and coins: at every level, by the actor for themself. */
  dice: boolean;
}

/** What a player's menu offers for `seat`, seen by `you`. */
export function seatOffer(seat: Seat, you: SeatId | null): SeatOffer {
  const keys = seatKeys(seat);
  const mine = you !== null && seat.id === you;
  return {
    life: keys.has("life"),
    counters: keys.has("counters"),
    library: (["draw", "mill", "scry", "surveil"] as const).filter((key) => mine && keys.has(key)),
    shuffle: mine && keys.has("shuffle"),
    untapAll: mine && keys.has("untapAll"),
    token: mine && keys.has("token"),
    dice: mine,
  };
}

/** True when a player's menu has anything at all for this seat. */
export function seatHasOffer(offer: SeatOffer): boolean {
  return offer.life || offer.counters || offer.library.length > 0 || offer.shuffle || offer.untapAll || offer.token || offer.dice;
}

/**
 * Whether the player may roll dice and flip coins: a seated player in a game under way, at a table whose adapter
 * speaks manual mode. A strict table's state says nothing of it, so there it waits until the adapter has answered a
 * manual message once (`proven`); an older adapter would leave a roll unanswered.
 */
export function diceOffered(state: TableState | null, you: SeatId | null, proven = false): boolean {
  if (!state || you === null || state.stage !== "playing") return false;
  if (!state.manual && !proven) return false;
  const me = state.seats.find((seat) => seat.id === you);
  return !!me && !me.lost;
}

export const GROUP_HAND = "By hand";
export const GROUP_DICE = "Dice and coins";
export const GROUP_PLAYERS = "Other players";

/** The library actions by name, for a menu row. */
const LIBRARY_WORDS: Record<"draw" | "mill" | "scry" | "surveil", string> = { draw: "Draw", mill: "Mill", scry: "Scry", surveil: "Surveil" };

/**
 * A player's menu (right click on a player, or the "By hand" control): what may be done to or as that player by hand,
 * then, on the player's own menu, dice and coins and the other players whose menus have something.
 */
export function seatManualEntries(seat: Seat, state: TableState, you: SeatId | null, proven = false): ManualEntry[] {
  const offer = seatOffer(seat, you);
  const entries: ManualEntry[] = [];
  const hand = (entry: Omit<ManualEntry, "group">) => entries.push({ ...entry, group: GROUP_HAND });
  if (offer.life) hand({ key: "panel:life", label: "Life", run: { do: "panel", panel: "life" } });
  if (offer.counters) hand({ key: "panel:seatCounters", label: "Counters", run: { do: "panel", panel: "seatCounters" } });
  if (offer.library.length > 0) hand({ key: "panel:library", label: offer.library.map((key, index) => (index === 0 ? LIBRARY_WORDS[key] : LIBRARY_WORDS[key].toLowerCase())).join(", "), run: { do: "panel", panel: "library" } });
  if (offer.shuffle) hand({ key: "shuffle", label: "Shuffle your library", run: { do: "manual", action: { kind: "shuffle" } } });
  if (offer.untapAll) hand({ key: "untapAll", label: "Untap everything you control", run: { do: "manual", action: { kind: "untapAll" } } });
  if (offer.token) hand({ key: "panel:token", label: "Create a token", run: { do: "panel", panel: "token" } });
  if (offer.dice && diceOffered(state, you, proven)) {
    entries.push({ key: "panel:dice", label: "Roll a die", run: { do: "panel", panel: "dice" }, group: GROUP_DICE });
    entries.push({ key: "coin", label: "Flip a coin", run: { do: "manual", action: { kind: "coin", count: 1 } }, group: GROUP_DICE });
  }
  if (you !== null && seat.id === you) {
    for (const other of state.seats) {
      if (other.id === you || other.lost) continue;
      const theirs = seatOffer(other, you);
      if (theirs.life || theirs.counters) entries.push({ key: `seat:${other.id}`, label: other.name, run: { do: "seat", seat: other.id }, group: GROUP_PLAYERS });
    }
  }
  return entries;
}

// ---- Statuses ----

export interface ManualRecord {
  id: string;
  /** What was asked, in words ("Tap Sol Ring"). */
  label: string;
  /** What it is about, to show the status there. */
  object: string | null;
  seat: SeatId | null;
  status: ManualStatus | "sent";
  message: string | null;
  /** When the last status came (ms). */
  at: number;
}

/** How long a status stays in view after it came, by status; null: until the next one. */
export function statusLife(status: ManualRecord["status"]): number | null {
  switch (status) {
    case "done":
      return 1800;
    case "refused":
    case "denied":
      return 6500;
    case "queued":
      return 9000;
    case "asking":
      // The bridge denies it after 60 s without an answer; this is only in case that word never comes.
      return 75_000;
    case "sent":
      return 20_000;
  }
}

/** The words a status shows, after the action's own label. */
export function statusWords(record: Pick<ManualRecord, "status" | "message">): string {
  const message = record.message?.trim();
  switch (record.status) {
    case "sent":
      return "Sent.";
    case "asking":
      return message || "Waiting for the others to allow it.";
    case "queued":
      return message || "It is done when you next get priority.";
    case "done":
      return "Done.";
    case "refused":
      return message || "That cannot be done here.";
    case "denied":
      return message || "It was not allowed.";
  }
}

/** True for a status that says something went wrong. */
export function isBadStatus(status: ManualRecord["status"]): boolean {
  return status === "refused" || status === "denied";
}

/** A fresh id for an action, short enough for the bridge (40 characters). */
export function manualId(count: number, now = Date.now()): string {
  return `t${now.toString(36)}${count.toString(36)}`;
}

/** What an action is about: the object it acts on, or the player. */
export function actionTarget(action: ManualAction, you: SeatId | null): { object: string | null; seat: SeatId | null } {
  switch (action.kind) {
    case "move":
    case "tap":
    case "pt":
    case "control":
    case "face":
    case "transform":
    case "flip":
    case "reveal":
      return { object: action.object, seat: null };
    case "counters":
      return action.object ? { object: action.object, seat: null } : { object: null, seat: action.seat ?? you };
    case "life":
      return { object: null, seat: action.seat };
    case "token":
      return action.copyOf ? { object: action.copyOf, seat: null } : { object: null, seat: you };
    default:
      return { object: null, seat: you };
  }
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const signed = (value: number) => (value > 0 ? `+${value}` : `${value}`);

/** An action in words, for its status line ("Tap Sol Ring", "Draw 2", "Mirel: life -5"). */
export function actionLabel(action: ManualAction, name: (id: string) => string): string {
  switch (action.kind) {
    case "move":
      return `${moveLabel(action.to, "", action)}: ${name(action.object)}`;
    case "tap":
      return `${action.tapped ? "Tap" : "Untap"} ${name(action.object)}`;
    case "untapAll":
      return "Untap everything";
    case "counters": {
      const what = `${plural(Math.abs(action.delta), `${action.counter} counter`)}`;
      const on = action.object ? name(action.object) : action.seat ? name(action.seat) : "";
      return `${action.delta > 0 ? "Add" : "Remove"} ${what}${on ? ` ${action.delta > 0 ? "on" : "from"} ${on}` : ""}`;
    }
    case "life":
      return `${name(action.seat)}: life ${signed(action.delta)}`;
    case "pt":
      if (action.mode === "reset") return `Reset ${name(action.object)}`;
      if (action.mode === "set") return `${name(action.object)} becomes ${action.power}/${action.toughness}`;
      return `${name(action.object)} gets ${signed(action.power ?? 0)}/${signed(action.toughness ?? 0)}`;
    case "control":
      return `Give ${name(action.object)} to ${name(action.to)}`;
    case "token":
      if (action.copyOf) return `Token copy of ${name(action.copyOf)}`;
      return `Create ${plural(action.count ?? 1, `${action.name ?? ""} token`)}`;
    case "face":
      return `Turn ${name(action.object)} face ${action.down ? "down" : "up"}`;
    case "transform":
      return `Transform ${name(action.object)}`;
    case "flip":
      return `Flip ${name(action.object)}`;
    case "reveal":
      return `Reveal ${name(action.object)}`;
    case "draw":
      return `Draw ${action.count}`;
    case "mill":
      return `Mill ${action.count}`;
    case "scry":
      return `Scry ${action.count}`;
    case "surveil":
      return `Surveil ${action.count}`;
    case "shuffle":
      return "Shuffle your library";
    case "roll":
      return (action.count ?? 1) === 1 ? `Roll a d${action.sides ?? 6}` : `Roll ${action.count}d${action.sides ?? 6}`;
    case "coin":
      return (action.count ?? 1) === 1 ? "Flip a coin" : `Flip ${action.count} coins`;
  }
}

// ---- The approval prompt and the log ----

/** A request from another player to act by hand on this player's things, read from its prompt. */
export interface Approval {
  prompt: Extract<Prompt, { kind: "yesNo" }>;
  /** Who asks, when the text names them. */
  actor: string | null;
  /** What they ask to do ("tap Sol Ring"), or the whole text when it cannot be split. */
  what: string;
}

const ASKS = /^(.+?) asks to (.+?)(?:\s*\(manual\))?\.?\s*Allow it\?\s*$/s;

export function approvalOf(prompt: Prompt | null | undefined): Approval | null {
  if (!prompt || prompt.kind !== "yesNo" || prompt.purpose !== "manualApproval") return null;
  const match = ASKS.exec(prompt.text.trim());
  if (!match) return { prompt, actor: null, what: prompt.text.trim() };
  return { prompt, actor: match[1].trim(), what: match[2].trim() };
}

/** A line of the game log that tells of an action by hand, and its words without the "(manual)" mark. */
export function manualLine(text: string): { manual: boolean; text: string } {
  const match = /\s*\(manual\)\s*\.?\s*$/i.exec(text);
  if (!match) return { manual: false, text };
  return { manual: true, text: text.slice(0, match.index).trimEnd() };
}

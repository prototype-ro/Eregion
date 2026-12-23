/*
 * How the table asks the player to act, as the owner chose it in /dev/actions-lab (2026-12-16). Pure: no DOM, no
 * three.js, so every rule here is tested. The settings the owner picked:
 *
 *   confirm "lift", confirmWhen "always", dragPlay      a click lifts a playable card to the casting spot with Cast and
 *                                                       Cancel; dragging it onto the battlefield plays it at once
 *   choices "at", manaShape "arc", modePicker "all"     choices open at the thing they are about; mana colours in an
 *                                                       arc at the land; "choose one or more" in one picker
 *   spotlight "stage", spotSize 38, dim 45, linger 2400 the top of the stack large between the rows, the board dimmed,
 *   arrows, announce "banner", quietTriggers "brief"    what resolved stays a moment; lines to targets; triggers in a
 *                                                       banner; triggers with no decision only announced
 *   handCount "both", sizeAlert "line", discard "lift"  hand count in the corner and by the hand; a warning line over
 *                                                       seven; cards to discard lift in the hand
 *   undo "both", undoWindow 6                           Undo while casting (= cancel) in the band and by the card; "Ask
 *                                                       to take back" for six seconds after something resolves
 *   tokenStacks "noncreature", pileStyle "offset"       identical non-creature tokens in one offset pile
 *   keys                                                keys written beside answers
 */

import type { CardMarks } from "./marks.ts";
import type { GameObject, ManaColor, ObjectId, Prompt, SeatId, TableState } from "./protocol.ts";

export const TABLE_ACTIONS = {
  confirm: "lift",
  confirmWhen: "always",
  dragPlay: true,
  choices: "at",
  manaShape: "arc",
  modePicker: "all",
  spotlight: "stage",
  spotSize: 38,
  dim: 45,
  linger: 2400,
  arrows: true,
  announce: "banner",
  quietTriggers: "brief",
  handCount: "both",
  sizeAlert: "line",
  discard: "lift",
  undo: "both",
  undoWindow: 6,
  tokenStacks: "noncreature",
  pileStyle: "offset",
  keys: true,
} as const;

/** The most cards a hand keeps at the end of its turn (CR 402.2, 514.1). */
export const HAND_LIMIT = 7;

// ---- Token piles ----

export type TokenStacks = "noncreature" | "all" | "spread";
export const TOKEN_STACKS: readonly TokenStacks[] = ["noncreature", "all", "spread"];

export function loadTokenStacks(saved: string | null): TokenStacks {
  return TOKEN_STACKS.includes(saved as TokenStacks) ? (saved as TokenStacks) : "noncreature";
}

/** One viewer's own choice for the tokens of one name: stack them, or spread them. Layout only. */
export type PileOverrides = Readonly<Record<string, "stack" | "spread">>;

export interface Pile {
  /** What makes two tokens the same pile. */
  key: string;
  /** The token drawn on top, and every token of the pile, the top first. */
  top: ObjectId;
  ids: ObjectId[];
}

/**
 * What two tokens must share to lie in one pile: name, type, power and toughness, counters, damage, tapped or not,
 * attacking or not, and the player who controls them. A token with something attached, or attached to something,
 * stands alone.
 */
export function pileKey(object: GameObject, attacking: boolean): string {
  const counters = Object.entries(object.counters)
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, n]) => `${name}=${n}`)
    .join(",");
  return [object.controller, object.name, object.typeLine, object.power ?? "", object.toughness ?? "", counters, object.damage, object.tapped ? "T" : "", attacking ? "A" : "", object.faceDown ? "F" : ""].join("|");
}

/** Whether a token may join a pile at all, under the viewer's setting and their own choice for its name. */
export function stacks(object: GameObject, mode: TokenStacks, overrides: PileOverrides): boolean {
  if (object.kind !== "token") return false;
  const own = overrides[object.name];
  if (own) return own === "stack";
  if (mode === "spread") return false;
  if (mode === "all") return true;
  return !/\bCreature\b/.test(object.typeLine);
}

/** The piles of one battlefield: two or more identical tokens each. Tokens left alone are not listed. */
export function groupPiles(battlefield: readonly GameObject[], mode: TokenStacks, overrides: PileOverrides = {}, attacking: ReadonlySet<ObjectId> = new Set()): Pile[] {
  const carrying = new Set<ObjectId>();
  for (const object of battlefield) if (object.attachedTo) carrying.add(object.attachedTo);
  const byKey = new Map<string, ObjectId[]>();
  for (const object of battlefield) {
    if (!stacks(object, mode, overrides) || object.attachedTo || carrying.has(object.id)) continue;
    const key = pileKey(object, attacking.has(object.id));
    const list = byKey.get(key);
    if (list) list.push(object.id);
    else byKey.set(key, [object.id]);
  }
  return [...byKey.entries()].filter(([, ids]) => ids.length > 1).map(([key, ids]) => ({ key, top: ids[0], ids }));
}

/**
 * A pile's count, on the hanging tab at the lower left, before any counters: a lit diamond, the number, "pile". It is
 * never folded into the power and toughness at the right, so both read.
 */
export function pileMarks(marks: CardMarks, under: number): CardMarks {
  if (under < 1) return marks;
  return { ...marks, counters: [{ name: "pile", count: under + 1, plus: true }, ...marks.counters] };
}

/** Each pile's top token, with the rest of its pile under it: what the drawing needs. */
export function pileMap(piles: readonly Pile[]): Map<ObjectId, ObjectId[]> {
  return new Map(piles.map((pile) => [pile.top, pile.ids.slice(1)]));
}

/** The pile an object lies in, if any. */
export function pileOf(piles: readonly Pile[], id: ObjectId): Pile | undefined {
  return piles.find((pile) => pile.ids.includes(id));
}

/** The attackers a pile gives when `count` of it attack: those that can, in pile order. */
export function pileAttackers(pile: Pile, canAttack: readonly ObjectId[], count: number): ObjectId[] {
  const able = pile.ids.filter((id) => canAttack.includes(id));
  return able.slice(0, Math.max(0, Math.min(able.length, Math.floor(count))));
}

/** Sets how many of a pile attack, in a record of attacker to defender, keeping every other attacker. */
export function setPileAttack(attacks: Readonly<Record<ObjectId, string>>, pile: Pile, canAttack: readonly ObjectId[], count: number, defender: string): Record<ObjectId, string> {
  const next: Record<ObjectId, string> = {};
  for (const [id, to] of Object.entries(attacks)) if (!pile.ids.includes(id)) next[id] = to;
  for (const id of pileAttackers(pile, canAttack, count)) next[id] = attacks[id] ?? defender;
  return next;
}

// ---- Playing a card: lift and confirm ----

/** A card that a click lifts to the casting spot instead of playing at once: one in the hand or the command zone. */
export function liftsOnClick(object: GameObject, zone: string, prompt: Prompt | null): boolean {
  return !!prompt && prompt.kind === "priority" && object.canAct && (zone === "hand" || zone === "command");
}

/** The word on the confirm: a land is played, everything else is cast. */
export function liftVerb(object: GameObject): "Play" | "Cast" {
  return /\bLand\b/.test(object.typeLine) ? "Play" : "Cast";
}

export interface Spot {
  /** Centre of the card, in screen pixels, and its width. */
  x: number;
  y: number;
  w: number;
}

/**
 * The casting spot: above the middle of the hand on a wide screen, at the right above the lower band on a phone.
 * `band` is the hand's height (layout.ts handHeight) and `lower` what sits between the hand and the field on a phone.
 */
export function castingSpot(width: number, height: number, narrow: boolean, band: number, lower = 270): Spot {
  const room = height - band - (narrow ? lower : 0);
  const h = narrow ? Math.max(96, Math.min(150, room * 0.36)) : Math.max(150, Math.min(height * 0.29, 260));
  const w = h / 1.4;
  const bottom = narrow ? room - 14 : height - band - 22;
  return { x: narrow ? width - w / 2 - 16 : width / 2, y: bottom - h / 2, w };
}

/** Where a card dragged from the hand is let go: over the field (it is played), or back over the hand. */
export function dropsOnField(y: number, height: number, band: number): boolean {
  return y < height - band - 30;
}

// ---- Choices at the thing ----

const COLOUR_WORDS: Record<string, ManaColor> = { white: "W", blue: "U", black: "B", red: "R", green: "G", colorless: "C", colourless: "C" };
export const COLOUR_NAMES: Record<ManaColor, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green", C: "Colourless" };

/** The one mana colour an option names ("Add {R}", "{R}", "Red", "R"), or null. */
export function manaColourOf(label: string): ManaColor | null {
  const plain = label.trim();
  const symbols = [...plain.matchAll(/\{([WUBRGC])\}/gi)].map((match) => match[1].toUpperCase() as ManaColor);
  if (symbols.length === 1 && /^(add\s*)?\{[WUBRGC]\}\.?$/i.test(plain)) return symbols[0];
  if (/^[WUBRGC]$/i.test(plain)) return plain.toUpperCase() as ManaColor;
  const word = plain.toLowerCase().replace(/^(add\s+)?(one\s+)?/, "").replace(/\s*mana\.?$/, "").replace(/\.$/, "");
  return COLOUR_WORDS[word] ?? null;
}

/** A choice of one mana colour: every option names a colour, and one is wanted. */
export function isColourChoice(prompt: Prompt | null): boolean {
  return !!prompt && prompt.kind === "choice" && prompt.max === 1 && prompt.options.length > 1 && prompt.options.every((option) => manaColourOf(option.label) !== null);
}

/**
 * Points in an arc above an anchor, one for each option, each about `gap` pixels from the next; the whole arc is
 * moved in from the screen's edges, and turned under the anchor when there is no room above it.
 */
export function arcPoints(anchor: { x: number; y: number; h: number }, count: number, screen: { width: number; top: number }, gap = 58): { x: number; y: number }[] {
  const r = Math.max(anchor.h * 0.5 + 34, 74);
  const least = (2 * Math.asin(Math.min(1, gap / 2 / r)) * 180) / Math.PI;
  const spread = Math.max(least, Math.min(34, 150 / Math.max(1, count - 1)));
  const below = anchor.y - r < screen.top + 30;
  const points = Array.from({ length: count }, (_, at) => {
    const angle = ((below ? 90 : -90) + (at - (count - 1) / 2) * spread * (below ? -1 : 1)) * (Math.PI / 180);
    return { x: anchor.x + r * Math.cos(angle), y: anchor.y + r * Math.sin(angle) };
  });
  const lo = Math.min(...points.map((point) => point.x)) - 30;
  const hi = Math.max(...points.map((point) => point.x)) + 30;
  const shift = lo < 4 ? 4 - lo : hi > screen.width - 4 ? screen.width - 4 - hi : 0;
  return points.map((point) => ({ x: point.x + shift, y: point.y }));
}

/** Where a panel of `w` by `h` opens beside an anchor card: right of it, else left, else under; kept on the screen. */
export function besideAnchor(anchor: { x: number; y: number; w: number; h: number }, panel: { w: number; h: number }, screen: { width: number; height: number; top: number; bottom: number }): { left: number; top: number } {
  const clampTop = (top: number) => Math.max(screen.top + 6, Math.min(screen.height - screen.bottom - panel.h - 6, top));
  const right = anchor.x + anchor.w / 2 + 22;
  if (right + panel.w < screen.width - 10) return { left: right, top: clampTop(anchor.y - panel.h / 2) };
  const left = anchor.x - anchor.w / 2 - 22 - panel.w;
  if (left > 10) return { left, top: clampTop(anchor.y - panel.h / 2) };
  return { left: Math.max(10, Math.min(screen.width - panel.w - 10, anchor.x - panel.w / 2)), top: clampTop(anchor.y + anchor.h / 2 + 14) };
}

// ---- The stack's spotlight ----

export interface SpotPlan {
  card: { x: number; y: number; w: number; h: number };
  text: { left: number; top: number; width: number };
}

/**
 * The spotlight between the rows: the top of the stack at `size` percent of the screen's height (never more than a
 * third of the field), the words beside it. Of a few places along the middle of the field, the first that covers none
 * of `avoid` (its targets) wins, else the one that covers least.
 */
export function planSpot(screen: { width: number; height: number; narrow: boolean }, inset: { top: number; right: number; bottom: number; left: number }, size: number, avoid: readonly { x: number; y: number; w: number; h: number; weight?: number }[] = []): SpotPlan {
  const { width, height, narrow } = screen;
  const fieldTop = inset.top;
  const fieldH = Math.max(120, height - inset.top - inset.bottom);
  const h = Math.max(narrow ? 90 : 140, Math.min(height * size * (narrow ? 0.0075 : 0.01), fieldH * (narrow ? 0.42 : 0.62), narrow ? 150 : 300, narrow ? width * 0.36 * 1.4 : Infinity));
  const w = h / 1.4;
  const textW = narrow ? Math.max(140, width - w - 44) : Math.min(340, width * 0.26);
  const y = fieldTop + fieldH * (narrow ? 0.42 : 0.46);
  const span = w + 26 + textW;
  const lastX = width - (narrow ? 14 : 170) - span + w / 2;
  const firstX = (narrow ? 14 : 40) + w / 2;
  const xs = narrow ? [firstX] : [0.5, 0.25, 0.75, 0, 1].map((f) => firstX + (lastX - firstX) * f);
  const overlap = (a: { x: number; y: number; w: number; h: number }) =>
    avoid.reduce((sum, b) => sum + Math.max(0, Math.min(a.x + a.w, b.x + b.w / 2) - Math.max(a.x, b.x - b.w / 2)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h / 2) - Math.max(a.y, b.y - b.h / 2)) * (b.weight ?? 1), 0);
  // Along the middle of the field first; higher, then lower, when the middle covers what must stay in sight.
  const lowest = fieldTop + fieldH - h / 2 - 8;
  // Only with the player's own permanents to keep off (weighted): targets alone move it along the middle, as always.
  // On a phone the top band starts under the line that announces a response.
  const highest = fieldTop + h / 2 + (narrow ? 50 : 8);
  const ys = avoid.some((one) => one.weight !== undefined) ? [y, Math.max(highest, fieldTop + fieldH * 0.3), Math.min(lowest, fieldTop + fieldH * 0.62)] : [y];
  // On a phone the spotlight spans the width: only up or down can keep it off a card (the player's own, waiting on the
  // field), so every height from the top band to the bottom is tried.
  if (narrow && ys.length > 1) for (let at = highest; at <= lowest; at += Math.max(12, h / 6)) ys.push(at);
  let best = { x: xs[0], y };
  let least = Infinity;
  for (const at of ys)
    for (const x of xs) {
      const score = overlap({ x: x - w / 2, y: at - h / 2, w: span, h });
      if (score < least - 1) {
        least = score;
        best = { x, y: at };
      }
    }
  return { card: { x: best.x, y: best.y, w, h }, text: { left: best.x + w / 2 + 26, top: best.y - h / 2 + 4, width: textW } };
}

export type StackKind = "Spell" | "Ability" | "Trigger";

/** What a stack object is, in one word. */
export function stackKind(object: GameObject): StackKind {
  if (object.kind !== "ability") return "Spell";
  return /activated/i.test(object.typeLine) ? "Ability" : "Trigger";
}

// ---- A question about the spell in the spotlight ----

/**
 * Whether a question is about the top of the stack: it names that object, or the permanent whose ability it is
 * ("Black Market Connections" for "Black Market Connections ability"; the protocol gives an ability no link to its
 * source, so the name and controller say it).
 */
export function aboutTop(source: ObjectId | null, top: GameObject | null, sourceObject: GameObject | null): boolean {
  if (!source || !top) return false;
  if (source === top.id) return true;
  if (top.kind !== "ability" || !sourceObject || !sourceObject.name) return false;
  return sourceObject.controller === top.controller && top.name.toLowerCase().startsWith(sourceObject.name.toLowerCase());
}

// ---- The engine gone ----

/** How long the table waits, after the engine reported a failure, for any sign of life before saying the game is lost. */
export const ENGINE_LOST_MS = 12_000;

/**
 * The game lost its engine: the bridge passed on an engine failure (`engine_message`), and since then no state and
 * no question came for a while. A game that is over has nothing to lose.
 */
export function engineLost(input: { code: string | null; errorAt: number | null; newsAt: number; now: number; over: boolean; waitMs?: number }): boolean {
  const { code, errorAt, newsAt, now, over, waitMs = ENGINE_LOST_MS } = input;
  if (over || code !== "engine_message" || errorAt === null) return false;
  return newsAt <= errorAt && now - errorAt >= waitMs;
}

// ---- Taking back ----

/** The offer to take back one's own resolved spell: it is good for the turn it was made in and the seconds it lasts. */
export interface TakeBackOffer {
  name: string;
  turn: number;
  /** When it was made, in ms: the countdown runs from here. */
  key: number;
}

/** Whether the offer still stands in this state: a new turn ends it, since "the start of this turn" would mean another turn. */
export function offerStands(offer: TakeBackOffer | null, state: Pick<TableState, "turn" | "stage"> | null): offer is TakeBackOffer {
  return !!offer && !!state && state.stage === "playing" && state.turn === offer.turn;
}

/** Whole seconds left of the offer, for the countdown. */
export function secondsLeft(offer: TakeBackOffer, now: number, windowMs: number): number {
  return Math.max(0, Math.ceil((offer.key + windowMs - now) / 1000));
}

// ---- Reading what happened between two snapshots ----

const countNamed = (cards: readonly GameObject[], name: string) => cards.filter((card) => card.name === name).length;

/**
 * A stack object that went back to its controller's hand: a cast that was given up (XMage puts a spell on the stack
 * while its targets and cost are asked). That is not a resolution. Read off the hand when it is visible, else its count.
 */
export function returnedToHand(before: TableState, after: TableState, object: GameObject): boolean {
  if (object.kind === "ability") return false;
  const was = before.seats.find((seat) => seat.id === object.controller);
  const now = after.seats.find((seat) => seat.id === object.controller);
  if (!was || !now) return false;
  if (was.hand && now.hand && object.name) return countNamed(now.hand, object.name) > countNamed(was.hand, object.name);
  return now.handCount > was.handCount;
}

/** Whether an id is still something on the table: a player, or an object in any zone. */
function present(state: TableState, id: string): boolean {
  return state.seats.some((seat) => seat.id === id || [seat.battlefield, seat.graveyard, seat.exile, seat.command, seat.hand ?? []].some((zone) => zone.some((object) => object.id === id))) || state.stack.some((object) => object.id === id);
}

/**
 * A spell that will not resolve: every one of its targets was gone from the battlefield (or the game) before it left
 * the stack. It fizzles; nothing of it is worth taking back. Spells with no targets never fizzle.
 */
export function fizzled(before: TableState, object: GameObject): boolean {
  if (object.targets.length === 0) return false;
  return object.targets.every((id) => !present(before, id) || before.seats.some((seat) => seat.id === id && seat.lost));
}

export interface Announcement {
  /** Cast: a spell was put on the stack. Response: with something already under it. Trigger: a triggered ability. */
  tag: "Cast" | "Response" | "Trigger" | "Resolved";
  object: GameObject;
  seat: SeatId;
}

/**
 * New things on the stack worth a banner: every trigger, and the spells and abilities of the other players. The
 * player's own casts are not announced to them. A trigger that left the stack with no question asked of the player is
 * announced as resolved (quiet triggers are brief).
 */
export function announcements(before: TableState | null, after: TableState, you: SeatId | null, asked: boolean): Announcement[] {
  if (!before) return [];
  const was = new Set(before.stack.map((object) => object.id));
  const now = new Set(after.stack.map((object) => object.id));
  const out: Announcement[] = [];
  const added = after.stack.filter((object) => !was.has(object.id));
  for (const object of added.slice().reverse()) {
    const trigger = stackKind(object) === "Trigger";
    if (!trigger && object.controller === you) continue;
    const under = after.stack.length - 1 - after.stack.indexOf(object) > 0;
    out.push({ tag: trigger ? "Trigger" : under ? "Response" : "Cast", object, seat: object.controller });
  }
  if (!asked) for (const object of before.stack) if (!now.has(object.id) && stackKind(object) === "Trigger" && !returnedToHand(before, after, object)) out.push({ tag: "Resolved", object, seat: object.controller });
  return out;
}

/** The player's own spell or ability that was on top of the stack and has left it: what "Ask to take back" is about. */
export function ownResolved(before: TableState | null, after: TableState, you: SeatId | null): GameObject | null {
  if (!before || you === null || before.stack.length === 0) return null;
  const top = before.stack[0];
  if (top.controller !== you || after.stack.some((object) => object.id === top.id)) return null;
  // A cast given up, or a spell that fizzled: nothing resolved. (A spell countered is never the top as it goes: the
  // counter above it is.)
  if (returnedToHand(before, after, top) || fizzled(before, top)) return null;
  return top;
}

/** What just left the top of the stack, whoever's it was: the spotlight lingers on it. */
export function leftTop(before: TableState | null, after: TableState): GameObject | null {
  if (!before || before.stack.length === 0) return null;
  const top = before.stack[0];
  if (after.stack.some((object) => object.id === top.id) || returnedToHand(before, after, top)) return null;
  return top;
}

// ---- The hand ----

/** How many cards over the hand limit, or 0. */
export function overLimit(handCount: number, limit = HAND_LIMIT): number {
  return Math.max(0, handCount - limit);
}

/**
 * A pick that discards from the player's own hand (cleanup's discard to seven, a card's "discard"): every candidate is
 * in the hand, no players, and the number is fixed. Its chosen cards lift in the hand.
 */
export function isHandDiscard(prompt: Prompt | null, hand: readonly GameObject[] | null): boolean {
  if (!prompt || prompt.kind !== "pick" || prompt.purpose || !hand || prompt.seats.length > 0 || prompt.objects.length === 0) return false;
  const ids = new Set(hand.map((card) => card.id));
  return prompt.objects.every((id) => ids.has(id)) && /discard/i.test(prompt.text);
}

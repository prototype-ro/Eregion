/*
 * The opening hands, as the owner chose them in /dev/mulligan-lab (variant "A. Fan", without the commander beside):
 * the seven held up in an arc in the middle of the dimmed field, the one under the pointer rising; Keep and Mulligan
 * with honest counts from the prompt; cards for the bottom dropping out of the arc with a lit tab; the others'
 * progress in the top band; the opening-hand question (CR 103.6); then the cards fly into the hand.
 *
 * Pure: the view model from the protocol's state and prompt, and the fan's geometry from the screen's size.
 */

import type { GameObject, Prompt, Seat, SeatId, TableState } from "./protocol.ts";

export type MulliganMoment = "keep" | "bottom" | "waiting" | "reveal";

export interface OtherHand {
  id: SeatId;
  name: string;
  /** Deciding (with mulligans so far), choosing cards for the bottom, kept, or not asked yet. */
  state: "deciding" | "bottom" | "kept" | "waiting";
  mulligans: number;
  /** Cards in hand, for a kept hand. */
  count: number;
  first: boolean;
}

export interface MulliganView {
  moment: MulliganMoment;
  hand: GameObject[];
  /** Mulligans taken so far. */
  taken: number;
  /** Cards to the bottom on a keep now, and after one more mulligan; null when the prompt does not say. */
  bottom: number | null;
  nextBottom: number | null;
  /** The next mulligan does not count (the first in a game of three or more). */
  nextFree: boolean;
  /** Another mulligan still leaves a hand. */
  canMulligan: boolean;
  /** The cards wanted for the bottom (the bottom pick). */
  need: number;
  /** The card the opening-hand question is about. */
  reveal: GameObject | null;
  others: OtherHand[];
  first: { id: SeatId; name: string; you: boolean } | null;
  twoPlayers: boolean;
}

/** True when the table is in its opening hands for this player: the mulligan screen is up. */
export function inPregame(state: TableState | null): boolean {
  return !!state && state.stage === "pregame";
}

function otherOf(seat: Seat, first: SeatId | null): OtherHand {
  const pre = seat.pregame ?? null;
  return { id: seat.id, name: seat.name, state: pre ? pre.state : "waiting", mulligans: pre?.mulligans ?? 0, count: seat.handCount, first: seat.id === first };
}

/**
 * What the mulligan screen shows, or null when it is not up. The moment comes from the open prompt: a mulligan
 * question is "keep", the bottom pick is "bottom", a yes or no about a card in the hand while the game has not begun
 * is the opening-hand question; with nothing asked the player waits for the others.
 */
export function mulliganView(state: TableState | null, prompt: Prompt | null, you: SeatId | null): MulliganView | null {
  if (!state || state.stage !== "pregame" || you === null) return null;
  const mine = state.seats.find((seat) => seat.id === you);
  if (!mine) return null;
  const hand = mine.hand ?? [];
  const first = state.startingSeat ?? null;
  const starter = first ? state.seats.find((seat) => seat.id === first) : undefined;
  const base = {
    hand,
    others: state.seats.filter((seat) => seat.id !== you).map((seat) => otherOf(seat, first)),
    first: starter ? { id: starter.id, name: starter.name, you: starter.id === you } : null,
    twoPlayers: state.seats.length === 2,
    reveal: null as GameObject | null,
    need: 0,
  };
  const taken = mine.pregame?.mulligans ?? 0;
  if (prompt?.kind === "mulligan") {
    const size = prompt.handSize || hand.length || 7;
    const mulligans = prompt.mulligans ?? taken;
    const bottom = typeof prompt.bottomIfKept === "number" ? prompt.bottomIfKept : null;
    const nextFree = !!prompt.nextFree;
    const nextBottom = bottom === null ? null : nextFree ? bottom : bottom + 1;
    const ids = prompt.hand;
    const shown = ids ? ids.map((id) => hand.find((card) => card.id === id)).filter((card): card is GameObject => !!card) : hand;
    return { ...base, hand: shown.length > 0 ? shown : hand, moment: "keep", taken: mulligans, bottom, nextBottom, nextFree, canMulligan: nextBottom === null || nextBottom < size };
  }
  if (prompt?.kind === "pick" && prompt.purpose === "mulliganBottom") {
    return { ...base, moment: "bottom", taken, bottom: prompt.min, nextBottom: null, nextFree: false, canMulligan: false, need: prompt.min };
  }
  if (prompt?.kind === "yesNo") {
    const card = prompt.source ? (hand.find((one) => one.id === prompt.source) ?? null) : namedIn(prompt.text, hand);
    return { ...base, moment: "reveal", reveal: card, taken, bottom: null, nextBottom: null, nextFree: false, canMulligan: false };
  }
  // Any other question before the game (an opening-hand card to choose, say) is asked by the table as usual.
  if (prompt) return null;
  return { ...base, moment: "waiting", taken, bottom: null, nextBottom: null, nextFree: false, canMulligan: false };
}

/** The card of the hand a question names in its words ("Put Leyline of Anticipation on the battlefield?"): the longest name found. */
export function namedIn(text: string, hand: readonly GameObject[]): GameObject | null {
  const lower = text.toLowerCase();
  let best: GameObject | null = null;
  for (const card of hand) if (card.name && lower.includes(card.name.toLowerCase()) && (!best || card.name.length > best.name.length)) best = card;
  return best;
}

/** "A", "A and B", "A, B and C". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export interface MulliganWords {
  title: string;
  details: string[];
  keep?: string;
  mulligan?: string;
  confirm?: string;
}

/** The question's words for a moment, with the counts the prompt gives. Nothing is promised that the prompt did not say. */
export function mulliganWords(view: MulliganView, chosen: number): MulliganWords {
  const size = view.hand.length || 7;
  switch (view.moment) {
    case "keep": {
      const n = view.bottom;
      const details: string[] = [];
      if (n === null) details.push(`Keep these ${size}, or shuffle them away for a new hand.`);
      else details.push(n === 0 ? `Keep, and all ${size} stay in your hand.` : `Keep, then put ${n} of these ${size} on the bottom and play with ${size - n}.`);
      if (!view.canMulligan) details.push("A mulligan now would leave you no cards to play with.");
      else if (view.nextFree) details.push(`Mulligan: shuffle and draw ${size} new cards. Your first mulligan is free.`);
      else if (view.nextBottom !== null) details.push(`Mulligan: shuffle, draw ${size} new cards, and put ${view.nextBottom} on the bottom when you keep.`);
      else details.push(`Mulligan: shuffle and draw ${size} new cards.`);
      return {
        title: view.taken === 0 ? "Your opening hand" : `Mulligan ${view.taken}: ${size} new cards`,
        details,
        keep: n ? `Keep ${size}, bottom ${n}` : `Keep ${size}`,
        mulligan: view.nextFree ? "Mulligan, free" : "Mulligan",
      };
    }
    case "bottom": {
      const n = view.need;
      const left = n - chosen;
      return {
        title: `Put ${n} on the bottom of your library`,
        details: [`${left > 0 ? `Choose ${left} more.` : "Ready."} ${n > 1 ? "They go under your library in the order you choose them: the last one chosen ends at the very bottom." : `You play with ${size - n}.`}`],
        confirm: `Put ${n} on the bottom`,
      };
    }
    case "waiting": {
      const deciding = view.others.filter((other) => other.state !== "kept").map((other) => other.name);
      return {
        title: `You keep ${size}`,
        details: [deciding.length === 0 ? "Everyone has kept. The game begins." : `Waiting for ${listNames(deciding)}. You can still look at your hand.`],
      };
    }
    case "reveal":
      return {
        title: view.reveal ? `Begin the game with ${view.reveal.name} on the battlefield?` : "An opening-hand card",
        details: ["Everyone has kept. Cards that start the game on the battlefield are offered in turn order."],
      };
  }
}

/** One player's progress, in a few words. */
export function otherWords(other: OtherHand, short: boolean): string {
  switch (other.state) {
    case "kept":
      return `Kept ${other.count}`;
    case "bottom":
      return short ? "Bottom" : "Choosing the bottom";
    case "waiting":
      return "Not yet asked";
    default:
      return other.mulligans > 0 ? (short ? `Mulligan ${other.mulligans}` : `Mulligan ${other.mulligans}, deciding`) : "Deciding";
  }
}

// ---- The fan ----

export const FAN_RATIO = 88 / 63;

export interface FanBox {
  width: number;
  height: number;
  narrow: boolean;
  /** What the top and bottom bands take. */
  top: number;
  bottom: number;
}

export interface FanPose {
  /** Centre in pixels, width, turn in degrees, scale, stacking order, how dark (0 lit), how high (shadow). */
  x: number;
  y: number;
  w: number;
  rot: number;
  scale: number;
  z: number;
  dim: number;
  lift: number;
  gone: boolean;
}

export function fanBox(width: number, height: number): FanBox {
  const narrow = width < 560 || width / height < 0.9;
  return { width, height, narrow, top: narrow ? 96 : 74, bottom: narrow ? 190 : 140 };
}

const pose = (over: Partial<FanPose>): FanPose => ({ x: 0, y: 0, w: 100, rot: 0, scale: 1, z: 1, dim: 0, lift: 0.2, gone: false, ...over });

/**
 * The hand in an arc in the middle (two arcs on a phone held upright). `bottom[i]` is card i's place in the bottom
 * order, or -1; cards chosen for the bottom drop out of the arc, dim. `focus` is the card raised (pointer or keys).
 * On a phone the two rows are spaced so the lower row covers no more than the upper row's lower third, where a
 * card has no name (the lab's rows overlapped by up to two thirds).
 */
export function fanPoses(box: FanBox, count: number, bottom: readonly number[], focus: number, moment: MulliganMoment): FanPose[] {
  const L = box.narrow ? 12 : 40;
  const R = box.width - L;
  const T = box.top + (box.narrow ? 4 : 10);
  const B = box.height - box.bottom;
  const rows = box.narrow && count > 4 ? [Math.ceil(count / 2), Math.floor(count / 2)] : [count];
  const spacing = 0.42 + 0.5 * 0.55;
  // Two rows on a phone: a flatter arc, so the ends of the upper row do not sink behind the lower one.
  const arc = rows.length > 1 ? 0.22 : 0.45;
  const drop = 0.3 * arc;
  const kmax = Math.max(1, ...rows);
  const ww = ((R - L) * 0.96) / (1 + (kmax - 1) * spacing);
  // The lower row may cover the upper by a third at most (the art and the name stay clear), plus the room a card
  // chosen for the bottom drops by.
  const overlapY = rows.length > 1 ? 0.78 : 0;
  const hRows = 1 + (rows.length - 1) * overlapY + 0.16 + drop + (moment === "bottom" ? 0.14 : 0);
  const wh = (B - T) / (hRows * FAN_RATIO);
  const w = Math.max(40, Math.min(ww, wh, box.narrow ? 150 : 250));
  const h = w * FAN_RATIO;
  const cx = (L + R) / 2;
  const blockH = h * hRows;
  const top = (T + B) / 2 - blockH / 2 + h * 0.07;
  const out: FanPose[] = [];
  let index = 0;
  rows.forEach((k, r) => {
    const rowY = top + h / 2 + r * h * overlapY;
    for (let j = 0; j < k; j += 1, index += 1) {
      const t = k > 1 ? (j - (k - 1) / 2) / ((k - 1) / 2) : 0;
      let p = pose({ x: cx + (j - (k - 1) / 2) * w * spacing, y: rowY + t * t * h * drop, w, rot: t * arc * 16, z: 10 + r * 20 + j });
      const chosen = (bottom[index] ?? -1) >= 0;
      if (chosen && moment === "bottom") p = { ...p, y: p.y + h * 0.3, dim: 0.5, lift: 0.04, rot: p.rot * 0.6 };
      if (chosen && (moment === "waiting" || moment === "reveal")) p = { ...p, y: box.height + h, gone: true };
      if (index === focus && moment !== "waiting") p = { ...p, y: p.y - h * 0.14, scale: 1.1, rot: p.rot * 0.35, z: 80, lift: 0.6 };
      out.push(p);
    }
  });
  if (moment === "waiting") {
    // The kept hand steps back, still there to look at.
    const cy = top + blockH / 2;
    return out.map((p) => (p.gone ? p : { ...p, x: cx + (p.x - cx) * 0.86, y: cy + (p.y - cy) * 0.86 + p.w * 0.12, scale: p.scale * 0.86, lift: 0.08 }));
  }
  return out;
}

/** Which cards of the hand remain once the bottom ones left, closing ranks: the poses of the kept cards only. */
export function keptIndexes(count: number, bottom: readonly number[]): number[] {
  return Array.from({ length: count }, (_, i) => i).filter((i) => (bottom[i] ?? -1) < 0);
}

/*
 * What a card in play carries, worked out from the game object and nothing else, so it can be tested: the figure for
 * the tab that hangs from its lower right (power and toughness, loyalty, or defense), how that figure should be lit,
 * and the counters that hang from its lower left. The drawing is in components/play/table/textures.ts.
 */

import type { GameObject } from "./protocol.ts";

/** Plain: as printed. Raised: above what is printed. Lowered: below it. Hurt: damaged. */
export type MarkTone = "plain" | "raised" | "lowered" | "hurt";

export interface CounterMark {
  name: string;
  count: number;
  /** A +1/+1 counter, which takes the world's light. */
  plus: boolean;
}

export interface CardMarks {
  figure: { text: string; tone: MarkTone } | null;
  counters: CounterMark[];
}

type Marked = Pick<GameObject, "power" | "toughness" | "basePower" | "baseToughness" | "loyalty" | "counters" | "damage">;

/** A whole number written as text, or null for anything else ("*", "1+*", nothing). */
function whole(text: string | null | undefined): number | null {
  return typeof text === "string" && /^-?\d+$/.test(text.trim()) ? Number(text) : null;
}

/** How a value stands against what is printed: 1 above, -1 below, 0 the same, null when either is not a number. */
function against(now: string | null, printed: string | null | undefined): number | null {
  const a = whole(now);
  const b = whole(printed);
  return a === null || b === null ? null : Math.sign(a - b);
}

const PLUS = new Set(["+1/+1", "p1p1"]);
/** Counters that are the card's own figure, shown in the tab and not beside it. */
const FIGURES = ["loyalty", "defense"];

/**
 * The marks of one card. Damage comes first: the toughness shown is what is left, never below 0. Otherwise the figure
 * is read against the printed power and toughness when the protocol carries them: either one above is raised, else
 * either one below is lowered. Without them, "raised" is known only from +1/+1 counters.
 */
export function cardMarks(object: Marked): CardMarks {
  const all = Object.entries(object.counters).filter(([, count]) => count > 0);
  const named = (name: string) => all.find(([key]) => key.toLowerCase() === name);
  let figure: CardMarks["figure"] = null;
  let used: string | null = null;
  if (object.power !== null && object.toughness !== null) {
    const hurt = object.damage > 0;
    const toughness = Number(object.toughness);
    // Toughness shows what is left. A toughness that is not a plain number ("*") is shown as it is.
    const left = hurt && Number.isFinite(toughness) && object.toughness.trim() !== "" ? String(Math.max(0, toughness - object.damage)) : object.toughness;
    const sides = [against(object.power, object.basePower), against(object.toughness, object.baseToughness)].filter((side) => side !== null);
    const changed: MarkTone =
      sides.length > 0
        ? sides.some((side) => side > 0) ? "raised" : sides.some((side) => side < 0) ? "lowered" : "plain"
        : all.some(([key]) => PLUS.has(key.toLowerCase())) ? "raised" : "plain";
    figure = { text: `${object.power}/${left}`, tone: hurt ? "hurt" : changed };
  } else if (object.loyalty !== null && object.loyalty !== "") {
    figure = { text: object.loyalty, tone: "plain" };
    used = "loyalty";
  } else {
    for (const name of FIGURES) {
      const found = named(name);
      if (!found) continue;
      figure = { text: String(found[1]), tone: "plain" };
      used = name;
      break;
    }
  }
  const counters = all.filter(([key]) => key.toLowerCase() !== used).map(([name, count]) => ({ name, count, plus: PLUS.has(name.toLowerCase()) }));
  return { figure, counters };
}

/** A short text that changes exactly when the marks do. */
export function marksKey(marks: CardMarks): string {
  return `${marks.figure ? `${marks.figure.tone}:${marks.figure.text}` : ""}|${marks.counters.map((one) => `${one.name}=${one.count}`).join(",")}`;
}

/** The height of a card's tab on screen, for a card this many pixels wide: in proportion, but never too small to read. */
export function tabHeight(cardPx: number, narrow: boolean): number {
  return Math.round(Math.max(narrow ? 15 : 17, Math.min(28, cardPx * 0.215)));
}

import type { ManaColor } from "./protocol.ts";

/** A mana cost split into what must be a given colour and what any mana pays. */
export interface Cost {
  generic: number;
  colored: ManaColor[];
  /** How many {X} the cost holds. Their value is chosen before paying and added to `generic`. */
  x: number;
}

const COLORS = new Set<string>(["W", "U", "B", "R", "G", "C"]);

/** Reads "{2}{W}{B}" form. Symbols the mock does not know (hybrid, Phyrexian) count as one generic mana. */
export function parseCost(cost: string): Cost {
  const parsed: Cost = { generic: 0, colored: [], x: 0 };
  for (const match of cost.matchAll(/\{([^}]+)\}/g)) {
    const symbol = match[1].toUpperCase();
    if (symbol === "X") parsed.x += 1;
    else if (/^\d+$/.test(symbol)) parsed.generic += Number(symbol);
    else if (COLORS.has(symbol)) parsed.colored.push(symbol as ManaColor);
    else parsed.generic += 1;
  }
  return parsed;
}

/** Back to "{2}{W}{B}" form, generic first. An empty cost is "". */
export function formatCost(cost: Cost): string {
  return `${"{X}".repeat(cost.x)}${cost.generic > 0 ? `{${cost.generic}}` : ""}${cost.colored.map((color) => `{${color}}`).join("")}`;
}

export function costSize(cost: Cost): number {
  return cost.generic + cost.colored.length;
}

export function isPaid(cost: Cost): boolean {
  return costSize(cost) === 0;
}

/** Whether one mana of this colour pays any part of what is left. */
export function helpsPay(cost: Cost, color: ManaColor): boolean {
  return cost.generic > 0 || cost.colored.includes(color);
}

/**
 * Spends one mana on the cost: a matching coloured symbol first, generic otherwise.
 * Returns the cost that is left and whether the mana was used (unused mana stays in the pool).
 */
export function payOne(cost: Cost, color: ManaColor): { cost: Cost; used: boolean } {
  const at = cost.colored.indexOf(color);
  if (at >= 0) return { cost: { ...cost, colored: cost.colored.filter((_, index) => index !== at) }, used: true };
  if (cost.generic > 0) return { cost: { ...cost, generic: cost.generic - 1 }, used: true };
  return { cost, used: false };
}

/** Whether this much mana can pay the whole cost: each coloured symbol needs its colour, the rest pays generic. */
export function canPay(cost: Cost, available: ManaColor[]): boolean {
  const left = [...available];
  for (const color of cost.colored) {
    const at = left.indexOf(color);
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return left.length >= cost.generic;
}

/** The largest X this mana allows, or -1 when even X = 0 cannot be paid. */
export function maxX(cost: Cost, available: ManaColor[]): number {
  if (cost.x === 0 || !canPay(cost, available)) return -1;
  return Math.floor((available.length - costSize(cost)) / cost.x);
}

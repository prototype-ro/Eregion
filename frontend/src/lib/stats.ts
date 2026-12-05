import { ROLE_ORDER, UNCATEGORIZED } from "./roles.ts";
import type { DeckCardLine, DeckStats } from "./types";

/**
 * Client-side twin of the backend StatsCalculator, so the builder can show live stats
 * while a draft is being edited. The backend stays the source of truth for saved versions.
 */
export const CURVE_BUCKETS = 7;

const COUNTED = new Set(["commander", "main"]);
const TYPE_ORDER = ["Planeswalker", "Creature", "Instant", "Sorcery", "Artifact", "Enchantment", "Land", "Battle", "Other"];

export function isCounted(board: string): boolean {
  return COUNTED.has(board);
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export function computeStats(lines: DeckCardLine[]): DeckStats {
  let total = 0;
  let lands = 0;
  let owned = 0;
  let nonLand = 0;
  let manaValueSum = 0;
  let price = 0;
  const curve = new Array<number>(CURVE_BUCKETS).fill(0);
  const counts = new Map<string, number>();
  const roleCounts = new Map<string, number>();
  // A card's separate entries share the copies the player owns: per card, how many the deck holds and how many are owned.
  const perCard = new Map<string, { quantity: number; owned: number }>();

  for (const line of lines) {
    if (!isCounted(line.board)) continue;
    total += line.quantity;
    price += (line.priceUsd ?? 0) * line.quantity;
    if (/^Basic /.test(line.typeLine ?? "")) {
      owned += line.quantity;
    } else {
      const card = perCard.get(line.cardId) ?? { quantity: 0, owned: 0 };
      perCard.set(line.cardId, { quantity: card.quantity + line.quantity, owned: Math.max(card.owned, line.owned) });
    }
    counts.set(line.primaryType, (counts.get(line.primaryType) ?? 0) + line.quantity);

    if (line.primaryType === "Land") {
      lands += line.quantity;
    } else {
      const role = line.role ?? UNCATEGORIZED;
      roleCounts.set(role, (roleCounts.get(role) ?? 0) + line.quantity);
      nonLand += line.quantity;
      manaValueSum += line.manaValue * line.quantity;
      curve[Math.min(Math.floor(line.manaValue), CURVE_BUCKETS - 1)] += line.quantity;
    }
  }

  for (const card of perCard.values()) owned += Math.min(card.quantity, card.owned);

  const types: Record<string, number> = {};
  for (const type of TYPE_ORDER) {
    const count = counts.get(type);
    if (count) types[type] = count;
  }
  for (const [type, count] of counts) {
    if (!(type in types) && count) types[type] = count;
  }

  // Roles in the order they are shown: by priority, any others the server knows, then the cards with no known role.
  const roles: Record<string, number> = {};
  for (const role of [...ROLE_ORDER, ...[...roleCounts.keys()].filter((role) => !ROLE_ORDER.includes(role) && role !== UNCATEGORIZED), UNCATEGORIZED]) {
    const count = roleCounts.get(role);
    if (count) roles[role] = count;
  }

  return {
    totalCards: total,
    averageManaValue: nonLand === 0 ? 0 : round2(manaValueSum / nonLand),
    curve,
    types,
    lands,
    owned,
    missing: total - owned,
    totalPriceUsd: round2(price),
    roles,
  };
}

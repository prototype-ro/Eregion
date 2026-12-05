import type { DeckCardLine } from "./types";

/**
 * Basic lands are never something a player has to buy or track: every player has a pile of them. Counting them
 * against the collection made a mono-red deck "need" thirty Mountains.
 */
export function isBasicLand(typeLine: string | null | undefined): boolean {
  return /^Basic\b/.test(typeLine ?? "");
}

/** How many copies of a deck line the player owns, with basic lands always fully owned. */
export function ownedCopies(line: { cardId: string; typeLine: string; quantity: number }, collection: Map<string, number>): number {
  const owned = collection.get(line.cardId) ?? 0;
  return isBasicLand(line.typeLine) ? Math.max(owned, line.quantity) : owned;
}

export interface Need {
  name: string;
  copies: number;
  each: number | null;
}

/**
 * What the deck needs that the collection does not have: the commander and main board, basic lands never counted.
 * A card's separate entries share the copies the player owns.
 */
export function shoppingList(lines: DeckCardLine[]): Need[] {
  const perCard = new Map<string, { name: string; quantity: number; owned: number; each: number | null }>();
  for (const line of lines) {
    if (line.board !== "commander" && line.board !== "main") continue;
    const card = perCard.get(line.cardId);
    perCard.set(
      line.cardId,
      card
        ? { ...card, quantity: card.quantity + line.quantity, owned: Math.max(card.owned, line.owned) }
        : { name: line.name, quantity: line.quantity, owned: line.owned, each: line.priceUsd },
    );
  }
  const needs = new Map<string, Need>();
  for (const card of perCard.values()) {
    const missing = card.quantity - card.owned;
    if (missing <= 0) continue;
    const known = needs.get(card.name);
    if (known) known.copies += missing;
    else needs.set(card.name, { name: card.name, copies: missing, each: card.each });
  }
  return [...needs.values()].sort((a, b) => (b.each ?? 0) * b.copies - (a.each ?? 0) * a.copies);
}

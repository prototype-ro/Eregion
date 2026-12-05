/**
 * A deck can hold the same card as separate entries, each with art of its own: Nazgûl #1 with one art, Nazgûl #2 with
 * another. An entry is a card, a board and an entry number (the server's "copy"); copies with the same art stay one
 * entry with a quantity. Lines saved before entries existed have no number and are entry 1.
 */

/** The entry number of a line: 1 unless it is one of the card's further entries. */
export function entryOf(line: { copy?: number | null }): number {
  return line.copy && line.copy > 1 ? line.copy : 1;
}

/** "Nazgûl #2" for a further entry, the plain name for the first. */
export function entryName(name: string, copy: number | null | undefined): string {
  const number = entryOf({ copy });
  return number > 1 ? `${name} #${number}` : name;
}

/** The number a new entry of this card gets: one past the highest the deck holds, on any board. */
export function nextEntry(lines: Array<{ cardId: string; copy?: number | null }>, cardId: string): number {
  let highest = 0;
  for (const line of lines) if (line.cardId === cardId) highest = Math.max(highest, entryOf(line));
  return highest + 1;
}

/** The cards that have more than one entry in the deck, so only they show which entry each line is. */
export function splitCards(lines: Array<{ cardId: string; copy?: number | null }>): Set<string> {
  const entries = new Map<string, Set<number>>();
  for (const line of lines) entries.set(line.cardId, (entries.get(line.cardId) ?? new Set()).add(entryOf(line)));
  return new Set([...entries].filter(([, numbers]) => numbers.size > 1).map(([cardId]) => cardId));
}

/**
 * The key of an entry's proxy thread. The first entry's key is the card id, as it was before cards had entries,
 * so threads and selections made then still match.
 */
export function proxyKey(cardId: string, copy?: number | null): string {
  const number = entryOf({ copy });
  return number > 1 ? `${cardId}#${number}` : cardId;
}

/** The card and the entry number a proxy key stands for. */
export function parseProxyKey(key: string): { cardId: string; copy: number } {
  const at = key.lastIndexOf("#");
  if (at === -1) return { cardId: key, copy: 1 };
  const copy = Number(key.slice(at + 1));
  return Number.isInteger(copy) && copy > 1 ? { cardId: key.slice(0, at), copy } : { cardId: key, copy: 1 };
}

/** The query that tells the server which entry's thread a proxy request is for; nothing for the first entry. */
export function copyQuery(copy: number): string {
  return copy > 1 ? `?copy=${copy}` : "";
}

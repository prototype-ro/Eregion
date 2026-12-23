/*
 * A long choice (a creature type, a card name, a land type): hundreds of options the engine lists in its own order.
 * The ones the player's own cards carry come first, in a short group; the whole list follows, searchable.
 *
 * The bridge may suggest options from the chooser's whole deck; those are shown as they come. Without that, only what
 * the table can see counts: the player's hand, battlefield, command zone, graveyard and exile. The library is hidden
 * from everyone, so a type only in the library is then found by searching.
 */

import type { GameObject, Seat } from "./protocol.ts";

/** From this many options on, a choice is searched rather than read through. */
export const LONG_CHOICE = 16;

export interface ChoiceOption {
  key: string;
  label: string;
}

/** The subtypes on a type line: what follows its dash ("Legendary Creature — Human Warrior" gives "Human Warrior"). */
export function subtypesOf(typeLine: string): string {
  const at = typeLine.search(/\s[\u2014\u2013-]\s/);
  return at < 0 ? "" : typeLine.slice(at + 3).trim();
}

const norm = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** XMage writes whose cards carry a type after it: "Cat (me)", "Goblin (opponent)". The word, and that mark. */
export function markOf(label: string): { word: string; mark: string | null } {
  const found = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(label);
  return found ? { word: norm(found[1]), mark: norm(found[2]) } : { word: norm(label), mark: null };
}

/** A label without the engine's mark of whose it is, for the player's own group, where that is said by the heading. */
export const plainLabel = (label: string): string => label.replace(/\s*\((me)\)\s*$/i, "");

/** The player's own visible cards, a card with two faces counted once. */
function ownCards(seat: Seat): GameObject[] {
  return [...(seat.hand ?? []), ...seat.battlefield, ...seat.command, ...seat.graveyard, ...seat.exile].filter((object) => object.owner === seat.id || object.controller === seat.id);
}

export interface SplitChoice {
  /** The options the player's own cards carry, the most common first. */
  yours: ChoiceOption[];
  /** What the group is called: types or cards. */
  label: string;
}

/**
 * Which options the player's own cards carry: as a subtype ("Human" on a Human Warrior, "Time Lord" on a Time Lord
 * Doctor) or as a name. Counted per card, so the type most of the player's cards share is first.
 */
export function splitChoice(options: readonly ChoiceOption[], seat: Seat | null | undefined, text = "", suggested: readonly string[] = []): SplitChoice {
  const byType = /type/i.test(text) || !/name/i.test(text);
  const label = byType ? "Your types" : "Your cards";
  if (suggested.length > 0) {
    const byKey = new Map(options.map((option) => [option.key, option]));
    return { yours: suggested.flatMap((key) => byKey.get(key) ?? []), label: "In your deck" };
  }
  if (!seat) return { yours: [], label };
  const cards = ownCards(seat);
  const subtypes = cards.map((object) => ` ${norm(subtypesOf(object.typeLine))} `);
  const names = new Set(cards.map((object) => norm(object.name)).filter(Boolean));
  const counted: { option: ChoiceOption; count: number; at: number }[] = [];
  options.forEach((option, at) => {
    const { word, mark } = markOf(option.label);
    if (!word) return;
    let count = subtypes.reduce((sum, line) => sum + (line.includes(` ${word} `) ? 1 : 0), 0);
    if (count === 0 && names.has(word)) count = 1;
    // The engine marks the types it found among the player's own cards ("Cat (me)"): it counts the hand and the public
    // zones, not the library.
    if (mark === "me") count += 1;
    if (count > 0) counted.push({ option, count, at });
  });
  counted.sort((a, b) => b.count - a.count || a.at - b.at);
  return { yours: counted.map((one) => one.option), label };
}

/** The options whose words contain the search, the ones that start with it first. Empty search: all of them. */
export function searchOptions(options: readonly ChoiceOption[], query: string): ChoiceOption[] {
  const q = norm(query);
  if (!q) return [...options];
  const starts: ChoiceOption[] = [];
  const within: ChoiceOption[] = [];
  for (const option of options) {
    const word = norm(option.label);
    if (word.startsWith(q)) starts.push(option);
    else if (word.includes(q)) within.push(option);
  }
  return [...starts, ...within];
}

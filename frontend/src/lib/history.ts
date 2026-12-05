import type { Board, CardAppearance, Timeline } from "./types";

export interface HistoryEvent {
  version: number;
  branch: string;
  /** What changed in this version compared with the version it grew from. */
  changes: string[];
}

export interface CardHistory {
  /** Newest first. */
  events: HistoryEvent[];
  /** The card's appearances in each version that has it. */
  byVersion: Map<number, CardAppearance[]>;
  versionsWith: number;
  versionsTotal: number;
  firstAdded: number | null;
}

const BOARD_NAMES: Record<Board, string> = { commander: "the commander slot", main: "the mainboard", maybe: "the maybeboard", considering: "considering", tokens: "the tokens" };
const board = (name: Board) => BOARD_NAMES[name];
const copies = (n: number) => `${n} ${n === 1 ? "copy" : "copies"}`;

/** An appearance's place: its board, and its entry number for a card's further entries ("main|2"). */
const placeOf = (a: CardAppearance) => (a.copy && a.copy > 1 ? `${a.board}|${a.copy}` : a.board);
/** "the mainboard", or "the mainboard as #2" for a further entry. */
const where = (place: string) => {
  const [name, copy] = place.split("|");
  return `${board(name as Board)}${copy ? ` as #${copy}` : ""}`;
};
/** Changes to a further entry say which entry: "#2: 1 copy to 2 copies". */
const prefix = (place: string) => (place.includes("|") ? `#${place.split("|")[1]}: ` : "");

/** Describes what happened to a card between two versions, from its appearances in each. Empty when nothing changed. */
export function describeChange(before: CardAppearance[], after: CardAppearance[]): string[] {
  const was = new Map(before.map((a) => [placeOf(a), a]));
  const now = new Map(after.map((a) => [placeOf(a), a]));
  const places = [...new Set([...was.keys(), ...now.keys()])];

  const gone = places.filter((p) => was.has(p) && !now.has(p));
  const came = places.filter((p) => !was.has(p) && now.has(p));
  const changes: string[] = [];

  // A card that left one board and arrived on another with the same count was moved.
  if (gone.length === 1 && came.length === 1 && was.get(gone[0])!.quantity === now.get(came[0])!.quantity) {
    changes.push(`moved from ${where(gone[0])} to ${where(came[0])}`);
  } else {
    came.forEach((p) => changes.push(`added to ${where(p)}${now.get(p)!.quantity > 1 ? `, ${copies(now.get(p)!.quantity)}` : ""}`));
    gone.forEach((p) => changes.push(`removed from ${where(p)}`));
  }
  for (const p of places) {
    const a = was.get(p);
    const c = now.get(p);
    if (!a || !c) continue;
    if (a.quantity !== c.quantity) changes.push(`${prefix(p)}${copies(a.quantity)} to ${copies(c.quantity)}`);
    if (a.printing !== c.printing) changes.push(`${prefix(p)}printing ${a.printing.toUpperCase()} to ${c.printing.toUpperCase()}`);
    const tagsA = a.tags.map((t) => t.toLowerCase()).sort().join("|");
    const tagsC = c.tags.map((t) => t.toLowerCase()).sort().join("|");
    if (tagsA !== tagsC) changes.push(`${prefix(p)}tags changed`);
  }
  return changes;
}

/**
 * Turns a card's appearances into the story of that card: what changed in each version compared with
 * the version it grew from, which versions have it, and when it first arrived.
 */
export function buildHistory(timeline: Timeline, appearances: CardAppearance[]): CardHistory {
  const byVersion = new Map<number, CardAppearance[]>();
  for (const appearance of appearances) {
    byVersion.set(appearance.versionNumber, [...(byVersion.get(appearance.versionNumber) ?? []), appearance]);
  }

  const events: HistoryEvent[] = [];
  let total = 0;
  for (const branch of timeline.branches) {
    for (const version of branch.versions) {
      total += 1;
      const before = version.parentVersion === null ? [] : (byVersion.get(version.parentVersion) ?? []);
      const changes = describeChange(before, byVersion.get(version.versionNumber) ?? []);
      if (changes.length > 0) events.push({ version: version.versionNumber, branch: branch.name, changes });
    }
  }
  events.sort((a, b) => b.version - a.version);

  const withCard = [...byVersion.keys()].sort((a, b) => a - b);
  return { events, byVersion, versionsWith: withCard.length, versionsTotal: total, firstAdded: withCard[0] ?? null };
}

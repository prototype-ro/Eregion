/*
 * An in-browser stand-in for the "Table look" part of docs/play/lobby-api.md: one player's sleeves and playmats, the
 * account defaults and the choice per deck. Pure, like lobbyFake.ts: a database value goes in, a new one comes out.
 * lib/play/looks.ts wraps it in localStorage and does the image work, which needs a browser.
 */
import type { Look, LookChoice, LookKind, LookLibrary } from "./looks.ts";
import { FakeError } from "./lobbyFake.ts";
import { samplePlaymat, sampleSleeve } from "./sampleLooks.ts";

export interface LooksDb {
  looks: Look[];
  defaultSleeveId: string | null;
  defaultPlaymatId: string | null;
  /** The choice per deck. A missing deck, or a null in it, follows the account default. */
  decks: Record<string, LookChoice>;
  /** Counts up, so ids are never reused. */
  next: number;
}

/** At most this many looks per player, both kinds together (lobby-api.md, "Table look, as built"). */
export const LOOK_LIMIT = 40;
/** The largest file the server takes. */
export const LOOK_FILE_MAX = 10 * 1024 * 1024;
export const LABEL_MAX = 40;

/** The shape each kind is shown in, as width over height. */
export const LOOK_SHAPE: Record<LookKind, number> = { sleeve: 5 / 7, playmat: 12 / 7 };

/**
 * Whether a picture is far from the shape its kind is shown in (more than 15% off), so a good part of it will be cut
 * away. The server does not enforce shapes: this is for a warning, never a refusal.
 */
export function farFromShape(kind: LookKind, width: number, height: number): boolean {
  if (!(width > 0) || !(height > 0)) return false;
  const off = width / height / LOOK_SHAPE[kind];
  return off > 1.15 || off < 1 / 1.15;
}

/** A deck's own choice: what GET /api/decks/{deckId}/look answers. */
export function deckLookOf(db: LooksDb, deckId: string): LookChoice {
  return db.decks[deckId] ?? { sleeveId: null, playmatId: null };
}

export function defaultsOf(db: LooksDb): LookChoice {
  return { sleeveId: db.defaultSleeveId, playmatId: db.defaultPlaymatId };
}

const SAMPLE_NAMES = ["Ember rings", "Tide bars", "Gilded lattice"];
const SAMPLE_MATS = ["Violet ridges", "Green tide", "Forge tiles"];

/** A new player's library: a few samples, so there is something to pick before the first upload. */
export function seedLooks(now: Date = new Date(0)): LooksDb {
  const createdAt = now.toISOString();
  const looks: Look[] = [
    ...SAMPLE_NAMES.map((label, n): Look => ({ id: `look-${n + 1}`, kind: "sleeve", label, image: sampleSleeve(n), width: 250, height: 350, createdAt })),
    ...SAMPLE_MATS.map((label, n): Look => ({ id: `look-${n + 4}`, kind: "playmat", label, image: samplePlaymat(n), width: 1200, height: 700, createdAt })),
  ];
  return { looks, defaultSleeveId: null, defaultPlaymatId: null, decks: {}, next: 7 };
}

export function libraryOf(db: LooksDb): LookLibrary {
  return { looks: db.looks, defaultSleeveId: db.defaultSleeveId, defaultPlaymatId: db.defaultPlaymatId };
}

/** Deck first, then the account default, then nothing. Ids that no longer name an image of the right kind count as nothing. */
export function resolveLook(library: LookLibrary, deck: Partial<LookChoice> | null | undefined): { sleeve: Look | null; playmat: Look | null } {
  const find = (kind: LookKind, id: string | null | undefined) => (id ? (library.looks.find((look) => look.id === id && look.kind === kind) ?? null) : null);
  return {
    sleeve: find("sleeve", deck?.sleeveId) ?? find("sleeve", library.defaultSleeveId),
    playmat: find("playmat", deck?.playmatId) ?? find("playmat", library.defaultPlaymatId),
  };
}

/** The image addresses a seat shows for a deck (or for no deck: the defaults). */
export function resolvedUrls(db: LooksDb, deckId: string | null): { sleeve: string | null; playmat: string | null } {
  const found = resolveLook(libraryOf(db), deckId ? db.decks[deckId] : null);
  return { sleeve: found.sleeve?.image ?? null, playmat: found.playmat?.image ?? null };
}

export function addLook(db: LooksDb, kind: LookKind, label: string, picture: string | { image: string; width: number; height: number }, now: Date): { db: LooksDb; look: Look } {
  const { image, width, height } = typeof picture === "string" ? { image: picture, width: 0, height: 0 } : picture;
  if (kind !== "sleeve" && kind !== "playmat") throw new FakeError(400, "An image is a sleeve or a playmat.");
  const name = (label ?? "").trim();
  if (name.length < 1 || name.length > LABEL_MAX) throw new FakeError(400, `Give the image a name of 1 to ${LABEL_MAX} characters.`);
  if (!image) throw new FakeError(400, "Choose an image file.");
  if (db.looks.length >= LOOK_LIMIT) throw new FakeError(409, `You can keep ${LOOK_LIMIT} sleeves and playmats. Remove one first.`);
  const look: Look = { id: `look-${db.next}`, kind, label: name, image, width, height, createdAt: now.toISOString() };
  return { db: { ...db, looks: [...db.looks, look], next: db.next + 1 }, look };
}

/** Removing an image makes every deck and default that used it fall back. */
export function removeLook(db: LooksDb, id: string): LooksDb {
  if (!db.looks.some((look) => look.id === id)) throw new FakeError(404, "That image is not in your library.");
  const decks: Record<string, LookChoice> = {};
  for (const [deckId, choice] of Object.entries(db.decks)) decks[deckId] = { sleeveId: choice.sleeveId === id ? null : choice.sleeveId, playmatId: choice.playmatId === id ? null : choice.playmatId };
  return {
    ...db,
    looks: db.looks.filter((look) => look.id !== id),
    defaultSleeveId: db.defaultSleeveId === id ? null : db.defaultSleeveId,
    defaultPlaymatId: db.defaultPlaymatId === id ? null : db.defaultPlaymatId,
    decks,
  };
}

function checked(db: LooksDb, kind: LookKind, id: string | null): string | null {
  if (id === null) return null;
  if (!db.looks.some((look) => look.id === id && look.kind === kind)) throw new FakeError(400, kind === "sleeve" ? "That is not one of your sleeves." : "That is not one of your playmats.");
  return id;
}

/** A key left out means no change; null clears. */
export function setDefaults(db: LooksDb, body: Partial<LookChoice>): LooksDb {
  return {
    ...db,
    defaultSleeveId: body.sleeveId === undefined ? db.defaultSleeveId : checked(db, "sleeve", body.sleeveId),
    defaultPlaymatId: body.playmatId === undefined ? db.defaultPlaymatId : checked(db, "playmat", body.playmatId),
  };
}

export function setDeckLook(db: LooksDb, deckId: string, body: Partial<LookChoice>): LooksDb {
  if (!deckId) throw new FakeError(404, "No such deck.");
  const current = db.decks[deckId] ?? { sleeveId: null, playmatId: null };
  const next: LookChoice = {
    sleeveId: body.sleeveId === undefined ? current.sleeveId : checked(db, "sleeve", body.sleeveId),
    playmatId: body.playmatId === undefined ? current.playmatId : checked(db, "playmat", body.playmatId),
  };
  return { ...db, decks: { ...db.decks, [deckId]: next } };
}

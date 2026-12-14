/*
 * Table look: a player's own sleeves (card backs, 5:7) and playmats (12:7 landscape). Types and calls for the last
 * section of docs/play/lobby-api.md. As with the lobby, one switch picks between the real API and an in-browser fake
 * (lib/play/looksFake.ts), and screens only ever hold a LooksClient.
 */
import { api, ApiError } from "@/lib/api";
import { prepareArt } from "@/lib/artUpload";
import { fakeUser } from "./fakeUser";
import { bumpFor, FakeError, type FakeDb } from "./lobbyFake";
import * as fake from "./looksFake";

export type LookKind = "sleeve" | "playmat";

export interface Look {
  id: string;
  kind: LookKind;
  label: string;
  /** Image address: site-relative on the real API. */
  image: string;
  /** The picture's own size in pixels. The server does not enforce a shape. */
  width: number;
  height: number;
  createdAt: string;
}

/** What GET /api/play/looks answers (lobby-api.md, "Table look, as built"). */
export interface LookLibrary {
  looks: Look[];
  defaultSleeveId: string | null;
  defaultPlaymatId: string | null;
}

/** One sleeve and one playmat by id. In a request a key left out means no change, and null clears. */
export interface LookChoice {
  sleeveId: string | null;
  playmatId: string | null;
}

export interface LooksClient {
  mock: boolean;
  list(): Promise<LookLibrary>;
  /** The deck's own choice; a null in it follows the account default. */
  getDeckLook(deckId: string): Promise<LookChoice>;
  /** The new look when the server names it, else null: the caller lists again either way. */
  upload(kind: LookKind, label: string, file: File): Promise<Look | null>;
  remove(id: string): Promise<void>;
  /** Both answer with the choice as it now stands. A field left out is unchanged, null clears. */
  setDefaults(body: Partial<LookChoice>): Promise<LookChoice>;
  setDeckLook(deckId: string, body: Partial<LookChoice>): Promise<LookChoice>;
}

export { farFromShape, LOOK_FILE_MAX, LOOK_LIMIT, resolveLook } from "./looksFake";

export function looksClient(mock: boolean): LooksClient {
  return mock ? fakeClient : realClient;
}

/** A refusal in words a player can act on. */
export function lookErrorText(err: unknown): string {
  if (!(err instanceof ApiError)) return "That did not go through. Try again.";
  if (err.status === 401) return "Sign in to keep sleeves and playmats.";
  if (err.status === 413) return "That image is too large. The limit is 10 MB a file, and 100 MB for all your art together.";
  if (err.status === 415) return "That file type is not supported. Use a PNG, JPEG or WebP image.";
  if (err.status === 429) return "Too many uploads in a short time. Wait a minute, then try again.";
  return err.message || "That did not go through. Try again.";
}

// ---- The real API ----

const BASE = "/api/play/looks";

const deckPath = (deckId: string) => `/api/decks/${encodeURIComponent(deckId)}/look`;
const isLook = (value: unknown): value is Look => typeof value === "object" && value !== null && typeof (value as Look).id === "string" && typeof (value as Look).image === "string";

/** Large pictures go through the same WebP step as custom card art; what is still over the server's limit is refused here, in words. */
async function sendable(file: File): Promise<File> {
  const ready = await prepareArt(file);
  if (ready.size > fake.LOOK_FILE_MAX) throw new ApiError(413, "That image is over 10 MB even after shrinking. Try a smaller file.");
  return ready;
}

const realClient: LooksClient = {
  mock: false,
  list: () => api<LookLibrary>(BASE),
  getDeckLook: (deckId) => api<LookChoice>(deckPath(deckId)),
  async upload(kind, label, file) {
    const form = new FormData();
    form.append("kind", kind);
    form.append("label", label);
    form.append("file", await sendable(file));
    const made = await api<unknown>(BASE, { method: "POST", body: form });
    return isLook(made) ? made : null;
  },
  async remove(id) {
    await api<unknown>(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  setDefaults: (body) => api<LookChoice>(`${BASE}/defaults`, { method: "PUT", body }),
  setDeckLook: (deckId, body) => api<LookChoice>(deckPath(deckId), { method: "PUT", body }),
};

// ---- The fake, kept in localStorage per made-up player ----

const KEY = "eregion-play-fake-looks-v2:";
const LOBBIES_KEY = "eregion-play-fake-lobbies";
const memory = new Map<string, fake.LooksDb>();

/** A fake player's stored look database, or null when they never opened one. Read by the fake lobby for every seat. */
export function storedLooks(userId: string): fake.LooksDb | null {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY + userId) ?? "null") as fake.LooksDb | null;
    if (stored && Array.isArray(stored.looks)) {
      memory.set(userId, stored);
      return stored;
    }
  } catch {
    // Storage blocked: what this tab remembers.
  }
  return memory.get(userId) ?? null;
}

function save(userId: string, db: fake.LooksDb): void {
  memory.set(userId, db);
  try {
    localStorage.setItem(KEY + userId, JSON.stringify(db));
  } catch {
    throw new ApiError(413, "The practice library is full in this browser. Remove an image first.");
  }
}

const mine = () => storedLooks(fakeUser().id) ?? fake.seedLooks(new Date());

/** As on the real backend, a look change shows in every lobby the player sits in: their versions move, so pollers see it. */
function bumpLobbies(userId: string): void {
  try {
    const stored = JSON.parse(localStorage.getItem(LOBBIES_KEY) ?? "null") as FakeDb | null;
    if (!stored || typeof stored.lobbies !== "object") return;
    const next = bumpFor(stored, userId, new Date());
    if (next !== stored) localStorage.setItem(LOBBIES_KEY, JSON.stringify(next));
  } catch {
    // No shared storage: the lobby in this tab is read again by whoever opened the panel.
  }
}

async function change(work: (db: fake.LooksDb) => fake.LooksDb): Promise<fake.LooksDb> {
  try {
    const user = fakeUser().id;
    const next = work(mine());
    save(user, next);
    bumpLobbies(user);
    return next;
  } catch (err) {
    if (err instanceof FakeError) throw new ApiError(err.status, err.message);
    throw err;
  }
}

const MAX_SIDE: Record<LookKind, [number, number]> = { sleeve: [500, 700], playmat: [1200, 700] };

/** The file as a small data: address, so it fits the browser's storage. Proportions are kept: the table crops, never stretches. */
async function shrunk(kind: LookKind, file: File): Promise<{ image: string; width: number; height: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ApiError(415, "That file type is not supported. Use a PNG, JPEG or WebP image.");
  }
  try {
    const [maxW, maxH] = MAX_SIDE[kind];
    // Enough pixels to cover the shape it is shown in, and no more.
    const scale = Math.min(1, Math.max(maxW / bitmap.width, maxH / bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new ApiError(0, "This browser cannot read the image.");
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const webp = canvas.toDataURL("image/webp", 0.82);
    // The size on record is the picture's own, as the server would measure it, not the shrunk copy's.
    return { image: webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.82), width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

const fakeClient: LooksClient = {
  mock: true,
  list: async () => fake.libraryOf(mine()),
  getDeckLook: async (deckId) => fake.deckLookOf(mine(), deckId),
  async upload(kind, label, file) {
    if (file.size > fake.LOOK_FILE_MAX) throw new ApiError(413, "That image is over 10 MB. Try a smaller file.");
    const picture = await shrunk(kind, file);
    let made: Look | null = null;
    await change((db) => {
      const added = fake.addLook(db, kind, label, picture, new Date());
      made = added.look;
      return added.db;
    });
    return made;
  },
  async remove(id) {
    await change((db) => fake.removeLook(db, id));
  },
  setDefaults: async (body) => fake.defaultsOf(await change((db) => fake.setDefaults(db, body))),
  setDeckLook: async (deckId, body) => fake.deckLookOf(await change((db) => fake.setDeckLook(db, deckId, body)), deckId),
};

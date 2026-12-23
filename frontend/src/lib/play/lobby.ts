/*
 * The lobby side of Eregion Play: types and calls for docs/play/lobby-api.md (owned by play-backend).
 *
 * One switch picks between the real API and an in-browser fake (lib/play/lobbyFake.ts): the real calls are the
 * default, and the fake answers when the page address carries ?mock=1 or NEXT_PUBLIC_PLAY_LOBBY_MOCK=1 is set.
 * Screens only ever hold a LobbyClient, so they do not know which one they talk to.
 */
import { api, ApiError } from "@/lib/api";
import { getMe } from "@/lib/me";
import type { DeckSummary } from "@/lib/types";
import { fakeUser } from "./fakeUser";
import * as fake from "./lobbyFake";
import { storedLooks } from "./looks";
import { resolvedUrls } from "./looksFake";
import type { RuleLevel } from "./ruleLevel";

// ---- Types, exactly as the document ----

export interface Lobby {
  /** Invite code, 8 chars, unguessable; the link is /play/l/{code}. */
  code: string;
  name: string;
  format: "commander" | "freeform";
  /** 2 to 8, chosen by the host. */
  maxSeats: number;
  status: "open" | "started" | "closed";
  hostUserId: string;
  createdAt: string;
  startedAt: string | null;
  /** Increases on every change; lets the poller skip re-rendering. */
  version: number;
  /** One per joined player, in seat order. */
  seats: LobbySeat[];
  /** Set on start; opaque to the backend. */
  game: { engine: string; room: string } | null;
  /** Set when the game ended: the winners' seat numbers (none = a draw). The lobby is closed by then. */
  result: { winners: number[]; finishedAt: string } | null;
  /**
   * How far players may act by hand at the table (manual mode): strict (the rules engine only), relaxed (allowed, the
   * players whose things an action touches are asked) or free. Absent from an older API, which plays strict.
   */
  ruleLevel?: RuleLevel;
}

export { DEFAULT_RULE_LEVEL, RULE_LEVELS, ruleLevelOf, type RuleLevel } from "./ruleLevel";

export interface LobbySeat {
  /** 0-based. */
  seat: number;
  userId: string;
  displayName: string;
  deckId: string | null;
  deckName: string | null;
  commanders: { name: string; imageArtCrop: string | null }[];
  ready: boolean;
  you: boolean;
  /** Card back, 5:7 image address, resolved for the chosen deck; null = Eregion's own back. */
  sleeve: string | null;
  /** Playmat, 12:7 landscape image address; null = the plain table. */
  playmat: string | null;
  /** Null while the seat has no deck; else whether the deck can be played at this table as it is saved now. */
  deckPlayable: boolean | null;
  /** Why not; empty when it can. Worked out on every read of an open lobby, so it can change while `version` stays. */
  deckProblems: DeckProblem[];
}

/**
 * One reason a seat's deck cannot be played at this table. The words come from the copy file (lobbyCopy.ts).
 * Any format: gone, trashed, unsaved, empty. Commander: size (count cards, limit needed), no_commander,
 * too_many_commanders (count, limit), commander_pair, not_a_commander, copies, copies_limited, color_identity, banned,
 * not_legal. For the codes about named cards, count is how many there are and cards names the first few (at most 4).
 */
export interface DeckProblem {
  code: string;
  count: number | null;
  limit: number | null;
  cards: string[];
}

export interface DeckExport {
  seat: number;
  deckId: string;
  deckName: string;
  /** Image address, 5:7; from the deck, else the player's default, else null. */
  sleeve: string | null;
  /** Image address, 12:7 landscape; same fallback. */
  playmat: string | null;
  cards: {
    name: string;
    /** Real printing's set, also when custom art is used. */
    setCode: string;
    collectorNumber: string;
    quantity: number;
    board: "commander" | "main";
    image: { normal: string; artCrop: string | null; back: string | null; custom: boolean };
  }[];
}

export type LobbyFormat = Lobby["format"];
export const MIN_SEATS = 2;
export const MAX_SEATS = 8;
export const POLL_MS = 2000;

// ---- What the screens use ----

/** A deck the player can bring to a seat: what the picker shows. */
export interface LobbyDeck {
  id: string;
  name: string;
  commanderName: string | null;
  artUrls: string[];
}

export interface LobbyClient {
  /** True when this is the in-browser fake. */
  mock: boolean;
  /** The signed-in player, or null when nobody is signed in. */
  me(): Promise<{ id: string; displayName: string } | null>;
  /** The player's own decks, for the seat's deck picker. */
  myDecks(): Promise<LobbyDeck[]>;
  create(body: { name: string; format: LobbyFormat; maxSeats: number }): Promise<Lobby>;
  /** The caller's open and started lobbies, so a reload finds a game in progress. */
  mine(): Promise<Lobby[]>;
  get(code: string): Promise<Lobby>;
  join(code: string): Promise<Lobby>;
  leave(code: string): Promise<void>;
  setSeat(code: string, body: { deckId?: string; ready?: boolean }): Promise<Lobby>;
  kick(code: string, userId: string): Promise<Lobby>;
  /** Host only, open lobbies only: the table's rule level for actions by hand. */
  setRules(code: string, ruleLevel: RuleLevel): Promise<Lobby>;
  start(code: string, body: { engine: string; room: string }): Promise<Lobby>;
  decks(code: string): Promise<DeckExport[]>;
  /** Fake only: someone else sits down, picks a deck and readies. A development aid, not a feature. */
  addSimulatedGuest?(code: string): Promise<Lobby>;
}

export { lobbyPath, parseInvite } from "./lobbyInvite";

/** Whether the fake is asked for: by the address (?mock=1) or by the build (NEXT_PUBLIC_PLAY_LOBBY_MOCK=1). */
export function isLobbyMock(search: { get(name: string): string | null } | null | undefined): boolean {
  if (process.env.NEXT_PUBLIC_PLAY_LOBBY_MOCK === "1") return true;
  return search?.get("mock") === "1";
}

export { startBody } from "./engines";
export { winnerNames } from "./lobbyFake";

export function lobbyClient(mock: boolean): LobbyClient {
  return mock ? fakeClient : realClient;
}

// ---- The real API ----

const BASE = "/api/play/lobbies";
const at = (code: string, rest = "") => `${BASE}/${encodeURIComponent(code)}${rest}`;

// Every POST and PUT answers with the updated lobby (lobby-api.md, "Behaviour as built"). Codes are case-sensitive
// and are sent exactly as given.

const realClient: LobbyClient = {
  mock: false,
  async me() {
    const user = await getMe();
    return user ? { id: user.id, displayName: user.displayName } : null;
  },
  async myDecks() {
    const decks = await api<DeckSummary[]>("/api/decks");
    return decks.filter((deck) => !deck.archived).map((deck) => ({ id: deck.id, name: deck.name, commanderName: deck.commanderName, artUrls: deck.artUrls ?? [] }));
  },
  create: (body) => api<Lobby>(BASE, { method: "POST", body }),
  mine: () => api<Lobby[]>(BASE),
  get: (code) => api<Lobby>(at(code)),
  join: (code) => api<Lobby>(at(code, "/join"), { method: "POST" }),
  async leave(code) {
    await api<unknown>(at(code, "/leave"), { method: "POST" });
  },
  setSeat: (code, body) => api<Lobby>(at(code, "/seat"), { method: "PUT", body }),
  kick: (code, userId) => api<Lobby>(at(code, "/kick"), { method: "POST", body: { userId } }),
  setRules: (code, ruleLevel) => api<Lobby>(at(code, "/rules"), { method: "PUT", body: { ruleLevel } }),
  start: (code, body) => api<Lobby>(at(code, "/start"), { method: "POST", body }),
  decks: (code) => api<DeckExport[]>(at(code, "/decks")),
};

// ---- The fake, kept in localStorage so two tabs share a lobby ----

const DB_KEY = "eregion-play-fake-lobbies";
let memoryDb: fake.FakeDb = fake.EMPTY_DB;

function readDb(): fake.FakeDb {
  try {
    const stored = JSON.parse(localStorage.getItem(DB_KEY) ?? "null") as fake.FakeDb | null;
    if (stored && typeof stored.lobbies === "object") memoryDb = stored;
  } catch {
    // Storage blocked: the lobby lives in this tab only.
  }
  const fresh = fake.expire(memoryDb, new Date());
  if (fresh !== memoryDb) writeDb(fresh);
  return memoryDb;
}

function writeDb(db: fake.FakeDb): void {
  memoryDb = db;
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
  } catch {
    // Kept in memory.
  }
}

/** A fake player who opened the Table look panel shows what they chose there; anyone else keeps what the seat holds. */
const lookOf: fake.LookOf = (seat) => {
  const looks = storedLooks(seat.userId);
  return looks ? resolvedUrls(looks, seat.deckId) : null;
};

/** Runs one fake call: reads the shared database, applies the change, saves it, and reports refusals as the API would. */
async function run<T>(work: (db: fake.FakeDb, user: fake.FakeUser) => { db?: fake.FakeDb; value: T }): Promise<T> {
  try {
    const { db, value } = work(readDb(), fakeUser());
    if (db && db !== memoryDb) writeDb(db);
    return value;
  } catch (err) {
    if (err instanceof fake.FakeError) throw new ApiError(err.status, err.message);
    throw err;
  }
}

const change = (work: (db: fake.FakeDb, user: fake.FakeUser) => { db: fake.FakeDb; lobby: fake.StoredLobby }) =>
  run((db, user) => {
    const result = work(db, user);
    return { db: result.db, value: fake.viewLobby(result.lobby, user.id, lookOf) };
  });

const fakeClient: LobbyClient = {
  mock: true,
  me: async () => fakeUser(),
  myDecks: async () => fake.FAKE_DECKS.map((deck) => ({ id: deck.id, name: deck.name, commanderName: deck.commanders[0]?.name ?? null, artUrls: deck.commanders.flatMap((c) => (c.imageArtCrop ? [c.imageArtCrop] : [])) })),
  create: (body) => change((db, user) => fake.createLobby(db, user, body, new Date())),
  mine: () => run((db, user) => ({ value: fake.myLobbies(db, user.id).map((lobby) => fake.viewLobby(lobby, user.id, lookOf)) })),
  get: (code) => run((db, user) => ({ value: fake.viewLobby(fake.getLobby(db, code), user.id, lookOf) })),
  join: (code) => change((db, user) => fake.joinLobby(db, user, code, new Date())),
  async leave(code) {
    await change((db, user) => fake.leaveLobby(db, user.id, code, new Date()));
  },
  setSeat: (code, body) => change((db, user) => fake.setSeat(db, user.id, code, body, fake.FAKE_DECKS, new Date())),
  kick: (code, userId) => change((db, user) => fake.kickSeat(db, user.id, code, userId, new Date())),
  setRules: (code, ruleLevel) => change((db, user) => fake.setRules(db, user.id, code, ruleLevel, new Date())),
  start: (code, body) => change((db, user) => fake.startLobby(db, user.id, code, body, new Date())),
  decks: (code) => run((db, user) => ({ value: fake.lobbyDecks(db, user.id, code, fake.FAKE_DECKS, lookOf) })),
  addSimulatedGuest: (code) =>
    run((db, user) => {
      const result = fake.addSimulatedGuest(db, code, fake.FAKE_DECKS, new Date());
      return { db: result.db, value: fake.viewLobby(result.lobby, user.id, lookOf) };
    }),
};

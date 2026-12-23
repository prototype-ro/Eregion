/*
 * An in-browser stand-in for docs/play/lobby-api.md, for building the lobby screens before the backend exists.
 * Everything here is pure: a database value goes in, a new one comes out, and nothing touches storage, the clock or
 * the network. lib/play/lobby.ts wraps it in localStorage so two tabs share a lobby. The rules are the document's.
 */
import type { DeckExport, DeckProblem, Lobby, LobbySeat } from "./lobby.ts";
import { deckProblemText, unplayableSeats } from "./lobbyCopy.ts";
import { SAMPLE_LOOK_COUNT, samplePlaymat, sampleSleeve } from "./sampleLooks.ts";

export type StoredSeat = Omit<LobbySeat, "you">;
export interface StoredLobby extends Omit<Lobby, "seats"> {
  seats: StoredSeat[];
  /** When it last changed, for the 12 hour rule. */
  updatedAt: string;
  /** Players the host removed: they cannot sit down again. */
  kicked?: string[];
}
export interface FakeDb {
  lobbies: Record<string, StoredLobby>;
}
export interface FakeUser {
  id: string;
  displayName: string;
}
export interface FakeDeck {
  id: string;
  name: string;
  commanders: { name: string; imageArtCrop: string | null }[];
  cards: DeckExport["cards"];
  /** What a Commander table finds wrong with it. The fake's decks are not counted card by card: this stands in for the check. */
  problems?: DeckProblem[];
}

/** Why this deck cannot be played in this format. Freeform takes any deck. */
export function fakeProblems(format: string, deck: FakeDeck): DeckProblem[] {
  return format === "commander" ? (deck.problems ?? []) : [];
}

const reasons = (seat: Pick<StoredSeat, "deckProblems">) => seat.deckProblems.map(deckProblemText).join(" ");

/** A refusal, with the HTTP status the real API would answer. */
export class FakeError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const EMPTY_DB: FakeDb = { lobbies: {} };
export const STALE_MS = 12 * 60 * 60 * 1000;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function newCode(random: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < 8; i += 1) code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  return code;
}

/** A seat's look kept somewhere else (the player's own library). Null leaves what the seat holds. */
export type LookOf = (seat: StoredSeat) => { sleeve: string | null; playmat: string | null } | null;

/** The lobby as one player sees it: the stored lobby plus `you` on their own seat, and each seat's look resolved. */
export function viewLobby(lobby: StoredLobby, userId: string, lookOf?: LookOf): Lobby {
  const { updatedAt: _updatedAt, kicked: _kicked, seats, ...rest } = lobby;
  void _updatedAt;
  void _kicked;
  return { ...rest, result: rest.result ?? null, seats: seats.map((seat) => ({
      ...seat,
      sleeve: seat.sleeve ?? null,
      playmat: seat.playmat ?? null,
      // Seats stored before the lobby checked decks carry neither field.
      deckPlayable: seat.deckPlayable ?? (seat.deckId ? true : null),
      deckProblems: seat.deckProblems ?? [],
      ...lookOf?.(seat),
      you: seat.userId === userId,
    })),
  };
}

function need(db: FakeDb, code: string): StoredLobby {
  const lobby = db.lobbies[code];
  if (!lobby) throw new FakeError(404, "No lobby has that code.");
  return lobby;
}

function put(db: FakeDb, lobby: StoredLobby, now: Date): { db: FakeDb; lobby: StoredLobby } {
  const next = { ...lobby, version: lobby.version + 1, updatedAt: now.toISOString() };
  return { db: { lobbies: { ...db.lobbies, [next.code]: next } }, lobby: next };
}

function seatOf(lobby: StoredLobby, userId: string): StoredSeat | undefined {
  return lobby.seats.find((seat) => seat.userId === userId);
}

/** Open lobbies nobody changed for 12 hours are closed. */
export function expire(db: FakeDb, now: Date): FakeDb {
  let changed = false;
  const lobbies: Record<string, StoredLobby> = {};
  for (const [code, lobby] of Object.entries(db.lobbies)) {
    if (lobby.status === "open" && now.getTime() - Date.parse(lobby.updatedAt) > STALE_MS) {
      lobbies[code] = { ...lobby, status: "closed", version: lobby.version + 1, updatedAt: now.toISOString() };
      changed = true;
    } else {
      lobbies[code] = lobby;
    }
  }
  return changed ? { lobbies } : db;
}

export function createLobby(
  db: FakeDb,
  user: FakeUser,
  body: { name: string; format: string; maxSeats: number },
  now: Date,
  code: string = newCode(),
): { db: FakeDb; lobby: StoredLobby } {
  const name = (body.name ?? "").trim();
  if (name.length < 1 || name.length > 60) throw new FakeError(400, "Give the lobby a name of 1 to 60 characters.");
  if (body.format !== "commander" && body.format !== "freeform") throw new FakeError(400, "Format must be commander or freeform.");
  if (!Number.isInteger(body.maxSeats) || body.maxSeats < 2 || body.maxSeats > 8) throw new FakeError(400, "A lobby has 2 to 8 seats.");
  const lobby: StoredLobby = {
    code,
    name,
    format: body.format,
    maxSeats: body.maxSeats,
    status: "open",
    hostUserId: user.id,
    createdAt: now.toISOString(),
    startedAt: null,
    version: 0,
    seats: [{ seat: 0, userId: user.id, displayName: user.displayName, deckId: null, deckName: null, commanders: [], ready: false, sleeve: null, playmat: null, deckPlayable: null, deckProblems: [] }],
    game: null,
    result: null,
    ruleLevel: "relaxed",
    updatedAt: now.toISOString(),
  };
  return put(db, lobby, now);
}

/** The host sets the table's rule level for actions by hand, while the lobby is open (PUT /lobbies/{code}/rules). */
export function setRules(db: FakeDb, userId: string, code: string, ruleLevel: string, now: Date): { db: FakeDb; lobby: StoredLobby } {
  const lobby = need(db, code);
  if (ruleLevel !== "strict" && ruleLevel !== "relaxed" && ruleLevel !== "free") throw new FakeError(400, "ruleLevel must be strict, relaxed or free");
  if (lobby.hostUserId !== userId) throw new FakeError(403, "Only the host can change the rules.");
  if (lobby.status !== "open") throw new FakeError(409, "This lobby is no longer open.");
  if (lobby.ruleLevel === ruleLevel) return { db, lobby };
  return put(db, { ...lobby, ruleLevel }, now);
}

/**
 * What the bridge reports when a game ends (POST /bridge/lobbies/{code}/finished): the lobby closes and keeps the
 * result. Winners are seat numbers; none is a draw. The same result again changes nothing, a different one is refused.
 */
export function finishLobby(db: FakeDb, code: string, winners: number[], now: Date): { db: FakeDb; lobby: StoredLobby } {
  const lobby = need(db, code);
  if (lobby.result) {
    if (JSON.stringify(lobby.result.winners) === JSON.stringify(winners)) return { db, lobby };
    throw new FakeError(409, "This game already has a different result.");
  }
  if (lobby.status !== "started") throw new FakeError(409, "This game has not started.");
  return put(db, { ...lobby, status: "closed", result: { winners: [...winners], finishedAt: now.toISOString() } }, now);
}

/** The names of a finished game's winners, by seat number. Empty for a draw (or no result yet). */
export function winnerNames(lobby: { result: Lobby["result"]; seats: { seat: number; displayName: string }[] }): string[] {
  return (lobby.result?.winners ?? []).map((number) => lobby.seats.find((seat) => seat.seat === number)?.displayName ?? `Seat ${number + 1}`);
}

/** A player changed their look: every open or started lobby they sit in gets a new version, so pollers pick it up. */
export function bumpFor(db: FakeDb, userId: string, now: Date): FakeDb {
  let next = db;
  for (const lobby of Object.values(db.lobbies)) if (lobby.status !== "closed" && seatOf(lobby, userId)) next = put(next, lobby, now).db;
  return next;
}

/** The caller's open and started lobbies, newest first, so a reload finds a game in progress. */
export function myLobbies(db: FakeDb, userId: string): StoredLobby[] {
  return Object.values(db.lobbies)
    .filter((lobby) => lobby.status !== "closed" && seatOf(lobby, userId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getLobby(db: FakeDb, code: string): StoredLobby {
  return need(db, code);
}

export function joinLobby(db: FakeDb, user: FakeUser, code: string, now: Date): { db: FakeDb; lobby: StoredLobby } {
  const lobby = need(db, code);
  if (seatOf(lobby, user.id)) return { db, lobby };
  if (lobby.status === "started") throw new FakeError(409, "This game has already started.");
  if (lobby.status === "closed") throw new FakeError(409, "This lobby is closed.");
  if (lobby.kicked?.includes(user.id)) throw new FakeError(403, "The host removed you from this lobby.");
  if (lobby.seats.length >= lobby.maxSeats) throw new FakeError(409, "This lobby is full.");
  // The lowest free seat number, so a seat someone left is taken again.
  let seat = 0;
  while (lobby.seats.some((taken) => taken.seat === seat)) seat += 1;
  const seats = [...lobby.seats, { seat, userId: user.id, displayName: user.displayName, deckId: null, deckName: null, commanders: [], ready: false, sleeve: null, playmat: null, deckPlayable: null, deckProblems: [] }].sort(
    (a, b) => a.seat - b.seat,
  );
  return put(db, { ...lobby, seats }, now);
}

export function leaveLobby(db: FakeDb, userId: string, code: string, now: Date): { db: FakeDb; lobby: StoredLobby } {
  const lobby = need(db, code);
  if (!seatOf(lobby, userId) || lobby.status === "closed") return { db, lobby };
  // The host leaving an open lobby closes it for everyone. After the start, whoever leaves only gives up the seat.
  if (lobby.hostUserId === userId && lobby.status === "open") return put(db, { ...lobby, status: "closed" }, now);
  return put(db, { ...lobby, seats: lobby.seats.filter((seat) => seat.userId !== userId) }, now);
}

export function setSeat(
  db: FakeDb,
  userId: string,
  code: string,
  body: { deckId?: string; ready?: boolean },
  ownDecks: FakeDeck[],
  now: Date,
): { db: FakeDb; lobby: StoredLobby } {
  const lobby = need(db, code);
  const mine = seatOf(lobby, userId);
  if (!mine) throw new FakeError(403, "You are not seated in this lobby.");
  if (lobby.status !== "open") throw new FakeError(409, "This lobby is no longer open.");
  let next: StoredSeat = mine;
  // A missing or null deck means no change: a deck can be replaced, never cleared.
  if (body.deckId !== undefined && body.deckId !== null && body.deckId !== mine.deckId) {
    const deck = ownDecks.find((candidate) => candidate.id === body.deckId);
    if (!deck) throw new FakeError(403, "That deck is not yours.");
    // A deck that breaks the format's rules may be chosen: the seat then says why it cannot be played.
    const problems = fakeProblems(lobby.format, deck);
    // A different deck clears ready: the table agreed to the old one.
    next = { ...next, deckId: deck.id, deckName: deck.name, commanders: deck.commanders, ready: false, deckPlayable: problems.length === 0, deckProblems: problems };
  }
  if (body.ready !== undefined) {
    if (body.ready && !next.deckId) throw new FakeError(400, "Pick a deck before you ready up.");
    if (body.ready && !mine.ready && next.deckPlayable === false) throw new FakeError(400, `This deck cannot be played at this table. ${reasons(next)}`);
    next = { ...next, ready: body.ready };
  }
  if (next === mine) return { db, lobby };
  return put(db, { ...lobby, seats: lobby.seats.map((seat) => (seat.userId === userId ? next : seat)) }, now);
}

export function kickSeat(db: FakeDb, userId: string, code: string, target: string, now: Date): { db: FakeDb; lobby: StoredLobby } {
  const lobby = need(db, code);
  if (lobby.hostUserId !== userId) throw new FakeError(403, "Only the host can remove a player.");
  if (lobby.status !== "open") throw new FakeError(409, "This lobby is no longer open.");
  if (target === userId) throw new FakeError(400, "The host cannot remove themselves. Leave instead.");
  if (!seatOf(lobby, target)) throw new FakeError(404, "That player is not seated here.");
  return put(db, { ...lobby, seats: lobby.seats.filter((seat) => seat.userId !== target), kicked: [...(lobby.kicked ?? []), target] }, now);
}

export function startLobby(db: FakeDb, userId: string, code: string, body: { engine: string; room: string }, now: Date): { db: FakeDb; lobby: StoredLobby } {
  const lobby = need(db, code);
  if (lobby.hostUserId !== userId) throw new FakeError(403, "Only the host can start the game.");
  if (lobby.status !== "open") throw new FakeError(409, "This lobby is no longer open.");
  if (lobby.seats.length < 2) throw new FakeError(409, "A game needs at least two players.");
  // A deck that cannot be played is named before anyone is waited for.
  const bad = unplayableSeats(lobby.seats);
  if (bad.length > 0) throw new FakeError(409, bad.map((seat) => `${seat.displayName}'s deck cannot be played at this table. ${reasons(seat)}`).join(" "));
  if (lobby.seats.some((seat) => !seat.ready || !seat.deckId)) throw new FakeError(409, "Everyone has to be ready first.");
  if (!body.engine || !body.room) throw new FakeError(400, "A game needs an engine and a room.");
  return put(db, { ...lobby, status: "started", startedAt: now.toISOString(), game: { engine: body.engine, room: body.room } }, now);
}

export function lobbyDecks(db: FakeDb, userId: string, code: string, allDecks: FakeDeck[], lookOf?: LookOf): DeckExport[] {
  const lobby = need(db, code);
  if (lobby.status !== "started") throw new FakeError(409, "Decks are handed out once the game has started.");
  const own = seatOf(lobby, userId);
  if (!own) throw new FakeError(403, "Only seated players get the decks.");
  // Only the caller's own seat, as the server answers: nobody is handed another player's deck list.
  return [own].map((seat) => {
    const deck = allDecks.find((candidate) => candidate.id === seat.deckId);
    return { seat: seat.seat, deckId: seat.deckId ?? "", deckName: seat.deckName ?? "", sleeve: seat.sleeve ?? null, playmat: seat.playmat ?? null, ...lookOf?.(seat), cards: deck?.cards ?? [] };
  });
}

const GUEST_NAMES = ["Celebrimbor", "Narvi", "Galadriel", "Annatar", "Elrond", "Gil-galad", "Durin"];

/** Development only: someone else sits down, picks a deck and readies, so one person can try a full lobby. */
export function addSimulatedGuest(db: FakeDb, code: string, decks: FakeDeck[], now: Date, random: () => number = Math.random): { db: FakeDb; lobby: StoredLobby } {
  const lobby = need(db, code);
  const taken = new Set(lobby.seats.map((seat) => seat.displayName));
  const name = GUEST_NAMES.find((candidate) => !taken.has(candidate)) ?? `Guest ${lobby.seats.length + 1}`;
  const guest: FakeUser = { id: `guest-${name.toLowerCase()}-${Math.floor(random() * 1e6)}`, displayName: name };
  const joined = joinLobby(db, guest, code, now);
  // A guest brings a deck the table can play, or could never say ready.
  const playable = decks.filter((candidate) => fakeProblems(lobby.format, candidate).length === 0);
  const deck = playable[Math.floor(random() * playable.length)];
  const seated = setSeat(joined.db, guest.id, code, { deckId: deck.id }, decks, now);
  const ready = setSeat(seated.db, guest.id, code, { ready: true }, decks, now);
  // Guests bring varied looks, and some bring none, so every case is on screen.
  const pick = Math.floor(random() * SAMPLE_LOOK_COUNT);
  const order = ready.lobby.seats.length;
  const look = { sleeve: order % 4 === 0 ? null : sampleSleeve(pick + order), playmat: order % 3 === 0 ? null : samplePlaymat(pick + order * 3) };
  const lobbyWithLook = { ...ready.lobby, seats: ready.lobby.seats.map((seat) => (seat.userId === guest.id ? { ...seat, ...look } : seat)) };
  return { db: { lobbies: { ...ready.db.lobbies, [code]: lobbyWithLook } }, lobby: lobbyWithLook };
}

// ---- Built-in decks for the fake: enough to fill a seat with a name and a commander's art. ----

function scry(path: string, kind: "art_crop" | "normal"): string {
  return `https://cards.scryfall.io/${kind}/front/${path}`;
}

function fakeDeck(id: string, name: string, commander: string, setCode: string, collectorNumber: string, path: string, problems?: DeckProblem[]): FakeDeck {
  return {
    id,
    name,
    problems,
    commanders: [{ name: commander, imageArtCrop: scry(path, "art_crop") }],
    cards: [
      {
        name: commander,
        setCode,
        collectorNumber,
        quantity: 1,
        board: "commander",
        image: { normal: scry(path, "normal"), artCrop: scry(path, "art_crop"), back: null, custom: false },
      },
    ],
  };
}

export const FAKE_DECKS: FakeDeck[] = [
  fakeDeck("fake-niv", "Firemind's Research", "Niv-Mizzet, Parun", "otc", "235", "8/6/86c5c337-d25f-4c3e-9762-09ed0c2d36d7.jpg?1783911897"),
  fakeDeck("fake-atraxa", "Four Voices", "Atraxa, Praetors' Voice", "2xm", "190", "d/0/d0d33d52-3d28-4635-b985-51e126289259.jpg?1783930136"),
  fakeDeck("fake-krenko", "Mob Rule", "Krenko, Mob Boss", "fdn", "204", "8/2/824b2d73-2151-4e5e-9f05-8f63e2bdcaa9.jpg?1783909065"),
  fakeDeck("fake-meren", "Clan Nel Toth", "Meren of Clan Nel Toth", "tdc", "297", "5/0/508b1442-bf2c-4ad6-9bcf-bd894e081ab6.jpg?1783907026"),
  fakeDeck("fake-talrand", "Sky Summons", "Talrand, Sky Summoner", "otc", "116", "1/b/1be3ed47-072e-481a-b3d9-dc232ac4b24f.jpg?1783911937"),
  fakeDeck("fake-kaalia", "The Vast Accord", "Kaalia of the Vast", "mh3", "290", "e/7/e71c8c39-3fbb-4a42-9cf6-b3224f5a56fc.jpg?1783911211"),
  // Two decks a Commander table cannot play, so the lobby's refusal can be seen without a backend.
  fakeDeck("fake-kaalia-uncut", "The Vast Accord, uncut", "Kaalia of the Vast", "mh3", "290", "e/7/e71c8c39-3fbb-4a42-9cf6-b3224f5a56fc.jpg?1783911211", [
    { code: "size", count: 129, limit: 100, cards: [] },
  ]),
  fakeDeck("fake-talrand-splash", "Sky Summons, splashed", "Talrand, Sky Summoner", "otc", "116", "1/b/1be3ed47-072e-481a-b3d9-dc232ac4b24f.jpg?1783911937", [
    { code: "color_identity", count: 6, limit: null, cards: ["Cultivate", "Dark Ritual", "Lightning Bolt", "Swords to Plowshares"] },
    { code: "banned", count: 1, limit: null, cards: ["Mana Crypt"] },
  ]),
];

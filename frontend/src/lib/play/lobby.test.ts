import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addSimulatedGuest,
  createLobby,
  EMPTY_DB,
  expire,
  FAKE_DECKS,
  FakeError,
  joinLobby,
  kickSeat,
  leaveLobby,
  lobbyDecks,
  myLobbies,
  newCode,
  setRules,
  setSeat,
  STALE_MS,
  startLobby,
  viewLobby,
  type FakeDb,
} from "./lobbyFake.ts";
import { startBody } from "./engines.ts";
import { finishLobby, winnerNames } from "./lobbyFake.ts";
import { deckBlockText, deckProblemText, lobbyErrorText, RULES_COPY } from "./lobbyCopy.ts";
import { DEFAULT_RULE_LEVEL, RULE_LEVELS, ruleLevelOf } from "./ruleLevel.ts";
import { lobbyPath, parseInvite } from "./lobbyInvite.ts";

const NOW = new Date("2026-12-14T12:00:00Z");
const host = { id: "u-host", displayName: "Host" };
const ann = { id: "u-ann", displayName: "Ann" };
const bob = { id: "u-bob", displayName: "Bob" };
const CODE = "ABCD2345";

function open(maxSeats = 4): FakeDb {
  return createLobby(EMPTY_DB, host, { name: "Friday table", format: "commander", maxSeats }, NOW, CODE).db;
}

function refused(status: number, work: () => unknown) {
  assert.throws(work, (err: unknown) => err instanceof FakeError && err.status === status);
}

test("the creator becomes host and takes seat 0", () => {
  const { lobby } = createLobby(EMPTY_DB, host, { name: "  Friday table ", format: "commander", maxSeats: 4 }, NOW, CODE);
  assert.equal(lobby.name, "Friday table");
  assert.equal(lobby.hostUserId, host.id);
  assert.equal(lobby.status, "open");
  assert.deepEqual(lobby.seats.map((seat) => [seat.seat, seat.userId, seat.ready]), [[0, host.id, false]]);
  assert.equal(lobby.game, null);
});

test("a lobby has 2 to 8 seats, a name and a known format", () => {
  refused(400, () => createLobby(EMPTY_DB, host, { name: "x", format: "commander", maxSeats: 1 }, NOW));
  refused(400, () => createLobby(EMPTY_DB, host, { name: "x", format: "commander", maxSeats: 9 }, NOW));
  refused(400, () => createLobby(EMPTY_DB, host, { name: " ", format: "commander", maxSeats: 4 }, NOW));
  refused(400, () => createLobby(EMPTY_DB, host, { name: "x", format: "draft", maxSeats: 4 }, NOW));
});

test("codes are 8 characters and differ", () => {
  const codes = new Set(Array.from({ length: 50 }, () => newCode()));
  assert.equal(codes.size, 50);
  for (const code of codes) assert.match(code, /^[A-Z2-9]{8}$/);
});

test("the version goes up on every change and stays put when nothing changed", () => {
  let db = open();
  const v0 = db.lobbies[CODE].version;
  db = joinLobby(db, ann, CODE, NOW).db;
  const v1 = db.lobbies[CODE].version;
  assert.ok(v1 > v0);
  // Joining twice changes nothing.
  assert.equal(joinLobby(db, ann, CODE, NOW).db, db);
  db = setSeat(db, ann.id, CODE, { deckId: FAKE_DECKS[0].id }, FAKE_DECKS, NOW).db;
  assert.ok(db.lobbies[CODE].version > v1);
  assert.equal(setSeat(db, ann.id, CODE, {}, FAKE_DECKS, NOW).db, db);
});

test("joining is refused with 409 when full, started or closed, and 404 for an unknown code", () => {
  let db = open(2);
  db = joinLobby(db, ann, CODE, NOW).db;
  refused(409, () => joinLobby(db, bob, CODE, NOW));
  refused(404, () => joinLobby(db, bob, "NOPE2222", NOW));
  const closed = leaveLobby(open(), host.id, CODE, NOW).db;
  refused(409, () => joinLobby(closed, bob, CODE, NOW));
});

test("each player sees you on their own seat only", () => {
  const db = joinLobby(open(), ann, CODE, NOW).db;
  assert.deepEqual(viewLobby(db.lobbies[CODE], ann.id).seats.map((seat) => seat.you), [false, true]);
  assert.deepEqual(viewLobby(db.lobbies[CODE], "stranger").seats.map((seat) => seat.you), [false, false]);
  assert.equal("updatedAt" in viewLobby(db.lobbies[CODE], ann.id), false);
});

test("a deck must be the caller's, and a different deck clears ready", () => {
  let db = joinLobby(open(), ann, CODE, NOW).db;
  refused(403, () => setSeat(db, ann.id, CODE, { deckId: "someone-elses" }, FAKE_DECKS, NOW));
  refused(400, () => setSeat(db, ann.id, CODE, { ready: true }, FAKE_DECKS, NOW));
  db = setSeat(db, ann.id, CODE, { deckId: FAKE_DECKS[0].id, ready: true }, FAKE_DECKS, NOW).db;
  let seat = db.lobbies[CODE].seats[1];
  assert.equal(seat.ready, true);
  assert.equal(seat.deckName, FAKE_DECKS[0].name);
  assert.equal(seat.commanders[0].name, FAKE_DECKS[0].commanders[0].name);
  db = setSeat(db, ann.id, CODE, { deckId: FAKE_DECKS[1].id }, FAKE_DECKS, NOW).db;
  seat = db.lobbies[CODE].seats[1];
  assert.equal(seat.ready, false);
  // The same deck again keeps ready.
  db = setSeat(db, ann.id, CODE, { ready: true }, FAKE_DECKS, NOW).db;
  db = setSeat(db, ann.id, CODE, { deckId: FAKE_DECKS[1].id }, FAKE_DECKS, NOW).db;
  assert.equal(db.lobbies[CODE].seats[1].ready, true);
  refused(403, () => setSeat(db, bob.id, CODE, { ready: true }, FAKE_DECKS, NOW));
});

test("a guest leaving frees the seat; the host leaving closes the lobby", () => {
  let db = joinLobby(joinLobby(open(), ann, CODE, NOW).db, bob, CODE, NOW).db;
  db = leaveLobby(db, ann.id, CODE, NOW).db;
  assert.deepEqual(db.lobbies[CODE].seats.map((seat) => seat.userId), [host.id, bob.id]);
  assert.equal(db.lobbies[CODE].status, "open");
  // The freed seat number is taken by the next player to join.
  db = joinLobby(db, ann, CODE, NOW).db;
  assert.deepEqual(db.lobbies[CODE].seats.map((seat) => [seat.seat, seat.userId]), [[0, host.id], [1, ann.id], [2, bob.id]]);
  db = leaveLobby(db, host.id, CODE, NOW).db;
  assert.equal(db.lobbies[CODE].status, "closed");
  assert.deepEqual(myLobbies(db, bob.id), []);
});

test("only the host kicks, and not themselves", () => {
  let db = joinLobby(joinLobby(open(), ann, CODE, NOW).db, bob, CODE, NOW).db;
  refused(403, () => kickSeat(db, ann.id, CODE, bob.id, NOW));
  refused(400, () => kickSeat(db, host.id, CODE, host.id, NOW));
  refused(404, () => kickSeat(db, host.id, CODE, "nobody", NOW));
  db = kickSeat(db, host.id, CODE, ann.id, NOW).db;
  assert.deepEqual(db.lobbies[CODE].seats.map((seat) => seat.userId), [host.id, bob.id]);
  // As built: a removed player cannot sit down again, and the list of removed players is not part of the lobby shown.
  refused(403, () => joinLobby(db, ann, CODE, NOW));
  assert.equal("kicked" in viewLobby(db.lobbies[CODE], host.id), false);
});

test("as built: a started game stays in the player's list, and leaving it only gives up the seat", () => {
  let db = joinLobby(open(), ann, CODE, NOW).db;
  for (const user of [host, ann]) db = setSeat(db, user.id, CODE, { deckId: FAKE_DECKS[0].id, ready: true }, FAKE_DECKS, NOW).db;
  assert.equal(db.lobbies[CODE].seats.every((seat) => seat.ready), true, "ready sent with a new deck wins over the reset");
  db = startLobby(db, host.id, CODE, { engine: "mock", room: "r1" }, NOW).db;
  assert.equal(myLobbies(db, ann.id).length, 1);
  db = leaveLobby(db, host.id, CODE, NOW).db;
  assert.equal(db.lobbies[CODE].status, "started");
  assert.deepEqual(db.lobbies[CODE].seats.map((seat) => seat.userId), [ann.id]);
  assert.deepEqual(myLobbies(db, host.id), []);
});

test("start is host only and needs two or more seats, all ready", () => {
  let db = open();
  db = setSeat(db, host.id, CODE, { deckId: FAKE_DECKS[0].id, ready: true }, FAKE_DECKS, NOW).db;
  const game = { engine: "mock", room: "room1" };
  refused(409, () => startLobby(db, host.id, CODE, game, NOW));
  db = joinLobby(db, ann, CODE, NOW).db;
  refused(409, () => startLobby(db, host.id, CODE, game, NOW));
  db = setSeat(db, ann.id, CODE, { deckId: FAKE_DECKS[1].id, ready: true }, FAKE_DECKS, NOW).db;
  refused(403, () => startLobby(db, ann.id, CODE, game, NOW));
  refused(409, () => lobbyDecks(db, host.id, CODE, FAKE_DECKS));
  db = startLobby(db, host.id, CODE, game, NOW).db;
  const lobby = db.lobbies[CODE];
  assert.equal(lobby.status, "started");
  assert.deepEqual(lobby.game, game);
  assert.equal(lobby.startedAt, NOW.toISOString());
  // Nothing changes after the start.
  refused(409, () => joinLobby(db, bob, CODE, NOW));
  refused(409, () => setSeat(db, ann.id, CODE, { ready: false }, FAKE_DECKS, NOW));
  refused(409, () => startLobby(db, host.id, CODE, game, NOW));
});

test("decks are handed out after the start, to seated players only", () => {
  let db = open();
  db = setSeat(db, host.id, CODE, { deckId: FAKE_DECKS[0].id, ready: true }, FAKE_DECKS, NOW).db;
  db = joinLobby(db, ann, CODE, NOW).db;
  db = setSeat(db, ann.id, CODE, { deckId: FAKE_DECKS[1].id, ready: true }, FAKE_DECKS, NOW).db;
  db = startLobby(db, host.id, CODE, { engine: "mock", room: "r" }, NOW).db;
  refused(403, () => lobbyDecks(db, bob.id, CODE, FAKE_DECKS));
  // Each player gets their own seat's deck and nobody else's, as the server answers.
  const decks = lobbyDecks(db, ann.id, CODE, FAKE_DECKS);
  assert.deepEqual(decks.map((deck) => [deck.seat, deck.deckId]), [[1, FAKE_DECKS[1].id]]);
  assert.deepEqual(lobbyDecks(db, host.id, CODE, FAKE_DECKS).map((deck) => [deck.seat, deck.deckId]), [[0, FAKE_DECKS[0].id]]);
  assert.equal(lobbyDecks(db, host.id, CODE, FAKE_DECKS)[0].cards[0].board, "commander");
});

test("my lobbies lists the open ones I sit in", () => {
  let db = open();
  db = createLobby(db, ann, { name: "Other", format: "freeform", maxSeats: 2 }, NOW, "ZZZZ2222").db;
  assert.deepEqual(myLobbies(db, host.id).map((lobby) => lobby.code), [CODE]);
  db = joinLobby(db, host, "ZZZZ2222", NOW).db;
  assert.equal(myLobbies(db, host.id).length, 2);
});

test("an open lobby untouched for 12 hours is closed", () => {
  const db = open();
  assert.equal(expire(db, new Date(NOW.getTime() + STALE_MS - 1000)), db);
  const later = expire(db, new Date(NOW.getTime() + STALE_MS + 1000));
  assert.equal(later.lobbies[CODE].status, "closed");
  assert.ok(later.lobbies[CODE].version > db.lobbies[CODE].version);
});

test("a simulated guest sits down with a deck and is ready, until the lobby is full", () => {
  let db = open(3);
  db = addSimulatedGuest(db, CODE, FAKE_DECKS, NOW, () => 0.1).db;
  db = addSimulatedGuest(db, CODE, FAKE_DECKS, NOW, () => 0.6).db;
  const seats = db.lobbies[CODE].seats;
  assert.equal(seats.length, 3);
  assert.ok(seats.slice(1).every((seat) => seat.ready && seat.deckId));
  assert.notEqual(seats[1].displayName, seats[2].displayName);
  refused(409, () => addSimulatedGuest(db, CODE, FAKE_DECKS, NOW));
});

test("an invite is read from a bare code or a whole link", () => {
  assert.equal(parseInvite(" ABCD2345 "), "ABCD2345");
  assert.equal(parseInvite("https://eregion.example/play/l/ABCD2345"), "ABCD2345");
  assert.equal(parseInvite("http://localhost:3000/play/l/ABCD2345?mock=1"), "ABCD2345");
  assert.equal(parseInvite("not a code!"), null);
  assert.equal(parseInvite(""), null);
  assert.equal(lobbyPath("ABCD2345"), "/play/l/ABCD2345");
  assert.equal(lobbyPath("ABCD2345", true), "/play/l/ABCD2345?mock=1");
});

test("Start asks for XMage in a room named after the lobby code; a practice lobby stays in the browser", () => {
  assert.deepEqual(startBody("AbC12345", false), { engine: "xmage", room: "AbC12345" });
  const practice = startBody("AbC12345", true);
  assert.equal(practice.engine, "mock");
  assert.notEqual(practice.room, "AbC12345");
});

test("a finished game closes the lobby and keeps the result", () => {
  const now = new Date("2026-12-14T10:00:00Z");
  const host = { id: "h", displayName: "Host" };
  let db = createLobby(EMPTY_DB, host, { name: "T", format: "freeform", maxSeats: 4 }, now, "CODE0001").db;
  db = joinLobby(db, { id: "g", displayName: "Guest" }, "CODE0001", now).db;
  assert.equal(viewLobby(db.lobbies.CODE0001, "h").result, null);
  assert.throws(() => finishLobby(db, "CODE0001", [0], now), (err: unknown) => err instanceof FakeError && err.status === 409, "not before the start");
  for (const id of ["h", "g"]) {
    db = setSeat(db, id, "CODE0001", { deckId: FAKE_DECKS[0].id }, FAKE_DECKS, now).db;
    db = setSeat(db, id, "CODE0001", { ready: true }, FAKE_DECKS, now).db;
  }
  db = startLobby(db, "h", "CODE0001", { engine: "xmage", room: "CODE0001" }, now).db;
  const done = finishLobby(db, "CODE0001", [1], now);
  assert.equal(done.lobby.status, "closed");
  assert.deepEqual(done.lobby.result?.winners, [1]);
  assert.deepEqual(winnerNames(viewLobby(done.lobby, "h")), ["Guest"]);
  assert.equal(finishLobby(done.db, "CODE0001", [1], now).db, done.db, "the same result again is a no-op");
  assert.throws(() => finishLobby(done.db, "CODE0001", [0], now), (err: unknown) => err instanceof FakeError && err.status === 409);
  assert.deepEqual(winnerNames({ result: { winners: [], finishedAt: "" }, seats: [] }), [], "a draw has no names");
});

test("refusals are told in the copy file's words, and the server's own reason is kept where it has none", () => {
  assert.equal(lobbyErrorText(null, ""), "Connection lost. Check your internet and try again.");
  assert.equal(lobbyErrorText(404, "No lobby has that code."), "No table found with that code. Check the code and try again.");
  assert.equal(lobbyErrorText(429, "x"), "Too many wrong codes. Wait a minute and try again.");
  assert.ok(lobbyErrorText(403, "Removed.", "join").startsWith("You were removed from this table."));
  assert.ok(lobbyErrorText(409, "This lobby is full.", "join").startsWith("This table is full."));
  assert.ok(lobbyErrorText(409, "This lobby is no longer open.").startsWith("This table is closed."));
  assert.equal(lobbyErrorText(409, "Everyone has to be ready first.", "start"), "Everyone has to be ready first.");
  assert.equal(lobbyErrorText(500, ""), "Something went wrong. Try again.");
});

// ---- Decks the table cannot play ----

const UNCUT = FAKE_DECKS.find((deck) => deck.id === "fake-kaalia-uncut")!;
const SPLASHED = FAKE_DECKS.find((deck) => deck.id === "fake-talrand-splash")!;

test("a seat says nothing about a deck until one is chosen, and a legal deck is playable", () => {
  let db = open();
  let seat = viewLobby(db.lobbies[CODE], host.id).seats[0];
  assert.equal(seat.deckPlayable, null);
  assert.deepEqual(seat.deckProblems, []);
  db = setSeat(db, host.id, CODE, { deckId: FAKE_DECKS[0].id }, FAKE_DECKS, NOW).db;
  seat = viewLobby(db.lobbies[CODE], host.id).seats[0];
  assert.equal(seat.deckPlayable, true);
  assert.deepEqual(seat.deckProblems, []);
});

test("a Commander table seats a 129 card deck, says why it cannot be played, and refuses ready", () => {
  let db = setSeat(open(), host.id, CODE, { deckId: UNCUT.id }, FAKE_DECKS, NOW).db;
  const seat = viewLobby(db.lobbies[CODE], ann.id).seats[0];
  assert.equal(seat.deckId, UNCUT.id, "it may be chosen");
  assert.equal(seat.deckPlayable, false);
  assert.deepEqual(seat.deckProblems, [{ code: "size", count: 129, limit: 100, cards: [] }]);
  refused(400, () => setSeat(db, host.id, CODE, { ready: true }, FAKE_DECKS, NOW));
  refused(400, () => setSeat(open(), host.id, CODE, { deckId: UNCUT.id, ready: true }, FAKE_DECKS, NOW));
  // A legal deck in its place can be readied.
  db = setSeat(db, host.id, CODE, { deckId: FAKE_DECKS[0].id, ready: true }, FAKE_DECKS, NOW).db;
  assert.equal(db.lobbies[CODE].seats[0].ready, true);
  assert.equal(db.lobbies[CODE].seats[0].deckPlayable, true);
});

test("a freeform table takes any deck", () => {
  let db = createLobby(EMPTY_DB, host, { name: "Anything goes", format: "freeform", maxSeats: 2 }, NOW, CODE).db;
  db = setSeat(db, host.id, CODE, { deckId: UNCUT.id, ready: true }, FAKE_DECKS, NOW).db;
  const seat = db.lobbies[CODE].seats[0];
  assert.equal(seat.ready, true);
  assert.equal(seat.deckPlayable, true);
  assert.deepEqual(seat.deckProblems, []);
});

test("start is refused while a seated deck cannot be played, naming the player and the reason", () => {
  let db = joinLobby(open(), ann, CODE, NOW).db;
  db = setSeat(db, host.id, CODE, { deckId: FAKE_DECKS[0].id, ready: true }, FAKE_DECKS, NOW).db;
  db = setSeat(db, ann.id, CODE, { deckId: UNCUT.id }, FAKE_DECKS, NOW).db;
  assert.throws(
    () => startLobby(db, host.id, CODE, { engine: "mock", room: "r" }, NOW),
    (err: unknown) => err instanceof FakeError && err.status === 409 && err.message === "Ann's deck cannot be played at this table. 129 cards. A Commander deck has exactly 100.",
  );
  db = setSeat(db, ann.id, CODE, { deckId: FAKE_DECKS[1].id, ready: true }, FAKE_DECKS, NOW).db;
  assert.equal(startLobby(db, host.id, CODE, { engine: "mock", room: "r" }, NOW).lobby.status, "started");
});

test("a simulated guest never brings a deck the table cannot play", () => {
  for (const roll of [0, 0.3, 0.6, 0.999]) {
    const db = addSimulatedGuest(open(), CODE, FAKE_DECKS, NOW, () => roll).db;
    assert.equal(db.lobbies[CODE].seats[1].deckPlayable, true);
    assert.equal(db.lobbies[CODE].seats[1].ready, true);
  }
});

test("a lobby stored before decks were checked still reads as playable", () => {
  const db = setSeat(open(), host.id, CODE, { deckId: FAKE_DECKS[0].id }, FAKE_DECKS, NOW).db;
  const { deckPlayable: _p, deckProblems: _r, ...old } = db.lobbies[CODE].seats[0];
  void _p;
  void _r;
  const seat = viewLobby({ ...db.lobbies[CODE], seats: [old as (typeof db.lobbies)[string]["seats"][number]] }, host.id).seats[0];
  assert.equal(seat.deckPlayable, true);
  assert.deepEqual(seat.deckProblems, []);
});

test("each reason is told in the copy file's words, with its numbers and cards", () => {
  assert.equal(deckProblemText({ code: "size", count: 129, limit: 100, cards: [] }), "129 cards. A Commander deck has exactly 100.");
  assert.equal(deckProblemText({ code: "no_commander", count: null, limit: null, cards: [] }), "No commander chosen.");
  assert.equal(deckProblemText({ code: "banned", count: 1, limit: null, cards: ["Mana Crypt"] }), "Banned in Commander: Mana Crypt.");
  assert.equal(deckProblemText(SPLASHED.problems![0]), "Outside the commander's colors: Cultivate, Dark Ritual, Lightning Bolt, Swords to Plowshares and 2 more.");
  assert.equal(deckProblemText({ code: "commander_pair", count: 2, limit: null, cards: ["A", "B"] }), "A and B cannot be commanders together.");
  assert.equal(deckProblemText({ code: "trashed", count: null, limit: null, cards: [] }), "This deck is in the trash.");
  assert.equal(deckProblemText({ code: "something_new", count: null, limit: null, cards: [] }), "This deck cannot be played at this table.");
});

test("the start control's reason names the one deck in the way, or counts them", () => {
  const seat = (displayName: string, you: boolean, problems: typeof UNCUT.problems | null) => ({
    displayName,
    you,
    deckId: problems === null ? null : "d",
    deckPlayable: problems === null ? null : problems!.length === 0,
    deckProblems: problems ?? [],
  });
  assert.equal(deckBlockText([seat("Host", true, []), seat("Ann", false, null)]), null);
  assert.equal(deckBlockText([seat("Host", true, []), seat("Ann", false, UNCUT.problems)]), "Ann's deck cannot be played at this table. 129 cards. A Commander deck has exactly 100.");
  assert.ok(deckBlockText([seat("Host", true, UNCUT.problems)])!.startsWith("Your deck cannot be played at this table. 129 cards."));
  assert.equal(deckBlockText([seat("Host", true, UNCUT.problems), seat("Ann", false, SPLASHED.problems)]), "2 decks cannot be played at this table. Each seat says why.");
});

test("manual mode: a new lobby plays relaxed, the host alone changes it, and only until the start", () => {
  let db = open();
  assert.equal(db.lobbies[CODE].ruleLevel, DEFAULT_RULE_LEVEL);
  assert.equal(DEFAULT_RULE_LEVEL, "relaxed");
  db = joinLobby(db, ann, CODE, NOW).db;
  refused(403, () => setRules(db, ann.id, CODE, "free", NOW));
  refused(400, () => setRules(db, host.id, CODE, "chaos", NOW));
  const version = db.lobbies[CODE].version;
  db = setRules(db, host.id, CODE, "free", NOW).db;
  assert.equal(db.lobbies[CODE].ruleLevel, "free");
  assert.equal(db.lobbies[CODE].version, version + 1);
  // The same level again changes nothing.
  assert.equal(setRules(db, host.id, CODE, "free", NOW).db, db);
  // Every player reads it.
  assert.equal(viewLobby(db.lobbies[CODE], ann.id).ruleLevel, "free");
  db = setSeat(db, host.id, CODE, { deckId: FAKE_DECKS[0].id, ready: true }, FAKE_DECKS, NOW).db;
  db = setSeat(db, ann.id, CODE, { deckId: FAKE_DECKS[1].id, ready: true }, FAKE_DECKS, NOW).db;
  db = startLobby(db, host.id, CODE, { engine: "mock", room: "r" }, NOW).db;
  refused(409, () => setRules(db, host.id, CODE, "strict", NOW));
});

test("manual mode: a lobby from an older API reads strict, and each level has a name and one sentence", () => {
  assert.equal(ruleLevelOf({}), "strict");
  assert.equal(ruleLevelOf({ ruleLevel: "free" }), "free");
  assert.equal(ruleLevelOf({ ruleLevel: "odd" as never }), "strict");
  for (const level of RULE_LEVELS) {
    const words = RULES_COPY.levels[level];
    assert.ok(words.name.length > 0);
    assert.equal(words.text.split(/[.!?](\s|$)/).filter((part) => part && part.trim()).length, 1, `${level}: one sentence`);
    assert.ok(!words.text.includes("\u2014"), "no em-dash");
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { addSimulatedGuest, bumpFor, createLobby, EMPTY_DB, FAKE_DECKS, FakeError, lobbyDecks, setSeat, startLobby, viewLobby } from "./lobbyFake.ts";
import { addLook, deckLookOf, defaultsOf, farFromShape, LOOK_LIMIT, libraryOf, removeLook, resolvedUrls, resolveLook, seedLooks, setDeckLook, setDefaults } from "./looksFake.ts";
import { SAMPLE_LOOK_COUNT, samplePlaymat, sampleSleeve } from "./sampleLooks.ts";

const NOW = new Date("2026-12-14T10:00:00Z");
const refused = (status: number) => (err: unknown) => err instanceof FakeError && err.status === status;

test("a new library has samples of both kinds and no defaults", () => {
  const db = seedLooks(NOW);
  assert.ok(db.looks.filter((look) => look.kind === "sleeve").length >= 2);
  assert.ok(db.looks.filter((look) => look.kind === "playmat").length >= 2);
  assert.deepEqual(resolvedUrls(db, "deck-a"), { sleeve: null, playmat: null });
  assert.equal(new Set(db.looks.map((look) => look.id)).size, db.looks.length);
});

test("sample pictures are data addresses and differ by number", () => {
  const sleeves = new Set(Array.from({ length: SAMPLE_LOOK_COUNT }, (_, n) => sampleSleeve(n)));
  const mats = new Set(Array.from({ length: SAMPLE_LOOK_COUNT }, (_, n) => samplePlaymat(n)));
  assert.equal(sleeves.size, SAMPLE_LOOK_COUNT);
  assert.equal(mats.size, SAMPLE_LOOK_COUNT);
  for (const url of [...sleeves, ...mats]) assert.ok(url.startsWith("data:image/svg+xml,"));
});

test("resolution is deck, then account default, then none", () => {
  let db = seedLooks(NOW);
  const [s1, s2] = db.looks.filter((look) => look.kind === "sleeve");
  const [m1] = db.looks.filter((look) => look.kind === "playmat");
  db = setDefaults(db, { sleeveId: s1.id });
  assert.deepEqual(resolvedUrls(db, "deck-a"), { sleeve: s1.image, playmat: null });
  db = setDeckLook(db, "deck-a", { sleeveId: s2.id, playmatId: m1.id });
  assert.deepEqual(resolvedUrls(db, "deck-a"), { sleeve: s2.image, playmat: m1.image });
  assert.deepEqual(resolvedUrls(db, "deck-b"), { sleeve: s1.image, playmat: null });
  assert.deepEqual(resolvedUrls(db, null), { sleeve: s1.image, playmat: null });
  // null clears the deck's own choice: back to the default.
  db = setDeckLook(db, "deck-a", { sleeveId: null });
  assert.deepEqual(resolvedUrls(db, "deck-a"), { sleeve: s1.image, playmat: m1.image });
  assert.equal(resolveLook(libraryOf(db), { sleeveId: "gone", playmatId: null }).sleeve?.id, s1.id);
});

test("a key left out is no change, and a sleeve cannot be set as a playmat", () => {
  let db = seedLooks(NOW);
  const sleeve = db.looks.find((look) => look.kind === "sleeve")!;
  const mat = db.looks.find((look) => look.kind === "playmat")!;
  db = setDefaults(db, { sleeveId: sleeve.id, playmatId: mat.id });
  db = setDefaults(db, { playmatId: null });
  assert.equal(db.defaultSleeveId, sleeve.id);
  assert.equal(db.defaultPlaymatId, null);
  assert.throws(() => setDefaults(db, { playmatId: sleeve.id }), refused(400));
  assert.throws(() => setDeckLook(db, "deck-a", { sleeveId: mat.id }), refused(400));
  assert.throws(() => setDeckLook(db, "deck-a", { sleeveId: "nope" }), refused(400));
});

test("uploads get new ids, need a name, and stop at the limit", () => {
  let db = seedLooks(NOW);
  const added = addLook(db, "sleeve", "  Mine  ", "data:image/webp;base64,AAAA", NOW);
  assert.equal(added.look.label, "Mine");
  assert.equal(added.look.kind, "sleeve");
  assert.ok(!db.looks.some((look) => look.id === added.look.id));
  assert.throws(() => addLook(db, "sleeve", " ", "data:x", NOW), refused(400));
  assert.throws(() => addLook(db, "sleeve", "x".repeat(41), "data:x", NOW), refused(400));
  db = added.db;
  while (db.looks.length < LOOK_LIMIT) db = addLook(db, "sleeve", "More", "data:x", NOW).db;
  assert.throws(() => addLook(db, "sleeve", "One too many", "data:x", NOW), refused(409));
  // The limit counts both kinds together.
  assert.throws(() => addLook(db, "playmat", "A mat", "data:x", NOW), refused(409));
  assert.equal(new Set(db.looks.map((look) => look.id)).size, db.looks.length);
});

test("removing an image makes decks and defaults fall back", () => {
  let db = seedLooks(NOW);
  const [s1, s2] = db.looks.filter((look) => look.kind === "sleeve");
  db = setDefaults(db, { sleeveId: s1.id });
  db = setDeckLook(db, "deck-a", { sleeveId: s2.id });
  db = removeLook(db, s2.id);
  assert.deepEqual(resolvedUrls(db, "deck-a"), { sleeve: s1.image, playmat: null });
  db = removeLook(db, s1.id);
  assert.deepEqual(resolvedUrls(db, "deck-a"), { sleeve: null, playmat: null });
  assert.equal(db.defaultSleeveId, null);
  assert.throws(() => removeLook(db, s1.id), refused(404));
});

test("lobby seats carry a look: null by default, the player's own when given, samples for guests", () => {
  const host = { id: "u1", displayName: "Host" };
  let { db } = createLobby(EMPTY_DB, host, { name: "Table", format: "commander", maxSeats: 6 }, NOW, "AAAAAAAA");
  db = setSeat(db, host.id, "AAAAAAAA", { deckId: FAKE_DECKS[0].id }, FAKE_DECKS, NOW).db;
  db = setSeat(db, host.id, "AAAAAAAA", { ready: true }, FAKE_DECKS, NOW).db;
  assert.deepEqual([viewLobby(db.lobbies.AAAAAAAA, host.id).seats[0].sleeve, viewLobby(db.lobbies.AAAAAAAA, host.id).seats[0].playmat], [null, null]);

  let looks = seedLooks(NOW);
  const sleeve = looks.looks.find((look) => look.kind === "sleeve")!;
  looks = setDeckLook(looks, FAKE_DECKS[0].id, { sleeveId: sleeve.id });
  const lookOf = (seat: { userId: string; deckId: string | null }) => (seat.userId === host.id ? resolvedUrls(looks, seat.deckId) : null);

  let rolls = 0;
  const random = () => ((rolls += 1) * 0.137) % 1;
  for (let n = 0; n < 4; n += 1) db = addSimulatedGuest(db, "AAAAAAAA", FAKE_DECKS, NOW, random).db;
  const seen = viewLobby(db.lobbies.AAAAAAAA, host.id, lookOf);
  assert.equal(seen.seats[0].sleeve, sleeve.image);
  assert.equal(seen.seats[0].playmat, null);
  const guests = seen.seats.slice(1);
  assert.ok(guests.some((seat) => seat.sleeve !== null) && guests.some((seat) => seat.playmat !== null), "guests bring looks");
  assert.ok(guests.some((seat) => seat.sleeve === null || seat.playmat === null), "and some bring none");
  for (const seat of seen.seats) assert.ok("sleeve" in seat && "playmat" in seat);

  db = startLobby(db, host.id, "AAAAAAAA", { engine: "mock", room: "r1" }, NOW).db;
  const decks = lobbyDecks(db, host.id, "AAAAAAAA", FAKE_DECKS, lookOf);
  // Only the caller's own seat comes back, with its look; each guest's own call carries that guest's.
  assert.equal(decks.length, 1);
  assert.equal(decks[0].sleeve, sleeve.image);
  for (const guest of guests) {
    const own = lobbyDecks(db, guest.userId, "AAAAAAAA", FAKE_DECKS, lookOf);
    assert.deepEqual(own.map((deck) => [deck.seat, deck.sleeve, deck.playmat]), [[guest.seat, guest.sleeve, guest.playmat]]);
  }
});

test("a picture far from its kind's shape is flagged, a close one is not", () => {
  assert.equal(farFromShape("sleeve", 500, 700), false);
  assert.equal(farFromShape("sleeve", 488, 680), false);
  assert.equal(farFromShape("sleeve", 600, 700), true, "more than 15% too wide");
  assert.equal(farFromShape("sleeve", 400, 900), true);
  assert.equal(farFromShape("playmat", 1200, 700), false);
  assert.equal(farFromShape("playmat", 2400, 1350), false);
  assert.equal(farFromShape("playmat", 900, 900), true);
  assert.equal(farFromShape("playmat", 0, 0), false, "an unknown size is not warned about");
});

test("a look keeps the picture's own size, and the library answers as looks", () => {
  const added = addLook(seedLooks(NOW), "playmat", "Square", { image: "data:x", width: 900, height: 900 }, NOW);
  assert.equal(added.look.width, 900);
  assert.equal(added.look.height, 900);
  const library = libraryOf(added.db);
  assert.ok(Array.isArray(library.looks));
  assert.ok(library.looks.every((look) => typeof look.width === "number" && typeof look.height === "number"));
});

test("the deck's choice and the defaults read back as they stand; a field left out is unchanged", () => {
  let db = seedLooks(NOW);
  const sleeve = db.looks.find((look) => look.kind === "sleeve")!;
  const mat = db.looks.find((look) => look.kind === "playmat")!;
  assert.deepEqual(deckLookOf(db, "deck-a"), { sleeveId: null, playmatId: null });
  db = setDeckLook(db, "deck-a", { sleeveId: sleeve.id });
  db = setDeckLook(db, "deck-a", { playmatId: mat.id });
  assert.deepEqual(deckLookOf(db, "deck-a"), { sleeveId: sleeve.id, playmatId: mat.id });
  db = setDeckLook(db, "deck-a", { sleeveId: null });
  assert.deepEqual(deckLookOf(db, "deck-a"), { sleeveId: null, playmatId: mat.id });
  db = setDefaults(db, { playmatId: mat.id });
  assert.deepEqual(defaultsOf(db), { sleeveId: null, playmatId: mat.id });
});

test("a look change moves the version of the lobbies the player sits in, and no others", () => {
  let db = createLobby(EMPTY_DB, { id: "u1", displayName: "One" }, { name: "A", format: "freeform", maxSeats: 4 }, NOW, "AAAAAAAA").db;
  db = createLobby(db, { id: "u2", displayName: "Two" }, { name: "B", format: "freeform", maxSeats: 4 }, NOW, "BBBBBBBB").db;
  const before = { a: db.lobbies.AAAAAAAA.version, b: db.lobbies.BBBBBBBB.version };
  const after = bumpFor(db, "u1", NOW);
  assert.equal(after.lobbies.AAAAAAAA.version, before.a + 1);
  assert.equal(after.lobbies.BBBBBBBB.version, before.b);
  assert.equal(bumpFor(db, "nobody", NOW), db);
});

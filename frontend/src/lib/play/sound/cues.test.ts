import assert from "node:assert/strict";
import { test } from "node:test";
import { cuesBetween, applyPrefs, DEFAULT_PREFS, ALL_CUES } from "./cues.ts";
import type { Cue, SoundPrefs } from "./cues.ts";
import type { TableState, Seat, GameObject } from "../protocol.ts";

function makeSeat(overrides: Partial<Seat> = {}): Seat {
  const id = overrides.id ?? "p1";
  return {
    id,
    name: overrides.name ?? id,
    userId: overrides.userId ?? null,
    connected: overrides.connected ?? true,
    lost: overrides.lost ?? false,
    life: overrides.life ?? 20,
    counters: overrides.counters ?? {},
    commanderDamage: overrides.commanderDamage ?? {},
    manaPool: overrides.manaPool ?? { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    handCount: overrides.handCount ?? 7,
    libraryCount: overrides.libraryCount ?? 60,
    sleeve: overrides.sleeve ?? null,
    playmat: overrides.playmat ?? null,
    hand: overrides.hand ?? null,
    battlefield: overrides.battlefield ?? [],
    graveyard: overrides.graveyard ?? [],
    exile: overrides.exile ?? [],
    command: overrides.command ?? [],
  };
}

function makeObject(overrides: Partial<GameObject> = {}): GameObject {
  const id = overrides.id ?? "obj1";
  const owner = overrides.owner ?? "p1";
  const controller = overrides.controller ?? owner;
  return {
    id,
    name: overrides.name ?? id,
    faceDown: overrides.faceDown ?? false,
    kind: overrides.kind ?? "card",
    typeLine: overrides.typeLine ?? "Creature",
    manaCost: overrides.manaCost ?? "",
    rulesText: overrides.rulesText ?? "",
    power: overrides.power ?? null,
    toughness: overrides.toughness ?? null,
    loyalty: overrides.loyalty ?? null,
    owner,
    controller,
    tapped: overrides.tapped ?? false,
    summoningSick: overrides.summoningSick ?? false,
    counters: overrides.counters ?? {},
    damage: overrides.damage ?? 0,
    attachedTo: overrides.attachedTo ?? null,
    targets: overrides.targets ?? [],
    isCommander: overrides.isCommander ?? false,
    image: overrides.image ?? null,
    canAct: overrides.canAct ?? false,
  };
}

function makeState(overrides: Partial<TableState> = {}): TableState {
  const seats = overrides.seats ?? [makeSeat({ id: "p1" }), makeSeat({ id: "p2" })];
  const activeSeat = overrides.activeSeat !== undefined ? overrides.activeSeat : (seats[0]?.id ?? "p1");
  const prioritySeat = overrides.prioritySeat !== undefined ? overrides.prioritySeat : activeSeat;
  return {
    stage: overrides.stage ?? "playing",
    turn: overrides.turn ?? 1,
    phase: overrides.phase ?? "main1",
    step: overrides.step ?? "main",
    activeSeat,
    prioritySeat,
    seats,
    stack: overrides.stack ?? [],
    combat: overrides.combat ?? [],
  };
}

test("returns empty for null previous state", () => {
  const next = makeState();
  assert.deepEqual(cuesBetween(null, next, "p1"), []);
});

test("emits cardDraw per seat when hand rises and library falls", () => {
  const prev = makeState({
    seats: [
      makeSeat({ id: "p1", handCount: 7, libraryCount: 60 }),
      makeSeat({ id: "p2", handCount: 7, libraryCount: 60 }),
    ],
  });
  const next = makeState({
    seats: [
      makeSeat({ id: "p1", handCount: 8, libraryCount: 59 }),
      makeSeat({ id: "p2", handCount: 7, libraryCount: 60 }),
    ],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["cardDraw"]);
  assert.equal(cues[0].seat, "p1");
});

test("does not emit cardDraw when library does not decrease", () => {
  const prev = makeState({ seats: [makeSeat({ id: "p1", handCount: 7, libraryCount: 60 })] });
  const next = makeState({ seats: [makeSeat({ id: "p1", handCount: 8, libraryCount: 60 })] });
  assert.deepEqual(cuesBetween(prev, next, "p1"), []);
});

test("emits landPlay for new battlefield land", () => {
  const land = makeObject({ id: "land1", typeLine: "Land", controller: "p1" });
  const prev = makeState();
  const next = makeState({
    seats: [
      makeSeat({ id: "p1", battlefield: [land] }),
      makeSeat({ id: "p2" }),
    ],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["landPlay"]);
  assert.equal(cues[0].seat, "p1");
});

test("emits cardPlay for new battlefield non-land non-token", () => {
  const creature = makeObject({ id: "c1", kind: "card", typeLine: "Creature", controller: "p1" });
  const prev = makeState();
  const next = makeState({
    seats: [makeSeat({ id: "p1", battlefield: [creature] }), makeSeat({ id: "p2" })],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["cardPlay"]);
});

test("emits tokenCreate for new token on battlefield", () => {
  const token = makeObject({ id: "t1", kind: "token", typeLine: "Token", controller: "p1" });
  const prev = makeState();
  const next = makeState({
    seats: [makeSeat({ id: "p1", battlefield: [token] }), makeSeat({ id: "p2" })],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["tokenCreate"]);
});

test("emits spellCast for new stack spell", () => {
  const spell = makeObject({ id: "s1", kind: "spell", controller: "p1" });
  const prev = makeState();
  const next = makeState({ stack: [spell] });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["spellCast"]);
});

test("emits abilityTrigger for new stack ability", () => {
  const ability = makeObject({ id: "a1", kind: "ability", controller: "p1" });
  const prev = makeState();
  const next = makeState({ stack: [ability] });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["abilityTrigger"]);
});

test("emits resolve when stack gets shorter", () => {
  const obj = makeObject({ id: "x1" });
  const prev = makeState({ stack: [obj] });
  const next = makeState({ stack: [] });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["resolve"]);
  assert.equal(cues[0].seat, null);
});

test("emits one tap and one untap per seat when objects change tapped state", () => {
  const tappedObj = makeObject({ id: "c1", controller: "p1", tapped: false });
  const untappedObj = makeObject({ id: "c2", controller: "p2", tapped: true });
  const prev = makeState({
    seats: [
      makeSeat({ id: "p1", battlefield: [tappedObj] }),
      makeSeat({ id: "p2", battlefield: [untappedObj] }),
    ],
  });
  const next = makeState({
    seats: [
      makeSeat({ id: "p1", battlefield: [{ ...tappedObj, tapped: true }] }),
      makeSeat({ id: "p2", battlefield: [{ ...untappedObj, tapped: false }] }),
    ],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => [cue.id, cue.seat]), [["tap", "p1"], ["untap", "p2"]]);
});

test("emits attack for new combat group per attacking seat", () => {
  const attacker = makeObject({ id: "a1", controller: "p1" });
  const prev = makeState({
    seats: [
      makeSeat({ id: "p1", battlefield: [attacker] }),
      makeSeat({ id: "p2" }),
    ],
  });
  const next = makeState({
    seats: [
      makeSeat({ id: "p1", battlefield: [attacker] }),
      makeSeat({ id: "p2" }),
    ],
    combat: [{ attacker: "a1", defending: "p2", blockers: [] }],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["attack"]);
  assert.equal(cues[0].seat, "p1");
});

test("emits block when combat group gains blockers", () => {
  const attacker = makeObject({ id: "a1", controller: "p1" });
  const prev = makeState({
    seats: [
      makeSeat({ id: "p1", battlefield: [attacker] }),
      makeSeat({ id: "p2" }),
    ],
    combat: [{ attacker: "a1", defending: "p2", blockers: [] }],
  });
  const next = makeState({
    seats: [
      makeSeat({ id: "p1", battlefield: [attacker] }),
      makeSeat({ id: "p2" }),
    ],
    combat: [{ attacker: "a1", defending: "p2", blockers: ["b1"] }],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["block"]);
  assert.equal(cues[0].seat, "p2");
});

test("emits damageBig before damageSmall and lifeGain based on life changes", () => {
  const prev = makeState({
    seats: [
      makeSeat({ id: "p1", life: 20 }),
      makeSeat({ id: "p2", life: 20 }),
      makeSeat({ id: "p3", life: 20 }),
    ],
  });
  const next = makeState({
    seats: [
      makeSeat({ id: "p1", life: 18 }),
      makeSeat({ id: "p2", life: 10 }),
      makeSeat({ id: "p3", life: 25 }),
    ],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => [cue.id, cue.seat]), [
    ["damageBig", "p2"],
    ["damageSmall", "p1"],
    ["lifeGain", "p3"],
  ]);
});

test("emits destroy and exile per owner when battlefield objects move", () => {
  const destroyObj = makeObject({ id: "c1", owner: "p1", controller: "p1" });
  const exileObj = makeObject({ id: "c2", owner: "p2", controller: "p2" });
  const prev = makeState({
    seats: [
      makeSeat({ id: "p1", battlefield: [destroyObj] }),
      makeSeat({ id: "p2", battlefield: [exileObj] }),
    ],
  });
  const next = makeState({
    seats: [
      makeSeat({ id: "p1", graveyard: [destroyObj] }),
      makeSeat({ id: "p2", exile: [exileObj] }),
    ],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => [cue.id, cue.seat]), [["destroy", "p1"], ["exile", "p2"]]);
});

test("emits counterAdd when an object's counters total increases", () => {
  const obj = makeObject({ id: "c1", controller: "p1", counters: { "+1/+1": 1 } });
  const prev = makeState({ seats: [makeSeat({ id: "p1", battlefield: [obj] })] });
  const next = makeState({
    seats: [makeSeat({ id: "p1", battlefield: [{ ...obj, counters: { "+1/+1": 2 } }] })],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => [cue.id, cue.seat]), [["counterAdd", "p1"]]);
});

test("emits yourTurn and suppresses yourPriority on the same call", () => {
  const prev = makeState({ activeSeat: "p2", prioritySeat: "p2" });
  const next = makeState({ activeSeat: "p1", prioritySeat: "p1" });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["yourTurn"]);
});

test("emits turnPass and yourPriority when active seat changes away", () => {
  const prev = makeState({ activeSeat: "p1", prioritySeat: "p2" });
  const next = makeState({ activeSeat: "p2", prioritySeat: "p1" });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => [cue.id, cue.seat]), [["turnPass", "p2"], ["yourPriority", "p1"]]);
});

test("emits defeat for listener and playerLost for other lost seats", () => {
  const prev = makeState();
  const next = makeState({
    seats: [
      makeSeat({ id: "p1", lost: true }),
      makeSeat({ id: "p2", lost: true }),
    ],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => [cue.id, cue.seat]), [["defeat", "p1"], ["playerLost", "p2"]]);
});

test("emits victory when stage becomes over and listener has not lost", () => {
  const prev = makeState();
  const next = makeState({
    stage: "over",
    seats: [
      makeSeat({ id: "p1", lost: false }),
      makeSeat({ id: "p2" }),
    ],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["victory"]);
  assert.equal(cues[0].seat, "p1");
});

test("does not emit victory when listener has lost", () => {
  const prev = makeState();
  const next = makeState({ stage: "over", seats: [makeSeat({ id: "p1", lost: true })] });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => cue.id), ["defeat"]);
});

test("does not emit victory when listener is null", () => {
  const prev = makeState();
  const next = makeState({ stage: "over" });
  const cues = cuesBetween(prev, next, null);
  assert.deepEqual(cues, []);
});

test("emits mulligan when hand count decreases in pregame", () => {
  const prev = makeState({
    stage: "pregame",
    activeSeat: null,
    prioritySeat: null,
    seats: [makeSeat({ id: "p1", handCount: 7 }), makeSeat({ id: "p2", handCount: 7 })],
  });
  const next = makeState({
    stage: "pregame",
    activeSeat: null,
    prioritySeat: null,
    seats: [makeSeat({ id: "p1", handCount: 6 }), makeSeat({ id: "p2", handCount: 7 })],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.deepEqual(cues.map((cue) => [cue.id, cue.seat]), [["mulligan", "p1"]]);
});

test("caps to eight cues and keeps priority order", () => {
  const existingObj = makeObject({ id: "existing", controller: "p1", tapped: false });
  const prev = makeState({
    seats: [
      makeSeat({ id: "p1", handCount: 7, libraryCount: 60, battlefield: [existingObj] }),
      makeSeat({ id: "p2", life: 20 }),
      makeSeat({ id: "p3", life: 20 }),
    ],
    activeSeat: "p2",
    prioritySeat: "p2",
  });
  const next = makeState({
    seats: [
      makeSeat({
        id: "p1",
        handCount: 8,
        libraryCount: 59,
        battlefield: [
          { ...existingObj, tapped: true },
          makeObject({ id: "new1", controller: "p1" }),
          makeObject({ id: "new2", controller: "p1" }),
          makeObject({ id: "new3", controller: "p1" }),
        ],
      }),
      makeSeat({ id: "p2", life: 10 }),
      makeSeat({ id: "p3", life: 25, battlefield: [makeObject({ id: "p3new", controller: "p3" })] }),
    ],
    activeSeat: "p1",
    prioritySeat: "p2",
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.equal(cues.length, 8);
  assert.equal(cues[0].id, "yourTurn");
  assert.equal(cues[1].id, "damageBig");
  assert.equal(cues[2].id, "cardDraw");
  assert.equal(cues[3].id, "cardPlay");
  assert.equal(cues[4].id, "cardPlay");
  assert.equal(cues[5].id, "cardPlay");
  assert.equal(cues[6].id, "cardPlay");
  assert.equal(cues[7].id, "tap");
});

test("sets volume and pan based on listener seat", () => {
  const prev = makeState({
    seats: [
      makeSeat({ id: "p1" }),
      makeSeat({ id: "p2" }),
      makeSeat({ id: "p3", life: 20 }),
    ],
  });
  const next = makeState({
    seats: [
      makeSeat({ id: "p1" }),
      makeSeat({ id: "p2" }),
      makeSeat({ id: "p3", life: 19 }),
    ],
  });
  const cues = cuesBetween(prev, next, "p1");
  assert.equal(cues.length, 1);
  assert.equal(cues[0].seat, "p3");
  assert.equal(cues[0].volume, 0.6);
  assert.equal(cues[0].pan, 0.8);
});

test("applyPrefs respects mute, disabled cues, and master volume", () => {
  const cues: Cue[] = [
    { id: "cardDraw", seat: "p1", volume: 1, pan: 0, atMs: 0 },
    { id: "cardPlay", seat: "p1", volume: 1, pan: 0, atMs: 70 },
  ];
  const prefs: SoundPrefs = { master: 0.5, muted: false, perCue: { cardDraw: false } };
  const result = applyPrefs(cues, prefs);
  assert.deepEqual(result.map((cue) => cue.id), ["cardPlay"]);
  assert.equal(result[0].volume, 0.5);
  const muted = applyPrefs(cues, { ...prefs, muted: true });
  assert.deepEqual(muted, []);
});

test("exports default prefs and all cue ids", () => {
  assert.equal(DEFAULT_PREFS.master, 1);
  assert.equal(DEFAULT_PREFS.muted, false);
  assert.ok(ALL_CUES.includes("cardDraw"));
  assert.ok(ALL_CUES.includes("error"));
});

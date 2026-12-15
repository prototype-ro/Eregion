import assert from 'node:assert/strict';
import { test } from 'node:test';

import { controllerOf, findObject, reactionsBetween } from './auto.ts';
import type { GameObject, ObjectId, Seat, SeatId, TableState } from '../protocol.ts';

function seat(id: SeatId, overrides: Partial<Seat> = {}): Seat {
  return {
    id,
    name: id,
    userId: null,
    connected: true,
    lost: false,
    life: 20,
    counters: {},
    commanderDamage: {},
    manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    handCount: 0,
    libraryCount: 60,
    sleeve: null,
    playmat: null,
    hand: [],
    battlefield: [],
    graveyard: [],
    exile: [],
    command: [],
    ...overrides,
  };
}

function obj(id: ObjectId, controller: SeatId, overrides: Partial<GameObject> = {}): GameObject {
  return {
    id,
    name: id,
    faceDown: false,
    kind: 'card',
    typeLine: 'Creature',
    manaCost: '',
    rulesText: '',
    power: '1',
    toughness: '1',
    loyalty: null,
    owner: controller,
    controller,
    tapped: false,
    summoningSick: false,
    counters: {},
    damage: 0,
    attachedTo: null,
    targets: [],
    isCommander: false,
    image: null,
    canAct: false,
    ...overrides,
  };
}

function state(overrides: Partial<TableState> = {}): TableState {
  return {
    stage: 'playing',
    turn: 1,
    phase: 'main1',
    step: 'precombat main',
    activeSeat: 's1',
    prioritySeat: 's1',
    seats: [seat('s1'), seat('s2')],
    stack: [],
    combat: [],
    ...overrides,
  };
}

test('returns no reactions for the first state', () => {
  assert.deepEqual(reactionsBetween(null, state()), []);
});

test('returns no reactions when nothing changed', () => {
  const same = state();
  assert.deepEqual(reactionsBetween(same, same), []);
});

test('flinches when life drops by the default threshold', () => {
  const prev = state({ seats: [seat('s1', { life: 20 }), seat('s2')] });
  const next = state({ seats: [seat('s1', { life: 19 }), seat('s2')] });
  assert.deepEqual(reactionsBetween(prev, next), [{ kind: 'flinch', seat: 's1', amount: 1 }]);
});

test('does not flinch when the life drop is below the threshold', () => {
  const prev = state({ seats: [seat('s1', { life: 20 }), seat('s2')] });
  const next = state({ seats: [seat('s1', { life: 19 }), seat('s2')] });
  assert.deepEqual(reactionsBetween(prev, next, { flinchAt: 2 }), []);
});

test('cheers when life rises by the default threshold', () => {
  const prev = state({ seats: [seat('s1', { life: 20 }), seat('s2')] });
  const next = state({ seats: [seat('s1', { life: 25 }), seat('s2')] });
  assert.deepEqual(reactionsBetween(prev, next), [{ kind: 'cheer', seat: 's1' }]);
});

test('does not cheer when the life rise is below the threshold', () => {
  const prev = state({ seats: [seat('s1', { life: 20 }), seat('s2')] });
  const next = state({ seats: [seat('s1', { life: 24 }), seat('s2')] });
  assert.deepEqual(reactionsBetween(prev, next, { cheerAt: 5 }), []);
});

test('emits fall and no flinch for a seat that just lost', () => {
  const prev = state({ seats: [seat('s1', { life: 20 }), seat('s2')] });
  const next = state({ seats: [seat('s1', { life: 5, lost: true }), seat('s2')] });
  assert.deepEqual(reactionsBetween(prev, next), [{ kind: 'fall', seat: 's1' }]);
});

test('emits game over cheers for seats that have not lost', () => {
  const prev = state();
  const next = state({ stage: 'over', seats: [seat('s1'), seat('s2', { lost: true })] });
  assert.deepEqual(reactionsBetween(prev, next), [
    { kind: 'fall', seat: 's2' },
    { kind: 'cheer', seat: 's1' },
  ]);
});

test('emits ready when the active seat changes while playing', () => {
  const prev = state();
  const next = state({ activeSeat: 's2' });
  assert.deepEqual(reactionsBetween(prev, next), [{ kind: 'ready', seat: 's2' }]);
});

test('does not emit ready when the stage is not playing', () => {
  const prev = state({ stage: 'over', activeSeat: 's1' });
  const next = state({ stage: 'over', activeSeat: 's2' });
  assert.deepEqual(reactionsBetween(prev, next), []);
});

test('emits one charge for a new attacker', () => {
  const attacker = obj('a1', 's1');
  const prev = state();
  const next = state({
    seats: [seat('s1', { battlefield: [attacker] }), seat('s2')],
    combat: [{ attacker: 'a1', defending: 's2', blockers: [] }],
  });
  assert.deepEqual(reactionsBetween(prev, next), [{ kind: 'charge', seat: 's1', toward: 's2' }]);
});

test('emits at most one charge per controller and defender pair', () => {
  const attacker1 = obj('a1', 's1');
  const attacker2 = obj('a2', 's1');
  const prev = state();
  const next = state({
    seats: [seat('s1', { battlefield: [attacker1, attacker2] }), seat('s2')],
    combat: [
      { attacker: 'a1', defending: 's2', blockers: [] },
      { attacker: 'a2', defending: 's2', blockers: [] },
    ],
  });
  assert.deepEqual(reactionsBetween(prev, next), [{ kind: 'charge', seat: 's1', toward: 's2' }]);
});

test('uses the defending object controller for a planeswalker charge', () => {
  const attacker = obj('a1', 's1');
  const planeswalker = obj('pw1', 's2');
  const prev = state();
  const next = state({
    seats: [
      seat('s1', { battlefield: [attacker] }),
      seat('s2', { battlefield: [planeswalker] }),
    ],
    combat: [{ attacker: 'a1', defending: 'pw1', blockers: [] }],
  });
  assert.deepEqual(reactionsBetween(prev, next), [{ kind: 'charge', seat: 's1', toward: 's2' }]);
});

test('does not charge for an attacker already present in the previous state', () => {
  const attacker = obj('a1', 's1');
  const prev = state({
    seats: [seat('s1', { battlefield: [attacker] }), seat('s2')],
    combat: [{ attacker: 'a1', defending: 's2', blockers: [] }],
  });
  const next = state({
    seats: [seat('s1', { battlefield: [attacker] }), seat('s2')],
    combat: [{ attacker: 'a1', defending: 's2', blockers: [] }],
  });
  assert.deepEqual(reactionsBetween(prev, next), []);
});

test('ignores seats that exist in only one state for life reactions', () => {
  const prev = state({ seats: [seat('s1', { life: 20 }), seat('s2')] });
  const next = state({ seats: [seat('s1', { life: 15 }), seat('s3')] });
  assert.deepEqual(reactionsBetween(prev, next), [{ kind: 'flinch', seat: 's1', amount: 5 }]);
});

test('orders falls, charges, flinches, cheers, and ready', () => {
  const attacker = obj('a1', 's1');
  const prev = state({
    activeSeat: 's1',
    seats: [
      seat('s1'),
      seat('s2'),
      seat('s3', { life: 20 }),
      seat('s4', { life: 10 }),
      seat('s5', { life: 20 }),
    ],
  });
  const next = state({
    activeSeat: 's2',
    seats: [
      seat('s1', { battlefield: [attacker] }),
      seat('s2'),
      seat('s3', { life: 20, lost: true }),
      seat('s4', { life: 8 }),
      seat('s5', { life: 26 }),
    ],
    combat: [{ attacker: 'a1', defending: 's2', blockers: [] }],
  });
  assert.deepEqual(reactionsBetween(prev, next), [
    { kind: 'fall', seat: 's3' },
    { kind: 'charge', seat: 's1', toward: 's2' },
    { kind: 'flinch', seat: 's4', amount: 2 },
    { kind: 'cheer', seat: 's5' },
    { kind: 'ready', seat: 's2' },
  ]);
});

test('findObject searches visible hands and controllerOf returns the controller', () => {
  const handCard = obj('h1', 's2');
  const st = state({ seats: [seat('s1'), seat('s2', { hand: [handCard] })] });
  assert.equal(findObject(st, 'h1'), handCard);
  assert.equal(controllerOf(st, 'h1'), 's2');
});

test('findObject and controllerOf return null for unknown ids', () => {
  assert.equal(findObject(state(), 'missing'), null);
  assert.equal(controllerOf(state(), 'missing'), null);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameObject, ObjectId, Prompt, Seat, SeatId, TableState } from './protocol.ts';
import { actionView, cycleView, showsOwnHand } from './views.ts';
import type { TableView } from './views.ts';

let nextId = 0;
const newId = (prefix = 'o'): ObjectId => `${prefix}${++nextId}`;

const card = (overrides: Partial<GameObject> = {}): GameObject => {
  const id = overrides.id ?? newId();
  const owner = overrides.owner ?? '0';
  return {
    id,
    name: 'Card',
    faceDown: false,
    kind: 'card',
    typeLine: 'Creature',
    manaCost: '',
    rulesText: '',
    power: '1',
    toughness: '1',
    loyalty: null,
    owner,
    controller: overrides.controller ?? owner,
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
};

const seat = (id: SeatId, overrides: Partial<Seat> = {}): Seat => ({
  id,
  name: id,
  userId: null,
  connected: true,
  lost: false,
  life: 20,
  counters: {},
  commanderDamage: {},
  manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
  handCount: 7,
  libraryCount: 60,
  sleeve: null,
  playmat: null,
  hand: [],
  battlefield: [],
  graveyard: [],
  exile: [],
  command: [],
  ...overrides,
});

const table = (seats: Seat[], overrides: Partial<TableState> = {}): TableState => ({
  stage: 'playing',
  turn: 1,
  phase: 'main1',
  step: 'Main',
  activeSeat: seats[0]?.id ?? null,
  prioritySeat: seats[0]?.id ?? null,
  seats,
  stack: [],
  combat: [],
  ...overrides,
});

const prompt = (kind: Prompt['kind'], extra: object = {}): Prompt =>
  ({ id: 'p', text: '', source: null, cancellable: false, ...extra, kind }) as Prompt;

const makeState = () => {
  const seats = ['0', '1', '2', '3'].map((id) => seat(id));
  const board1 = card({ id: 'board-1', owner: '1', controller: '1' });
  const board2 = card({ id: 'board-2', owner: '2', controller: '2' });
  const hand = card({ id: 'hand-0', owner: '0', controller: '0' });
  seats[1].battlefield = [board1];
  seats[2].battlefield = [board2];
  seats[0].hand = [hand];
  return table(seats, { activeSeat: '0', prioritySeat: '0' });
};

test('every prompt kind in the camera-follow rules', () => {
  const state = makeState();
  const home: TableView = { kind: 'seat', index: 0 };

  assert.deepEqual(actionView(state, prompt('mulligan', { handSize: 7 }), '0'), home);
  assert.deepEqual(actionView(state, prompt('attackers', { canAttack: [], defenders: [] }), '0'), home);
  assert.deepEqual(actionView(state, prompt('blockers', { canBlock: [], attackers: [] }), '0'), home);
  assert.deepEqual(actionView(state, prompt('mana', { cost: '', payable: [], pool: [] }), '0'), home);
  assert.deepEqual(actionView(state, prompt('priority', { canPass: true, passUntil: [] }), '0'), home);
  assert.equal(actionView(state, prompt('priority', { canPass: true, passUntil: [] }), '1'), null);

  const withCombat = { ...state, combat: [{ attacker: 'board-1', defending: '1', blockers: [] }] };
  assert.equal(actionView(withCombat, prompt('priority', { canPass: true, passUntil: [] }), '0'), null);

  for (const kind of ['yesNo', 'choice', 'number', 'piles'] as const) {
    const extra =
      kind === 'yesNo' ? { yes: 'Yes', no: 'No' } :
      kind === 'choice' ? { options: [], min: 1, max: 1 } :
      kind === 'number' ? { min: 0, max: 5 } :
      { piles: [], shown: [] };
    assert.equal(actionView(state, prompt(kind, extra), '0'), null);
  }
});

test('pick, order and distribute should follow the seats and boards they name', () => {
  const state = makeState();
  const board1 = state.seats[1].battlefield[0].id;
  const board2 = state.seats[2].battlefield[0].id;
  const hand = state.seats[0].hand![0].id;

  assert.deepEqual(actionView(state, prompt('pick', { objects: [board1], seats: [], shown: [], min: 1, max: 1 }), '0'), { kind: 'seat', index: 1 });
  assert.deepEqual(actionView(state, prompt('pick', { objects: [board1, board2], seats: [], shown: [], min: 1, max: 1 }), '0'), { kind: 'overview' });
  // The own hand is drawn only at the own table.
  assert.deepEqual(actionView(state, prompt('pick', { objects: [hand], seats: [], shown: [], min: 1, max: 1 }), '0'), { kind: 'seat', index: 0 });
  assert.equal(actionView(state, prompt('pick', { objects: ['not-on-board'], seats: [], shown: [], min: 1, max: 1 }), '0'), null);

  assert.deepEqual(actionView(state, prompt('order', { objects: [board1], shown: [] }), '0'), { kind: 'seat', index: 1 });
  assert.deepEqual(actionView(state, prompt('order', { objects: [board1, board2], shown: [] }), '0'), { kind: 'overview' });

  assert.deepEqual(actionView(state, prompt('distribute', { total: 5, among: [board1], min: 0 }), '0'), { kind: 'seat', index: 1 });
  assert.deepEqual(actionView(state, prompt('distribute', { total: 5, among: [board1, board2], min: 0 }), '0'), { kind: 'overview' });

  // Seat choices are as much a board as object choices.
  // Players are chosen from their names in the bands: they do not move the view.
  assert.equal(actionView(state, prompt('pick', { objects: [], seats: ['2'], shown: [], min: 1, max: 1 }), '0'), null);
  assert.equal(actionView(state, prompt('pick', { objects: [], seats: ['1', '2'], shown: [], min: 1, max: 1 }), '0'), null);
  assert.deepEqual(actionView(state, prompt('pick', { objects: [board1], seats: ['2'], shown: [], min: 1, max: 1 }), '0'), { kind: 'seat', index: 1 });
  assert.deepEqual(actionView(state, prompt('distribute', { total: 5, among: ['2'], min: 0 }), '0'), { kind: 'seat', index: 2 });
  assert.deepEqual(actionView(state, prompt('distribute', { total: 5, among: [board1, '2'], min: 0 }), '0'), { kind: 'overview' });
});

test('cycling order with players who lost includes them when the setting is not skipping', () => {
  const state = makeState();
  state.seats[2].lost = true;

  const seen: number[] = [];
  let view: TableView = { kind: 'seat', index: 0 };
  for (let i = 0; i < 4; i += 1) {
    view = cycleView(state, view, '0', 1);
    assert.equal(view.kind, 'seat');
    if (view.kind === 'seat') seen.push(view.index);
  }
  assert.deepEqual(seen, [1, 2, 3, 0]);
  assert.deepEqual(cycleView(state, { kind: 'seat', index: 0 }, '0', -1), { kind: 'seat', index: 3 });
  assert.deepEqual(cycleView(state, { kind: 'overview' }, '0', 1), { kind: 'seat', index: 0 });
});

test('the setting turned off leaves the view alone for idle and non-location prompts', () => {
  const state = makeState();
  assert.equal(actionView(state, null, '0'), null);
  assert.equal(actionView(state, prompt('yesNo', { yes: 'Yes', no: 'No' }), '0'), null);
  assert.equal(actionView(state, prompt('choice', { options: [{ key: 'a', label: 'A' }], min: 0, max: 1 }), '0'), null);
  assert.equal(actionView(state, prompt('number', { min: 0, max: 5 }), '0'), null);
  assert.equal(actionView(state, prompt('piles', { piles: [[], []], shown: [] }), '0'), null);
});

test('the player\'s own hand is drawn face up only at their own table', () => {
  const state = makeState();
  assert.equal(showsOwnHand({ kind: 'seat', index: 0 }, state, '0'), true);
  // Another player's table, and all the tables at once: that seat's sleeve backs, never the viewer's cards.
  assert.equal(showsOwnHand({ kind: 'seat', index: 2 }, state, '0'), false);
  assert.equal(showsOwnHand({ kind: 'overview' }, state, '0'), false);
  // A spectator has no hand; before the first snapshot there is nothing to draw.
  assert.equal(showsOwnHand({ kind: 'seat', index: 0 }, state, null), false);
  assert.equal(showsOwnHand({ kind: 'seat', index: 0 }, null, '0'), false);
});

test('a choice among the cards of the own hand is made at the own table', () => {
  const state = makeState();
  const discard = prompt('pick', { min: 1, max: 1, objects: ['hand-0'], seats: [], optional: false, shown: [] });
  assert.deepEqual(actionView(state, discard, '0'), { kind: 'seat', index: 0 });
  assert.deepEqual(actionView(state, prompt('order', { objects: ['hand-0'], shown: [] }), '0'), { kind: 'seat', index: 0 });
  // A choice on another table still goes there.
  assert.deepEqual(actionView(state, prompt('pick', { min: 1, max: 1, objects: ['board-2'], seats: [], optional: false, shown: [] }), '0'), { kind: 'seat', index: 2 });
});

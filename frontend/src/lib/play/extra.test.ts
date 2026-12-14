import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCost, formatCost, costSize, isPaid, helpsPay, payOne, canPay, maxX } from './cost.ts';
import { startSelection, keepSelection, togglePick, moveInOrder, answerFor } from './selection.ts';
import type { Prompt } from './protocol.ts';
import type { Selection } from './selection.ts';
import { indexState, matchMoves, seatChanges, originOf } from './diff.ts';
import type { Placed, ZoneName } from './diff.ts';
import type { GameObject, Seat, TableState } from './protocol.ts';

function sel(overrides: Partial<Selection> = {}): Selection {
  return { promptId: 'p1', picks: [], attacks: {}, defender: null, blocks: {}, armed: null, value: 0, keys: [], order: [], amounts: {}, ...overrides };
}

function pickPrompt(overrides: object = {}): Extract<Prompt, { kind: 'pick' }> {
  return { id: 'p1', text: '', source: null, cancellable: false, kind: 'pick', min: 1, max: 1, objects: ['a'], seats: [], optional: false, shown: [], ...overrides } as Extract<Prompt, { kind: 'pick' }>;
}

function choicePrompt(overrides: object = {}): Extract<Prompt, { kind: 'choice' }> {
  return { id: 'p1', text: '', source: null, cancellable: false, kind: 'choice', options: [{ key: 'a', label: 'A' }], min: 1, max: 1, ...overrides } as Extract<Prompt, { kind: 'choice' }>;
}

function numberPrompt(overrides: object = {}): Extract<Prompt, { kind: 'number' }> {
  return { id: 'p1', text: '', source: null, cancellable: false, kind: 'number', min: 0, max: 10, ...overrides } as Extract<Prompt, { kind: 'number' }>;
}

function attackersPrompt(overrides: object = {}): Extract<Prompt, { kind: 'attackers' }> {
  return { id: 'p1', text: '', source: null, cancellable: false, kind: 'attackers', canAttack: ['a', 'b'], defenders: ['d1', 'd2'], ...overrides } as Extract<Prompt, { kind: 'attackers' }>;
}

function blockersPrompt(overrides: object = {}): Extract<Prompt, { kind: 'blockers' }> {
  return { id: 'p1', text: '', source: null, cancellable: false, kind: 'blockers', canBlock: ['x', 'y'], attackers: ['a', 'b'], ...overrides } as Extract<Prompt, { kind: 'blockers' }>;
}

function orderPrompt(overrides: object = {}): Extract<Prompt, { kind: 'order' }> {
  return { id: 'p1', text: '', source: null, cancellable: false, kind: 'order', objects: ['a', 'b', 'c'], shown: [], ...overrides } as Extract<Prompt, { kind: 'order' }>;
}

function distributePrompt(overrides: object = {}): Extract<Prompt, { kind: 'distribute' }> {
  return { id: 'p1', text: '', source: null, cancellable: false, kind: 'distribute', total: 3, among: ['a', 'b', 'c'], min: 1, ...overrides } as Extract<Prompt, { kind: 'distribute' }>;
}

function mulliganPrompt(overrides: object = {}): Extract<Prompt, { kind: 'mulligan' }> {
  return { id: 'p1', text: '', source: null, cancellable: false, kind: 'mulligan', handSize: 7, ...overrides } as Extract<Prompt, { kind: 'mulligan' }>;
}

function obj(id: string, overrides: Partial<GameObject> = {}): GameObject {
  return {
    id,
    name: `Card ${id}`,
    faceDown: false,
    kind: 'card',
    typeLine: 'Creature',
    manaCost: '',
    rulesText: '',
    power: null,
    toughness: null,
    loyalty: null,
    owner: 's1',
    controller: 's1',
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

function seat(id: string, overrides: Partial<Seat> = {}): Seat {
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
    libraryCount: 0,
    sleeve: null,
    playmat: null,
    hand: null,
    battlefield: [],
    graveyard: [],
    exile: [],
    command: [],
    ...overrides,
  };
}

function state(overrides: Partial<TableState> = {}): TableState {
  return {
    stage: 'playing',
    turn: 1,
    phase: 'main1',
    step: 'main',
    activeSeat: 's1',
    prioritySeat: 's1',
    seats: [seat('s1'), seat('s2')],
    stack: [],
    combat: [],
    ...overrides,
  };
}

function placed(object: GameObject, seatId: string, zone: ZoneName, order: number): Placed {
  return { object, seat: seatId, zone, order };
}

test('parseCost returns empty cost for empty string', () => {
  assert.deepEqual(parseCost(''), { generic: 0, colored: [], x: 0 });
});

test('parseCost ignores text without mana symbols', () => {
  assert.deepEqual(parseCost('2W'), { generic: 0, colored: [], x: 0 });
});

test('parseCost reads generic mana', () => {
  assert.deepEqual(parseCost('{2}'), { generic: 2, colored: [], x: 0 });
});

test('parseCost reads coloured mana', () => {
  assert.deepEqual(parseCost('{W}{U}{B}{R}{G}'), { generic: 0, colored: ['W', 'U', 'B', 'R', 'G'], x: 0 });
});

test('parseCost reads colourless mana as C', () => {
  assert.deepEqual(parseCost('{C}'), { generic: 0, colored: ['C'], x: 0 });
});

test('parseCost reads mixed generic and coloured mana', () => {
  assert.deepEqual(parseCost('{2}{W}{B}'), { generic: 2, colored: ['W', 'B'], x: 0 });
});

test('parseCost is case insensitive', () => {
  assert.deepEqual(parseCost('{x}{w}'), { generic: 0, colored: ['W'], x: 1 });
});

test('parseCost reads large generic numbers', () => {
  assert.deepEqual(parseCost('{20}'), { generic: 20, colored: [], x: 0 });
});

test('parseCost reads X symbols', () => {
  assert.deepEqual(parseCost('{X}'), { generic: 0, colored: [], x: 1 });
});

test('parseCost reads multiple X alongside generic and coloured', () => {
  assert.deepEqual(parseCost('{X}{X}{2}{W}'), { generic: 2, colored: ['W'], x: 2 });
});

test('parseCost treats hybrid and phyrexian symbols as one generic each', () => {
  assert.deepEqual(parseCost('{W/U}{2/W}{P}'), { generic: 3, colored: [], x: 0 });
});

test('parseCost reads zero generic without creating cost', () => {
  assert.deepEqual(parseCost('{0}'), { generic: 0, colored: [], x: 0 });
});

test('formatCost returns empty for zero cost', () => {
  assert.equal(formatCost({ generic: 0, colored: [], x: 0 }), '');
});

test('formatCost writes coloured mana', () => {
  assert.equal(formatCost({ generic: 0, colored: ['W', 'B'], x: 0 }), '{W}{B}');
});

test('formatCost writes generic mana', () => {
  assert.equal(formatCost({ generic: 5, colored: [], x: 0 }), '{5}');
});

test('formatCost writes X before generic and coloured', () => {
  assert.equal(formatCost({ generic: 2, colored: ['W', 'B'], x: 1 }), '{X}{2}{W}{B}');
});

test('formatCost repeats X symbols', () => {
  assert.equal(formatCost({ generic: 0, colored: [], x: 2 }), '{X}{X}');
});

test('formatCost writes colourless mana as C', () => {
  assert.equal(formatCost({ generic: 0, colored: ['C'], x: 0 }), '{C}');
});

test('costSize adds generic and coloured', () => {
  assert.equal(costSize({ generic: 2, colored: ['W', 'B'], x: 0 }), 4);
});

test('costSize does not count X', () => {
  assert.equal(costSize({ generic: 0, colored: [], x: 3 }), 0);
});

test('isPaid is true for an empty fixed cost', () => {
  assert.equal(isPaid({ generic: 0, colored: [], x: 0 }), true);
});

test('isPaid is false when generic or coloured remains', () => {
  assert.equal(isPaid({ generic: 1, colored: [], x: 0 }), false);
  assert.equal(isPaid({ generic: 0, colored: ['W'], x: 0 }), false);
});

test('helpsPay returns true while generic remains', () => {
  assert.equal(helpsPay({ generic: 2, colored: [], x: 0 }, 'W'), true);
  assert.equal(helpsPay({ generic: 2, colored: [], x: 0 }, 'C'), true);
});

test('helpsPay matches coloured symbols', () => {
  const cost = { generic: 0, colored: ['W', 'B'], x: 0 };
  assert.equal(helpsPay(cost, 'W'), true);
  assert.equal(helpsPay(cost, 'U'), false);
});

test('payOne spends matching coloured before generic', () => {
  const result = payOne({ generic: 2, colored: ['W'], x: 0 }, 'W');
  assert.equal(result.used, true);
  assert.deepEqual(result.cost, { generic: 2, colored: [], x: 0 });
});

test('payOne spends generic when no coloured matches', () => {
  const result = payOne({ generic: 2, colored: [], x: 0 }, 'U');
  assert.equal(result.used, true);
  assert.deepEqual(result.cost, { generic: 1, colored: [], x: 0 });
});

test('payOne leaves cost unchanged when mana cannot be used', () => {
  const cost = { generic: 0, colored: ['W'], x: 0 };
  const result = payOne(cost, 'U');
  assert.equal(result.used, false);
  assert.deepEqual(result.cost, cost);
});

test('payOne spends one of duplicate coloured symbols', () => {
  const result = payOne({ generic: 0, colored: ['W', 'W'], x: 0 }, 'W');
  assert.equal(result.used, true);
  assert.deepEqual(result.cost, { generic: 0, colored: ['W'], x: 0 });
});

test('payOne preserves X', () => {
  const result = payOne({ generic: 0, colored: ['W'], x: 3 }, 'W');
  assert.equal(result.used, true);
  assert.deepEqual(result.cost, { generic: 0, colored: [], x: 3 });
});

test('canPay accepts enough mana', () => {
  assert.equal(canPay({ generic: 2, colored: ['W', 'B'], x: 0 }, ['W', 'B', 'R', 'R']), true);
});

test('canPay rejects missing coloured mana', () => {
  assert.equal(canPay({ generic: 2, colored: ['W', 'B'], x: 0 }, ['W', 'R', 'R', 'R']), false);
});

test('canPay rejects not enough generic mana', () => {
  assert.equal(canPay({ generic: 3, colored: ['W'], x: 0 }, ['W', 'R']), false);
});

test('canPay needs each duplicate coloured symbol', () => {
  assert.equal(canPay({ generic: 0, colored: ['W', 'W'], x: 0 }, ['W', 'R']), false);
});

test('maxX returns -1 for a cost with no X', () => {
  assert.equal(maxX({ generic: 0, colored: ['W'], x: 0 }, ['W', 'R']), -1);
});

test('maxX finds largest X from spare mana', () => {
  assert.equal(maxX({ generic: 0, colored: [], x: 1 }, ['R', 'G', 'B']), 3);
});

test('maxX accounts for fixed cost', () => {
  assert.equal(maxX({ generic: 1, colored: [], x: 1 }, ['R', 'G', 'B', 'W']), 3);
});

test('maxX divides by the number of X symbols', () => {
  assert.equal(maxX({ generic: 0, colored: [], x: 2 }, ['R', 'G', 'B', 'W', 'U']), 2);
});

test('maxX returns -1 when base cost cannot be paid', () => {
  assert.equal(maxX({ generic: 3, colored: ['W'], x: 1 }, ['W', 'R']), -1);
});

test('startSelection returns empty defaults for null prompt', () => {
  assert.deepEqual(startSelection(null), {
    promptId: null,
    picks: [],
    attacks: {},
    defender: null,
    blocks: {},
    armed: null,
    value: 0,
    keys: [],
    order: [],
    amounts: {},
  });
});

test('startSelection starts number prompts at minimum', () => {
  const selection = startSelection(numberPrompt({ min: 3, max: 7 }));
  assert.equal(selection.value, 3);
});

test('startSelection starts attackers with first defender', () => {
  const selection = startSelection(attackersPrompt({ defenders: ['s1', 'o1'] }));
  assert.equal(selection.defender, 's1');
});

test('startSelection copies order prompt objects', () => {
  const selection = startSelection(orderPrompt({ objects: ['a', 'b', 'c'] }));
  assert.deepEqual(selection.order, ['a', 'b', 'c']);
});

test('startSelection puts extra distribute amount on first target', () => {
  const selection = startSelection(distributePrompt({ total: 5, among: ['a', 'b', 'c'], min: 1 }));
  assert.deepEqual(selection.amounts, { a: 3, b: 1, c: 1 });
});

test('startSelection distributes exact minimum total evenly', () => {
  const selection = startSelection(distributePrompt({ total: 3, among: ['a', 'b', 'c'], min: 1 }));
  assert.deepEqual(selection.amounts, { a: 1, b: 1, c: 1 });
});

test('keepSelection clamps number selections', () => {
  const prompt = numberPrompt({ min: 2, max: 5 });
  assert.equal(keepSelection(prompt, sel({ value: 1 })).value, 2);
  assert.equal(keepSelection(prompt, sel({ value: 9 })).value, 5);
  assert.equal(keepSelection(prompt, sel({ value: 3 })).value, 3);
});

test('keepSelection keeps legal picks and caps to max', () => {
  const prompt = pickPrompt({ min: 1, max: 2, objects: ['a', 'b'], seats: [], optional: false, shown: [] });
  const next = keepSelection(prompt, sel({ picks: ['a', 'x', 'b', 'c'] }));
  assert.deepEqual(next.picks, ['a', 'b']);
});

test('keepSelection keeps legal choice keys and caps to max', () => {
  const prompt = choicePrompt({ options: [{ key: 'x', label: 'X' }, { key: 'y', label: 'Y' }], min: 1, max: 2 });
  const next = keepSelection(prompt, sel({ keys: ['x', 'z', 'y', 'x'] }));
  assert.deepEqual(next.keys, ['x', 'y']);
});

test('keepSelection filters attackers and keeps a legal defender', () => {
  const prompt = attackersPrompt({ canAttack: ['a'], defenders: ['d1', 'd2'] });
  const next = keepSelection(prompt, sel({ attacks: { a: 'd1', b: 'd2', c: 'd1' }, defender: 'd2' }));
  assert.deepEqual(next.attacks, { a: 'd1' });
  assert.equal(next.defender, 'd2');
});

test('keepSelection resets an illegal attacker defender to first defender', () => {
  const prompt = attackersPrompt({ defenders: ['d1', 'd2'] });
  const next = keepSelection(prompt, sel({ defender: 'dX' }));
  assert.equal(next.defender, 'd1');
});

test('keepSelection filters blockers by legality', () => {
  const prompt = blockersPrompt({ canBlock: ['x', 'y'], attackers: ['a', 'b'] });
  const next = keepSelection(prompt, sel({ blocks: { x: 'a', y: 'c', z: 'b' } }));
  assert.deepEqual(next.blocks, { x: 'a' });
});

test('keepSelection keeps a valid order', () => {
  const prompt = orderPrompt({ objects: ['a', 'b', 'c'] });
  assert.deepEqual(keepSelection(prompt, sel({ order: ['c', 'b', 'a'] })).order, ['c', 'b', 'a']);
});

test('keepSelection resets an invalid order', () => {
  const prompt = orderPrompt({ objects: ['a', 'b', 'c'] });
  assert.deepEqual(keepSelection(prompt, sel({ order: ['a', 'b'] })).order, ['a', 'b', 'c']);
});

test('keepSelection keeps distribute amounts for the same among targets', () => {
  const prompt = distributePrompt({ total: 4, among: ['a', 'b'], min: 1 });
  assert.deepEqual(keepSelection(prompt, sel({ amounts: { a: 1, b: 3 } })).amounts, { a: 1, b: 3 });
});

test('keepSelection resets distribute amounts when targets differ', () => {
  const prompt = distributePrompt({ total: 4, among: ['a', 'b'], min: 1 });
  assert.deepEqual(keepSelection(prompt, sel({ amounts: { a: 3, x: 1 } })).amounts, { a: 3, b: 1 });
});

test('togglePick adds a new id', () => {
  assert.deepEqual(togglePick([], 'a', 2), ['a']);
});

test('togglePick removes an existing id', () => {
  assert.deepEqual(togglePick(['a', 'b'], 'a', 2), ['b']);
});

test('togglePick replaces when only one pick is allowed', () => {
  assert.deepEqual(togglePick(['a'], 'b', 1), ['b']);
});

test('togglePick refuses to exceed maximum', () => {
  assert.deepEqual(togglePick(['a', 'b'], 'c', 2), ['a', 'b']);
});

test('moveInOrder moves an object down', () => {
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'a', 1), ['b', 'a', 'c']);
});

test('moveInOrder moves an object up', () => {
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'c', -1), ['a', 'c', 'b']);
});

test('moveInOrder ignores unknown ids and edges', () => {
  assert.deepEqual(moveInOrder(['a', 'b'], 'x', 1), ['a', 'b']);
  assert.deepEqual(moveInOrder(['a', 'b'], 'a', -1), ['a', 'b']);
  assert.deepEqual(moveInOrder(['a', 'b'], 'b', 1), ['a', 'b']);
});

test('answerFor requires enough picks for a required pick prompt', () => {
  const prompt = pickPrompt({ min: 1, max: 2, objects: ['a', 'b'], seats: [], optional: false, shown: [] });
  assert.equal(answerFor(prompt, sel({ picks: [] })), null);
  assert.deepEqual(answerFor(prompt, sel({ picks: ['a'] })), { kind: 'pick', ids: ['a'] });
});

test('answerFor allows zero picks for an optional pick prompt and enforces min once chosen', () => {
  const prompt = pickPrompt({ min: 2, max: 3, objects: ['a', 'b', 'c'], seats: [], optional: true, shown: [] });
  assert.deepEqual(answerFor(prompt, sel({ picks: [] })), { kind: 'pick', ids: [] });
  assert.equal(answerFor(prompt, sel({ picks: ['a'] })), null);
  assert.deepEqual(answerFor(prompt, sel({ picks: ['a', 'b'] })), { kind: 'pick', ids: ['a', 'b'] });
});

test('answerFor handles choice selections', () => {
  const prompt = choicePrompt({ options: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }], min: 0, max: 1 });
  assert.deepEqual(answerFor(prompt, sel({ keys: [] })), { kind: 'choice', keys: [] });
  assert.deepEqual(answerFor(prompt, sel({ keys: ['a'] })), { kind: 'choice', keys: ['a'] });
});

test('answerFor handles number selections', () => {
  const prompt = numberPrompt({ min: 0, max: 5 });
  assert.deepEqual(answerFor(prompt, sel({ value: 2 })), { kind: 'number', value: 2 });
  assert.equal(answerFor(prompt, sel({ value: 5.5 })), null);
  assert.equal(answerFor(prompt, sel({ value: -1 })), null);
  assert.equal(answerFor(prompt, sel({ value: 6 })), null);
});

test('answerFor builds attacker answers', () => {
  const prompt = attackersPrompt({ canAttack: ['a', 'b'], defenders: ['d1', 'd2'] });
  assert.deepEqual(answerFor(prompt, sel({ attacks: { a: 'd1', b: 'd2' } })), {
    kind: 'attackers',
    attacks: [{ attacker: 'a', defender: 'd1' }, { attacker: 'b', defender: 'd2' }],
  });
});

test('answerFor builds blocker answers', () => {
  const prompt = blockersPrompt({ canBlock: ['x', 'y'], attackers: ['a', 'b'] });
  assert.deepEqual(answerFor(prompt, sel({ blocks: { x: 'a', y: 'b' } })), {
    kind: 'blockers',
    blocks: [{ blocker: 'x', attacker: 'a' }, { blocker: 'y', attacker: 'b' }],
  });
});

test('answerFor handles order answers', () => {
  const prompt = orderPrompt({ objects: ['a', 'b', 'c'] });
  assert.deepEqual(answerFor(prompt, sel({ order: ['c', 'b', 'a'] })), { kind: 'order', ids: ['c', 'b', 'a'] });
  assert.equal(answerFor(prompt, sel({ order: ['a', 'b'] })), null);
});

test('answerFor handles distribute answers', () => {
  const prompt = distributePrompt({ total: 5, among: ['a', 'b'], min: 1 });
  assert.deepEqual(answerFor(prompt, sel({ amounts: { a: 4, b: 1 } })), { kind: 'distribute', amounts: { a: 4, b: 1 } });
  assert.equal(answerFor(prompt, sel({ amounts: { a: 3, b: 1 } })), null);
  assert.equal(answerFor(prompt, sel({ amounts: { a: 5, b: 0 } })), null);
});

test('answerFor returns null for mulligan by default', () => {
  assert.equal(answerFor(mulliganPrompt({ handSize: 7 }), sel()), null);
});

test('indexState returns an empty map for an empty table', () => {
  const map = indexState(state({ seats: [], stack: [] }));
  assert.equal(map.size, 0);
});

test('indexState places stack objects at the top first', () => {
  const top = obj('top', { controller: 's2' });
  const bottom = obj('bottom', { controller: 's2' });
  const map = indexState(state({ seats: [], stack: [top, bottom] }));
  assert.equal(map.get('top')?.seat, 's2');
  assert.equal(map.get('top')?.zone, 'stack');
  assert.equal(map.get('top')?.order, 0);
  assert.equal(map.get('bottom')?.order, 1);
});

test('indexState places objects from all seat zones', () => {
  const handObj = obj('h');
  const battleObj = obj('b');
  const graveObj = obj('g');
  const exileObj = obj('e');
  const commandObj = obj('c');
  const s1 = seat('s1', {
    hand: [handObj],
    battlefield: [battleObj],
    graveyard: [graveObj],
    exile: [exileObj],
    command: [commandObj],
  });
  const map = indexState(state({ seats: [s1], stack: [] }));
  assert.equal(map.size, 5);
  assert.equal(map.get('h')?.zone, 'hand');
  assert.equal(map.get('b')?.zone, 'battlefield');
  assert.equal(map.get('g')?.zone, 'graveyard');
  assert.equal(map.get('e')?.zone, 'exile');
  assert.equal(map.get('c')?.zone, 'command');
});

test('indexState preserves order within a seat zone', () => {
  const s1 = seat('s1', { battlefield: [obj('b1'), obj('b2')] });
  const map = indexState(state({ seats: [s1], stack: [] }));
  assert.equal(map.get('b1')?.order, 0);
  assert.equal(map.get('b2')?.order, 1);
});

test('indexState uses controller as seat for stack objects', () => {
  const card = obj('s', { controller: 's2' });
  const map = indexState(state({ seats: [], stack: [card] }));
  assert.equal(map.get('s')?.seat, 's2');
});

test('matchMoves returns empty for empty maps', () => {
  assert.equal(matchMoves(new Map(), new Map()).size, 0);
});

test('matchMoves ignores objects that kept the same id', () => {
  const before = new Map([['o1', placed(obj('o1'), 's1', 'hand', 0)]]);
  const after = new Map([['o1', placed(obj('o1'), 's1', 'battlefield', 0)]]);
  assert.equal(matchMoves(before, after).size, 0);
});

test('matchMoves pairs a moved card with a changed id', () => {
  const before = new Map([['o1', placed(obj('o1', { name: 'Goblin' }), 's1', 'hand', 0)]]);
  const after = new Map([['o2', placed(obj('o2', { name: 'Goblin' }), 's1', 'battlefield', 0)]]);
  assert.deepEqual([...matchMoves(before, after).entries()], [['o2', 'o1']]);
});

test('matchMoves pairs moved tokens with changed ids', () => {
  const before = new Map([['t1', placed(obj('t1', { name: 'Goblin', kind: 'token' }), 's1', 'battlefield', 0)]]);
  const after = new Map([['t2', placed(obj('t2', { name: 'Goblin', kind: 'token' }), 's2', 'battlefield', 0)]]);
  assert.deepEqual([...matchMoves(before, after).entries()], [['t2', 't1']]);
});

test('matchMoves pairs identical cards in order', () => {
  const before = new Map([
    ['o1', placed(obj('o1', { name: 'Goblin' }), 's1', 'hand', 0)],
    ['o2', placed(obj('o2', { name: 'Goblin' }), 's1', 'hand', 1)],
  ]);
  const after = new Map([
    ['n1', placed(obj('n1', { name: 'Goblin' }), 's1', 'battlefield', 0)],
    ['n2', placed(obj('n2', { name: 'Goblin' }), 's1', 'battlefield', 1)],
  ]);
  assert.deepEqual([...matchMoves(before, after).entries()], [['n1', 'o1'], ['n2', 'o2']]);
});

test('matchMoves ignores hidden objects without names', () => {
  const before = new Map([['h1', placed(obj('h1', { name: '' }), 's1', 'hand', 0)]]);
  const after = new Map([['h2', placed(obj('h2', { name: '' }), 's1', 'battlefield', 0)]]);
  assert.equal(matchMoves(before, after).size, 0);
});

test('matchMoves ignores abilities as continuations of cards', () => {
  const before = new Map([['c1', placed(obj('c1', { name: 'Goblin' }), 's1', 'battlefield', 0)]]);
  const after = new Map([['a1', placed(obj('a1', { name: 'Goblin', kind: 'ability' }), 's1', 'stack', 0)]]);
  assert.equal(matchMoves(before, after).size, 0);
});

test('matchMoves ignores abilities on both sides', () => {
  const before = new Map([['a1', placed(obj('a1', { name: 'Trigger', kind: 'ability' }), 's1', 'stack', 0)]]);
  const after = new Map([['a2', placed(obj('a2', { name: 'Trigger', kind: 'ability' }), 's1', 'stack', 0)]]);
  assert.equal(matchMoves(before, after).size, 0);
});

test('matchMoves leaves vanished objects unmatched', () => {
  const before = new Map([['o1', placed(obj('o1', { name: 'Goblin' }), 's1', 'hand', 0)]]);
  assert.equal(matchMoves(before, new Map()).size, 0);
});

test('matchMoves leaves new objects unmatched', () => {
  const after = new Map([['o1', placed(obj('o1', { name: 'Goblin' }), 's1', 'battlefield', 0)]]);
  assert.equal(matchMoves(new Map(), after).size, 0);
});

test('seatChanges returns empty without a previous state', () => {
  assert.deepEqual(seatChanges(null, state({ seats: [seat('s1', { life: 15 })] })), []);
});

test('seatChanges returns empty when nothing changed', () => {
  const before = state({ seats: [seat('s1', { life: 20, lost: false })] });
  const after = state({ seats: [seat('s1', { life: 20, lost: false })] });
  assert.deepEqual(seatChanges(before, after), []);
});

test('seatChanges reports life loss and newly lost seats', () => {
  const before = state({
    seats: [
      seat('s1', { life: 20, lost: false }),
      seat('s2', { life: 15, lost: false }),
    ],
  });
  const after = state({
    seats: [
      seat('s1', { life: 16, lost: false }),
      seat('s2', { life: 15, lost: true }),
    ],
  });
  assert.deepEqual(seatChanges(before, after), [
    { seat: 's1', life: -4, lost: false },
    { seat: 's2', life: 0, lost: true },
  ]);
});

test('seatChanges reports life gain', () => {
  const before = state({ seats: [seat('s1', { life: 10 })] });
  const after = state({ seats: [seat('s1', { life: 14 })] });
  assert.deepEqual(seatChanges(before, after), [{ seat: 's1', life: 4, lost: false }]);
});

test('seatChanges ignores seats present only after', () => {
  const before = state({ seats: [seat('s1')] });
  const after = state({ seats: [seat('s1'), seat('s2')] });
  assert.deepEqual(seatChanges(before, after), []);
});

test('originOf chooses hidden hand when hand count shrank', () => {
  const before = state({ seats: [seat('s1', { handCount: 4, libraryCount: 40 })] });
  const after = state({ seats: [seat('s1', { handCount: 3, libraryCount: 40 })] });
  assert.deepEqual(originOf(placed(obj('o1'), 's1', 'battlefield', 0), before, after), { seat: 's1', from: 'hand' });
});

test('originOf chooses library when library shrank and hand did not', () => {
  const before = state({ seats: [seat('s1', { handCount: 3, libraryCount: 40 })] });
  const after = state({ seats: [seat('s1', { handCount: 3, libraryCount: 39 })] });
  assert.deepEqual(originOf(placed(obj('o1'), 's1', 'battlefield', 0), before, after), { seat: 's1', from: 'library' });
});

test('originOf treats a card appearing in hand as coming from library', () => {
  const before = state({ seats: [seat('s1', { handCount: 3, libraryCount: 40 })] });
  const after = state({ seats: [seat('s1', { handCount: 3, libraryCount: 39 })] });
  assert.deepEqual(originOf(placed(obj('h1'), 's1', 'hand', 0), before, after), { seat: 's1', from: 'library' });
});

test('originOf uses controller for stack objects', () => {
  const before = state({
    seats: [
      seat('s1', { handCount: 3, libraryCount: 40 }),
      seat('s2', { handCount: 4, libraryCount: 40 }),
    ],
  });
  const after = state({
    seats: [
      seat('s1', { handCount: 3, libraryCount: 40 }),
      seat('s2', { handCount: 3, libraryCount: 40 }),
    ],
  });
  const card = obj('o1', { controller: 's2' });
  assert.deepEqual(originOf(placed(card, 's1', 'stack', 0), before, after), { seat: 's2', from: 'hand' });
});

test('originOf defaults to hand without earlier state', () => {
  const after = state({ seats: [seat('s1', { handCount: 3, libraryCount: 40 })] });
  assert.deepEqual(originOf(placed(obj('o1'), 's1', 'battlefield', 0), null, after), { seat: 's1', from: 'hand' });
});

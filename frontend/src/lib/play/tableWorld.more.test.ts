import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameObject } from './protocol.ts';
import { attackRow, CARD_RATIO, FIELD_W, MAT_D, MAT_W, MAX_CARD, matToTable, planMat, seatSpots, tableRadius, tableToMat } from './tableWorld.ts';
import type { MatInput } from './tableWorld.ts';

let nextId = 0;
const card = (overrides: Partial<GameObject> = {}): GameObject => {
  const id = overrides.id ?? `c${++nextId}`;
  const owner = overrides.owner ?? 'p0';
  return {
    id,
    name: 'Creature',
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

const input = (battlefield: GameObject[] = [], extra: Partial<MatInput> = {}): MatInput => ({
  battlefield,
  command: [],
  graveyardCount: 0,
  exileCount: 0,
  libraryCount: 0,
  handBacks: 0,
  stepping: new Set<string>(),
  away: new Set<string>(),
  ...extra,
});

test('seat layouts at 2, 3, 5, 8 and 11 seats fit on the table and mats do not overlap', () => {
  for (const count of [2, 3, 5, 8, 11]) {
    for (const you of [0, -1, count - 1]) {
      const spots = seatSpots(count, you);
      assert.equal(spots.length, count);
      const reach = tableRadius(count);
      const corners: [number, number][] = [
        [-MAT_W / 2, -MAT_D / 2],
        [MAT_W / 2, -MAT_D / 2],
        [-MAT_W / 2, MAT_D / 2],
        [MAT_W / 2, MAT_D / 2],
      ];
      for (const spot of spots) {
        for (const [u, v] of corners) {
          const at = matToTable(spot, u, v);
          assert.ok(Math.hypot(at.x, at.z) <= reach, `${count} seats, you ${you}: corner off table`);
          const on = tableToMat(spots.filter((other) => other.index !== spot.index), at.x, at.z);
          assert.equal(on, null, `${count} seats, you ${you}: mats overlap at ${on?.index}`);
        }
      }
      const localIndex = you < 0 ? 0 : you;
      const local = spots[localIndex]!;
      assert.ok(local, 'local spot exists');
      assert.ok(Math.abs(local.x) < 1e-9 && local.z > 0);
    }
  }
});

test('a seat with no cards is an empty mat', () => {
  const plan = planMat(input());
  assert.equal(plan.cards.length, 0);
  assert.equal(plan.hand.length, 0);
  assert.equal(plan.zones.some((zone) => zone.filled), false);
  for (const pile of Object.values(plan.piles)) {
    assert.ok(pile.u >= -MAT_W / 2 && pile.u <= MAT_W / 2);
    assert.ok(pile.v >= -MAT_D / 2 && pile.v <= MAT_D / 2);
  }
});

test('tapped cards take their rotated width', () => {
  const tapped = card({ id: 'tapped', tapped: true });
  const untapped = card({ id: 'untapped', tapped: false });
  const plan = planMat(input([tapped, untapped]));
  const a = plan.cards.find((c) => c.id === 'tapped')!;
  const b = plan.cards.find((c) => c.id === 'untapped')!;
  assert.ok(a.tapped);
  assert.ok(!b.tapped);
  assert.ok(Math.abs(a.s - b.s) < 1e-9);
  const aHalf = (a.tapped ? CARD_RATIO : 1) * a.s / 2;
  const bHalf = (b.tapped ? CARD_RATIO : 1) * b.s / 2;
  assert.ok(aHalf > bHalf);
});

test('very many distinct permanents stay inside the mat and overlap once at minimum size', () => {
  const creatures = Array.from({ length: 30 }, (_, index) => card({ id: `crowd-${index}`, name: `Creature ${index}` }));
  const plan = planMat(input(creatures));
  assert.equal(plan.cards.length, 30);
  const sorted = [...plan.cards].sort((a, b) => a.u - b.u);
  for (const card of sorted) {
    const uHalf = (card.tapped ? CARD_RATIO : 1) * card.s / 2;
    const vHalf = (card.tapped ? 1 : CARD_RATIO) * card.s / 2;
    assert.ok(card.u - uHalf >= -MAT_W / 2 - 1e-9, `${card.id} u0`);
    assert.ok(card.u + uHalf <= MAT_W / 2 + 1e-9, `${card.id} u1`);
    assert.ok(card.v - vHalf >= -MAT_D / 2 - 1e-9, `${card.id} v0`);
    assert.ok(card.v + vHalf <= MAT_D / 2 + 1e-9, `${card.id} v1`);
  }
  let overlapCount = 0;
  for (let index = 1; index < sorted.length; index += 1) {
    const a = sorted[index - 1];
    const b = sorted[index];
    const aHalf = (a.tapped ? CARD_RATIO : 1) * a.s / 2;
    const bHalf = (b.tapped ? CARD_RATIO : 1) * b.s / 2;
    if (a.u + aHalf > b.u - bHalf) overlapCount += 1;
  }
  assert.ok(overlapCount > 0, 'distinct permanents overlap when the row is too crowded');
});

test('attack row places one and many attackers ordered, non-overlapping, in front of the mat', () => {
  for (const count of [1, 2, 7, 13]) {
    const row = attackRow(count);
    assert.equal(row.length, count);
    for (let index = 1; index < row.length; index += 1) assert.ok(row[index].u > row[index - 1].u);
    const expectedS = Math.min(MAX_CARD, (FIELD_W + 2) / Math.max(1, count * 1.12));
    const first = row[0]!;
    assert.ok(Math.abs(first.s - expectedS) < 1e-9);
    for (const place of row) {
      assert.ok(place.u - place.s / 2 >= -MAT_W / 2 - 1e-9);
      assert.ok(place.u + place.s / 2 <= MAT_W / 2 + 1e-9);
      assert.ok(place.v - (place.s * CARD_RATIO) / 2 > MAT_D / 2, 'attackers stand beyond the front edge');
      assert.ok(place.s <= MAX_CARD + 1e-9);
    }
    if (row.length > 1) {
      const second = row[1]!;
      const step = second.u - first.u;
      assert.ok(step > first.s, 'adjacent attacker centers are separated by more than card width');
    }
  }
});

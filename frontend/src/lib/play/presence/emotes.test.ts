import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EMOTES,
  EMOTE_BY_ID,
  canEmote,
  canMove,
  emptyCooldowns,
  emoteDuration,
  emoteMotion,
  emotesInGroup,
  MOVE_MIN_GAP_MS,
  noteEmote,
} from './emotes.ts';
import type { Cooldowns } from './emotes.ts';

const GROUPS = ['greeting', 'praise', 'taunt', 'thinking', 'hurry', 'sorry'] as const;

test('catalogue has 24 emotes', () => {
  assert.equal(EMOTES.length, 24);
});

test('catalogue has four emotes in each group', () => {
  for (const group of GROUPS) {
    assert.equal(EMOTES.filter((emote) => emote.group === group).length, 4, group);
  }
});

test('emote ids are unique and lowerCamelCase', () => {
  assert.equal(new Set(EMOTES.map((emote) => emote.id)).size, EMOTES.length);
  for (const emote of EMOTES) {
    assert.match(emote.id, /^[a-z][A-Za-z0-9]*$/);
  }
});

test('all strings are non-empty and avoid exclamation marks and dashes', () => {
  const emDash = String.fromCharCode(0x2014);
  const enDash = String.fromCharCode(0x2013);
  for (const emote of EMOTES) {
    const strings = [emote.id, emote.group, emote.label.en, emote.label.pt, emote.hint.en, emote.hint.pt, emote.icon, emote.motion];
    for (const value of strings) {
      assert.ok(value.length > 0, `${emote.id} has an empty string`);
      assert.ok(!value.includes('!'), `${emote.id} has an exclamation mark`);
      assert.ok(!value.includes(emDash), `${emote.id} has an em dash`);
      assert.ok(!value.includes(enDash), `${emote.id} has an en dash`);
    }
  }
});

test('labels are one to three words in both languages', () => {
  for (const emote of EMOTES) {
    for (const label of [emote.label.en, emote.label.pt]) {
      const words = label.trim().split(/\s+/);
      assert.ok(words.length >= 1 && words.length <= 3, `${emote.id} label has ${words.length} words`);
    }
  }
});

test('durations and cooldowns are within the required ranges', () => {
  for (const emote of EMOTES) {
    assert.ok(emote.durationMs >= 900 && emote.durationMs <= 2600, `${emote.id} duration`);
    assert.ok(emote.cooldownMs >= 1500 && emote.cooldownMs <= 6000, `${emote.id} cooldown`);
  }
});

test('known and unknown ids resolve through lookup helpers', () => {
  const known = EMOTES[0];
  assert.ok(known);
  assert.equal(EMOTE_BY_ID.get(known.id), known);
  assert.equal(emoteDuration(known.id), known.durationMs);
  assert.equal(emoteMotion(known.id), known.motion);
  assert.equal(emoteDuration('missing'), 1800);
  assert.equal(emoteMotion('missing'), 'hop');
  const greeting = emotesInGroup('greeting');
  assert.equal(greeting.length, 4);
  for (const emote of greeting) {
    assert.equal(emote.group, 'greeting');
  }
});

test('an emote respects its own cooldown', () => {
  const def = EMOTE_BY_ID.get('hello');
  assert.ok(def);
  const c = noteEmote(emptyCooldowns(), 'hello', 10_000);
  assert.deepEqual(canEmote(c, 'hello', 10_000 + 300), { ok: false, waitMs: def.cooldownMs - 300 });
  assert.deepEqual(canEmote(c, 'hello', 10_000 + def.cooldownMs), { ok: true });
});

test('four recent emotes block until the oldest leaves the ten second window', () => {
  const c: Cooldowns = { last: {}, recent: [91_000, 92_000, 93_000, 94_000] };
  assert.deepEqual(canEmote(c, 'hello', 100_000), { ok: false, waitMs: 1_000 });
  const three: Cooldowns = { last: {}, recent: [92_000, 93_000, 94_000] };
  assert.deepEqual(canEmote(three, 'hello', 100_000), { ok: true });
});

test('noteEmote records the emote, prunes old recent times, and does not mutate', () => {
  const before: Cooldowns = { last: {}, recent: [0, 9_000] };
  const after = noteEmote(before, 'hello', 10_000);
  assert.deepEqual(after.recent, [9_000, 10_000]);
  assert.equal(after.last['hello'], 10_000);
  assert.deepEqual(before.recent, [0, 9_000]);
  assert.deepEqual(before.last, {});
});

test('canMove respects the minimum move gap', () => {
  assert.equal(MOVE_MIN_GAP_MS, 250);
  assert.equal(canMove(null, 1_000), true);
  assert.equal(canMove(1_000, 1_249), false);
  assert.equal(canMove(1_000, 1_250), true);
  assert.equal(canMove(1_000, 2_000), true);
});

test('taunt and hurry emotes have longer cooldowns than the other groups', () => {
  const other = EMOTES.filter((emote) => emote.group !== 'taunt' && emote.group !== 'hurry');
  const tauntAndHurry = EMOTES.filter((emote) => emote.group === 'taunt' || emote.group === 'hurry');
  const otherMax = other.reduce((max, emote) => Math.max(max, emote.cooldownMs), 0);
  const tauntMin = tauntAndHurry.reduce((min, emote) => Math.min(min, emote.cooldownMs), Infinity);
  assert.ok(tauntMin > otherMax);
});

test('unknown emote ids are allowed until the recent window blocks them', () => {
  assert.deepEqual(canEmote(emptyCooldowns(), 'missing', 1_000), { ok: true });
  const c: Cooldowns = { last: {}, recent: [91_000, 92_000, 93_000, 94_000] };
  assert.deepEqual(canEmote(c, 'missing', 100_000), { ok: false, waitMs: 1_000 });
});

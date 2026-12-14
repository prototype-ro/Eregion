import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createPresence,
  syncSeats,
  sanitizeAct,
  applyEvent,
  applyReaction,
  tick,
  setMuted,
  isBusy,
  HOME_SPOT,
} from './store.ts';
import type { PresenceEvent } from './types.ts';

const seatA = 'seatA';
const seatB = 'seatB';
const seatC = 'seatC';

function event(seat: string, act: PresenceEvent['act']): PresenceEvent {
  return { seat, act, at: 1000 };
}

test('createPresence puts every avatar idle at home', () => {
  const state = createPresence([seatA, seatB], 0);
  assert.deepEqual(Object.keys(state.avatars), [seatA, seatB]);
  assert.deepEqual(state.muted, []);
  for (const seat of [seatA, seatB]) {
    const a = state.avatars[seat];
    assert.equal(a.seat, seat);
    assert.equal(a.at, seat);
    assert.deepEqual(a.spot, HOME_SPOT);
    assert.equal(a.activity, 'idle');
    assert.equal(a.from, null);
    assert.equal(a.fallen, false);
  }
});

test('syncSeats adds new seats', () => {
  const state0 = createPresence([seatA], 0);
  const state1 = syncSeats(state0, [seatA, seatB], 100);
  assert.ok(seatB in state1.avatars);
  assert.equal(state1.avatars[seatB].at, seatB);
  assert.equal(state1.avatars[seatB].activity, 'idle');
});

test('syncSeats removes departed seats and filters muted', () => {
  let state = createPresence([seatA, seatB], 0);
  state = setMuted(state, seatB, true);
  const state2 = syncSeats(state, [seatA], 200);
  assert.ok(!(seatB in state2.avatars));
  assert.deepEqual(state2.muted, []);
});

test('syncSeats sends home an avatar whose visited mat disappeared', () => {
  let state = createPresence([seatA, seatB], 0);
  state = applyEvent(state, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.1, v: 0.2 } }), 0);
  const state2 = syncSeats(state, [seatA], 500);
  const a = state2.avatars[seatA];
  assert.equal(a.at, seatA);
  assert.deepEqual(a.spot, HOME_SPOT);
  assert.equal(a.from, null);
  assert.equal(a.activity, 'idle');
});

test('sanitizeAct clamps spot values and validates move', () => {
  const act = sanitizeAct({ kind: 'move', to: seatB, spot: { u: 1.5, v: -0.2 } }, seatA, [seatA, seatB]);
  assert.deepEqual(act, { kind: 'move', to: seatB, spot: { u: 1, v: 0 } });
});

test('sanitizeAct uses default visiting spot for move to another seat', () => {
  const act = sanitizeAct({ kind: 'move', to: seatB }, seatA, [seatA, seatB]);
  assert.deepEqual(act, { kind: 'move', to: seatB, spot: { u: 0.5, v: 0.75 } });
});

test('sanitizeAct uses HOME_SPOT for move to own seat', () => {
  const act = sanitizeAct({ kind: 'move', to: seatA }, seatA, [seatA, seatB]);
  assert.deepEqual(act, { kind: 'move', to: seatA, spot: HOME_SPOT });
});

test('sanitizeAct rejects unknown kind', () => {
  assert.equal(sanitizeAct({ kind: 'jump' }, seatA, [seatA]), null);
});

test('sanitizeAct rejects unknown target seat', () => {
  assert.equal(sanitizeAct({ kind: 'move', to: 'ghost' }, seatA, [seatA]), null);
});

test('sanitizeAct rejects non-string emote id', () => {
  assert.equal(sanitizeAct({ kind: 'emote', id: 123 }, seatA, [seatA]), null);
});

test('sanitizeAct rejects id longer than 64 characters', () => {
  const longId = 'a'.repeat(65);
  assert.equal(sanitizeAct({ kind: 'emote', id: longId }, seatA, [seatA]), null);
});

test('sanitizeAct rejects NaN spot numbers', () => {
  assert.equal(sanitizeAct({ kind: 'move', to: seatB, spot: { u: NaN, v: 0.5 } }, seatA, [seatA, seatB]), null);
});

test('sanitizeAct accepts valid home, emote, point, knock', () => {
  assert.deepEqual(sanitizeAct({ kind: 'home' }, seatA, [seatA]), { kind: 'home' });
  assert.deepEqual(sanitizeAct({ kind: 'emote', id: 'hello' }, seatA, [seatA]), { kind: 'emote', id: 'hello' });
  assert.deepEqual(sanitizeAct({ kind: 'point', object: 'card1' }, seatA, [seatA]), { kind: 'point', object: 'card1' });
  assert.deepEqual(sanitizeAct({ kind: 'knock' }, seatA, [seatA]), { kind: 'knock' });
});

test('applyEvent move starts cross-mat walk of 900ms', () => {
  const state0 = createPresence([seatA, seatB], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.1, v: 0.2 } }), 0);
  const a = state1.avatars[seatA];
  assert.equal(a.at, seatB);
  assert.deepEqual(a.spot, { u: 0.1, v: 0.2 });
  assert.deepEqual(a.from, { at: seatA, spot: HOME_SPOT });
  assert.equal(a.activity, 'walk');
  assert.equal(a.walkEnd, 900);
  assert.equal(a.activityEnd, 900);
});

test('applyEvent move to same spot is a no-op and returns same state object', () => {
  const state0 = createPresence([seatA], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatA, spot: HOME_SPOT }), 0);
  assert.equal(state1, state0);
});

test('applyEvent same-mat move uses euclidean distance for duration', () => {
  const state0 = createPresence([seatA], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatA, spot: { u: 1, v: 1 } }), 0);
  const a = state1.avatars[seatA];
  const distance = Math.sqrt((1 - HOME_SPOT.u) ** 2 + (1 - HOME_SPOT.v) ** 2);
  const expected = Math.min(2600, Math.max(350, distance * 900));
  assert.ok(Math.abs(a.walkEnd - expected) < 0.001);
});

test('applyEvent same-mat tiny distance clamps to 350ms minimum', () => {
  const state0 = createPresence([seatA], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatA, spot: { u: HOME_SPOT.u + 0.01, v: HOME_SPOT.v } }), 0);
  const a = state1.avatars[seatA];
  assert.equal(a.walkEnd, 350);
});

test('applyEvent emote sets activity and clears pointing; tick expires it', () => {
  const state0 = createPresence([seatA], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'point', object: 'cardX' }), 0);
  const state2 = applyEvent(state1, event(seatA, { kind: 'emote', id: 'laugh' }), 100);
  const a2 = state2.avatars[seatA];
  assert.equal(a2.activity, 'emote');
  assert.equal(a2.emote, 'laugh');
  assert.equal(a2.pointing, null);
  assert.equal(a2.activityEnd, 100 + 1800);

  const state3 = tick(state2, 100 + 1800);
  assert.equal(state3.avatars[seatA].activity, 'idle');
  assert.equal(state3.avatars[seatA].emote, null);
  assert.equal(state3.avatars[seatA].activityEnd, 0);
});

test('tick returns the same object when idle', () => {
  const state0 = createPresence([seatA], 0);
  const state1 = tick(state0, 1000);
  assert.equal(state1, state0);
});

test('applyEvent ignores muted seats', () => {
  const state0 = createPresence([seatA], 0);
  const state1 = setMuted(state0, seatA, true);
  const state2 = applyEvent(state1, event(seatA, { kind: 'knock' }), 0);
  assert.equal(state2, state1);
});

test('applyEvent ignores fallen avatars', () => {
  const state0 = createPresence([seatA], 0);
  const state1 = applyReaction(state0, { kind: 'fall', seat: seatA }, 0);
  const state2 = applyEvent(state1, event(seatA, { kind: 'move', to: seatB }), 0);
  assert.equal(state2, state1);
});

test('applyReaction fall is terminal, clears emote/pointing, cancels walk', () => {
  let state = createPresence([seatA, seatB], 0);
  state = applyEvent(state, event(seatA, { kind: 'point', object: 'cardY' }), 0);
  state = applyEvent(state, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.2, v: 0.3 } }), 0);
  state = applyReaction(state, { kind: 'fall', seat: seatA }, 100);
  const a = state.avatars[seatA];
  assert.equal(a.fallen, true);
  assert.equal(a.activity, 'fall');
  assert.equal(a.activityEnd, Infinity);
  assert.equal(a.emote, null);
  assert.equal(a.pointing, null);
  assert.equal(a.from, null);
  assert.equal(a.walkEnd, 0);
});

test('applyReaction flinch is skipped when fallen', () => {
  let state = createPresence([seatA], 0);
  state = applyReaction(state, { kind: 'fall', seat: seatA }, 0);
  const state2 = applyReaction(state, { kind: 'flinch', seat: seatA, amount: 1 }, 100);
  assert.equal(state2, state);
});

test('applyReaction ready becomes 500ms cheer only when idle', () => {
  const state0 = createPresence([seatA], 0);
  const state1 = applyReaction(state0, { kind: 'ready', seat: seatA }, 0);
  assert.equal(state1.avatars[seatA].activity, 'cheer');
  assert.equal(state1.avatars[seatA].activityEnd, 500);

  const state2 = applyEvent(state0, event(seatA, { kind: 'knock' }), 0);
  const state3 = applyReaction(state2, { kind: 'ready', seat: seatA }, 0);
  assert.equal(state3.avatars[seatA].activity, 'knock');
});

test('setMuted mutes and sends avatar home instantly', () => {
  const state0 = createPresence([seatA, seatB], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.1, v: 0.2 } }), 0);
  const state2 = setMuted(state1, seatA, true);
  assert.ok(state2.muted.includes(seatA));
  const a = state2.avatars[seatA];
  assert.equal(a.at, seatA);
  assert.deepEqual(a.spot, HOME_SPOT);
  assert.equal(a.activity, 'idle');
  assert.equal(a.from, null);
  assert.equal(a.fallen, false);
});

test('isBusy returns true during walk and false when idle', () => {
  const state0 = createPresence([seatA, seatB], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.5, v: 0.75 } }), 0);
  assert.equal(isBusy(state1, seatA, 500), true);
  const state2 = tick(state1, 900);
  assert.equal(isBusy(state2, seatA, 900), false);
});

test('applyEvent emote during walk keeps walk fields and plays after arrival', () => {
  const state0 = createPresence([seatA, seatB], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.2, v: 0.3 } }), 0);
  const state2 = applyEvent(state1, event(seatA, { kind: 'emote', id: 'wave' }), 100);

  const walking = state2.avatars[seatA];
  assert.equal(walking.activity, 'walk');
  assert.deepEqual(walking.from, { at: seatA, spot: HOME_SPOT });
  assert.equal(walking.walkEnd, 900);
  assert.equal(walking.emote, 'wave');
  assert.equal(walking.pointing, null);
  assert.equal(walking.activityStart, 900);
  assert.equal(walking.activityEnd, 900 + 1800);

  const arrived = tick(state2, 900).avatars[seatA];
  assert.equal(arrived.activity, 'emote');
  assert.equal(arrived.from, null);
  assert.equal(arrived.emote, 'wave');
  assert.equal(arrived.activityStart, 900);
  assert.equal(arrived.activityEnd, 2700);

  const finished = tick(tick(state2, 900), 2700).avatars[seatA];
  assert.equal(finished.activity, 'idle');
  assert.equal(finished.emote, null);
  assert.equal(finished.activityEnd, 0);
});

test('applyEvent point during walk keeps walk fields and plays after arrival', () => {
  const state0 = createPresence([seatA, seatB], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.1, v: 0.2 } }), 0);
  const state2 = applyEvent(state1, event(seatA, { kind: 'point', object: 'card9' }), 200);

  const walking = state2.avatars[seatA];
  assert.equal(walking.activity, 'walk');
  assert.deepEqual(walking.from, { at: seatA, spot: HOME_SPOT });
  assert.equal(walking.pointing, 'card9');
  assert.equal(walking.emote, null);
  assert.equal(walking.activityStart, 900);
  assert.equal(walking.activityEnd, 900 + 4000);

  const arrived = tick(state2, 900).avatars[seatA];
  assert.equal(arrived.activity, 'point');
  assert.equal(arrived.pointing, 'card9');

  const finished = tick(tick(state2, 900), 900 + 4000).avatars[seatA];
  assert.equal(finished.activity, 'idle');
  assert.equal(finished.pointing, null);
});

test('applyEvent knock during walk keeps walk fields and plays after arrival', () => {
  const state0 = createPresence([seatA, seatB], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.2, v: 0.3 } }), 0);
  const state2 = applyEvent(state1, event(seatA, { kind: 'knock' }), 300);

  const walking = state2.avatars[seatA];
  assert.equal(walking.activity, 'walk');
  assert.deepEqual(walking.from, { at: seatA, spot: HOME_SPOT });
  assert.equal(walking.emote, null);
  assert.equal(walking.pointing, null);
  assert.equal(walking.activityStart, 900);
  assert.equal(walking.activityEnd, 900 + 900);

  const arrived = tick(state2, 900).avatars[seatA];
  assert.equal(arrived.activity, 'knock');
  assert.equal(arrived.emote, null);
  assert.equal(arrived.pointing, null);

  const finished = tick(tick(state2, 900), 1800).avatars[seatA];
  assert.equal(finished.activity, 'idle');
});

test('a second move during a pending emote clears the pending social', () => {
  const state0 = createPresence([seatA, seatB, seatC], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.2, v: 0.3 } }), 0);
  const state2 = applyEvent(state1, event(seatA, { kind: 'emote', id: 'wave' }), 100);
  const state3 = applyEvent(state2, event(seatA, { kind: 'move', to: seatC }), 200);

  const a = state3.avatars[seatA];
  assert.equal(a.activity, 'walk');
  assert.equal(a.emote, null);
  assert.equal(a.pointing, null);
  assert.equal(a.at, seatC);
  assert.deepEqual(a.spot, { u: 0.5, v: 0.75 });
  assert.deepEqual(a.from, { at: seatB, spot: { u: 0.2, v: 0.3 } });
  assert.equal(a.activityEnd, 200 + 900);
});

test('tick returns the same object while a walk is in progress', () => {
  const state0 = createPresence([seatA, seatB], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.2, v: 0.3 } }), 0);
  const state2 = tick(state1, 500);
  assert.equal(state2, state1);
});

test('isBusy is true throughout a walk with a pending emote', () => {
  const state0 = createPresence([seatA, seatB], 0);
  const state1 = applyEvent(state0, event(seatA, { kind: 'move', to: seatB, spot: { u: 0.2, v: 0.3 } }), 0);
  const state2 = applyEvent(state1, event(seatA, { kind: 'emote', id: 'wave' }), 100);
  assert.equal(isBusy(state2, seatA, 500), true);

  const arrived = tick(state2, 900);
  assert.equal(isBusy(arrived, seatA, 900), true);

  const finished = tick(arrived, 2700);
  assert.equal(isBusy(finished, seatA, 2700), false);
});

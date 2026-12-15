import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bow, charge, cheer, ease, fall, flinch, hop, knock, MOTION_FOR_EMOTE, poseOf, posesOf, shake, spin, spotToPoint, still, stomp, strideAt, walkPath, wave } from './motion.ts';
import type { AvatarState, MatBox } from './types.ts';

function approx(actual: number, expected: number, epsilon = 1e-9): void {
  assert.ok(Math.abs(actual - expected) < epsilon, `expected ${expected}, got ${actual}`);
}

function approxVec(actual: { x: number; y: number }, expected: { x: number; y: number }, epsilon = 1e-9): void {
  approx(actual.x, expected.x, epsilon);
  approx(actual.y, expected.y, epsilon);
}

function makeAvatar(overrides: Partial<AvatarState> = {}): AvatarState {
  return {
    seat: 'a',
    at: 'a',
    spot: { u: 0.5, v: 0.5 },
    from: null,
    walkStart: 0,
    walkEnd: 0,
    activity: 'idle',
    activityStart: 0,
    activityEnd: 0,
    emote: null,
    pointing: null,
    chargeToward: null,
    fallen: false,
    ...overrides,
  };
}

test('spotToPoint maps normalised spots into a mat box', () => {
  const mat: MatBox = { x: 10, y: 20, w: 100, h: 50 };
  approxVec(spotToPoint(mat, { u: 0, v: 0 }), { x: 10, y: 20 });
  approxVec(spotToPoint(mat, { u: 1, v: 1 }), { x: 110, y: 70 });
  approxVec(spotToPoint(mat, { u: 0.5, v: 0.5 }), { x: 60, y: 45 });
});

test('ease clamps and uses smoothstep', () => {
  assert.equal(ease(-1), 0);
  assert.equal(ease(0), 0);
  assert.equal(ease(0.5), 0.5);
  assert.equal(ease(1), 1);
  assert.equal(ease(2), 1);
});

test('walkPath returns exact endpoints and handles short walks', () => {
  const from = { x: 0, y: 0 };
  const to = { x: 10, y: 0 };
  const center = { x: 5, y: 5 };
  approxVec(walkPath(from, to, center, 0).position, from);
  approxVec(walkPath(from, to, center, 1).position, to);
  const short = { x: 1e-7, y: 0 };
  const shortPath = walkPath(from, short, center, 0.5);
  approxVec(shortPath.position, short);
  assert.equal(shortPath.heading, 0);
});

test('walkPath bulges away from the table centre', () => {
  const from = { x: 0, y: 0 };
  const to = { x: 10, y: 0 };
  const center = { x: 5, y: 5 };
  const mid = walkPath(from, to, center, 0.5).position;
  assert.ok(mid.y < 0);
});

test('walkPath heading follows the travel direction', () => {
  const from = { x: 0, y: 0 };
  const to = { x: 10, y: 0 };
  const center = { x: 5, y: 5 };
  approx(walkPath(from, to, center, 0.5).heading, 0);
});

test('strideAt cycles from covered distance', () => {
  approx(strideAt(4, 0.125, 1), 0.5);
  assert.equal(strideAt(3, 0, 1.5), 0);
  assert.equal(strideAt(-1, 0.5, 1), 0);
  assert.equal(strideAt(4, 0.5, 0), 0);
});

test('non-fall motion curves are neutral at endpoints', () => {
  const curves = [hop, spin, shake, bow, wave, stomp, still, knock, charge, flinch, cheer];
  for (const curve of curves) {
    for (const p of [0, 1]) {
      const motion = curve(p);
      assert.equal(motion.lift, 0);
      assert.equal(motion.tilt, 0);
      assert.equal(motion.squash, 1);
      assert.equal(motion.turn, 0);
    }
  }
});

test('motion curves stay within sane ranges', () => {
  const curves = [hop, spin, shake, bow, wave, stomp, still, knock, charge, flinch, cheer, fall];
  for (const curve of curves) {
    for (let i = 0; i <= 50; i += 1) {
      const motion = curve(i / 50);
      assert.ok(Number.isFinite(motion.lift));
      assert.ok(Number.isFinite(motion.tilt));
      assert.ok(Number.isFinite(motion.squash));
      assert.ok(Number.isFinite(motion.turn));
      assert.ok(motion.lift >= 0 && motion.lift <= 0.6);
      assert.ok(motion.squash >= 0.7 && motion.squash <= 1.3);
      assert.ok(Math.abs(motion.tilt) <= Math.PI / 2);
    }
  }
});

test('fall ends lying down and stays there', () => {
  const end = fall(1);
  assert.equal(end.tilt, Math.PI / 2);
  assert.equal(end.lift, 0);
  assert.equal(end.squash, 1);
  assert.equal(fall(2).tilt, Math.PI / 2);
});

test('MOTION_FOR_EMOTE exposes the built-in emote curves', () => {
  assert.equal(MOTION_FOR_EMOTE.hop, hop);
  assert.equal(MOTION_FOR_EMOTE.spin, spin);
  assert.equal(MOTION_FOR_EMOTE.shake, shake);
  assert.equal(MOTION_FOR_EMOTE.bow, bow);
  assert.equal(MOTION_FOR_EMOTE.wave, wave);
  assert.equal(MOTION_FOR_EMOTE.stomp, stomp);
  assert.equal(MOTION_FOR_EMOTE.still, still);
});

test('poseOf standing on own mat faces table centre', () => {
  const mats = { a: { x: 0, y: 0, w: 10, h: 10 } };
  const avatar = makeAvatar({ seat: 'a', at: 'a', spot: { u: 0.5, v: 0.5 } });
  const pose = poseOf(avatar, mats, { x: 5, y: 20 }, 1000);
  assert.ok(pose !== null);
  if (!pose) return;
  approxVec(pose.position, { x: 5, y: 5 });
  approx(pose.heading, Math.PI / 2);
  assert.equal(pose.stride, 0);
  assert.equal(pose.activity, 'idle');
});

test('poseOf standing on another seat faces that mat centre', () => {
  const mats = { a: { x: 0, y: 0, w: 10, h: 10 }, b: { x: 100, y: 0, w: 10, h: 10 } };
  const avatar = makeAvatar({ seat: 'a', at: 'b', spot: { u: 0, v: 0 } });
  const pose = poseOf(avatar, mats, { x: 0, y: 0 }, 1000);
  assert.ok(pose !== null);
  if (!pose) return;
  approxVec(pose.position, { x: 100, y: 0 });
  approx(pose.heading, Math.PI / 4);
});

test('poseOf returns null when target or walk origin mat is missing', () => {
  const mats: Record<string, MatBox> = { a: { x: 0, y: 0, w: 10, h: 10 } };
  assert.equal(poseOf(makeAvatar({ at: 'missing' }), mats, { x: 0, y: 0 }, 0), null);
  assert.equal(poseOf(makeAvatar({ at: 'a', from: { at: 'missing', spot: { u: 0, v: 0 } } }), mats, { x: 0, y: 0 }, 0), null);
});

test('poseOf walking returns path position, heading and stride', () => {
  const mats = { a: { x: 0, y: 0, w: 10, h: 10 }, b: { x: 10, y: 0, w: 10, h: 10 } };
  const avatar = makeAvatar({
    seat: 'a',
    at: 'b',
    spot: { u: 1, v: 1 },
    from: { at: 'a', spot: { u: 0, v: 0 } },
    walkStart: 1000,
    walkEnd: 2000,
    activity: 'walk',
  });
  const pose = poseOf(avatar, mats, { x: 10, y: 10 }, 1500);
  assert.ok(pose !== null);
  if (!pose) return;
  assert.equal(pose.activity, 'walk');
  assert.ok(pose.stride > 0);
  assert.ok(pose.stride < 1);
  assert.ok(pose.position.x > 0);
  assert.ok(pose.position.y > 0);
  assert.ok(Number.isFinite(pose.heading));
});

test('poseOf charging lunges toward and faces the charge target', () => {
  const mats = { a: { x: 0, y: 0, w: 10, h: 10 }, b: { x: 10, y: 0, w: 10, h: 10 } };
  const avatar = makeAvatar({
    seat: 'a',
    at: 'a',
    spot: { u: 0, v: 0 },
    activity: 'charge',
    chargeToward: 'b',
    activityStart: 0,
    activityEnd: 1000,
  });
  const pose = poseOf(avatar, mats, { x: 0, y: 0 }, 250);
  assert.ok(pose !== null);
  if (!pose) return;
  assert.ok(pose.position.x > 0);
  assert.ok(pose.position.x < 15);
  assert.ok(pose.tilt > 0);
  approx(pose.heading, Math.atan2(5, 15));
  assert.equal(pose.stride, 0);
});

test('poseOf fallen avatar lies down and does not stride', () => {
  const mats = { a: { x: 0, y: 0, w: 10, h: 10 } };
  const avatar = makeAvatar({
    seat: 'a',
    at: 'a',
    spot: { u: 0, v: 0 },
    activity: 'fall',
    activityStart: 0,
    fallen: true,
  });
  const pose = poseOf(avatar, mats, { x: 5, y: 5 }, 700);
  assert.ok(pose !== null);
  if (!pose) return;
  approx(pose.tilt, Math.PI / 2);
  assert.equal(pose.lift, 0);
  assert.equal(pose.stride, 0);
  approxVec(pose.position, { x: 0, y: 0 });
});

test('posesOf sorts avatars far side first', () => {
  const mats = {
    a: { x: 0, y: 0, w: 10, h: 10 },
    b: { x: 0, y: 100, w: 10, h: 10 },
  };
  const avatars = {
    a: makeAvatar({ seat: 'a', at: 'a', spot: { u: 0.5, v: 0.5 } }),
    b: makeAvatar({ seat: 'b', at: 'b', spot: { u: 0.5, v: 0.5 } }),
  };
  const poses = posesOf(avatars, mats, { x: 5, y: 5 }, 1000);
  assert.equal(poses.length, 2);
  assert.equal(poses[0].seat, 'b');
  assert.equal(poses[1].seat, 'a');
});

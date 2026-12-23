import assert from "node:assert/strict";
import { test } from "node:test";
import { BASE_PATIENCE, drawsNow, IDLE_FRAME_MS, initialQuality, isGood, isSlow, pixelRatioAt, RELAPSE_WINDOWS, shadowSizeAt, SLOW_WINDOWS, stepQuality, type QualitySample, type QualityState } from "./quality.ts";

const fast: QualitySample = { frameMs: 16.7, workMs: 1, refreshMs: 16.7 };
const slow: QualitySample = { frameMs: 31, workMs: 4, refreshMs: 16.7 };
const middling: QualitySample = { frameMs: 20.5, workMs: 4, refreshMs: 16.7 };
const run = (state: QualityState, sample: QualitySample, times: number): QualityState => {
  let now = state;
  for (let i = 0; i < times; i += 1) now = stepQuality(now, sample);
  return now;
};

test("slow and good are judged against the display's own pace", () => {
  assert.equal(isSlow(slow), true);
  assert.equal(isGood(fast), true);
  assert.equal(isSlow(middling), false);
  assert.equal(isGood(middling), false);
  // 144 Hz: steady 60 a second there is not slow enough to step down (24 ms floor), and not good enough to step up.
  assert.equal(isSlow({ frameMs: 16.7, workMs: 2, refreshMs: 6.9 }), false);
  assert.equal(isGood({ frameMs: 7.1, workMs: 1.5, refreshMs: 6.9 }), true);
  // The script alone eating the frame is slow whatever the interval says.
  assert.equal(isSlow({ frameMs: 16.7, workMs: 13, refreshMs: 16.7 }), true);
});

test("one slow window changes nothing; a run of them steps down, one level at a time, to the lowest", () => {
  assert.equal(run(initialQuality, slow, SLOW_WINDOWS - 1).level, 0);
  const one = run(initialQuality, slow, SLOW_WINDOWS);
  assert.equal(one.level, 1);
  assert.equal(run(one, slow, SLOW_WINDOWS - 1).level, 1);
  const two = run(one, slow, SLOW_WINDOWS);
  assert.equal(two.level, 2);
  assert.equal(run(two, slow, 50).level, 2);
  // A good window in between breaks the run.
  let broken = run(initialQuality, slow, SLOW_WINDOWS - 1);
  broken = stepQuality(broken, fast);
  assert.equal(run(broken, slow, SLOW_WINDOWS - 1).level, 0);
});

test("it steps back up only after a long good run, and a middling window starts the count again", () => {
  const down = run(initialQuality, slow, SLOW_WINDOWS);
  assert.equal(run(down, fast, BASE_PATIENCE - 1).level, 1);
  assert.equal(run(down, fast, BASE_PATIENCE).level, 0);
  let wavering = run(down, fast, BASE_PATIENCE - 1);
  wavering = stepQuality(wavering, middling);
  assert.equal(run(wavering, fast, BASE_PATIENCE - 1).level, 1);
  assert.equal(run(initialQuality, fast, 500).level, 0);
});

test("hysteresis: a step up that does not hold doubles the wait before the next try", () => {
  let state = run(initialQuality, slow, SLOW_WINDOWS);
  state = run(state, fast, BASE_PATIENCE);
  assert.equal(state.level, 0);
  // Slow again straight after the step up.
  state = run(state, slow, SLOW_WINDOWS);
  assert.equal(state.level, 1);
  assert.equal(state.patience, BASE_PATIENCE * 2);
  assert.equal(run(state, fast, BASE_PATIENCE * 2 - 1).level, 1);
  state = run(state, fast, BASE_PATIENCE * 2);
  assert.equal(state.level, 0);
  // Holding the higher level for a while, a later slowdown does not count as a relapse.
  state = run(state, fast, RELAPSE_WINDOWS + 1);
  state = run(state, slow, SLOW_WINDOWS);
  assert.equal(state.level, 1);
  assert.equal(state.patience, BASE_PATIENCE * 2);
});

test("levels: fewer pixels first, then the shadow map", () => {
  assert.deepEqual([0, 1, 2].map((level) => pixelRatioAt(level as 0 | 1 | 2, 3)), [2, 1.5, 1]);
  assert.deepEqual([0, 1, 2].map((level) => pixelRatioAt(level as 0 | 1 | 2, 1)), [1, 1, 1]);
  assert.deepEqual([0, 1, 2].map((level) => shadowSizeAt(level as 0 | 1 | 2, 4096)), [4096, 4096, 2048]);
});

test("the loop draws every tick while something moves, and about 30 a second when nothing does", () => {
  assert.equal(drawsNow(true, 4), true);
  assert.equal(drawsNow(false, 16.7), false);
  assert.equal(drawsNow(false, 33.3), true);
  // 144 Hz: the fifth tick (34.7 ms) draws, the fourth (27.8) does not.
  assert.equal(drawsNow(false, 27.8), false);
  assert.equal(drawsNow(false, 34.7), true);
  assert.ok(IDLE_FRAME_MS > 33 && IDLE_FRAME_MS < 34);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { needsShrinking, renamed, SEND_LIMIT, SHRINK_STEPS } from "./artUpload.ts";

test("only files over the send limit are re-encoded, and the limit is under Vercel's 4.5 MB", () => {
  assert.ok(SEND_LIMIT < 4.5 * 1024 * 1024);
  assert.equal(needsShrinking({ size: SEND_LIMIT }), false);
  assert.equal(needsShrinking({ size: SEND_LIMIT + 1 }), true);
  assert.equal(needsShrinking({ size: 6_000_000 }), true);
});

test("the first try keeps the full size at quality 90, and each later one gives up a little more", () => {
  assert.deepEqual(SHRINK_STEPS[0], { scale: 1, quality: 0.9 });
  for (let i = 1; i < SHRINK_STEPS.length; i++) {
    const before = SHRINK_STEPS[i - 1];
    const step = SHRINK_STEPS[i];
    assert.ok(step.scale < before.scale || step.quality < before.quality);
    assert.ok(step.scale <= before.scale && step.quality <= before.quality);
  }
});

test("a re-encoded file keeps its name with the new extension", () => {
  assert.equal(renamed("Witch-king.png", "webp"), "Witch-king.webp");
  assert.equal(renamed("my.art.v2.png", "jpg"), "my.art.v2.jpg");
  assert.equal(renamed("noextension", "webp"), "noextension.webp");
  assert.equal(renamed(".png", "webp"), ".png.webp");
});

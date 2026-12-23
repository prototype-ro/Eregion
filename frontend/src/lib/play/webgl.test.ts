import assert from "node:assert/strict";
import { test } from "node:test";
import { webglWorks } from "./webgl.ts";

test("WebGL is found when a context can be made, and the probe's context is given back", () => {
  let lost = 0;
  const context = { getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext: () => (lost += 1) } : null) };
  assert.equal(webglWorks(() => ({ getContext: (kind) => (kind === "webgl2" ? context : null) })), true);
  assert.equal(lost, 1);
  // WebGL 1 is enough.
  assert.equal(webglWorks(() => ({ getContext: (kind) => (kind === "webgl" ? {} : null) })), true);
});

test("no context, no canvas or a throwing browser means no WebGL", () => {
  assert.equal(webglWorks(() => ({ getContext: () => null })), false);
  assert.equal(webglWorks(() => null), false);
  assert.equal(
    webglWorks(() => ({
      getContext: () => {
        throw new Error("Error creating WebGL context.");
      },
    })),
    false,
  );
  assert.equal(
    webglWorks(() => {
      throw new Error("no document");
    }),
    false,
  );
});

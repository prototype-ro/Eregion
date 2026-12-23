import assert from "node:assert/strict";
import { test } from "node:test";
import { autosaveDecision, type AutosaveInput } from "./autosave.ts";

const ready: AutosaveInput = { enabled: true, dirty: true, saving: false, checking: false, recovered: false, key: "3/b", last: null };
const decide = (change: Partial<AutosaveInput>) => autosaveDecision({ ...ready, ...change });

test("an edit is sent as the draft", () => {
  assert.deepEqual(decide({}), { action: "send" });
});

test("switched off, or with nothing changed, it does nothing and gives no reason", () => {
  assert.deepEqual(decide({ enabled: false, recovered: true }), { action: "wait" });
  assert.deepEqual(decide({ dirty: false, recovered: true }), { action: "wait" });
});

test("it waits for a running save, and until the server said whether it already holds a draft", () => {
  assert.deepEqual(decide({ saving: true }), { action: "wait" });
  assert.deepEqual(decide({ checking: true }), { action: "wait" });
});

test("a recovered draft must be answered first", () => {
  const decision = decide({ recovered: true });
  assert.equal(decision.action, "blocked");
  assert.match(decision.action === "blocked" ? decision.reason : "", /earlier changes/);
});

test("a failed try is repeated only after the next edit", () => {
  const last = { key: "3/b", outcome: "failed" } as const;
  assert.equal(decide({ last }).action, "blocked");
  assert.deepEqual(decide({ last, key: "3/c" }), { action: "send" });
});

test("a list already kept, or just saved as a version, is not sent again until it changes", () => {
  for (const outcome of ["sent", "saved"] as const) {
    assert.deepEqual(decide({ last: { key: "3/b", outcome } }), { action: "wait" });
    assert.deepEqual(decide({ last: { key: "3/a", outcome } }), { action: "send" });
  }
});

test("the same list on another version is a new draft", () => {
  assert.deepEqual(decide({ key: "4/b", last: { key: "3/b", outcome: "sent" } }), { action: "send" });
});

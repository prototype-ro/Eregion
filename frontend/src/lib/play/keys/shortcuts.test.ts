import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type ActionId,
  type Binding,
  DEFAULT_BINDINGS,
  deserialize,
  findConflicts,
  formatBinding,
  matches,
  parseBinding,
  rebind,
  resolve,
  serialize,
  type KeyContext,
  type KeyStroke,
} from "./shortcuts.ts";

function stroke(key: string, overrides: Partial<Omit<KeyStroke, "key">> = {}): KeyStroke {
  return { key, ctrl: false, alt: false, shift: false, meta: false, ...overrides };
}

function context(overrides: Partial<KeyContext> = {}): KeyContext {
  return { typing: false, promptKind: null, modalOpen: false, ...overrides };
}

test("parseBinding parses plain letter keys case-insensitively", () => {
  assert.deepEqual(parseBinding("a"), {
    key: "a",
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
    mod: false,
  });
  assert.deepEqual(parseBinding("A"), {
    key: "a",
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
    mod: false,
  });
});

test("parseBinding parses named keys and F-keys", () => {
  assert.deepEqual(parseBinding("Space"), { key: "Space", ctrl: false, alt: false, shift: false, meta: false, mod: false });
  assert.deepEqual(parseBinding("Spacebar"), { key: "Space", ctrl: false, alt: false, shift: false, meta: false, mod: false });
  assert.deepEqual(parseBinding(" "), { key: "Space", ctrl: false, alt: false, shift: false, meta: false, mod: false });
  assert.deepEqual(parseBinding("ArrowLeft"), { key: "ArrowLeft", ctrl: false, alt: false, shift: false, meta: false, mod: false });
  assert.deepEqual(parseBinding("F12"), { key: "F12", ctrl: false, alt: false, shift: false, meta: false, mod: false });
  assert.deepEqual(parseBinding("Home"), { key: "Home", ctrl: false, alt: false, shift: false, meta: false, mod: false });
  assert.deepEqual(parseBinding("Shift+/"), { key: "/", ctrl: false, alt: false, shift: true, meta: false, mod: false });
});

test("parseBinding parses modifiers including Mod", () => {
  assert.deepEqual(parseBinding("Ctrl+Shift+Z"), {
    key: "z",
    ctrl: true,
    alt: false,
    shift: true,
    meta: false,
    mod: false,
  });
  assert.deepEqual(parseBinding("Mod+Z"), {
    key: "z",
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
    mod: true,
  });
  assert.deepEqual(parseBinding("Meta+Z"), {
    key: "z",
    ctrl: false,
    alt: false,
    shift: false,
    meta: true,
    mod: false,
  });
});

test("parseBinding rejects malformed binding strings", () => {
  assert.equal(parseBinding(""), null);
  assert.equal(parseBinding("Ctrl+"), null);
  assert.equal(parseBinding("Ctrl+Shift"), null);
  assert.equal(parseBinding("Ctrl+Unknown+Z"), null);
  assert.equal(parseBinding("Ctrl+Ctrl+Z"), null);
  assert.equal(parseBinding("Mod+Ctrl+Z"), null);
  assert.equal(parseBinding("Space+Enter"), null);
});

test("formatBinding formats Mod as Cmd on macOS and Ctrl elsewhere", () => {
  assert.equal(formatBinding("Mod+Z", true), "Cmd Z");
  assert.equal(formatBinding("Mod+Z", false), "Ctrl Z");
});

test("formatBinding formats named keys and punctuation with spaces", () => {
  assert.equal(formatBinding("Shift+Space", false), "Shift Space");
  assert.equal(formatBinding("Shift+/", true), "Shift /");
  assert.equal(formatBinding("L", false), "L");
});

test("matches treats Space aliases and letter case the same", () => {
  const base = { ctrl: false, alt: false, shift: false, meta: false };
  assert.equal(matches({ ...base, key: "Space" }, "Space", false), true);
  assert.equal(matches({ ...base, key: " " }, "Space", false), true);
  assert.equal(matches({ ...base, key: "Spacebar" }, "Space", false), true);
  assert.equal(matches({ ...base, key: "A" }, "a", false), true);
  assert.equal(matches({ ...base, key: "a" }, "A", false), true);
});

test("matches requires exact modifiers and resolves Mod by platform", () => {
  const noMods = { key: "z", ctrl: false, alt: false, shift: false, meta: false };
  assert.equal(matches({ ...noMods, ctrl: true }, "Mod+Z", false), true);
  assert.equal(matches({ ...noMods, meta: true }, "Mod+Z", true), true);
  assert.equal(matches({ ...noMods, meta: true }, "Mod+Z", false), false);
  assert.equal(matches({ ...noMods, ctrl: true }, "Mod+Z", true), false);
  assert.equal(matches({ ...noMods, key: "Space", shift: true }, "Space", false), false);
});

test("resolve ignores bare modifier key presses", () => {
  for (const key of ["Shift", "Control", "Alt", "Meta"]) {
    assert.equal(resolve(stroke(key), DEFAULT_BINDINGS, context(), false), null);
  }
});

test("resolve returns null while typing except Escape to cancel", () => {
  const typing = context({ typing: true });
  assert.equal(resolve(stroke("Enter"), DEFAULT_BINDINGS, typing, false), null);
  assert.equal(resolve(stroke("Escape"), DEFAULT_BINDINGS, typing, false), "cancel");
  assert.equal(resolve(stroke("Escape", { ctrl: true }), DEFAULT_BINDINGS, typing, false), null);
});

test("resolve allows only confirm cancel and toggleHelp in a modal", () => {
  const modal = context({ promptKind: "priority", modalOpen: true });
  assert.equal(resolve(stroke("Enter"), DEFAULT_BINDINGS, modal, false), "confirm");
  assert.equal(resolve(stroke("Escape"), DEFAULT_BINDINGS, modal, false), "cancel");
  assert.equal(resolve(stroke("F1"), DEFAULT_BINDINGS, modal, false), "toggleHelp");
  assert.equal(resolve(stroke("Space"), DEFAULT_BINDINGS, modal, false), null);
  assert.equal(resolve(stroke("Tab"), DEFAULT_BINDINGS, modal, false), null);
});

test("resolve pass actions only during priority prompts", () => {
  const idle = context();
  const priority = context({ promptKind: "priority" });
  assert.equal(resolve(stroke("Space"), DEFAULT_BINDINGS, idle, false), null);
  assert.equal(resolve(stroke("Space"), DEFAULT_BINDINGS, priority, false), "pass");
  assert.equal(resolve(stroke("n"), DEFAULT_BINDINGS, priority, false), "passNextStep");
  assert.equal(resolve(stroke("Enter"), DEFAULT_BINDINGS, priority, false), "confirm");
});

test("resolve selectAllAttackers only during attacker prompts", () => {
  const idle = context();
  const attackers = context({ promptKind: "attackers" });
  assert.equal(resolve(stroke("a"), DEFAULT_BINDINGS, idle, false), null);
  assert.equal(resolve(stroke("a"), DEFAULT_BINDINGS, attackers, false), "selectAllAttackers");
});

test("resolve maps Tab and Shift+Tab to seat focus", () => {
  assert.equal(resolve(stroke("Tab"), DEFAULT_BINDINGS, context(), false), "focusNextSeat");
  assert.equal(resolve(stroke("Tab", { shift: true }), DEFAULT_BINDINGS, context(), false), "focusPrevSeat");
});

test("resolve does not resolve strokes with extra browser modifier keys", () => {
  const priority = context({ promptKind: "priority" });
  assert.equal(resolve(stroke("z", { ctrl: true }), DEFAULT_BINDINGS, priority, false), "undo");
  assert.equal(resolve(stroke("Space", { ctrl: true }), DEFAULT_BINDINGS, priority, false), null);
});

test("DEFAULT_BINDINGS has no conflicts", () => {
  assert.deepEqual(findConflicts(DEFAULT_BINDINGS), []);
});

test("findConflicts normalizes modifier and key casing", () => {
  const custom: Record<ActionId, Binding[]> = {
    ...DEFAULT_BINDINGS,
    toggleLog: ["shift+a"],
    toggleHelp: ["Shift+A"],
  };
  const conflicts = findConflicts(custom);
  assert.equal(conflicts.length, 1);
  assert.deepEqual([...conflicts[0].actions].sort(), ["toggleHelp", "toggleLog"]);
  assert.equal(conflicts[0].binding, "Shift+A");
});

test("rebind rejects malformed bindings", () => {
  assert.deepEqual(rebind(DEFAULT_BINDINGS, "toggleLog", "Ctrl+", 0), {
    ok: false,
    reason: "malformed",
  });
});

test("rebind rejects browser reserved bindings", () => {
  assert.deepEqual(rebind(DEFAULT_BINDINGS, "toggleLog", "F5", 0), {
    ok: false,
    reason: "reserved",
  });
  assert.deepEqual(rebind(DEFAULT_BINDINGS, "knock", "Mod+R", 0), {
    ok: false,
    reason: "reserved",
  });
});

test("rebind reserves Tab alone for non-focus actions", () => {
  assert.deepEqual(rebind(DEFAULT_BINDINGS, "toggleLog", "Tab", 0), {
    ok: false,
    reason: "reserved",
  });
});

test("rebind detects conflicts with other actions", () => {
  const result = rebind(DEFAULT_BINDINGS, "toggleLog", "Space", 0);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "conflict");
    assert.equal(result.with, "pass");
  }
});

test("rebind updates a slot immutably", () => {
  const before = deserialize(serialize(DEFAULT_BINDINGS));
  const result = rebind(before, "toggleLog", "Shift+L", 0);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.bindings.toggleLog[0], "Shift+L");
    assert.deepEqual(before.toggleLog[0], "L");
  }
});

test("serialize and deserialize roundtrip", () => {
  const text = serialize(DEFAULT_BINDINGS);
  const result = deserialize(text);
  assert.deepEqual(result, DEFAULT_BINDINGS);
});

test("deserialize returns defaults for invalid JSON", () => {
  assert.deepEqual(deserialize("not json"), DEFAULT_BINDINGS);
  assert.deepEqual(deserialize("[]"), DEFAULT_BINDINGS);
});

test("deserialize drops malformed bindings, keeps empty arrays, and fills missing actions", () => {
  const input = JSON.stringify({
    toggleLog: ["Shift+L", "Ctrl+"],
    toggleHelp: [],
    unknownAction: ["Space"],
  });

  const result = deserialize(input);
  assert.deepEqual(result.toggleLog, ["Shift+L"]);
  assert.deepEqual(result.toggleHelp, []);
  assert.deepEqual(result.pass, DEFAULT_BINDINGS.pass);
  assert.equal("unknownAction" in (result as unknown as Record<string, unknown>), false);
});

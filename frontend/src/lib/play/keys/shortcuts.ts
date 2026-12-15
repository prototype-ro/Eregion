export type ActionId =
  | "pass"
  | "passNextStep"
  | "passEndOfTurn"
  | "passMyTurn"
  | "passStackEmpty"
  | "confirm"
  | "cancel"
  | "undo"
  | "toggleLog"
  | "toggleHelp"
  | "toggleMenu"
  | "zoomCard"
  | "focusNextSeat"
  | "focusPrevSeat"
  | "focusOwnSeat"
  | "toggleTactical"
  | "selectAllAttackers"
  | "clearSelection"
  | "emoteWheel"
  | "knock"
  | "handLeft"
  | "handRight"
  | "handPlay";

export interface KeyStroke {
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

export interface KeyContext {
  typing: boolean;
  promptKind: string | null;
  modalOpen: boolean;
}

export type Binding = string;

export interface ParsedBinding {
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  mod: boolean;
}

const ACTION_IDS: readonly ActionId[] = [
  "pass",
  "passNextStep",
  "passEndOfTurn",
  "passMyTurn",
  "passStackEmpty",
  "confirm",
  "cancel",
  "undo",
  "toggleLog",
  "toggleHelp",
  "toggleMenu",
  "zoomCard",
  "focusNextSeat",
  "focusPrevSeat",
  "focusOwnSeat",
  "toggleTactical",
  "selectAllAttackers",
  "clearSelection",
  "emoteWheel",
  "knock",
  "handLeft",
  "handRight",
  "handPlay",
];

const MAIN_KEY_ALIASES: Readonly<Record<string, string>> = {
  space: "Space",
  spacebar: "Space",
  enter: "Enter",
  escape: "Escape",
  tab: "Tab",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  backspace: "Backspace",
  home: "Home",
};

const FOCUS_ACTIONS: ReadonlySet<ActionId> = new Set([
  "focusNextSeat",
  "focusPrevSeat",
  "focusOwnSeat",
]);

// Map a binding main-key token to its canonical key value when valid.
function normalizeMainToken(token: string): string | null {
  if (token === " ") return "Space";
  const lower = token.toLowerCase();
  const named = MAIN_KEY_ALIASES[lower];
  if (named !== undefined) return named;
  if (/^f(?:[1-9]|1[0-2])$/.test(lower)) return lower.toUpperCase();
  if (token.length === 1 && token !== "+") {
    if (/^[a-z]$/i.test(token)) return token.toLowerCase();
    return token;
  }
  return null;
}

// Map a KeyboardEvent.key value to the same canonical key value used by bindings.
function normalizeStrokeKey(key: string): string {
  if (key === " " || key === "Spacebar") return "Space";
  const lower = key.toLowerCase();
  const named = MAIN_KEY_ALIASES[lower];
  if (named !== undefined) return named;
  if (/^f(?:[1-9]|1[0-2])$/.test(lower)) return lower.toUpperCase();
  if (key.length === 1) {
    if (/^[a-z]$/i.test(key)) return key.toLowerCase();
    return key;
  }
  return key;
}

// Return a display-friendly key label without modifiers.
function displayKey(key: string): string {
  if (key === "Space") return "Space";
  if (key.length === 1 && /^[a-z]$/.test(key)) return key.toUpperCase();
  return key;
}

// Convert a parsed binding into a canonical binding string with plus separators.
function canonicalBinding(p: ParsedBinding): string {
  const parts: string[] = [];
  if (p.ctrl) parts.push("Ctrl");
  if (p.mod) parts.push("Mod");
  if (p.alt) parts.push("Alt");
  if (p.shift) parts.push("Shift");
  if (p.meta) parts.push("Meta");
  parts.push(displayKey(p.key));
  return parts.join("+");
}

// Create a stable comparison key for a parsed binding.
function fingerprint(p: ParsedBinding): string {
  return `${p.ctrl ? 1 : 0}${p.alt ? 1 : 0}${p.shift ? 1 : 0}${p.meta ? 1 : 0}${p.mod ? 1 : 0}:${p.key}`;
}

// Return true when a binding is reserved for the browser or for focus actions.
function isReservedBinding(action: ActionId, p: ParsedBinding): boolean {
  if (
    p.key === "Tab" &&
    !p.ctrl &&
    !p.alt &&
    !p.shift &&
    !p.meta &&
    !p.mod
  ) {
    return !FOCUS_ACTIONS.has(action);
  }
  if (p.key === "F5" || p.key === "F11" || p.key === "F12") return true;
  if (p.mod && !p.ctrl && !p.alt && !p.shift && !p.meta) {
    return p.key === "r" || p.key === "w" || p.key === "t" || p.key === "l";
  }
  return false;
}

// Return the bindings list for an action, falling back to defaults when missing.
function actionBindings(
  bindings: Record<ActionId, Binding[]>,
  action: ActionId,
): Binding[] {
  const list = bindings[action];
  return Array.isArray(list) ? list : DEFAULT_BINDINGS[action];
}

// Return a deep copy of the default bindings.
function cloneDefaults(): Record<ActionId, Binding[]> {
  const result = {} as Record<ActionId, Binding[]>;
  for (const action of ACTION_IDS) {
    result[action] = [...DEFAULT_BINDINGS[action]];
  }
  return result;
}

// Parse a binding string into modifiers and a canonical key, or null when malformed.
export function parseBinding(b: string): ParsedBinding | null {
  if (b === "") return null;
  const parts = b.split("+");
  if (parts.length === 0) return null;

  const mainToken = parts[parts.length - 1];
  if (mainToken === "") return null;

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let mod = false;

  for (const part of parts.slice(0, -1)) {
    if (part === "") return null;
    switch (part.toLowerCase()) {
      case "ctrl":
        if (ctrl) return null;
        ctrl = true;
        break;
      case "alt":
        if (alt) return null;
        alt = true;
        break;
      case "shift":
        if (shift) return null;
        shift = true;
        break;
      case "meta":
        if (meta) return null;
        meta = true;
        break;
      case "mod":
        if (mod) return null;
        mod = true;
        break;
      default:
        return null;
    }
  }

  if (mod && (ctrl || meta)) return null;

  const key = normalizeMainToken(mainToken);
  if (key === null) return null;

  return { key, ctrl, alt, shift, meta, mod };
}

// Format a binding for display on macOS or other platforms.
export function formatBinding(b: string, mac: boolean): string {
  const p = parseBinding(b);
  if (p === null) return b;

  const parts: string[] = [];
  if (p.ctrl) parts.push("Ctrl");
  if (p.mod) parts.push(mac ? "Cmd" : "Ctrl");
  if (p.alt) parts.push("Alt");
  if (p.shift) parts.push("Shift");
  if (p.meta) parts.push("Meta");
  parts.push(displayKey(p.key));
  return parts.join(" ");
}

// Return true when a keyboard stroke exactly matches a binding on the given platform.
export function matches(stroke: KeyStroke, binding: Binding, mac: boolean): boolean {
  const p = parseBinding(binding);
  if (p === null) return false;
  if (normalizeStrokeKey(stroke.key) !== p.key) return false;

  const ctrl = p.ctrl || (p.mod && !mac);
  const meta = p.meta || (p.mod && mac);

  return (
    stroke.ctrl === ctrl &&
    stroke.alt === p.alt &&
    stroke.shift === p.shift &&
    stroke.meta === meta
  );
}

// Return true for a stroke whose key is a bare modifier key.
function isBareModifierKey(key: string): boolean {
  const lower = key.toLowerCase();
  return lower === "shift" || lower === "control" || lower === "alt" || lower === "meta";
}

// Resolve a stroke to an action under the given context and platform.
export function resolve(
  stroke: KeyStroke,
  bindings: Record<ActionId, Binding[]>,
  ctx: KeyContext,
  mac: boolean,
): ActionId | null {
  if (isBareModifierKey(stroke.key)) return null;

  if (ctx.typing) {
    if (
      normalizeStrokeKey(stroke.key) === "Escape" &&
      matches(stroke, "Escape", mac)
    ) {
      return "cancel";
    }
    return null;
  }

  if (ctx.modalOpen) {
    const modalActions: readonly ActionId[] = ["confirm", "cancel", "toggleHelp"];
    for (const action of modalActions) {
      for (const binding of actionBindings(bindings, action)) {
        if (matches(stroke, binding, mac)) return action;
      }
    }
    return null;
  }

  for (const action of ACTION_IDS) {
    if (action.startsWith("pass") && ctx.promptKind !== "priority") continue;
    if (action === "selectAllAttackers" && ctx.promptKind !== "attackers") continue;

    for (const binding of actionBindings(bindings, action)) {
      if (matches(stroke, binding, mac)) return action;
    }
  }

  return null;
}

// Find bindings shared by two or more actions, comparing in normalized form.
export function findConflicts(
  bindings: Record<ActionId, Binding[]>,
): { binding: Binding; actions: ActionId[] }[] {
  const groups = new Map<string, { binding: Binding; actions: ActionId[] }>();

  for (const action of ACTION_IDS) {
    for (const binding of actionBindings(bindings, action)) {
      const parsed = parseBinding(binding);
      if (parsed === null) continue;

      const key = fingerprint(parsed);
      let group = groups.get(key);
      if (group === undefined) {
        group = { binding: canonicalBinding(parsed), actions: [] };
        groups.set(key, group);
      }
      if (!group.actions.includes(action)) {
        group.actions.push(action);
      }
    }
  }

  return [...groups.values()].filter((group) => group.actions.length > 1);
}

// Rebind one action slot, rejecting malformed, reserved, and conflicting bindings.
export function rebind(
  bindings: Record<ActionId, Binding[]>,
  action: ActionId,
  binding: Binding,
  slot: number,
):
  | { ok: true; bindings: Record<ActionId, Binding[]> }
  | { ok: false; reason: "malformed" | "reserved" | "conflict"; with?: ActionId } {
  if (!ACTION_IDS.includes(action)) {
    return { ok: false, reason: "malformed" };
  }

  const parsed = parseBinding(binding);
  if (parsed === null) {
    return { ok: false, reason: "malformed" };
  }

  const currentList = actionBindings(bindings, action);
  if (!Number.isInteger(slot) || slot < 0 || slot > currentList.length) {
    return { ok: false, reason: "malformed" };
  }

  if (isReservedBinding(action, parsed)) {
    return { ok: false, reason: "reserved" };
  }

  const candidate = fingerprint(parsed);
  for (const otherAction of ACTION_IDS) {
    if (otherAction === action) continue;
    for (const otherBinding of actionBindings(bindings, otherAction)) {
      const otherParsed = parseBinding(otherBinding);
      if (otherParsed !== null && fingerprint(otherParsed) === candidate) {
        return { ok: false, reason: "conflict", with: otherAction };
      }
    }
  }

  const next = {} as Record<ActionId, Binding[]>;
  for (const a of ACTION_IDS) {
    const list = bindings[a];
    next[a] = Array.isArray(list) ? [...list] : [...DEFAULT_BINDINGS[a]];
  }

  const targetList = next[action];
  if (slot === targetList.length) {
    targetList.push(binding);
  } else {
    targetList[slot] = binding;
  }

  return { ok: true, bindings: next };
}

// Serialize bindings to a JSON string with missing actions filled from defaults.
export function serialize(bindings: Record<ActionId, Binding[]>): string {
  const output: Record<string, Binding[]> = {};
  for (const action of ACTION_IDS) {
    const list = bindings[action];
    output[action] = Array.isArray(list) ? [...list] : [...DEFAULT_BINDINGS[action]];
  }
  return JSON.stringify(output);
}

// Parse a JSON binding string, dropping malformed and unknown bindings without throwing.
export function deserialize(text: string): Record<ActionId, Binding[]> {
  const result = cloneDefaults();

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return result;
  }

  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return result;
  }

  const record = data as Record<string, unknown>;
  for (const action of ACTION_IDS) {
    if (!Object.prototype.hasOwnProperty.call(record, action)) continue;

    const value = record[action];
    if (!Array.isArray(value)) continue;

    const filtered: Binding[] = [];
    for (const entry of value) {
      if (typeof entry !== "string") continue;
      if (parseBinding(entry) !== null) filtered.push(entry);
    }
    result[action] = filtered;
  }

  return result;
}

export const DEFAULT_BINDINGS: Record<ActionId, Binding[]> = {
  pass: ["Space"],
  passNextStep: ["N"],
  passEndOfTurn: ["Shift+Space"],
  passMyTurn: ["Shift+Enter"],
  passStackEmpty: ["S"],
  confirm: ["Enter"],
  cancel: ["Escape"],
  undo: ["Mod+Z"],
  toggleLog: ["L"],
  toggleHelp: ["F1", "Shift+/"],
  toggleMenu: ["M"],
  zoomCard: ["Z"],
  focusNextSeat: ["Tab"],
  focusPrevSeat: ["Shift+Tab"],
  focusOwnSeat: ["Home"],
  toggleTactical: ["T"],
  selectAllAttackers: ["A"],
  clearSelection: ["Backspace"],
  emoteWheel: ["E"],
  knock: ["K"],
  handLeft: ["ArrowLeft"],
  handRight: ["ArrowRight"],
  handPlay: ["ArrowUp"],
};

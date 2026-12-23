/*
 * Every choice the effects lab offers, in one typed object. It is saved to localStorage and can be copied as JSON,
 * so the choices made here can be pasted back and built into the real table.
 */

// Mana colours, the landing variants and the event hooks are shared with the game table (lib/play/fx.ts).
import type { ManaKey, PlayVariant } from "@/lib/play/fx";
import { CARD_LOOK } from "@/lib/play/worlds";
import type { SpellKind } from "@/components/play/table/fx/spells";
export { MANA_LIGHT, type FxEvents, type ManaKey, type PlayVariant } from "@/lib/play/fx";

export interface FxSettings {
  world: "wasteland" | "drevan";
  view: 0 | 1;
  crowded: boolean;
  reducedMotion: boolean;
  hover: { variant: "lift" | "lift-tilt"; intensity: number; ms: number };
  drag: { variant: "stiff" | "loose"; intensity: number; ms: number };
  play: { variant: PlayVariant; intensity: number; ms: number };
  tap: { variant: "snap" | "weighted"; intensity: number; ms: number };
  draw: { variant: "slide" | "flip"; intensity: number; ms: number };
  /** `spell`: the rendered spell flipbooks (dark, lightning, freeze) in place of the bolt; "current" is the bolt. */
  bolt: { variant: "streak" | "ember" | "beam"; intensity: number; ms: number; colour: ManaKey; spell: SpellKind };
  destroy: { variant: "pyre" | "ash" | "shatter" | "burn" | "burn-art" | "crumble" | "cut"; intensity: number; ms: number };
  exile: { variant: "unmade" | "white-out"; intensity: number; ms: number };
  /** The layers of the layered deaths (Pyre, Ash, Shatter), each switchable, and how long the scorch mark stays. */
  death: { flame: boolean; smoke: boolean; embers: boolean; scorch: boolean; curl: boolean; scorchMs: number };
  react: { castFlare: number; wipeMs: number; ambient: boolean; density: number; shimmer: boolean; shafts: "off" | "one" | "two"; shaftPower: number };
  particles: { cap: number; lit: number; sheets: "placeholder" | "unity" };
  inspect: { variant: "off" | "parallax" | "foil"; intensity: number; ms: number };
  stack: { variant: "off" | "centre" | "right"; intensity: number; ms: number };
  ripple: { variant: "off" | "on"; intensity: number; ms: number };
  /** Stand-in sounds made in the browser, to judge timing. Not the game's sounds. */
  sound: { enabled: boolean; volume: number };
  /** Card readability, the same four settings, ranges and defaults as the game table's menu (worlds.ts CARD_LOOK). */
  cards: { cardLight: number; cardShadow: number; cardGloss: number; cardBrightness: number; cardAmbient: number };
  /**
   * Step 1 of the effects rework, approved and now the game table's own (components/play/table/fx/rework.ts, dust.ts,
   * spellFace.ts): for each effect, the older one ("current") or the reworked one, so the two can still be compared on
   * the same board. The reworked is the default. The knobs only touch the reworked versions.
   */
  rework: {
    dust: Rework; dark: Rework; lightning: Rework; freeze: Rework;
    /** Dark magic's colour: eldritch green, deep violet, or green at the frame turning violet inward. */
    darkColour: "green" | "purple" | "mix";
    /** Impact footprint (decals, mist, emitters), 1 is the designed size. */
    impact: number;
    /** How fast the creep crosses the card face, 1 designed. */
    creep: number;
    /** How much the flight path bends (sideways and up), 1 designed, 0 straight. */
    curve: number;
    /** How hard the struck card recoils, 1 designed, 0 still. */
    recoil: number;
    /** Freeze grows real ice crystals along the card's outline. */
    ice: boolean;
    /** A lethal hit dies the spell's way (freeze shatters, dark unmakes to ash, lightning burns). */
    deathMatch: boolean;
    /** Reworked dust: size against the current clip, how far it is lifted into the light, how long it hangs. */
    dustSize: number; dustLift: number; dustTime: number;
  };
}

export type Rework = "current" | "reworked";

export const DEFAULTS: FxSettings = {
  world: "wasteland",
  view: 0,
  crowded: false,
  reducedMotion: false,
  hover: { variant: "lift-tilt", intensity: 1, ms: 110 },
  drag: { variant: "loose", intensity: 1, ms: 90 },
  play: { variant: "firm", intensity: 1, ms: 420 },
  tap: { variant: "weighted", intensity: 1, ms: 240 },
  draw: { variant: "flip", intensity: 1, ms: 420 },
  bolt: { variant: "streak", intensity: 1, ms: 220, colour: "R", spell: "current" },
  destroy: { variant: "pyre", intensity: 1, ms: 700 },
  exile: { variant: "unmade", intensity: 1, ms: 620 },
  death: { flame: true, smoke: true, embers: true, scorch: true, curl: true, scorchMs: 5000 },
  react: { castFlare: 1, wipeMs: 1400, ambient: true, density: 0.5, shimmer: true, shafts: "one", shaftPower: 0.35 },
  particles: { cap: 600, lit: 1, sheets: "placeholder" },
  inspect: { variant: "foil", intensity: 1, ms: 320 },
  stack: { variant: "centre", intensity: 1, ms: 360 },
  ripple: { variant: "on", intensity: 1, ms: 200 },
  sound: { enabled: true, volume: 0.7 },
  cards: { cardLight: CARD_LOOK.cardLight.value, cardShadow: CARD_LOOK.cardShadow.value, cardGloss: CARD_LOOK.cardGloss.value, cardBrightness: CARD_LOOK.cardBrightness.value, cardAmbient: CARD_LOOK.cardAmbient.value },
  rework: {
    dust: "reworked", dark: "reworked", lightning: "reworked", freeze: "reworked", darkColour: "green",
    impact: 1, creep: 1, curve: 1, recoil: 1, ice: true, deathMatch: true, dustSize: 0.8, dustLift: 2.3, dustTime: 1.3,
  },
};

const KEY = "eregion.dev.table-fx.v1";

function merge<T>(base: T, saved: unknown): T {
  if (typeof base !== "object" || base === null) return (typeof saved === typeof base ? saved : base) as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  if (typeof saved === "object" && saved !== null) {
    for (const key of Object.keys(out)) out[key] = merge(out[key], (saved as Record<string, unknown>)[key]);
  }
  return out as T;
}

/** Saved settings laid over the defaults, so a setting added later still has a value. */
export function loadSettings(): FxSettings {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const saved = JSON.parse(raw) as Record<string, unknown> | null;
    const out = merge(DEFAULTS, saved);
    // Settings saved before the layered deaths existed: they start on the new defaults for leaving play.
    if (saved && typeof saved === "object" && !("death" in saved)) return { ...out, destroy: DEFAULTS.destroy, exile: DEFAULTS.exile };
    return out;
  } catch {
    return DEFAULTS;
  }
}

export function saveSettings(settings: FxSettings): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* Private mode or a full store: the lab still works, it just forgets. */
  }
}

/*
 * The game table's effects: every choice in one object, with the effects lab's defaults (app/dev/table-fx). The keys
 * and shapes are the lab's own FxSettings keys, so the JSON the lab's "Copy settings" gives can be laid over these
 * defaults as it is (applyFxJson): keys this table does not use are ignored, missing keys keep their default.
 *
 * Keys the table uses: hover, play, tap, draw, bolt (variant, intensity, ms; `colour` is ignored, the table takes the
 * colour from the card), destroy, exile, death, react, particles (cap, lit; `sheets` is ignored), inspect, stack
 * (intensity, ms; the table's stack is its own column, so `variant` is ignored), ripple, sound, reducedMotion.
 * Lab-only keys (world, view, crowded, drag) are dropped: the table has no drag, and world and view are the player's
 * own table settings.
 */

export type ManaKey = "R" | "U" | "W" | "G" | "B";

/** How a card comes down. */
export type PlayVariant = "soft" | "firm" | "heavy" | "flutter" | "planted" | "seal" | "quake";

/** The colour of the light a spell throws, by mana colour. */
export const MANA_LIGHT: Record<ManaKey, string> = { R: "#ff5a2a", U: "#4aa8ff", W: "#fff2c8", G: "#6ee07a", B: "#b07aff" };
/** Colourless, and a card that costs nothing (a land). */
export const PLAIN_LIGHT = "#fff0d8";

/** The light of a card, from the first coloured mana symbol of its cost. */
export function manaLight(manaCost: string): string {
  const letter = manaKeyOf(manaCost);
  return letter ? MANA_LIGHT[letter] : PLAIN_LIGHT;
}

/** The first coloured mana symbol of a cost, or null for a colourless one. */
export function manaKeyOf(manaCost: string): ManaKey | null {
  return ((manaCost.match(/[WUBRG]/) ?? [])[0] as ManaKey | undefined) ?? null;
}

/** Dark magic's colour (the reworked dark spell): eldritch green, deep violet, or green at the frame turning violet inward. */
export type DarkColour = "green" | "purple" | "mix";
export const DARK_COLOUR_KEYS: DarkColour[] = ["green", "purple", "mix"];

/** The reworked spells' choices (components/play/table/fx/rework.ts). The lab offers every one. */
export interface ReworkSettings {
  darkColour: DarkColour;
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
  /** A lethal hit dies the spell's way (freeze shatters, dark turns to ash in its colour, lightning burns). */
  deathMatch: boolean;
}
export const REWORK_DEFAULTS: ReworkSettings = { darkColour: "green", impact: 1, creep: 1, curve: 1, recoil: 1, ice: true, deathMatch: true };

/** The reworked landing dust's look (components/play/table/fx/dust.ts): size against the older clip, light, seconds. */
export interface DustLook { size: number; lift: number; seconds: number }
export const DUST_LOOK: DustLook = { size: 0.8, lift: 2.3, seconds: 1.3 };

/** The look of a hit: one of the rendered spells, or "current", the plain neutral bolt. */
export type SpellLook = "dark" | "lightning" | "freeze" | "current";
export type SpellSetting = SpellLook | "auto";

/** What the rule reads off the object that caused a hit (a GameObject has all of it). */
export interface SpellSource { manaCost?: string; rulesText?: string }

/** Tapping that holds: the card says its targets stay tapped, or names stun or frost. */
const HOLDS = /(doesn['’]t|don['’]t|do not|does not) untap|stun|freez|frozen/;
const TAPS = /\btaps?\b/;

/**
 * The rendered spell a hit plays, read off the card that caused it. Text first: a tap that holds (doesn't untap,
 * stun, freeze) is frost, and so is a blue card that taps. Then its colours, from its mana cost (hybrid and
 * Phyrexian symbols count for each of their colours): black without red is dark magic, red is lightning, blue frost.
 * White, green, colourless and unknown keep the plain bolt.
 */
export function spellLookOf(source: SpellSource | null | undefined): SpellLook {
  if (!source) return "current";
  const text = (source.rulesText ?? "").toLowerCase();
  const colours = new Set<string>();
  for (const symbol of (source.manaCost ?? "").toUpperCase().match(/\{[^}]*\}/g) ?? []) for (const c of symbol.replace(/[^WUBRG]/g, "")) colours.add(c);
  const taps = TAPS.test(text);
  if (taps && (HOLDS.test(text) || colours.has("U"))) return "freeze";
  if (colours.has("B") && !colours.has("R")) return "dark";
  if (colours.has("R")) return "lightning";
  if (colours.has("U")) return "freeze";
  return "current";
}

/** The look a hit plays under the setting: "auto" reads the source, anything else is forced. */
export function spellFor(setting: SpellSetting, source: SpellSource | null | undefined): SpellLook {
  return setting === "auto" ? spellLookOf(source) : setting;
}

export interface TableFx {
  reducedMotion: boolean;
  /** Compile every effect's shader when the world has loaded, so the first death or spell does not stall a frame. */
  warm: boolean;
  hover: { variant: "lift" | "lift-tilt"; intensity: number; ms: number };
  play: { variant: PlayVariant; intensity: number; ms: number };
  tap: { variant: "snap" | "weighted"; intensity: number; ms: number };
  draw: { variant: "slide" | "flip"; intensity: number; ms: number };
  /**
   * `spell`: which of Eregion's rendered spells a hit plays. "auto" (the default) reads it off the card that caused it
   * (spellLookOf); the others force one for every hit (for testing), "current" being the plain bolt.
   */
  bolt: { variant: "streak" | "ember" | "beam"; intensity: number; ms: number; spell: SpellSetting };
  destroy: { variant: "pyre" | "ash" | "shatter" | "burn" | "burn-art" | "crumble" | "cut"; intensity: number; ms: number };
  exile: { variant: "unmade" | "white-out"; intensity: number; ms: number };
  death: { flame: boolean; smoke: boolean; embers: boolean; scorch: boolean; curl: boolean; scorchMs: number };
  react: { castFlare: number; wipeMs: number; ambient: boolean; density: number; shimmer: boolean; shafts: "off" | "one" | "two"; shaftPower: number };
  particles: { cap: number; lit: number };
  inspect: { variant: "off" | "parallax" | "foil"; intensity: number; ms: number };
  stack: { intensity: number; ms: number };
  ripple: { variant: "off" | "on"; intensity: number; ms: number };
  /** Stand-in sounds made in the browser. Off unless the player turns them on; audio only starts after a click or key. */
  sound: { enabled: boolean; volume: number };
  /**
   * The effects rework (fx/rework.ts, fx/dust.ts), the lab's keys: the spells' choices and the landing dust's size,
   * light and time. The table's menu sets only `darkColour` (TableSettings.darkColour, laid over this by the table).
   */
  rework: ReworkSettings & { dustSize: number; dustLift: number; dustTime: number };
}

/** The lab's defaults, except sound, which the table keeps off until the player asks for it. */
export const FX_DEFAULTS: TableFx = {
  warm: true,
  reducedMotion: false,
  hover: { variant: "lift-tilt", intensity: 1, ms: 110 },
  play: { variant: "firm", intensity: 1, ms: 630 },
  tap: { variant: "weighted", intensity: 1, ms: 240 },
  draw: { variant: "flip", intensity: 1, ms: 620 },
  bolt: { variant: "streak", intensity: 1, ms: 220, spell: "auto" },
  destroy: { variant: "pyre", intensity: 1, ms: 980 },
  exile: { variant: "unmade", intensity: 1, ms: 880 },
  death: { flame: true, smoke: true, embers: true, scorch: true, curl: true, scorchMs: 5000 },
  react: { castFlare: 1, wipeMs: 1400, ambient: true, density: 0.5, shimmer: true, shafts: "one", shaftPower: 0.35 },
  particles: { cap: 600, lit: 1 },
  inspect: { variant: "foil", intensity: 1, ms: 320 },
  stack: { intensity: 1, ms: 540 },
  ripple: { variant: "on", intensity: 1, ms: 200 },
  sound: { enabled: false, volume: 0.7 },
  rework: { ...REWORK_DEFAULTS, dustSize: DUST_LOOK.size, dustLift: DUST_LOOK.lift, dustTime: DUST_LOOK.seconds },
};

/**
 * The effects at the player's speed (lib/play/pace.ts): every duration that plays a game event is multiplied by
 * `pace`. What answers the pointer (hover, inspect) and the ground's ripple keep their time. At pace 1 (Fast) the
 * settings are returned as they are.
 */
export function paceFx(fx: TableFx, pace: number): TableFx {
  if (pace === 1) return fx;
  return {
    ...fx,
    play: { ...fx.play, ms: fx.play.ms * pace },
    tap: { ...fx.tap, ms: fx.tap.ms * pace },
    draw: { ...fx.draw, ms: fx.draw.ms * pace },
    bolt: { ...fx.bolt, ms: fx.bolt.ms * pace },
    destroy: { ...fx.destroy, ms: fx.destroy.ms * pace },
    exile: { ...fx.exile, ms: fx.exile.ms * pace },
    react: { ...fx.react, wipeMs: fx.react.wipeMs * pace },
    stack: { ...fx.stack, ms: fx.stack.ms * pace },
  };
}

export const FX_KEY = "eregion.play.fx";

/** `saved` laid over `base`, key by key: only keys `base` has, and only values of the same type. */
function merge<T>(base: T, saved: unknown): T {
  if (typeof base !== "object" || base === null) return (typeof saved === typeof base ? saved : base) as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  if (typeof saved === "object" && saved !== null && !Array.isArray(saved)) {
    for (const key of Object.keys(out)) out[key] = merge(out[key], (saved as Record<string, unknown>)[key]);
  }
  return out as T;
}

/** The lab's copied settings (or this table's stored ones) laid over the defaults. Anything unreadable gives the defaults. */
export function applyFxJson(json: string | null, base: TableFx = FX_DEFAULTS): TableFx {
  if (!json) return base;
  try {
    return merge(base, JSON.parse(json));
  } catch {
    return base;
  }
}

/**
 * One hook per event, called on the frame it happens, so sound (and anything else) attaches without touching the
 * effects. `strength` runs 0 to 1 or a little over. The same hooks as the lab's.
 */
export interface FxEvents {
  onLift?: (card: string) => void;
  onLand?: (card: string, strength: number) => void;
  onTap?: (card: string, tapped: boolean) => void;
  onDraw?: (card: string) => void;
  onCast?: (card: string) => void;
  onResolve?: (card: string) => void;
  onBolt?: (colour: ManaKey) => void;
  onImpact?: (target: string, strength: number) => void;
  onDestroy?: (card: string, variant: string) => void;
  onExile?: (card: string) => void;
  onArrive?: (card: string, pile: "grave" | "exile") => void;
  onWipe?: (stage: "dim" | "flash") => void;
  onInspect?: (card: string, open: boolean) => void;
}

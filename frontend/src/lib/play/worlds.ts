/*
 * The painted battlefield: the environment is a painting, and real cards lie on its ground. This module is the
 * arithmetic of that idea and nothing else (no three.js, no DOM), so it can be tested: which worlds there are, the
 * camera that agrees with each painting, where a painted pixel lies on the ground, where the four fixed zones go,
 * which row a permanent belongs to and where it lies there, how the painting is fitted to a screen, and the player's
 * own settings. The drawing is in components/play/table/painted.ts.
 *
 * Units: the scene is measured in metres of an imagined table. A card is 0.063 wide and 0.088 tall.
 */

import { DARK_COLOUR_KEYS, REWORK_DEFAULTS, type DarkColour } from "./fx.ts";
import type { GameObject, ObjectId } from "./protocol.ts";
import { laneOf } from "./tableWorld.ts";

/** Every painting has this shape, in pixels. */
export const PLATE_W = 1456;
export const PLATE_H = 816;

export const CARD_W = 0.063;
export const CARD_H = 0.088;
/** A card's thickness. */
export const CARD_T = 0.0009;

/**
 * The battlefield is one rectangle of ground, the same in every view: this wide and this deep. Rows and zones are
 * laid out inside it, so the board keeps its shape whatever the camera.
 */
export const FIELD_W = 0.8;
export const FIELD_D = 0.33;

/**
 * One painting: how steeply its ground is seen, and where its clear ground is, in painting pixels: the point the
 * middle of the field should sit on, and how wide the field should be there. `fire` is where the painted fire burns,
 * `wall` the pixel row where the flat ground ends and what stands behind it begins.
 */
export interface Plate {
  key: ViewKey;
  name: string;
  /** Address of the painting. Its surface maps lie beside it as `-maps.jpg` and `-glow.jpg`. */
  plate: string;
  focal: number;
  /** Degrees down from level. */
  pitch: number;
  centre: [number, number];
  width: number;
  fire: [number, number];
  wall?: number;
}

/** A painting with its camera solved: the camera stands at (x0, height, 0) and the middle of the field is at (0, 0, z0). */
export interface View extends Plate {
  height: number;
  z0: number;
  x0: number;
}

export type ViewKey = "above" | "across";

/**
 * A world: its paintings, its slot frame (with how much of the frame picture is opening), and the light that agrees
 * with the paintings: the main light's colour and where it comes from, the fill from above and below, the fire, and
 * the drifting air. `glow` is how much the painted embers pulse. A world also lends the interface its colours:
 * `accent` is its light, `hot` its fire, `deep` its deepest shadow (red, green, blue), which the bands at the screen's
 * edges and the marks on the cards are made of.
 */
export interface World {
  key: string;
  name: string;
  plates: Plate[];
  frame: { src: string; openX: number; openY: number };
  sun: { color: string; power: number; from: [number, number, number] };
  fill: [string, string, number];
  fire: string;
  heat: number;
  air: string;
  glow: number;
  accent: string;
  hot: string;
  deep: [number, number, number];
}

/** The colour of plain type on a world's shadow. */
export const WORLD_INK = "#efe9dd";

/** A world's colours as the custom properties the table's interface reads. */
export function worldVars(world: World): Record<string, string> {
  return { "--w-accent": world.accent, "--w-hot": world.hot, "--w-deep": world.deep.join(", ") };
}

const at = (world: string, file: string) => `/play/worlds/${world}/${file}`;

export const WORLDS: World[] = [
  {
    key: "wasteland",
    name: "Wasteland",
    plates: [
      { key: "above", name: "From above", plate: at("wasteland", "above.jpg"), focal: 1100, pitch: 74, centre: [775, 400], width: 930, fire: [295, 75] },
      { key: "across", name: "Across the field", plate: at("wasteland", "across.jpg"), focal: 1000, pitch: 34, centre: [728, 480], width: 930, fire: [55, 290], wall: 345 },
    ],
    frame: { src: at("wasteland", "frame.png"), openX: 0.775, openY: 0.858 },
    sun: { color: "#c4efe8", power: 2.2, from: [-0.12, 0.85, -0.95] },
    fill: ["#b9d6d2", "#7a1c14", 0.6],
    fire: "#ff8a3a",
    heat: 0.05,
    air: "#8fd0c8",
    glow: 1,
    accent: "#86e0d4",
    hot: "#ff6a4a",
    deep: [5, 10, 13],
  },
  {
    key: "drevan",
    name: "Drevan Table",
    plates: [
      { key: "above", name: "From above", plate: at("drevan", "above.jpg"), focal: 1100, pitch: 86, centre: [728, 425], width: 1130, fire: [108, 16] },
      { key: "across", name: "Across the field", plate: at("drevan", "across.jpg"), focal: 1000, pitch: 23, centre: [728, 548], width: 1000, fire: [158, 255], wall: 345 },
    ],
    frame: { src: at("drevan", "frame.png"), openX: 0.83, openY: 0.87 },
    sun: { color: "#ffd2a0", power: 2.4, from: [-0.75, 0.7, -0.8] },
    fill: ["#b4bcd8", "#7a4a26", 0.6],
    fire: "#ffa040",
    heat: 0,
    air: "#f0b878",
    glow: 0,
    accent: "#f2b25c",
    hot: "#ff7a4a",
    deep: [18, 11, 8],
  },
];

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Camera height and position that put the middle of the field on the painting's chosen point at the chosen width. */
export function solve(plate: Plate): View {
  const pitch = radians(plate.pitch);
  const v = (plate.centre[1] - PLATE_H / 2) / plate.focal;
  const depth = (FIELD_W * plate.focal) / plate.width;
  return {
    ...plate,
    height: depth * (Math.sin(pitch) + v * Math.cos(pitch)),
    z0: -depth * (Math.cos(pitch) - v * Math.sin(pitch)),
    // `+ 0` so a centred painting gives a plain zero.
    x0: (-(plate.centre[0] - PLATE_W / 2) / plate.focal) * depth + 0,
  };
}

/** Where a painting pixel on the ground lies in the scene, as [x, z]. */
export function ground(view: View, px: number, py: number): [number, number] {
  const pitch = radians(view.pitch);
  const v = (py - PLATE_H / 2) / view.focal;
  const depth = view.height / (Math.sin(pitch) + v * Math.cos(pitch));
  return [view.x0 + ((px - PLATE_W / 2) / view.focal) * depth, -depth * (Math.cos(pitch) - v * Math.sin(pitch))];
}

/** The painting pixel a point of the scene is seen at: the other direction of `ground`, for any height. */
export function project(view: View, x: number, y: number, z: number): [number, number] {
  const pitch = radians(view.pitch);
  const depth = (view.height - y) * Math.sin(pitch) - z * Math.cos(pitch);
  return [PLATE_W / 2 + (view.focal * (x - view.x0)) / depth, PLATE_H / 2 + (view.focal * ((view.height - y) * Math.cos(pitch) + z * Math.sin(pitch))) / depth];
}

export function worldOf(key: string): World {
  return WORLDS.find((world) => world.key === key) ?? WORLDS[0];
}

/** A world's painting for a view, with its camera. */
export function viewOf(world: World, key: ViewKey): View {
  return solve(world.plates.find((plate) => plate.key === key) ?? world.plates[0]);
}

// ---- Rows and zones ----

export type Row = "far" | "mid" | "near";
export const ROWS: readonly Row[] = ["far", "mid", "near"];
/** Each row's distance from the middle of the field; negative is away from the player. */
export const ROW_Z: Record<Row, number> = { far: -0.108, mid: 0, near: 0.108 };

/** Where creatures that attack the player whose table this is stand: beyond the far row, a little smaller. */
export const ATTACK_Z = -0.188;
export const ATTACK_SCALE = 0.8;
/** How far a creature being sent to attack steps out of its row, toward the enemy. */
export const ATTACK_STEP = 0.02;

/** [x, z offset from the middle row, size]. */
export type Slot = [number, number, number];

/**
 * Where the four fixed zones go, as the player chooses. The slots are the game's own layer on top of a clean
 * painting, so one layout holds for every world and every view. The rows take the space that is left: centred on
 * rowX and never wider than rowMax (past it, cards overlap).
 */
export interface Layout {
  key: string;
  name: string;
  rowX: number;
  rowMax: number;
  exile: Slot;
  grave: Slot;
  commander: Slot;
  library: Slot;
}

export const LAYOUTS: Layout[] = [
  { key: "right", name: "Right corner", rowX: -0.09, rowMax: 0.58, exile: [0.352, -0.112, 1], grave: [0.352, 0, 1], commander: [0.352, 0.112, 1], library: [0.262, 0.112, 1] },
  { key: "left", name: "Left corner", rowX: 0.09, rowMax: 0.58, exile: [-0.352, -0.112, 1], grave: [-0.352, 0, 1], commander: [-0.352, 0.112, 1], library: [-0.262, 0.112, 1] },
  { key: "split", name: "Commander left, piles right", rowX: 0, rowMax: 0.58, exile: [0.352, -0.112, 1], grave: [0.352, 0, 1], commander: [-0.352, 0.112, 1], library: [0.352, 0.112, 1] },
];

export function layoutOf(key: string): Layout {
  return LAYOUTS.find((layout) => layout.key === key) ?? LAYOUTS[0];
}

/** Creatures stand far, lands lie near, everything else is in the middle. */
export function rowOf(object: GameObject): Row {
  const lane = laneOf(object);
  return lane === "creatures" ? "far" : lane === "lands" ? "near" : "mid";
}

export interface RowCard {
  id: ObjectId;
  row: Row;
  /** Across the field, from its middle. */
  x: number;
  /** Depth from the middle of the field. */
  z: number;
  /** How many cards lie under this one: its height is the ground plus this many card thicknesses. */
  level: number;
  tapped: boolean;
  scale: number;
  /** Attached to the card that follows it in the row: it lies under its host and shows above it. */
  attached: boolean;
}

/** The gap between two cards of a row, for a card size of one. */
const ROW_GAP = 0.013;
/** How far an attached card shows above its host, and how much wider the host stands for it. */
const ATTACH_UP = 0.013;
const ATTACH_SIDE = 0.009;

/**
 * Spreads widths about a centre. A run that would be too wide overlaps its cards rather than shrinking them. Returns
 * the middle of each piece and how hard the run was squeezed (1 = not at all).
 */
export function spread(widths: number[], gap: number, centre: number, max: number): { xs: number[]; squeeze: number } {
  const span = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1);
  const squeeze = span > 0 ? Math.min(1, max / span) : 1;
  let x = centre - (span * squeeze) / 2;
  const xs = widths.map((w) => {
    const middle = x + (w * squeeze) / 2;
    x += (w + gap) * squeeze;
    return middle;
  });
  return { xs, squeeze };
}

/**
 * Where every permanent of one battlefield lies. `scale` is the player's card size: it applies to these rows only,
 * never to the four zones. `stepping` are creatures being sent to attack.
 */
/** How far each token under the top one of a pile shows, down and to the left: an offset pile (actions.ts). */
export const PILE_STEP = CARD_W * 0.05;
/** How many tokens of a pile show their edge; the rest lie under the last. */
export const PILE_EDGES = 3;

export function arrangeRows(battlefield: GameObject[], layout: Layout, scale: number, stepping: ReadonlySet<ObjectId> = new Set(), piles: ReadonlyMap<ObjectId, readonly ObjectId[]> = new Map(), keepOrder = false): RowCard[] {
  const ids = new Set(battlefield.map((object) => object.id));
  const attachedTo = new Map<ObjectId, GameObject[]>();
  const rows: Record<Row, GameObject[]> = { far: [], mid: [], near: [] };
  // Tokens under the top one of a pile take no place of their own: they lie under it.
  const under = new Set<ObjectId>();
  for (const [top, rest] of piles) if (ids.has(top)) for (const id of rest) if (ids.has(id)) under.add(id);
  for (const object of battlefield) {
    if (under.has(object.id)) continue;
    // What is attached goes where its host goes. A card attached to something on another table stands for itself.
    if (object.attachedTo && object.attachedTo !== object.id && ids.has(object.attachedTo)) attachedTo.set(object.attachedTo, [...(attachedTo.get(object.attachedTo) ?? []), object]);
    else rows[rowOf(object)].push(object);
  }
  // Lands of a kind side by side, so the row reads as a mana base. Not while slots are held (reflow.ts): then the
  // order given is the order laid out, so nothing that is holding moves.
  if (!keepOrder) rows.near.sort((a, b) => a.name.localeCompare(b.name) || Number(a.tapped) - Number(b.tapped));

  const cards: RowCard[] = [];
  for (const row of ROWS) {
    const hosts = rows[row];
    const body = (object: GameObject) => (object.tapped ? CARD_H : CARD_W) * scale;
    const pileOf = (object: GameObject) => (piles.get(object.id) ?? []).filter((id) => under.has(id));
    const widths = hosts.map((object) => body(object) + (attachedTo.get(object.id)?.length ?? 0) * ATTACH_SIDE * scale + Math.min(PILE_EDGES, pileOf(object).length) * PILE_STEP * scale);
    const { xs, squeeze } = spread(widths, ROW_GAP * scale, layout.rowX, layout.rowMax);
    let level = 0;
    hosts.forEach((host, order) => {
      const held = attachedTo.get(host.id) ?? [];
      // A squeezed row is a shingle: each card lies on the one before. An open row lies flat, hosts on what they carry.
      if (squeeze === 1) level = 0;
      const left = xs[order] - (widths[order] * squeeze) / 2;
      const z = ROW_Z[row] - (stepping.has(host.id) ? ATTACK_STEP : 0);
      held.forEach((object, index) => {
        const out = held.length - index;
        cards.push({ id: object.id, row, x: left + (body(host) * squeeze) / 2 + out * ATTACH_SIDE * scale * squeeze, z: z - out * ATTACH_UP * scale, level, tapped: false, scale, attached: true });
        level += 1;
      });
      // A pile: the tokens under the top one, deepest first, each a little down and to the left of the next.
      const rest = pileOf(host);
      const edges = Math.min(PILE_EDGES, rest.length);
      const topX = left + (body(host) * squeeze) / 2 + edges * PILE_STEP * scale * squeeze;
      for (let at = rest.length - 1; at >= 0; at -= 1) {
        const out = Math.min(PILE_EDGES, at + 1);
        cards.push({ id: rest[at], row, x: topX - out * PILE_STEP * scale * squeeze, z: z + out * PILE_STEP * scale * 0.6, level, tapped: host.tapped, scale, attached: false });
        level += 1;
      }
      cards.push({ id: host.id, row, x: rest.length > 0 ? topX : left + (body(host) * squeeze) / 2, z, level, tapped: host.tapped, scale, attached: false });
      level += 1;
    });
  }
  return cards;
}

/**
 * Cards that arrived while slots are held (reflow.ts): each goes just past the last card of its row, so the cards
 * already laid out keep their places until the one reflow. What is attached to one of them follows it.
 */
export function appendLate(laid: readonly RowCard[], late: GameObject[], scale: number, stepping: ReadonlySet<ObjectId> = new Set()): RowCard[] {
  const ends = new Map<Row, number>();
  for (const card of laid) {
    const half = ((card.tapped ? CARD_H : CARD_W) * card.scale) / 2;
    ends.set(card.row, Math.max(ends.get(card.row) ?? -Infinity, card.x + half));
  }
  const ids = new Set(late.map((object) => object.id));
  const out: RowCard[] = [];
  for (const object of late) {
    if (object.attachedTo && ids.has(object.attachedTo)) continue;
    const row = rowOf(object);
    const width = (object.tapped ? CARD_H : CARD_W) * scale;
    const end = ends.get(row) ?? -width / 2 - ROW_GAP * scale;
    const x = end + ROW_GAP * scale + width / 2;
    ends.set(row, x + width / 2);
    const z = ROW_Z[row] - (stepping.has(object.id) ? ATTACK_STEP : 0);
    let level = 0;
    for (const held of late) {
      if (held.attachedTo !== object.id) continue;
      out.push({ id: held.id, row, x: x + ATTACH_SIDE * scale, z: z - ATTACH_UP * scale, level, tapped: false, scale, attached: true });
      level += 1;
    }
    out.push({ id: object.id, row, x, z, level, tapped: object.tapped, scale, attached: false });
  }
  return out;
}

/** Where creatures attacking this table's player stand: one run beyond the far row, facing the player. */
export function arrangeAttackers(ids: ObjectId[], layout: Layout, scale: number): RowCard[] {
  const size = scale * ATTACK_SCALE;
  const { xs, squeeze } = spread(ids.map(() => CARD_W * size), ROW_GAP * size, layout.rowX, layout.rowMax);
  return ids.map((id, order) => ({ id, row: "far", x: xs[order], z: ATTACK_Z, level: squeeze < 1 ? order : 0, tapped: false, scale: size, attached: false }));
}

// ---- The painting on a screen ----

export interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** The painting pixels the whole field takes: rows, zones and the strip where attackers stand. */
export function fieldBox(view: View): Box {
  const far = ATTACK_Z - (CARD_H * ATTACK_SCALE) / 2;
  const near = ROW_Z.near + CARD_H / 2 + 0.006;
  const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const x of [-FIELD_W / 2, FIELD_W / 2]) {
    for (const z of [far, near]) {
      const [px, py] = project(view, x, 0, view.z0 + z);
      box.x0 = Math.min(box.x0, px);
      box.x1 = Math.max(box.x1, px);
      box.y0 = Math.min(box.y0, py);
      box.y1 = Math.max(box.y1, py);
    }
  }
  return box;
}

export interface PlateFit {
  /** Screen pixels per painting pixel. */
  scale: number;
  /** Where the painting's top left corner is on the screen. */
  x: number;
  y: number;
  /** How far the painting may be slid sideways from there, so a narrow screen can reach the whole field. */
  panMin: number;
  panMax: number;
}

/**
 * Fits a painting to a screen. It always covers the screen's width, and its height from `cover.top` to `cover.bottom`
 * pixels in from the edges (the rest is under the interface). Within that it is slid, and if that is not enough made
 * a little larger, so the field sits in the free part of the screen (`free`, pixels in from each edge). A field wider
 * than the free part is reached by sliding.
 */
export function fitPlate(view: View, screen: { width: number; height: number }, free: { top: number; right: number; bottom: number; left: number }, cover: { top: number; bottom: number }): PlateFit {
  const box = fieldBox(view);
  const top = cover.top;
  const bottom = screen.height - cover.bottom;
  const least = Math.max(screen.width / PLATE_W, Math.max(1, bottom - top) / PLATE_H);
  const freeW = Math.max(1, screen.width - free.left - free.right);
  const freeTop = free.top;
  const freeBottom = screen.height - free.bottom;
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
  const place = (scale: number) => {
    const y = clamp((freeTop + freeBottom) / 2 - ((box.y0 + box.y1) / 2) * scale, bottom - PLATE_H * scale, top);
    const over = Math.max(0, freeTop - (box.y0 * scale + y)) + Math.max(0, box.y1 * scale + y - freeBottom);
    return { y, over };
  };
  let scale = least;
  let best = place(least);
  for (let step = 1; step <= 15 && best.over > 0.5; step += 1) {
    const larger = least * (1 + step * 0.02);
    // Growing must never push a field that fits the width into needing a slide.
    if ((box.x1 - box.x0) * larger > freeW) break;
    const tried = place(larger);
    if (tried.over < best.over - 0.5) {
      best = tried;
      scale = larger;
    }
  }
  // Never above zero: the painting is at least as wide as the screen, give or take rounding.
  const low = Math.min(0, screen.width - PLATE_W * scale);
  const x = clamp(free.left + freeW / 2 - ((box.x0 + box.x1) / 2) * scale, low, 0);
  const reach = Math.max(0, ((box.x1 - box.x0) * scale - freeW) / 2 + (freeW < (box.x1 - box.x0) * scale ? 12 : 0));
  // `+ 0` so no slide is a plain zero, never a negative one.
  return { scale, x, y: best.y, panMin: Math.max(-reach, low - x) + 0, panMax: Math.min(reach, -x) + 0 };
}

// ---- The player's settings ----

export interface TableSettings {
  world: string;
  view: ViewKey;
  layout: string;
  /** The size of cards in the rows, 0.5 to 1. The four zones keep their size. */
  cardSize: number;
  /** Card readability. How much the painting's light colours and darkens the cards: 0 none, 1 fully (the designed look). */
  cardLight: number;
  /** How dark the painting's shadows may make a card, and how dark cards' shadows on the ground are: 0 none, 1 designed. */
  cardShadow: number;
  /** The shine of the world on the card faces: 0 matte, 0.25 designed, 0.5 glossy. */
  cardGloss: number;
  /** A plain multiplier on the card faces: 0.8 to 1.4. */
  cardBrightness: number;
  /** Ambient light on the cards: lifts their dark parts toward the plain art, 0 none (the designed look) to 1 fully. */
  cardAmbient: number;
  /**
   * The iron frames around the four zone slots (exile, graveyard, library, command zone). Off by default: only the
   * cards lie on the ground, and an empty pile shows nothing.
   */
  zoneFrames: boolean;
  /** The name of a pile (and whose, and how many cards) written above it while the pointer is on it. On by default. */
  zoneLabels: boolean;
  /** Identical tokens in one offset pile: the non-creature ones (the default), all of them, or none. */
  tokenStacks: "noncreature" | "all" | "spread";
  /** Effects: the colour of dark magic (the reworked dark spell): green (the default), violet, or green to violet. */
  darkColour: DarkColour;
}

/** The card readability settings, each with its range and step; the defaults are the designed look. */
export const CARD_LOOK = {
  cardLight: { min: 0, max: 1, step: 0.05, value: 1 },
  cardShadow: { min: 0, max: 1.25, step: 0.05, value: 1 },
  cardGloss: { min: 0, max: 0.5, step: 0.025, value: 0.25 },
  cardBrightness: { min: 0.8, max: 1.4, step: 0.05, value: 1 },
  cardAmbient: { min: 0, max: 1, step: 0.05, value: 0 },
} as const;
export type CardLookKey = keyof typeof CARD_LOOK;
export const CARD_LOOK_KEYS = Object.keys(CARD_LOOK) as CardLookKey[];

/** A readability value kept within its range, rounded to its step. Anything that is not a number is the default. */
export function clampLook(key: CardLookKey, value: unknown): number {
  const range = CARD_LOOK[key];
  if (typeof value !== "number" || !Number.isFinite(value)) return range.value;
  const kept = Math.max(range.min, Math.min(range.max, value));
  return Math.round(Math.round(kept / range.step) * range.step * 1000) / 1000;
}

/** The low end of the light the painting puts on a card: 1 means it never darkens one. 0.62 at the designed look. */
export function shadowFloor(cardShadow: number): number {
  return 1 - 0.38 * cardShadow;
}

export const SETTINGS_KEY = "eregion.play.battlefield";
export const CARD_SIZE_MIN = 0.5;
export const CARD_SIZE_MAX = 1;
export const CARD_SIZE_STEP = 0.1;
export const DEFAULT_SETTINGS: TableSettings = {
  world: WORLDS[0].key,
  view: "above",
  layout: LAYOUTS[0].key,
  cardSize: 1,
  cardLight: CARD_LOOK.cardLight.value,
  cardShadow: CARD_LOOK.cardShadow.value,
  cardGloss: CARD_LOOK.cardGloss.value,
  cardBrightness: CARD_LOOK.cardBrightness.value,
  cardAmbient: CARD_LOOK.cardAmbient.value,
  zoneFrames: false,
  zoneLabels: true,
  tokenStacks: "noncreature",
  darkColour: REWORK_DEFAULTS.darkColour,
};

/** Reads what was stored on this device. Anything missing or no longer known falls back to the default. */
export function loadSettings(raw: string | null): TableSettings {
  let stored: Partial<Record<keyof TableSettings, unknown>> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") stored = parsed as typeof stored;
  } catch {
    // Not ours, or damaged: the defaults.
  }
  const size = typeof stored.cardSize === "number" && Number.isFinite(stored.cardSize) ? stored.cardSize : DEFAULT_SETTINGS.cardSize;
  return {
    world: WORLDS.some((world) => world.key === stored.world) ? (stored.world as string) : DEFAULT_SETTINGS.world,
    view: stored.view === "above" || stored.view === "across" ? stored.view : DEFAULT_SETTINGS.view,
    layout: LAYOUTS.some((layout) => layout.key === stored.layout) ? (stored.layout as string) : DEFAULT_SETTINGS.layout,
    cardSize: Math.round(Math.max(CARD_SIZE_MIN, Math.min(CARD_SIZE_MAX, size)) * 100) / 100,
    cardLight: clampLook("cardLight", stored.cardLight),
    cardShadow: clampLook("cardShadow", stored.cardShadow),
    cardGloss: clampLook("cardGloss", stored.cardGloss),
    cardBrightness: clampLook("cardBrightness", stored.cardBrightness),
    cardAmbient: clampLook("cardAmbient", stored.cardAmbient),
    // Frames were on by default once, and every save then wrote `zoneFrames: true` whether the player chose it or
    // not. Such a save has no `zoneLabels` (it came with the new default): its frames are not a choice, so they are off.
    zoneFrames: typeof stored.zoneFrames === "boolean" && typeof stored.zoneLabels === "boolean" ? stored.zoneFrames : DEFAULT_SETTINGS.zoneFrames,
    zoneLabels: typeof stored.zoneLabels === "boolean" ? stored.zoneLabels : DEFAULT_SETTINGS.zoneLabels,
    tokenStacks: stored.tokenStacks === "all" || stored.tokenStacks === "spread" ? stored.tokenStacks : "noncreature",
    darkColour: DARK_COLOUR_KEYS.includes(stored.darkColour as DarkColour) ? (stored.darkColour as DarkColour) : DEFAULT_SETTINGS.darkColour,
  };
}

export const storeSettings = (settings: TableSettings): string => JSON.stringify(settings);

/** One step smaller or larger, kept within the range. */
export function stepCardSize(size: number, direction: 1 | -1): number {
  return Math.round(Math.max(CARD_SIZE_MIN, Math.min(CARD_SIZE_MAX, size + direction * CARD_SIZE_STEP)) * 100) / 100;
}

/** The next entry of a list after the one with this key, going round. */
export function nextKey<T extends { key: string }>(list: readonly T[], key: string): string {
  const index = list.findIndex((entry) => entry.key === key);
  return list[(index + 1) % list.length].key;
}

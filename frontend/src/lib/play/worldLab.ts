/*
 * The world lab's arithmetic (/dev/world-lab): a painting is tried as a table world before it is made permanent in
 * worlds.ts. Nothing here draws. Three guides laid on the painting (the far row, the near row, how wide the field is
 * at the near row) become the Plate the table's camera is solved from; a few pixels of the painting give first
 * colours and a light direction; and the settings become the literal to paste into WORLDS.
 */

import { FIELD_W, PLATE_H, PLATE_W, project, ROW_Z, solve, type Plate, type ViewKey, type World } from "./worlds.ts";

/** What the owner sets on one painting, in painting pixels (1456 x 816 whatever the file's own size). */
export interface Guides {
  /** The pixel row the middle of the far row (creatures) lies on. */
  farY: number;
  /** The pixel row the middle of the near row (lands) lies on. */
  nearY: number;
  /** How wide the whole field is at the near row. */
  nearW: number;
  /** The pixel column of the field's middle. */
  centreX: number;
  focal: number;
  /** Where the painted fire or lamp burns. */
  fire: [number, number];
  /** The pixel row where flat ground ends and a backdrop stands, or null when the whole painting is ground. */
  wall: number | null;
}

const degrees = (radians: number) => (radians * 180) / Math.PI;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const round = (value: number, places = 0) => Math.round(value * 10 ** places) / 10 ** places;

/**
 * The Plate whose camera puts the far row, the near row and the field's width where the guides say. In the camera's
 * own plane a ground point is (depth, up); the width at the near row gives its depth, the two rows are a known
 * distance apart on the ground, and that fixes the far row's depth and so the pitch.
 */
export function plateFromGuides(guides: Guides, key: ViewKey, plate: string, name = key === "above" ? "From above" : "Across the field"): Plate {
  const f = guides.focal;
  const apart = ROW_Z.near - ROW_Z.far;
  const nearY = Math.max(guides.nearY, guides.farY + 4);
  const a = (guides.farY - PLATE_H / 2) / f;
  const b = (nearY - PLATE_H / 2) / f;
  const dn = (FIELD_W * f) / Math.max(40, guides.nearW);
  // (df - dn)^2 + (a df - b dn)^2 = apart^2, the far row being the further one.
  const qa = 1 + a * a;
  const qb = -2 * dn * (1 + a * b);
  const qc = dn * dn * (1 + b * b) - apart * apart;
  // Rows drawn further apart than any camera could see them at this width: the steepest view that comes closest.
  const root = Math.sqrt(Math.max(0, qb * qb - 4 * qa * qc));
  const df = (-qb + root) / (2 * qa);
  const un = b * dn;
  const uf = a * df;
  const pitch = clamp(degrees(Math.atan2(un - uf, df - dn)), 4, 90);
  const dc = (dn + df) / 2;
  const centreY = PLATE_H / 2 + (f * (un + uf)) / 2 / dc;
  return {
    key,
    name,
    plate,
    focal: round(f),
    pitch: round(pitch, 1),
    centre: [round(guides.centreX), round(centreY)],
    width: round((FIELD_W * f) / dc),
    fire: [round(guides.fire[0]), round(guides.fire[1])],
    ...(guides.wall === null ? {} : { wall: round(guides.wall) }),
  };
}

/** The guides a Plate answers to: the other direction of `plateFromGuides`. */
export function guidesFromPlate(plate: Plate): Guides {
  const view = solve(plate);
  const [lx, farY] = project(view, -FIELD_W / 2, 0, view.z0 + ROW_Z.far);
  const [rx] = project(view, FIELD_W / 2, 0, view.z0 + ROW_Z.far);
  const [nl, nearY] = project(view, -FIELD_W / 2, 0, view.z0 + ROW_Z.near);
  const [nr] = project(view, FIELD_W / 2, 0, view.z0 + ROW_Z.near);
  void lx;
  void rx;
  return { farY: round(farY), nearY: round(nearY), nearW: round(nr - nl), centreX: plate.centre[0], focal: plate.focal, fire: [...plate.fire], wall: plate.wall ?? null };
}

/** First guesses: a steep view from above, and a low one across the field with a backdrop behind it. */
export const GUESS: Record<ViewKey, Guides> = {
  above: guidesFromPlate({ key: "above", name: "", plate: "", focal: 1100, pitch: 78, centre: [728, 415], width: 1000, fire: [110, 60] }),
  across: guidesFromPlate({ key: "across", name: "", plate: "", focal: 1000, pitch: 28, centre: [728, 515], width: 960, fire: [110, 270], wall: 345 }),
};

/** The four corners of the field (far left, far right, near right, near left) as painting pixels, to draw on the painting. */
export function fieldCorners(plate: Plate, far = ROW_Z.far - 0.05, near = ROW_Z.near + 0.05): [number, number][] {
  const view = solve(plate);
  return [
    project(view, -FIELD_W / 2, 0, view.z0 + far),
    project(view, FIELD_W / 2, 0, view.z0 + far),
    project(view, FIELD_W / 2, 0, view.z0 + near),
    project(view, -FIELD_W / 2, 0, view.z0 + near),
  ];
}

// ---- Light and colours ----

export interface LabLight {
  sun: string;
  /** Where the light comes from, as seen from above: 0 from the far side, 90 from the right, -90 from the left, 180 from the player. */
  angle: number;
  /** The main light's power; the worlds in use are near 2.3. */
  power: number;
  accent: string;
  hot: string;
  deep: string;
}

export const LIGHT_GUESS: LabLight = { sun: "#e8e2d4", angle: -20, power: 2.3, accent: "#86e0d4", hot: "#ff7a4a", deep: "#0a0c0e" };

const hex2 = (value: number) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, "0");
export const toHex = (rgb: readonly [number, number, number]) => `#${hex2(rgb[0])}${hex2(rgb[1])}${hex2(rgb[2])}`;
export function toRgb(hex: string): [number, number, number] {
  const found = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!found) return [0, 0, 0];
  const n = parseInt(found[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const mix = (a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** The direction the main light comes from, as worlds.ts keeps it: [across, up, toward the player]. */
export function sunFrom(angle: number): [number, number, number] {
  const a = (angle * Math.PI) / 180;
  return [round(Math.sin(a) * 0.95, 2) + 0, 0.8, round(-Math.cos(a) * 0.95, 2) + 0];
}

/** The angle a stored direction answers to. */
export function angleOf(from: readonly [number, number, number]): number {
  return round(degrees(Math.atan2(from[0], -from[2])));
}

function hueOf(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/**
 * First colours from a painting's pixels (RGBA, row by row): the light is the colour of its brightest parts and comes
 * from where they are, the accent its strongest hue, hot its strongest warm hue, deep its darkest shadow.
 */
export function sampleLight(pixels: ArrayLike<number>, width: number, height: number): LabLight {
  const count = width * height;
  if (count === 0) return LIGHT_GUESS;
  const lums: number[] = new Array(count);
  for (let i = 0; i < count; i += 1) lums[i] = 0.2126 * pixels[i * 4] + 0.7152 * pixels[i * 4 + 1] + 0.0722 * pixels[i * 4 + 2];
  const sorted = [...lums].sort((x, y) => x - y);
  const bright = sorted[Math.floor(count * 0.85)];
  const dark = sorted[Math.floor(count * 0.1)];
  const sun = [0, 0, 0, 0];
  const deep = [0, 0, 0, 0];
  let cx = 0;
  let cy = 0;
  const buckets = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < count; i += 1) {
    const r = pixels[i * 4];
    const g = pixels[i * 4 + 1];
    const b = pixels[i * 4 + 2];
    // The light: every pixel counts by how far it is above the bright end of the picture.
    const over = lums[i] - bright;
    if (over > 0) {
      sun[0] += r * over; sun[1] += g * over; sun[2] += b * over; sun[3] += over;
      cx += ((i % width) / width - 0.5) * over;
      cy += (Math.floor(i / width) / height - 0.5) * over;
    }
    if (lums[i] <= dark) {
      deep[0] += r; deep[1] += g; deep[2] += b; deep[3] += 1;
    }
    const max = Math.max(r, g, b);
    const sat = max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
    const weight = sat * sat * (max / 255);
    const bucket = buckets[Math.floor(hueOf(r, g, b) / 30) % 12];
    bucket[0] += r * weight; bucket[1] += g * weight; bucket[2] += b * weight; bucket[3] += weight;
  }
  const mean = (sum: number[]): [number, number, number] => (sum[3] > 0 ? [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]] : [0, 0, 0]);
  /** A colour at a set brightness: its largest channel brought to `top`. */
  const lit = (rgb: [number, number, number], top: number): [number, number, number] => {
    const max = Math.max(rgb[0], rgb[1], rgb[2], 1);
    return [(rgb[0] * top) / max, (rgb[1] * top) / max, (rgb[2] * top) / max];
  };
  const total = buckets.reduce((sum, bucket) => sum + bucket[3], 0);
  const strongest = (indexes: number[]) => indexes.reduce((best, index) => (buckets[index][3] > buckets[best][3] ? index : best), indexes[0]);
  const warm = strongest([0, 1, 11]);
  const main = strongest(buckets.map((_, index) => index));
  // The accent is not the fire: when the strongest hue is the warm one, the accent is the strongest of the others,
  // if there is enough of it.
  const others = buckets.map((_, index) => index).filter((index) => index !== warm);
  const second = strongest(others);
  const hasWarm = total > 0 && buckets[warm][3] / total > 0.04;
  const accentBucket = main === warm && buckets[second][3] / Math.max(total, 1e-9) > 0.08 ? second : main;
  // A picture of one brightness has no bright end: its light is its own colour.
  const sunMean = sun[3] > 0 ? mean(sun) : mean(buckets.reduce((sum, bucket) => sum.map((value, index) => value + bucket[index]), [0, 0, 0, 0]));
  const deepMean = mean(deep);
  const deepMax = Math.max(deepMean[0], deepMean[1], deepMean[2], 1);
  return {
    sun: toHex(mix(lit(sunMean, 245), [255, 255, 255], 0.3)),
    angle: sun[3] > 0 && Math.hypot(cx, cy) / sun[3] > 0.03 ? round(degrees(Math.atan2(cx, -cy))) : LIGHT_GUESS.angle,
    power: LIGHT_GUESS.power,
    accent: total > 0 ? toHex(mix(lit(mean(buckets[accentBucket]), 235), [255, 255, 255], 0.12)) : LIGHT_GUESS.accent,
    hot: hasWarm && accentBucket !== warm ? toHex(lit(mean(buckets[warm]), 255)) : LIGHT_GUESS.hot,
    deep: toHex(deepMean.map((channel) => (channel * Math.min(1, 18 / deepMax))) as [number, number, number]),
  };
}

// ---- The world ----

/** The slot frame every lab world borrows: frames are off unless the player asks for them. */
const FRAME = { src: "/play/worlds/drevan/frame.png", openX: 0.83, openY: 0.87 };

/** A world from the lab's settings. What the lab has no control for follows from what it has. */
export function labWorld(key: string, name: string, plates: Plate[], light: LabLight): World {
  const sun = toRgb(light.sun);
  const hot = toRgb(light.hot);
  return {
    key,
    name,
    plates,
    frame: FRAME,
    sun: { color: light.sun, power: round(light.power, 2), from: sunFrom(light.angle) },
    fill: [toHex(mix(sun, [176, 190, 214], 0.6)), toHex(mix(hot, [0, 0, 0], 0.5)), 0.6],
    fire: light.hot,
    heat: 0,
    air: toHex(mix(toRgb(light.accent), sun, 0.4)),
    glow: 0,
    accent: light.accent,
    hot: light.hot,
    deep: toRgb(light.deep),
  };
}

/** A safe folder name for a world. */
export function worldKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "new-world";
}

/**
 * The world as the literal to paste into WORLDS in worlds.ts. The paintings are addressed as files of
 * public/play/worlds/<key>/, whatever they were in the lab.
 */
export function worldLiteral(world: World): string {
  const quote = (text: string) => JSON.stringify(text);
  const plate = (one: Plate) =>
    `      { key: ${quote(one.key)}, name: ${quote(one.name)}, plate: at(${quote(world.key)}, ${quote(`${one.key}.jpg`)}), focal: ${one.focal}, pitch: ${one.pitch}, centre: [${one.centre.join(", ")}], width: ${one.width}, fire: [${one.fire.join(", ")}]${one.wall === undefined ? "" : `, wall: ${one.wall}`} },`;
  return [
    "  {",
    `    key: ${quote(world.key)},`,
    `    name: ${quote(world.name)},`,
    "    plates: [",
    ...world.plates.map(plate),
    "    ],",
    `    frame: { src: ${quote(world.frame.src)}, openX: ${world.frame.openX}, openY: ${world.frame.openY} },`,
    `    sun: { color: ${quote(world.sun.color)}, power: ${world.sun.power}, from: [${world.sun.from.join(", ")}] },`,
    `    fill: [${quote(world.fill[0])}, ${quote(world.fill[1])}, ${world.fill[2]}],`,
    `    fire: ${quote(world.fire)},`,
    `    heat: ${world.heat},`,
    `    air: ${quote(world.air)},`,
    `    glow: ${world.glow},`,
    `    accent: ${quote(world.accent)},`,
    `    hot: ${quote(world.hot)},`,
    `    deep: [${world.deep.join(", ")}],`,
    "  },",
  ].join("\n");
}

export { PLATE_H, PLATE_W };

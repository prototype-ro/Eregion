/*
 * The table as a place: where each seat's mat lies around it, and where everything lies on a mat. Pure geometry in
 * table units (a card is one unit wide), no three.js, so it can be tested and so an avatar layer can use the same
 * numbers.
 *
 * Every seat has the same anatomy, turned toward its owner, the one players know from paper:
 *
 *        (table centre)
 *   +----+--------------------------+----+
 *   |    |        creatures         | ex |     u runs to the owner's right, v toward the table centre,
 *   |    +----------------+---------+ gy |     the origin is the middle of the mat.
 *   | cz |     lands      |  other  | lb |
 *   +----+----------------+---------+----+
 *        (owner)
 */

import type { GameObject, ObjectId } from "./protocol.ts";

export const MAT_W = 12;
export const MAT_D = 7;
/** A card's height for a width of one. */
export const CARD_RATIO = 1.395;

export interface SeatSpot {
  /** Index into TableState.seats. */
  index: number;
  /** Direction from the table centre to the seat, as atan2(z, x). The local seat is at +z, nearest the viewer. */
  angle: number;
  /** The middle of the mat. */
  x: number;
  z: number;
}

/** How far a mat's inner edge is from the table centre. */
export function innerRadius(count: number): number {
  if (count <= 2) return 2.1;
  return Math.max(2.6, (MAT_W / 2 + 0.4) / Math.tan(Math.PI / count));
}

/** The radius of the table top: every mat fits on it with a margin. */
export function tableRadius(count: number): number {
  return Math.hypot(MAT_W / 2, innerRadius(count) + MAT_D) + 1.4;
}

/**
 * Seats around the table in turn order, clockwise as seen from above, the local seat nearest the viewer. A spectator
 * (youIndex < 0) sits behind the first seat.
 */
export function seatSpots(count: number, youIndex: number): SeatSpot[] {
  const base = youIndex < 0 ? 0 : youIndex;
  const radius = innerRadius(count) + MAT_D / 2;
  return Array.from({ length: count }, (_, index) => {
    const steps = (index - base + count) % count;
    const angle = Math.PI / 2 + (steps * 2 * Math.PI) / count;
    return { index, angle, x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
  });
}

/** A point of a seat's mat in table space. */
export function matToTable(spot: SeatSpot, u: number, v: number): { x: number; z: number } {
  const fx = -Math.cos(spot.angle);
  const fz = -Math.sin(spot.angle);
  return { x: spot.x + u * -fz + v * fx, z: spot.z + u * fx + v * fz };
}

/** The mat a table point lies on, with its place there, or null. */
export function tableToMat(spots: SeatSpot[], x: number, z: number): { index: number; u: number; v: number } | null {
  for (const spot of spots) {
    const fx = -Math.cos(spot.angle);
    const fz = -Math.sin(spot.angle);
    const dx = x - spot.x;
    const dz = z - spot.z;
    const u = dx * -fz + dz * fx;
    const v = dx * fx + dz * fz;
    if (Math.abs(u) <= MAT_W / 2 && Math.abs(v) <= MAT_D / 2) return { index: spot.index, u, v };
  }
  return null;
}

/** The turn about the vertical axis that points a lying card's top at the table centre from this seat. */
export const seatTurn = (spot: SeatSpot) => Math.PI / 2 - spot.angle;

// ---- A mat ----

export type ZoneKey = "creatures" | "lands" | "others" | "command" | "library" | "graveyard" | "exile";

export interface MatZone {
  key: ZoneKey;
  u: number;
  v: number;
  w: number;
  d: number;
  /** Holds something: its marking fades. */
  filled: boolean;
}

export interface MatCard {
  id: ObjectId;
  u: number;
  v: number;
  /** Width in table units. */
  s: number;
  tapped: boolean;
  /** Draw order within the mat: higher lies on top. */
  layer: number;
  /** The top card of its stack: it carries the chip. */
  top: boolean;
  /** How many identical cards this stack holds (on the top card only; 1 when alone). */
  count: number;
}

export interface MatPlan {
  cards: MatCard[];
  zones: MatZone[];
  /** Where the piles lie: the place of the top card. */
  piles: Record<"command" | "library" | "graveyard" | "exile", { u: number; v: number; s: number }>;
  /** The other players' hands: backs standing along the owner's edge. */
  hand: { u: number; v: number; s: number; lean: number }[];
}

const SIDE = 1.75; // width of the command column and of the piles column
export const FIELD_W = MAT_W - 2 * SIDE - 0.5;
const FRONT_V = 1.72;
const BACK_V = -1.72;
const BAND_D = 3.2;
const LANDS_SHARE = 0.6;
export const PILE_S = 1.12;
export const MAX_CARD = 1.22;
const MIN_CARD = 0.62;
/** How far an attacker being declared steps out of its row. */
export const ATTACK_STEP = 0.75;

const isCreature = (object: GameObject) => object.typeLine.includes("Creature") || (object.faceDown && !object.typeLine) || (object.power !== null && object.toughness !== null && !object.typeLine.includes("Vehicle"));
const isLand = (object: GameObject) => object.typeLine.includes("Land");

export function laneOf(object: GameObject): "creatures" | "lands" | "others" {
  if (isCreature(object)) return "creatures";
  return isLand(object) ? "lands" : "others";
}

/** Cards that look and stand the same are one stack with a count. */
function sameKey(object: GameObject): string {
  return [object.name, object.image?.normal ?? "", object.kind, object.tapped, object.summoningSick, object.power, object.toughness, object.faceDown, object.controller].join("|");
}

interface Group {
  ids: ObjectId[];
  tapped: boolean;
  attacking: boolean;
  attached: GameObject[];
}

function groupsOf(objects: GameObject[], attachedTo: Map<ObjectId, GameObject[]>, attacking: ReadonlySet<ObjectId>): Group[] {
  const groups: Group[] = [];
  const byKey = new Map<string, Group>();
  for (const object of objects) {
    const attached = attachedTo.get(object.id) ?? [];
    const plain = attached.length === 0 && Object.keys(object.counters).length === 0 && object.damage === 0 && !attacking.has(object.id);
    const key = plain ? sameKey(object) : null;
    const known = key ? byKey.get(key) : undefined;
    if (known) known.ids.push(object.id);
    else {
      const group: Group = { ids: [object.id], tapped: object.tapped, attacking: attacking.has(object.id), attached };
      groups.push(group);
      if (key) byKey.set(key, group);
    }
  }
  return groups;
}

/** How wide a stack stands for a card width of one. */
const FAN = 0.16;
const widthOf = (group: Group) => (group.tapped ? CARD_RATIO : 1) + FAN * (Math.min(group.ids.length, 4) - 1) + 0.2 * group.attached.length;

function layRow(groups: Group[], center: number, width: number, v: number, cards: MatCard[], layerBase: number): void {
  if (groups.length === 0) return;
  const gap = 0.16;
  const units = groups.reduce((sum, group) => sum + widthOf(group), 0) + gap * (groups.length - 1);
  // First the cards shrink to fit; past the smallest size they overlap instead.
  const s = Math.max(MIN_CARD, Math.min(MAX_CARD, width / units, (BAND_D - 0.75) / CARD_RATIO));
  const natural = units * s;
  const squeeze = natural > width ? (width - widthOf(groups[groups.length - 1]) * s) / (natural - widthOf(groups[groups.length - 1]) * s) : 1;
  let at = center - Math.min(natural, width) / 2;
  let layer = layerBase;
  for (const group of groups) {
    const own = widthOf(group) * s;
    const shown = Math.min(group.ids.length, 4);
    const body = (group.tapped ? CARD_RATIO : 1) * s;
    const rowV = v + (group.attacking ? ATTACK_STEP : 0);
    // What is attached peeks out behind its host, up and to the right.
    group.attached.forEach((object, order) => {
      const off = (group.attached.length - order) * 0.2 * s;
      cards.push({ id: object.id, u: at + body / 2 + off, v: rowV + off * 1.1, s: s * 0.94, tapped: false, layer: (layer += 1), top: false, count: 1 });
    });
    group.ids.forEach((id, order) => {
      const fromTop = group.ids.length - 1 - order;
      const step = Math.max(0, shown - 1 - Math.min(fromTop, shown - 1));
      const top = fromTop === 0;
      cards.push({ id, u: at + body / 2 + step * FAN * s, v: rowV, s, tapped: group.tapped, layer: (layer += 1), top, count: top ? group.ids.length : 1 });
    });
    at += (own + gap * s) * squeeze;
  }
}

export interface MatInput {
  battlefield: GameObject[];
  command: GameObject[];
  graveyardCount: number;
  exileCount: number;
  libraryCount: number;
  /** Backs to stand at the owner's edge; 0 for the local seat, whose hand is held up instead. */
  handBacks: number;
  /** Attackers being declared: they step out of their row. Declared attackers are not here: they have left the mat. */
  stepping: ReadonlySet<ObjectId>;
  /** Objects that are not on this mat for now (attackers standing at the defender's edge). */
  away: ReadonlySet<ObjectId>;
  /** Lay the battlefield out in the order given, unsorted: while slots are held (reflow.ts), nothing moves. */
  keepOrder?: boolean;
}

export function planMat(input: MatInput): MatPlan {
  const here = input.battlefield.filter((object) => !input.away.has(object.id));
  const ids = new Set(here.map((object) => object.id));
  const attachedTo = new Map<ObjectId, GameObject[]>();
  const hosts: GameObject[] = [];
  for (const object of here) {
    if (object.attachedTo && ids.has(object.attachedTo)) attachedTo.set(object.attachedTo, [...(attachedTo.get(object.attachedTo) ?? []), object]);
    else hosts.push(object);
  }
  const lanes = { creatures: [] as GameObject[], lands: [] as GameObject[], others: [] as GameObject[] };
  for (const object of hosts) lanes[laneOf(object)].push(object);
  // Lands of a kind side by side, so the row reads as a mana base.
  if (!input.keepOrder) lanes.lands.sort((a, b) => a.name.localeCompare(b.name) || Number(a.tapped) - Number(b.tapped));

  const cards: MatCard[] = [];
  const landsW = FIELD_W * LANDS_SHARE - 0.25;
  const othersW = FIELD_W * (1 - LANDS_SHARE) - 0.25;
  const landsU = -FIELD_W / 2 + landsW / 2;
  const othersU = FIELD_W / 2 - othersW / 2;
  layRow(groupsOf(lanes.lands, attachedTo, input.stepping), landsU, landsW, BACK_V, cards, 0);
  layRow(groupsOf(lanes.others, attachedTo, input.stepping), othersU, othersW, BACK_V, cards, 40);
  layRow(groupsOf(lanes.creatures, attachedTo, input.stepping), 0, FIELD_W, FRONT_V, cards, 80);

  const left = -MAT_W / 2 + SIDE / 2 + 0.1;
  const right = MAT_W / 2 - SIDE / 2 - 0.1;
  const pileD = PILE_S * CARD_RATIO + 0.3;
  const piles = {
    command: { u: left, v: BACK_V, s: PILE_S },
    library: { u: right, v: -pileD - 0.12, s: PILE_S },
    graveyard: { u: right, v: 0, s: PILE_S },
    exile: { u: right, v: pileD + 0.12, s: PILE_S },
  };
  const pileZone = (key: "command" | "library" | "graveyard" | "exile", filled: boolean): MatZone => ({ key, u: piles[key].u, v: piles[key].v, w: PILE_S, d: PILE_S * CARD_RATIO, filled });
  const zones: MatZone[] = [
    { key: "creatures", u: 0, v: FRONT_V, w: FIELD_W, d: BAND_D, filled: lanes.creatures.length > 0 },
    { key: "lands", u: landsU, v: BACK_V, w: landsW, d: BAND_D, filled: lanes.lands.length > 0 },
    { key: "others", u: othersU, v: BACK_V, w: othersW, d: BAND_D, filled: lanes.others.length > 0 },
    pileZone("command", input.command.length > 0),
    pileZone("library", input.libraryCount > 0),
    pileZone("graveyard", input.graveyardCount > 0),
    pileZone("exile", input.exileCount > 0),
  ];

  const backs = Math.min(input.handBacks, 12);
  const step = backs > 1 ? Math.min(0.62, 6.4 / (backs - 1)) : 0;
  const hand = Array.from({ length: backs }, (_, order) => {
    const off = order - (backs - 1) / 2;
    return { u: off * step, v: -MAT_D / 2 - 0.55, s: 0.92, lean: off * 0.05 };
  });
  return { cards, zones, piles, hand };
}

/** Where attackers stand at a defender's front edge, in the defender's mat: a row facing the defender. */
export function attackRow(count: number): { u: number; v: number; s: number }[] {
  const s = Math.min(MAX_CARD, (FIELD_W + 2) / Math.max(1, count * 1.12));
  const step = s * 1.12;
  return Array.from({ length: count }, (_, order) => ({ u: (order - (count - 1) / 2) * step, v: MAT_D / 2 + 0.35 + (s * CARD_RATIO) / 2, s }));
}

/** The corners of what a view of one seat's table must show: the mat, the hand behind it, the strip in front where attackers stand. */
export function seatViewBox(): { u0: number; u1: number; v0: number; v1: number } {
  return { u0: -MAT_W / 2 - 0.25, u1: MAT_W / 2 + 0.25, v0: -MAT_D / 2 - 0.3, v1: MAT_D / 2 + 0.5 + MAX_CARD * CARD_RATIO };
}

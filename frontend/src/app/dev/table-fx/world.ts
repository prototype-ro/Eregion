/*
 * The painted worlds, their solved cameras and the board, taken from the table-plate study (copied, so edits to the
 * study or to the real table cannot break this page). Added here: the interface colours each world lends (from the
 * table-polish study) and the made-up boards the effects are tried on.
 */

import { CARDS, type LabCard } from "../table-lab/mock";

export const PLATE_W = 1456;
export const PLATE_H = 816;
export const FIELD_W = 0.8;

export interface Plate { key: string; name: string; plate: string; focal: number; pitch: number; centre: [number, number]; width: number; fire: [number, number]; wall?: number }
export interface View extends Plate { height: number; z0: number; x0: number }

export interface World {
  key: "wasteland" | "drevan"; name: string; plates: Plate[];
  frame: { src: string; openX: number; openY: number };
  sun: { color: string; power: number; from: [number, number, number] };
  fill: [string, string, number];
  fire: string; heat: number; air: string; wet: number; glow: number;
  /** The interface colours: the world's light, its heat, its deepest shadow (r,g,b). */
  accent: string; hot: string; deep: string;
}

export const WORLDS: World[] = [
  {
    key: "wasteland", name: "Wasteland",
    plates: [
      { key: "1", name: "From above", plate: "/dev-lab/table/plate-map.jpg", focal: 1100, pitch: 74, centre: [775, 400], width: 930, fire: [295, 75] },
      { key: "2", name: "Across the field", plate: "/dev-lab/table/plate-horizon.jpg", focal: 1000, pitch: 34, centre: [728, 480], width: 930, fire: [55, 290], wall: 345 },
    ],
    frame: { src: "/dev-lab/table/slot-frame.png", openX: 0.775, openY: 0.858 },
    sun: { color: "#c4efe8", power: 2.2, from: [-0.12, 0.85, -0.95] },
    fill: ["#b9d6d2", "#7a1c14", 0.6],
    fire: "#ff8a3a", heat: 0.05, air: "#8fd0c8", wet: 0.6, glow: 1,
    accent: "#86e0d4", hot: "#ff6a4a", deep: "5,10,13",
  },
  {
    key: "drevan", name: "Drevan Table",
    plates: [
      { key: "1", name: "From above", plate: "/dev-lab/table/kaalia2-map.jpg", focal: 1100, pitch: 86, centre: [728, 425], width: 1130, fire: [108, 16] },
      { key: "2", name: "Across the field", plate: "/dev-lab/table/kaalia2-horizon.jpg", focal: 1000, pitch: 23, centre: [728, 548], width: 1000, fire: [158, 255], wall: 345 },
    ],
    frame: { src: "/dev-lab/table/slot-frame-kaalia.png", openX: 0.83, openY: 0.87 },
    sun: { color: "#ffd2a0", power: 2.4, from: [-0.75, 0.7, -0.8] },
    fill: ["#b4bcd8", "#7a4a26", 0.6],
    fire: "#ffa040", heat: 0, air: "#f0b878", wet: 0.15, glow: 0,
    accent: "#f2b25c", hot: "#ff7a4a", deep: "18,11,8",
  },
];

/** Camera height and position that put the middle of the field on the plate's chosen point at the chosen width. */
function solve(plate: Plate): View {
  const pitch = (plate.pitch * Math.PI) / 180;
  const v = (plate.centre[1] - PLATE_H / 2) / plate.focal;
  const depth = (FIELD_W * plate.focal) / plate.width;
  return {
    ...plate,
    height: depth * (Math.sin(pitch) + v * Math.cos(pitch)),
    z0: -depth * (Math.cos(pitch) - v * Math.sin(pitch)),
    x0: (-(plate.centre[0] - PLATE_W / 2) / plate.focal) * depth,
  };
}
export const VIEWS: View[][] = WORLDS.map((world) => world.plates.map(solve));

/** Where a plate pixel on the ground lies in the scene. */
export function ground(view: View, px: number, py: number): [number, number] {
  const pitch = (view.pitch * Math.PI) / 180;
  const v = (py - PLATE_H / 2) / view.focal;
  const depth = view.height / (Math.sin(pitch) + v * Math.cos(pitch));
  return [view.x0 + ((px - PLATE_W / 2) / view.focal) * depth, -depth * (Math.cos(pitch) - v * Math.sin(pitch))];
}

export type Row = "far" | "mid" | "near";
export const ROWS: Row[] = ["far", "mid", "near"];
export const ROW_Z: Record<Row, number> = { far: -0.108, mid: 0, near: 0.108 };
export type Slot = [number, number, number];

/** The chosen zone layout: commander on the left, the piles on the right. */
export const LAYOUT: { rowX: number; rowMax: number; exile: Slot; grave: Slot; commander: Slot; library: Slot } = {
  rowX: 0, rowMax: 0.58, exile: [0.352, -0.112, 1], grave: [0.352, 0, 1], commander: [-0.352, 0.112, 1], library: [0.352, 0.112, 1],
};

type Seat = [string, boolean?];
/** Twelve cards. */
export const BOARD: Record<Row, Seat[]> = {
  far: [["Serra Angel"], ["Baneslayer Angel", true], ["Shivan Dragon"], ["Wind Drake"]],
  mid: [["Sol Ring", true], ["Arcane Signet"], ["Rhystic Study"], ["Lightning Greaves"]],
  near: [["Plains"], ["Mountain", true], ["Swamp"], ["Command Tower"]],
};
/** Twenty-eight more, for the crowded board of forty. */
export const BOARD_MORE: Record<Row, Seat[]> = {
  far: [["Llanowar Elves", true], ["Solemn Simulacrum"], ["Grizzly Bears"], ["Goblin Piker", true], ["Serra Angel"], ["Wind Drake", true], ["Llanowar Elves"], ["Shivan Dragon", true], ["Grizzly Bears"]],
  mid: [["Smothering Tithe"], ["Swiftfoot Boots", true], ["Sol Ring"], ["Arcane Signet", true], ["Rhystic Study"], ["Lightning Greaves"], ["Smothering Tithe", true], ["Swiftfoot Boots"]],
  near: [["Island", true], ["Forest"], ["Plains", true], ["Plains"], ["Mountain"], ["Swamp", true], ["Island"], ["Forest", true], ["Forest"], ["Command Tower", true], ["Mountain"]],
};

export const find = (name: string): LabCard => CARDS.find((card) => card.name === name) ?? CARDS[0];

/** What each spell in the hand is: its mana colour and whether it stays on the board. */
export const SPELLS: Record<string, { mana: "R" | "U" | "W" | "G" | "B"; permanent: boolean; row?: Row }> = {
  "Kaalia of the Vast": { mana: "R", permanent: true, row: "far" },
  "Shivan Dragon": { mana: "R", permanent: true, row: "far" },
  "Serra Angel": { mana: "W", permanent: true, row: "far" },
  "Grizzly Bears": { mana: "G", permanent: true, row: "far" },
  "Sol Ring": { mana: "W", permanent: true, row: "mid" },
  "Lightning Bolt": { mana: "R", permanent: false },
  Counterspell: { mana: "U", permanent: false },
  "Swords to Plowshares": { mana: "W", permanent: false },
  Cultivate: { mana: "G", permanent: false },
  "Demonic Tutor": { mana: "B", permanent: false },
  "Wrath of God": { mana: "W", permanent: false },
};

export const HAND: string[] = ["Shivan Dragon", "Lightning Bolt", "Kaalia of the Vast", "Counterspell", "Serra Angel", "Demonic Tutor", "Wrath of God"];
/** What the library gives, in order, over and over. */
export const DRAWS: string[] = ["Grizzly Bears", "Swords to Plowshares", "Sol Ring", "Cultivate", "Shivan Dragon", "Lightning Bolt", "Serra Angel", "Counterspell"];

/*
 * Asset bench model: the slots a painted layer can go in, the shipped variants, and the one Settings object that
 * describes a whole look. Development only.
 */

export type SlotId = "backdrop" | "board" | "frame" | "back" | "corners" | "medal" | "medalSmall" | "bar" | "shield";
export type SlotKind = "photo" | "piece" | "frame";
export type CornerPart = "tr" | "bl" | "br";

export interface SlotDef { id: SlotId; label: string; hint: string; kind: SlotKind; none: boolean }

export const SLOTS: SlotDef[] = [
  { id: "backdrop", label: "Backdrop", hint: "The painting behind the board", kind: "photo", none: true },
  { id: "board", label: "Board", hint: "Flat top-down playing surface", kind: "photo", none: false },
  { id: "frame", label: "Board frame", hint: "Lies over the board edge; the opening is found from the cut-out", kind: "frame", none: true },
  { id: "back", label: "Card back", hint: "Library pile", kind: "photo", none: false },
  { id: "corners", label: "Interface corners", hint: "One image drawn top left and mirrored, or four separate", kind: "piece", none: true },
  { id: "medal", label: "Medallion", hint: "Your life total", kind: "piece", none: false },
  { id: "medalSmall", label: "Small medallion", hint: "Rival life totals", kind: "piece", none: false },
  { id: "bar", label: "Bar", hint: "Phase bar and pass bar", kind: "piece", none: false },
  { id: "shield", label: "Shield", hint: "Library count", kind: "piece", none: false },
];

export interface Variant {
  id: string;
  slot: SlotId;
  name: string;
  builtin: boolean;
  /** Shipped file, for built-in variants. */
  src?: string;
  srcs?: Partial<Record<CornerPart, string>>;
  /** The owner's own image, kept in the browser only. */
  blob?: Blob;
  extra?: Partial<Record<CornerPart, Blob>>;
  /** Remove the black background by flood fill from the edges. */
  cut: boolean;
  threshold: number;
  feather: number;
}

const A = "/dev-lab/table";
const shipped = (slot: SlotId, key: string, name: string, file: string, srcs?: Variant["srcs"]): Variant => ({
  id: `shipped:${key}`, slot, name, builtin: true, src: `${A}/${file}`, srcs, cut: false, threshold: 26, feather: 1,
});

export const BUILTIN: Variant[] = [
  shipped("backdrop", "backdrop", "Sunset citadel", "backdrop.jpg"),
  shipped("board", "board", "Navy marble compass", "board.jpg"),
  shipped("frame", "frame", "Stone and gold frame", "frame.png"),
  shipped("back", "back", "Shipped back", "back.jpg"),
  shipped("corners", "corners", "Shipped corners (four)", "corner-tl.png", { tr: `${A}/corner-tr.png`, bl: `${A}/corner-bl.png`, br: `${A}/corner-br.png` }),
  shipped("medal", "medal", "Ornate medallion", "medal.png"),
  shipped("medal", "medal2-as-main", "Plain medallion", "medal2.png"),
  shipped("medalSmall", "medal2", "Plain medallion", "medal2.png"),
  shipped("medalSmall", "medal-as-small", "Ornate medallion", "medal.png"),
  shipped("bar", "bar", "Shipped bar", "bar.png"),
  shipped("shield", "shield", "Shipped shield", "shield.png"),
  shipped("shield", "square", "Shipped square", "square.png"),
];

export type Choice = Record<SlotId, string>;
export const NONE = "none";

export const CHOICE_DEFAULT: Choice = {
  backdrop: "shipped:backdrop",
  board: "shipped:board",
  frame: "shipped:frame",
  back: "shipped:back",
  corners: "shipped:corners",
  medal: "shipped:medal",
  medalSmall: "shipped:medal2",
  bar: "shipped:bar",
  shield: "shipped:shield",
};

export interface Settings {
  /** "screen": fixed picture behind a see-through canvas. "plane": a big upright plane in the 3D scene. */
  backdropMode: "screen" | "plane";
  /** Shift of the backdrop, in percent of the screen height. */
  backdropX: number;
  backdropY: number;
  backdropScale: number;
  backdropBlur: number;
  backdropDim: number;
  /** How far up the screen the dark fade under the backdrop reaches, 0 to 1. */
  bottomFade: number;
  /** Camera pitch in degrees: 90 looks straight down. */
  tilt: number;
  distance: number;
  /** Vertical field of view in degrees. */
  lens: number;
  /** Moves the board down the screen (positive) or up. */
  boardDrop: number;
  boardSize: number;
  cardSize: number;
  cards: number;
  /** Share of cards on the board that are tapped, 0 to 1. */
  tapped: number;
  shadow: number;
  /** Strength of the warm-to-cool tint across the board, 0 to 1. */
  warmth: number;
  /** Warm pool of light on the board. */
  glow: number;
  vignette: number;
  uiScale: number;
  handSize: number;
  showInterface: boolean;
}

/** The look the bench opens with. Paste new values here when a look is chosen. */
export const CURRENT: Settings = {
  backdropMode: "screen",
  backdropX: 0,
  backdropY: -41,
  backdropScale: 1.22,
  backdropBlur: 0.5,
  backdropDim: 0.12,
  bottomFade: 0.5,
  tilt: 47,
  distance: 1.24,
  lens: 30,
  boardDrop: 0.04,
  boardSize: 1,
  cardSize: 1.25,
  cards: 16,
  tapped: 0.25,
  shadow: 0.8,
  warmth: 0.8,
  glow: 0.4,
  vignette: 0.6,
  uiScale: 1,
  handSize: 1,
  showInterface: true,
};

export interface Snapshot { name: string; settings: Settings; choice: Choice }

/** Where the frame's opening is, as a share of the frame picture. */
export interface Opening { x0: number; x1: number; y0: number; y1: number }

/** A slot's picture, ready to show: cut out if asked, with its size and (for frames) its opening. */
export interface Resolved { url: string; w: number; h: number; open?: Opening }

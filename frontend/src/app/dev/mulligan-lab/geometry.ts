/*
 * Where each card of the opening hand sits, for every variant and moment of the mulligan lab. Pure geometry: the
 * screen's size in, one pose per card out (centre, width, turn, tilt), so every change of moment or variant is a
 * transition between two poses and the same code serves a phone in portrait and a wide screen.
 */

export type Variant = "today" | "fan" | "row" | "deck" | "ground";
export type Moment = "keep" | "bottom" | "waiting" | "reveal" | "game";

export const RATIO = 88 / 63;

export interface Pose {
  /** Centre of the card in stage pixels. */
  x: number;
  y: number;
  w: number;
  /** Turn in the screen's plane, degrees. */
  rot: number;
  /** Lean back into the ground, degrees (variant D). */
  tilt: number;
  scale: number;
  z: number;
  /** Shows its back. */
  flip: boolean;
  /** 0 = lit, 1 = black. */
  dim: number;
  /** 0 on the ground, 1 high above it: sets the length of the shadow. */
  lift: number;
  gone: boolean;
}

export interface Box {
  W: number;
  H: number;
  narrow: boolean;
  /** Heights of the top and bottom bands. */
  top: number;
  bottom: number;
}

export interface LayoutIn {
  variant: Variant;
  moment: Moment;
  box: Box;
  count: number;
  /** For each card, its place in the bottom order (0 first), or -1. */
  order: number[];
  /** The card in focus (keyboard, deck variant's front card), or -1. */
  focus: number;
  hover: number;
  /** Card that the reveal question is about, or -1. */
  reveal: number;
  size: number;
  /** 0..1 */
  spacing: number;
  /** 0..1 */
  arc: number;
  commander: boolean;
  /** Gathering for a new hand. */
  gather: boolean;
  /** About to be dealt: cards start where the gather ended. */
  dealing: boolean;
}

export interface LayoutOut {
  cards: Pose[];
  commander: Pose | null;
  /** The library pile (ground variant, and in the game). */
  pile: Pose | null;
  /** The row the chosen cards wait in (row variant). */
  shelf: { x: number; y: number; w: number; label: { x: number; y: number } } | null;
  /** Thumbnails of the whole hand (deck variant). */
  strip: { x: number; y: number; w: number; gap: number } | null;
  /** Where a line about the focused card can go, under it. */
  info: { x: number; y: number; w: number } | null;
  /** Arrows beside the deck variant's front card. */
  arrows: { left: number; right: number; y: number } | null;
  /** The hand's centre, for the pool of light. */
  centre: { x: number; y: number; r: number };
}

const base = (): Pose => ({ x: 0, y: 0, w: 100, rot: 0, tilt: 0, scale: 1, z: 1, flip: false, dim: 0, lift: 0.15, gone: false });

export function bandHeights(W: number, H: number): Box {
  const narrow = W < 560 || W / H < 0.9;
  return { W, H, narrow, top: narrow ? 96 : 74, bottom: narrow ? 176 : 132 };
}

/** A small, stable turn for a card, so a stack never looks machine-straight. */
const jitter = (i: number) => (((i * 7919) % 13) / 13 - 0.5) * 2;

export function layout(input: LayoutIn): LayoutOut {
  const { box, variant, moment } = input;
  const out: LayoutOut = { cards: [], commander: null, pile: null, shelf: null, strip: null, info: null, arrows: null, centre: { x: box.W / 2, y: box.H / 2, r: box.W / 2 } };

  // The hand area, between the bands and right of the commander on a wide screen.
  const padX = box.narrow ? 12 : 40;
  let L = padX;
  const R = box.W - padX;
  let T = box.top + (box.narrow ? 4 : 10);
  const B = box.H - box.bottom;

  if (input.commander && moment !== "game" && variant !== "today") {
    if (box.narrow) {
      const cw = Math.min(62, box.W * 0.17);
      out.commander = { ...base(), x: padX + cw / 2, y: T + (cw * RATIO) / 2, w: cw, z: 5, lift: 0.1 };
      T += cw * RATIO + 14;
    } else {
      const cw = Math.min(168, box.W * 0.105, (B - T) * 0.5 / RATIO);
      out.commander = { ...base(), x: padX + cw / 2, y: (T + B) / 2, w: cw, z: 5, lift: 0.12 };
      L = padX + cw + Math.max(28, box.W * 0.03);
    }
  }

  const n = input.count;
  const chosen = (i: number) => input.order[i] >= 0;
  const keptIdx = [...Array(n).keys()].filter((i) => !chosen(i));
  const after = moment === "waiting" || moment === "reveal" || moment === "game";

  const place = (sub: LayoutIn, into: LayoutOut) => {
    if (sub.moment === "game" || variant === "today") handInGame(sub, into, after);
    else if (variant === "fan") fan(sub, into, L, R, T, B);
    else if (variant === "row") row(sub, into, L, R, T, B);
    else if (variant === "deck") deck(sub, into, L, R, T, B);
    else ground(sub, into, L, R, T, B);
  };
  if (after && variant !== "ground" && variant !== "today" && moment !== "game" && keptIdx.length < n) {
    // Once the bottom cards are gone the kept hand closes ranks: lay out only those, then map back.
    const map = (i: number) => keptIdx.indexOf(i);
    const sub: LayoutIn = { ...input, count: keptIdx.length, order: keptIdx.map(() => -1), focus: map(input.focus), hover: map(input.hover), reveal: map(input.reveal) };
    const inner: LayoutOut = { ...out, cards: [] };
    place(sub, inner);
    const far = { ...base(), x: box.W / 2, y: box.H + 200, gone: true };
    Object.assign(out, inner, { cards: [...Array(n).keys()].map((i) => (map(i) >= 0 ? inner.cards[map(i)] : far)) });
  } else place(input, out);

  // Cards put on the bottom leave once the choice is sent (except in the ground variant, where they stay under the pile).
  if (after && moment !== "game") {
    for (let i = 0; i < n; i++) {
      if (!chosen(i) || variant === "ground") continue;
      const p = out.cards[i];
      out.cards[i] = { ...p, y: box.H + p.w * RATIO, gone: true, flip: true };
    }
  }
  // Waiting: the kept hand steps back, still there to look at.
  if (moment === "waiting" && variant !== "today") {
    const cx = out.centre.x;
    const cy = out.centre.y;
    for (const i of keptIdx) {
      const p = out.cards[i];
      out.cards[i] = { ...p, x: cx + (p.x - cx) * 0.86, y: cy + (p.y - cy) * 0.86 + p.w * 0.12, scale: p.scale * 0.86, lift: 0.08 };
    }
  }
  if (moment === "reveal" && variant !== "deck") {
    for (const i of keptIdx) {
      const p = out.cards[i];
      out.cards[i] = i === input.reveal ? { ...p, y: p.y - p.w * RATIO * 0.16, scale: p.scale * 1.12, z: 90, lift: 0.7, rot: p.rot * 0.3 } : { ...p, dim: 0.55 };
    }
  }

  // A new hand: everything goes face down to one point, and is dealt from there.
  if (input.gather || input.dealing) {
    const gx = out.pile ? out.pile.x : out.centre.x;
    const gy = out.pile ? out.pile.y : out.centre.y;
    const gw = out.pile ? out.pile.w : out.cards[0]?.w ?? 100;
    out.cards = out.cards.map((p, i) => ({ ...p, x: gx + jitter(i) * 3, y: gy - i * 1.5, w: gw, rot: jitter(i) * 4, tilt: out.pile ? p.tilt : 0, scale: 1, flip: true, dim: 0, lift: 0.1, z: 40 + i }));
  }
  return out;
}

/** The hand where the table keeps it during play: low at the bottom edge, fanned a little. */
function handInGame(input: LayoutIn, out: LayoutOut, after: boolean) {
  const { box } = input;
  const n = input.count;
  const kept = [...Array(n).keys()].filter((i) => !(after && input.order[i] >= 0));
  const w = box.narrow ? Math.min(box.W * 0.24, 100) : Math.min(box.H * 0.15, 132);
  const h = w * RATIO;
  const step = w * (box.narrow ? 0.5 : 0.62);
  const k = kept.length;
  const cx = box.W / 2;
  const y = box.H - h * (box.narrow ? 0.34 : 0.42);
  for (let i = 0; i < n; i++) out.cards.push({ ...base(), x: cx, y: box.H + h, w, gone: true });
  kept.forEach((i, j) => {
    const t = k > 1 ? (j - (k - 1) / 2) / ((k - 1) / 2) : 0;
    const raised = input.hover === i || input.focus === i;
    const marked = input.moment === "bottom" && input.order[i] >= 0;
    const up = raised ? h * 0.35 : marked ? h * 0.22 : 0;
    out.cards[i] = { ...base(), x: cx + (j - (k - 1) / 2) * step, y: y + t * t * h * 0.05 - up, w, rot: t * 6, z: raised ? 60 : 10 + j, lift: raised ? 0.5 : marked ? 0.3 : 0.12, scale: raised ? 1.12 : 1 };
  });
  if (input.commander) {
    const cw = w * 0.82;
    out.commander = { ...base(), x: (box.narrow ? 10 : 28) + cw / 2, y: box.H - cw * RATIO * 0.5 - (box.narrow ? 10 : 22), w: cw, z: 5, lift: 0.05 };
  }
  const pw = w * 0.82;
  out.pile = { ...base(), x: box.W - (box.narrow ? 10 : 28) - pw / 2, y: box.H - pw * RATIO * 0.5 - (box.narrow ? 10 : 22), w: pw, z: 4, flip: true, lift: 0.05 };
  out.centre = { x: cx, y: box.H, r: box.W * 0.4 };
}

function fan(input: LayoutIn, out: LayoutOut, L: number, R: number, T: number, B: number) {
  const { box } = input;
  const n = input.count;
  const rows = box.narrow ? [Math.ceil(n / 2), Math.floor(n / 2)] : [n];
  const s = 0.42 + 0.5 * input.spacing;
  const kmax = Math.max(...rows);
  const drop = 0.3 * input.arc;
  const ww = ((R - L) * 0.96) / (1 + (kmax - 1) * s);
  // Two rows on a phone: the lower row covers as little of the upper one as the height allows.
  const room = (B - T) / (Math.min(ww, box.narrow ? 150 : 250) * RATIO);
  const overlapY = rows.length > 1 ? Math.max(0.62, Math.min(0.94, (room - 1 - 0.14 - drop) / (rows.length - 1))) : 0;
  const hRows = 1 + (rows.length - 1) * overlapY + 0.14 + drop;
  const wh = (B - T) / (hRows * RATIO);
  const w = Math.min(ww, wh, box.narrow ? 150 : 250) * input.size;
  const h = w * RATIO;
  const cx = (L + R) / 2;
  const blockH = h * hRows;
  const top = (T + B) / 2 - blockH / 2 + h * 0.07;
  let index = 0;
  rows.forEach((k, r) => {
    const rowY = top + h / 2 + r * h * overlapY;
    for (let j = 0; j < k; j++, index++) {
      const i = index;
      const t = k > 1 ? (j - (k - 1) / 2) / ((k - 1) / 2) : 0;
      const step = w * s;
      let pose: Pose = { ...base(), x: cx + (j - (k - 1) / 2) * step, y: rowY + t * t * h * drop, w, rot: t * input.arc * 16, z: 10 + r * 20 + j, lift: 0.2 };
      const raised = (input.hover === i || input.focus === i) && input.moment !== "waiting";
      if (input.order[i] >= 0 && input.moment === "bottom") pose = { ...pose, y: pose.y + h * 0.3, dim: 0.5, lift: 0.04, rot: pose.rot * 0.6 };
      if (raised) pose = { ...pose, y: pose.y - h * 0.14, scale: pose.scale * 1.1, rot: pose.rot * 0.35, z: 80, lift: 0.6 };
      out.cards.push(pose);
    }
  });
  out.centre = { x: cx, y: top + blockH / 2, r: Math.max(R - L, blockH) * 0.62 };
}

function row(input: LayoutIn, out: LayoutOut, L: number, R: number, T: number, B: number) {
  const { box, moment } = input;
  const n = input.count;
  const bottomMode = moment === "bottom";
  const inRow = [...Array(n).keys()].filter((i) => !(bottomMode && input.order[i] >= 0));
  const picked = [...Array(n).keys()].filter((i) => bottomMode && input.order[i] >= 0).sort((a, b) => input.order[a] - input.order[b]);
  const shelfScale = 0.62;
  for (let i = 0; i < n; i++) out.cards.push(base());

  if (box.narrow) {
    const gap = 6 + 10 * input.spacing;
    const cols = Math.ceil(n / 2);
    const ww = (R - L - (cols - 1) * gap) / cols;
    const infoH = 40;
    const wh = (B - T - infoH - gap) / (2 * RATIO + (bottomMode ? shelfScale * RATIO * 0.75 : 0));
    const w = Math.min(ww, wh, 120) * input.size;
    const h = w * RATIO;
    const shelfRoom = bottomMode ? h * shelfScale * 0.75 + 26 : 0;
    const blockH = 2 * h + gap + infoH + shelfRoom;
    const top = (T + B) / 2 - blockH / 2;
    // The grid closes ranks when a card leaves for the shelf, so it never shows a hole.
    const k0 = Math.min(cols, inRow.length);
    inRow.forEach((i, at) => {
      const r = at < cols ? 0 : 1;
      const k = r === 0 ? k0 : inRow.length - cols;
      const j = r === 0 ? at : at - cols;
      const x = (L + R) / 2 + (j - (k - 1) / 2) * (w + gap);
      const y = top + h / 2 + r * (h + gap);
      const raised = input.hover === i || input.focus === i;
      out.cards[i] = { ...base(), x, y, w, z: 10 + i, lift: raised ? 0.45 : 0.15, scale: raised ? 1.05 : 1 };
    });
    if (bottomMode) {
      const sw = w * shelfScale;
      const sy = top + 2 * h + gap + 30 + (sw * RATIO) / 2;
      picked.forEach((i, j) => {
        out.cards[i] = { ...base(), x: (L + R) / 2 + (j - (picked.length - 1) / 2) * (sw + 10), y: sy, w: sw, z: 30 + j, lift: 0.05 };
      });
      out.shelf = { x: L, y: sy - (sw * RATIO) / 2 - 6, w: R - L, label: { x: L, y: sy } };
    }
    const f = input.focus >= 0 ? input.focus : -1;
    if (f >= 0 && !(bottomMode && input.order[f] >= 0)) out.info = { x: (L + R) / 2, y: top + 2 * h + gap + 8, w: R - L };
    out.centre = { x: (L + R) / 2, y: top + blockH / 2, r: (R - L) * 0.7 };
    return;
  }

  const F = 1.32;
  const s = 0.6 + 0.42 * input.spacing;
  const shelfRoom = bottomMode ? 0.62 * RATIO * 0.62 + 0.1 : 0;
  const infoH = 54;
  const ww = ((R - L) * 0.96) / (1 + (n - 1) * s + (F - 1));
  const wh = (B - T - infoH) / (RATIO * (F + shelfRoom));
  const w = Math.min(ww, wh, 236) * input.size;
  const h = w * RATIO;
  const shelfH = bottomMode ? h * shelfScale + 26 : 0;
  const rowCy = (T + B - infoH - shelfH) / 2 + (F - 1) * h * 0.35;
  const k = inRow.length;
  const focus = inRow.includes(input.hover) ? input.hover : inRow.includes(input.focus) ? input.focus : -1;
  const widths = inRow.map((i) => (i === focus && moment !== "waiting" ? w * F : w));
  const xs: number[] = [];
  let x = 0;
  widths.forEach((wi, j) => {
    if (j > 0) x += w * s + (widths[j - 1] - w) / 2 + (wi - w) / 2;
    xs.push(x);
  });
  const span = k > 0 ? xs[k - 1] : 0;
  const cx = (L + R) / 2;
  inRow.forEach((i, j) => {
    const big = widths[j] > w;
    out.cards[i] = { ...base(), x: cx - span / 2 + xs[j], y: rowCy - (big ? (h * (F - 1)) / 2 : 0), w, scale: big ? F : 1, z: big ? 80 : 10 + j, lift: big ? 0.55 : 0.18 };
  });
  if (focus >= 0) {
    const p = out.cards[focus];
    out.info = { x: p.x, y: rowCy + h / 2 + 30, w: Math.max(w * F, 260) };
  }
  if (bottomMode) {
    const sw = w * shelfScale;
    const sy = B - (sw * RATIO) / 2 - 4;
    const startX = cx - ((Math.max(1, picked.length) - 1) * (sw + 14)) / 2;
    picked.forEach((i, j) => {
      out.cards[i] = { ...base(), x: startX + j * (sw + 14), y: sy, w: sw, z: 30 + j, lift: 0.06 };
    });
    out.shelf = { x: L, y: sy - (sw * RATIO) / 2 - 12, w: R - L, label: { x: L, y: sy } };
  }
  out.centre = { x: cx, y: rowCy, r: (R - L) * 0.55 };
}

function deck(input: LayoutIn, out: LayoutOut, L: number, R: number, T: number, B: number) {
  const { box } = input;
  const n = input.count;
  const stripGap = 6;
  const tw = box.narrow ? Math.min(50, (R - L - (n - 1) * stripGap) / n) : 58;
  const stripH = tw * RATIO + 30;
  const infoH = box.narrow ? 50 : 62;
  const room = B - T - stripH - infoH;
  const wb = Math.min(room / RATIO, (R - L) * (box.narrow ? 0.68 : 0.36), 380) * input.size;
  const hb = wb * RATIO;
  const off = 4 + 7 * input.spacing;
  const cx = (L + R) / 2 - off * 2;
  const cy = T + room / 2 + 6;
  const cur = Math.max(0, input.focus);
  for (let i = 0; i < n; i++) {
    const d = (i - cur + n) % n;
    const p: Pose = { ...base(), x: cx + d * off, y: cy - d * off * 0.55, w: wb, rot: d === 0 ? 0 : jitter(i) * (1 + input.arc * 3), z: 50 - d, dim: Math.min(0.75, d * 0.1), lift: d === 0 ? 0.35 : 0.2, scale: 1 - d * 0.012 };
    if (input.moment === "bottom" && input.order[i] >= 0 && d === 0) p.dim = 0.35;
    out.cards.push(p);
  }
  out.info = { x: cx, y: cy + hb / 2 + 22, w: Math.max(wb, 300) };
  out.strip = { x: (L + R) / 2, y: cy + hb / 2 + infoH + 10 + (tw * RATIO) / 2, w: tw, gap: stripGap };
  out.arrows = { left: cx - wb / 2 - (box.narrow ? 28 : 44), right: cx + wb / 2 + n * off * 0.4 + (box.narrow ? 28 : 44), y: cy };
  out.centre = { x: cx, y: cy, r: hb * 0.9 };
}

function ground(input: LayoutIn, out: LayoutOut, L: number, R: number, T: number, B: number) {
  const { box, moment } = input;
  const n = input.count;
  const tilt = input.arc * 16;
  const s = 0.7 + 0.32 * input.spacing;
  const order = input.order;
  const inRow = [...Array(n).keys()].filter((i) => order[i] < 0 || moment === "keep");
  const tucked = [...Array(n).keys()].filter((i) => order[i] >= 0 && moment !== "keep").sort((a, b) => order[a] - order[b]);
  for (let i = 0; i < n; i++) out.cards.push(base());
  const tuck = 0.3;
  const rows = box.narrow ? [Math.ceil(n / 2), Math.floor(n / 2) + 1] : [n + 1]; // +1: the pile takes a place
  const kmax = Math.max(...rows);
  const ww = ((R - L) * 0.96) / (1 + (kmax - 1) * s + 0.2);
  const hRows = box.narrow ? 1.95 + tuck * 2 : 1 + tuck * 2 + 0.1;
  const wh = (B - T) / (RATIO * hRows * Math.cos((tilt * Math.PI) / 180) + 0.1);
  const w = Math.min(ww, wh, box.narrow ? 120 : 220) * input.size;
  const h = w * RATIO * Math.cos((tilt * Math.PI) / 180);
  const cx = (L + R) / 2;
  const top = (T + B) / 2 - (h * hRows) / 2;
  if (box.narrow) {
    // Back row: the first four cards. Front row: the rest, and the pile at its right end.
    const k0 = rows[0];
    const backY = top + h / 2;
    const frontY = backY + h * 0.95;
    const backW = w * 0.94;
    const visible = inRow;
    const back = visible.slice(0, k0);
    const front = visible.slice(k0);
    back.forEach((i, j) => {
      out.cards[i] = poseOnGround(input, i, cx + (j - (back.length - 1) / 2) * backW * s, backY, backW, tilt, 10 + j);
    });
    const kf = front.length + 1;
    front.forEach((i, j) => {
      out.cards[i] = poseOnGround(input, i, cx + (j - (kf - 1) / 2) * w * s, frontY, w, tilt, 30 + j);
    });
    const px = cx + (kf - 1 - (kf - 1) / 2) * w * s + w * 0.08;
    out.pile = { ...base(), x: px, y: frontY, w, tilt, flip: true, z: 40, lift: 0.08 };
  } else {
    const k = inRow.length + 1;
    const y = top + h / 2 + h * 0.05;
    inRow.forEach((i, j) => {
      out.cards[i] = poseOnGround(input, i, cx + (j - (k - 1) / 2) * w * s, y, w, tilt, 10 + j);
    });
    const px = cx + ((k - 1) / 2) * w * s + w * 0.12;
    out.pile = { ...base(), x: px, y, w, tilt, flip: true, z: 40, lift: 0.08 };
  }
  const pile = out.pile!;
  tucked.forEach((i, j) => {
    out.cards[i] = { ...base(), x: pile.x + jitter(i) * 2, y: pile.y + h * tuck * (j + 1), w: pile.w, tilt, z: 39 - j, lift: 0.05, rot: jitter(i) * 1.5 };
  });
  // In the keep moment chosen cards are only marked; the order is drawn when you choose.
  if (moment === "bottom") {
    for (const i of inRow) if (order[i] >= 0) out.cards[i] = { ...out.cards[i], dim: 0.5 };
  }
  out.centre = { x: cx, y: top + (h * hRows) / 2, r: (R - L) * 0.55 };
}

function poseOnGround(input: LayoutIn, i: number, x: number, y: number, w: number, tilt: number, z: number): Pose {
  const raised = (input.hover === i || input.focus === i) && input.moment !== "waiting";
  if (!raised) return { ...base(), x, y, w, tilt, z, lift: 0.08 };
  // Picked up: it stands straighter and comes toward you.
  return { ...base(), x, y: y - w * RATIO * 0.1, w, tilt: tilt * 0.35, z: 80, scale: 1.1, lift: 0.55 };
}

/*
 * Picture work for the asset bench, all in the browser: black-background cut-out, finding a frame's opening,
 * pre-blurring the backdrop, and keeping the owner's own images in IndexedDB. Nothing leaves the machine.
 */

import type { Opening, Variant } from "./bench-model";

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image failed to load"));
    img.src = url;
  });
}

const urls = new WeakMap<Blob, string>();
/** One object URL per blob, reused. */
export function blobUrl(blob: Blob): string {
  let url = urls.get(blob);
  if (!url) {
    url = URL.createObjectURL(blob);
    urls.set(blob, url);
  }
  return url;
}
export function dropBlobUrl(blob: Blob | undefined) {
  if (!blob) return;
  const url = urls.get(blob);
  if (url) URL.revokeObjectURL(url);
  urls.delete(blob);
}

export function canvasUrl(canvas: HTMLCanvasElement, type: "image/png" | "image/jpeg"): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(URL.createObjectURL(blob)) : reject(new Error("canvas export failed"))), type, 0.9);
  });
}

const MAX_SIDE = 2048;

function toCanvas(img: HTMLImageElement | HTMLCanvasElement, maxSide: number): HTMLCanvasElement {
  const w0 = img instanceof HTMLImageElement ? img.naturalWidth : img.width;
  const h0 = img instanceof HTMLImageElement ? img.naturalHeight : img.height;
  const scale = Math.min(1, maxSide / Math.max(w0, h0));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w0 * scale));
  canvas.height = Math.max(1, Math.round(h0 * scale));
  canvas.getContext("2d", { willReadFrequently: true })?.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** True when the picture has solid dark corners, which is how Midjourney hands over pieces "on black". */
export function looksOnBlack(img: HTMLImageElement): boolean {
  const canvas = toCanvas(img, 48);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return false;
  const { data, width, height } = g.getImageData(0, 0, canvas.width, canvas.height);
  const at = (x: number, y: number) => {
    const p = (y * width + x) * 4;
    return data[p + 3] > 250 && Math.max(data[p], data[p + 1], data[p + 2]) < 40;
  };
  return at(0, 0) && at(width - 1, 0) && at(0, height - 1) && at(width - 1, height - 1);
}

/**
 * Removes a black background. Dark pixels are removed only when they connect to the picture's edge (or, for frames,
 * to its centre), so dark paint inside a piece stays. The cut edge is then pulled in and softened by `feather` pixels.
 */
export function cutBlack(img: HTMLImageElement, threshold: number, feather: number, fromCentre: boolean): HTMLCanvasElement {
  const canvas = toCanvas(img, MAX_SIDE);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return canvas;
  const W = canvas.width;
  const H = canvas.height;
  const image = g.getImageData(0, 0, W, H);
  const d = image.data;
  const n = W * H;
  const gone = new Uint8Array(n);
  const stack = new Int32Array(n);
  let top = 0;
  const dark = (i: number) => {
    const p = i * 4;
    return d[p + 3] < 8 || (d[p] <= threshold && d[p + 1] <= threshold && d[p + 2] <= threshold);
  };
  const seed = (i: number) => {
    if (gone[i] === 0 && dark(i)) {
      gone[i] = 1;
      stack[top++] = i;
    }
  };
  for (let x = 0; x < W; x += 1) {
    seed(x);
    seed((H - 1) * W + x);
  }
  for (let y = 0; y < H; y += 1) {
    seed(y * W);
    seed(y * W + W - 1);
  }
  if (fromCentre) {
    // A small patch, so one stray bright pixel at the exact centre does not stop the opening from being found.
    const cx = W >> 1;
    const cy = H >> 1;
    for (let dy = -6; dy <= 6; dy += 3) for (let dx = -6; dx <= 6; dx += 3) seed((cy + dy) * W + cx + dx);
  }
  while (top > 0) {
    const i = stack[--top];
    const x = i % W;
    if (x > 0) seed(i - 1);
    if (x < W - 1) seed(i + 1);
    if (i >= W) seed(i - W);
    if (i < n - W) seed(i + W);
  }

  const r = Math.round(feather);
  if (r <= 0) {
    for (let i = 0; i < n; i += 1) if (gone[i]) d[i * 4 + 3] = 0;
  } else {
    // Blur the keep-mask (two box passes each way), then keep only its upper half: the edge moves in and fades.
    const a = new Float32Array(n);
    const b = new Float32Array(n);
    for (let i = 0; i < n; i += 1) a[i] = gone[i] ? 0 : 1;
    const span = r * 2 + 1;
    for (let pass = 0; pass < 2; pass += 1) {
      for (let y = 0; y < H; y += 1) {
        let sum = 0;
        const row = y * W;
        for (let x = -r; x <= r; x += 1) sum += a[row + Math.min(W - 1, Math.max(0, x))];
        for (let x = 0; x < W; x += 1) {
          b[row + x] = sum / span;
          sum += a[row + Math.min(W - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
        }
      }
      for (let x = 0; x < W; x += 1) {
        let sum = 0;
        for (let y = -r; y <= r; y += 1) sum += b[Math.min(H - 1, Math.max(0, y)) * W + x];
        for (let y = 0; y < H; y += 1) {
          a[y * W + x] = sum / span;
          sum += b[Math.min(H - 1, y + r + 1) * W + x] - b[Math.max(0, y - r) * W + x];
        }
      }
    }
    for (let i = 0; i < n; i += 1) {
      const keep = gone[i] ? 0 : Math.min(1, Math.max(0, (a[i] - 0.5) * 2));
      d[i * 4 + 3] = Math.round(d[i * 4 + 3] * keep);
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

/**
 * Finds the see-through opening in a frame picture: from the centre outwards along several lines until the frame is
 * hit, taking the middle answer so a notch or a boss on the inner edge does not decide it. Null when the centre is
 * not see-through.
 */
export function detectOpening(source: HTMLImageElement | HTMLCanvasElement): Opening | null {
  const canvas = toCanvas(source, 512);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  const W = canvas.width;
  const H = canvas.height;
  const d = g.getImageData(0, 0, W, H).data;
  const solid = (x: number, y: number) => d[(y * W + x) * 4 + 3] >= 128;
  const cx = W >> 1;
  const cy = H >> 1;
  if (solid(cx, cy)) return null;
  const middle = (values: number[]) => values.sort((p, q) => p - q)[values.length >> 1];
  const lines = [0.3, 0.4, 0.5, 0.6, 0.7];
  const lefts: number[] = [];
  const rights: number[] = [];
  const tops: number[] = [];
  const bottoms: number[] = [];
  for (const f of lines) {
    const y = Math.round(H * f);
    let x = cx;
    while (x > 0 && !solid(x - 1, y)) x -= 1;
    lefts.push(x);
    x = cx;
    while (x < W - 1 && !solid(x + 1, y)) x += 1;
    rights.push(x + 1);
    const col = Math.round(W * f);
    let yy = cy;
    while (yy > 0 && !solid(col, yy - 1)) yy -= 1;
    tops.push(yy);
    yy = cy;
    while (yy < H - 1 && !solid(col, yy + 1)) yy += 1;
    bottoms.push(yy + 1);
  }
  const open = { x0: middle(lefts) / W, x1: middle(rights) / W, y0: middle(tops) / H, y1: middle(bottoms) / H };
  // A frame with no real opening (everything see-through) is treated as having none.
  if (open.x1 - open.x0 > 0.995 || open.y1 - open.y0 > 0.995) return null;
  return open;
}

/** The backdrop, blurred once on a canvas so no live CSS filter is needed. */
export function blurred(img: HTMLImageElement, blur: number): HTMLCanvasElement {
  const base = toCanvas(img, 1920);
  const canvas = document.createElement("canvas");
  canvas.width = base.width;
  canvas.height = base.height;
  const g = canvas.getContext("2d");
  if (!g) return base;
  const px = (blur * base.width) / 1456;
  g.filter = `blur(${px.toFixed(2)}px)`;
  // Drawn a little oversized so the blur does not fade out at the picture's own edge.
  const pad = px * 2;
  g.drawImage(base, -pad, -pad, base.width + pad * 2, base.height + pad * 2);
  return canvas;
}

/* ---- IndexedDB: the owner's own variants ---- */

const DB = "eregion-table-bench";
const STORE = "variants";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = work(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); resolve(request.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  }));
}

/** Every stored variant, or an empty list when storage is not available. */
export async function storedVariants(): Promise<Variant[]> {
  try {
    const rows = await run<Variant[]>("readonly", (store) => store.getAll());
    return rows.filter((row) => row && typeof row.id === "string" && row.blob instanceof Blob);
  } catch {
    return [];
  }
}

/** Returns false when the variant could not be stored; the page keeps working with it in memory. */
export async function storeVariant(variant: Variant): Promise<boolean> {
  try {
    await run("readwrite", (store) => store.put(variant));
    return true;
  } catch {
    return false;
  }
}

export async function forgetVariant(id: string): Promise<void> {
  try {
    await run("readwrite", (store) => store.delete(id));
  } catch {
    /* nothing stored, nothing to forget */
  }
}

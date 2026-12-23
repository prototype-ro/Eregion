/*
 * Every picture the table draws, loaded once and shared. A card's face is asked for only when a card that shows it
 * is on the table, in the size it is drawn at: Scryfall's small picture for the far seats, the normal one for what is
 * near. Pictures made here (the card back, the plain frame, the chips, the shadow) are drawn on a canvas.
 */

import * as THREE from "three";
import type { CounterMark, MarkTone } from "@/lib/play/marks";
import type { GameObject } from "@/lib/play/protocol";
import { WORLD_INK, type World } from "@/lib/play/worlds";

export const ACCENT = "#0b4e66";
export const ACCENT_TINT = "#5db1cf";
export const INK = "#f2f2f0";
export const MUTED = "#a3a3a0";
export const GROUND = "#0a0a0a";
export const SURFACE = "#141414";

export type Tier = "small" | "normal";

/** The colours a card's marks are drawn in: the world's shadow, light and fire, and the plain ink. */
export interface MarkLook {
  key: string;
  deep: string;
  accent: string;
  hot: string;
  ink: string;
}

export const markLook = (world: World): MarkLook => ({ key: world.key, deep: `rgb(${world.deep.join(",")})`, accent: world.accent, hot: world.hot, ink: WORLD_INK });

/** A mark drawn for the screen, in device pixels: `pad` is the room around it for its shadow, at each side and below. */
export interface MarkPicture {
  texture: THREE.Texture;
  width: number;
  height: number;
  pad: number;
}

/** The size a player's own card picture is redrawn at for the GPU. */
const CARD_W = 500;
const CARD_H = 700;
const SLEEVE_W = 300;
const SLEEVE_H = 420;

/** Whether a picture has roughly the shape of a card (5:7), so it can be shown as the whole card. */
export function isCardShaped(width: number, height: number): boolean {
  if (width <= 0 || height <= 0) return false;
  const ratio = width / height / (5 / 7);
  return ratio > 0.86 && ratio < 1.16;
}

/** Whether a card picture comes from Scryfall, whose pictures are always whole cards in known sizes. */
export const isScryfall = (url: string) => url.startsWith("https://cards.scryfall.io/");

/** Draws a picture so it fills a box, centred and cut at the edges, never stretched. */
export function drawCover(context: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, w: number, h: number): void {
  const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  context.drawImage(image, (image.naturalWidth - sw) / 2, (image.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

/** Scryfall keeps each size at the same address with the size name swapped. Anything else has one size. */
export function tierUrl(url: string, tier: Tier): string {
  if (tier === "small" && url.startsWith("https://cards.scryfall.io/normal/")) return url.replace("/normal/", "/small/");
  return url;
}

/** A picture decoded by createImageBitmap holds its pixels until it is closed. */
function closeBitmap(texture: THREE.Texture): void {
  (texture.image as { close?: () => void } | null)?.close?.();
}

interface Entry {
  texture: THREE.Texture | null;
  failed: boolean;
  waiting: ((texture: THREE.Texture | null) => void)[];
}

function fontFamily(variable: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  return value ? `${value}, ${fallback}` : fallback;
}

function roundRect(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + w, y, x + w, y + h, r);
  context.arcTo(x + w, y + h, x, y + h, r);
  context.arcTo(x, y + h, x, y, r);
  context.arcTo(x, y, x + w, y, r);
  context.closePath();
}

function wrap(context: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, line: number, maxLines: number): number {
  let row = 0;
  for (const paragraph of text.split("\n")) {
    let current = "";
    for (const word of paragraph.split(" ")) {
      const next = current ? `${current} ${word}` : word;
      if (context.measureText(next).width > width && current) {
        context.fillText(current, x, y + row * line);
        row += 1;
        if (row >= maxLines) return row;
        current = word;
      } else current = next;
    }
    if (current) {
      context.fillText(current, x, y + row * line);
      row += 1;
      if (row >= maxLines) return row;
    }
  }
  return row;
}

export class TextureBank {
  private readonly loader = new THREE.TextureLoader();
  private readonly images = new Map<string, Entry>();
  private readonly made = new Map<string, THREE.Texture>();
  private readonly raws = new Map<string, { image: HTMLImageElement | null; failed: boolean; waiting: ((image: HTMLImageElement | null) => void)[] }>();
  private readonly sans = fontFamily("--font-bricolage", "system-ui, sans-serif");
  private readonly mono = fontFamily("--font-fragment-mono", "ui-monospace, monospace");
  private anisotropy = 1;
  private disposed = false;
  /** Called when a picture finishes loading, so the stage draws a frame. */
  onLoad: () => void = () => {};

  constructor() {
    this.loader.setCrossOrigin("anonymous");
  }

  setAnisotropy(value: number): void {
    this.anisotropy = Math.max(1, Math.min(8, value));
  }

  /** Asks for a picture. The callback runs once, at once when it is already here, with null when it cannot be loaded. */
  image(url: string, done: (texture: THREE.Texture | null) => void): void {
    const known = this.images.get(url);
    if (known) {
      if (known.texture || known.failed) done(known.texture);
      else known.waiting.push(done);
      return;
    }
    const entry: Entry = { texture: null, failed: false, waiting: [done] };
    this.images.set(url, entry);
    const ready = (texture: THREE.Texture): void => {
      if (this.disposed) {
        closeBitmap(texture);
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = this.anisotropy;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      entry.texture = texture;
      // Handed to the GPU ahead of the frame that first draws it, one picture a frame (warmNext).
      this.toWarm.push(texture);
      for (const waiting of entry.waiting.splice(0)) waiting(texture);
      this.onLoad();
    };
    const failed = (): void => {
      entry.failed = true;
      for (const waiting of entry.waiting.splice(0)) waiting(null);
    };
    const classic = (): void => void this.loader.load(url, ready, undefined, failed);
    // Decoded off the main thread where the browser can (createImageBitmap), so a picture never costs the frame it
    // arrives in; anything that goes wrong there falls back to the plain image loader, which decides on its own.
    if (typeof createImageBitmap !== "function" || typeof fetch !== "function" || url.startsWith("data:") || url.startsWith("blob:")) return classic();
    fetch(url, { mode: "cors", credentials: "omit" })
      .then((answer) => (answer.ok ? answer.blob() : Promise.reject(new Error(String(answer.status)))))
      .then((blob) => createImageBitmap(blob, { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" }))
      .then((bitmap) => {
        const texture = new THREE.Texture(bitmap as unknown as HTMLImageElement);
        // Turned over while it was decoded: the GPU cannot flip a bitmap on the way in.
        texture.flipY = false;
        texture.needsUpdate = true;
        ready(texture);
      })
      .catch(() => {
        if (!this.disposed) classic();
      });
  }

  /** Pictures decoded and not yet handed to the GPU, and those let go of since. */
  private readonly toWarm: THREE.Texture[] = [];
  private readonly gone = new WeakSet<THREE.Texture>();

  /**
   * Hands one waiting picture to the GPU. The stage calls it once a frame, so a hand of new faces is uploaded over a
   * few frames before the cards are shown instead of all in the frame that first draws them.
   */
  warmNext(renderer: THREE.WebGLRenderer): void {
    while (this.toWarm.length > 0) {
      const texture = this.toWarm.shift()!;
      // Let go of meanwhile (trim): nothing to upload.
      if (this.gone.has(texture)) continue;
      renderer.initTexture(texture);
      return;
    }
  }

  /** Whether a picture is here already, ready to draw. */
  has(url: string): boolean {
    return !!this.images.get(url)?.texture;
  }

  /** The picture if it is here already, else null. Never starts a load. */
  peek(url: string): THREE.Texture | null {
    return this.images.get(url)?.texture ?? null;
  }

  /** Starts loading a picture nobody draws yet, so it is here when a card first shows it. */
  preload(url: string): void {
    if (!this.images.has(url)) this.image(url, () => {});
  }

  /** Loads a picture without making a texture of it, for pictures that are redrawn before they are used. */
  private raw(url: string, done: (image: HTMLImageElement | null) => void): void {
    const known = this.raws.get(url);
    if (known) {
      if (known.image || known.failed) done(known.image);
      else known.waiting.push(done);
      return;
    }
    const entry: { image: HTMLImageElement | null; failed: boolean; waiting: ((image: HTMLImageElement | null) => void)[] } = { image: null, failed: false, waiting: [done] };
    this.raws.set(url, entry);
    const image = new Image();
    if (!url.startsWith("data:") && !url.startsWith("blob:")) image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onload = () => {
      entry.image = image;
      for (const waiting of entry.waiting.splice(0)) waiting(image);
    };
    image.onerror = () => {
      entry.failed = true;
      for (const waiting of entry.waiting.splice(0)) waiting(null);
    };
    image.src = url;
  }

  /**
   * A player's own picture for a card. It can be any size and shape, so it is never used as it is: a picture shaped
   * like a card is cut to the card (centred, not stretched) and sized down for the GPU; any other shape is art, and
   * goes into the window of a plain frame with the card's words around it.
   */
  custom(object: Pick<GameObject, "name" | "typeLine" | "rulesText" | "power" | "toughness" | "loyalty" | "kind">, url: string, done: (texture: THREE.Texture | null) => void): void {
    const key = `custom|${url}|${object.name}`;
    const known = this.made.get(key);
    if (known) return done(known);
    this.raw(url, (image) => {
      if (this.disposed) return;
      if (!image || !image.naturalWidth) return done(null);
      const texture = this.canvasTexture(key, CARD_W, CARD_H, (context) => {
        if (isCardShaped(image.naturalWidth, image.naturalHeight)) drawCover(context, image, 0, 0, CARD_W, CARD_H);
        else {
          context.scale(CARD_W / 300, CARD_H / 420);
          this.drawFrame(context, object, true, image);
        }
      });
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      done(texture);
      this.onLoad();
    });
  }

  /** A player's own card back, cut to the card and sized down. Null when it cannot be loaded: the caller keeps Eregion's back. */
  sleeve(url: string, done: (texture: THREE.Texture | null) => void): void {
    const key = `sleeve|${url}`;
    const known = this.made.get(key);
    if (known) return done(known);
    this.raw(url, (image) => {
      if (this.disposed) return;
      if (!image || !image.naturalWidth) return done(null);
      const texture = this.canvasTexture(key, SLEEVE_W, SLEEVE_H, (context) => drawCover(context, image, 0, 0, SLEEVE_W, SLEEVE_H));
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      done(texture);
      this.onLoad();
    });
  }

  private canvasTexture(key: string, width: number, height: number, draw: (context: CanvasRenderingContext2D) => void): THREE.Texture {
    const known = this.made.get(key);
    if (known) return known;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!;
    draw(context);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.anisotropy;
    this.made.set(key, texture);
    return texture;
  }

  /** Eregion's own card back: black, a hairline frame and the ring. No words. */
  back(): THREE.Texture {
    return this.canvasTexture("back", 300, 420, (context) => {
      context.fillStyle = "#0d1113";
      context.fillRect(0, 0, 300, 420);
      const glow = context.createRadialGradient(150, 210, 10, 150, 210, 230);
      glow.addColorStop(0, "rgba(11,78,102,0.85)");
      glow.addColorStop(1, "rgba(11,78,102,0)");
      context.fillStyle = glow;
      context.fillRect(0, 0, 300, 420);
      context.strokeStyle = ACCENT_TINT;
      context.lineWidth = 2;
      context.globalAlpha = 0.85;
      roundRect(context, 16, 16, 268, 388, 12);
      context.stroke();
      context.globalAlpha = 0.35;
      context.lineWidth = 1;
      roundRect(context, 24, 24, 252, 372, 8);
      context.stroke();
      // The ring, with a ring of marks around it like a dial.
      context.globalAlpha = 0.95;
      context.lineWidth = 5;
      context.beginPath();
      context.arc(150, 210, 62, 0, Math.PI * 2);
      context.stroke();
      context.lineWidth = 1.5;
      context.globalAlpha = 0.6;
      context.beginPath();
      context.arc(150, 210, 50, 0, Math.PI * 2);
      context.stroke();
      for (let mark = 0; mark < 48; mark += 1) {
        const angle = (mark / 48) * Math.PI * 2;
        const long = mark % 6 === 0;
        context.globalAlpha = long ? 0.9 : 0.4;
        context.beginPath();
        context.moveTo(150 + Math.cos(angle) * 78, 210 + Math.sin(angle) * 78);
        context.lineTo(150 + Math.cos(angle) * (long ? 96 : 86), 210 + Math.sin(angle) * (long ? 96 : 86));
        context.stroke();
      }
      // An eight-pointed star inside the ring.
      context.globalAlpha = 0.9;
      context.fillStyle = ACCENT_TINT;
      context.beginPath();
      for (let point = 0; point < 16; point += 1) {
        const angle = (point / 16) * Math.PI * 2 - Math.PI / 2;
        const radius = point % 2 === 0 ? (point % 4 === 0 ? 34 : 20) : 7;
        context.lineTo(150 + Math.cos(angle) * radius, 210 + Math.sin(angle) * radius);
      }
      context.closePath();
      context.fill();
      context.globalAlpha = 1;
    });
  }

  /** A plain card frame with the card's own words, for a card with no picture and while a picture loads. */
  frame(object: Pick<GameObject, "name" | "typeLine" | "rulesText" | "power" | "toughness" | "loyalty" | "kind">, withText: boolean): THREE.Texture {
    const key = `frame|${object.name}|${withText ? `${object.typeLine}|${object.rulesText}|${object.power}/${object.toughness}|${object.loyalty}` : ""}`;
    return this.canvasTexture(key, 300, 420, (context) => this.drawFrame(context, object, withText, null));
  }

  /** Draws the plain frame on a 300 by 420 surface. With `art`, the picture sits in a window under the name. */
  private drawFrame(context: CanvasRenderingContext2D, object: Pick<GameObject, "name" | "typeLine" | "rulesText" | "power" | "toughness" | "loyalty" | "kind">, withText: boolean, art: HTMLImageElement | null): void {
    {
      context.fillStyle = "#17191a";
      context.fillRect(0, 0, 300, 420);
      context.strokeStyle = "rgba(242,242,240,0.3)";
      context.lineWidth = 2;
      roundRect(context, 12, 12, 276, 396, 12);
      context.stroke();
      context.fillStyle = INK;
      context.font = `600 23px ${this.sans}`;
      context.textBaseline = "top";
      const rows = wrap(context, object.name || "Unknown", 26, 28, 248, 27, 2);
      const top = 28 + rows * 27 + 8;
      context.strokeStyle = "rgba(93,177,207,0.6)";
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(26, top);
      context.lineTo(274, top);
      context.stroke();
      let below = top;
      if (art) {
        // The art window: as wide as the text, as tall as the picture asks for within limits, the picture cut to fill it.
        const height = Math.max(110, Math.min(190, (248 * art.naturalHeight) / art.naturalWidth));
        context.save();
        roundRect(context, 26, top + 10, 248, height, 6);
        context.clip();
        drawCover(context, art, 26, top + 10, 248, height);
        context.restore();
        below = top + 10 + height + 2;
      }
      if (!withText) return;
      context.fillStyle = MUTED;
      context.font = `400 15px ${this.sans}`;
      const typeRows = wrap(context, object.typeLine, 26, below + 12, 248, 19, art ? 1 : 2);
      context.fillStyle = INK;
      context.font = `400 16px ${this.sans}`;
      wrap(context, object.rulesText, 26, below + 22 + typeRows * 19, 248, 21, Math.max(1, Math.floor((352 - (below + 22 + typeRows * 19)) / 21)));
      const corner = object.power !== null && object.toughness !== null ? `${object.power}/${object.toughness}` : object.loyalty;
      if (corner) {
        context.font = `400 24px ${this.mono}`;
        context.textAlign = "right";
        context.fillStyle = ACCENT_TINT;
        context.fillText(corner, 272, 366);
        context.textAlign = "left";
      }
    }
  }

  /**
   * A seat's mat, 12:7. With a player's picture: cut to the mat, sized down, and veiled so cards stay readable on it,
   * darker under the two card rows and toward the edges. Without: Eregion's own calm surface. The callback may run
   * twice: at once with the plain surface, and again when the picture has loaded.
   */
  mat(url: string | null, done: (texture: THREE.Texture) => void): void {
    const W = 1024;
    const H = 598;
    const plain = this.canvasTexture("mat|plain", W, H, (context) => {
      roundRect(context, 0, 0, W, H, 26);
      context.clip();
      const base = context.createLinearGradient(0, 0, 0, H);
      base.addColorStop(0, "#10171b");
      base.addColorStop(1, "#0b1013");
      context.fillStyle = base;
      context.fillRect(0, 0, W, H);
      const glow = context.createRadialGradient(W / 2, H * 0.45, 40, W / 2, H * 0.45, W * 0.62);
      glow.addColorStop(0, "rgba(11,78,102,0.30)");
      glow.addColorStop(1, "rgba(11,78,102,0)");
      context.fillStyle = glow;
      context.fillRect(0, 0, W, H);
      context.strokeStyle = "rgba(242,242,240,0.20)";
      context.lineWidth = 3;
      roundRect(context, 1.5, 1.5, W - 3, H - 3, 25);
      context.stroke();
    });
    done(plain);
    if (!url) return;
    const key = `mat|${url}`;
    const known = this.made.get(key);
    if (known) return done(known);
    this.raw(url, (image) => {
      if (this.disposed || !image || !image.naturalWidth) return;
      const texture = this.canvasTexture(key, W, H, (context) => {
        roundRect(context, 0, 0, W, H, 26);
        context.clip();
        drawCover(context, image, 0, 0, W, H);
        // The veil: the whole picture is taken down, the two card rows a little more, the rim most of all.
        context.fillStyle = "rgba(7,9,10,0.52)";
        context.fillRect(0, 0, W, H);
        for (const y of [H * 0.255, H * 0.745]) {
          const band = context.createLinearGradient(0, y - H * 0.24, 0, y + H * 0.24);
          band.addColorStop(0, "rgba(7,9,10,0)");
          band.addColorStop(0.5, "rgba(7,9,10,0.34)");
          band.addColorStop(1, "rgba(7,9,10,0)");
          context.fillStyle = band;
          context.fillRect(0, y - H * 0.24, W, H * 0.48);
        }
        const rim = context.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.62);
        rim.addColorStop(0, "rgba(0,0,0,0)");
        rim.addColorStop(1, "rgba(0,0,0,0.55)");
        context.fillStyle = rim;
        context.fillRect(0, 0, W, H);
        context.strokeStyle = "rgba(242,242,240,0.22)";
        context.lineWidth = 3;
        roundRect(context, 1.5, 1.5, W - 3, H - 3, 25);
        context.stroke();
      });
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      done(texture);
      this.onLoad();
    });
  }

  /** A zone's name, printed on the mat. Returns the texture and its width for a height of one. */
  label(text: string): { texture: THREE.Texture; aspect: number } {
    const height = 40;
    const width = Math.max(60, 20 + text.length * 19);
    const texture = this.canvasTexture(`label|${text}`, width, height, (context) => {
      context.fillStyle = INK;
      context.font = `500 24px ${this.sans}`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      // Spaced capitals, as on a printed mat.
      if ("letterSpacing" in context) (context as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "3px";
      context.fillText(text.toUpperCase(), width / 2, height / 2 + 1);
    });
    return { texture, aspect: width / height };
  }

  /** The table top: near black, lighter toward the middle, with one inlaid line of the accent near the rim. */
  tableTop(): THREE.Texture {
    return this.canvasTexture("tabletop", 1024, 1024, (context) => {
      context.fillStyle = "#07090a";
      context.fillRect(0, 0, 1024, 1024);
      const fade = context.createRadialGradient(512, 512, 30, 512, 512, 512);
      fade.addColorStop(0, "#111a1f");
      fade.addColorStop(0.7, "#0b1013");
      fade.addColorStop(1, "#080b0d");
      context.fillStyle = fade;
      context.beginPath();
      context.arc(512, 512, 512, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = "rgba(93,177,207,0.75)";
      context.lineWidth = 2.5;
      context.beginPath();
      context.arc(512, 512, 496, 0, Math.PI * 2);
      context.stroke();
      context.strokeStyle = "rgba(93,177,207,0.22)";
      context.lineWidth = 1.5;
      context.beginPath();
      context.arc(512, 512, 488, 0, Math.PI * 2);
      context.stroke();
    });
  }

  /** A soft pool of the accent, for the light under the table and around the seat whose turn it is. */
  pool(): THREE.Texture {
    return this.canvasTexture("pool", 256, 256, (context) => {
      const fade = context.createRadialGradient(128, 128, 0, 128, 128, 128);
      fade.addColorStop(0, "rgba(93,177,207,0.55)");
      fade.addColorStop(0.5, "rgba(11,78,102,0.35)");
      fade.addColorStop(1, "rgba(11,78,102,0)");
      context.fillStyle = fade;
      context.fillRect(0, 0, 256, 256);
    });
  }

  /** The lit edge of a mat, 12:7: a bright line with a glow to both sides, clear in the middle. */
  matEdge(): THREE.Texture {
    const W = 1024;
    const H = 598;
    return this.canvasTexture("matedge", W + 96, H + 96, (context) => {
      context.translate(48, 48);
      context.shadowColor = "rgba(93,177,207,0.95)";
      context.strokeStyle = "rgba(160,220,240,1)";
      for (const [blur, width] of [[34, 5], [14, 4], [0, 3]] as const) {
        context.shadowBlur = blur;
        context.lineWidth = width;
        roundRect(context, 0, 0, W, H, 26);
        context.stroke();
      }
    });
  }

  /**
   * Lets go of pictures no card shows any more, oldest first, once there are more than `cap`. The stage says which
   * addresses are on the table now.
   */
  trim(inUse: ReadonlySet<string>, cap = 180): void {
    if (this.images.size <= cap) return;
    for (const [url, entry] of this.images) {
      if (this.images.size <= cap) break;
      if (inUse.has(url) || !entry.texture) continue;
      this.gone.add(entry.texture);
      closeBitmap(entry.texture);
      entry.texture.dispose();
      this.images.delete(url);
    }
  }

  /** A small label that lies on the table beside a card: power and toughness, counters, damage. Twice as wide as tall per 4 characters. */
  chip(text: string, strong: boolean): { texture: THREE.Texture; aspect: number } {
    const height = 44;
    const width = Math.max(64, 26 + text.length * 17);
    const texture = this.canvasTexture(`chip|${strong}|${text}`, width, height, (context) => {
      context.fillStyle = strong ? ACCENT : "rgba(10,10,10,0.92)";
      roundRect(context, 1, 1, width - 2, height - 2, 21);
      context.fill();
      context.strokeStyle = strong ? "rgba(255,255,255,0.35)" : "rgba(242,242,240,0.32)";
      context.lineWidth = 2;
      context.stroke();
      context.fillStyle = INK;
      context.font = `400 26px ${this.mono}`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(text, width / 2, height / 2 + 2);
    });
    return { texture, aspect: width / height };
  }

  private scratch: CanvasRenderingContext2D | null = null;

  /** The width a text takes in a font, with its letters spaced by `spacing` pixels. */
  private widthOf(text: string, font: string, spacing = 0): number {
    this.scratch ??= document.createElement("canvas").getContext("2d");
    const context = this.scratch;
    if (!context) return text.length * 8;
    context.font = font;
    if ("letterSpacing" in context) (context as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${spacing}px`;
    return context.measureText(text).width;
  }

  /** A picture drawn at the exact size it is shown at, so nothing is resampled and its edges stay sharp. */
  private exact(key: string, width: number, height: number, draw: (context: CanvasRenderingContext2D) => void): THREE.Texture {
    const texture = this.canvasTexture(key, width, height, draw);
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = 1;
    return texture;
  }

  /**
   * The tab that hangs from a card's lower right: a square of the world's shadow holding power and toughness (or
   * loyalty, or a count). No outline. Quiet while the figure is as printed; once it is raised or hurt the figure takes
   * the world's light or its heat, and a line of that colour sits under the tab. Lowered is the quiet tab with the
   * figure in the heat colour and no line: the line is for a raise and for damage. `h` is the tab's height in device
   * pixels. The picture has room around the tab for its shadow: `pad` at each side and below, none above.
   */
  figureTab(text: string, tone: MarkTone, h: number, dpr: number, look: MarkLook): MarkPicture {
    const font = `400 ${Math.round(h * 0.62)}px ${this.sans}`;
    const parts = text.split("/");
    const slash = this.widthOf("/", font);
    const air = h * 0.08;
    const widths = parts.map((part) => this.widthOf(part, font));
    const inner = widths.reduce((sum, w) => sum + w, 0) + (parts.length - 1) * (slash + air * 2);
    const body = Math.max(h, Math.ceil(inner + h * 0.72));
    const pad = Math.round(h * 0.4);
    const width = body + pad * 2;
    const height = h + pad;
    const colour = tone === "hurt" || tone === "lowered" ? look.hot : tone === "raised" ? look.accent : look.ink;
    const texture = this.exact(`figure|${look.key}|${tone}|${h}|${text}`, width, height, (context) => {
      context.save();
      context.shadowColor = "rgba(0,0,0,0.6)";
      context.shadowBlur = pad * 0.7;
      context.shadowOffsetY = h * 0.14;
      context.fillStyle = look.deep;
      context.fillRect(pad, 0, body, h);
      context.restore();
      if (tone === "raised" || tone === "hurt") {
        // The line under the tab, and its light falling below it only.
        const line = Math.max(2, Math.round(2 * dpr));
        context.save();
        context.beginPath();
        context.rect(0, h - line, width, pad + line);
        context.clip();
        context.shadowColor = colour;
        context.shadowBlur = pad * 0.8;
        context.shadowOffsetY = line;
        context.fillStyle = colour;
        context.fillRect(pad, h - line, body, line);
        context.restore();
      }
      context.font = font;
      context.textBaseline = "middle";
      context.textAlign = "left";
      context.fillStyle = colour;
      let x = pad + (body - inner) / 2;
      const y = h * 0.56;
      const full = tone === "plain" ? 0.88 : 1;
      parts.forEach((part, index) => {
        if (index > 0) {
          context.globalAlpha = full * 0.5;
          context.fillText("/", x + air, y);
          x += slash + air * 2;
        }
        context.globalAlpha = full;
        context.fillText(part, x, y);
        x += widths[index];
      });
      context.globalAlpha = 1;
    });
    return { texture, width, height, pad };
  }

  /**
   * The counters that hang from a card's lower left: one tab for each kind, holding a small diamond (the world's
   * light for +1/+1, plain for the rest), the count, and the counter's name in small capitals. Where the tabs with
   * their names would be wider than `room`, the names are left out. Sizes are device pixels, as for `figureTab`.
   */
  counterTabs(counters: readonly CounterMark[], h: number, room: number, dpr: number, look: MarkLook): MarkPicture {
    const tall = Math.round(h * 0.84);
    const countFont = `400 ${Math.round(tall * 0.62)}px ${this.sans}`;
    const nameFont = `500 ${Math.round(tall * 0.46)}px ${this.sans}`;
    const spacing = tall * 0.46 * 0.07;
    const side = tall * 0.34;
    const gap = tall * 0.2;
    const diamond = tall * 0.3;
    const between = Math.max(1, Math.round(dpr));
    const plan = (names: boolean) => {
      const tabs = counters.map((one) => {
        const count = this.widthOf(String(one.count), countFont);
        const name = names ? this.widthOf(one.name.toUpperCase(), nameFont, spacing) : 0;
        return { one, count, name, width: Math.ceil(side + diamond * 1.3 + gap * 0.7 + count + (names ? gap + name : 0) + side) };
      });
      return { tabs, total: tabs.reduce((sum, tab) => sum + tab.width, 0) + between * Math.max(0, tabs.length - 1) };
    };
    const named = plan(true);
    const short = named.total > room;
    const { tabs, total } = short ? plan(false) : named;
    const pad = Math.round(h * 0.4);
    const width = total + pad * 2;
    const height = tall + pad;
    const texture = this.exact(`counters|${look.key}|${h}|${short}|${counters.map((one) => `${one.name}=${one.count}`).join(",")}`, width, height, (context) => {
      let x = pad;
      for (const tab of tabs) {
        context.save();
        context.shadowColor = "rgba(0,0,0,0.6)";
        context.shadowBlur = pad * 0.7;
        context.shadowOffsetY = h * 0.14;
        context.fillStyle = look.deep;
        context.fillRect(x, 0, tab.width, tall);
        context.restore();
        const y = tall * 0.56;
        context.save();
        context.translate(x + side + diamond * 0.65, y);
        context.rotate(Math.PI / 4);
        context.fillStyle = tab.one.plus ? look.accent : look.ink;
        context.fillRect(-diamond / 2, -diamond / 2, diamond, diamond);
        context.restore();
        context.textBaseline = "middle";
        context.textAlign = "left";
        context.fillStyle = look.ink;
        if ("letterSpacing" in context) (context as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "0px";
        context.font = countFont;
        const at = x + side + diamond * 1.3 + gap * 0.7;
        context.fillText(String(tab.one.count), at, y);
        if (tab.name > 0) {
          context.font = nameFont;
          if ("letterSpacing" in context) (context as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${spacing}px`;
          context.globalAlpha = 0.72;
          context.fillText(tab.one.name.toUpperCase(), at + tab.count + gap, y + tall * 0.02);
          context.globalAlpha = 1;
        }
        x += tab.width + between;
      }
    });
    return { texture, width, height, pad };
  }

  /**
   * A soft light around a card, white so it can take any colour: clear where the card lies, fading outward. The card
   * takes the middle 80 by 112 of its 128 by 160.
   */
  halo(): THREE.Texture {
    return this.canvasTexture("halo", 128, 160, (context) => {
      context.shadowColor = "#ffffff";
      context.fillStyle = "#ffffff";
      for (const blur of [20, 9]) {
        context.shadowBlur = blur;
        roundRect(context, 25, 25, 78, 110, 5);
        context.fill();
      }
      context.shadowBlur = 0;
      context.globalCompositeOperation = "destination-out";
      roundRect(context, 28, 28, 72, 104, 4);
      context.fill();
      context.globalCompositeOperation = "source-over";
    });
  }

  /** The soft shadow under a card. */
  shadow(): THREE.Texture {
    return this.canvasTexture("shadow", 128, 128, (context) => {
      const fade = context.createRadialGradient(64, 64, 18, 64, 64, 64);
      fade.addColorStop(0, "rgba(0,0,0,0.85)");
      fade.addColorStop(0.55, "rgba(0,0,0,0.4)");
      fade.addColorStop(1, "rgba(0,0,0,0)");
      context.fillStyle = fade;
      context.fillRect(0, 0, 128, 128);
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const entry of this.images.values()) {
      if (entry.texture) closeBitmap(entry.texture);
      entry.texture?.dispose();
    }
    this.toWarm.length = 0;
    for (const texture of this.made.values()) texture.dispose();
    this.images.clear();
    this.made.clear();
    this.raws.clear();
  }
}

/** What remembers which picture a card is showing, so the same one is not asked for twice. */
export interface FaceSlot {
  textureKey: string;
  imageOf: string;
  /**
   * A card shown for the first time whose picture is not here yet: it is kept out of sight until `until` (the table's
   * clock, performance.now()) for the picture to arrive, so it does not show as a plain frame for a few frames and then
   * change. `frame` makes the plain frame it shows when the picture is late. Null once the picture came or the wait is over.
   */
  artWait?: { until: number; frame: () => THREE.Texture } | null;
}

/** How long a card shown for the first time is held for its picture. Short: nothing the player is asked waits on it. */
export const ART_HOLD_MS = 150;

/**
 * Whether a card is still held out of sight for its picture (dressFace). When the wait runs out the card takes its
 * plain frame and shows; `mayDraw` lets the caller spread those frames over a few ticks (each is a canvas drawn now).
 */
export function artHeld(slot: FaceSlot, material: THREE.Material & { map: THREE.Texture | null }, now: number, mayDraw: () => boolean = () => true): boolean {
  const wait = slot.artWait;
  if (!wait) return false;
  if (now < wait.until || !mayDraw()) return true;
  slot.artWait = null;
  material.map = wait.frame();
  material.needsUpdate = true;
  return false;
}

/** The address of the Scryfall picture a card of this width is drawn with: the small size where that is enough. */
export function scryfallFace(normal: string, px: number, dpr: number): string {
  return tierUrl(normal, px * dpr > 150 ? "normal" : "small");
}

/**
 * Starts loading the picture a card will be drawn with (as dressFace chooses it), before any card shows it: called
 * as soon as a snapshot names the card. A card with no picture, or a hidden one, needs nothing.
 */
export function preloadFace(bank: TextureBank, object: GameObject | null, sleeve: string | null | undefined, px: number, dpr: number): void {
  if (!object || (object.faceDown && !object.name)) {
    if (sleeve) bank.sleeve(sleeve, () => {});
    return;
  }
  const normal = object.image?.normal;
  if (!normal) return;
  if (!isScryfall(normal)) bank.custom(object, normal, () => {});
  else bank.preload(scryfallFace(normal, px, dpr));
}

/**
 * Puts the right picture on a card: the owner's sleeve for a hidden card, the plain frame for a card with no picture,
 * the player's own art fitted to the card, or Scryfall's picture in the size it is drawn at. Pictures arrive later;
 * `changed` is called when one does. Shared by the old table and the painted battlefield.
 */
export function dressFace(bank: TextureBank, slot: FaceSlot, material: THREE.Material & { map: THREE.Texture | null }, want: { face: GameObject | null; sleeve?: string | null; px: number }, dpr: number, changed: () => void, /** The caller holds a card shown for the first time out of sight for its picture (artHeld). */ holdForArt = false): void {
  const object = want.face;
  if (!object) {
    // A hidden card shows its owner's sleeve; Eregion's own back until that is loaded, and when there is none.
    const key = `back:${want.sleeve ?? ""}`;
    if (slot.textureKey !== key) {
      slot.textureKey = key;
      slot.imageOf = "";
      slot.artWait = null;
      material.map = bank.back();
      material.needsUpdate = true;
      if (want.sleeve) {
        bank.sleeve(want.sleeve, (texture) => {
          if (slot.textureKey !== key || !texture) return;
          material.map = texture;
          material.needsUpdate = true;
          changed();
        });
      }
    }
    return;
  }
  // A card image without a picture address (a lobby card with no art) draws the plain frame too.
  if (!object.image || !object.image.normal) {
    const key = `frame:${object.name}:${object.rulesText}:${object.power}/${object.toughness}`;
    if (slot.textureKey !== key) {
      slot.textureKey = key;
      slot.imageOf = "";
      slot.artWait = null;
      material.map = bank.frame(object, true);
      material.needsUpdate = true;
    }
    return;
  }
  if (!isScryfall(object.image.normal)) {
    // A player's own art: one size, fitted to the card by the bank.
    const key = `custom:${object.image.normal}:${object.name}`;
    if (slot.textureKey === key) return;
    slot.textureKey = key;
    slot.imageOf = object.image.normal;
    slot.artWait = null;
    material.map = bank.frame(object, false);
    material.needsUpdate = true;
    bank.custom(object, object.image.normal, (texture) => {
      if (slot.textureKey !== key) return;
      material.map = texture ?? bank.frame(object, true);
      material.needsUpdate = true;
      changed();
    });
    return;
  }
  const url = scryfallFace(object.image.normal, want.px, dpr);
  const normalUrl = object.image.normal;
  // The larger picture of the same card is never traded back for the smaller one.
  if (slot.textureKey === url || (slot.textureKey === normalUrl && slot.imageOf === normalUrl)) return;
  const sameCard = slot.imageOf === normalUrl;
  const fresh = slot.textureKey === "";
  slot.textureKey = url;
  slot.imageOf = normalUrl;
  slot.artWait = null;
  if (!sameCard && !bank.has(url)) {
    // The same card's other size, when that is here already, stands in: no plain frame, no wait.
    const other = bank.peek(url === normalUrl ? tierUrl(normalUrl, "small") : normalUrl);
    if (other) material.map = other;
    else if (fresh && holdForArt) {
      // A card shown for the first time waits a moment, unseen, for its picture (artHeld): preloading usually has it
      // here by now. Its plain frame is drawn only if the picture is late.
      slot.artWait = { until: performance.now() + ART_HOLD_MS, frame: () => bank.frame(object, true) };
    } else {
      // A card already in sight that became another: until the picture arrives it is its plain frame with its words.
      material.map = bank.frame(object, true);
    }
    material.needsUpdate = true;
  }
  bank.image(url, (texture) => {
    if (slot.textureKey !== url) return;
    slot.artWait = null;
    material.map = texture ?? bank.frame(object, true);
    material.needsUpdate = true;
    changed();
  });
}

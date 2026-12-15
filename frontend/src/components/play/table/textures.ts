/*
 * Every picture the table draws, loaded once and shared. A card's face is asked for only when a card that shows it
 * is on the table, in the size it is drawn at: Scryfall's small picture for the far seats, the normal one for what is
 * near. Pictures made here (the card back, the plain frame, the chips, the shadow) are drawn on a canvas.
 */

import * as THREE from "three";
import type { GameObject } from "@/lib/play/protocol";

export const ACCENT = "#0b4e66";
export const ACCENT_TINT = "#5db1cf";
export const INK = "#f2f2f0";
export const MUTED = "#a3a3a0";
export const GROUND = "#0a0a0a";
export const SURFACE = "#141414";

export type Tier = "small" | "normal";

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
    this.loader.load(
      url,
      (texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = this.anisotropy;
        texture.generateMipmaps = true;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        entry.texture = texture;
        for (const waiting of entry.waiting.splice(0)) waiting(texture);
        this.onLoad();
      },
      undefined,
      () => {
        entry.failed = true;
        for (const waiting of entry.waiting.splice(0)) waiting(null);
      },
    );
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
    for (const entry of this.images.values()) entry.texture?.dispose();
    for (const texture of this.made.values()) texture.dispose();
    this.images.clear();
    this.made.clear();
    this.raws.clear();
  }
}

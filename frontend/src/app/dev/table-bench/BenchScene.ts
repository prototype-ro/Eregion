/*
 * The 3D part of the asset bench: painted board, frame laid over its edge, full cards with soft shadows, and
 * (in "plane" mode) the backdrop on a big plane behind the board. Plain three.js, drawn only when something changes.
 */

import * as THREE from "three";
import { CARDS, type LabCard } from "../table-lab/mock";
import type { Resolved, Settings } from "./bench-model";

const CW = 0.063;
const CH = 0.088;
const BOARD_W = 0.86;
const BASE = "#05060d";

export interface SceneAssets { board: Resolved | null; frame: Resolved | null; back: Resolved | null; backdrop: Resolved | null }

interface Placed { card: LabCard; x: number; z: number; tapped: boolean }

/** Spreads `count` cards over the board in three bands: creatures far, other permanents in the middle, lands near. */
function layout(count: number, tappedShare: number, usableW: number, boardD: number, cw: number, ch: number): Placed[] {
  const of = (kind: LabCard["kind"]) => CARDS.filter((card) => card.kind === kind);
  const creatures = Math.round(count * 0.36);
  const others = Math.round(count * 0.24);
  const lands = Math.max(0, count - creatures - others);
  const pile = lands <= 7 ? 1 : lands <= 14 ? 2 : lands <= 21 ? 3 : 4;
  let serial = 0;
  // Evenly spread and the same on every rebuild, so a slider does not reshuffle the board.
  const isTapped = () => {
    serial += 1;
    return ((serial * 0.618034) % 1) < tappedShare;
  };

  interface Item { cards: LabCard[]; tapped: boolean; width: number }
  const band = (pool: LabCard[], total: number, perPile: number): Item[] => {
    const items: Item[] = [];
    let left = total;
    let i = 0;
    while (left > 0) {
      const size = Math.min(perPile, left);
      const tapped = isTapped();
      items.push({ cards: Array.from({ length: size }, () => pool[i % pool.length]), tapped, width: (tapped ? ch : cw) + (size - 1) * cw * 0.16 });
      left -= size;
      i += 1;
    }
    return items;
  };
  const gap = cw * 0.2;
  const split = (items: Item[]): Item[][] => {
    const wide = items.reduce((sum, item) => sum + item.width + gap, -gap);
    if (wide <= usableW || items.length < 4) return [items];
    const half = Math.ceil(items.length / 2);
    return [items.slice(0, half), items.slice(half)];
  };
  const rows = [...split(band(of("creature"), creatures, 1)), ...split(band(of("other"), others, 1)), ...split(band(of("land"), lands, pile))].filter((row) => row.length > 0);
  const pitch = rows.length > 1 ? Math.min(ch * 1.12, (boardD * 0.94 - ch) / (rows.length - 1)) : 0;
  const placed: Placed[] = [];
  rows.forEach((row, r) => {
    const z = (r - (rows.length - 1) / 2) * pitch;
    const natural = row.reduce((sum, item) => sum + item.width + gap, -gap);
    // When a row is too wide for the board its cards overlap instead of running off the edge.
    const squeeze = natural > usableW && row.length > 1 ? (usableW - row[row.length - 1].width) / (natural - row[row.length - 1].width) : 1;
    let x = -Math.min(natural, usableW) / 2;
    for (const item of row) {
      item.cards.forEach((card, c) => {
        placed.push({ card, x: x + (item.tapped ? ch : cw) / 2 + c * cw * 0.16, z: z - c * ch * 0.05, tapped: item.tapped });
      });
      x += (item.width + gap) * squeeze;
    }
  });
  return placed;
}

function softShadow(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 176;
  const g = canvas.getContext("2d");
  if (g) {
    g.filter = "blur(11px)";
    g.fillStyle = "rgba(0,0,0,0.9)";
    g.fillRect(22, 22, 84, 132);
  }
  return new THREE.CanvasTexture(canvas);
}

function glowTexture(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const g = canvas.getContext("2d");
  if (g) {
    const fade = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    fade.addColorStop(0, "rgba(255,170,90,1)");
    fade.addColorStop(1, "rgba(255,170,90,0)");
    g.fillStyle = fade;
    g.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(canvas);
}

function fadeTexture(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 128;
  const g = canvas.getContext("2d");
  if (g) {
    const fade = g.createLinearGradient(0, 0, 0, 128);
    fade.addColorStop(0, "rgba(5,6,13,0)");
    fade.addColorStop(0.5, "rgba(5,6,13,0.55)");
    fade.addColorStop(1, "rgba(5,6,13,1)");
    g.fillStyle = fade;
    g.fillRect(0, 0, 4, 128);
  }
  return new THREE.CanvasTexture(canvas);
}

/** A card face with rounded corners, so the square picture does not show its black corners on the board. */
function roundedCard(w: number, h: number): THREE.ShapeGeometry {
  const r = w * 0.048;
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2 + r, -h / 2);
  shape.lineTo(w / 2 - r, -h / 2);
  shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  shape.lineTo(w / 2, h / 2 - r);
  shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  shape.lineTo(-w / 2 + r, h / 2);
  shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  shape.lineTo(-w / 2, -h / 2 + r);
  shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  const geometry = new THREE.ShapeGeometry(shape, 6);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) / w + 0.5, uv.getY(i) / h + 0.5);
  return geometry;
}

export class BenchScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1.6, 0.01, 30);
  private content = new THREE.Group();
  private fade: THREE.Mesh;
  private textures = new Map<string, THREE.Texture>();
  private materials: THREE.Material[] = [];
  // Shared by every mesh; sizes are set with mesh scale, so nothing is rebuilt when a size slider moves.
  private plane = new THREE.PlaneGeometry(1, 1);
  private cardGeo = roundedCard(CW, CH);
  private shadowTex = softShadow();
  private glowTex = glowTexture();
  private fadeTex = fadeTexture();
  private shadowMat: THREE.MeshBasicMaterial;
  private settings: Settings | null = null;
  private builtKey = "";
  private queued = false;
  private dead = false;
  private sway = 0;
  private watch: ResizeObserver;
  private loader = new THREE.TextureLoader();

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.style.display = "block";
    host.appendChild(this.renderer.domElement);
    this.loader.setCrossOrigin("anonymous");
    this.shadowMat = new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, opacity: 0.8, depthWrite: false });
    this.scene.add(this.content);
    this.scene.add(this.camera);
    // Dark fade over the lower backdrop in "plane" mode. It rides with the camera, far away, so the board hides it.
    this.fade = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: this.fadeTex, transparent: true, depthWrite: false }));
    this.fade.renderOrder = -5;
    this.fade.visible = false;
    this.camera.add(this.fade);
    this.watch = new ResizeObserver(() => this.fit());
    this.watch.observe(host);
    host.addEventListener("pointermove", this.onMove);
  }

  private onMove = (event: PointerEvent) => {
    if (this.settings?.backdropMode !== "plane") return;
    const box = this.host.getBoundingClientRect();
    const next = ((event.clientX - box.left) / Math.max(1, box.width) - 0.5) * 2;
    if (Math.abs(next - this.sway) < 0.004) return;
    this.sway = next;
    this.placeCamera();
    this.draw();
  };

  private draw = () => {
    if (this.queued || this.dead) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      if (!this.dead) this.renderer.render(this.scene, this.camera);
    });
  };

  private tex(url: string, used: Set<string>): THREE.Texture {
    used.add(url);
    let texture = this.textures.get(url);
    if (!texture) {
      texture = this.loader.load(url, this.draw, undefined, () => undefined);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      this.textures.set(url, texture);
    }
    return texture;
  }

  private keep<M extends THREE.Material>(material: M): M {
    this.materials.push(material);
    return material;
  }

  private flat(mesh: THREE.Mesh, x: number, y: number, z: number, turn = 0) {
    mesh.rotation.set(-Math.PI / 2, 0, turn);
    mesh.position.set(x, y, z);
    this.content.add(mesh);
    return mesh;
  }

  update(settings: Settings, assets: SceneAssets) {
    this.settings = settings;
    const s = settings;
    const key = JSON.stringify([s.backdropMode, s.backdropX, s.backdropY, s.backdropScale, s.backdropDim, s.boardSize, s.cardSize, s.cards, s.tapped, s.warmth, s.glow, assets]);
    if (key !== this.builtKey) {
      this.builtKey = key;
      this.build(s, assets);
    }
    this.shadowMat.opacity = s.shadow;
    this.fade.visible = s.backdropMode === "plane" && assets.backdrop !== null && s.bottomFade > 0;
    if (s.backdropMode !== "plane") this.sway = 0;
    this.fit();
  }

  private build(s: Settings, assets: SceneAssets) {
    this.content.clear();
    for (const material of this.materials) material.dispose();
    this.materials = [];
    const used = new Set<string>();

    const boardW = BOARD_W * s.boardSize;
    const boardD = boardW * (assets.board && assets.board.w > 0 ? assets.board.h / assets.board.w : 816 / 1456);
    const cw = CW * s.cardSize;
    const ch = CH * s.cardSize;

    if (s.backdropMode === "plane" && assets.backdrop) {
      // Fixed in the world, facing where the camera usually sits, so tilting or swaying the camera slides it a little.
      const lean = (50 * Math.PI) / 180;
      const forward = new THREE.Vector3(0, -Math.sin(lean), -Math.cos(lean));
      const up = new THREE.Vector3(0, Math.cos(lean), -Math.sin(lean));
      const depth = 1.6;
      const height = 2 * (1.3 + depth) * Math.tan((15 * Math.PI) / 180) * s.backdropScale;
      const aspect = assets.backdrop.w > 0 ? assets.backdrop.w / assets.backdrop.h : 1456 / 816;
      const material = this.keep(new THREE.MeshBasicMaterial({ map: this.tex(assets.backdrop.url, used), depthWrite: false }));
      material.color.setScalar(1 - s.backdropDim);
      const mesh = new THREE.Mesh(this.plane, material);
      mesh.scale.set(height * aspect, height, 1);
      // The shift is in shares of the screen height, as in "screen" mode; the unscaled plane is about one screen high.
      const unit = height / s.backdropScale;
      mesh.position.copy(forward).multiplyScalar(depth).addScaledVector(up, (-s.backdropY / 100) * unit).add(new THREE.Vector3((s.backdropX / 100) * unit, 0, 0));
      mesh.lookAt(mesh.position.clone().sub(forward));
      mesh.renderOrder = -10;
      this.content.add(mesh);
    }

    if (assets.board) {
      const board = new THREE.Mesh(this.plane, this.keep(new THREE.MeshBasicMaterial({ map: this.tex(assets.board.url, used) })));
      // Slightly oversized, so it tucks under an uneven frame edge.
      board.scale.set(boardW * 1.03, boardD * 1.03, 1);
      this.flat(board, 0, 0, 0);
    }
    if (assets.frame) {
      const open = assets.frame.open ?? { x0: 0, x1: 1, y0: 0, y1: 1 };
      const frameW = boardW / (open.x1 - open.x0);
      const frameD = boardD / (open.y1 - open.y0);
      const frame = new THREE.Mesh(this.plane, this.keep(new THREE.MeshBasicMaterial({ map: this.tex(assets.frame.url, used), transparent: true, depthWrite: false })));
      frame.scale.set(frameW, frameD, 1);
      this.flat(frame, ((open.x0 + open.x1) / 2 - 0.5) * -frameW, 0.0006, ((open.y0 + open.y1) / 2 - 0.5) * -frameD);
      frame.renderOrder = 1;
    }
    if (s.glow > 0) {
      const glow = new THREE.Mesh(this.plane, this.keep(new THREE.MeshBasicMaterial({ map: this.glowTex, transparent: true, opacity: s.glow, blending: THREE.AdditiveBlending, depthWrite: false })));
      glow.scale.set(boardW * 0.82, boardD * 1.04, 1);
      this.flat(glow, -boardW * 0.35, 0.0004, -boardD * 0.33);
    }

    const warm = new THREE.Color("#fff1dc");
    const cool = new THREE.Color("#c3c9e2");
    const white = new THREE.Color("#ffffff");
    let layer = 0;
    const lay = (url: string, x: number, z: number, turn: number) => {
      layer += 1;
      const y = 0.002 + layer * 0.0001;
      const shade = new THREE.Mesh(this.plane, this.shadowMat);
      shade.scale.set(cw * 1.5, ch * 1.5, 1);
      this.flat(shade, x + cw * 0.1, y - 0.00005, z + ch * 0.09, turn);
      shade.renderOrder = 2;
      // Each card is tinted by where it lies: warm near the light at the upper left, cooler and dimmer away from it.
      const far = Math.min(1, Math.hypot(x + boardW * 0.4, z + boardD * 0.42) / (boardW * 0.99));
      const tint = warm.clone().lerp(cool, far).multiplyScalar(1 - far * 0.16);
      const card = new THREE.Mesh(this.cardGeo, this.keep(new THREE.MeshBasicMaterial({ map: this.tex(url, used), color: white.clone().lerp(tint, s.warmth) })));
      card.scale.setScalar(s.cardSize);
      this.flat(card, x, y, z, turn);
      card.renderOrder = 3;
    };

    const side = cw + boardW * 0.035;
    const centre = -boardW * 0.012;
    for (const placed of layout(s.cards, s.tapped, boardW - side * 2 - boardW * 0.03, boardD, cw, ch)) {
      lay(placed.card.full, centre + placed.x, placed.z, placed.tapped ? -Math.PI / 2 : ((((layer + 1) * 7) % 5) - 2) * 0.006);
    }
    // Library and graveyard at the right edge, command zone at the left.
    const edge = boardW / 2 - cw / 2 - boardW * 0.022;
    const byName = (name: string) => (CARDS.find((card) => card.name === name) ?? CARDS[0]).full;
    if (assets.back) for (let i = 0; i < 7; i += 1) lay(assets.back.url, edge + i * 0.0006, -boardD * 0.19 - i * 0.0008, 0.01 * (i % 3) - 0.01);
    lay(byName("Wrath of God"), edge, boardD * 0.1, 0.05);
    lay(byName("Kaalia of the Vast"), -edge - boardW * 0.008, -boardD * 0.2, -0.03);

    // Shipped and Scryfall pictures stay cached; the owner's processed pictures are freed once no longer shown.
    for (const [url, texture] of this.textures) {
      if (!used.has(url) && url.startsWith("blob:")) {
        texture.dispose();
        this.textures.delete(url);
      }
    }
  }

  private placeCamera() {
    const s = this.settings;
    if (!s) return;
    const pitch = (s.tilt * Math.PI) / 180;
    // Narrow windows pull the camera back so the board's width still fits.
    const d = s.distance * Math.max(1, 1.75 / this.camera.aspect);
    const z = -s.boardDrop;
    this.camera.fov = s.lens;
    this.camera.position.set(this.sway * 0.05, d * Math.sin(pitch), z + d * Math.cos(pitch));
    this.camera.lookAt(0, 0, z);
    this.camera.updateProjectionMatrix();
    const far = 12;
    const high = 2 * far * Math.tan((s.lens * Math.PI) / 360);
    const reach = Math.max(0.001, s.bottomFade);
    this.fade.scale.set(high * this.camera.aspect * 1.05, high * reach, 1);
    this.fade.position.set(0, -high / 2 + (high * reach) / 2, -far);
  }

  private fit() {
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (width === 0 || height === 0 || this.dead) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== width || size.y !== height) this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.placeCamera();
    this.draw();
  }

  dispose() {
    this.dead = true;
    this.watch.disconnect();
    this.host.removeEventListener("pointermove", this.onMove);
    this.content.clear();
    for (const material of this.materials) material.dispose();
    for (const texture of this.textures.values()) texture.dispose();
    this.textures.clear();
    this.shadowMat.dispose();
    (this.fade.material as THREE.Material).dispose();
    this.shadowTex.dispose();
    this.glowTex.dispose();
    this.fadeTex.dispose();
    this.plane.dispose();
    this.cardGeo.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.host) this.host.removeChild(this.renderer.domElement);
  }
}

export const BASE_COLOUR = BASE;

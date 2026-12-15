"use client";

/*
 * Table light: variant C (the painted board alone) lit for real. One key light with shadow maps and falloff, surfaces
 * with their own roughness, metal and relief, reflections from an environment, filmic tone mapping. Nothing is painted
 * on: no overlay vignette, no drawn glow, no drop-shadow sprites. A throw-away study; not the real table.
 */

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { CARDS, type LabCard } from "../table-lab/mock";

const A = "/dev-lab/table";
const BOARD_W = 0.86;
const BOARD_D = BOARD_W * (816 / 1456);
const BOARD_T = 0.014;
export const CW = 0.063;
export const CH = 0.088;
export const CT = 0.0009;

interface Rig {
  key: string;
  name: string;
  note: string;
  /** Key light position in metres, board centre at the origin, +z towards the player. */
  at: [number, number, number];
  aim: [number, number, number];
  color: string;
  power: number;
  cone: number;
  soft: number;
  fill: number;
  fillColor: string;
  env: number;
  exposure: number;
  lit: boolean;
}

const RIGS: Rig[] = [
  { key: "1", name: "Raking", note: "Low light from the upper left, long shadows, the gold catches it.", at: [-0.95, 0.42, -0.55], aim: [0.08, 0, 0.04], color: "#ffd9a8", power: 9, cone: 0.62, soft: 0.75, fill: 0.05, fillColor: "#5a78b8", env: 0.1, exposure: 1.0, lit: true },
  { key: "2", name: "Overhead", note: "A single lamp above the middle, pool of light, dark edges.", at: [0.05, 0.9, -0.1], aim: [0, 0, 0.02], color: "#fff1dc", power: 11, cone: 0.5, soft: 0.9, fill: 0.03, fillColor: "#6f7ea8", env: 0.08, exposure: 1.0, lit: true },
  { key: "3", name: "Low warm", note: "Close warm source at the far right, like firelight, cool fill.", at: [0.8, 0.3, -0.5], aim: [-0.1, 0, 0.06], color: "#ffb469", power: 7, cone: 0.7, soft: 0.6, fill: 0.09, fillColor: "#3f63b0", env: 0.07, exposure: 1.05, lit: true },
  { key: "0", name: "Flat (before)", note: "Variant C as it was: unlit pictures, shadow sprites.", at: [0, 1, 0], aim: [0, 0, 0], color: "#ffffff", power: 0, cone: 0.5, soft: 0, fill: 0, fillColor: "#ffffff", env: 0, exposure: 1, lit: false },
];

export interface Placed { card: LabCard; x: number; z: number; tapped?: boolean; copies?: number }

export function layout(): Placed[] {
  const pick = (name: string) => CARDS.find((card) => card.name === name) ?? CARDS[0];
  const row = (names: Array<[string, boolean?, number?]>, z: number, gap: number, shift: number): Placed[] => {
    const widths = names.map(([, tapped, copies]) => (tapped ? CH : CW) + ((copies ?? 1) - 1) * CW * 0.14);
    const total = widths.reduce((sum, w) => sum + w, 0) + gap * (names.length - 1);
    let x = -total / 2 + shift;
    return names.map(([name, tapped, copies], i) => {
      const placed = { card: pick(name), x: x + widths[i] / 2, z, tapped, copies };
      x += widths[i] + gap;
      return placed;
    });
  };
  return [
    ...row([["Serra Angel"], ["Baneslayer Angel", true], ["Shivan Dragon"], ["Solemn Simulacrum"], ["Wind Drake", true], ["Llanowar Elves"]], -0.14, 0.016, -0.02),
    ...row([["Sol Ring", true], ["Arcane Signet"], ["Rhystic Study"], ["Smothering Tithe"], ["Lightning Greaves"]], -0.028, 0.018, -0.02),
    ...row([["Plains", false, 3], ["Mountain", true, 2], ["Swamp", false, 2], ["Command Tower"], ["Island", true], ["Forest"]], 0.092, 0.014, 0.03),
  ];
}

/** A card as a thin slab with rounded corners; material 0 is the face, material 1 the paper edge. */
export function cardSlab(): THREE.ExtrudeGeometry {
  const w = CW;
  const h = CH;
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
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: CT, bevelEnabled: false, curveSegments: 6 });
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) / w + 0.5, uv.getY(i) / h + 0.5);
  return geometry;
}

/**
 * Reads the board painting and works out how each part of it answers light: the gold inlay is metal and fairly
 * smooth, the marble is polished stone, the veins and cracks sit in relief. Returns the two maps three.js needs.
 */
export function surfaceMaps(image: HTMLImageElement): { orm: THREE.Texture; normal: THREE.Texture } {
  const w = 1024;
  const h = Math.round((w * image.height) / image.width);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  const orm = document.createElement("canvas");
  orm.width = w;
  orm.height = h;
  const nrm = document.createElement("canvas");
  nrm.width = w;
  nrm.height = h;
  if (g) {
    g.drawImage(image, 0, 0, w, h);
    const src = g.getImageData(0, 0, w, h).data;
    const height = new Float32Array(w * h);
    const o = new ImageData(w, h);
    for (let i = 0; i < w * h; i += 1) {
      const r = src[i * 4];
      const gr = src[i * 4 + 1];
      const b = src[i * 4 + 2];
      const lum = (r * 0.3 + gr * 0.59 + b * 0.11) / 255;
      const gold = Math.max(0, Math.min(1, (r - b - 28) / 50)) * Math.max(0, Math.min(1, (r - 70) / 60));
      const rough = gold * 0.34 + (1 - gold) * (0.16 + lum * 0.5);
      o.data[i * 4] = 255;
      o.data[i * 4 + 1] = Math.round(rough * 255);
      o.data[i * 4 + 2] = Math.round(gold * 255);
      o.data[i * 4 + 3] = 255;
      height[i] = lum * 0.6 + gold * 0.9;
    }
    orm.getContext("2d")?.putImageData(o, 0, 0);
    const n = new ImageData(w, h);
    const at = (x: number, y: number) => height[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const dx = (at(x + 1, y) - at(x - 1, y)) * 2.2;
        const dy = (at(x, y + 1) - at(x, y - 1)) * 2.2;
        const len = Math.hypot(dx, dy, 1);
        const i = (y * w + x) * 4;
        n.data[i] = Math.round((-dx / len) * 127 + 128);
        n.data[i + 1] = Math.round((dy / len) * 127 + 128);
        n.data[i + 2] = Math.round((1 / len) * 127 + 128);
        n.data[i + 3] = 255;
      }
    }
    nrm.getContext("2d")?.putImageData(n, 0, 0);
  }
  return { orm: new THREE.CanvasTexture(orm), normal: new THREE.CanvasTexture(nrm) };
}

function shadowSprite(): THREE.Texture {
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

function Stage({ rig }: { rig: Rig }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = rig.lit ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    renderer.toneMappingExposure = rig.exposure;
    renderer.shadowMap.enabled = rig.lit;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = "block";
    box.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(rig.lit ? "#020203" : "#0b0d13");
    const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.01, 20);
    let queued = false;
    const draw = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        renderer.render(scene, camera);
      });
    };
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    const anisotropy = renderer.capabilities.getMaxAnisotropy();
    const tex = (url: string, done?: (texture: THREE.Texture) => void) => {
      const texture = loader.load(url, (loaded) => {
        done?.(loaded);
        draw();
      });
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = anisotropy;
      return texture;
    };

    if (rig.lit) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environmentIntensity = rig.env;
      pmrem.dispose();

      const key = new THREE.SpotLight(rig.color, rig.power, 0, rig.cone, rig.soft, 2);
      key.position.set(...rig.at);
      key.target.position.set(...rig.aim);
      key.castShadow = true;
      key.shadow.mapSize.set(4096, 4096);
      key.shadow.camera.near = 0.2;
      key.shadow.camera.far = 3;
      key.shadow.bias = -0.00012;
      key.shadow.normalBias = 0.0006;
      key.shadow.radius = 3;
      scene.add(key, key.target);
      scene.add(new THREE.HemisphereLight(rig.fillColor, "#000000", rig.fill));
    }

    // What the board rests on: a dark, rough surface that only shows where light reaches it.
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), rig.lit ? new THREE.MeshStandardMaterial({ color: "#08090b", roughness: 0.95, metalness: 0 }) : new THREE.MeshBasicMaterial({ color: "#0b0d13" }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -BOARD_T;
    ground.receiveShadow = true;
    scene.add(ground);

    // The board: a slab with thickness, its painting, and the surface maps read from that painting.
    const boardMaterial = rig.lit
      ? new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, normalScale: new THREE.Vector2(0.45, 0.45), envMapIntensity: 1 })
      : new THREE.MeshBasicMaterial({ color: "#c9c9c9" });
    boardMaterial.map = tex(`${A}/board.jpg`, (loaded) => {
      if (!(boardMaterial instanceof THREE.MeshStandardMaterial)) return;
      const maps = surfaceMaps(loaded.image as HTMLImageElement);
      maps.orm.anisotropy = anisotropy;
      maps.normal.anisotropy = anisotropy;
      boardMaterial.roughnessMap = maps.orm;
      boardMaterial.metalnessMap = maps.orm;
      boardMaterial.normalMap = maps.normal;
      boardMaterial.needsUpdate = true;
    });
    const sideMaterial = rig.lit ? new THREE.MeshStandardMaterial({ color: "#0b0d12", roughness: 0.5 }) : new THREE.MeshBasicMaterial({ color: "#07080b" });
    const board = new THREE.Mesh(new THREE.BoxGeometry(BOARD_W, BOARD_T, BOARD_D), [sideMaterial, sideMaterial, boardMaterial, sideMaterial, sideMaterial, sideMaterial]);
    board.position.y = -BOARD_T / 2;
    board.castShadow = true;
    board.receiveShadow = true;
    scene.add(board);

    // Cards: thin slabs in glossy sleeves.
    const slab = cardSlab();
    const edge = rig.lit ? new THREE.MeshStandardMaterial({ color: "#d9d4c8", roughness: 0.8 }) : new THREE.MeshBasicMaterial({ color: "#d9d4c8" });
    const faces = new Map<string, THREE.Material>();
    const face = (url: string) => {
      let material = faces.get(url);
      if (!material) {
        material = rig.lit
          ? new THREE.MeshPhysicalMaterial({ map: tex(url), roughness: 0.55, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.22, envMapIntensity: 0.9 })
          : new THREE.MeshBasicMaterial({ map: tex(url) });
        faces.set(url, material);
      }
      return material;
    };
    const spriteGeo = new THREE.PlaneGeometry(CW * 1.5, CH * 1.5);
    const spriteMat = new THREE.MeshBasicMaterial({ map: shadowSprite(), transparent: true, opacity: 0.8, depthWrite: false });
    const lay = (url: string, x: number, z: number, turn: number, level: number) => {
      const y = 0.0014 + level * (CT + 0.0003);
      if (!rig.lit) {
        const shade = new THREE.Mesh(spriteGeo, spriteMat);
        shade.rotation.set(-Math.PI / 2, 0, turn);
        shade.position.set(x + 0.005, y + 0.0001, z + 0.007);
        shade.renderOrder = 1;
        scene.add(shade);
      }
      const card = new THREE.Mesh(slab, [face(url), edge]);
      card.rotation.set(-Math.PI / 2, 0, turn);
      card.position.set(x, y, z);
      card.castShadow = true;
      card.receiveShadow = true;
      card.renderOrder = 2;
      scene.add(card);
    };
    let n = 0;
    for (const placed of layout()) {
      const copies = placed.copies ?? 1;
      for (let c = 0; c < copies; c += 1) {
        n += 1;
        const wobble = (((n * 7) % 5) - 2) * 0.008;
        lay(placed.card.full, placed.x - ((copies - 1) * CW * 0.14) / 2 + c * CW * 0.14, placed.z - c * 0.004, (placed.tapped ? -Math.PI / 2 : 0) + wobble, c);
      }
    }
    // Commander at the bottom left, library and graveyard at the right.
    lay((CARDS.find((card) => card.name === "Kaalia of the Vast") ?? CARDS[0]).full, -0.368, 0.172, 0.02, 0);
    for (let i = 0; i < 14; i += 1) lay(`${A}/back.jpg`, 0.368 + (((i * 5) % 3) - 1) * 0.0006, -0.1 + (((i * 3) % 3) - 1) * 0.0006, (((i * 7) % 5) - 2) * 0.006, i);
    lay((CARDS.find((card) => card.name === "Wrath of God") ?? CARDS[0]).full, 0.368, 0.03, 0.06, 0);
    lay((CARDS.find((card) => card.name === "Counterspell") ?? CARDS[0]).full, 0.366, 0.034, -0.05, 1);

    const fit = () => {
      const width = box.clientWidth;
      const height = box.clientHeight;
      if (width === 0 || height === 0) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      const pitch = (58 * Math.PI) / 180;
      const d = 1.1;
      camera.position.set(0, d * Math.sin(pitch), 0.045 + d * Math.cos(pitch));
      camera.lookAt(0, 0, 0.045);
      camera.updateProjectionMatrix();
      draw();
    };
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    fit();
    return () => {
      watch.disconnect();
      scene.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
      scene.environment?.dispose();
      renderer.dispose();
      box.removeChild(renderer.domElement);
    };
  }, [rig]);

  return <div ref={host} style={{ position: "absolute", inset: 0 }} />;
}

export function TableLight() {
  const [rig, setRig] = useState<Rig>(RIGS[0]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const found = RIGS.find((one) => one.key === event.key);
      if (found) setRig(found);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const hand = CARDS.filter((card) => card.kind === "hand");
  const mid = (hand.length - 1) / 2;
  const rivals: Array<[string, number]> = [["Mirel", 9], ["Thane", 26], ["Orla", 31]];
  const ink = "#e9e6df";
  const dim = { color: ink, opacity: 0.5 } as const;
  const caps = { letterSpacing: "0.2em", textTransform: "uppercase" } as const;

  return (
    <main style={{ position: "fixed", inset: 0, containerType: "size", background: "#020203", color: ink, overflow: "hidden" }}>
      <Stage rig={rig} />

      <div style={{ position: "absolute", left: 0, right: 0, top: "3cqh", textAlign: "center", fontSize: "1.7cqh", ...caps }}>
        <span style={dim}>Turn 7 &nbsp;&nbsp;</span>Your main phase
      </div>

      <div style={{ position: "absolute", left: "2.6cqh", top: "2.6cqh", display: "grid", gap: "0.9cqh", fontSize: "1.5cqh" }}>
        {RIGS.map((one) => (
          <button key={one.key} type="button" onClick={() => setRig(one)} aria-pressed={rig.key === one.key} style={{ textAlign: "left", color: ink, opacity: rig.key === one.key ? 1 : 0.45, ...caps, letterSpacing: "0.14em" }}>
            <span style={{ display: "inline-block", width: "2.4cqh" }}>{one.key}</span>{one.name}
          </button>
        ))}
        <p style={{ ...dim, maxWidth: "30cqh", marginTop: "0.6cqh", lineHeight: 1.4 }}>{rig.note}</p>
      </div>

      <div style={{ position: "absolute", right: "3cqh", top: "9cqh", display: "grid", gap: "2.2cqh", textAlign: "right" }}>
        {rivals.map(([name, life]) => (
          <div key={name}>
            <div style={{ fontSize: "4.2cqh", lineHeight: 1, fontVariantNumeric: "tabular-nums", fontWeight: 300 }}>{life}</div>
            <div style={{ ...dim, ...caps, fontSize: "1.5cqh", marginTop: "0.4cqh", letterSpacing: "0.14em" }}>{name}</div>
          </div>
        ))}
      </div>

      <div style={{ position: "absolute", left: "3cqh", bottom: "3.4cqh" }}>
        <div style={{ fontSize: "8.6cqh", lineHeight: 0.9, fontVariantNumeric: "tabular-nums", fontWeight: 200 }}>34</div>
        <div style={{ ...dim, ...caps, fontSize: "1.6cqh", marginTop: "0.8cqh", letterSpacing: "0.14em" }}>Aldis &nbsp;·&nbsp; library 62</div>
      </div>

      <div style={{ position: "absolute", right: "3cqh", bottom: "3.6cqh", fontSize: "2cqh", ...caps, paddingBottom: "0.7cqh", borderBottom: `1px solid ${ink}` }}>
        Pass <span style={dim}>&nbsp;space</span>
      </div>

      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "15cqh", display: "flex", alignItems: "flex-end", justifyContent: "center", pointerEvents: "none" }}>
        {hand.map((card, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={card.name} src={card.full} alt={card.name} style={{ height: "21cqh", marginLeft: i === 0 ? 0 : "-4.4cqh", transform: `translateY(${Math.abs(i - mid) * 0.9 + 7}cqh) rotate(${(i - mid) * 3.5}deg)`, borderRadius: "1cqh" }} />
        ))}
      </div>
    </main>
  );
}

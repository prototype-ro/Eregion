/*
 * Travelling damage as Eregion's own rendered spells (public/dev-lab/fx/eregion/, see the README's "Spells" section):
 * dark magic, lightning and freeze. Each has a looping projectile, side-on and travelling right with its head at about
 * px (219,128) of a 256 px cell, and a one-shot impact rendered from above (target at the cell's middle) and from 25
 * degrees above the ground (target's ground spot lower in the cell). 8 columns, 40 fps, straight alpha.
 *
 * The projectile is a quad stretched along the flight path, head leading, turned about the path to face the camera.
 * The impact lies flat on the ground at the target in the views from above, and stands facing the camera across the
 * field. Dark is baked and drawn with normal blending, lightning is light and drawn additively, freeze's mist is
 * near-white and tinted cold. All of it is drawn over the cards (it engulfs its target). Pooled; nothing is allocated
 * per spell, and a sheet is loaded the first time its kind is chosen.
 */

import * as THREE from "three";
import { CARD_H } from "@/lib/play/worlds";

export type SpellKind = "current" | "dark" | "lightning" | "freeze";
export const SPELL_KINDS: SpellKind[] = ["current", "dark", "lightning", "freeze"];
type Real = Exclude<SpellKind, "current">;

const ROOT = "/dev-lab/fx/eregion/";
const CELL = 256;
const FPS = 40;

interface Sheet { file: string; frames: number; rows: number }
interface Kind {
  projectile: Sheet;
  top: Sheet;
  side: Sheet;
  /** Head of the projectile, in cell pixels from the left. */
  head: number;
  /** The target's ground spot in the side view, in cell pixels from the top. */
  foot: number;
  additive: boolean;
  /** A multiply on the clip (freeze's mist is white and wants its cold), and how much the painting's light shows. */
  tone: string;
  plate: number;
  /** The colour of the lamp its impact lights the ground with. */
  light: string;
}

const KINDS: Record<Real, Kind> = {
  dark: {
    projectile: { file: "DarkProjectile.png", frames: 32, rows: 4 },
    top: { file: "DarkImpactTop.png", frames: 40, rows: 5 },
    side: { file: "DarkImpactSide.png", frames: 40, rows: 5 },
    head: 219, foot: 160, additive: false, tone: "#ffffff", plate: 0.35, light: "#7b52ff",
  },
  lightning: {
    projectile: { file: "LightningProjectile.png", frames: 32, rows: 4 },
    top: { file: "LightningImpactTop.png", frames: 32, rows: 4 },
    side: { file: "LightningImpactSide.png", frames: 32, rows: 4 },
    head: 223, foot: 200, additive: true, tone: "#ffffff", plate: 0, light: "#cfe2ff",
  },
  freeze: {
    projectile: { file: "FreezeProjectile.png", frames: 32, rows: 4 },
    top: { file: "FreezeImpactTop.png", frames: 48, rows: 6 },
    side: { file: "FreezeImpactSide.png", frames: 48, rows: 6 },
    head: 219, foot: 145, additive: false, tone: "#d6ebff", plate: 0.25, light: "#9cd2ff",
  },
};

/** The lamp colour of a spell's impact, or null for the table's own bolt. */
/** A stored value that is one of the rendered spells (anything else is the bolt). */
export function isSpell(kind: unknown): kind is Real {
  return typeof kind === "string" && kind in KINDS;
}

export function spellLight(kind: SpellKind): string | null {
  return kind === "current" ? null : (KINDS[kind]?.light ?? null);
}

export interface SpellLight {
  uGlow: { value: THREE.Texture };
  uSize: { value: THREE.Vector2 };
  uMean: { value: THREE.Vector3 };
  uOrigin?: { value: THREE.Vector2 };
}

export interface Spells {
  /** Starts loading a kind's sheets, so its first cast is not empty. */
  prepare(kind: SpellKind): void;
  /** Flies a projectile from `a` to wherever `b` is, over `ms`, then plays the impact there and calls `hit`. */
  fly(kind: Real, a: THREE.Vector3, b: () => THREE.Vector3, ms: number, hit: (at: THREE.Vector3) => void): void;
  impact(kind: Real, at: THREE.Vector3): void;
  update(dt: number, camera: THREE.Camera): void;
  busy(): boolean;
  dispose(): void;
}

/** One quad of the pool, with its own frame and sheet. */
interface Quad {
  mesh: THREE.Mesh;
  u: { map: { value: THREE.Texture | null }; uFrame: { value: number }; uRows: { value: number }; uAlpha: { value: number }; uAdd: { value: number }; uTone: { value: THREE.Color }; uPlate: { value: number } };
  live: boolean;
  t: number;
  frames: number;
  loop: boolean;
}

interface Flight { quad: Quad; kind: Real; a: THREE.Vector3; b: () => THREE.Vector3; t: number; d: number; hit: (at: THREE.Vector3) => void }
interface Blast { quad: Quad; at: THREE.Vector3; up: number }

const SIZE_PROJECTILE = CARD_H * 2.1;
const SIZE_IMPACT = CARD_H * 3.4;

export function createSpells(scene: THREE.Scene, light: SpellLight, pitchDegrees: number): Spells {
  const side = pitchDegrees < 50;
  const loader = new THREE.TextureLoader();
  const textures = new Map<string, THREE.Texture>();
  const texture = (file: string) => {
    let found = textures.get(file);
    if (!found) {
      found = loader.load(ROOT + file);
      found.colorSpace = THREE.SRGBColorSpace;
      found.generateMipmaps = false;
      found.minFilter = THREE.LinearFilter;
      found.magFilter = THREE.LinearFilter;
      textures.set(file, found);
    }
    return found;
  };
  const origin = light.uOrigin ?? { value: new THREE.Vector2() };
  const shape = new THREE.PlaneGeometry(1, 1);
  const quads: Quad[] = [];
  const make = () => {
    const u: Quad["u"] = { map: { value: null }, uFrame: { value: 0 }, uRows: { value: 4 }, uAlpha: { value: 1 }, uAdd: { value: 0 }, uTone: { value: new THREE.Color() }, uPlate: { value: 0 } };
    const material = new THREE.ShaderMaterial({
      uniforms: { ...u, uGlow: light.uGlow, uSize: light.uSize, uMean: light.uMean, uOrigin: origin },
      vertexShader: "varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}",
      fragmentShader: `
        uniform sampler2D map; uniform float uFrame; uniform float uRows; uniform float uAlpha; uniform float uAdd; uniform vec3 uTone; uniform float uPlate;
        uniform sampler2D uGlow; uniform vec2 uSize; uniform vec3 uMean; uniform vec2 uOrigin;
        varying vec2 vUv;
        vec4 cell(float f) {
          float c = mod(f, 8.0);
          float r = floor(f / 8.0);
          vec2 inner = clamp(vUv, vec2(${(0.5 / CELL).toFixed(6)}), vec2(${(1 - 0.5 / CELL).toFixed(6)}));
          return texture2D(map, vec2((c + inner.x) / 8.0, 1.0 - (r + 1.0 - inner.y) / uRows));
        }
        void main() {
          vec4 c = cell(floor(uFrame));
          vec3 plate = clamp(texture2D(uGlow, clamp((gl_FragCoord.xy - uOrigin) / uSize, 0.0, 1.0)).rgb / uMean, 0.3, 1.6);
          vec3 colour = c.rgb * uTone * mix(vec3(1.0), plate, uPlate);
          float a = c.a * uAlpha;
          // Additive: the light's colour times its coverage; normal: straight alpha.
          gl_FragColor = uAdd > 0.5 ? vec4(colour * a, 1.0) : vec4(colour, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(shape, material);
    mesh.renderOrder = 22;
    mesh.visible = false;
    mesh.frustumCulled = false;
    scene.add(mesh);
    const quad: Quad = { mesh, u, live: false, t: 0, frames: 1, loop: false };
    quads.push(quad);
    return quad;
  };
  for (let i = 0; i < 10; i += 1) make();
  const take = (): Quad => quads.find((quad) => !quad.live) ?? quads.reduce((old, quad) => (quad.t > old.t ? quad : old));
  const dress = (quad: Quad, kind: Kind, sheet: Sheet, loop: boolean) => {
    quad.u.map.value = texture(sheet.file);
    quad.u.uRows.value = sheet.rows;
    quad.u.uFrame.value = 0;
    quad.u.uAlpha.value = 1;
    quad.u.uAdd.value = kind.additive ? 1 : 0;
    quad.u.uTone.value.set(kind.tone);
    quad.u.uPlate.value = kind.plate;
    const material = quad.mesh.material as THREE.ShaderMaterial;
    const blending = kind.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    if (material.blending !== blending) {
      material.blending = blending;
      material.needsUpdate = true;
    }
    quad.live = true;
    quad.t = 0;
    quad.frames = sheet.frames;
    quad.loop = loop;
    quad.mesh.visible = true;
  };

  const flights: Flight[] = [];
  const blasts: Blast[] = [];
  const head = new THREE.Vector3();
  const along = new THREE.Vector3();
  const across = new THREE.Vector3();
  const out = new THREE.Vector3();
  const toEye = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const facing = new THREE.Quaternion();
  const up = new THREE.Vector3();

  const impact = (kind: Real, at: THREE.Vector3) => {
    const k = KINDS[kind];
    const quad = take();
    dress(quad, k, side ? k.side : k.top, false);
    quad.mesh.scale.set(SIZE_IMPACT, SIZE_IMPACT, 1);
    if (!side) {
      quad.mesh.rotation.set(-Math.PI / 2, 0, 0);
      quad.mesh.position.set(at.x, at.y + 0.003, at.z);
    }
    blasts.push({ quad, at: at.clone(), up: SIZE_IMPACT * (k.foot / CELL - 0.5) });
  };

  return {
    prepare(kind) {
      if (kind === "current" || !KINDS[kind]) return;
      const k = KINDS[kind];
      texture(k.projectile.file);
      texture(side ? k.side.file : k.top.file);
    },
    fly(kind, a, b, ms, hit) {
      const k = KINDS[kind];
      const quad = take();
      dress(quad, k, k.projectile, true);
      flights.push({ quad, kind, a: a.clone(), b, t: 0, d: Math.max(0.12, ms / 1000), hit });
    },
    impact,
    update(dt, camera) {
      camera.getWorldPosition(eye);
      camera.getWorldQuaternion(facing);
      up.set(0, 1, 0).applyQuaternion(facing);
      for (const quad of quads) {
        if (!quad.live) continue;
        quad.t += dt;
        const frame = quad.t * FPS;
        if (quad.loop) quad.u.uFrame.value = frame % quad.frames;
        else if (frame >= quad.frames - 1) {
          quad.live = false;
          quad.mesh.visible = false;
        } else quad.u.uFrame.value = frame;
      }
      for (let i = flights.length - 1; i >= 0; i -= 1) {
        const flight = flights[i];
        flight.t += dt;
        const k = Math.min(1, flight.t / flight.d);
        const e = k * k * 0.4 + k * 0.6;
        const b = flight.b();
        head.lerpVectors(flight.a, b, e);
        head.y += 0.035 * 4 * e * (1 - e);
        // Along the path (with the arc's slope), turned about it to face the camera; the head leads.
        along.subVectors(b, flight.a);
        along.y += 0.035 * 4 * (1 - 2 * e);
        if (along.lengthSq() < 1e-8) along.set(1, 0, 0);
        along.normalize();
        toEye.subVectors(eye, head).normalize();
        across.crossVectors(toEye, along);
        if (across.lengthSq() < 1e-8) across.set(0, 1, 0);
        across.normalize();
        out.crossVectors(along, across);
        basis.makeBasis(along, across, out);
        const quad = flight.quad;
        quad.mesh.quaternion.setFromRotationMatrix(basis);
        const length = SIZE_PROJECTILE * 1.25;
        quad.mesh.scale.set(length, SIZE_PROJECTILE, 1);
        // The cell's head pixel sits on the path's head.
        const shift = (KINDS[flight.kind].head / CELL - 0.5) * length;
        quad.mesh.position.copy(head).addScaledVector(along, -shift);
        quad.u.uAlpha.value = Math.min(1, flight.t / 0.06);
        if (k >= 1) {
          flights.splice(i, 1);
          quad.live = false;
          quad.mesh.visible = false;
          const at = b.clone();
          impact(flight.kind, at);
          flight.hit(at);
        }
      }
      for (let i = blasts.length - 1; i >= 0; i -= 1) {
        const blast = blasts[i];
        if (!blast.quad.live) {
          blasts.splice(i, 1);
          continue;
        }
        if (side) {
          blast.quad.mesh.quaternion.copy(facing);
          blast.quad.mesh.position.copy(blast.at).addScaledVector(up, blast.up);
        }
      }
    },
    busy() {
      return quads.some((quad) => quad.live);
    },
    dispose() {
      for (const quad of quads) {
        scene.remove(quad.mesh);
        (quad.mesh.material as THREE.Material).dispose();
      }
      shape.dispose();
      for (const each of textures.values()) each.dispose();
    },
  };
}

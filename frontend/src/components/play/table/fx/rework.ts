/*
 * The reworked travelling spells (dark, lightning, freeze) and the landing's ground mark. Built in the effects lab
 * (app/dev/table-fx, "Rework, step 1"), approved by the owner, and moved here so the game table (layer.ts) and the lab
 * run the same code. The older rendered spells (spells.ts) stay for the lab's "Current" comparison only.
 *
 * What the rework is, against the frame-by-frame review of the older spells:
 *  - The spell works on the card's own shape. Its face changes from the frame inward (spellFace.ts), the ground marks
 *    follow the card's outline (decals below), particles leave from its edges, freeze grows real lit ice crystals
 *    along the outline. Nothing is a picture floating over the card, nothing covers the neighbours.
 *  - Flights curve: a sideways bend of 10 to 20 percent of the distance (either side), an upward arc that is larger
 *    in the views across the field, a short wind-up at the caster, time that grows with distance, a slight slowing
 *    before the hit, a 2 to 3 Hz wobble, and a trail that stays and fades after the hit.
 *  - Lightning has no projectile: a jagged ribbon from caster to the target's frame, a stepped leader, the strike,
 *    re-strikes on new paths, forks; it lights the frame of the card, not the art.
 *  - Light is local and capped: the lamp is coloured but kept off the far wall and sky (the stage masks it), and the
 *    struck card is never washed white.
 *  - The card reacts: a recoil that lifts the struck side and springs back; lightning jitters it for three frames,
 *    freeze shivers it and holds it stiff, dark lets it sag.
 *
 * Limits, so a board full of hits never breaks: every pool (ground marks, auras, lightning strips, ice) is fixed; when
 * one is full a new mark takes the place of one that matters less (a landing's, a fading one's, one under a card the
 * viewer cannot see) or is skipped. Nothing throws, and particles thin out when many hits run at once.
 * Reduced motion: no flights (the caller hits at once), no recoil, no aura, no ice, no flicker; the face takes the
 * spell quickly and lets it go in a short fade.
 */

import * as THREE from "three";
import type { DarkColour, ReworkSettings } from "@/lib/play/fx";
import { CARD_H as CH, CARD_T as CT, CARD_W as CW } from "@/lib/play/worlds";
import { clamp01, hump, inQuad, outBack, outCubic, outQuad } from "./ease";
import { clipFrames, type Particles } from "./particles";
import type { SpellFaceUniforms } from "./spellFace";

export type ReworkKind = "dark" | "lightning" | "freeze";
export type { DarkColour, ReworkSettings } from "@/lib/play/fx";
export { REWORK_DEFAULTS } from "@/lib/play/fx";

/** Dark magic's colours: [at the frame, further in]. Vivid and luminous: the "dark" is where it comes from. */
export const DARK_COLOURS: Record<DarkColour, [string, string]> = {
  green: ["#3dff7c", "#c6ff4a"],
  purple: ["#a04dff", "#ff4fd2"],
  mix: ["#3dff7c", "#a04dff"],
};
const FROST = "#9fdcff";
const BOLT = "#b4d2ff";
const BOLT_HOT = "#ffd9a0";

/** Dark magic's pair of colours; anything unknown (a damaged saved setting) is the default green. */
export function darkPair(dark: DarkColour): [string, string] {
  return DARK_COLOURS[dark] ?? DARK_COLOURS.green;
}

/** The light a reworked spell throws: its lamp colour. */
export function reworkLight(kind: ReworkKind, dark: DarkColour): string {
  return kind === "dark" ? darkPair(dark)[0] : kind === "freeze" ? FROST : BOLT;
}

/** What the rework needs of a card on the ground. The table's cards (layer.ts FxCard) and the lab's have all of it. */
export interface ReworkCard {
  /** Where it lies (its middle, on the ground), how it is turned and sized. */
  readonly pos: { readonly x: number; readonly y: number; readonly z: number };
  readonly turn: number;
  readonly scale: number;
  /** The spell layer of whichever face the card wears now (its dying face while it dies). */
  readonly spell: SpellFaceUniforms;
  /** Added to the card's tilt (about world x and z) and height while it reacts. */
  readonly kick: { x: number; z: number; y: number };
}

export interface ReworkHost {
  scene: THREE.Scene;
  camera: THREE.Camera;
  particles: Particles;
  /** Camera pitch in radians; under 50 degrees is a view across the field. */
  pitch: number;
  wind: { x: number; z: number };
  rise: { y: number; z: number };
  env: () => THREE.Texture | null;
  settings: () => ReworkSettings;
  /** The spell lamp, local: it lights the cards and the ground near it, never the far wall or the sky. */
  lamp: (x: number, y: number, z: number, colour: string, power: number) => void;
  /** Something casting a shadow moved. */
  dirty: () => void;
  calm: () => boolean;
  /** Whether the viewer can see a card now; when a pool is full, cards that are seen keep their marks. All, if left out. */
  visible?: (card: ReworkCard) => boolean;
  /** Frames are running long (a slow device): lightning draws fewer forks, arcs and sparks. Never, if left out. */
  lowEnd?: () => boolean;
}

export interface Rework {
  /** Dark or freeze: wind-up at `from`, a curved flight to wherever `to` is, then `hit`. */
  fly(kind: "dark" | "freeze", from: THREE.Vector3, to: () => THREE.Vector3, ms: number, hit: () => void): void;
  /** Lightning: a stepped leader, the strike (when `hit` is called), re-strikes, forks. `to` is a point on the target's frame. */
  strike(from: THREE.Vector3, to: () => THREE.Vector3, hit: () => void): void;
  /** What the spell does to a card it reached. `dx, dz` the way it travelled; `at` where on the card (0 to 1, v up). */
  onCard(kind: ReworkKind, card: ReworkCard, dx: number, dz: number, at: { u: number; v: number }, lethal: boolean): void;
  /** A spell that reached a player (a point on the ground far off): a smaller burst, no card. */
  onGround(kind: ReworkKind, at: THREE.Vector3): void;
  /** A card's ice lets go as the card shatters. */
  shatterIce(card: ReworkCard): void;
  /** A landing (reworked dust): a short darkening of the ground along the card's edges. */
  landing(card: ReworkCard, amount: number): void;
  /** Whether a card is held by a spell (frozen): the stage keeps it still. */
  holding(card: ReworkCard): boolean;
  /** The spell working on a card now, if any: what its death should match. */
  on(card: ReworkCard): ReworkKind | null;
  /** A card left the field: whatever a spell was doing to it stops. */
  forget(card: ReworkCard): void;
  /** Something is still moving or fading: the frame loop must keep drawing. */
  busy(): boolean;
  update(dt: number, time: number): void;
  clear(): void;
  dispose(): void;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const LIGHTNING_STROKES: Array<[number, number]> = [[0, 1], [0.085, 0.72], [0.155, 0.52], [0.23, 0.36]];
const LEADER = 0.06;
/** The card's corners as places round its outline (0 to 1 from the bottom left, as perimeter() counts). */
const CORNERS = [0, CW / (2 * (CW + CH)), 0.5, (2 * CW + CH) / (2 * (CW + CH))];

export function createRework(host: ReworkHost): Rework {
  const { scene, particles } = host;
  const S = () => host.settings();
  const across = host.pitch < (50 * Math.PI) / 180;
  const tint = (hex: string) => new THREE.Color(hex);
  const seen = (card: ReworkCard | null) => (card && host.visible ? host.visible(card) : true);

  // ---------------------------------------------------------------------------------------------------------------
  // Ground marks that follow the card's outline: dark's soaked stain with glowing tendrils, frost feathers, the
  // branching scorch lightning leaves from the corners, a landing's short darkening along the edges.
  const DW = CW * 4;
  const DH = CH * 3;
  interface Decal {
    mesh: THREE.Mesh; u: { uKind: { value: number }; uAmount: { value: number }; uGrow: { value: number }; uHeat: { value: number }; uSeed: { value: number }; uReach: { value: number }; uColour: { value: THREE.Color }; uColour2: { value: THREE.Color } }; live: boolean;
    /** The card it lies under, and how much it matters when the pool is full: 0 a landing's, 1 fading, 2 a hit's. */
    owner: ReworkCard | null; weight: number;
  }
  const decals: Decal[] = [];
  const decalShape = new THREE.PlaneGeometry(DW, DH);
  for (let i = 0; i < 14; i += 1) {
    const u = { uKind: { value: 1 }, uAmount: { value: 0 }, uGrow: { value: 0 }, uHeat: { value: 0 }, uSeed: { value: 0 }, uReach: { value: 0.03 }, uColour: { value: new THREE.Color() }, uColour2: { value: new THREE.Color() } };
    const mesh = new THREE.Mesh(decalShape, new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: "varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}",
      fragmentShader: `
        uniform float uKind; uniform float uAmount; uniform float uGrow; uniform float uHeat; uniform float uSeed; uniform float uReach;
        uniform vec3 uColour; uniform vec3 uColour2;
        varying vec2 vUv;
        float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
        float fbm(vec2 p) { return n(p) * 0.5 + n(p * 2.1 + 3.7) * 0.3 + n(p * 4.3 + 9.1) * 0.2; }
        float ridge(vec2 p) { return 1.0 - abs(n(p) * 2.0 - 1.0); }
        void main() {
          vec2 p = (vUv - 0.5) * vec2(${DW.toFixed(5)}, ${DH.toFixed(5)});
          vec2 q = abs(p) - vec2(${(CW / 2 - 0.003).toFixed(5)}, ${(CH / 2 - 0.003).toFixed(5)});
          // Distance from the card's outline: negative under the card, positive outside.
          float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.003;
          float reach = max(0.0005, uReach * uGrow);
          vec3 colour = vec3(0.0);
          vec3 glow = vec3(0.0);
          float a = 0.0;
          if (uKind < 1.5) {
            // Dark: a soaked stain hugging the outline, tendrils of the spell's light reaching out of it.
            float wob = (fbm(p * 60.0 + uSeed) - 0.5) * 0.014;
            float stain = (1.0 - smoothstep(reach * 0.45, reach, sd + wob)) * smoothstep(-0.006, -0.001, sd);
            vec2 w = p * 64.0 + vec2(n(p * 26.0 + uSeed), n(p * 26.0 + uSeed + 5.0)) * 2.2;
            float broken = smoothstep(0.35, 0.7, fbm(p * 45.0 + uSeed * 2.0));
            float tendril = pow(ridge(w + uSeed), 18.0) * broken * (1.0 - smoothstep(reach * 0.3, reach * 1.5, sd)) * step(0.0, sd);
            a = clamp(stain * 0.78 + tendril * 0.3, 0.0, 1.0) * uAmount;
            colour = vec3(0.01, 0.005, 0.016) * a;
            float rim = exp(-pow(sd / 0.0025, 2.0)) * (0.5 + 0.5 * n(p * 140.0 + uSeed));
            glow = mix(uColour, uColour2, 0.25) * (tendril * 0.85 + rim * 0.6) * uHeat * uAmount;
          } else if (uKind < 2.5) {
            // Frost: thick at the outline, then feathers growing outward, broken and uneven.
            // Fern-like: a warped ridge net, thick near the card, patchy further out, reaching unevenly.
            vec2 w = p * 150.0 + vec2(n(p * 40.0 + uSeed), n(p * 40.0 + uSeed + 7.0)) * 3.0;
            float fern = pow(ridge(w + uSeed), 5.0) * 0.7 + pow(ridge(w * 2.2 + uSeed + 3.0), 7.0) * 0.5;
            float patchy = smoothstep(0.3, 0.65, fbm(p * 30.0 + uSeed * 1.7));
            float edge = reach * (0.45 + 0.75 * patchy);
            float body = 1.0 - smoothstep(0.0, reach * 0.22, sd + (n(p * 150.0 + uSeed) - 0.5) * 0.004);
            float fringe = fern * (1.0 - smoothstep(edge * 0.4, edge, sd));
            float m = max(body * 0.75, fringe * 0.85) * smoothstep(-0.006, -0.001, sd);
            float grain = fbm(p * 320.0 + uSeed);
            float fringeGlow = fringe;
            a = m * (0.55 + 0.45 * grain) * uAmount * 0.8;
            colour = vec3(0.72, 0.84, 0.95) * a;
            glow = uColour * fringeGlow * (1.0 - smoothstep(0.0, reach, sd)) * 0.35 * uHeat * uAmount;
          } else if (uKind < 3.5) {
            // Lightning: branching burns from the corners, glowing while hot.
            vec2 c = vec2(${(CW / 2).toFixed(5)}, ${(CH / 2).toFixed(5)});
            float d = min(min(length(p - c), length(p + c)), min(length(p - vec2(c.x, -c.y)), length(p - vec2(-c.x, c.y))));
            vec2 w = p * 120.0 + vec2(n(p * 38.0 + uSeed), n(p * 38.0 + uSeed + 3.0)) * 2.6;
            float lines = pow(ridge(w + uSeed), 13.0) + 0.6 * pow(ridge(w * 1.9 + uSeed + 9.0), 15.0);
            float zone = (1.0 - smoothstep(reach * 0.35, reach, d + (n(p * 50.0 + uSeed) - 0.5) * 0.018)) * smoothstep(-0.004, 0.0, sd);
            float soot = (1.0 - smoothstep(0.0, reach * 0.4, d)) * 0.45;
            float m = clamp((lines * 0.9 + soot) * zone, 0.0, 1.0);
            a = m * uAmount * 0.85;
            colour = vec3(0.012, 0.01, 0.01) * a;
            glow = mix(uColour2, uColour, uHeat) * lines * zone * uHeat * uHeat * 1.1 * uAmount;
          } else {
            // A landing: the ground darkens a little along the card's edges where the air was pushed out.
            float band = (1.0 - smoothstep(0.0, reach, sd + (fbm(p * 90.0 + uSeed) - 0.5) * 0.008)) * smoothstep(-0.004, 0.0, sd);
            a = band * 0.32 * uAmount;
          }
          gl_FragColor = vec4(colour + glow, a);
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    }));
    mesh.rotation.order = "YXZ";
    mesh.visible = false;
    mesh.renderOrder = 3;
    scene.add(mesh);
    decals.push({ mesh, u, live: false, owner: null, weight: 0 });
  }
  /** How much a mark matters: its weight, and a little more when the viewer can see its card. */
  const worth = (weight: number, owner: ReworkCard | null) => weight * 2 + (seen(owner) ? 1 : 0);
  const decalAt = (card: ReworkCard, kind: number, reach: number, a: THREE.Color, b: THREE.Color, weight: number): Decal | null => {
    let d = decals.find((one) => !one.live) ?? null;
    if (!d) {
      // Full (a board full of hits): the new mark takes the place of the one that matters least, if that matters less
      // than it does; otherwise it is skipped.
      let least = worth(weight, card);
      for (const one of decals) {
        const w = worth(one.weight, one.owner);
        if (w < least) { least = w; d = one; }
      }
      if (!d) return null;
      dropDecal(d);
    }
    d.live = true;
    d.owner = card;
    d.weight = weight;
    d.u.uKind.value = kind;
    d.u.uAmount.value = 0;
    d.u.uGrow.value = 0;
    d.u.uHeat.value = 0;
    d.u.uReach.value = reach;
    d.u.uSeed.value = Math.random() * 60;
    d.u.uColour.value.copy(a);
    d.u.uColour2.value.copy(b);
    d.mesh.position.set(card.pos.x, 0.0009, card.pos.z);
    d.mesh.rotation.set(-Math.PI / 2, card.turn, 0);
    d.mesh.scale.setScalar(card.scale);
    d.mesh.visible = true;
    return d;
  };
  const landings: Array<{ decal: Decal; t: number }> = [];
  /** Marks whose card has gone: they cool and fade by themselves. */
  const orphans: Array<{ decal: Decal; amount: number; heat: number; t: number; fade: number; cool: number }> = [];
  const decalOff = (d: Decal | null) => {
    if (!d) return;
    d.live = false;
    d.owner = null;
    d.mesh.visible = false;
  };
  /** A mark taken for another: whoever held it lets go of it. */
  const dropDecal = (d: Decal) => {
    for (let i = landings.length - 1; i >= 0; i -= 1) if (landings[i].decal === d) landings.splice(i, 1);
    for (let i = orphans.length - 1; i >= 0; i -= 1) if (orphans[i].decal === d) orphans.splice(i, 1);
    for (const h of hits) if (h.decal === d) h.decal = null;
    decalOff(d);
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Auras: a low curtain of light standing on the card's outline. From across the field it is what gives the spell
  // height (tongues of dark fire, cold vapour, arcs); from above it is a thin bright rim that follows the card.
  const auraShape = new THREE.BufferGeometry();
  {
    const hw = CW / 2 + 0.0006;
    const hh = CH / 2 + 0.0006;
    const corners: Array<[number, number]> = [[-hw, hh], [hw, hh], [hw, -hh], [-hw, -hh], [-hw, hh]];
    const total = 4 * (hw + hh);
    const pos: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    let run = 0;
    for (let i = 0; i < 4; i += 1) {
      const [x0, z0] = corners[i];
      const [x1, z1] = corners[i + 1];
      const long = Math.hypot(x1 - x0, z1 - z0);
      const base = pos.length / 3;
      pos.push(x0, 0, z0, x1, 0, z1, x1, 1, z1, x0, 1, z0);
      uv.push(run / total, 0, (run + long) / total, 0, (run + long) / total, 1, run / total, 1);
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
      run += long;
    }
    auraShape.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    auraShape.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    auraShape.setIndex(index);
  }
  interface Aura { mesh: THREE.Mesh; u: { uKind: { value: number }; uAmount: { value: number }; uHeight: { value: number }; uTime: { value: number }; uSeed: { value: number }; uColour: { value: THREE.Color }; uColour2: { value: THREE.Color } }; live: boolean }
  const auras: Aura[] = [];
  for (let i = 0; i < 6; i += 1) {
    const u = { uKind: { value: 1 }, uAmount: { value: 0 }, uHeight: { value: 0.02 }, uTime: { value: 0 }, uSeed: { value: 0 }, uColour: { value: new THREE.Color() }, uColour2: { value: new THREE.Color() } };
    const mesh = new THREE.Mesh(auraShape, new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: "uniform float uHeight;\nvarying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  vec3 p = position;\n  p.y *= uHeight;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);\n}",
      fragmentShader: `
        uniform float uKind; uniform float uAmount; uniform float uTime; uniform float uSeed; uniform vec3 uColour; uniform vec3 uColour2;
        varying vec2 vUv;
        float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
        float fbm(vec2 p) { return n(p) * 0.5 + n(p * 2.1 + 3.7) * 0.3 + n(p * 4.3 + 9.1) * 0.2; }
        void main() {
          float y = vUv.y;
          float x = vUv.x * 70.0;
          float a = 0.0;
          vec3 c = uColour;
          if (uKind < 1.5) {
            // Dark: tongues of cold fire licking up from the frame, the second colour at their tips.
            float n1 = fbm(vec2(x * 0.45 + uSeed, y * 1.8 - uTime * 1.7));
            float n2 = n(vec2(x * 1.4 - uSeed, y * 4.0 - uTime * 3.2));
            float body = 1.0 - y;
            float tongue = smoothstep(0.42, 0.78, n1 * 0.85 + n2 * 0.35 + body * 0.5 - 0.3);
            // Rooted at the frame but never a solid band: the base breaks up too.
            float base = 0.55 + 0.45 * n(vec2(x * 0.9 + uSeed * 2.0, uTime * 2.0));
            a = tongue * pow(body, 1.5) * base * 0.85;
            c = mix(uColour, uColour2, smoothstep(0.1, 0.8, y));
          } else if (uKind < 2.5) {
            // Freeze: pale vapour rising slowly off the cold edge.
            float n1 = fbm(vec2(x * 0.3 + uSeed, y * 1.2 - uTime * 0.35));
            a = smoothstep(0.35, 0.8, n1 + (1.0 - y) * 0.4 - 0.15) * pow(1.0 - y, 2.0) * 0.55;
            c = mix(uColour, vec3(1.0), 0.5);
          } else {
            // Lightning: thin arcs jumping along the frame, new ones every other frame.
            float tq = floor(uTime * 30.0);
            float line = n(vec2(x * 0.8 + tq * 7.1, tq * 3.3 + uSeed));
            float at = abs(y - (0.2 + 0.6 * n(vec2(x * 0.35 + tq, uSeed))));
            a = (1.0 - smoothstep(0.0, 0.09, at)) * step(0.42, line) * (1.0 - y * 0.6) * 1.8;
            c = mix(uColour, vec3(1.0), 0.6);
          }
          gl_FragColor = vec4(c * a * uAmount, 1.0);
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }));
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 18;
    scene.add(mesh);
    auras.push({ mesh, u, live: false });
  }
  const auraAt = (card: ReworkCard, kind: number, height: number, a: THREE.Color, b: THREE.Color): Aura | null => {
    let aura = auras.find((one) => !one.live) ?? null;
    if (!aura) {
      // Full: a card the viewer can see takes the aura of one they cannot; otherwise this hit goes without.
      if (!seen(card)) return null;
      const away = hits.find((h) => h.aura && !seen(h.card));
      if (!away) return null;
      aura = away.aura!;
      away.aura = null;
    }
    aura.live = true;
    aura.u.uKind.value = kind;
    aura.u.uAmount.value = 0;
    aura.u.uHeight.value = height;
    aura.u.uSeed.value = Math.random() * 50;
    aura.u.uColour.value.copy(a);
    aura.u.uColour2.value.copy(b);
    aura.mesh.visible = true;
    placeAura(aura, card);
    return aura;
  };
  const placeAura = (aura: Aura, card: ReworkCard) => {
    aura.mesh.position.set(card.pos.x, card.pos.y + CT + card.kick.y, card.pos.z);
    aura.mesh.rotation.set(0, card.turn, 0);
    aura.mesh.scale.set(card.scale, 1, card.scale);
  };
  const auraOff = (aura: Aura | null) => {
    if (!aura) return;
    aura.live = false;
    aura.mesh.visible = false;
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Ice: low crystals grown along the card's outline, tilted outward, lit by the sun like the cards. One instanced mesh.
  const ICE_MAX = 220;
  const iceShape = new THREE.CylinderGeometry(0, 1, 1, 5, 1).toNonIndexed().translate(0, 0.5, 0);
  iceShape.computeVertexNormals();
  const iceMaterial = new THREE.MeshPhysicalMaterial({
    color: "#e2f3ff", roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, transparent: true, opacity: 0.9,
    flatShading: true, emissive: "#3a78a8", emissiveIntensity: 0.6, envMapIntensity: 1.8,
  });
  const ice = new THREE.InstancedMesh(iceShape, iceMaterial, ICE_MAX);
  ice.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  ice.count = 0;
  ice.castShadow = true;
  ice.frustumCulled = false;
  ice.renderOrder = 4;
  scene.add(ice);
  let iceEnv: THREE.Texture | null = null;
  interface Crystal {
    card: ReworkCard; base: THREE.Vector3; dir: THREE.Vector3; twist: number; h: number; r: number; delay: number;
    born: number; thaw: number; burst: number; vx: number; vy: number; vz: number; spin: number; off: THREE.Vector3;
  }
  const crystals: Crystal[] = [];
  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  const qt = new THREE.Quaternion();
  const v4 = new THREE.Vector3();
  const s4 = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);

  /** A point on the card's top face from card coordinates (-0.5 to 0.5, v up the card), and the outward normal there. */
  const onCard = (card: ReworkCard, u: number, v: number, out: THREE.Vector3): THREE.Vector3 => {
    const lx = u * CW * card.scale;
    const lz = -v * CH * card.scale;
    const c = Math.cos(card.turn);
    const s = Math.sin(card.turn);
    return out.set(card.pos.x + lx * c + lz * s, card.pos.y + CT, card.pos.z - lx * s + lz * c);
  };
  const toWorldDir = (card: ReworkCard, nu: number, nv: number, out: THREE.Vector3): THREE.Vector3 => {
    const lx = nu;
    const lz = -nv;
    const c = Math.cos(card.turn);
    const s = Math.sin(card.turn);
    return out.set(lx * c + lz * s, 0, -lx * s + lz * c);
  };
  /** A point on the outline: `t` 0 to 1 once round, from the bottom left; with the outward normal in card space. */
  const perimeter = (t: number): { u: number; v: number; nu: number; nv: number } => {
    const w = CW;
    const hh = CH;
    const total = 2 * (w + hh);
    let d = (((t % 1) + 1) % 1) * total;
    if (d < w) return { u: d / w - 0.5, v: -0.5, nu: 0, nv: -1 };
    d -= w;
    if (d < hh) return { u: 0.5, v: d / hh - 0.5, nu: 1, nv: 0 };
    d -= hh;
    if (d < w) return { u: 0.5 - d / w, v: 0.5, nu: 0, nv: 1 };
    d -= w;
    return { u: -0.5, v: 0.5 - d / hh, nu: -1, nv: 0 };
  };
  const perimeterOf = (u: number, v: number): number => {
    // The outline position nearest a card point, as 0 to 1 once round (the same order as perimeter()).
    const w = CW;
    const hh = CH;
    const total = 2 * (w + hh);
    const du = Math.min(u + 0.5, 0.5 - u) * w;
    const dv = Math.min(v + 0.5, 0.5 - v) * hh;
    if (dv < du) return v < 0 ? ((u + 0.5) * w) / total : (w + hh + (0.5 - u) * w) / total;
    return u > 0 ? (w + (v + 0.5) * hh) / total : (2 * w + hh + (0.5 - v) * hh) / total;
  };

  const growIce = (card: ReworkCard, at: { u: number; v: number }, hold: number, size: number) => {
    const start = perimeterOf(at.u - 0.5, at.v - 0.5);
    const n = Math.round(46 * Math.min(1.4, size));
    const p = new THREE.Vector3();
    const nd = new THREE.Vector3();
    for (let i = 0; i < n && crystals.length < ICE_MAX; i += 1) {
      // Bunched: corners and a few clusters take more.
      let t = Math.random();
      if (Math.random() < 0.3) t = CORNERS[Math.floor(Math.random() * 4)] + rand(-0.025, 0.025);
      const e = perimeter(t);
      const inset = rand(0.0, 0.0035);
      onCard(card, e.u - e.nu * (inset / CW), e.v - e.nv * (inset / CH), p);
      toWorldDir(card, e.nu, e.nv, nd);
      // Tilted outward 20 to 50 degrees, now and then leaning along the edge.
      const lean = (across ? rand(12, 38) : rand(20, 52)) * (Math.PI / 180);
      const sideways = rand(-0.5, 0.5);
      const along = new THREE.Vector3(-nd.z, 0, nd.x).multiplyScalar(sideways);
      const dir = new THREE.Vector3().copy(nd).add(along).normalize().multiplyScalar(Math.sin(lean));
      dir.y = Math.cos(lean);
      dir.normalize();
      const round = Math.abs(((t - start + 1.5) % 1) - 0.5) * 2;
      const big = Math.random() < 0.18 ? 1.6 : 1;
      const h = rand(0.006, 0.014) * (across ? 1.35 : 1) * big * size * card.scale;
      crystals.push({
        card, base: p.clone(), dir, twist: Math.random() * Math.PI * 2, h, r: h * rand(0.17, 0.27), delay: round * 0.2 + rand(0, 0.05),
        born: 0, thaw: hold, burst: -1, vx: 0, vy: 0, vz: 0, spin: rand(-14, 14), off: new THREE.Vector3(),
      });
    }
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Lightning strips: a jagged ribbon that faces the camera, white at its core, the bolt's colour around it.
  const POINTS = 33;
  interface Strip { mesh: THREE.Mesh; at: THREE.BufferAttribute; u: { uColor: { value: THREE.Color }; uAlpha: { value: number } }; busy: boolean; path: THREE.Vector3[]; n: number }
  const strips: Strip[] = [];
  const stripIndex: number[] = [];
  for (let i = 0; i < POINTS - 1; i += 1) {
    const a = i * 2;
    stripIndex.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const stripUv = new Float32Array(POINTS * 4);
  for (let i = 0; i < POINTS; i += 1) {
    stripUv[i * 4] = i / (POINTS - 1); stripUv[i * 4 + 1] = 0;
    stripUv[i * 4 + 2] = i / (POINTS - 1); stripUv[i * 4 + 3] = 1;
  }
  for (let i = 0; i < 12; i += 1) {
    const geometry = new THREE.BufferGeometry();
    const at = new THREE.BufferAttribute(new Float32Array(POINTS * 6), 3);
    at.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", at);
    geometry.setAttribute("uv", new THREE.BufferAttribute(stripUv, 2));
    geometry.setIndex(stripIndex);
    const u = { uColor: { value: tint(BOLT) }, uAlpha: { value: 1 } };
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: "varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);\n}",
      fragmentShader: `
        uniform vec3 uColor; uniform float uAlpha;
        varying vec2 vUv;
        void main() {
          float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
          float core = pow(across, 9.0);
          float glow = pow(across, 2.2);
          gl_FragColor = vec4((uColor * glow * 0.85 + vec3(1.0) * core * 1.6) * uAlpha, 1.0);
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }));
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 21;
    scene.add(mesh);
    strips.push({ mesh, at, u, busy: false, path: Array.from({ length: POINTS }, () => new THREE.Vector3()), n: POINTS });
  }
  const takeStrip = (): Strip | null => {
    const free = strips.find((one) => !one.busy) ?? null;
    if (free) free.busy = true;
    return free;
  };
  const freeStrip = (strip: Strip | null) => {
    if (!strip) return;
    strip.busy = false;
    strip.mesh.visible = false;
  };
  const eye = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const sideV = new THREE.Vector3();
  const toEye = new THREE.Vector3();
  /** Writes a strip along its path, `count` points of it, the width shaped by `shape(k)`. */
  const layStrip = (strip: Strip, count: number, width: number, shape: (k: number) => number) => {
    host.camera.getWorldPosition(eye);
    const n = Math.max(2, Math.min(strip.n, count));
    for (let i = 0; i < POINTS; i += 1) {
      const j = Math.min(i, n - 1);
      const p = strip.path[j];
      const a = strip.path[Math.max(0, j - 1)];
      const b = strip.path[Math.min(n - 1, j + 1)];
      tan.subVectors(b, a);
      toEye.subVectors(eye, p);
      sideV.crossVectors(tan, toEye).normalize().multiplyScalar((width * shape(j / Math.max(1, strip.n - 1))) / 2);
      if (i >= n) sideV.set(0, 0, 0);
      strip.at.setXYZ(i * 2, p.x - sideV.x, p.y - sideV.y, p.z - sideV.z);
      strip.at.setXYZ(i * 2 + 1, p.x + sideV.x, p.y + sideV.y, p.z + sideV.z);
    }
    strip.at.needsUpdate = true;
    strip.mesh.visible = true;
  };
  /** A jagged path from a to b by midpoint displacement, bowed up by `arc` at its middle. */
  // Scratch for the bolts, so a strike allocates nothing per stroke.
  const jagSide = new THREE.Vector3();
  const forkDir = new THREE.Vector3();
  const forkTip = new THREE.Vector3();
  const jag = (out: THREE.Vector3[], n: number, a: THREE.Vector3, b: THREE.Vector3, rough: number, arc: number) => {
    out[0].copy(a);
    out[n - 1].copy(b);
    const long = a.distanceTo(b);
    const side = jagSide.set(-(b.z - a.z), 0, b.x - a.x).normalize();
    let step = n - 1;
    let amount = rough * long;
    while (step > 1) {
      const half = step / 2;
      for (let i = 0; i + step < n; i += step) {
        const m = out[i + half];
        m.lerpVectors(out[i], out[i + step], 0.5);
        m.addScaledVector(side, (Math.random() - 0.5) * amount);
        m.y += (Math.random() - 0.5) * amount * 0.5;
      }
      step = half;
      amount *= 0.55;
    }
    for (let i = 1; i < n - 1; i += 1) {
      const k = i / (n - 1);
      out[i].y = Math.max(0.004, out[i].y + arc * 4 * k * (1 - k));
    }
  };

  const WAYS = [-1, 1];
  const WAYS_LOW = [1];
  interface Bolt {
    from: THREE.Vector3; to: () => THREE.Vector3; t: number; hit: (() => void) | null; main: Strip | null; forks: Array<{ strip: Strip; at: number; n: number }>;
    stroke: number; built: number; arc: number;
  }
  const bolts: Bolt[] = [];
  const buildBolt = (bolt: Bolt, strokes: number) => {
    const end = bolt.to();
    if (!bolt.main) bolt.main = takeStrip();
    if (bolt.main) bolt.main.u.uColor.value.copy(boltC);
    for (const fork of bolt.forks) freeStrip(fork.strip);
    bolt.forks.length = 0;
    if (!bolt.main) return;
    jag(bolt.main.path, POINTS, bolt.from, end, 0.16, bolt.arc);
    bolt.main.n = POINTS;
    const count = host.lowEnd?.() ? Math.min(1, strokes) : strokes;
    for (let i = 0; i < count; i += 1) {
      const strip = takeStrip();
      if (!strip) break;
      const at = Math.floor(rand(0.3, 0.8) * (POINTS - 1));
      const from = bolt.main.path[at];
      const ahead = bolt.main.path[Math.min(POINTS - 1, at + 4)];
      const dir = forkDir.subVectors(ahead, from);
      const turn = rand(0.45, 0.9) * (Math.random() < 0.5 ? -1 : 1);
      dir.applyAxisAngle(UP, turn);
      dir.y -= rand(0, 0.5) * dir.length();
      const long = from.distanceTo(end) * rand(0.18, 0.4);
      const tip = forkTip.copy(from).addScaledVector(dir.normalize(), long);
      tip.y = Math.max(0.003, tip.y);
      // Midpoint displacement needs a power of two plus one points.
      const n = 17;
      jag(strip.path, n, from, tip, 0.22, 0);
      strip.n = n;
      bolt.forks.push({ strip, at, n });
    }
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Flights.
  interface Flight {
    kind: "dark" | "freeze"; from: THREE.Vector3; to: () => THREE.Vector3; t: number; wind: number; d: number; hit: () => void;
    side: number; bend: number; lift: number; phase: number; last: THREE.Vector3; started: boolean; owed: number; c1: THREE.Color; c2: THREE.Color;
    /** The head's hot core: white toward the second colour. */
    c3: THREE.Color;
  }
  const flights: Flight[] = [];
  const head = new THREE.Vector3();
  const ctrl = new THREE.Vector3();
  const flatDir = new THREE.Vector3();
  const sideDir = new THREE.Vector3();

  const darkColours = (): [THREE.Color, THREE.Color] => {
    const [a, b] = darkPair(S().darkColour);
    return [tint(a), tint(b)];
  };
  const dim = tint("#0b0613");
  const white = tint("#ffffff");
  const frost = tint(FROST);
  const frostPale = tint("#e8f6ff");
  const boltC = tint(BOLT);
  const boltHot = tint(BOLT_HOT);

  /** The head of a flight at `e` (0 to 1) of the path, with its wobble. */
  const pathAt = (f: Flight, e: number, time: number, out: THREE.Vector3) => {
    const b = f.to();
    flatDir.set(b.x - f.from.x, 0, b.z - f.from.z);
    const long = flatDir.length() || 1;
    flatDir.divideScalar(long);
    sideDir.set(-flatDir.z, 0, flatDir.x);
    ctrl.lerpVectors(f.from, b, 0.5).addScaledVector(sideDir, f.side * f.bend * long);
    ctrl.y += f.lift * long;
    const k = 1 - e;
    out.set(0, 0, 0).addScaledVector(f.from, k * k).addScaledVector(ctrl, 2 * k * e).addScaledVector(b, e * e);
    const wobble = Math.sin(time * Math.PI * 2 * 2.6 + f.phase) * long * 0.016 * hump(e);
    out.addScaledVector(sideDir, wobble);
    out.y += Math.cos(time * Math.PI * 2 * 2.6 + f.phase) * long * 0.008 * hump(e);
    return out;
  };

  const emitHead = (f: Flight, at: THREE.Vector3, power: number) => {
    if (f.kind === "dark") {
      particles.emit({ x: at.x, y: at.y, z: at.z, life: 0.05, size: 0.017 * power, grow: 0.004, color: f.c1, alpha: 0.45, add: 1, lit: 0 });
      particles.emit({ x: at.x, y: at.y, z: at.z, life: 0.04, size: 0.0065 * power, color: f.c3, add: 1, lit: 0 });
    } else {
      particles.emit({ x: at.x, y: at.y, z: at.z, life: 0.05, size: 0.015 * power, grow: 0.003, color: frost, alpha: 0.45, add: 1, lit: 0 });
      particles.emit({ x: at.x, y: at.y, z: at.z, life: 0.04, size: 0.0055 * power, color: white, add: 1, lit: 0 });
    }
  };
  /** What a flight leaves along its path: it stays and fades after the hit. */
  const emitTrail = (f: Flight, at: THREE.Vector3, time: number) => {
    if (f.kind === "dark") {
      particles.emit({ x: at.x, y: at.y, z: at.z, life: 0.16, size: 0.007, grow: 0.004, color: f.c1, alpha: 0.18, add: 1, lit: 0, fadeOut: 0.9 });
      const a = time * 22 + f.phase;
      const r = 0.006;
      particles.emit({
        x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r * 0.7, z: at.z + Math.sin(a) * r, vx: rand(-0.01, 0.01), vy: rand(0.004, 0.02), vz: rand(-0.01, 0.01),
        life: rand(0.35, 0.7), size: rand(0.0022, 0.0042), grow: 0.001, color: Math.random() < 0.6 ? f.c1 : f.c2, to: f.c2, add: 1, lit: 0, flicker: 0.5, drag: 1.5, fadeOut: 0.6,
      });
      if (Math.random() < 0.45) {
        particles.emit({
          x: at.x, y: at.y, z: at.z, vx: host.wind.x * 0.01, vy: 0.008, vz: host.wind.z * 0.01, drag: 1.2,
          life: rand(0.5, 0.8), size: 0.008, grow: 0.022, color: dim, alpha: rand(0.28, 0.4), add: 0, lit: 0.3,
          clip: "wispy", from: Math.floor(Math.random() * clipFrames("wispy")), turn: Math.random() * 6.3, spin: rand(-1, 1), fadeIn: 0.06, fadeOut: 0.7,
        });
      }
    } else {
      particles.emit({ x: at.x, y: at.y, z: at.z, life: 0.14, size: 0.006, grow: 0.003, color: frost, alpha: 0.16, add: 1, lit: 0, fadeOut: 0.9 });
      particles.emit({
        x: at.x + rand(-0.002, 0.002), y: at.y, z: at.z + rand(-0.002, 0.002), vx: rand(-0.006, 0.006), vy: rand(-0.01, 0.004), vz: rand(-0.006, 0.006), gravity: 0.03, drag: 1,
        life: rand(0.5, 1.0), size: rand(0.0013, 0.0026), color: frostPale, add: 1, lit: 0, flicker: 0.7, fadeOut: 0.6,
      });
      if (Math.random() < 0.4) {
        particles.emit({
          x: at.x, y: at.y, z: at.z, vx: host.wind.x * 0.006, vy: -0.004, vz: host.wind.z * 0.006, drag: 1.5,
          life: rand(0.45, 0.75), size: 0.007, grow: 0.018, color: frostPale, alpha: rand(0.16, 0.24), add: 0, lit: 0.7,
          clip: "wispy", from: Math.floor(Math.random() * clipFrames("wispy")), turn: Math.random() * 6.3, fadeIn: 0.05, fadeOut: 0.7,
        });
      }
    }
  };

  // ---------------------------------------------------------------------------------------------------------------
  // What a spell does to a card, on one clock.
  interface Hit {
    kind: ReworkKind; card: ReworkCard; t: number; dx: number; dz: number; at: { u: number; v: number }; lethal: boolean;
    decal: Decal | null; c1: THREE.Color; c2: THREE.Color; size: number; creep: number; hold: number; owed: number; owedWisp: number; stroke: number;
    aura: Aura | null;
    /** Lightning: arcs crawling along the card's outline, one pair per stroke. */
    arcs: Array<{ strip: Strip; age: number; power: number }>;
    /** Started under reduced motion. */
    calm: boolean;
  }
  const hits: Hit[] = [];
  interface React_ { card: ReworkCard; kind: ReworkKind; t: number; dx: number; dz: number; amp: number; hold: number }
  const reacts: React_[] = [];
  const spot = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  const react = (card: ReworkCard, kind: ReworkKind, dx: number, dz: number, hold: number) => {
    const amp = S().recoil;
    if (amp <= 0 || host.calm()) return;
    for (let i = reacts.length - 1; i >= 0; i -= 1) if (reacts[i].card === card) reacts.splice(i, 1);
    reacts.push({ card, kind, t: 0, dx, dz, amp, hold });
  };

  const edgePoint = (card: ReworkCard, out: THREE.Vector3, normal: THREE.Vector3, bias?: { u: number; v: number }, outward = 0) => {
    let t = Math.random();
    if (bias && Math.random() < 0.6) t = perimeterOf(bias.u - 0.5, bias.v - 0.5) + rand(-0.12, 0.12);
    const e = perimeter(t);
    onCard(card, e.u + e.nu * (outward / CW), e.v + e.nv * (outward / CH), out);
    toWorldDir(card, e.nu, e.nv, normal);
  };

  const onCardHit = (kind: ReworkKind, card: ReworkCard, dx: number, dz: number, at: { u: number; v: number }, lethal: boolean) => {
    const r = S();
    const size = r.impact;
    // Reduced motion: the face takes the spell quickly and lets it go in a short fade; nothing stands, grows or flickers.
    const calm = host.calm();
    const creep = calm ? 4 : Math.max(0.2, r.creep);
    let c1 = frost;
    let c2 = frostPale;
    if (kind === "dark") [c1, c2] = darkColours();
    if (kind === "lightning") { c1 = boltC; c2 = boltHot; }
    // The face.
    const f = card.spell;
    f.uSpell.value.set(kind === "dark" ? 1 : kind === "freeze" ? 2 : 3, 0, 0, Math.random() * 40);
    f.uSpellColour.value.copy(c1);
    f.uSpellColour2.value.copy(kind === "dark" ? c2 : c1);
    f.uSpellFrom.value.set(at.u, at.v, 0);
    for (let i = hits.length - 1; i >= 0; i -= 1) if (hits[i].card === card) { decalOff(hits[i].decal); auraOff(hits[i].aura); for (const arc of hits[i].arcs) freeStrip(arc.strip); hits.splice(i, 1); }
    // The ground.
    const decal = kind === "dark" ? decalAt(card, 1, 0.024 * size, c1, c2, 2)
      : kind === "freeze" ? decalAt(card, 2, 0.026 * size, c1, c2, 2)
        : decalAt(card, 3, 0.032 * size, c1, tint("#ff8a3a"), 2);
    const hold = (kind === "freeze" ? (lethal ? 0.55 : 2.4) : kind === "dark" ? (lethal ? 0.9 : 1.1) : 0.4) * (calm ? 0.5 : 1);
    const aura = calm ? null : kind === "dark" ? auraAt(card, 1, 0.022 * size, c1, c2) : kind === "freeze" ? auraAt(card, 2, 0.014 * size, c1, c2) : auraAt(card, 3, 0.012 * size, c1, c1);
    hits.push({ kind, card, t: 0, dx, dz, at, lethal, decal, c1, c2, size, creep, hold, owed: 0, owedWisp: 0, stroke: -1, aura, arcs: [], calm });
    react(card, kind, dx, dz, hold);
    if (calm) return;
    // The moment of the hit.
    onCard(card, at.u - 0.5, at.v - 0.5, spot);
    if (kind === "dark") host.lamp(card.pos.x, card.pos.y + 0.02, card.pos.z, `#${c1.getHexString()}`, 0.42);
    if (kind === "freeze") {
      host.lamp(card.pos.x, card.pos.y + 0.015, card.pos.z, FROST, 0.3);
      if (r.ice) growIce(card, at, hold, size);
      // A brief cold breath low along the outline, rolling out.
      const share = shareOf();
      for (let i = 0; i < Math.round(10 * size * share); i += 1) {
        edgePoint(card, spot, nrm, at, 0.002);
        const speed = rand(0.02, 0.05) * size;
        particles.emit({
          x: spot.x, y: spot.y + 0.001, z: spot.z, vx: nrm.x * speed, vy: 0.002, vz: nrm.z * speed, drag: 3,
          life: rand(0.7, 1.1), size: 0.01 * size, grow: 0.03 * size, color: frostPale, alpha: rand(0.2, 0.3), add: 0, lit: 0.8,
          clip: "wispy", from: Math.floor(Math.random() * clipFrames("wispy")), turn: Math.random() * 6.3, spin: rand(-0.6, 0.6), flat: 0.6, fadeIn: 0.05, fadeOut: 0.7,
        });
      }
      // Splinters off the strike point.
      onCard(card, at.u - 0.5, at.v - 0.5, spot);
      for (let i = 0; i < Math.round(10 * share); i += 1) {
        const a = Math.random() * Math.PI * 2;
        const speed = rand(0.08, 0.22);
        particles.emit({ x: spot.x, y: spot.y + 0.002, z: spot.z, vx: Math.cos(a) * speed, vy: rand(0.04, 0.14), vz: Math.sin(a) * speed, life: rand(0.18, 0.35), size: 0.0026, color: frostPale, add: 1, lit: 0, sheet: "spark", stretch: 14, drag: 4, gravity: 0.7 });
      }
    }
  };

  /** A card that has gone leaves its mark to cool and fade by itself. Dark's fades fast: its glow must not outlive the card. */
  const decalLetGo = (h: { decal: Decal | null; kind?: ReworkKind }) => {
    if (h.decal) {
      const d = h.decal;
      const kind = d.u.uKind.value;
      d.weight = 1;
      orphans.push({ decal: d, amount: d.u.uAmount.value, heat: d.u.uHeat.value, t: 0, fade: kind < 1.5 ? 1.2 : kind < 2.5 ? 1.3 : 2.2, cool: kind < 1.5 ? 0.25 : 0.4 });
    }
    h.decal = null;
  };
  /** When many hits run at once each sheds fewer particles, so the pool's cap is shared out rather than spent by the first. */
  const shareOf = () => Math.min(1, 4 / Math.max(1, hits.length));
  const updateHits = (dt: number, time: number) => {
    for (let i = hits.length - 1; i >= 0; i -= 1) {
      const h = hits[i];
      h.t += dt;
      const t = h.t;
      const f = h.card.spell;
      // Reduced motion: no flicker or pulse (the clock the face reads stands still), no motes, no lamp.
      const calm = h.calm || host.calm();
      f.uSpellFrom.value.z = calm ? 0 : time;
      const share = shareOf();
      if (h.aura) { placeAura(h.aura, h.card); h.aura.u.uTime.value = time; }
      if (h.kind === "dark") {
        // Creeps in from the frame behind a glowing front; holds; lets go (unless the card is dying of it).
        const creepT = 0.7 / h.creep;
        const reach = h.lethal ? 0.95 : 0.62;
        f.uSpell.value.y = reach * outCubic(clamp01(t / creepT));
        const fade = clamp01((t - creepT - h.hold) / (h.lethal ? 0.8 : 1.5));
        f.uSpell.value.z = clamp01(t / 0.08) * (1 - fade * fade * (3 - 2 * fade));
        if (h.decal) {
          h.decal.u.uGrow.value = outQuad(clamp01(t / 0.5));
          h.decal.u.uAmount.value = clamp01(t / 0.15) * (1 - (calm ? clamp01((t - 1) / 1) : clamp01((t - 1.6) / 2.2)));
          // A killing hit's glow cools sooner: the card is ash by about 1.4 s and its light must not outlive it.
          h.decal.u.uHeat.value = (h.lethal ? Math.exp(-Math.max(0, t - 0.3) / 0.5) : Math.exp(-Math.max(0, t - 0.4) / 0.9)) * (calm ? 0.85 : 0.75 + 0.25 * Math.sin(time * 6));
        }
        if (h.aura) h.aura.u.uAmount.value = f.uSpell.value.z * (0.3 + 0.5 * outQuad(clamp01(t / creepT)));
        const lampFor = h.lethal ? creepT : creepT + h.hold;
        if (!calm && t < lampFor) host.lamp(h.card.pos.x, h.card.pos.y + 0.018, h.card.pos.z, `#${h.c1.getHexString()}`, 0.2 * (1 - clamp01((t - creepT) / (h.hold + 0.001))) + 0.06);
        // From the edges: dark wisps seep up and lean inward; motes of the spell's light spiral in and rise.
        const going = t < creepT + h.hold * 0.8 && !calm ? share : 0;
        h.owed += dt * 120 * h.size * going * (0.4 + 0.6 * hump(clamp01(t / (creepT + h.hold))));
        while (h.owed >= 1) {
          h.owed -= 1;
          edgePoint(h.card, spot, nrm, h.at, rand(0.0, 0.004));
          const tx = -nrm.z;
          const tz = nrm.x;
          const inward = rand(0.02, 0.05);
          const swirl = rand(0.03, 0.06);
          particles.emit({
            x: spot.x, y: spot.y + 0.001, z: spot.z, vx: -nrm.x * inward + tx * swirl, vy: host.rise.y * rand(0.06, 0.16), vz: -nrm.z * inward + tz * swirl + host.rise.z * 0.05,
            drag: 1.4, gravity: -0.02, life: rand(0.5, 0.95), size: rand(0.0022, 0.0042), grow: 0.0008, color: Math.random() < 0.55 ? h.c1 : h.c2, to: h.c2, add: 1, lit: 0, flicker: 0.45, fadeIn: 0.05, fadeOut: 0.55,
          });
        }
        h.owedWisp += dt * 26 * h.size * going;
        while (h.owedWisp >= 1) {
          h.owedWisp -= 1;
          edgePoint(h.card, spot, nrm, undefined, rand(0.001, 0.004));
          const rise = rand(0.012, 0.03);
          particles.emit({
            x: spot.x, y: spot.y + 0.002, z: spot.z, vx: -nrm.x * 0.012 + host.wind.x * 0.005, vy: host.rise.y * rise, vz: -nrm.z * 0.012 + host.rise.z * rise, drag: 1,
            life: rand(0.8, 1.2), size: rand(0.008, 0.012), grow: rand(0.02, 0.032), color: dim, to: dim, alpha: rand(0.32, 0.45), add: 0, lit: 0.25,
            clip: "wispy", from: Math.floor(Math.random() * clipFrames("wispy")), flip: Math.random() < 0.5, turn: Math.random() * 6.3, spin: rand(-0.7, 0.7), fadeIn: 0.12, fadeOut: 0.65,
          });
          // Some of it carries the light with it.
          if (Math.random() < 0.5) {
            particles.emit({
              x: spot.x, y: spot.y + 0.002, z: spot.z, vx: -nrm.x * 0.01, vy: host.rise.y * rise * 0.8, vz: -nrm.z * 0.01 + host.rise.z * rise * 0.8, drag: 1,
              life: rand(0.6, 1.0), size: rand(0.006, 0.01), grow: 0.012, color: h.c1, alpha: rand(0.18, 0.28), add: 1, lit: 0,
              clip: "wispy", from: Math.floor(Math.random() * clipFrames("wispy")), turn: Math.random() * 6.3, fadeIn: 0.1, fadeOut: 0.7,
            });
          }
        }
        if (fade >= 1 && t > (calm ? 2.05 : 3.9)) { f.uSpell.value.set(0, 0, 0, f.uSpell.value.w); decalOff(h.decal); auraOff(h.aura); hits.splice(i, 1); }
        else if (fade >= 1) { auraOff(h.aura); h.aura = null; }
      } else if (h.kind === "freeze") {
        // Frost grows in from the frame, holds while the card is frozen, then thaws back out.
        const growT = 0.55 / h.creep;
        const thaw = clamp01((t - growT - h.hold) / 0.8);
        f.uSpell.value.y = (h.lethal ? 0.55 : 0.3) * outQuad(clamp01(t / growT)) * (1 - thaw * 0.6);
        f.uSpell.value.z = clamp01(t / 0.06) * (1 - thaw);
        if (h.decal) {
          h.decal.u.uGrow.value = outCubic(clamp01(t / 0.5));
          h.decal.u.uAmount.value = clamp01(t / 0.1) * (1 - thaw);
          h.decal.u.uHeat.value = 1 - clamp01(t / 0.8);
        }
        if (h.aura) h.aura.u.uAmount.value = clamp01(t / 0.3) * (1 - thaw) * 0.9;
        // Glints and fine motes hang about the card while it holds.
        if (!calm && t < growT + h.hold) {
          h.owed += dt * 22 * h.size * share;
          while (h.owed >= 1) {
            h.owed -= 1;
            edgePoint(h.card, spot, nrm, undefined, rand(-0.002, 0.008));
            particles.emit({
              x: spot.x, y: spot.y + rand(0.001, 0.008), z: spot.z, vx: rand(-0.004, 0.004) + nrm.x * 0.004, vy: rand(-0.002, 0.006), vz: rand(-0.004, 0.004) + nrm.z * 0.004, drag: 2,
              life: rand(0.6, 1.2), size: rand(0.0012, 0.0024), color: frostPale, add: 1, lit: 0, flicker: 0.8, fadeIn: 0.1, fadeOut: 0.5,
            });
          }
        }
        if (thaw >= 1) { f.uSpell.value.set(0, 0, 0, f.uSpell.value.w); decalOff(h.decal); auraOff(h.aura); hits.splice(i, 1); }
      } else {
        // Lightning: the frame crackles with each stroke; sparks jump off the edges; the corners scorch.
        // Reduced motion: one soft glow on the frame that fades, no strokes.
        let z = calm ? 0.8 * (1 - clamp01(t / 0.5)) : 0;
        for (let s = 0; s < LIGHTNING_STROKES.length && !calm; s += 1) {
          const [at, power] = LIGHTNING_STROKES[s];
          if (t >= at) z = Math.max(z, power * Math.exp(-(t - at) / 0.05));
          if (t >= at && s > h.stroke) {
            h.stroke = s;
            if (!calm) {
              // Arcs run from the strike point both ways round the card's edge, a hair above it.
              const start = perimeterOf(h.at.u - 0.5, h.at.v - 0.5);
              const low = host.lowEnd?.() ?? false;
              for (const way of low ? WAYS_LOW : WAYS) {
                const strip = takeStrip();
                if (!strip) break;
                const span = rand(0.1, 0.28) * (0.5 + 0.5 * power);
                for (let k = 0; k < 17; k += 1) {
                  const e = perimeter(start + way * span * (k / 16));
                  const off = rand(-0.0006, 0.0016);
                  onCard(h.card, e.u + (e.nu * off) / CW, e.v + (e.nv * off) / CH, strip.path[k]);
                  strip.path[k].y += rand(0.0004, 0.0035) * (k === 0 ? 0 : 1);
                }
                strip.n = 17;
                strip.u.uColor.value.copy(boltC);
                h.arcs.push({ strip, age: 0, power });
              }
              onCard(h.card, h.at.u - 0.5, h.at.v - 0.5, spot);
              particles.emit({ x: spot.x, y: spot.y + 0.002, z: spot.z, life: 0.08, size: 0.024 * power * h.size, grow: 0.01, color: white, alpha: 0.9, add: 1, lit: 0 });
              particles.emit({ x: spot.x, y: spot.y + 0.002, z: spot.z, life: 0.14, size: 0.045 * power * h.size, grow: 0.01, color: boltC, alpha: 0.35, add: 1, lit: 0 });
              for (let k = 0; k < Math.round(18 * power * h.size * share * (low ? 0.5 : 1)); k += 1) {
                edgePoint(h.card, spot, nrm, h.at, 0.001);
                const speed = rand(0.12, 0.36);
                particles.emit({
                  x: spot.x, y: spot.y + 0.001, z: spot.z, vx: nrm.x * speed + rand(-0.06, 0.06), vy: rand(0.06, 0.22), vz: nrm.z * speed + rand(-0.06, 0.06),
                  life: rand(0.12, 0.32), size: 0.0024, color: Math.random() < 0.6 ? white : boltC, to: boltHot, add: 1, lit: 0, sheet: "spark", stretch: 18, drag: 3.5, gravity: 0.9,
                });
              }
            }
          }
        }
        f.uSpell.value.y = 1;
        f.uSpell.value.z = Math.min(1, z * 1.1) + (calm ? 0 : 0.12 * (1 - clamp01((t - 0.25) / 0.3)));
        if (h.aura) h.aura.u.uAmount.value = Math.min(1.4, z * 1.6);
        for (let k = h.arcs.length - 1; k >= 0; k -= 1) {
          const arc = h.arcs[k];
          arc.age += dt;
          arc.strip.u.uAlpha.value = arc.power * Math.exp(-arc.age / 0.045) * (0.7 + 0.3 * Math.random());
          layStrip(arc.strip, 17, 0.0032, (kk) => 1 - kk * 0.75);
          if (arc.age > 0.12) { freeStrip(arc.strip); h.arcs.splice(k, 1); }
        }
        if (h.aura && t > 0.5) { auraOff(h.aura); h.aura = null; }
        if (h.decal) {
          h.decal.u.uGrow.value = outQuad(clamp01(t / 0.12));
          h.decal.u.uAmount.value = clamp01(t / 0.05) * (1 - (calm ? clamp01((t - 0.6) / 0.95) : clamp01((t - 1.4) / 2.0)));
          h.decal.u.uHeat.value = Math.exp(-t / 0.45);
        }
        if (t > (calm ? 1.6 : 3.5)) { f.uSpell.value.set(0, 0, 0, f.uSpell.value.w); decalOff(h.decal); auraOff(h.aura); hits.splice(i, 1); }
      }
    }
  };

  const updateReacts = (dt: number) => {
    for (let i = reacts.length - 1; i >= 0; i -= 1) {
      const r = reacts[i];
      r.t += dt;
      const t = r.t;
      const L = (CW + CH) * 0.25 * r.card.scale;
      let theta = 0;
      let y = 0;
      let jx = 0;
      let jz = 0;
      let end = 0.6;
      if (r.kind === "lightning") {
        // Three frames of jitter, then the recoil.
        if (t < 0.05) { jx = rand(-1, 1) * 0.03; jz = rand(-1, 1) * 0.03; y = rand(0, 0.0007); }
        const k = t - 0.03;
        theta = k < 0 ? 0 : k < 0.04 ? outQuad(k / 0.04) : Math.exp(-(k - 0.04) / 0.09) * Math.cos(((k - 0.04) * Math.PI * 2) / 0.3);
        theta *= 0.075;
        end = 0.6;
      } else if (r.kind === "freeze") {
        // Knocked, a short shiver, then held stiff where it is.
        const recoil = t < 0.04 ? outQuad(t / 0.04) : Math.exp(-(t - 0.04) / 0.05);
        const shiver = Math.sin(t * Math.PI * 2 * 31) * Math.exp(-t / 0.11) * 0.25;
        theta = 0.055 * Math.max(-0.3, recoil + shiver);
        end = 0.5;
      } else {
        // Dark: a slow recoil, then the card sags into the ground a hair and slowly comes back.
        theta = 0.04 * (t < 0.12 ? outQuad(t / 0.12) : Math.exp(-(t - 0.12) / 0.28));
        y = -0.0009 * hump(clamp01(t / 1.6));
        end = 1.6;
      }
      theta *= r.amp;
      r.card.kick.x = theta * r.dz + jx * r.amp;
      r.card.kick.z = -theta * r.dx + jz * r.amp;
      r.card.kick.y = Math.abs(theta) * L + y * r.amp;
      if (t >= end) {
        r.card.kick.x = 0; r.card.kick.z = 0; r.card.kick.y = 0;
        reacts.splice(i, 1);
      }
    }
  };

  const updateIce = (dt: number) => {
    const env = host.env();
    if (env !== iceEnv) {
      iceEnv = env;
      iceMaterial.envMap = env;
      iceMaterial.needsUpdate = true;
    }
    let n = 0;
    for (let i = crystals.length - 1; i >= 0; i -= 1) {
      const c = crystals[i];
      c.born += dt;
      let grow = outBack(clamp01((c.born - c.delay) / 0.22), 1.4);
      let sink = 0;
      if (c.burst >= 0) {
        c.burst += dt;
        c.vy -= 3.2 * dt;
        c.off.x += c.vx * dt; c.off.y += c.vy * dt; c.off.z += c.vz * dt;
        c.twist += c.spin * dt;
        grow *= 1 - inQuad(clamp01(c.burst / 0.55));
        if (c.burst > 0.55) { crystals.splice(i, 1); continue; }
      } else if (c.born > c.delay + 0.22 + c.thaw) {
        // Thaw: the crystals soften and sink back into the frost.
        const k = clamp01((c.born - c.delay - 0.22 - c.thaw) / 0.7);
        grow *= 1 - inQuad(k);
        sink = k * c.h * 0.3;
        if (k >= 1) { crystals.splice(i, 1); continue; }
      }
      if (grow <= 0.001) continue;
      qt.setFromAxisAngle(UP, c.twist);
      q4.setFromUnitVectors(UP, c.dir).multiply(qt);
      v4.copy(c.base).add(c.off);
      v4.y -= sink;
      s4.set(c.r * Math.min(1, grow + 0.2), c.h * grow, c.r * Math.min(1, grow + 0.2));
      m4.compose(v4, q4, s4);
      ice.setMatrixAt(n, m4);
      n += 1;
    }
    if (n !== ice.count || n > 0) {
      ice.count = n;
      ice.instanceMatrix.needsUpdate = true;
      host.dirty();
    }
  };

  const updateFlights = (dt: number, time: number) => {
    for (let i = flights.length - 1; i >= 0; i -= 1) {
      const f = flights[i];
      f.t += dt;
      if (f.t < f.wind) {
        // Wind-up: the light gathers at the caster before it leaves.
        const k = f.t / f.wind;
        for (let j = 0; j < 2; j += 1) {
          const a = Math.random() * Math.PI * 2;
          const r = 0.03;
          particles.emit({
            x: f.from.x + Math.cos(a) * r, y: f.from.y + rand(-0.006, 0.01), z: f.from.z + Math.sin(a) * r, vx: -Math.cos(a) * r / f.wind, vy: 0, vz: -Math.sin(a) * r / f.wind,
            life: f.wind * (1 - k) + 0.02, size: 0.0028, color: f.c1, add: 1, lit: 0, fadeIn: 0.02, fadeOut: 0.2,
          });
        }
        particles.emit({ x: f.from.x, y: f.from.y, z: f.from.z, life: 0.05, size: 0.02 * k, color: f.c1, alpha: 0.6, add: 1, lit: 0 });
        host.lamp(f.from.x, f.from.y + 0.01, f.from.z, `#${f.c1.getHexString()}`, 0.25 * k);
        f.last.copy(f.from);
        continue;
      }
      const k = clamp01((f.t - f.wind) / f.d);
      // A little slower toward the end, as it closes in.
      const e = k * (1.25 - 0.25 * k);
      pathAt(f, e, time, head);
      // A trail without gaps: points every few millimetres along what the head covered this frame.
      const gap = head.distanceTo(f.last);
      // Many flights at once (a spell hitting every creature) share the particle pool: each trail is sparser.
      const most = flights.length > 3 ? Math.max(3, Math.round(42 / flights.length)) : 14;
      const steps = Math.min(most, Math.max(1, Math.ceil(gap / 0.0025)));
      for (let j = 1; j <= steps; j += 1) {
        spot.lerpVectors(f.last, head, j / steps);
        emitTrail(f, spot, time);
      }
      emitHead(f, head, 1);
      host.lamp(head.x, head.y, head.z, `#${f.c1.getHexString()}`, 0.22);
      f.last.copy(head);
      if (k >= 1) {
        // The head does not vanish: a short bloom where it lands, fading as the hit takes over.
        particles.emit({ x: head.x, y: head.y, z: head.z, life: 0.2, size: 0.03, grow: 0.012, color: f.c1, alpha: 0.7, add: 1, lit: 0, fadeOut: 0.85 });
        flights.splice(i, 1);
        f.hit();
      }
    }
  };

  const updateBolts = (dt: number) => {
    for (let i = bolts.length - 1; i >= 0; i -= 1) {
      const b = bolts[i];
      b.t += dt;
      const t = b.t;
      if (!b.main) { b.main = takeStrip(); if (!b.main) { bolts.splice(i, 1); b.hit?.(); continue; } }
      if (t < LEADER) {
        // The stepped leader: faint, growing from the caster in jumps.
        if (b.built < 0) { buildBolt(b, 0); b.built = 0; }
        const steps = Math.floor((t / LEADER) * 4) + 1;
        const count = Math.min(POINTS, Math.round((steps / 4) * (POINTS - 1)) + 1);
        b.main.u.uAlpha.value = 0.3;
        layStrip(b.main, count, 0.004, (kk) => 0.6 + 0.4 * kk);
        continue;
      }
      const s = t - LEADER;
      if (b.hit) { const hit = b.hit; b.hit = null; hit(); }
      let alpha = 0.1 * Math.exp(-s / 0.12);
      let current = -1;
      for (let j = 0; j < LIGHTNING_STROKES.length; j += 1) {
        const [at, power] = LIGHTNING_STROKES[j];
        if (s >= at && s < at + 0.05) { current = j; alpha = Math.max(alpha, power * (s - at < 0.016 ? 1 : 0.55 + 0.45 * Math.random())); }
      }
      if (current >= 0 && current !== b.stroke) {
        b.stroke = current;
        buildBolt(b, current === 0 ? 3 : 1 + Math.floor(Math.random() * 2));
        const end = b.to();
        host.lamp(end.x, end.y + 0.012, end.z, BOLT, 0.55 * LIGHTNING_STROKES[current][1]);
      }
      const width = 0.0075 * (0.75 + 0.25 * alpha);
      b.main.u.uAlpha.value = alpha;
      layStrip(b.main, POINTS, width, (kk) => (0.45 + 0.55 * kk) * (kk > 0.97 ? 0.6 : 1));
      for (const fork of b.forks) {
        fork.strip.u.uAlpha.value = alpha * 0.8;
        layStrip(fork.strip, fork.n, width * 0.6, (kk) => 1 - kk * 0.85);
      }
      if (s > 0.42) {
        freeStrip(b.main);
        for (const fork of b.forks) freeStrip(fork.strip);
        bolts.splice(i, 1);
      }
    }
  };

  return {
    fly(kind, from, to, ms, hit) {
      const r = S();
      const b = to();
      const long = Math.hypot(b.x - from.x, b.z - from.z);
      const [d1, d2] = darkColours();
      flights.push({
        kind, from: from.clone(), to, t: 0, wind: 0.1, d: Math.min(1.0, Math.max(0.26, ((ms * 1.8) / 1000) * (long / 0.4))), hit,
        side: Math.random() < 0.5 ? -1 : 1, bend: rand(0.1, 0.2) * r.curve, lift: (across ? rand(0.15, 0.25) : rand(0.06, 0.12)) * r.curve,
        phase: Math.random() * 6.3, last: from.clone(), started: false, owed: 0,
        c1: kind === "dark" ? d1 : frost, c2: kind === "dark" ? d2 : frostPale, c3: tint("#ffffff").lerp(kind === "dark" ? d2 : frostPale, 0.5),
      });
    },
    strike(from, to, hit) {
      const r = S();
      const long = Math.hypot(to().x - from.x, to().z - from.z);
      bolts.push({ from: from.clone(), to, t: 0, hit, main: null, forks: [], stroke: -1, built: -1, arc: long * (across ? 0.12 : 0.05) * r.curve });
    },
    onCard: onCardHit,
    onGround(kind, at) {
      if (host.calm()) return;
      const [d1, d2] = darkColours();
      const c = kind === "dark" ? d1 : kind === "freeze" ? frost : boltC;
      host.lamp(at.x, at.y + 0.02, at.z, `#${c.getHexString()}`, 0.4);
      for (let i = 0; i < 26; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const speed = rand(0.05, 0.2);
        particles.emit({
          x: at.x, y: at.y + 0.004, z: at.z, vx: Math.cos(a) * speed, vy: rand(0.02, 0.12), vz: Math.sin(a) * speed, life: rand(0.25, 0.6), size: 0.003,
          color: Math.random() < 0.5 ? c : kind === "dark" ? d2 : white, add: 1, lit: 0, drag: 3, gravity: kind === "dark" ? -0.05 : 0.6, flicker: 0.4,
        });
      }
    },
    shatterIce(card) {
      for (const c of crystals) {
        if (c.card !== card || c.burst >= 0) continue;
        c.burst = 0;
        const out = new THREE.Vector3(c.dir.x, 0, c.dir.z).normalize();
        const speed = rand(0.12, 0.32);
        c.vx = out.x * speed;
        c.vz = out.z * speed;
        c.vy = rand(0.25, 0.55);
      }
    },
    landing(card, amount) {
      if (amount <= 0) return;
      const d = decalAt(card, 4, 0.012 * Math.min(1.5, 0.6 + amount * 0.5), white, white, 0);
      // A landing mark lives on its own clock: in, then gone over a second and a half. Skipped when the pool is full.
      if (d) landings.push({ decal: d, t: 0 });
    },
    holding(card) {
      return hits.some((h) => h.card === card && h.kind === "freeze");
    },
    on(card) {
      return hits.find((h) => h.card === card)?.kind ?? null;
    },
    busy() {
      return flights.length > 0 || bolts.length > 0 || hits.length > 0 || reacts.length > 0 || crystals.length > 0 || landings.length > 0 || orphans.length > 0;
    },
    forget(card) {
      for (let i = hits.length - 1; i >= 0; i -= 1) {
        if (hits[i].card !== card) continue;
        decalLetGo(hits[i]);
        auraOff(hits[i].aura);
        for (const arc of hits[i].arcs) freeStrip(arc.strip);
        hits.splice(i, 1);
      }
      for (let i = reacts.length - 1; i >= 0; i -= 1) if (reacts[i].card === card) reacts.splice(i, 1);
      card.kick.x = 0; card.kick.z = 0; card.kick.y = 0;
      card.spell.uSpell.value.set(0, 0, 0, card.spell.uSpell.value.w);
    },
    update(dt, time) {
      updateFlights(dt, time);
      updateBolts(dt);
      updateHits(dt, time);
      updateReacts(dt);
      updateIce(dt);
      for (let i = orphans.length - 1; i >= 0; i -= 1) {
        const o = orphans[i];
        o.t += dt;
        const k = clamp01(o.t / o.fade);
        o.decal.u.uAmount.value = o.amount * (1 - k * k * (3 - 2 * k));
        o.decal.u.uHeat.value = o.heat * Math.exp(-o.t / o.cool);
        if (k >= 1) { decalOff(o.decal); orphans.splice(i, 1); }
      }
      for (let i = landings.length - 1; i >= 0; i -= 1) {
        const l = landings[i];
        l.t += dt;
        l.decal.u.uGrow.value = outQuad(clamp01(l.t / 0.12));
        l.decal.u.uAmount.value = clamp01(l.t / 0.05) * (1 - clamp01((l.t - 0.4) / 1.2));
        if (l.t > 1.6) { decalOff(l.decal); landings.splice(i, 1); }
      }
    },
    clear() {
      flights.length = 0;
      for (const b of bolts) { freeStrip(b.main); for (const fork of b.forks) freeStrip(fork.strip); }
      bolts.length = 0;
      for (const h of hits) { decalOff(h.decal); auraOff(h.aura); for (const arc of h.arcs) freeStrip(arc.strip); h.card.spell.uSpell.value.set(0, 0, 0, 0); }
      for (const a of auras) auraOff(a);
      hits.length = 0;
      for (const r of reacts) { r.card.kick.x = 0; r.card.kick.z = 0; r.card.kick.y = 0; }
      reacts.length = 0;
      crystals.length = 0;
      ice.count = 0;
      for (const l of landings) decalOff(l.decal);
      landings.length = 0;
      orphans.length = 0;
      for (const d of decals) decalOff(d);
    },
    dispose() {
      for (const d of decals) { scene.remove(d.mesh); (d.mesh.material as THREE.Material).dispose(); }
      decalShape.dispose();
      for (const s of strips) { scene.remove(s.mesh); s.mesh.geometry.dispose(); (s.mesh.material as THREE.Material).dispose(); }
      for (const a of auras) { scene.remove(a.mesh); (a.mesh.material as THREE.Material).dispose(); }
      auraShape.dispose();
      scene.remove(ice);
      ice.dispose();
      iceShape.dispose();
      iceMaterial.dispose();
    },
  };
}

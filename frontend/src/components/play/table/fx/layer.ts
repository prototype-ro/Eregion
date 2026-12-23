/*
 * The game table's effects, ported from the effects lab (app/dev/table-fx/stage.ts): card weight, travelling damage,
 * leaving play, the stack's beats and the world reacting. The lab drives its own made-up board; here the same motions
 * run on the painted table's cards (painted.ts), which implement FxCard, and are started by events read off the
 * protocol's snapshots (lib/play/fxEvents.ts). Choices come from one TableFx object (lib/play/fx.ts).
 *
 * Rules kept from the lab: nothing moves unless an event started it (the ambient air is the one switchable exception);
 * every motion is a tween with a named curve; particles come from one pooled instanced mesh with a hard cap; the
 * frame loop allocates nothing. With reduced motion every effect is a short fade: no shake, no knock, no flying.
 *
 * NOT PORTED ON PURPOSE: the lab's old landing dust (smoke footage run out from the card's edges) and the ground
 * ripple on landings. The owner judged that dust poor (candle and wispy smoke footage, wrong for ground dust). Landings
 * use Eregion's own rendered dust flipbooks instead (dust.ts, at dustImpact() below).
 *
 * The effects rework (approved in the lab as "Rework, step 1") is the table's own: every landing throws the reworked
 * dust and darkens the ground along the card's edges; dark, lightning and freeze (the bolt setting's `spell`) are the
 * reworked spells of rework.ts, working on the card's own face (spellFace.ts), its outline on the ground and its
 * edges; a killing hit dies the spell's way (freeze shatters, dark turns to ash in its colour, lightning burns).
 */

import * as THREE from "three";
import { spellFor, type FxEvents, type PlayVariant, type SpellLook, type TableFx } from "@/lib/play/fx";
import { CARD_H, CARD_T, CARD_W, type View, type World } from "@/lib/play/worlds";
import { makeFace, type Face, type SharedLight } from "./cardFace";
import { clamp01, hump, inOutCubic, inPow, inQuad, kick, lerp, outBack, outCubic, outQuad, toward } from "./ease";
import { createDust, dustClipFor, type Dust } from "./dust";
import { clipFrames, createParticles, setParticleLight, type Particles } from "./particles";
import { createRework, darkPair, type Rework, type ReworkKind } from "./rework";
import { cutCard, pieceGeometry } from "./shards";
import { addSpellFace, copySpell, spellUniforms, type SpellFaceUniforms } from "./spellFace";

/** The bolt setting's `spell` names a reworked spell. */
const isReworked = (spell: unknown): spell is ReworkKind => spell === "dark" || spell === "lightning" || spell === "freeze";

const CW = CARD_W;
const CH = CARD_H;
const CT = CARD_T;

/** What the effects need of a card on the ground. The painted table's cards implement it. */
export interface FxCard {
  readonly id: string;
  /** For the event hooks (sound). */
  label: string;
  /** Where it is, and where the board wants it. */
  pos: THREE.Vector3;
  to: THREE.Vector3;
  turn: number;
  toTurn: number;
  scale: number;
  toScale: number;
  /** Lean away from lying flat: about the screen's across (x) and the view's depth (z). */
  tiltX: number;
  tiltZ: number;
  /** Added height and size for a moment (a rebound, a hop, a squash). */
  extraY: number;
  punch: number;
  /** An effect owns its place, or just its turn; otherwise it eases home. */
  own: boolean;
  ownTurn: boolean;
  /** Off the ground: it throws a soft shadow of its own in place of the sun's sharp one. */
  air: boolean;
  shake: { t: number; dx: number; dz: number; amp: number } | null;
  /** How visible it is, 0 to 1 (an effect may hold it). */
  opacity: number;
  /** The card's slab, inside its group, and its living face. */
  readonly mesh: THREE.Mesh;
  readonly face: THREE.MeshPhysicalMaterial;
  /** A flash of colour on the face, set by a hit, faded by the card. */
  readonly hit: { colour: THREE.Color; amount: number };
  /** The spell layer of the face it wears now (rework.ts sets it; the dying face's while it dies). */
  spell: SpellFaceUniforms;
  /** Added to its tilt (about world x and z) and height while it reacts to a spell. */
  readonly kick: { x: number; y: number; z: number };
  /** The card's whole placed group (its plane is the card's, z up out of the face): a shatter's pieces go in it. */
  readonly group: THREE.Object3D;
}

interface Tween { t: number; d: number; delay: number; step: ((k: number, dt: number) => void) | null; done: (() => void) | null }

export interface LeaveOptions {
  /** A spell's own colour (the instant's burn). */
  colour?: string;
  /** Where on the card it starts, in card space (0 to 1 each way, v up the card). */
  from?: { u: number; v: number };
  /** Less than 1 thins the particles: a board wipe kills many cards at once. */
  thin?: number;
  /** A shatter's hit colour (a frozen card's is cold), and an ash death's spell colour (a dark kill's). */
  hitColour?: string;
  tint?: string;
  /** Already the death a spell chose: not matched again. */
  matched?: boolean;
}

type LeaveHow = TableFx["destroy"]["variant"] | TableFx["exile"]["variant"] | "spell" | "fade";

/** The most cards that may be leaving play at once with their full effect; the rest fade. */
const MAX_DEATHS = 24;
/** The most landings with their full weight at once; the rest settle softly. */
export const MAX_LANDINGS = 8;

export class FxLayer {
  time = 0;
  readonly particles: Particles;
  /** Landing dust: the flat clip from above, the standing one across the field. */
  readonly dust: Dust;
  /** Travelling damage as the reworked spells, when the bolt setting's `spell` names one. */
  readonly rework: Rework;
  /** The spell lamp: a point that lights cards and the painted ground for a moment. */
  readonly flashPos = new THREE.Vector3();
  readonly flashColour = new THREE.Color("#ffffff");
  flashPower = 0;
  /** The lamp was last taken by a reworked spell's local light: it colours the cards near it, never washes them out. */
  flashLocal = false;
  /** The fire's flare (cast, wipe). */
  fireBoost = 0;
  /** The camera's knock, as a height offset this frame. */
  knockY = 0;
  /** The board's light: 1 normal, less while a wipe gathers, more in its flash. */
  wipeDim = 1;
  /** Ground ripples: xy where on the painting (0 to 1), z progress (-1 off), w strength. */
  readonly ripples = [new THREE.Vector4(0, 0, -1, 0), new THREE.Vector4(0, 0, -1, 0)];
  deaths = 0;

  private readonly tweens: Tween[] = [];
  private knock = { t: 1, amp: 0 };
  private readonly rippleTime = [{ t: 0, d: 0.2 }, { t: 0, d: 0.2 }];
  private rippleNext = 0;
  private readonly C: Record<string, THREE.Color>;
  private readonly D: Record<string, THREE.Color>;
  private readonly WIND: { x: number; z: number };
  private readonly RISE: { y: number; z: number };
  private readonly pitch: number;
  private readonly sunFrom: THREE.Vector3;
  private readonly owned: { dispose(): void }[] = [];
  private readonly sheet: THREE.PlaneGeometry;
  private readonly warm: Face;
  private readonly undo = new Set<() => void>();
  private readonly spot = new THREE.Vector3();
  private readonly head = new THREE.Vector3();
  /** Where a reworked spell strikes each card it is aimed at, in card space. */
  private readonly strikes = new WeakMap<FxCard, { u: number; v: number }>();
  private readonly frustum = new THREE.Frustum();
  private readonly viewMatrix = new THREE.Matrix4();

  private readonly ribbons: Array<{ mesh: THREE.Mesh; at: THREE.BufferAttribute; u: { uColor: { value: THREE.Color }; uHead: { value: number }; uTail: { value: number }; uAlpha: { value: number }; uBeam: { value: number }; uTime: { value: number } }; busy: boolean }> = [];
  private readonly side = new THREE.Vector3();
  private readonly along = new THREE.Vector3();
  private readonly toEye = new THREE.Vector3();

  private readonly blots: Array<{ mesh: THREE.Mesh; u: { uSoft: { value: number }; uOpacity: { value: number } } }> = [];
  private readonly squashes: Array<{ x: number; z: number; turn: number; scale: number; t: number }> = [];

  private readonly scorches: Array<{ mesh: THREE.Mesh; u: { uAmount: { value: number }; uHeat: { value: number }; uSeed: { value: number }; uTone: { value: THREE.Color } }; live: boolean; held: boolean; amount: number; peak: number; heat: number; t: number; fade: number }> = [];
  private scorchNext = 0;

  private readonly shaftU: { uTime: { value: number }; uPower: { value: number }; uColor: { value: THREE.Color } };
  private readonly shafts: THREE.Mesh[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly view: View,
    private readonly world: World,
    private readonly lit: SharedLight,
    private readonly env: () => THREE.Texture | null,
    private readonly S: () => TableFx,
    private readonly E: () => FxEvents,
    /** Reduced motion, from the system or the player's settings. */
    private readonly calm: () => boolean,
    /** The cards on the ground, for the ones beside a heavy landing to hop. */
    private readonly neighbours: () => Iterable<FxCard>,
  ) {
    this.pitch = (view.pitch * Math.PI) / 180;
    this.sunFrom = new THREE.Vector3(...world.sun.from);
    const tint = (hex: string) => new THREE.Color(hex);
    this.C = { fire: tint(world.fire), white: tint("#ffffff"), ash: tint("#3a3632"), dust: tint(world.key === "drevan" ? "#cdb596" : "#c4d2cf"), smoke: tint("#1a1715"), sun: tint(world.sun.color), mote: tint("#cfe6e2") };
    this.D = {
      flame: tint("#ffffff").lerp(tint(world.fire), 0.4), flameEnd: tint(world.hot).multiplyScalar(0.55),
      soot: tint("#262321"), sootLit: tint("#6f6761").lerp(tint(world.fire), 0.07),
      spark: tint("#ffc878"), sparkEnd: tint("#7a1404"),
      ash: tint("#161616"), ashPale: tint("#77797c"), ashSmoke: tint("#8d9093"), ashSmokeEnd: tint("#3c3d40"),
      cold: tint("#e6f2ff"), coldEnd: tint("#7fb4ff"), hit: tint("#fff1dc").lerp(tint(world.hot), 0.25), blast: tint("#fff2e0").lerp(tint(world.fire), 0.7),
    };
    const windLong = Math.hypot(this.sunFrom.x, this.sunFrom.z) || 1;
    this.WIND = { x: -this.sunFrom.x / windLong, z: -this.sunFrom.z / windLong };
    this.RISE = { y: 0.5, z: -0.85 * Math.sin(this.pitch) };

    this.particles = createParticles(lit as SharedLight & { uGlow: { value: THREE.Texture } });
    scene.add(this.particles.mesh);
    this.dust = createDust(scene, lit as SharedLight & { uGlow: { value: THREE.Texture } }, dustClipFor(view.pitch), this.C.dust);
    this.rework = createRework({
      scene, camera, particles: this.particles, pitch: this.pitch, wind: this.WIND, rise: this.RISE, env, settings: () => this.S().rework,
      lamp: (x, y, z, colour, power) => this.flashAt(x, y, z, colour, power, true),
      dirty: () => {},
      calm,
      // When a pool is full, the cards the viewer can see keep their marks (the frustum is the last frame's).
      visible: (card) => this.frustum.containsPoint(card.pos as THREE.Vector3),
      // A slow device: frames averaging over 25 ms.
      lowEnd: () => this.frameAvg > 0.025,
    });

    // Ribbons: the bolts.
    for (let i = 0; i < 12; i += 1) {
      const geometry = new THREE.BufferGeometry();
      const at = new THREE.BufferAttribute(new Float32Array(12), 3);
      at.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute("position", at);
      geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
      geometry.setIndex([0, 1, 2, 0, 2, 3]);
      const u = { uColor: { value: new THREE.Color() }, uHead: { value: 0 }, uTail: { value: 0.3 }, uAlpha: { value: 1 }, uBeam: { value: 0 }, uTime: { value: 0 } };
      const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: "varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);\n}",
        fragmentShader: `
          uniform vec3 uColor; uniform float uHead; uniform float uTail; uniform float uAlpha; uniform float uBeam; uniform float uTime;
          varying vec2 vUv;
          void main() {
            float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
            float along = uBeam > 0.5
              ? (0.8 + 0.2 * sin(vUv.x * 46.0 - uTime * 70.0)) * smoothstep(0.0, 0.02, vUv.x) * smoothstep(1.0, 0.98, vUv.x)
              : smoothstep(uHead - uTail, uHead, vUv.x) * step(vUv.x, uHead);
            float a = pow(across, 2.5) * along * uAlpha;
            gl_FragColor = vec4(mix(uColor, vec3(1.0), pow(across, 7.0) * 0.85) * a * 2.2, 1.0);
            #include <colorspace_fragment>
          }`,
        transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      }));
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 21;
      scene.add(mesh);
      this.ribbons.push({ mesh, at, u, busy: false });
    }

    // Blots: the soft shadow of a card in the air, and the squash under a landing.
    const blotShape = new THREE.PlaneGeometry(CW * 3, CH * 3);
    this.owned.push(blotShape);
    for (let i = 0; i < 16; i += 1) {
      const u = { uSoft: { value: 0.004 }, uOpacity: { value: 0.5 } };
      const mesh = new THREE.Mesh(blotShape, new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: "varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}",
        fragmentShader: `
          uniform float uSoft; uniform float uOpacity;
          varying vec2 vUv;
          void main() {
            vec2 p = abs((vUv - 0.5) * vec2(${(CW * 3).toFixed(5)}, ${(CH * 3).toFixed(5)})) - vec2(${(CW / 2 - 0.003).toFixed(5)}, ${(CH / 2 - 0.003).toFixed(5)});
            float d = length(max(p, 0.0)) + min(max(p.x, p.y), 0.0) - 0.003;
            gl_FragColor = vec4(0.008, 0.02, 0.035, uOpacity * (1.0 - smoothstep(-uSoft, uSoft, d)));
          }`,
        transparent: true, depthWrite: false,
      }));
      mesh.rotation.order = "YXZ";
      mesh.visible = false;
      mesh.renderOrder = 5;
      scene.add(mesh);
      this.blots.push({ mesh, u });
    }

    // Scorch marks: what a death leaves on the ground for a few seconds.
    const scorchShape = new THREE.PlaneGeometry(CW * 1.8, CH * 1.7);
    this.owned.push(scorchShape);
    const scorchHot = { value: tint(world.fire) };
    for (let i = 0; i < 16; i += 1) {
      const u = { uAmount: { value: 0 }, uHeat: { value: 0 }, uSeed: { value: i * 7.31 }, uTone: { value: new THREE.Color() } };
      const mesh = new THREE.Mesh(scorchShape, new THREE.ShaderMaterial({
        uniforms: { ...u, uHot: scorchHot },
        vertexShader: "varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}",
        fragmentShader: `
          uniform float uAmount; uniform float uHeat; uniform float uSeed; uniform vec3 uTone; uniform vec3 uHot;
          varying vec2 vUv;
          float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float n(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
          float fbm(vec2 p) { return n(p) * 0.5 + n(p * 2.1 + 3.7) * 0.3 + n(p * 4.3 + 9.1) * 0.2; }
          void main() {
            vec2 p = (vUv - 0.5) * vec2(${(CW * 1.8).toFixed(5)}, ${(CH * 1.7).toFixed(5)});
            float broad = fbm(p * 48.0 + uSeed);
            float fine = fbm(p * 170.0 + uSeed * 1.7);
            vec2 q = abs(p) - vec2(${(CW / 2 - 0.006).toFixed(5)}, ${(CH / 2 - 0.006).toFixed(5)});
            float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.006 + (broad - 0.5) * 0.026 + (fine - 0.5) * 0.007;
            float body = 1.0 - smoothstep(-0.013, 0.004, d);
            float halo = (1.0 - smoothstep(-0.004, 0.02, d)) * 0.3;
            float a = clamp(max(body * (0.45 + 0.55 * fine), halo), 0.0, 1.0) * uAmount;
            float warmth = body * smoothstep(0.35, 0.8, broad) * (0.4 + 0.6 * fine);
            gl_FragColor = vec4(uTone * a + uHot * warmth * uHeat * uAmount * 0.06, a);
            #include <colorspace_fragment>
          }`,
        transparent: true, depthWrite: false,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      }));
      mesh.rotation.order = "YXZ";
      mesh.visible = false;
      mesh.renderOrder = 3;
      scene.add(mesh);
      this.scorches.push({ mesh, u, live: false, held: false, amount: 0, peak: 0, heat: 0, t: 0, fade: 5 });
    }

    // Light shafts: sheets of slowly drifting streaks hung along the sun's direction.
    this.shaftU = { uTime: { value: 0 }, uPower: { value: 0.35 }, uColor: { value: this.C.sun } };
    {
      const z0 = view.z0;
      const down = this.sunFrom.clone().normalize().negate();
      const forward = new THREE.Vector3(0, -Math.sin(this.pitch), -Math.cos(this.pitch));
      const across = new THREE.Vector3().crossVectors(down, forward).normalize();
      const spots: Array<[number, number, number, number]> = [[-0.08, -0.04, 0.62, 1.3], [0.2, 0.07, 0.4, 7.7]];
      for (const [sx, sz, wide, seed] of spots) {
        const long = 1.1;
        const foot = new THREE.Vector3(sx, 0, z0 + sz);
        const geometry = new THREE.BufferGeometry();
        const corners: number[] = [];
        for (const [a, b] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] as Array<[number, number]>) {
          const p = foot.clone().addScaledVector(across, a * wide).addScaledVector(down, -b * long);
          corners.push(p.x, p.y, p.z);
        }
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(corners), 3));
        geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
        geometry.setIndex([0, 1, 2, 0, 2, 3]);
        const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
          uniforms: { ...this.shaftU, uSeed: { value: seed } },
          vertexShader: "varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);\n}",
          fragmentShader: `
            uniform float uTime; uniform float uPower; uniform vec3 uColor; uniform float uSeed;
            varying vec2 vUv;
            float h(float p) { return fract(sin(p * 127.1) * 43758.5453); }
            float n1(float p) { float i = floor(p); float f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(h(i), h(i + 1.0), f); }
            void main() {
              float x = vUv.x * 7.0 + uSeed;
              float streaks = n1(x + uTime * 0.035) * 0.6 + n1(x * 2.7 - uTime * 0.05) * 0.4;
              streaks = smoothstep(0.42, 0.9, streaks);
              float drift = 0.7 + 0.3 * n1(vUv.y * 3.0 + uTime * 0.11 + uSeed);
              float edge = smoothstep(0.0, 0.3, vUv.x) * smoothstep(1.0, 0.7, vUv.x) * smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.35, vUv.y);
              gl_FragColor = vec4(uColor * streaks * drift * edge * uPower * 0.3, 1.0);
              #include <colorspace_fragment>
            }`,
          transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
          blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
        }));
        mesh.frustumCulled = false;
        mesh.renderOrder = 19;
        mesh.visible = false;
        scene.add(mesh);
        this.shafts.push(mesh);
      }
    }

    // What a card becomes while it dies: a plain sheet with enough corners to curl, level with the slab's top. One
    // dying face lives under the ground from the start, so its program is compiled with the page.
    this.sheet = new THREE.PlaneGeometry(CW, CH, 10, 14);
    this.sheet.translate(0, 0, CT);
    this.owned.push(this.sheet);
    this.warm = makeFace(new THREE.Texture(), lit, null, 0.25, true);
    addSpellFace(this.warm, true);
    const warmMesh = new THREE.Mesh(this.sheet, this.warm.material);
    warmMesh.rotation.x = -Math.PI / 2;
    warmMesh.position.set(view.x0, -0.4, view.z0);
    warmMesh.scale.setScalar(0.01);
    warmMesh.frustumCulled = false;
    scene.add(warmMesh);
  }

  private readonly rand = (a: number, b: number) => a + Math.random() * (b - a);

  // ---- Time ----

  tween(ms: number, step: ((k: number, dt: number) => void) | null, done: (() => void) | null = null, delayMs = 0): void {
    this.tweens.push({ t: 0, d: Math.max(0.001, ms / 1000), delay: delayMs / 1000, step, done });
  }

  after(ms: number, done: () => void): void {
    this.tween(1, null, done, ms);
  }

  /** Set by the stage for a frame it draws at the idle rate, with nothing moving. */
  idle = false;

  /** An effect is running, apart from the ambient motes: the frame loop must draw every tick of the display. */
  working(): boolean {
    return this.tweens.length > 0 || this.particles.alive() > this.particles.ambient() || this.flashPower > 0.004 || this.squashes.length > 0 || this.scorches.some((mark) => mark.live) || this.dust.busy() || this.rework.busy() || this.knock.t < 1;
  }

  /** Something is still moving: the frame loop must keep drawing, also with reduced motion. */
  busy(): boolean {
    return this.tweens.length > 0 || this.particles.alive() > 0 || this.flashPower > 0.004 || this.squashes.length > 0 || this.scorches.some((mark) => mark.live) || this.dust.busy() || this.rework.busy();
  }

  // ---- Small shared effects ----

  flashAt(x: number, y: number, z: number, colour: string, power: number, local = false): void {
    if (power < this.flashPower * 0.8) return; // A weaker flash does not steal the lamp from a stronger one.
    this.flashPos.set(x, y, z);
    this.flashColour.set(colour);
    this.flashPower = power;
    this.flashLocal = local;
  }

  flare(amount: number): void {
    if (!this.calm()) this.fireBoost = Math.max(this.fireBoost, amount * this.S().react.castFlare);
  }

  nudge(amp: number): void {
    if (!this.calm()) this.knock = { t: 0, amp };
  }

  /** The painting's fitted camera, as the last ripple was given it: a shatter's own ring runs on it. */
  private groundFit: THREE.Matrix4 | null = null;

  /** A ring that runs out over the painted ground from a point. Never on a landing (the owner's call). */
  ripple(x: number, z: number, amount: number, fitted: THREE.Matrix4): void {
    this.groundFit = fitted;
    const s = this.S().ripple;
    if (s.variant === "off" || this.calm() || amount <= 0) return;
    this.spot.set(x, 0, z).applyMatrix4(fitted);
    const slot = this.rippleNext;
    this.rippleNext = (this.rippleNext + 1) % 2;
    this.ripples[slot].set(this.spot.x * 0.5 + 0.5, this.spot.y * 0.5 + 0.5, 0, amount * s.intensity);
    this.rippleTime[slot].t = 0;
    this.rippleTime[slot].d = s.ms / 1000;
  }

  /** A point on a card's face, from card coordinates (-0.5 to 0.5 each way, v up the card). */
  onCard(card: FxCard, u: number, v: number, out: THREE.Vector3): THREE.Vector3 {
    const lx = u * CW * card.scale;
    const lz = -v * CH * card.scale;
    const c = Math.cos(card.turn);
    const s = Math.sin(card.turn);
    return out.set(card.pos.x + lx * c + lz * s, card.pos.y + CT, card.pos.z - lx * s + lz * c);
  }

  /**
   * A landing's ground dust: one puff of the rendered clip (DustImpactTop from above, DustImpactSide across the field)
   * at the card's middle, turned and sized with the card, lit by the painting, tinted the world's dust. None with
   * reduced motion.
   */
  /** For checks (counts() in painted.ts): landing dusts thrown, and landings that threw none because a drop had. */
  dusts = 0;
  dustsHeld = 0;

  dustImpact(card: FxCard, amount: number, heavy: boolean): void {
    if (this.calm() || amount <= 0) return;
    if (this.claimDrop(card)) {
      this.dustsHeld += 1;
      return;
    }
    const r = this.S().rework;
    this.dusts += 1;
    this.dust.spawn(card.to.x, 0, card.to.z, card.toTurn, card.toScale, amount, heavy, { size: r.dustSize, lift: r.dustLift, seconds: r.dustTime });
    // And the ground darkens a little along the card's edges, where the air was pushed out.
    this.rework.landing(card, amount);
  }

  /**
   * Drops waiting for their landing. A card let go of by hand has already thrown its dust; when its permanent then
   * lands (the cast resolving where it was dropped, `fly()` from painted.ts, perhaps many seconds later) it keeps its
   * weight but throws none, so a drop never dusts twice. Keyed by the object's id while it is known (carried along as
   * the id changes between zones, carryDrop), kept until that object lands or leaves the stack (forgetDrop), at most
   * 60 s. A drop with no id falls back to its place: a landing within 0.6 card widths in the next 10 s.
   */
  private readonly drops: Array<{ id: string | null; x: number; z: number; until: number; armed: boolean }> = [];

  /** Whether this landing was already dusted by a drop; the drop's record is used up. */
  private claimDrop(card: FxCard): boolean {
    let place = -1;
    for (let i = this.drops.length - 1; i >= 0; i -= 1) {
      const d = this.drops[i];
      if (d.until < this.time) {
        this.drops.splice(i, 1);
        continue;
      }
      // Not yet armed: the drop's own landing is still on its way (it throws the one dust).
      if (!d.armed) continue;
      if (d.id !== null && d.id === card.id) {
        this.drops.splice(i, 1);
        return true;
      }
      if (d.id === null && place < 0 && Math.hypot(d.x - card.to.x, d.z - card.to.z) <= CW * 0.6 * Math.max(0.5, card.toScale)) place = i;
    }
    if (place < 0) return false;
    this.drops.splice(place, 1);
    return true;
  }

  private recordDrop(id: string | null, x: number, z: number, armed: boolean): { armed: boolean } {
    if (id !== null) for (let i = this.drops.length - 1; i >= 0; i -= 1) if (this.drops[i].id === id) this.drops.splice(i, 1);
    const record = { id, x, z, until: this.time + (id !== null ? 60 : 10), armed };
    this.drops.push(record);
    return record;
  }

  /** HOOK (painted.ts, where it pairs moved objects): an object waiting on a drop changed id between zones. */
  carryDrop(from: string, to: string): void {
    for (const d of this.drops) if (d.id === from) d.id = to;
  }

  /** HOOK (painted.ts, a spell leaving the stack without a permanent): its drop will never land; let it go. */
  forgetDrop(id: string | null): void {
    if (id === null) return;
    for (let i = this.drops.length - 1; i >= 0; i -= 1) if (this.drops[i].id === id) this.drops.splice(i, 1);
  }

  /**
   * HOOK for the drag (hand to battlefield, or across it): a card let go of over its place. It settles there with the
   * weight of a moved battlefield card (a short soft flight from where it is to `card.to`, the landing, the reworked
   * dust once, the ground darkening at its edges, `onLand` for the sound), then `done`. `pending`: the id of the object
   * whose permanent will land there later (the hand card being cast); that landing then throws no second dust. Leave
   * it out for a card only moved across the battlefield.
   */
  drop(card: FxCard, amount = 1, colour = "#fff0d8", done?: () => void, pending: string | null = null): void {
    // Recorded now (so the id is carried if the snapshot comes first), armed once its own landing has dusted.
    const record = pending !== null ? this.recordDrop(pending, card.to.x, card.to.z, false) : null;
    this.fly(card, "soft", 200, amount, colour, () => {
      if (record) record.armed = true;
      done?.();
    });
  }

  /**
   * HOOK for a drop with no card on the ground yet (the card is still the hand's, its permanent not yet in a
   * snapshot): the landing dust and edge mark at a place on the ground, once. `id`: the object being cast; its
   * permanent landing later throws no second dust (without an id: one landing at this place in the next 10 s).
   * `turn`, `scale`: the card's on the ground.
   */
  dropAt(x: number, z: number, turn = 0, scale = 1, amount = 1, id: string | null = null): void {
    this.recordDrop(id, x, z, true);
    if (this.calm()) return;
    this.dusts += 1;
    const r = this.S().rework;
    const soft = 0.15 * amount;
    this.dust.spawn(x, 0, z, turn, scale, soft, false, { size: r.dustSize, lift: r.dustLift, seconds: r.dustTime });
    this.rework.landing({ pos: { x, y: 0, z }, turn, scale, spell: this.noSpell, kick: { x: 0, y: 0, z: 0 } }, soft);
  }

  /** A spell layer no face reads: what a bare place on the ground hands the rework. */
  private readonly noSpell: SpellFaceUniforms = spellUniforms();

  /** Grit: specks of the ground's own dark, kicked up at the card's edges, falling back within a third of a second. */
  grit(card: FxCard, amount: number, heavy: boolean): void {
    if (this.calm() || amount <= 0) return;
    const { x, z } = card.pos;
    const out = this.spot;
    const grit = Math.round((heavy ? 14 : 7) * Math.min(1, 0.3 + amount * 0.7));
    for (let i = 0; i < grit; i += 1) {
      const onLong = Math.random() < 0.62;
      const u = onLong ? this.rand(-0.5, 0.5) : Math.random() < 0.5 ? -0.52 : 0.52;
      const v = onLong ? (Math.random() < 0.5 ? -0.52 : 0.52) : this.rand(-0.5, 0.5);
      this.onCard(card, u, v, out);
      let dx = out.x - x;
      let dz = out.z - z;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl;
      dz /= dl;
      const speed = this.rand(0.06, 0.18) * (heavy ? 1.3 : 1);
      this.particles.emit({
        x: out.x, y: 0.0016, z: out.z, vx: dx * speed, vy: this.rand(0.08, 0.16) * (heavy ? 1.2 : 0.85), vz: dz * speed,
        gravity: 1.3, drag: 1.2, life: this.rand(0.3, 0.45), size: this.rand(0.0022, 0.004), grow: 0,
        color: this.C.ash, alpha: this.rand(0.75, 1), add: 0, lit: 1, sheet: "flake", spin: this.rand(-12, 12), turn: Math.random() * 6.3, fadeOut: 0.25,
      });
    }
  }

  // ---- 1. Card weight ----

  /** A card comes to rest on the ground. The frame a landing sound belongs on. */
  land(card: FxCard, variant: PlayVariant, amount: number, colour: string): void {
    card.own = false;
    card.air = false;
    card.mesh.castShadow = true;
    card.pos.copy(card.to);
    card.turn = card.toTurn;
    card.scale = card.toScale;
    card.tiltX = 0;
    card.tiltZ = 0;
    const strength = variant === "soft" || variant === "flutter" ? 0.25 : variant === "firm" || variant === "planted" || variant === "seal" ? 0.6 : 1;
    this.E().onLand?.(card.label, strength);
    if (this.calm()) return;
    const { x, z } = card.pos;
    // The table's own touch: the card lights the ground around it for a moment, in the colour of its mana.
    this.flashAt(x, card.pos.y + 0.05, z, colour, variant === "soft" || variant === "flutter" ? 0.5 : 0.8);
    if (variant === "soft" || variant === "flutter") {
      this.grit(card, 0.15 * amount, false);
      this.dustImpact(card, 0.15 * amount, false);
      return;
    }
    if (variant === "planted") {
      this.squashes.push({ x, z, turn: card.turn, scale: card.scale, t: 0 });
      this.grit(card, 0.35 * amount, false);
      this.dustImpact(card, 0.35 * amount, false);
      return;
    }
    if (variant === "seal") {
      // No dust: the card seals itself to the ground and light escapes under its edges, in its own colour.
      const tint = new THREE.Color(colour);
      this.squashes.push({ x, z, turn: card.turn, scale: card.scale, t: 0 });
      const out = this.spot;
      for (let i = 0; i < 22; i += 1) {
        const onLong = i < 14;
        const u = onLong ? this.rand(-0.5, 0.5) : i % 2 ? -0.5 : 0.5;
        const v = onLong ? (i % 2 ? -0.5 : 0.5) : this.rand(-0.5, 0.5);
        this.onCard(card, u * 1.02, v * 1.02, out);
        let dx = out.x - x;
        let dz = out.z - z;
        const dl = Math.hypot(dx, dz) || 1;
        dx /= dl;
        dz /= dl;
        const speed = this.rand(0.03, 0.08);
        this.particles.emit({ x: out.x, y: 0.0016, z: out.z, vx: dx * speed, vy: 0, vz: dz * speed, drag: 4, life: this.rand(0.3, 0.5), size: this.rand(0.006, 0.01), grow: this.rand(0.004, 0.01), color: tint, alpha: 0.7 * amount, add: 1, lit: 0.3, sheet: "dot", flat: 0.3, fadeOut: 0.8 });
      }
      return;
    }
    // The slam: the shadow squashes for a frame, the card rebounds a hair and settles, grit jumps at its edges.
    this.squashes.push({ x, z, turn: card.turn, scale: card.scale, t: 0 });
    const weighty = variant === "heavy" || variant === "quake";
    const rebound = (weighty ? 0.0055 : 0.003) * amount;
    this.tween(weighty ? 190 : 140, (k) => {
      card.extraY = rebound * hump(k) * (1 - k);
      card.punch = (weighty ? 0.07 : 0.04) * amount * (1 - outCubic(k));
    }, () => {
      card.extraY = 0;
      card.punch = 0;
    });
    const quake = variant === "quake";
    this.grit(card, (quake ? 1.5 : weighty ? 1 : 0.6) * amount, weighty);
    this.dustImpact(card, (quake ? 1.5 : weighty ? 1 : 0.6) * amount, weighty);
    if (weighty) {
      this.nudge((quake ? 0.0075 : 0.0035) * amount);
      this.flare(quake ? 1 : 0.5);
      // The ground gives: cards close by hop, the nearest first.
      for (const other of this.neighbours()) {
        if (other === card || other.own) continue;
        const d = Math.hypot(other.pos.x - x, other.pos.z - z);
        const reach = quake ? 0.24 : 0.14;
        if (d > reach) continue;
        const hop = (quake ? 0.006 : 0.0035) * amount * (1 - d / reach);
        this.tween(150, (k) => { other.extraY = hop * hump(k); }, () => { other.extraY = 0; }, d * 500);
      }
    }
  }

  /** Fly a card from where it is to its place on an arc, and land it. Its place (`to`) is read live. */
  fly(card: FxCard, variant: PlayVariant, ms: number, amount: number, colour: string, done?: () => void): void {
    if (this.calm()) {
      card.pos.copy(card.to);
      card.turn = card.toTurn;
      card.scale = card.toScale;
      card.tiltX = 0;
      card.tiltZ = 0;
      card.opacity = 0;
      card.own = true;
      this.tween(220, (k) => { card.opacity = k; }, () => { card.opacity = 1; card.own = false; this.E().onLand?.(card.label, 0.25); done?.(); });
      return;
    }
    const from = { x: card.pos.x, y: card.pos.y, z: card.pos.z, turn: card.turn, tiltX: card.tiltX, tiltZ: card.tiltZ, scale: card.scale };
    card.own = true;
    card.air = true;
    card.mesh.castShadow = false;
    const slam = variant === "firm" || variant === "heavy" || variant === "seal" || variant === "quake";
    const over = variant === "heavy" || variant === "quake" ? (variant === "quake" ? 0.11 : 0.085) : 0.06;
    const reach = 0.56;
    const power = variant === "heavy" || variant === "quake" ? 3 : 2;
    this.tween(variant === "flutter" ? ms * 1.35 : ms, (k) => {
      const h = card.to;
      const p = card.pos;
      if (card.opacity < 1) card.opacity = Math.min(1, card.opacity + 0.25);
      if (variant === "flutter") {
        const e = inOutCubic(k);
        p.set(lerp(from.x, h.x, e), lerp(from.y, h.y, outQuad(k)) + 0.03 * hump(k) * (1 - k), lerp(from.z, h.z, e));
        card.tiltX = lerp(from.tiltX, 0, outCubic(k)) + 0.06 * Math.sin(k * Math.PI * 2.5) * (1 - k);
        card.tiltZ = lerp(from.tiltZ, 0, outCubic(k)) + 0.14 * Math.sin(k * Math.PI * 3) * (1 - k);
        card.turn = lerp(from.turn, card.toTurn, outCubic(k));
        card.scale = lerp(from.scale, card.toScale, e);
        return;
      }
      if (variant === "planted") {
        const k1 = clamp01(k / 0.7);
        const k2 = clamp01((k - 0.7) / 0.3);
        const e = outCubic(k1);
        p.set(lerp(from.x, h.x, e), lerp(from.y, h.y + 0.012, e) - 0.012 * inQuad(k2), lerp(from.z, h.z, e));
        card.tiltX = lerp(from.tiltX, 0.32, e) * (1 - outBack(k2));
        card.tiltZ = lerp(from.tiltZ, 0, e);
        card.turn = lerp(from.turn, card.toTurn, e);
        card.scale = lerp(from.scale, card.toScale, e);
        return;
      }
      if (slam) {
        // A slam flies to a point over its place, hangs, and falls faster and faster.
        const k1 = clamp01(k / reach);
        const k2 = clamp01((k - reach) / (1 - reach));
        const e = outCubic(k1);
        const top = h.y + over;
        p.set(lerp(from.x, h.x, e), lerp(from.y, top, e) - over * inPow(k2, power) + (variant === "heavy" ? 0.012 * hump(k2 / 0.4) * (k2 < 0.4 ? 1 : 0) : 0), lerp(from.z, h.z, e));
        card.tiltX = lerp(from.tiltX, 0, e);
        card.tiltZ = lerp(from.tiltZ, 0, e) + 0.16 * hump(k1) * (1 - k1);
        card.turn = lerp(from.turn, card.toTurn, e);
        card.scale = lerp(from.scale, card.toScale, e);
        return;
      }
      // Soft: it slows into the ground.
      const e = inOutCubic(k);
      p.set(lerp(from.x, h.x, e), lerp(from.y, h.y, e) + 0.012 * hump(k) * (1 - k), lerp(from.z, h.z, e));
      const flat = outCubic(k);
      card.tiltX = lerp(from.tiltX, 0, flat);
      card.tiltZ = lerp(from.tiltZ, 0, flat) + 0.1 * hump(k) * (1 - k);
      card.turn = lerp(from.turn, card.toTurn, flat);
      card.scale = lerp(from.scale, card.toScale, e);
    }, () => {
      card.opacity = 1;
      this.land(card, variant, amount, colour);
      done?.();
    });
  }

  /** A permanent turns sideways or back. Weighted: picked up a little, turned past its mark, and set down. */
  tap(card: FxCard, tapped: boolean): void {
    const s = this.S().tap;
    this.E().onTap?.(card.label, tapped);
    if (this.calm() || card.own) return;
    const from = card.turn;
    card.ownTurn = true;
    if (s.variant === "snap") {
      this.tween(s.ms * 0.6, (k) => { card.turn = lerp(from, card.toTurn, outBack(k, 1.5 * s.intensity)); }, () => { card.turn = card.toTurn; card.ownTurn = false; });
      return;
    }
    this.tween(s.ms, (k) => {
      card.turn = lerp(from, card.toTurn, outBack(inOutCubic(k), 0.9 * s.intensity));
      card.extraY = 0.007 * s.intensity * hump(k);
      card.tiltZ = (tapped ? -1 : 1) * 0.09 * s.intensity * hump(k);
    }, () => {
      card.turn = card.toTurn;
      card.tiltZ = 0;
      card.extraY = 0;
      card.ownTurn = false;
      this.squashes.push({ x: card.pos.x, z: card.pos.z, turn: card.turn, scale: card.scale, t: 0.03 });
      this.E().onLand?.(card.label, 0.2);
    });
  }

  // ---- 2. Travelling damage ----

  private takeRibbon() {
    const free = this.ribbons.find((one) => !one.busy) ?? null;
    if (free) {
      free.busy = true;
      free.mesh.visible = true;
    }
    return free;
  }

  private freeRibbon(ribbon: FxLayer["ribbons"][number] | null): void {
    if (!ribbon) return;
    ribbon.busy = false;
    ribbon.mesh.visible = false;
  }

  /** Stretch a ribbon between two points, turned to face the camera. */
  private layRibbon(ribbon: FxLayer["ribbons"][number], a: THREE.Vector3, b: THREE.Vector3, width: number): void {
    const { along, toEye, side } = this;
    along.subVectors(b, a);
    toEye.copy(this.camera.position).sub(a).addScaledVector(along, -0.5);
    side.crossVectors(along, toEye).normalize().multiplyScalar(width / 2);
    ribbon.at.setXYZ(0, a.x - side.x, a.y - side.y, a.z - side.z);
    ribbon.at.setXYZ(1, b.x - side.x, b.y - side.y, b.z - side.z);
    ribbon.at.setXYZ(2, b.x + side.x, b.y + side.y, b.z + side.z);
    ribbon.at.setXYZ(3, a.x + side.x, a.y + side.y, a.z + side.z);
    ribbon.at.needsUpdate = true;
  }

  /** A hit's look: the one its caller read off the source card, else the setting's (forced, or "auto" with no card). */
  private lookOf(look: SpellLook | undefined): SpellLook {
    return look ?? spellFor(this.S().bolt.spell, null);
  }

  /**
   * Damage travels from `a` to `b` (points in the scene; `b` is read when the bolt arrives, so a moving target is
   * met), then `hit` is called on the frame it arrives. `target`: the card it is aimed at, if it is one, so a reworked
   * spell can strike its frame on the side it comes from.
   */
  bolt(a: THREE.Vector3, b: () => THREE.Vector3, colour: string, hit: () => void, target: FxCard | null = null, look?: SpellLook): void {
    const s = this.S().bolt;
    const spell = this.lookOf(look);
    this.flare(0.35);
    if (target && isReworked(spell)) {
      // Where it lands on the card: its frame on the side it came from (lightning), just off the middle (the flights).
      const at = this.sideTowards(target, a.x, a.z);
      this.strikes.set(target, spell === "lightning" ? at : { u: lerp(0.5, at.u, 0.55), v: lerp(0.5, at.v, 0.55) });
    }
    if (this.calm()) {
      this.after(120, hit);
      return;
    }
    if (isReworked(spell)) {
      const kind = spell;
      const aim = new THREE.Vector3();
      const toward_ = (): THREE.Vector3 => {
        const strike = target ? this.strikes.get(target) : undefined;
        if (!target || !strike) return aim.copy(b()).setY(b().y + 0.008);
        this.onCard(target, strike.u - 0.5, strike.v - 0.5, aim);
        aim.y += 0.002;
        return aim;
      };
      const from = new THREE.Vector3(a.x, Math.max(a.y, kind === "lightning" ? 0.026 : 0.03), a.z);
      if (kind === "lightning") this.rework.strike(from, toward_, hit);
      else this.rework.fly(kind, from, toward_, s.ms, hit);
      return;
    }
    this.flashAt(a.x, a.y + 0.02, a.z, colour, 0.35);
    const pa = a.clone();
    const pb = b().clone();
    if (s.variant === "ember") {
      const c = new THREE.Color(colour);
      const { head } = this;
      this.tween(s.ms * 1.5, (k) => {
        pb.copy(b());
        const e = k * 0.55 + inQuad(k) * 0.45;
        const dx = pb.x - pa.x;
        const dz = pb.z - pa.z;
        const long = Math.hypot(dx, dz) || 1;
        head.set(lerp(pa.x, pb.x, e) - (dz / long) * 0.05 * hump(e), lerp(pa.y, pb.y, e) + 0.085 * s.intensity * hump(e), lerp(pa.z, pb.z, e) + (dx / long) * 0.05 * hump(e));
        this.particles.emit({ x: head.x, y: head.y, z: head.z, life: 0.07, size: 0.022 * s.intensity, grow: 0.008, color: c, add: 1, lit: 0 });
        this.particles.emit({ x: head.x, y: head.y, z: head.z, life: 0.05, size: 0.009, color: this.C.white, add: 1, lit: 0 });
        for (let i = 0; i < 2; i += 1) {
          this.particles.emit({ x: head.x, y: head.y, z: head.z, vx: this.rand(-0.03, 0.03), vy: this.rand(-0.02, 0.04), vz: this.rand(-0.03, 0.03), life: this.rand(0.2, 0.45), size: this.rand(0.002, 0.004), grow: 0.001, color: c, add: 1, lit: 0.3, gravity: 0.15, drag: 2 });
        }
        this.flashAt(head.x, head.y, head.z, colour, 0.4);
      }, hit);
      return;
    }
    const ribbon = this.takeRibbon();
    if (ribbon) ribbon.u.uColor.value.set(colour);
    if (s.variant === "streak") {
      const streakColour = new THREE.Color(colour);
      if (ribbon) {
        ribbon.u.uBeam.value = 0;
        ribbon.u.uTail.value = 0.38;
        ribbon.u.uAlpha.value = 1;
      }
      this.tween(s.ms, (k) => {
        pb.copy(b());
        if (!ribbon) return;
        this.layRibbon(ribbon, pa, pb, 0.01 * s.intensity);
        ribbon.u.uHead.value = inQuad(k) * 0.4 + k * 0.6;
        // A small hot point rides the head of the streak.
        this.head.lerpVectors(pa, pb, ribbon.u.uHead.value);
        this.particles.emit({ x: this.head.x, y: this.head.y, z: this.head.z, life: 0.05, size: 0.014 * s.intensity, grow: 0.006, color: streakColour, add: 1, lit: 0 });
      }, () => {
        hit();
        // The tail catches up with the head after the hit.
        this.tween(70, (k) => {
          if (!ribbon) return;
          this.layRibbon(ribbon, pa, pb, 0.01 * s.intensity);
          ribbon.u.uHead.value = 1;
          ribbon.u.uTail.value = 0.38 * (1 - k);
          ribbon.u.uAlpha.value = 1 - k;
        }, () => this.freeRibbon(ribbon));
      });
      return;
    }
    // Beam: there at once, full length; it swells, the hit lands a moment in, and it thins away.
    if (ribbon) ribbon.u.uBeam.value = 1;
    let struck = false;
    this.tween(s.ms * 1.3, (k) => {
      pb.copy(b());
      if (ribbon) {
        this.layRibbon(ribbon, pa, pb, 0.016 * s.intensity * (0.5 + hump(Math.min(1, k * 2.2)) * 0.5 + 0.25 * (1 - k)));
        ribbon.u.uAlpha.value = k < 0.12 ? k / 0.12 : (1 - (k - 0.12) / 0.88) ** 2;
        ribbon.u.uTime.value = this.time;
      }
      if (!struck && k >= 0.2) {
        struck = true;
        hit();
      }
    }, () => this.freeRibbon(ribbon));
  }

  /**
   * The hit: a burst of the colour, sparks, a puff, the target's face flashes and it shakes away from the blow. A
   * reworked spell instead works on the card itself (rework.ts): no white flash and no burst. `lethal`: the blow kills
   * it (its death, started by the caller, then matches the spell).
   */
  impact(target: FxCard | null, at: THREE.Vector3, dx: number, dz: number, colour: string, amount: number, label: string, fitted: THREE.Matrix4, lethal = false, look?: SpellLook): void {
    this.E().onImpact?.(target?.label ?? label, amount);
    const { x, y, z } = at;
    const spell = this.lookOf(look);
    const quiet = this.calm();
    if (isReworked(spell)) {
      if (!quiet) this.ripple(x, z, (spell === "lightning" ? 0.5 : 0.3) * amount, fitted);
      if (!target) {
        // A player struck: a smaller burst where they are.
        this.rework.onGround(spell, at);
        this.nudge(0.002 * amount);
        return;
      }
      const strike = this.strikes.get(target) ?? this.sideTowards(target, target.pos.x - dx * CH, target.pos.z - dz * CH);
      this.strikes.delete(target);
      this.rework.onCard(spell, target, dx, dz, strike, lethal);
      return;
    }
    this.flashAt(x, y + 0.04, z, colour, amount);
    if (!quiet) {
      const c = new THREE.Color(colour);
      this.particles.emit({ x, y: y + 0.006, z, life: 0.24, size: 0.05 * amount, grow: 0.12 * amount, color: c, add: 1, lit: 0, sheet: "burst", turn: Math.random() * 6 });
      this.particles.emit({ x, y: y + 0.006, z, life: 0.09, size: 0.05 * amount, grow: 0.025, color: this.C.white, add: 1, lit: 0, alpha: 0.6 });
      for (let i = 0; i < Math.round(12 * amount); i += 1) {
        const a = Math.random() * Math.PI * 2;
        const speed = this.rand(0.12, 0.4);
        this.particles.emit({ x, y: y + 0.004, z, vx: Math.cos(a) * speed + dx * 0.12, vy: this.rand(0.02, 0.2), vz: Math.sin(a) * speed + dz * 0.12, life: this.rand(0.15, 0.4), size: 0.0035, color: c, add: 1, lit: 0.2, sheet: "spark", stretch: 26, drag: 5, gravity: 0.5 });
      }
      this.particles.emit({ x, y: y + 0.01, z, vy: 0.04, life: 0.55, size: 0.03, grow: 0.09, color: this.C.smoke, alpha: 0.3, sheet: "smoke", lit: 1, turn: Math.random() * 6 });
      this.ripple(x, z, 0.7 * amount, fitted);
    }
    if (!target) {
      this.nudge(0.002 * amount);
      return;
    }
    target.hit.colour.set(colour);
    const peak = quiet ? 0.3 : 0.5;
    this.tween(quiet ? 260 : 150, (k) => { target.hit.amount = peak * (1 - outQuad(k)); }, () => { target.hit.amount = 0; });
    if (!quiet) target.shake = { t: 0, dx, dz, amp: 0.005 * amount };
  }

  // ---- 3. Leaving play ----

  private scorchAt(x: number, z: number, turn: number, scale: number, tone: THREE.Color) {
    const mark = this.scorches.find((one) => !one.live) ?? this.scorches[this.scorchNext % this.scorches.length];
    this.scorchNext += 1;
    mark.live = true;
    mark.held = true;
    mark.amount = 0;
    mark.heat = 0;
    mark.t = 0;
    mark.u.uTone.value.copy(tone);
    mark.u.uSeed.value = Math.random() * 60;
    mark.mesh.position.set(x, 0.0009, z);
    mark.mesh.rotation.set(-Math.PI / 2, turn, 0);
    mark.mesh.scale.setScalar(scale);
    mark.mesh.visible = true;
    return mark;
  }

  private scorchLetGo(mark: FxLayer["scorches"][number] | null, fadeMs: number): void {
    if (!mark) return;
    mark.held = false;
    mark.peak = mark.amount;
    mark.t = 0;
    mark.fade = Math.max(0.2, fadeMs / 1000);
  }

  /** The point on a card nearest a place in the world, in card space: where a burn that comes from there begins. */
  sideTowards(card: FxCard, wx: number, wz: number): { u: number; v: number } {
    const dx = wx - card.pos.x;
    const dz = wz - card.pos.z;
    const long = Math.hypot(dx, dz) || 1;
    const c = Math.cos(card.turn);
    const sn = Math.sin(card.turn);
    const lx = (dx * c - dz * sn) / long;
    const lz = (dx * sn + dz * c) / long;
    const reach = Math.min(0.46 / Math.max(0.001, Math.abs(lx)), 0.46 / Math.max(0.001, Math.abs(lz)), long / CH);
    return { u: Math.max(0.05, Math.min(0.95, 0.5 + lx * reach)), v: Math.max(0.05, Math.min(0.95, 0.5 - lz * reach)) };
  }

  private warmed = false;
  /** The frame time, smoothed: over 25 ms the lightning draws less (rework.ts, lowEnd). */
  private frameAvg = 1 / 60;

  /**
   * Compiles, once, every program the effects can need, so the first death, shatter, ash, burn or spell does not stall
   * a frame while the GPU builds its shader: the dying face as a death puts it on (with the world's light around it,
   * once that is loaded), and every pooled effect mesh, hidden until used, shown for the compile only. Called by
   * painted.ts when the world's light has loaded. The extra faces stay under the ground, so their programs stay.
   */
  warmUp(renderer: THREE.WebGLRenderer): void {
    if (this.warmed) return;
    this.warmed = true;
    const env = this.env();
    if (env) {
      const face = makeFace(new THREE.Texture(), this.lit, env, 0.25, true);
      addSpellFace(face, true);
      const mesh = new THREE.Mesh(this.sheet, face.material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(this.view.x0, -0.4, this.view.z0);
      mesh.scale.setScalar(0.01);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse((object) => {
      if (!object.visible) {
        hidden.push(object);
        object.visible = true;
      }
    });
    try {
      // The programs are made in this call; compileAsync only waits for the GPU off the main thread afterwards.
      if (renderer.compileAsync) void renderer.compileAsync(this.scene, this.camera).catch(() => undefined);
      else renderer.compile(this.scene, this.camera);
    } catch {
      // A warm-up that fails costs only the hitch it was meant to save.
    } finally {
      for (const object of hidden) object.visible = false;
    }
  }

  /**
   * The dying face goes on: the card becomes a transparent sheet carrying its own picture, and whatever a spell was
   * doing to the card carries on on it. `ashLine`: the colour an ash death lets go along (a dark kill's).
   */
  private wear(card: FxCard, ashLine?: string): Face {
    const face = makeFace(card.face.map ?? new THREE.Texture(), this.lit, this.env(), 0.25, true);
    const spell = addSpellFace(face, true);
    copySpell(card.spell, spell);
    if (ashLine) spell.uAshLine.value.set(ashLine);
    card.spell = spell;
    card.mesh.geometry = this.sheet;
    card.mesh.material = face.material;
    card.mesh.renderOrder = 15;
    return face;
  }

  /**
   * The death that belongs to the spell killing a card (the rework's "death matches the spell"): frozen cards
   * shatter, dark turns them to ash along a line of its colour, lightning burns them. Dark and freeze wait a moment
   * longer, so the spell is seen taking the card first. Null when no reworked spell is on the card.
   */
  private matched(card: FxCard, how: LeaveHow, ms: number, opt: LeaveOptions): { how: LeaveHow; ms: number; opt: LeaveOptions; wait: number } | null {
    if (opt.matched || how === "white-out" || how === "unmade" || how === "fade" || how === "spell" || !this.S().rework.deathMatch) return null;
    const kind = this.rework.on(card);
    if (kind === "freeze") return { how: "shatter", ms: Math.max(600, ms), opt: { ...opt, matched: true, hitColour: "#e8f6ff" }, wait: 280 };
    if (kind === "dark") return { how: "ash", ms: Math.max(800, ms * 1.2), opt: { ...opt, matched: true, tint: darkPair(this.S().rework.darkColour)[0] }, wait: 280 };
    if (kind === "lightning") return { how: "pyre", ms, opt: { ...opt, matched: true }, wait: 0 };
    return null;
  }

  /**
   * A card leaves play the chosen way. `finish` is called once it is gone; the card is the caller's to remove then.
   * Starts at once (a spell's own death a moment later); with reduced motion, a plain fade.
   */
  leave(card: FxCard, how: LeaveHow, ms: number, amount: number, opt: LeaveOptions, finish: () => void): void {
    const match = this.matched(card, how, ms, opt);
    if (match) {
      if (match.wait > 0 && !this.calm()) {
        card.own = true;
        card.air = false;
        this.after(match.wait, () => this.leave(card, match.how, match.ms, amount, match.opt, finish));
        return;
      }
      how = match.how;
      ms = match.ms;
      opt = match.opt;
    }
    // Once it is gone, nothing a spell was doing to it carries on (its mark on the ground cools by itself).
    const gone = finish;
    finish = () => {
      this.rework.forget(card);
      gone();
    };
    card.own = true;
    card.air = false;
    const exiled = how === "white-out" || how === "unmade";
    if (exiled) this.E().onExile?.(card.label);
    else if (how !== "spell" && how !== "fade") this.E().onDestroy?.(card.label, how);
    const dropShadow = () => { card.mesh.castShadow = false; };
    if (this.calm() || how === "fade" || this.deaths >= MAX_DEATHS) {
      // A plain fade and nothing else.
      const start = card.opacity;
      this.tween(this.calm() ? 260 : 220, (k) => {
        card.opacity = start * (1 - k);
        if (k > 0.5) dropShadow();
      }, finish);
      return;
    }
    this.deaths += 1;
    const done = () => {
      this.deaths -= 1;
      finish();
    };
    const face = this.wear(card, opt.tint);
    if (how === "shatter" && opt.hitColour) this.rework.shatterIce(card);
    const cleanup = () => face.material.dispose();
    this.undo.add(cleanup);
    const end = () => {
      this.undo.delete(cleanup);
      cleanup();
      done();
    };
    const u = face.u;
    if (how === "pyre" || how === "ash" || how === "shatter" || how === "unmade") {
      this.layered(card, face, how, ms, amount, opt, dropShadow, end);
      return;
    }
    const colour = opt.colour;
    const { spot } = this;
    let owed = 0;
    if (how === "burn" || how === "burn-art" || how === "spell") {
      u.uBurn.value.y = how === "burn-art" ? 1 : 0;
      u.uBurn.value.z = 0.2;
      u.uEdge.value.set(colour ?? this.world.fire);
      const ember = colour ? new THREE.Color(colour) : this.C.fire;
      this.flashAt(card.pos.x, card.pos.y + 0.04, card.pos.z, colour ?? this.world.fire, 0.45 * amount);
      this.tween(ms, (k, dt) => {
        u.uBurn.value.x = Math.max(0.0001, inQuad(k) * 0.35 + k * 0.65);
        if (k > 0.35) dropShadow();
        owed += dt * (70 * amount) * hump(k);
        while (owed >= 1) {
          owed -= 1;
          this.onCard(card, this.rand(-0.5, 0.5), this.rand(-0.5, 0.5), spot);
          this.particles.emit({ x: spot.x, y: spot.y, z: spot.z, vx: this.rand(-0.03, 0.03), vy: this.rand(0.04, 0.14), vz: this.rand(-0.16, -0.03), life: this.rand(0.4, 0.9), size: this.rand(0.004, 0.008), grow: 0.0015, color: ember, add: 1, lit: 0.3, gravity: -0.1, drag: 1.4 });
          if (Math.random() < 0.12) {
            this.particles.emit({ x: spot.x, y: spot.y + 0.004, z: spot.z, vx: this.rand(-0.01, 0.01), vy: this.rand(0.03, 0.07), vz: this.rand(-0.03, 0), life: this.rand(0.5, 0.8), size: 0.02, grow: 0.06, color: this.C.smoke, alpha: 0.35, sheet: "smoke", lit: 1, turn: Math.random() * 6 });
          }
        }
      }, end);
      return;
    }
    if (how === "crumble") {
      u.uBurn.value.y = 2;
      u.uBurn.value.z = 0.1;
      u.uEdge.value.set("#2a1c12");
      this.tween(ms, (k, dt) => {
        u.uBurn.value.x = Math.max(0.0001, k);
        if (k > 0.4) dropShadow();
        owed += dt * (90 * amount) * (k < 0.9 ? 1 : 0);
        while (owed >= 1) {
          owed -= 1;
          this.onCard(card, this.rand(-0.5, 0.5), 0.5 - k * 1.05 + this.rand(-0.04, 0.04), spot);
          this.particles.emit({ x: spot.x, y: spot.y + 0.002, z: spot.z, vx: this.rand(-0.02, 0.02), vy: this.rand(0.0, 0.04), vz: this.rand(0.03, 0.12), life: this.rand(0.4, 0.8), size: this.rand(0.004, 0.009), grow: 0.003, color: Math.random() < 0.5 ? this.C.ash : this.C.dust, alpha: this.rand(0.7, 1), sheet: "flake", lit: 1, gravity: 0.25, drag: 1.5, spin: this.rand(-6, 6), turn: Math.random() * 6 });
        }
      }, end);
      return;
    }
    if (how === "cut") {
      const angle = this.rand(0.5, 1.0) * (Math.random() < 0.5 ? 1 : -1);
      u.uCut.value.set(Math.cos(angle + Math.PI / 2), Math.sin(angle + Math.PI / 2), 0, 0);
      u.uEdge.value.set("#fff4e0");
      const a = this.onCard(card, -Math.cos(angle) * 0.75, -Math.sin(angle) * 0.75, new THREE.Vector3());
      const b = this.onCard(card, Math.cos(angle) * 0.75, Math.sin(angle) * 0.75, new THREE.Vector3());
      a.y += 0.004;
      b.y += 0.004;
      const ribbon = this.takeRibbon();
      if (ribbon) {
        ribbon.u.uColor.value.set("#fff0d8");
        ribbon.u.uBeam.value = 0;
        ribbon.u.uTail.value = 0.7;
      }
      const slash = Math.min(110, ms * 0.25);
      this.tween(slash, (k) => {
        if (!ribbon) return;
        this.layRibbon(ribbon, a, b, 0.007 * amount);
        ribbon.u.uHead.value = outCubic(k) * 1.5;
        ribbon.u.uAlpha.value = 1 - inQuad(k) * 0.6;
      }, () => {
        this.freeRibbon(ribbon);
        u.uCut.value.w = 1;
        this.flashAt(card.pos.x, card.pos.y + 0.03, card.pos.z, "#fff0d8", 0.5 * amount);
        for (let i = 0; i < Math.round(12 * amount); i += 1) {
          const k = Math.random();
          this.particles.emit({ x: lerp(a.x, b.x, k), y: a.y, z: lerp(a.z, b.z, k), vx: this.rand(-0.15, 0.15), vy: this.rand(0.02, 0.12), vz: this.rand(-0.15, 0.15), life: this.rand(0.12, 0.3), size: 0.004, color: this.C.white, add: 1, lit: 0, sheet: "spark", stretch: 30, drag: 4 });
        }
      });
      this.tween(ms - slash, (k) => {
        u.uCut.value.z = 0.045 * outCubic(k);
        u.uState.value.y = 1 - inQuad(clamp01((k - 0.25) / 0.75));
        if (k > 0.3) dropShadow();
      }, end, slash);
      return;
    }
    // White-out: the card overexposes to white, then thins to nothing in fine streaks while light is drawn upward.
    u.uBurn.value.y = 3;
    u.uBurn.value.z = 0.12;
    u.uEdge.value.set("#ffffff");
    this.flashAt(card.pos.x, card.pos.y + 0.05, card.pos.z, "#f4f8ff", 0.7 * amount);
    this.tween(ms, (k, dt) => {
      u.uState.value.x = k < 0.32 ? outQuad(k / 0.32) : 1;
      if (k > 0.3) {
        u.uBurn.value.x = Math.max(0.0001, inOutCubic((k - 0.3) / 0.7));
        dropShadow();
      }
      owed += dt * (80 * amount) * hump(clamp01((k - 0.15) / 0.85));
      while (owed >= 1) {
        owed -= 1;
        this.onCard(card, this.rand(-0.5, 0.5), this.rand(-0.5, 0.5), spot);
        this.particles.emit({ x: spot.x, y: spot.y, z: spot.z, vx: this.rand(-0.008, 0.008), vy: this.rand(0.2, 0.5), vz: this.rand(-0.14, -0.04), life: this.rand(0.25, 0.5), size: this.rand(0.003, 0.006), color: this.C.white, add: 1, lit: 0.2, sheet: "spark", stretch: 22, turn: Math.PI / 2 });
      }
    }, end);
  }

  /** Fast to catch, slower through the middle, fast to finish. */
  private heldBeat(k: number): number {
    if (k < 0.2) {
      const x = k / 0.2;
      return 0.26 * (0.5 * x + 0.5 * outQuad(x));
    }
    if (k < 0.68) return 0.26 + 0.3 * ((k - 0.2) / 0.48);
    const x = (k - 0.68) / 0.32;
    return 0.56 + 0.44 * (0.45 * x + 0.55 * x * x);
  }

  /** The layered deaths: anticipation, the card's own shader, real footage riding it, embers, a mark left behind. */
  private layered(card: FxCard, face: Face, how: "pyre" | "ash" | "shatter" | "unmade", ms: number, amount: number, opt: LeaveOptions, dropShadow: () => void, end: () => void): void {
    const d = this.S().death;
    const thin = opt.thin ?? 1;
    const u = face.u;
    const seed = u.uBurn.value.w;
    const lift = card.pos.y + CT;
    const { spot, rand, particles, WIND, RISE, D } = this;
    const smokeFrames = clipFrames("wispy");
    const flameFrames = clipFrames("flame");

    if (how === "shatter") {
      this.shatter(card, face, ms, amount, opt, dropShadow, end);
      return;
    }

    if (how === "pyre") {
      const ig = opt.from ?? { u: Math.random() < 0.5 ? rand(0.07, 0.2) : rand(0.8, 0.93), v: Math.random() < 0.65 ? rand(0.05, 0.15) : rand(0.85, 0.95) };
      const farthest = Math.hypot(Math.max(ig.u, 1 - ig.u) * 0.716, Math.max(ig.v, 1 - ig.v));
      u.uBurn.value.set(0, 4, 0, seed);
      u.uEdge.value.set(this.world.fire);
      u.uIgnite.value.set(ig.u, ig.v, 0, 0);
      const curl = d.curl ? 0.0075 * Math.min(1.5, amount) : 0;
      const flinch = Math.min(90, ms * 0.14);
      this.onCard(card, ig.u - 0.5, ig.v - 0.5, spot);
      this.flashAt(spot.x, lift + 0.03, spot.z, this.world.fire, 0.26 * amount);
      this.flare(0.25);
      this.tween(flinch, (k) => { u.uIgnite.value.w = outQuad(k); card.extraY = 0.003 * hump(k); }, () => { card.extraY = 0; });
      const mark = d.scorch ? this.scorchAt(card.pos.x, card.pos.z, card.turn, card.scale, new THREE.Color("#070504")) : null;
      const front = (reach: number, back: number): boolean => {
        const r = Math.max(0, reach - back) * farthest;
        for (let i = 0; i < 8; i += 1) {
          const a = Math.random() * Math.PI * 2;
          const pu = ig.u + (Math.cos(a) * r) / 0.716;
          const pv = ig.v + Math.sin(a) * r;
          if (pu < 0.05 || pu > 0.95 || pv < 0.04 || pv > 0.96) continue;
          this.onCard(card, pu - 0.5, pv - 0.5, spot);
          return true;
        }
        return false;
      };
      let flames = 1.5;
      let smokes = 0;
      let embers = 0;
      this.tween(ms - flinch, (k, dt) => {
        const p = this.heldBeat(k);
        u.uBurn.value.x = Math.max(0.0001, p);
        u.uIgnite.value.z = curl;
        u.uIgnite.value.w = 1 - clamp01(k / 0.25);
        u.uFx.value.x = this.time;
        if (k > 0.3) dropShadow();
        if (mark) {
          mark.amount = 0.85 * outQuad(clamp01(k * 1.5));
          mark.heat = 1;
        }
        const reach = (lerp(-0.06, 1.02, p) - 0.2) / 0.6;
        const going = k < 0.96 ? 1 : 0;
        if (d.flame) flames += dt * 17 * thin * Math.sqrt(amount) * going;
        while (flames >= 1) {
          flames -= 1;
          if (!front(reach, 0.03)) continue;
          const small = Math.random() < 0.55;
          const wide = (small ? rand(0.013, 0.019) : rand(0.017, 0.025)) * (0.75 + 0.25 * amount);
          particles.emit({ x: spot.x, y: spot.y + curl * 0.6, z: spot.z, vy: RISE.y * 0.012, vz: RISE.z * 0.012, life: rand(0.26, 0.44), size: wide, grow: wide * 0.8, color: D.flame, to: D.flameEnd, alpha: 0.95, add: 1, lit: 0.5, clip: small ? "lick" : "flame", from: Math.floor(Math.random() * flameFrames), flip: Math.random() < 0.5, turn: rand(-0.16, 0.16), fadeIn: 0.05, fadeOut: 0.5 });
        }
        if (d.smoke) smokes += dt * 10 * thin * going;
        while (smokes >= 1) {
          smokes -= 1;
          if (!front(reach, 0.12)) continue;
          const rise = rand(0.035, 0.07);
          particles.emit({ x: spot.x, y: spot.y + 0.004, z: spot.z, vx: WIND.x * 0.01 + rand(-0.008, 0.008), vy: RISE.y * rise, vz: RISE.z * rise + WIND.z * 0.01, ax: WIND.x * 0.035, az: WIND.z * 0.035, drag: 0.9, life: rand(1.0, 1.45), size: rand(0.016, 0.024), grow: rand(0.06, 0.085), color: D.sootLit, to: D.soot, alpha: rand(0.4, 0.55), lit: 1, clip: "wispy", from: Math.floor(Math.random() * smokeFrames), flip: Math.random() < 0.5, turn: Math.random() * 6.3, spin: rand(-0.5, 0.5), fadeIn: 0.14, fadeOut: 0.65, delay: 0.08 });
        }
        if (d.embers) embers += dt * 30 * thin * amount * hump(clamp01(k * 1.05));
        while (embers >= 1) {
          embers -= 1;
          if (!front(reach, 0.02)) continue;
          const rise = rand(0.06, 0.2);
          particles.emit({ x: spot.x, y: spot.y + 0.002, z: spot.z, vx: rand(-0.035, 0.035) + WIND.x * 0.02, vy: RISE.y * rise, vz: RISE.z * rise + rand(-0.02, 0.02), ax: WIND.x * 0.05, az: WIND.z * 0.05, gravity: -0.03, drag: 1.5, life: rand(0.5, 1.15), size: rand(0.0014, 0.0028), grow: 0.0008, color: D.spark, to: D.sparkEnd, add: 1, lit: 0, flicker: 0.65, fadeOut: 0.5 });
        }
      }, () => {
        this.scorchLetGo(mark, d.scorchMs);
        if (d.smoke) {
          particles.emit({ x: card.pos.x + rand(-0.008, 0.008), y: 0.003, z: card.pos.z + rand(-0.01, 0.01), ax: WIND.x * 0.006, az: WIND.z * 0.006, life: 1.9, size: 0.02, grow: 0.03, color: D.sootLit, to: D.soot, alpha: 0.55, lit: 1, clip: "wisp", from: Math.floor(Math.random() * clipFrames("wisp")), fadeIn: 0.25, fadeOut: 0.6 });
        }
        end();
      });
      return;
    }

    if (how === "ash") {
      u.uBurn.value.set(0, 5, 0, seed);
      const mark = d.scorch ? this.scorchAt(card.pos.x, card.pos.z, card.turn, card.scale, new THREE.Color("#4b4d50")) : null;
      const rim = (inset: number): void => {
        const dIn = clamp01(inset) * 0.358;
        const hu = Math.max(0.01, 0.5 - dIn / 0.716);
        const hv = Math.max(0.01, 0.5 - dIn);
        const onLong = Math.random() < hv / (hu * 0.716 + hv);
        const sign = Math.random() < 0.5 ? -1 : 1;
        if (onLong) this.onCard(card, sign * hu, rand(-hv, hv), spot);
        else this.onCard(card, rand(-hu, hu), sign * hv, spot);
      };
      this.tween(Math.min(110, ms * 0.16), (k) => { card.extraY = -0.0006 * hump(k); }, () => { card.extraY = 0; });
      // A dark kill: some of what lets go still carries the spell's light, early on, short-lived, so no glow outlives
      // the card by more than a moment.
      const glowC = opt.tint ? new THREE.Color(opt.tint) : null;
      let flakes = 0;
      let smokes = 0;
      this.tween(ms, (k, dt) => {
        u.uFx.value.y = outQuad(clamp01(k / 0.6));
        const p = k < 0.2 ? 0 : this.heldBeat((k - 0.2) / 0.8);
        u.uBurn.value.x = p > 0 ? Math.max(0.0001, p) : 0;
        if (k > 0.45) dropShadow();
        if (mark) {
          mark.amount = 0.55 * outQuad(clamp01((k - 0.2) * 1.6));
          mark.heat = 0;
        }
        if (p <= 0) return;
        const inset = (lerp(-0.08, 1.04, p) - 0.22) / 0.56;
        if (d.embers) flakes += dt * 190 * thin * amount * (k < 0.97 ? 1 : 0);
        while (flakes >= 1) {
          flakes -= 1;
          rim(inset + rand(-0.06, 0.02));
          const settles = Math.random() < 0.18;
          const speed = settles ? rand(0.0, 0.02) : rand(0.05, 0.17);
          if (glowC && !settles && k < 0.7 && Math.random() < 0.35) {
            particles.emit({ x: spot.x, y: spot.y + 0.001, z: spot.z, vx: WIND.x * speed * 0.6 + rand(-0.01, 0.01), vy: RISE.y * rand(0.03, 0.09), vz: WIND.z * speed * 0.6 + RISE.z * rand(0.01, 0.04), drag: 1.3, gravity: -0.02, life: rand(0.35, 0.6), size: rand(0.0018, 0.0034), color: glowC, add: 1, lit: 0, flicker: 0.5, fadeOut: 0.6 });
            continue;
          }
          particles.emit({ x: spot.x, y: spot.y + 0.001, z: spot.z, vx: WIND.x * speed + rand(-0.015, 0.015), vy: settles ? rand(0.0, 0.01) : RISE.y * rand(0.01, 0.06), vz: WIND.z * speed + RISE.z * rand(0.0, 0.03) + rand(-0.015, 0.015), ax: WIND.x * (settles ? 0.02 : 0.12), az: WIND.z * (settles ? 0.02 : 0.12), gravity: settles ? 0.12 : 0.015, drag: 1.3, life: settles ? rand(0.7, 1.3) : rand(0.55, 1.2), size: rand(0.0035, 0.0085), grow: 0.0025, color: Math.random() < 0.7 ? D.ash : D.ashPale, alpha: rand(0.8, 1), sheet: "flake", lit: 0.6, spin: rand(-7, 7), turn: Math.random() * 6.3, fadeOut: 0.45 });
        }
        if (d.smoke) smokes += dt * 9 * thin;
        while (smokes >= 1) {
          smokes -= 1;
          rim(inset - 0.1);
          const rise = rand(0.015, 0.04);
          particles.emit({ x: spot.x, y: spot.y + 0.003, z: spot.z, vx: WIND.x * 0.02, vy: RISE.y * rise, vz: RISE.z * rise + WIND.z * 0.02, ax: WIND.x * 0.06, az: WIND.z * 0.06, drag: 0.8, life: rand(1.0, 1.5), size: rand(0.02, 0.03), grow: rand(0.07, 0.09), color: D.ashSmoke, to: D.ashSmokeEnd, alpha: rand(0.3, 0.42), lit: 0.8, clip: "wispy", from: Math.floor(Math.random() * smokeFrames), flip: Math.random() < 0.5, turn: Math.random() * 6.3, spin: rand(-0.4, 0.4), fadeIn: 0.18, fadeOut: 0.7 });
        }
      }, () => {
        this.scorchLetGo(mark, Math.min(2600, d.scorchMs * 0.5));
        end();
      });
      return;
    }

    // Unmade (exile): the colours are drawn upward into light, the card narrows to one bright upright line, and the
    // line leaves from the bottom up. Nothing burns and nothing is left behind.
    u.uBurn.value.set(0.0001, 6, 0, seed);
    u.uEdge.value.set("#ffffff");
    let motes = 0;
    let rimmed = false;
    this.tween(ms, (k, dt) => {
      u.uBurn.value.x = Math.max(0.0001, k);
      u.uFx.value.z = 0.62 * outCubic(clamp01(k / 0.75));
      u.uState.value.x = 0.07 * hump(clamp01(k / 0.6));
      card.extraY = 0.004 * outQuad(clamp01(k / 0.4));
      if (k > 0.08) dropShadow();
      if (!rimmed && k >= 0.3) {
        rimmed = true;
        this.flashAt(card.pos.x, lift + 0.04, card.pos.z, "#cfe2ff", 0.5 * amount);
      }
      const wide = lerp(0.5, 0.02, clamp01((k - 0.18) / 0.64));
      if (d.embers) motes += dt * 190 * thin * amount * hump(clamp01((k - 0.08) / 0.92));
      while (motes >= 1) {
        motes -= 1;
        this.onCard(card, rand(-wide, wide), rand(-0.5 + clamp01((k - 0.5) * 2) * 0.7, 0.55), spot);
        const rise = rand(0.03, 0.12);
        particles.emit({ x: spot.x, y: spot.y + 0.002, z: spot.z, vx: rand(-0.006, 0.006), vy: RISE.y * rise, vz: RISE.z * rise, gravity: -0.5, az: RISE.z * 0.55, drag: 0.4, life: rand(0.35, 0.7), size: rand(0.002, 0.004), grow: 0.001, color: D.cold, to: D.coldEnd, add: 1, lit: 0.1, flicker: 0.5, fadeIn: 0.04, fadeOut: 0.6 });
      }
    }, () => {
      card.extraY = 0;
      end();
    });
  }

  /**
   * Shatter: a bright hit (a cold glint for a frozen card), then the card is in pieces, each a small mesh carrying its
   * part of the picture, thrown from the point of the hit; they fall, lie flat, slide to a stop and fade into the
   * ground. The pieces hang in the card's own group, so they sit where the card lay.
   */
  private shatter(card: FxCard, face: Face, ms: number, amount: number, opt: LeaveOptions, dropShadow: () => void, end: () => void): void {
    const d = this.S().death;
    const thin = opt.thin ?? 1;
    const u = face.u;
    const { spot, rand, particles, WIND, D } = this;
    const lift = card.pos.y + CT;
    const hit = opt.from ?? { u: rand(0.3, 0.7), v: rand(0.35, 0.7) };
    const hx = (hit.u - 0.5) * CW;
    const hy = (hit.v - 0.5) * CH;
    u.uFx.value.w = 1;
    const hitC = opt.hitColour ? new THREE.Color(opt.hitColour) : D.hit;
    u.uHit.value.copy(hitC);
    const root = new THREE.Group();
    card.group.add(root);
    card.mesh.visible = false;
    dropShadow();
    interface Shard { mesh: THREE.Mesh; x: number; y: number; z: number; vx: number; vy: number; vz: number; axis: THREE.Vector3; angle: number; spin: number; yaw: number; yawSpin: number; rest: number | null }
    const shards: Shard[] = [];
    for (const piece of cutCard(hx, hy, 6 + Math.floor(Math.random() * 5))) {
      const mesh = new THREE.Mesh(pieceGeometry(piece), face.material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.renderOrder = 15;
      root.add(mesh);
      // Thrown from the point of the hit: the nearer pieces harder and higher.
      const ox = piece.cx - hx;
      const oy = piece.cy - hy;
      const far = Math.hypot(ox, oy) || 0.001;
      const push = rand(0.06, 0.14) * amount * (0.6 + 0.4 / (1 + far * 30));
      const a = Math.atan2(oy, ox) + rand(-0.3, 0.3);
      const tip = Math.random() * Math.PI * 2;
      shards.push({
        mesh, x: piece.cx, y: piece.cy, z: CT, vx: Math.cos(a) * push, vy: Math.sin(a) * push, vz: rand(0.2, 0.42) * (0.6 + 0.4 * amount),
        axis: new THREE.Vector3(Math.cos(tip), Math.sin(tip), 0), angle: 0, spin: rand(4, 11) * (Math.random() < 0.5 ? -1 : 1), yaw: 0, yawSpin: rand(-5, 5), rest: null,
      });
    }
    const clear = () => {
      card.group.remove(root);
      for (const shard of shards) shard.mesh.geometry.dispose();
      card.mesh.visible = true;
    };
    this.undo.add(clear);
    const tiltQ = new THREE.Quaternion();
    const yawQ = new THREE.Quaternion();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const pose = () => {
      for (const shard of shards) {
        shard.mesh.position.set(shard.x, shard.y, shard.z);
        tiltQ.setFromAxisAngle(shard.axis, shard.angle);
        yawQ.setFromAxisAngle(zAxis, shard.yaw);
        shard.mesh.quaternion.copy(yawQ).multiply(tiltQ);
      }
    };
    pose();
    // The hit: a small burst, brightness only, in the world's hot light (cold for a frozen card); sparks; dust.
    this.onCard(card, hit.u - 0.5, hit.v - 0.5, spot);
    const sx = spot.x;
    const sz = spot.z;
    this.flashAt(sx, lift + 0.035, sz, opt.hitColour ?? "#fff0dc", (opt.hitColour ? 0.3 : 0.5) * amount, Boolean(opt.hitColour));
    if (d.flame) {
      particles.emit({ x: sx, y: lift + 0.006, z: sz, life: 0.24, size: CH * 0.55 * amount * (opt.hitColour ? 0.6 : 1), grow: CH * 0.95 * amount * (opt.hitColour ? 0.6 : 1), color: hitC, to: opt.hitColour ? hitC : D.blast, add: 1, lit: 0.2, alpha: opt.hitColour ? 0.5 : 0.85, clip: "hit", turn: Math.random() * 6.3, fadeOut: 0.7 });
    }
    if (d.embers) {
      for (let i = 0; i < Math.round(10 * thin * amount); i += 1) {
        const a = Math.random() * Math.PI * 2;
        const speed = rand(0.1, 0.34);
        particles.emit({ x: sx, y: lift + 0.003, z: sz, vx: Math.cos(a) * speed, vy: rand(0.03, 0.16), vz: Math.sin(a) * speed, life: rand(0.14, 0.34), size: 0.003, color: hitC, add: 1, lit: 0.1, sheet: "spark", stretch: 24, drag: 5, gravity: 0.5 });
      }
    }
    if (d.smoke) {
      // Dust low on the ground: a ring running out, and a little smoke that hangs where the card was.
      const ring = 0.55 * amount;
      particles.emit({ x: card.pos.x, y: 0.0012, z: card.pos.z, life: 0.38, size: CH * 2.1 * (0.8 + ring * 0.4), grow: CH * 3.1 * (0.8 + ring * 0.4), color: this.C.dust, alpha: 0.6 * Math.min(1, ring + 0.2), sheet: "ring", flat: Math.max(0.35, Math.sin(this.pitch)), lit: 1 });
      for (let i = 0; i < Math.round(3 * thin); i += 1) {
        particles.emit({ x: card.pos.x + rand(-0.015, 0.015), y: 0.004, z: card.pos.z + rand(-0.02, 0.02), vx: WIND.x * 0.012, vy: 0.006, vz: WIND.z * 0.012, ax: WIND.x * 0.03, az: WIND.z * 0.03, drag: 1, life: rand(0.9, 1.3), size: 0.03, grow: 0.085, color: D.ashSmoke, to: D.ashSmokeEnd, alpha: rand(0.14, 0.22), lit: 1, clip: "wispy", from: Math.floor(Math.random() * clipFrames("wispy")), flat: Math.max(0.45, Math.sin(this.pitch)), turn: Math.random() * 6.3, spin: rand(-0.3, 0.3), fadeIn: 0.12, fadeOut: 0.7, delay: 0.06 });
      }
    }
    // Effects rework: the ground takes the blow too, a ring out from where the card broke (as in the lab).
    if (this.groundFit) this.ripple(sx, sz, 0.4 * amount, this.groundFit);
    const hold = Math.min(60, ms * 0.09);
    const hitFlash = opt.hitColour ? 0.18 : 0.75;
    this.tween(110, (k) => { u.uState.value.z = hitFlash * (1 - outQuad(k)); }, () => { u.uState.value.z = 0; });
    this.tween(ms, (k, dt) => {
      const t = (k * ms) / 1000;
      if (t * 1000 < hold) {
        // The held beat: the cracks open a hair before anything flies.
        const open = (t * 1000) / hold;
        for (const shard of shards) shard.mesh.position.set(shard.x + shard.vx * 0.012 * open, shard.y + shard.vy * 0.012 * open, shard.z);
        return;
      }
      for (const shard of shards) {
        if (shard.rest === null) {
          shard.vz -= 4 * dt;
          shard.x += shard.vx * dt;
          shard.y += shard.vy * dt;
          shard.z += shard.vz * dt;
          shard.angle += shard.spin * dt;
          shard.yaw += shard.yawSpin * dt;
          if (shard.z <= CT * 0.5 && shard.vz < 0) {
            // Down: it lies flat, whichever face is nearer, and slides to a stop.
            shard.z = CT * 0.5;
            shard.rest = Math.round(shard.angle / Math.PI) * Math.PI;
          }
        } else {
          const slow = Math.exp(-14 * dt);
          shard.vx *= slow;
          shard.vy *= slow;
          shard.x += shard.vx * dt;
          shard.y += shard.vy * dt;
          shard.angle += (shard.rest - shard.angle) * toward(dt, 0.035);
        }
      }
      pose();
      // They fade into the ground over the last part.
      const fade = clamp01((k - 0.5) / 0.5);
      u.uState.value.y = 1 - fade * fade * (3 - 2 * fade);
      if (k > 0.72) for (const shard of shards) shard.mesh.castShadow = false;
    }, () => {
      this.undo.delete(clear);
      clear();
      end();
    });
  }

  // ---- 5. The world reacts ----

  /**
   * A board wipe: the painting darkens for a beat, then the flash, one real explosion low over the field, and the light
   * comes back. `kill` is called at the flash; the deaths follow it.
   */
  wipe(count: number, at: THREE.Vector3, fitted: THREE.Matrix4, kill: () => void): void {
    const s = this.S();
    const total = Math.min(1500, s.react.wipeMs);
    const dimMs = total * 0.2;
    const quiet = this.calm();
    this.E().onWipe?.("dim");
    this.tween(dimMs, (k) => { this.wipeDim = lerp(1, 0.28, outCubic(k)); }, () => {
      this.E().onWipe?.("flash");
      if (!quiet) {
        this.flashAt(at.x, 0.16, at.z, "#fff4dc", 2.4);
        const wide = Math.min(0.56, 0.26 + count * 0.025);
        this.particles.emit({ x: at.x, y: 0.03, z: at.z, life: 0.88, size: wide * 0.7, grow: wide * 1.1, color: this.D.blast, to: new THREE.Color(this.world.hot), alpha: 0.3, add: 1, lit: 0.6, clip: "blast", from: 3, turn: this.rand(-0.4, 0.4), flat: Math.max(0.6, Math.sin(this.pitch)), fadeIn: 0.03, fadeOut: 0.55 });
        this.nudge(0.004);
        this.ripple(at.x, at.z, 1.2, fitted);
        this.flare(1);
        this.tween(260, (k) => { this.wipeDim = lerp(1.7, 1, outQuad(k)); }, () => { this.wipeDim = 1; });
      } else this.tween(300, (k) => { this.wipeDim = lerp(0.28, 1, k); }, () => { this.wipeDim = 1; });
      kill();
    });
  }

  /** How many seconds a board wipe waits before its flash: the deaths start then. */
  wipeDelayMs(): number {
    return Math.min(1500, this.S().react.wipeMs) * 0.2;
  }

  // ---- The frame ----

  /** Advances every effect by `dt` seconds. `cards` are the cards on the ground, for their soft shadows in the air. */
  update(dt: number, cards: Iterable<FxCard>, plateMap: [number, number, number, number]): void {
    const s = this.S();
    const quiet = this.calm();
    this.time += dt;
    // A frame drawn at the idle rate (painted.ts) says nothing about how fast the device is.
    if (!this.idle) this.frameAvg += (Math.min(dt, 0.1) - this.frameAvg) * 0.05;
    const t = quiet ? 0 : this.time;

    // Tweens. One added while these run starts on the next frame.
    for (let i = 0, n = this.tweens.length; i < n; i += 1) {
      const one = this.tweens[i];
      if (one.delay > 0) {
        one.delay -= dt;
        if (one.delay > 0) continue;
      } else one.t += dt;
      const k = Math.min(1, one.t / one.d);
      one.step?.(k, dt);
      if (k >= 1) {
        one.d = -1;
        one.done?.();
      }
    }
    for (let i = this.tweens.length - 1; i >= 0; i -= 1) if (this.tweens[i].d < 0) this.tweens.splice(i, 1);

    // The camera's knock.
    this.knockY = 0;
    if (this.knock.t < 1) {
      this.knock.t = Math.min(1, this.knock.t + dt / 0.24);
      this.knockY = -this.knock.amp * kick(this.knock.t) * 2.2;
    }

    // Soft shadows of cards in the air, then the squashes under landings.
    let blot = 0;
    for (const card of cards) {
      const p = card.pos;
      const h = p.y - 0.0016;
      if (!card.air || card.opacity < 0.5 || h > 0.36 || blot >= this.blots.length) continue;
      const b = this.blots[blot];
      blot += 1;
      const plane = Math.min(0.0045, p.y - 0.0004);
      const drop = (p.y - plane) / this.sunFrom.y;
      b.mesh.visible = true;
      b.mesh.position.set(p.x - this.sunFrom.x * drop, plane, p.z - this.sunFrom.z * drop);
      b.mesh.rotation.set(-Math.PI / 2, card.turn, 0);
      b.mesh.scale.setScalar(card.scale * (1 + h * 1.2));
      b.u.uSoft.value = 0.0012 + h * 0.14;
      b.u.uOpacity.value = 0.6 / (1 + h * 9);
    }
    for (let i = this.squashes.length - 1; i >= 0; i -= 1) {
      const q = this.squashes[i];
      q.t += dt;
      if (q.t > 0.09 || quiet) {
        this.squashes.splice(i, 1);
        continue;
      }
      if (blot >= this.blots.length) continue;
      const b = this.blots[blot];
      blot += 1;
      const k = q.t / 0.09;
      b.mesh.visible = true;
      b.mesh.position.set(q.x, 0.0008, q.z);
      b.mesh.rotation.set(-Math.PI / 2, q.turn, 0);
      b.mesh.scale.setScalar(q.scale * (1.1 + 0.1 * k));
      b.u.uSoft.value = 0.004 + 0.008 * k;
      b.u.uOpacity.value = 0.75 * (1 - k);
    }
    for (let i = blot; i < this.blots.length; i += 1) this.blots[i].mesh.visible = false;

    // Marks on the ground: held by the death that made them, then cooling and fading.
    for (const mark of this.scorches) {
      if (!mark.live) continue;
      if (!mark.held) {
        mark.t += dt;
        const k = clamp01(mark.t / mark.fade);
        mark.amount = mark.peak * (1 - k * k * (3 - 2 * k));
        mark.heat *= Math.exp(-dt / 0.45);
        if (k >= 1) {
          mark.live = false;
          mark.mesh.visible = false;
        }
      }
      mark.u.uAmount.value = mark.amount;
      mark.u.uHeat.value = mark.heat;
    }

    // Lamps and the ripple.
    this.fireBoost *= Math.exp(-dt / 0.22);
    this.flashPower *= Math.exp(-dt / 0.13);
    if (this.flashPower < 0.004) this.flashPower = 0;
    for (let i = 0; i < 2; i += 1) {
      if (this.ripples[i].z < 0) continue;
      this.rippleTime[i].t += dt;
      this.ripples[i].z = this.rippleTime[i].t >= this.rippleTime[i].d ? -1 : this.rippleTime[i].t / this.rippleTime[i].d;
    }

    // The ambient layer: motes of ash or dust drifting through the light, and the odd ember off the fire.
    this.particles.setCap(s.particles.cap);
    setParticleLight(this.particles, s.particles.lit);
    this.particles.setPlateMap(...plateMap);
    if (s.react.ambient && !quiet) {
      const want = Math.round(s.react.density * 140);
      const z0 = this.view.z0;
      for (let i = 0; i < 2 && this.particles.ambient() < want; i += 1) {
        if (Math.random() < 0.15) {
          const [fx, fz] = this.firePoint;
          this.particles.emit({ x: fx + this.rand(-0.01, 0.01), y: 0.03, z: fz + this.rand(-0.01, 0.01), vx: this.rand(-0.012, 0.02), vy: this.rand(0.02, 0.05), vz: this.rand(-0.01, 0.01), life: this.rand(3, 6), size: this.rand(0.002, 0.0035), grow: 0.001, color: this.C.fire, add: 1, lit: 0.2, fadeIn: 0.3, ambient: true });
        } else {
          this.particles.emit({ x: this.view.x0 + this.rand(-0.6, 0.6), y: this.rand(0.01, 0.24), z: z0 + this.rand(-0.32, 0.26), vx: this.rand(0.004, 0.014), vy: this.rand(-0.003, 0.004), vz: this.rand(-0.004, 0.004), life: this.rand(5, 9), size: this.rand(0.0022, 0.0055), color: this.world.key === "drevan" ? this.C.sun : this.C.mote, alpha: this.rand(0.4, 0.85), add: 0.7, lit: 1, fadeIn: 1.4, ambient: true });
        }
      }
    }
    this.particles.update(dt);
    this.dust.update(dt, this.camera);
    // The frustum the rework asks about (which cards the viewer can see), then the rework itself.
    this.frustum.setFromProjectionMatrix(this.viewMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    this.rework.update(dt, this.time);
    this.shaftU.uTime.value = t;
    this.shaftU.uPower.value = s.react.shaftPower;
    this.shafts[0].visible = s.react.shafts !== "off" && !quiet;
    this.shafts[1].visible = s.react.shafts === "two" && !quiet;
  }

  /** Where the painted fire burns on the ground, for the ambient embers. Set by the stage. */
  firePoint: [number, number] = [0, 0];

  /** Whether the hot ground should shimmer this frame. */
  shimmer(): number {
    return this.S().react.shimmer && this.world.key === "wasteland" && !this.calm() ? 1 : 0;
  }

  dispose(): void {
    for (const one of [...this.undo]) one();
    this.undo.clear();
    this.tweens.length = 0;
    this.particles.dispose();
    this.dust.dispose();
    this.rework.dispose();
    this.warm.material.dispose();
    for (const thing of this.owned) thing.dispose();
    // Meshes made here live in the stage's scene; the stage disposes their geometry and materials with the scene.
  }
}

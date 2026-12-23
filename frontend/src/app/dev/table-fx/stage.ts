/*
 * The effects lab's scene. The world is the table-plate study's: a painting thrown onto real ground from a solved
 * camera, real cards lit by one sun that agrees with the painting, the painting's own light soaked into the cards,
 * a fire lamp and a spell-flash lamp. On top of that, every effect the lab offers: card weight, travelling damage,
 * leaving play, the world reacting, the stack, living card art.
 *
 * Rules kept here: nothing moves unless an event started it (the ambient air is the one switchable exception);
 * every motion goes through a named easing curve with a duration from the settings; the pointer never touches
 * React; everything made here is disposed in dispose().
 */

import * as THREE from "three";
import { CARDS, type LabCard } from "../table-lab/mock";
import { CH, CT, CW, cardSlab } from "../table-light/TableLight";
import { depthFor, makeFace, resetFace, type Face, type SharedLight } from "@/components/play/table/fx/cardFace";
import { clamp01, hump, inOutCubic, inPow, inQuad, kick, lerp, outBack, outCubic, outQuad, toward } from "@/components/play/table/fx/ease";
import { createDust, dustClipFor } from "@/components/play/table/fx/dust";
import { createSpells, spellLight } from "@/components/play/table/fx/spells";
import { clipFrames, createParticles, setParticleLight } from "@/components/play/table/fx/particles";
import { MANA_LIGHT, type PlayVariant, type FxEvents, type FxSettings, type ManaKey } from "./settings";
// The effects rework lives in the shared modules the game table plays (approved by the owner); the lab drives the
// same code, so the two cannot drift. The older dust and the rendered spells stay here as "Current".
import { createRework, darkPair, type ReworkCard, type ReworkKind } from "@/components/play/table/fx/rework";
import { cutCard } from "@/components/play/table/fx/shards";
import { addSpellFace, ASH_LINE, type SpellFaceUniforms } from "@/components/play/table/fx/spellFace";
import { BOARD, BOARD_MORE, DRAWS, LAYOUT, PLATE_H, PLATE_W, ROWS, ROW_Z, SPELLS, find, ground, type Row, type Slot, type View, type World } from "./world";

/** The lab's old landing smoke (footage from each edge), replaced by the rendered dust clip. */
const OLD_SMOKE = false;

export interface StageOptions {
  box: HTMLDivElement;
  /** Where the power and toughness tabs are drawn: a layer over the canvas, the same size. */
  overlay: HTMLDivElement;
  world: World;
  view: View;
  settings: { current: FxSettings };
  events: { current: FxEvents };
  /** A drawn card has reached the hand. */
  onDrawn: (name: string) => void;
  /** Frame time text, a few times a second. */
  onReadout: (text: string) => void;
}

/**
 * Frame times since perfMark(). `mean`, `worst` and `over20` come from the frame times the browser reports (one per
 * screen refresh, so a missed refresh shows as a doubled gap); `worstReal` and `over20Real` from the real clock at
 * the moment the frame's script starts, which also carries the browser's own scheduling jitter.
 */
export interface PerfStats { frames: number; mean: number; worst: number; over20: number; worstReal: number; over20Real: number; workMean: number; workWorst: number; particles: number }

export interface StageApi {
  /** Play a card from the hand. `at` is where it leaves from, in client pixels. */
  play: (name: string, at: { x: number; y: number } | null) => void;
  resolve: () => void;
  tap: () => void;
  draw: () => void;
  /** `pick`: for still frames, the index of the creature to aim at (see creatures()). */
  bolt: (toPlayer: boolean, pick?: number) => void;
  creatures: () => string[];
  destroy: () => void;
  exile: () => void;
  wipe: () => void;
  inspect: () => void;
  stress: () => void;
  reset: () => void;
  stackSize: () => number;
  perfMark: () => void;
  perfRead: () => PerfStats;
  /** For still frames: stop the clock, then step it by hand. */
  freeze: (on: boolean) => void;
  step: (ms: number) => void;
  dispose: () => void;
}

interface Pose { x: number; y: number; z: number; turn: number; tiltX: number; tiltZ: number; scale: number }
type Zone = "row" | "commander" | "library" | "grave" | "exile" | "stack" | "air" | "leaving" | "look";

interface Card {
  card: LabCard | null;
  zone: Zone;
  row: Row | null;
  tapped: boolean;
  pivot: THREE.Group;
  mesh: THREE.Mesh;
  face: Face;
  /** Where it is now, and where the board wants it. */
  p: Pose;
  home: Pose;
  jitter: number;
  /** An effect owns its place (or just its turn); otherwise it eases home. */
  own: boolean;
  ownTurn: boolean;
  /** Off the ground: it throws a soft shadow of its own in place of the sun's sharp one. */
  air: boolean;
  lift: number;
  extraY: number;
  punch: number;
  shake: { t: number; dx: number; dz: number; amp: number } | null;
  pt: [number, number] | null;
  damage: number;
  tab: HTMLDivElement | null;
  tabPunch: number;
  tabKey: string;
  /** Rework (lab only): the spell layer of whichever face the card wears now, and of its own face. */
  spell: SpellFaceUniforms;
  baseSpell: SpellFaceUniforms;
  /** Rework (lab only): a reaction added to the card's tilt and height. */
  kick: { x: number; z: number; y: number };
  /** Rework: an ash death's letting-go line in the spell's colour. */
  ashLine: THREE.Color | null;
}

interface Tween { t: number; d: number; delay: number; step: ((k: number, dt: number) => void) | null; done: (() => void) | null }

const GROUND = 0.0016;
const STEP = CT + 0.0003;
const INK = "#efe9dd";

export function createStage(o: StageOptions): StageApi {
  const { box, overlay, world, view } = o;
  const S = () => o.settings.current;
  const E = () => o.events.current;
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  /** Reduced motion: effects become fades, with no shake, no ripple, no flying. */
  const calm = () => S().reducedMotion || motionQuery.matches;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.style.display = "block";
  renderer.domElement.style.touchAction = "none";
  box.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pitch = (view.pitch * Math.PI) / 180;
  const camera = new THREE.PerspectiveCamera((2 * Math.atan(PLATE_H / 2 / view.focal) * 180) / Math.PI, PLATE_W / PLATE_H, 0.01, 20);
  camera.position.set(view.x0, view.height, 0);
  camera.rotation.set(-pitch, 0, 0);
  // The camera's own up. With the world's up, a view from almost straight above (Drevan, 86 degrees) twists by
  // several degrees as soon as the camera leans sideways; the table-plate study has that twist.
  camera.up.set(0, Math.cos(pitch), -Math.sin(pitch));
  const z0 = view.z0;
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  // The camera the painting was fitted to. The painting is thrown from it onto the ground, so when the live camera
  // leans or is knocked, ground and cards shift by different amounts, as real depth would.
  const fitted = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const aim = new THREE.Vector3(view.x0, 0, -view.height / Math.tan(pitch));
  /** The tilt that turns a card lying on the ground to face the camera. */
  const FACING = Math.PI / 2 - pitch;

  const textures: THREE.Texture[] = [];
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin("anonymous");
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const load = (url: string, colour: boolean, done?: () => void): THREE.Texture => {
    const texture = loader.load(url, done);
    texture.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texture.anisotropy = anisotropy;
    textures.push(texture);
    return texture;
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Light that agrees with the painting: one sun, a soft fill, the fire, and the lamp a spell flashes.
  const sunFrom = new THREE.Vector3(...world.sun.from);
  const sky = new THREE.DirectionalLight(world.sun.color, world.sun.power);
  sky.position.set(view.x0 + sunFrom.x, sunFrom.y, z0 + sunFrom.z);
  sky.target.position.set(view.x0, 0, z0);
  sky.castShadow = true;
  sky.shadow.mapSize.set(4096, 4096);
  const sc = sky.shadow.camera;
  sc.left = -0.6; sc.right = 0.6; sc.top = 0.5; sc.bottom = -0.5; sc.near = 0.3; sc.far = 4;
  sky.shadow.bias = -0.0002;
  sky.shadow.normalBias = 0.0006;
  sky.shadow.radius = 2.5;
  scene.add(sky, sky.target);
  scene.add(new THREE.HemisphereLight(world.fill[0], world.fill[1], world.fill[2]));
  const [fx, fz] = ground(view, view.fire[0], view.fire[1]);
  const fire = new THREE.PointLight(world.fire, 0.16, 1.4, 2);
  fire.position.set(fx, 0.05, fz);
  scene.add(fire);
  const heat = new THREE.PointLight("#ff3a22", world.heat, 0.9, 2);
  heat.position.set(0.3, 0.03, z0 + 0.24);
  scene.add(heat);
  const flash = new THREE.PointLight("#ffffff", 0, 0.32, 2);
  scene.add(flash);
  let flashPower = 0;
  /** Rework: the lamp was last taken by a local light (floor only, shorter reach, not raised over the cards). */
  let flashLocal = false;
  const flashPos = new THREE.Vector3(0, 0.05, z0);
  const flashColour = new THREE.Color("#ffffff");
  let fireBoost = 0;
  let shadowsDirty = true;

  // ---------------------------------------------------------------------------------------------------------------
  // The painting as ground, with the study's relighting. Added: the whole painting can dim, a ripple can push the
  // lookup outward around a point for a moment, and hot ground can shimmer.
  const plateMap = load(view.plate, true, () => { land.visible = true; });
  const mapsMap = load(view.plate.replace(".jpg", "-maps.jpg"), false);
  const glowsMap = load(view.plate.replace(".jpg", "-glow.jpg"), false);
  const ripples = [new THREE.Vector4(0, 0, -1, 0), new THREE.Vector4(0, 0, -1, 0)];
  const rippleTime = [{ t: 0, d: 0.2 }, { t: 0, d: 0.2 }];
  let rippleNext = 0;
  const shade = {
    uPlate: { value: plateMap }, uMaps: { value: mapsMap }, uGlows: { value: glowsMap }, uFitted: { value: fitted },
    uEye: { value: new THREE.Vector3() }, uTime: { value: 0 }, uRelight: { value: 1 }, uGlowing: { value: world.glow },
    uFire: { value: new THREE.Vector3(fx, 0.06, fz) }, uFireColor: { value: new THREE.Color(world.fire) }, uFirePower: { value: 1 },
    uFlash: { value: new THREE.Vector3(0, 0.05, z0) }, uFlashColor: { value: new THREE.Color("#ffffff") }, uFlashPower: { value: 0 }, uFlashWall: { value: 1 }, uFlashReach: { value: 0.2 },
    uSun: { value: sunFrom.clone().normalize() }, uSunColor: { value: new THREE.Color(world.sun.color) },
    uDim: { value: 1 }, uRip: { value: ripples }, uShimmer: { value: 0 },
  };
  const surface = (right: THREE.Vector3, up: THREE.Vector3, out: THREE.Vector3) => new THREE.ShaderMaterial({
    uniforms: { ...shade, uRight: { value: right }, uUp: { value: up }, uOut: { value: out } },
    vertexShader: "uniform mat4 uFitted;\nvarying vec4 vAt;\nvarying vec3 vWorld;\nvoid main() {\n  vec4 world = modelMatrix * vec4(position, 1.0);\n  vWorld = world.xyz;\n  vAt = uFitted * world;\n  gl_Position = projectionMatrix * viewMatrix * world;\n}",
    fragmentShader: `
      uniform sampler2D uPlate; uniform sampler2D uMaps; uniform sampler2D uGlows;
      uniform vec3 uEye; uniform float uTime; uniform float uRelight; uniform float uGlowing;
      uniform vec3 uFire; uniform vec3 uFireColor; uniform float uFirePower;
      uniform vec3 uFlash; uniform vec3 uFlashColor; uniform float uFlashPower; uniform float uFlashWall; uniform float uFlashReach;
      uniform vec3 uSun; uniform vec3 uSunColor;
      uniform vec3 uRight; uniform vec3 uUp; uniform vec3 uOut;
      uniform float uDim; uniform vec4 uRip[2]; uniform float uShimmer;
      varying vec4 vAt; varying vec3 vWorld;
      vec3 lamp(vec3 at, vec3 colour, float power, float reach, vec3 base, vec3 n, vec3 eye, float rough) {
        vec3 to = at - vWorld;
        float d = length(to);
        to /= d;
        float fall = power / (1.0 + (d * d) / (reach * reach));
        float shine = pow(max(dot(n, normalize(to + eye)), 0.0), mix(90.0, 6.0, rough)) * (1.0 - rough);
        return colour * fall * (base * max(dot(n, to), 0.0) * 2.2 + shine * 0.5);
      }
      void main() {
        vec2 uv = vAt.xy / vAt.w * 0.5 + 0.5;
        float crest = 0.0;
        // Impact ripple: a ring runs outward from a point and drags the painting with it as it passes.
        for (int i = 0; i < 2; i += 1) {
          vec4 r = uRip[i];
          if (r.z >= 0.0) {
            vec2 d = (uv - r.xy) * vec2(${(PLATE_W / PLATE_H).toFixed(4)}, 1.0);
            float len = max(length(d), 0.0001);
            float ring = exp(-pow((len - (0.05 + r.z * 0.15)) / 0.024, 2.0)) * pow(1.0 - r.z, 1.5);
            uv += (d / len) * vec2(${(PLATE_H / PLATE_W).toFixed(4)}, 1.0) * ring * r.w * 0.012;
            crest += ring * r.w;
          }
        }
        if (uShimmer > 0.0) {
          float hotGround = texture2D(uGlows, uv).r;
          uv += uShimmer * (0.25 + 2.0 * hotGround) * 0.0011 * vec2(sin(uv.y * 170.0 + uTime * 2.6), sin(uv.x * 110.0 - uTime * 2.1) * 0.6);
        }
        vec3 base = texture2D(uPlate, uv).rgb;
        vec3 m = texture2D(uMaps, uv).rgb;
        vec2 tilt = m.xy * 2.0 - 1.0;
        vec3 n = normalize(uRight * tilt.x + uUp * tilt.y + uOut * sqrt(max(0.0, 1.0 - dot(tilt, tilt))));
        vec3 eye = normalize(uEye - vWorld);
        vec3 added = lamp(uFire, uFireColor, uFirePower, 0.22, base, n, eye, m.b);
        // A local lamp (the reworked spells) lights the floor only, never the wall and sky behind it.
        added += lamp(uFlash, uFlashColor, uFlashPower, uFlashReach, base, n, eye, m.b) * mix(uFlashWall, 1.0, step(0.5, uOut.y));
        added += uSunColor * pow(max(dot(n, normalize(uSun + eye)), 0.0), mix(120.0, 10.0, m.b)) * (1.0 - m.b) * 0.35;
        vec3 extra = texture2D(uGlows, uv).rgb;
        added *= mix(0.35, 1.0, extra.g);
        float hot = extra.r * uGlowing;
        added += base * hot * (0.9 + 0.9 * sin(uTime * 1.3 + vWorld.x * 9.0 + vWorld.z * 7.0));
        gl_FragColor = vec4((base * (1.0 + crest * 0.35)) * uDim + added * uRelight, 1.0);
        #include <colorspace_fragment>
      }`,
    depthWrite: false,
  });
  const land = new THREE.Group();
  land.visible = false;
  const back = view.wall === undefined ? -9 : ground(view, PLATE_W / 2, view.wall)[1];
  const flatGround = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.5 - back), surface(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)));
  flatGround.rotation.x = -Math.PI / 2;
  flatGround.position.set(view.x0, -0.0006, (1.5 + back) / 2);
  flatGround.renderOrder = -2;
  land.add(flatGround);
  if (view.wall !== undefined) {
    const upright = new THREE.Mesh(new THREE.PlaneGeometry(12, 6), surface(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)));
    upright.position.set(view.x0, 3 - 0.0006, back);
    upright.renderOrder = -2;
    land.add(upright);
  }
  scene.add(land);

  // The invisible ground that only catches the sun's shadows. Its darkness follows the card shadow setting.
  const floorShade = new THREE.ShadowMaterial({ opacity: 0.62, color: "#02060a" });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), floorShade);
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = z0;
  floor.receiveShadow = true;
  scene.add(floor);

  // ---------------------------------------------------------------------------------------------------------------
  // The painting lights the cards (and the particles): a small blurred copy of the plate, sampled at the same spot
  // on screen.
  const glow = document.createElement("canvas");
  glow.width = 364;
  glow.height = 204;
  const glowMap = new THREE.CanvasTexture(glow);
  glowMap.colorSpace = THREE.SRGBColorSpace;
  textures.push(glowMap);
  let soaking = false;
  const lit: SharedLight = { uGlow: { value: glowMap }, uSize: { value: new THREE.Vector2(1, 1) }, uMean: { value: new THREE.Vector3(1, 1, 1) }, uSoak: { value: 0 }, uDim: { value: 1 }, uClamp: { value: new THREE.Vector2(0.25, 1.9) }, uAmbient: { value: 0 } };
  const source = new Image();
  source.onload = () => {
    const g = glow.getContext("2d", { willReadFrequently: true });
    if (!g) return;
    g.filter = "blur(5px)";
    g.drawImage(source, -12, -12, glow.width + 24, glow.height + 24);
    g.filter = "none";
    const data = g.getImageData(90, 60, 184, 110).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c += 1) sum[c] += (data[i + c] / 255) ** 2.2;
    const n = data.length / 4;
    const grey = (sum[0] + sum[1] + sum[2]) / (3 * n);
    lit.uMean.value.set(grey * 0.45 + (sum[0] / n) * 0.55, grey * 0.45 + (sum[1] / n) * 0.55, grey * 0.45 + (sum[2] / n) * 0.55);
    soaking = true;
    glowMap.needsUpdate = true;
  };
  source.src = view.plate;

  // The painting as surroundings, for the gloss on a card and the foil.
  /** The shine on card faces: the card gloss setting (0.25 at the designed look). */
  const gloss = () => S().cards.cardGloss;
  const pmrem = new THREE.PMREMGenerator(renderer);
  let around: THREE.Texture | null = null;
  let gone = false;
  loader.load(world.plates[world.plates.length - 1].plate, (wide) => {
    if (gone) { wide.dispose(); return; }
    wide.mapping = THREE.EquirectangularReflectionMapping;
    wide.colorSpace = THREE.SRGBColorSpace;
    around = pmrem.fromEquirectangular(wide).texture;
    wide.dispose();
    for (const one of cards) {
      one.face.material.envMap = around;
      one.face.material.needsUpdate = true;
    }
    warm.material.envMap = around;
    warm.material.needsUpdate = true;
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Particles, bolts, soft shadows, light shafts.
  const particles = createParticles(lit);
  scene.add(particles.mesh);
  const tint = (hex: string) => new THREE.Color(hex);
  const C = {
    fire: tint(world.fire), white: tint("#ffffff"), ash: tint("#3a3632"), dust: tint(world.key === "drevan" ? "#cdb596" : "#c4d2cf"),
    smoke: tint("#1a1715"), air: tint(world.air), sun: tint(world.sun.color), mote: tint("#cfe6e2"),
  };
  // Landing dust: Eregion's own rendered clip (flat from above, standing across the field), as on the game table.
  const groundDust = createDust(scene, lit, dustClipFor(view.pitch), C.dust, 0.7, true);
  // Travelling damage as the rendered spells (Spell: Dark, Lightning, Freeze), as on the game table.
  const spells = createSpells(scene, lit, view.pitch);
  const rand = (a: number, b: number) => a + Math.random() * (b - a);
  // Rework, step 1 (lab only): the reworked dust and spells, chosen per effect beside the current ones.
  const dustLab = createDust(scene, lit, dustClipFor(view.pitch), C.dust);
  // What the layered deaths are coloured with: the world's fire, soot that the fire still lights, cold ash.
  const D_ = {
    flame: tint("#ffffff").lerp(tint(world.fire), 0.4), flameEnd: tint(world.hot).multiplyScalar(0.55),
    soot: tint("#262321"), sootLit: tint("#6f6761").lerp(tint(world.fire), 0.07),
    spark: tint("#ffc878"), sparkEnd: tint("#7a1404"),
    ash: tint("#161616"), ashPale: tint("#77797c"), ashSmoke: tint("#8d9093"), ashSmokeEnd: tint("#3c3d40"),
    cold: tint("#e6f2ff"), coldEnd: tint("#7fb4ff"), hit: tint("#fff1dc").lerp(tint(world.hot), 0.25), blast: tint("#fff2e0").lerp(tint(world.fire), 0.7),
  };
  // A slight wind along the ground, the way the sun's light travels; and what "rising" means from this camera:
  // partly up, partly away up the screen, so smoke climbs in the picture from above as well as from the side.
  const windLong = Math.hypot(sunFrom.x, sunFrom.z) || 1;
  const WIND = { x: -sunFrom.x / windLong, z: -sunFrom.z / windLong };
  const RISE = { y: 0.5, z: -0.85 * Math.sin(pitch) };
  const rework = createRework({
    scene, camera, particles, pitch, wind: WIND, rise: RISE, env: () => around, settings: () => S().rework,
    lamp: (x, y, z, colour, power) => flashAt(x, y, z, colour, power, true),
    dirty: () => { shadowsDirty = true; },
    calm,
  });
  /** The shared rework's view of a lab card: the same objects, read live (its pose, the face it wears, its recoil). */
  const rwCards = new WeakMap<Card, ReworkCard>();
  const rwCard = (one: Card): ReworkCard => {
    let made = rwCards.get(one);
    if (!made) {
      made = { get pos() { return one.p; }, get turn() { return one.p.turn; }, get scale() { return one.p.scale; }, get spell() { return one.spell; }, kick: one.kick };
      rwCards.set(one, made);
    }
    return made;
  };

  interface Ribbon { mesh: THREE.Mesh; at: THREE.BufferAttribute; u: { uColor: { value: THREE.Color }; uHead: { value: number }; uTail: { value: number }; uAlpha: { value: number }; uBeam: { value: number }; uTime: { value: number } }; busy: boolean }
  const ribbons: Ribbon[] = [];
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
    ribbons.push({ mesh, at, u, busy: false });
  }
  const takeRibbon = (): Ribbon | null => {
    const free = ribbons.find((one) => !one.busy) ?? null;
    if (free) { free.busy = true; free.mesh.visible = true; }
    return free;
  };
  const freeRibbon = (ribbon: Ribbon | null) => {
    if (!ribbon) return;
    ribbon.busy = false;
    ribbon.mesh.visible = false;
  };
  const side = new THREE.Vector3();
  const along = new THREE.Vector3();
  const toEye = new THREE.Vector3();
  /** Stretch a ribbon between two points, turned to face the camera. */
  const layRibbon = (ribbon: Ribbon, a: THREE.Vector3, b: THREE.Vector3, width: number) => {
    along.subVectors(b, a);
    toEye.copy(camera.position).sub(a).addScaledVector(along, -0.5);
    side.crossVectors(along, toEye).normalize().multiplyScalar(width / 2);
    ribbon.at.setXYZ(0, a.x - side.x, a.y - side.y, a.z - side.z);
    ribbon.at.setXYZ(1, b.x - side.x, b.y - side.y, b.z - side.z);
    ribbon.at.setXYZ(2, b.x + side.x, b.y + side.y, b.z + side.z);
    ribbon.at.setXYZ(3, a.x + side.x, a.y + side.y, a.z + side.z);
    ribbon.at.needsUpdate = true;
  };

  // The shadow of a card in the air: a card-shaped blot that lies just over the board, slides away from the card
  // along the sun's direction, and grows softer and fainter with height. Also the one-frame squash under a slam.
  interface Blot { mesh: THREE.Mesh; u: { uSoft: { value: number }; uOpacity: { value: number } } }
  const blots: Blot[] = [];
  const blotShape = new THREE.PlaneGeometry(CW * 3, CH * 3);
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
    blots.push({ mesh, u });
  }
  const squashes: Array<{ x: number; z: number; turn: number; t: number }> = [];

  // What the wet ground mirrors of a card held above it: the card's dark underside, slid the way a reflection is.
  const underMap = load("/dev-lab/table/back.jpg", true);
  const mirrorShape = new THREE.PlaneGeometry(CW, CH);
  const mirrors: THREE.Mesh[] = [];
  for (let i = 0; i < 8; i += 1) {
    const mesh = new THREE.Mesh(mirrorShape, new THREE.MeshBasicMaterial({ map: underMap, color: "#5a5a5a", transparent: true, opacity: 0, depthWrite: false }));
    mesh.rotation.order = "YXZ";
    mesh.renderOrder = -1;
    mesh.visible = false;
    scene.add(mesh);
    mirrors.push(mesh);
  }

  // What a death leaves on the ground: a dark mark the shape of the card with a soft broken edge, thin glowing veins
  // while it is hot, fading over seconds. Ash leaves a paler smudge. Drawn under the cards, over the painting.
  interface Scorch { mesh: THREE.Mesh; u: { uAmount: { value: number }; uHeat: { value: number }; uSeed: { value: number }; uTone: { value: THREE.Color } }; live: boolean; held: boolean; amount: number; peak: number; heat: number; t: number; fade: number }
  const scorches: Scorch[] = [];
  const scorchShape = new THREE.PlaneGeometry(CW * 1.8, CH * 1.7);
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
            // While it is hot the middle of the mark holds a faint glow, uneven, never a pattern.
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
    scorches.push({ mesh, u, live: false, held: false, amount: 0, peak: 0, heat: 0, t: 0, fade: 5 });
  }
  let scorchNext = 0;
  /** Lay a mark under a card. The effect that owns it sets `amount` and `heat` while it runs, then lets it go to fade. */
  const scorchAt = (x: number, z: number, turn: number, scale: number, tone: THREE.Color): Scorch => {
    const mark = scorches.find((one) => !one.live) ?? scorches[scorchNext % scorches.length];
    scorchNext += 1;
    mark.live = true; mark.held = true; mark.amount = 0; mark.heat = 0; mark.t = 0;
    mark.u.uTone.value.copy(tone);
    mark.u.uSeed.value = Math.random() * 60;
    mark.mesh.position.set(x, 0.0009, z);
    mark.mesh.rotation.set(-Math.PI / 2, turn, 0);
    mark.mesh.scale.setScalar(scale);
    mark.mesh.visible = true;
    return mark;
  };
  const scorchLetGo = (mark: Scorch | null, fadeMs: number) => {
    if (!mark) return;
    mark.held = false;
    mark.peak = mark.amount;
    mark.t = 0;
    mark.fade = Math.max(0.2, fadeMs / 1000);
  };

  // Light shafts: sheets of slowly drifting streaks hung along the sun's direction, added to what is behind them.
  const shaftU = { uTime: { value: 0 }, uPower: { value: 0.5 }, uColor: { value: C.sun } };
  const shafts: THREE.Mesh[] = [];
  {
    const down = sunFrom.clone().normalize().negate();
    const forward = new THREE.Vector3(0, -Math.sin(pitch), -Math.cos(pitch));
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
        uniforms: { ...shaftU, uSeed: { value: seed } },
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
      scene.add(mesh);
      shafts.push(mesh);
    }
  }

  // Slow mist across the far ground, as in the study. It belongs to the ambient layer and goes with its switch.
  const soft = document.createElement("canvas");
  soft.width = 128;
  soft.height = 128;
  const sg = soft.getContext("2d");
  if (sg) {
    const fade = sg.createRadialGradient(64, 64, 0, 64, 64, 64);
    fade.addColorStop(0, "rgba(255,255,255,1)");
    fade.addColorStop(0.5, "rgba(255,255,255,0.35)");
    fade.addColorStop(1, "rgba(255,255,255,0)");
    sg.fillStyle = fade;
    sg.fillRect(0, 0, 128, 128);
  }
  const softMap = new THREE.CanvasTexture(soft);
  textures.push(softMap);
  const mists: THREE.Sprite[] = [];
  for (let i = 0; i < 9; i += 1) {
    const mist = new THREE.Sprite(new THREE.SpriteMaterial({ map: softMap, color: world.air, opacity: 0.08, depthWrite: false, toneMapped: false }));
    mist.scale.set(0.9 + (i % 3) * 0.3, 0.16, 1);
    mist.position.set(-1 + i * 0.26, 0.04 + (i % 2) * 0.03, z0 - 0.34 - (i % 4) * 0.12);
    scene.add(mist);
    mists.push(mist);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Time. Everything that moves is a tween: a duration, a curve applied inside `step`, and an end.
  const tweens: Tween[] = [];
  const tween = (ms: number, step: ((k: number, dt: number) => void) | null, done: (() => void) | null = null, delayMs = 0) => {
    tweens.push({ t: 0, d: Math.max(0.001, ms / 1000), delay: delayMs / 1000, step, done });
  };
  const after = (ms: number, done: () => void) => tween(1, null, done, ms);

  // ---------------------------------------------------------------------------------------------------------------
  // Cards.
  const slab = cardSlab();
  // What a card becomes while it dies: a plain sheet with enough corners to curl, level with the slab's top.
  const sheet = new THREE.PlaneGeometry(CW, CH, 10, 14);
  sheet.translate(0, 0, CT);
  /** Things a running death has made (a dying face, shards), undone here if the board is reset under it. */
  const undo = new Set<() => void>();
  const edge = new THREE.MeshStandardMaterial({ color: "#1b1a18", roughness: 0.8 });
  const noEdge = new THREE.MeshBasicMaterial({ visible: false });
  const maps = new Map<string, THREE.Texture>();
  const mapOf = (url: string) => {
    let map = maps.get(url);
    if (!map) {
      map = load(url, true);
      maps.set(url, map);
    }
    return map;
  };
  const BACK = "/dev-lab/table/back.jpg";
  // One dying face is in the scene from the start (a speck under the ground), so its program is compiled with the
  // page and the first death does not wait for it.
  const warm = makeFace(mapOf(BACK), lit, around, gloss(), true);
  addSpellFace(warm, true);
  const warmMesh = new THREE.Mesh(sheet, warm.material);
  warmMesh.rotation.x = -Math.PI / 2;
  warmMesh.position.set(view.x0, -0.4, z0);
  warmMesh.scale.setScalar(0.01);
  warmMesh.frustumCulled = false;
  warmMesh.receiveShadow = true;
  scene.add(warmMesh);
  const cards: Card[] = [];
  let count = 0;

  const put = (card: LabCard | null, zone: Zone, row: Row | null, tapped: boolean, at: Partial<Pose>): Card => {
    count += 1;
    const face = makeFace(mapOf(card ? card.full : BACK), lit, around, gloss());
    const spellU = addSpellFace(face, false);
    const mesh = new THREE.Mesh(slab, [face.material, edge]);
    mesh.rotation.x = -Math.PI / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const pivot = new THREE.Group();
    pivot.rotation.order = "XZY";
    pivot.add(mesh);
    scene.add(pivot);
    const jitter = zone === "row" ? (((count * 7) % 5) - 2) * 0.012 : 0;
    const p: Pose = { x: 0, y: GROUND, z: z0, turn: (tapped ? -Math.PI / 2 : 0) + jitter, tiltX: 0, tiltZ: 0, scale: 1, ...at };
    const pt = card && card.pt && zone !== "library" ? (card.pt.split("/").map(Number) as [number, number]) : null;
    const one: Card = {
      card, zone, row, tapped, pivot, mesh, face, p, home: { ...p }, jitter, own: false, ownTurn: false, air: false,
      lift: 0, extraY: 0, punch: 0, shake: null, pt, damage: 0, tab: null, tabPunch: 0, tabKey: "",
      spell: spellU, baseSpell: spellU, kick: { x: 0, z: 0, y: 0 }, ashLine: null,
    };
    if (pt) {
      const tab = document.createElement("div");
      tab.style.cssText = `position:absolute;left:0;top:0;transform-origin:100% 0;background:rgb(${world.deep});padding:0.42em 0.5em 0.2em;line-height:1;font-variant-numeric:tabular-nums;font-weight:400;color:${INK};white-space:nowrap;opacity:0;transition:opacity 120ms linear;will-change:transform`;
      overlay.appendChild(tab);
      one.tab = tab;
      writeTab(one);
    }
    cards.push(one);
    shadowsDirty = true;
    return one;
  };

  /** The tab's numbers: quiet as printed, the world's heat once damage has changed them. */
  function writeTab(one: Card): void {
    if (!one.tab || !one.pt) return;
    const hurt = one.damage > 0;
    const colour = hurt ? world.hot : INK;
    one.tab.replaceChildren();
    const power = document.createElement("span");
    power.textContent = String(one.pt[0]);
    const slash = document.createElement("span");
    slash.textContent = "/";
    slash.style.cssText = "opacity:0.5;margin:0 0.15em";
    const tough = document.createElement("span");
    tough.textContent = String(Math.max(0, one.pt[1] - one.damage));
    one.tab.append(power, slash, tough);
    one.tab.style.color = colour;
    one.tab.style.boxShadow = `0 0.2em 0.45em rgba(0,0,0,0.6)${hurt ? `, inset 0 -2px 0 ${world.hot}, 0 0.25em 0.7em -0.15em ${world.hot}` : ""}`;
  }

  const remove = (one: Card) => {
    const i = cards.indexOf(one);
    if (i >= 0) cards.splice(i, 1);
    scene.remove(one.pivot);
    one.face.material.dispose();
    if (one.face.u.uDepth.value instanceof THREE.CanvasTexture) one.face.u.uDepth.value.dispose();
    one.tab?.remove();
    if (hot === one) hot = null;
    shadowsDirty = true;
  };

  /** Spread each row about the middle. A row that would be too wide overlaps its cards rather than shrinking them. */
  const arrange = () => {
    for (const row of ROWS) {
      const inRow = cards.filter((one) => one.row === row);
      const gap = 0.013;
      const widths = inRow.map((one) => (one.tapped ? CH : CW));
      const span = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, inRow.length - 1);
      const squeeze = Math.min(1, LAYOUT.rowMax / span);
      let x = LAYOUT.rowX - (span * squeeze) / 2;
      inRow.forEach((one, i) => {
        one.home.x = x + (widths[i] * squeeze) / 2;
        one.home.z = z0 + ROW_Z[row];
        one.home.y = GROUND + (squeeze < 1 ? i * STEP : 0);
        one.home.turn = (one.tapped ? -Math.PI / 2 : 0) + one.jitter;
        one.home.scale = 1;
        one.home.tiltX = 0;
        one.home.tiltZ = 0;
        x += (widths[i] + gap) * squeeze;
      });
    }
  };

  const pile = { grave: 0, exile: 0 };
  const slotPose = ([x, dz, k]: Slot, level: number): Pose => ({ x: x + (level ? (((level * 5) % 3) - 1) * 0.0008 : 0), y: GROUND + level * STEP, z: z0 + dz, turn: 0, tiltX: 0, tiltZ: 0, scale: k });

  // The four slots: thin iron frames lying on the ground, lit by the scene's lights.
  const frameMap = load(world.frame.src, true);
  const frameShape = new THREE.PlaneGeometry((CW + 0.007) / world.frame.openX, (CH + 0.007) / world.frame.openY);
  const iron = new THREE.MeshStandardMaterial({ map: frameMap, transparent: true, alphaTest: 0.08, roughness: 0.55, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2 });
  iron.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, lit);
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "uniform sampler2D uGlow;\nuniform vec2 uSize;\nuniform vec3 uMean;\nuniform float uSoak;\nuniform float uDim;\nuniform vec2 uClamp;\nvoid main() {")
      .replace("#include <opaque_fragment>", "#include <opaque_fragment>\n  vec3 plateLight = clamp(texture2D(uGlow, gl_FragCoord.xy / uSize).rgb / uMean, uClamp.x, uClamp.y);\n  gl_FragColor.rgb *= max(mix(vec3(1.0), plateLight, uSoak), vec3(0.12)) * uDim;");
  };
  iron.customProgramCacheKey = () => "fx-iron";
  for (const [x, dz, k] of [LAYOUT.exile, LAYOUT.grave, LAYOUT.commander, LAYOUT.library]) {
    const frame = new THREE.Mesh(frameShape, iron);
    frame.rotation.x = -Math.PI / 2;
    frame.scale.set(k, k, 1);
    frame.position.set(x, 0.0004, z0 + dz);
    frame.receiveShadow = true;
    scene.add(frame);
  }

  const snap = (one: Card) => {
    Object.assign(one.p, one.home);
  };
  const populate = () => {
    for (const row of ROWS) {
      for (const [name, tapped] of [...BOARD[row], ...(S().crowded ? BOARD_MORE[row] : [])]) put(find(name), "row", row, Boolean(tapped), {});
    }
    arrange();
    put(find("Kaalia of the Vast"), "commander", null, false, slotPose(LAYOUT.commander, 0));
    for (let i = 0; i < 12; i += 1) put(null, "library", null, false, slotPose(LAYOUT.library, i));
    pile.grave = 0;
    pile.exile = 0;
    put(find("Wrath of God"), "grave", null, false, slotPose(LAYOUT.grave, 0));
    pile.grave = 1;
    for (const one of cards) {
      if (one.zone === "row") snap(one);
      else one.home = { ...one.p };
    }
  };
  populate();
  // Every card that can come from the hand or the library is loaded now, so none arrives as a black slab.
  for (const one of CARDS) mapOf(one.full);

  // ---------------------------------------------------------------------------------------------------------------
  // Small shared effects: the flash lamp, the fire's flare, the ripple, the camera's knock, dust.
  const flashAt = (x: number, y: number, z: number, colour: string, power: number, local = false) => {
    if (power < flashPower * 0.8) return; // A weaker flash does not steal the lamp from a stronger one.
    flashPos.set(x, y, z);
    flashColour.set(colour);
    flashPower = power;
    flashLocal = local;
  };
  const flare = (amount: number) => {
    if (!calm()) fireBoost = Math.max(fireBoost, amount * S().react.castFlare);
  };
  const scratch = new THREE.Vector3();
  const ripple = (x: number, z: number, amount: number) => {
    const s = S().ripple;
    if (s.variant === "off" || calm() || amount <= 0) return;
    scratch.set(x, 0, z).applyMatrix4(fitted);
    const slot = rippleNext;
    rippleNext = (rippleNext + 1) % 2;
    ripples[slot].set(scratch.x * 0.5 + 0.5, scratch.y * 0.5 + 0.5, 0, amount * s.intensity);
    rippleTime[slot].t = 0;
    rippleTime[slot].d = s.ms / 1000;
  };
  let knock = { t: 1, amp: 0 };
  const nudge = (amp: number) => {
    if (!calm()) knock = { t: 0, amp };
  };
  /** Dust thrown along the ground from a point: a ring (flipbook) and loose motes. */
  const dust = (x: number, z: number, amount: number, ring: boolean) => {
    if (calm()) return;
    if (ring) {
      particles.emit({ x, y: 0.0012, z, life: 0.38, size: CH * 2.1 * (0.8 + amount * 0.4), grow: CH * 3.1 * (0.8 + amount * 0.4), color: C.dust, alpha: 0.6 * Math.min(1, amount + 0.2), sheet: "ring", flat: Math.max(0.35, Math.sin(pitch)), lit: 1 });
    }
    const n = Math.round(4 + amount * 12);
    for (let i = 0; i < n; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const speed = rand(0.05, 0.16) * (0.5 + amount);
      particles.emit({
        x: x + Math.cos(a) * CW * 0.62, y: 0.0014, z: z + Math.sin(a) * CH * 0.62, vx: Math.cos(a) * speed, vy: rand(0.0, 0.012), vz: Math.sin(a) * speed,
        life: rand(0.25, 0.55), size: rand(0.004, 0.009), grow: rand(0.012, 0.022), color: C.dust, alpha: rand(0.12, 0.3), sheet: "smoke", drag: 5, lit: 1, turn: Math.random() * 6,
      });
    }
  };
  /**
   * A card slapped flat onto the ground squeezes the air out from under it. That air is what you see: the rendered
   * dust clip (components/play/table/fx/dust.ts) rolls out low from under the card and settles; grit jumps off the
   * ground at the edges and falls back. The old smoke footage run out from each edge is kept below, switched off.
   */
  const blast = (one: Card, amount: number, heavy: boolean) => {
    if (calm() || amount <= 0) return;
    const smokeFrames = clipFrames("wispy");
    const { x, z } = one.p;
    const rw = S().rework;
    if (rw.dust === "reworked") {
      dustLab.spawn(x, 0, z, one.p.turn, one.p.scale, amount, heavy, { size: rw.dustSize, lift: rw.dustLift, seconds: rw.dustTime });
      rework.landing(rwCard(one), amount);
    } else groundDust.spawn(x, 0, z, one.p.turn, one.p.scale, amount, heavy);
    const edges: Array<[number, number, number]> = OLD_SMOKE ? [[0, 0.5, 3], [0, -0.5, 3], [0.5, 0, 2], [-0.5, 0, 2]] : [];
    const out = new THREE.Vector3();
    for (const [eu, ev, count] of edges) {
      onCard(one, eu, ev, out);
      let nx = out.x - x;
      let nz = out.z - z;
      const nl = Math.hypot(nx, nz) || 1;
      nx /= nl;
      nz /= nl;
      const n = heavy ? count : Math.max(1, count - 1);
      for (let i = 0; i < n; i += 1) {
        const along = n === 1 ? 0 : ((i + rand(0.2, 0.8)) / n - 0.5) * 0.9;
        onCard(one, eu === 0 ? along : eu * 1.04, ev === 0 ? along : ev * 1.04, out);
        const speed = rand(0.22, 0.38) * (0.55 + 0.45 * amount) * (heavy ? 1.25 : 1);
        const side = rand(-0.25, 0.25);
        particles.emit({
          x: out.x, y: 0.0018, z: out.z,
          vx: (nx - nz * side) * speed, vy: rand(0.002, 0.008), vz: (nz + nx * side) * speed, drag: 5,
          life: rand(0.32, 0.48) * (heavy ? 1.15 : 1), size: CW * rand(0.16, 0.24), grow: CW * rand(0.5, 0.7) * (heavy ? 1.2 : 1),
          color: C.dust, alpha: (heavy ? 0.5 : 0.36) * Math.min(1, 0.4 + amount * 0.6), add: 0, lit: 1,
          clip: "wispy", from: Math.floor(Math.random() * smokeFrames), rate: 1.7, flip: Math.random() < 0.5,
          turn: Math.random() * 6.3, spin: rand(-0.6, 0.6), flat: 0.5, fadeIn: 0.03, fadeOut: 0.65,
        });
      }
    }
    // Grit: specks of the ground's own dark, kicked up at the edges, falling back within a third of a second.
    const grit = Math.round((heavy ? 14 : 7) * Math.min(1, 0.3 + amount * 0.7));
    for (let i = 0; i < grit; i += 1) {
      const onLong = Math.random() < 0.62;
      const u = onLong ? rand(-0.5, 0.5) : (Math.random() < 0.5 ? -0.52 : 0.52);
      const v = onLong ? (Math.random() < 0.5 ? -0.52 : 0.52) : rand(-0.5, 0.5);
      onCard(one, u, v, out);
      let dx = out.x - x;
      let dz = out.z - z;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl;
      dz /= dl;
      const speed = rand(0.06, 0.18) * (heavy ? 1.3 : 1);
      particles.emit({
        x: out.x, y: 0.0016, z: out.z, vx: dx * speed, vy: rand(0.08, 0.16) * (heavy ? 1.2 : 0.85), vz: dz * speed,
        gravity: 1.3, drag: 1.2, life: rand(0.3, 0.45), size: rand(0.0022, 0.004), grow: 0,
        color: C.ash, alpha: rand(0.75, 1), add: 0, lit: 1, sheet: "flake", spin: rand(-12, 12), turn: Math.random() * 6.3, fadeOut: 0.25,
      });
    }
  };

  /** A point on a card's face, from card coordinates (-0.5 to 0.5 each way, v up the card). */
  const onCard = (one: Card, u: number, v: number, out: THREE.Vector3): THREE.Vector3 => {
    const lx = u * CW * one.p.scale;
    const lz = -v * CH * one.p.scale;
    const c = Math.cos(one.p.turn);
    const s = Math.sin(one.p.turn);
    return out.set(one.p.x + lx * c + lz * s, one.p.y + CT, one.p.z - lx * s + lz * c);
  };

  const fadeIn = (one: Card, ms = 180) => {
    one.face.u.uState.value.y = 0;
    tween(ms, (k) => { one.face.u.uState.value.y = k; shadowsDirty = true; }, () => { one.face.u.uState.value.y = 1; });
  };

  // ---------------------------------------------------------------------------------------------------------------
  // 1. Card weight.

  /** A card comes to rest on the ground. This is the frame a landing sound belongs on. */
  const land_ = (one: Card, variant: PlayVariant, amount: number) => {
    one.own = false;
    one.air = false;
    one.mesh.castShadow = true;
    snap(one);
    shadowsDirty = true;
    const strength = variant === "soft" || variant === "flutter" ? 0.25 : variant === "firm" || variant === "planted" || variant === "seal" ? 0.6 : 1;
    E().onLand?.(one.card?.name ?? "card", strength);
    if (calm()) return;
    const { x, z } = one.p;
    if (variant === "soft") {
      // A soft settle, as when a card dragged across the field is let go. With the reworked dust it is the same
      // smaller rendered dust as a slam, lighter (the owner's note: the drag-release played the older dust motes).
      const rw = S().rework;
      if (rw.dust === "reworked") {
        dustLab.spawn(x, 0, z, one.p.turn, one.p.scale, 0.15 * amount, false, { size: rw.dustSize, lift: rw.dustLift, seconds: rw.dustTime });
        rework.landing(rwCard(one), 0.15 * amount);
      } else dust(x, z, 0.12 * amount, false);
      return;
    }
    if (variant === "flutter") {
      // A card that glided down: the last of the air puffs out, nothing more.
      blast(one, 0.22 * amount, false);
      return;
    }
    if (variant === "planted") {
      // Set down edge first and pressed flat: the shadow closes, a little air leaves the far side.
      squashes.push({ x, z, turn: one.p.turn, t: 0 });
      blast(one, 0.35 * amount, false);
      return;
    }
    if (variant === "seal") {
      // No dust: the card seals itself to the ground and light escapes under its edges, in its own colour.
      const colour = MANA_LIGHT[SPELLS[one.card?.name ?? ""]?.mana ?? "W"];
      const tintC = new THREE.Color(colour);
      flashAt(x, 0.004, z, colour, 0.2 * amount);
      squashes.push({ x, z, turn: one.p.turn, t: 0 });
      const out = new THREE.Vector3();
      for (let i = 0; i < 22; i += 1) {
        const onLong = i < 14;
        const u = onLong ? rand(-0.5, 0.5) : (i % 2 ? -0.5 : 0.5);
        const v = onLong ? (i % 2 ? -0.5 : 0.5) : rand(-0.5, 0.5);
        onCard(one, u * 1.02, v * 1.02, out);
        let dx = out.x - x;
        let dz = out.z - z;
        const dl = Math.hypot(dx, dz) || 1;
        dx /= dl;
        dz /= dl;
        const speed = rand(0.03, 0.08);
        particles.emit({
          x: out.x, y: 0.0016, z: out.z, vx: dx * speed, vy: 0, vz: dz * speed, drag: 4,
          life: rand(0.3, 0.5), size: rand(0.006, 0.01), grow: rand(0.004, 0.01), color: tintC, alpha: 0.7 * amount, add: 1, lit: 0.3,
          sheet: "dot", flat: 0.3, fadeOut: 0.8,
        });
      }
      return;
    }
    // The slam: the shadow squashes for a frame, the card rebounds a hair and settles, dust runs out along the ground.
    squashes.push({ x, z, turn: one.p.turn, t: 0 });
    const weighty = variant === "heavy" || variant === "quake";
    const rebound = (weighty ? 0.0055 : 0.003) * amount;
    tween(weighty ? 190 : 140, (k) => {
      one.extraY = rebound * hump(k) * (1 - k);
      one.punch = (weighty ? 0.07 : 0.04) * amount * (1 - outCubic(k));
    }, () => { one.extraY = 0; one.punch = 0; });
    const big = variant === "heavy" || variant === "quake";
    const quake = variant === "quake";
    blast(one, (quake ? 1.5 : big ? 1 : 0.6) * amount, big);
    if (big) {
      nudge((quake ? 0.0075 : 0.0035) * amount);
      flare(quake ? 1 : 0.5);
      // The ground gives: cards close by hop, the nearest first.
      for (const other of cards) {
        if (other === one || other.zone !== "row" || other.own) continue;
        const d = Math.hypot(other.p.x - x, other.p.z - z);
        const reach = quake ? 0.24 : 0.14;
        if (d > reach) continue;
        const hop = (quake ? 0.006 : 0.0035) * amount * (1 - d / reach);
        tween(150, (k) => { other.extraY = hop * hump(k); }, () => { other.extraY = 0; }, d * 500);
      }
    }
  };

  /** Fly a card from where it is to its home on an arc, and land it. */
  const fly = (one: Card, variant: PlayVariant, ms: number, amount: number, done?: () => void) => {
    if (calm()) {
      snap(one);
      fadeIn(one, 220);
      land_(one, "soft", 0);
      done?.();
      return;
    }
    const from = { ...one.p };
    one.own = true;
    one.air = true;
    one.mesh.castShadow = false;
    // A slam flies to a point over its place, hangs, and falls faster and faster. A soft settle slows into the ground.
    const slam = variant === "firm" || variant === "heavy" || variant === "seal" || variant === "quake";
    const over = variant === "heavy" || variant === "quake" ? (variant === "quake" ? 0.11 : 0.085) : 0.06;
    const reach = 0.56;
    const power = variant === "heavy" || variant === "quake" ? 3 : 2;
    tween(variant === "flutter" ? ms * 1.35 : ms, (k) => {
      const h = one.home;
      const p = one.p;
      if (variant === "flutter") {
        // Thrown light: it sways as it falls and glides the last stretch, slowing before it touches.
        const e = inOutCubic(k);
        p.x = lerp(from.x, h.x, e);
        p.z = lerp(from.z, h.z, e);
        p.y = lerp(from.y, h.y, outQuad(k)) + 0.03 * hump(k) * (1 - k);
        p.tiltX = lerp(from.tiltX, 0, outCubic(k)) + 0.06 * Math.sin(k * Math.PI * 2.5) * (1 - k);
        p.tiltZ = lerp(from.tiltZ, 0, outCubic(k)) + 0.14 * Math.sin(k * Math.PI * 3) * (1 - k);
        p.turn = lerp(from.turn, h.turn, outCubic(k));
        p.scale = lerp(from.scale, h.scale, e);
        return;
      }
      if (variant === "planted") {
        // Carried low and set down deliberately: it arrives tipped, one edge touches, then it is pressed flat.
        const k1 = clamp01(k / 0.7);
        const k2 = clamp01((k - 0.7) / 0.3);
        const e = outCubic(k1);
        p.x = lerp(from.x, h.x, e);
        p.z = lerp(from.z, h.z, e);
        p.y = lerp(from.y, h.y + 0.012, e) - 0.012 * inQuad(k2);
        p.tiltX = lerp(from.tiltX, 0.32, e) * (1 - outBack(k2));
        p.tiltZ = lerp(from.tiltZ, 0, e);
        p.turn = lerp(from.turn, h.turn, e);
        p.scale = lerp(from.scale, h.scale, e);
        return;
      }
      if (slam) {
        const k1 = clamp01(k / reach);
        const k2 = clamp01((k - reach) / (1 - reach));
        const e = outCubic(k1);
        p.x = lerp(from.x, h.x, e);
        p.z = lerp(from.z, h.z, e);
        const top = h.y + over;
        p.y = lerp(from.y, top, e) - over * inPow(k2, power) + (variant === "heavy" ? 0.012 * hump(k2 / 0.4) * (k2 < 0.4 ? 1 : 0) : 0);
        p.tiltX = lerp(from.tiltX, 0, e);
        p.tiltZ = lerp(from.tiltZ, 0, e) + 0.16 * hump(k1) * (1 - k1);
        p.turn = lerp(from.turn, h.turn, e);
        p.scale = lerp(from.scale, h.scale, e);
        return;
      }
      const e = inOutCubic(k);
      p.x = lerp(from.x, h.x, e);
      p.z = lerp(from.z, h.z, e);
      p.y = lerp(from.y, h.y, e) + 0.012 * hump(k) * (1 - k);
      const flat = outCubic(k);
      p.tiltX = lerp(from.tiltX, 0, flat);
      p.tiltZ = lerp(from.tiltZ, 0, flat) + 0.1 * hump(k) * (1 - k);
      p.turn = lerp(from.turn, h.turn, flat);
      p.scale = lerp(from.scale, h.scale, e);
    }, () => {
      land_(one, variant, amount);
      done?.();
    });
  };

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  /** A pose facing the camera, on the line through a point of the window, this far from the camera. */
  const poseAt = (clientX: number, clientY: number, distance: number): Pose => {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const at = ray.ray.at(distance, scratch);
    return { x: at.x, y: at.y, z: at.z, turn: 0, tiltX: FACING, tiltZ: 0, scale: 1 };
  };
  const handSpot = () => ({ x: window.innerWidth / 2 + window.innerHeight * 0.14, y: window.innerHeight * 0.95 });

  const toggleTap = (one: Card) => {
    const s = S().tap;
    one.tapped = !one.tapped;
    arrange();
    E().onTap?.(one.card?.name ?? "card", one.tapped);
    const to = one.home.turn;
    if (calm()) {
      one.p.turn = to;
      shadowsDirty = true;
      return;
    }
    const from = one.p.turn;
    one.ownTurn = true;
    if (s.variant === "snap") {
      tween(s.ms * 0.6, (k) => { one.p.turn = lerp(from, to, outBack(k, 1.5 * s.intensity)); }, () => { one.p.turn = to; one.ownTurn = false; });
      return;
    }
    // Weighted: the card is picked up a little, turned past its mark, and set down.
    tween(s.ms, (k) => {
      one.p.turn = lerp(from, to, outBack(inOutCubic(k), 0.9 * s.intensity));
      one.extraY = 0.007 * s.intensity * hump(k);
      one.p.tiltZ = (one.tapped ? -1 : 1) * 0.09 * s.intensity * hump(k);
    }, () => {
      one.p.turn = to;
      one.p.tiltZ = 0;
      one.extraY = 0;
      one.ownTurn = false;
      squashes.push({ x: one.p.x, z: one.p.z, turn: to, t: 0.03 });
      E().onLand?.(one.card?.name ?? "card", 0.2);
    });
  };

  let drawn = 0;
  const draw = () => {
    const s = S().draw;
    const name = DRAWS[drawn % DRAWS.length];
    drawn += 1;
    E().onDraw?.(name);
    if (calm()) {
      o.onDrawn(name);
      return;
    }
    const top = slotPose(LAYOUT.library, 12);
    const one = put(find(name), "air", null, false, top);
    one.own = true;
    one.air = true;
    one.mesh.castShadow = false;
    const faceMap = one.face.material.map;
    one.face.material.map = mapOf(BACK);
    const spot = handSpot();
    const end = poseAt(spot.x, spot.y, 0.42);
    const flip = s.variant === "flip";
    let turned = false;
    tween(s.ms, (k) => {
      const p = one.p;
      const e = inOutCubic(k);
      p.x = lerp(top.x, end.x, e);
      p.z = lerp(top.z, end.z, e);
      p.y = lerp(top.y, end.y, e) + 0.03 * s.intensity * hump(k);
      p.tiltX = lerp(0, end.tiltX, outCubic(k));
      if (flip) {
        // Turned over on the way: half a turn about its long side. The back gives way to the face on the frame the
        // card is edge-on to the camera, so the swap is never seen.
        const angle = inOutCubic(clamp01((k - 0.1) / 0.6)) * Math.PI;
        let edgeOn = Math.atan2(camera.position.y - p.y, camera.position.x - p.x);
        if (edgeOn < 0.2) edgeOn = 0.2;
        const shown = angle >= edgeOn;
        if (shown !== turned) {
          turned = shown;
          one.face.material.map = shown ? faceMap : mapOf(BACK);
        }
        p.tiltZ = shown ? angle - Math.PI : angle;
      } else p.tiltZ = -0.1 * hump(k);
    }, () => {
      one.face.material.map = faceMap;
      remove(one);
      o.onDrawn(name);
    });
  };

  // ---------------------------------------------------------------------------------------------------------------
  // 3. Leaving play.

  const arrive = (one: Card, where: "grave" | "exile") => {
    resetFace(one.face);
    one.mesh.material = [one.face.material, edge];
    const slot = where === "grave" ? LAYOUT.grave : LAYOUT.exile;
    one.home = slotPose(slot, pile[where]);
    pile[where] += 1;
    snap(one);
    one.zone = where;
    one.tapped = false;
    one.own = false;
    one.air = false;
    one.face.u.uState.value.y = 0;
    tween(160, (k) => { one.face.u.uState.value.y = outQuad(k); }, () => {
      one.face.u.uState.value.y = 1;
      one.mesh.castShadow = true;
      shadowsDirty = true;
      E().onArrive?.(one.card?.name ?? "card", where);
    }, 40);
  };

  interface LeaveOptions {
    /** A spell's own colour (the old burn only). */
    colour?: string;
    /** Where on the card it starts, in card space (0 to 1 each way, v up the card): the point a bolt struck. */
    from?: { u: number; v: number };
    /** Less than 1 thins the particles: a board wipe kills many cards at once. */
    thin?: number;
    /** Rework: the colour of the hit that shatters a card (a frozen card's is cold), and an ash death's spell colour. */
    hitColour?: string;
    tint?: string;
  }

  /** The dying face goes on: the card becomes a transparent sheet, drawn after everything solid. */
  const wear = (one: Card): Face => {
    const face = makeFace(one.face.material.map ?? mapOf(BACK), lit, around, gloss(), true);
    face.u.uBurn.value.w = one.face.u.uBurn.value.w;
    // Rework: the dying face carries on whatever the spell was doing to the card.
    const dyingSpell = addSpellFace(face, true);
    dyingSpell.uSpell.value.copy(one.baseSpell.uSpell.value);
    dyingSpell.uSpellColour.value.copy(one.baseSpell.uSpellColour.value);
    dyingSpell.uSpellColour2.value.copy(one.baseSpell.uSpellColour2.value);
    dyingSpell.uSpellFrom.value.copy(one.baseSpell.uSpellFrom.value);
    dyingSpell.uAshLine.value.copy(one.ashLine ?? ASH_LINE);
    one.spell = dyingSpell;
    one.mesh.geometry = sheet;
    one.mesh.material = face.material;
    one.mesh.renderOrder = 15;
    return face;
  };
  const shed = (one: Card, face: Face) => {
    rework.forget(rwCard(one));
    one.spell = one.baseSpell;
    one.baseSpell.uSpell.value.set(0, 0, 0, one.baseSpell.uSpell.value.w);
    one.ashLine = null;
    one.mesh.geometry = slab;
    one.mesh.renderOrder = 0;
    one.mesh.visible = true;
    face.material.dispose();
  };
  /** The point on a card nearest a place in the world, in card space: where a burn that comes from there begins. */
  const sideTowards = (one: Card, wx: number, wz: number): { u: number; v: number } => {
    const dx = wx - one.p.x;
    const dz = wz - one.p.z;
    const long = Math.hypot(dx, dz) || 1;
    const c = Math.cos(one.p.turn);
    const sn = Math.sin(one.p.turn);
    const lx = (dx * c - dz * sn) / long;
    const lz = (dx * sn + dz * c) / long;
    const reach = Math.min(0.46 / Math.max(0.001, Math.abs(lx)), 0.46 / Math.max(0.001, Math.abs(lz)), long / CH);
    return { u: Math.max(0.05, Math.min(0.95, 0.5 + lx * reach)), v: Math.max(0.05, Math.min(0.95, 0.5 - lz * reach)) };
  };
  /** Fast to catch, slower through the middle, fast to finish. */
  const heldBeat = (k: number) => {
    if (k < 0.2) { const x = k / 0.2; return 0.26 * (0.5 * x + 0.5 * outQuad(x)); }
    if (k < 0.68) return 0.26 + 0.3 * ((k - 0.2) / 0.48);
    const x = (k - 0.68) / 0.32;
    return 0.56 + 0.44 * (0.45 * x + 0.55 * x * x);
  };

  // Cutting a card into pieces for Shatter: fx/shards.ts (shared with the game table).

  /**
   * The layered deaths. Each is several things on one clock: a moment of anticipation, the card's own shader, real
   * footage (flame, smoke) riding it, embers or flakes, and what is left on the ground afterwards. Every layer has a
   * switch in the settings, so what each adds can be seen.
   */
  const layered = (one: Card, how: "pyre" | "ash" | "shatter" | "unmade", ms: number, amount: number, opt: LeaveOptions, dropShadow: () => void, finish: () => void) => {
    const d = S().death;
    const thin = opt.thin ?? 1;
    const face = wear(one);
    const u = face.u;
    const seed = u.uBurn.value.w;
    let alive = true;
    const cleanup = () => { if (alive) { alive = false; shed(one, face); } };
    undo.add(cleanup);
    const end = () => {
      undo.delete(cleanup);
      cleanup();
      finish();
    };
    const lift = one.p.y + CT;
    const smokeFrames = clipFrames("wispy");
    const flameFrames = clipFrames("flame");

    if (how === "pyre") {
      const ig = opt.from ?? { u: Math.random() < 0.5 ? rand(0.07, 0.2) : rand(0.8, 0.93), v: Math.random() < 0.65 ? rand(0.05, 0.15) : rand(0.85, 0.95) };
      const farthest = Math.hypot(Math.max(ig.u, 1 - ig.u) * 0.716, Math.max(ig.v, 1 - ig.v));
      u.uBurn.value.set(0, 4, 0, seed);
      u.uEdge.value.set(world.fire);
      u.uIgnite.value.set(ig.u, ig.v, 0, 0);
      const curl = d.curl ? 0.0075 * Math.min(1.5, amount) : 0;
      const flinch = Math.min(90, ms * 0.14);
      onCard(one, ig.u - 0.5, ig.v - 0.5, spot);
      // Anticipation: the card starts, a hot spot swells where it will catch, and the cards beside it take a
      // moment of warm light.
      flashAt(spot.x, lift + 0.03, spot.z, world.fire, 0.26 * amount);
      flare(0.25);
      tween(flinch, (k) => { u.uIgnite.value.w = outQuad(k); one.extraY = 0.003 * hump(k); }, () => { one.extraY = 0; });
      const mark = d.scorch ? scorchAt(one.p.x, one.p.z, one.p.turn, one.p.scale, tint("#070504")) : null;
      /** A point on the burn front (or `back` behind it, where it has passed), on the card. */
      const front = (reach: number, back: number): boolean => {
        const r = Math.max(0, reach - back) * farthest;
        for (let i = 0; i < 8; i += 1) {
          const a = Math.random() * Math.PI * 2;
          const pu = ig.u + (Math.cos(a) * r) / 0.716;
          const pv = ig.v + Math.sin(a) * r;
          if (pu < 0.05 || pu > 0.95 || pv < 0.04 || pv > 0.96) continue;
          onCard(one, pu - 0.5, pv - 0.5, spot);
          return true;
        }
        return false;
      };
      let flames = 1.5;
      let smokes = 0;
      let embers = 0;
      tween(ms - flinch, (k, dt) => {
        const p = heldBeat(k);
        u.uBurn.value.x = Math.max(0.0001, p);
        u.uIgnite.value.z = curl;
        u.uIgnite.value.w = 1 - clamp01(k / 0.25);
        u.uFx.value.x = time;
        if (k > 0.3) dropShadow();
        if (mark) { mark.amount = 0.85 * outQuad(clamp01(k * 1.5)); mark.heat = 1; }
        const reach = (lerp(-0.06, 1.02, p) - 0.2) / 0.6;
        const going = k < 0.96 ? 1 : 0;
        // Flame: a few small tongues ride the front, each a stretch of real footage from its own start frame.
        if (d.flame) flames += dt * 17 * thin * Math.sqrt(amount) * going;
        while (flames >= 1) {
          flames -= 1;
          if (!front(reach, 0.03)) continue;
          const small = Math.random() < 0.55;
          const wide = (small ? rand(0.013, 0.019) : rand(0.017, 0.025)) * (0.75 + 0.25 * amount);
          particles.emit({
            x: spot.x, y: spot.y + curl * 0.6, z: spot.z, vy: RISE.y * 0.012, vz: RISE.z * 0.012, life: rand(0.26, 0.44), size: wide, grow: wide * 0.8,
            color: D_.flame, to: D_.flameEnd, alpha: 0.95, add: 1, lit: 0.5, clip: small ? "lick" : "flame", from: Math.floor(Math.random() * flameFrames),
            flip: Math.random() < 0.5, turn: rand(-0.16, 0.16), fadeIn: 0.05, fadeOut: 0.5,
          });
        }
        // Smoke: where the front has passed, soot that the fire still lights from below, cooling as it climbs.
        if (d.smoke) smokes += dt * 10 * thin * going;
        while (smokes >= 1) {
          smokes -= 1;
          if (!front(reach, 0.12)) continue;
          const rise = rand(0.035, 0.07);
          particles.emit({
            x: spot.x, y: spot.y + 0.004, z: spot.z, vx: WIND.x * 0.01 + rand(-0.008, 0.008), vy: RISE.y * rise, vz: RISE.z * rise + WIND.z * 0.01,
            ax: WIND.x * 0.035, az: WIND.z * 0.035, drag: 0.9, life: rand(1.0, 1.45), size: rand(0.016, 0.024), grow: rand(0.06, 0.085),
            color: D_.sootLit, to: D_.soot, alpha: rand(0.4, 0.55), lit: 1, clip: "wispy", from: Math.floor(Math.random() * smokeFrames),
            flip: Math.random() < 0.5, turn: Math.random() * 6.3, spin: rand(-0.5, 0.5), fadeIn: 0.14, fadeOut: 0.65, delay: 0.08,
          });
        }
        // Embers: a few bright points off the front, slowed by the air, wavering, cooling from pale gold to dark red.
        if (d.embers) embers += dt * 30 * thin * amount * hump(clamp01(k * 1.05));
        while (embers >= 1) {
          embers -= 1;
          if (!front(reach, 0.02)) continue;
          const rise = rand(0.06, 0.2);
          particles.emit({
            x: spot.x, y: spot.y + 0.002, z: spot.z, vx: rand(-0.035, 0.035) + WIND.x * 0.02, vy: RISE.y * rise, vz: RISE.z * rise + rand(-0.02, 0.02),
            ax: WIND.x * 0.05, az: WIND.z * 0.05, gravity: -0.03, drag: 1.5, life: rand(0.5, 1.15), size: rand(0.0014, 0.0028), grow: 0.0008,
            color: D_.spark, to: D_.sparkEnd, add: 1, lit: 0, flicker: 0.65, fadeOut: 0.5,
          });
        }
      }, () => {
        scorchLetGo(mark, d.scorchMs);
        // Aftermath: one thin wisp stands over the mark for a second or two.
        if (d.smoke) {
          particles.emit({
            x: one.p.x + rand(-0.008, 0.008), y: 0.003, z: one.p.z + rand(-0.01, 0.01), ax: WIND.x * 0.006, az: WIND.z * 0.006, life: 1.9, size: 0.02, grow: 0.03,
            color: D_.sootLit, to: D_.soot, alpha: 0.55, lit: 1, clip: "wisp", from: Math.floor(Math.random() * clipFrames("wisp")), fadeIn: 0.25, fadeOut: 0.6,
          });
        }
        end();
      });
      return;
    }

    if (how === "ash") {
      u.uBurn.value.set(0, 5, 0, seed);
      // Rework: a dark spell's ash lets go along a line of its colour, and some of what lets go still carries its light.
      const glowC = opt.tint ? tint(opt.tint) : null;
      const mark = d.scorch ? scorchAt(one.p.x, one.p.z, one.p.turn, one.p.scale, tint("#4b4d50")) : null;
      /** A point on the line the card is letting go along: the card's outline, drawn in by `inset` (0 edge, 1 middle). */
      const rim = (inset: number): void => {
        const dIn = clamp01(inset) * 0.358;
        const hu = Math.max(0.01, 0.5 - dIn / 0.716);
        const hv = Math.max(0.01, 0.5 - dIn);
        const onLong = Math.random() < hv / (hu * 0.716 + hv);
        const sign = Math.random() < 0.5 ? -1 : 1;
        if (onLong) onCard(one, sign * hu, rand(-hv, hv), spot);
        else onCard(one, rand(-hu, hu), sign * hv, spot);
      };
      // Anticipation: the card sinks a hair and the colour starts to leave its edges before anything breaks.
      tween(Math.min(110, ms * 0.16), (k) => { one.extraY = -0.0006 * hump(k); }, () => { one.extraY = 0; });
      let flakes = 0;
      let smokes = 0;
      tween(ms, (k, dt) => {
        u.uFx.value.y = outQuad(clamp01(k / 0.6));
        const p = k < 0.2 ? 0 : heldBeat((k - 0.2) / 0.8);
        u.uBurn.value.x = p > 0 ? Math.max(0.0001, p) : 0;
        if (k > 0.45) dropShadow();
        if (mark) { mark.amount = 0.55 * outQuad(clamp01((k - 0.2) * 1.6)); mark.heat = 0; }
        if (p <= 0) return;
        const inset = (lerp(-0.08, 1.04, p) - 0.22) / 0.56;
        // Flakes: dark scraps let go along the line and are carried off low on the wind; some drop where they are.
        if (d.embers) flakes += dt * 190 * thin * amount * (k < 0.97 ? 1 : 0);
        while (flakes >= 1) {
          flakes -= 1;
          rim(inset + rand(-0.06, 0.02));
          const settles = Math.random() < 0.18;
          const speed = settles ? rand(0.0, 0.02) : rand(0.05, 0.17);
          if (glowC && !settles && Math.random() < 0.35) {
            particles.emit({
              x: spot.x, y: spot.y + 0.001, z: spot.z, vx: WIND.x * speed * 0.6 + rand(-0.01, 0.01), vy: RISE.y * rand(0.03, 0.09), vz: WIND.z * speed * 0.6 + RISE.z * rand(0.01, 0.04),
              drag: 1.3, gravity: -0.02, life: rand(0.5, 1.0), size: rand(0.0018, 0.0034), color: glowC, add: 1, lit: 0, flicker: 0.5, fadeOut: 0.6,
            });
            continue;
          }
          particles.emit({
            x: spot.x, y: spot.y + 0.001, z: spot.z, vx: WIND.x * speed + rand(-0.015, 0.015), vy: settles ? rand(0.0, 0.01) : RISE.y * rand(0.01, 0.06), vz: WIND.z * speed + RISE.z * rand(0.0, 0.03) + rand(-0.015, 0.015),
            ax: WIND.x * (settles ? 0.02 : 0.12), az: WIND.z * (settles ? 0.02 : 0.12), gravity: settles ? 0.12 : 0.015, drag: 1.3,
            life: settles ? rand(0.7, 1.3) : rand(0.55, 1.2), size: rand(0.0035, 0.0085), grow: 0.0025, color: Math.random() < 0.7 ? D_.ash : D_.ashPale, alpha: rand(0.8, 1),
            sheet: "flake", lit: 0.6, spin: rand(-7, 7), turn: Math.random() * 6.3, fadeOut: 0.45,
          });
        }
        // A little pale smoke, cold: nothing here is lit by fire.
        if (d.smoke) smokes += dt * 9 * thin;
        while (smokes >= 1) {
          smokes -= 1;
          rim(inset - 0.1);
          const rise = rand(0.015, 0.04);
          particles.emit({
            x: spot.x, y: spot.y + 0.003, z: spot.z, vx: WIND.x * 0.02, vy: RISE.y * rise, vz: RISE.z * rise + WIND.z * 0.02, ax: WIND.x * 0.06, az: WIND.z * 0.06, drag: 0.8,
            life: rand(1.0, 1.5), size: rand(0.02, 0.03), grow: rand(0.07, 0.09), color: D_.ashSmoke, to: D_.ashSmokeEnd, alpha: rand(0.3, 0.42), lit: 0.8,
            clip: "wispy", from: Math.floor(Math.random() * smokeFrames), flip: Math.random() < 0.5, turn: Math.random() * 6.3, spin: rand(-0.4, 0.4), fadeIn: 0.18, fadeOut: 0.7,
          });
        }
      }, () => {
        scorchLetGo(mark, Math.min(2600, d.scorchMs * 0.5));
        // What settled is blown off the ground a moment later.
        if (d.embers) {
          for (let i = 0; i < Math.round(14 * thin * amount); i += 1) {
            onCard(one, rand(-0.5, 0.5), rand(-0.5, 0.5), spot);
            const speed = rand(0.1, 0.24);
            particles.emit({
              x: spot.x, y: 0.0016, z: spot.z, vx: WIND.x * speed, vy: rand(0.004, 0.02), vz: WIND.z * speed, ax: WIND.x * 0.2, az: WIND.z * 0.2, gravity: -0.01, drag: 1.2,
              life: rand(0.5, 1.0), size: rand(0.003, 0.0065), grow: 0.002, color: Math.random() < 0.5 ? D_.ash : D_.ashPale, alpha: rand(0.7, 0.95), sheet: "flake", lit: 0.6,
              spin: rand(-8, 8), turn: Math.random() * 6.3, delay: rand(0.1, 0.5), fadeIn: 0.1, fadeOut: 0.5,
            });
          }
        }
        end();
      });
      return;
    }

    if (how === "shatter") {
      // A bright hit, then the card is in pieces: each a small mesh carrying its part of the picture.
      const hit = opt.from ?? { u: rand(0.3, 0.7), v: rand(0.35, 0.7) };
      const hx = (hit.u - 0.5) * CW;
      const hy = (hit.v - 0.5) * CH;
      u.uFx.value.w = 1;
      const hitC = opt.hitColour ? tint(opt.hitColour) : D_.hit;
      u.uHit.value.copy(hitC);
      const root = new THREE.Group();
      root.rotation.x = -Math.PI / 2;
      one.pivot.add(root);
      one.mesh.visible = false;
      dropShadow();
      interface Shard { mesh: THREE.Mesh; x: number; y: number; z: number; vx: number; vy: number; vz: number; axis: THREE.Vector3; angle: number; spin: number; yaw: number; yawSpin: number; rest: number | null }
      const shards: Shard[] = [];
      for (const piece of cutCard(hx, hy, 6 + Math.floor(Math.random() * 5))) {
        const n = piece.points.length;
        const at = new Float32Array(n * 3);
        const uv = new Float32Array(n * 2);
        const normal = new Float32Array(n * 3);
        piece.points.forEach(([x, y], i) => {
          at[i * 3] = x - piece.cx; at[i * 3 + 1] = y - piece.cy;
          uv[i * 2] = x / CW + 0.5; uv[i * 2 + 1] = y / CH + 0.5;
          normal[i * 3 + 2] = 1;
        });
        const index: number[] = [];
        for (let i = 1; i < n - 1; i += 1) index.push(0, i, i + 1);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(at, 3));
        geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
        geometry.setIndex(index);
        const mesh = new THREE.Mesh(geometry, face.material);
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
        one.pivot.remove(root);
        for (const shard of shards) shard.mesh.geometry.dispose();
        shadowsDirty = true;
      };
      undo.add(clear);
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
      // The hit: real footage of a small burst, brightness only, in the world's hot light; sparks; a knock.
      onCard(one, hit.u - 0.5, hit.v - 0.5, spot);
      const sx = spot.x;
      const sz = spot.z;
      flashAt(sx, lift + 0.035, sz, opt.hitColour ?? "#fff0dc", (opt.hitColour ? 0.3 : 0.5) * amount, Boolean(opt.hitColour));
      if (d.flame) {
        particles.emit({ x: sx, y: lift + 0.006, z: sz, life: 0.24, size: CH * 0.55 * amount * (opt.hitColour ? 0.6 : 1), grow: CH * 0.95 * amount * (opt.hitColour ? 0.6 : 1), color: hitC, to: opt.hitColour ? hitC : D_.blast, add: 1, lit: 0.2, alpha: opt.hitColour ? 0.5 : 0.85, clip: "hit", turn: Math.random() * 6.3, fadeOut: 0.7 });
      }
      if (d.embers) {
        for (let i = 0; i < Math.round(10 * thin * amount); i += 1) {
          const a = Math.random() * Math.PI * 2;
          const speed = rand(0.1, 0.34);
          particles.emit({ x: sx, y: lift + 0.003, z: sz, vx: Math.cos(a) * speed, vy: rand(0.03, 0.16), vz: Math.sin(a) * speed, life: rand(0.14, 0.34), size: 0.003, color: hitC, add: 1, lit: 0.1, sheet: "spark", stretch: 24, drag: 5, gravity: 0.5 });
        }
      }
      // Dust low on the ground: a ring running out, and a little real smoke that hangs where the card was.
      if (d.smoke) {
        dust(one.p.x, one.p.z, 0.55 * amount, true);
        for (let i = 0; i < Math.round(3 * thin); i += 1) {
          particles.emit({
            x: one.p.x + rand(-0.015, 0.015), y: 0.004, z: one.p.z + rand(-0.02, 0.02), vx: WIND.x * 0.012, vy: 0.006, vz: WIND.z * 0.012, ax: WIND.x * 0.03, az: WIND.z * 0.03, drag: 1,
            life: rand(0.9, 1.3), size: 0.03, grow: 0.085, color: D_.ashSmoke, to: D_.ashSmokeEnd, alpha: rand(0.14, 0.22), lit: 1, clip: "wispy", from: Math.floor(Math.random() * smokeFrames),
            flat: Math.max(0.45, Math.sin(pitch)), turn: Math.random() * 6.3, spin: rand(-0.3, 0.3), fadeIn: 0.12, fadeOut: 0.7, delay: 0.06,
          });
        }
      }
      ripple(sx, sz, 0.4 * amount);
      const hold = Math.min(60, ms * 0.09);
      // Rework: a frozen card's shatter is a cold glint, not a white-out.
      const hitFlash = opt.hitColour ? 0.18 : 0.75;
      tween(110, (k) => { u.uState.value.z = hitFlash * (1 - outQuad(k)); }, () => { u.uState.value.z = 0; });
      tween(ms, (k, dt) => {
        const t = (k * ms) / 1000;
        if (t * 1000 < hold) {
          // The held beat: the cracks open a hair before anything flies.
          const open = (t * 1000) / hold;
          for (const shard of shards) {
            shard.mesh.position.set(shard.x + shard.vx * 0.012 * open, shard.y + shard.vy * 0.012 * open, shard.z);
          }
          return;
        }
        for (const shard of shards) {
          if (shard.rest === null) {
            shard.vz -= 4 * dt;
            shard.x += shard.vx * dt; shard.y += shard.vy * dt; shard.z += shard.vz * dt;
            shard.angle += shard.spin * dt;
            shard.yaw += shard.yawSpin * dt;
            if (shard.z <= CT * 0.5 && shard.vz < 0) {
              // Down: it lies flat, whichever face is nearer, and slides to a stop.
              shard.z = CT * 0.5;
              shard.rest = Math.round(shard.angle / Math.PI) * Math.PI;
            }
          } else {
            const slow = Math.exp(-14 * dt);
            shard.vx *= slow; shard.vy *= slow;
            shard.x += shard.vx * dt; shard.y += shard.vy * dt;
            shard.angle += (shard.rest - shard.angle) * toward(dt, 0.035);
          }
        }
        pose();
        // They fade into the ground over the last part.
        const fade = clamp01((k - 0.5) / 0.5);
        u.uState.value.y = 1 - fade * fade * (3 - 2 * fade);
        if (k > 0.72) for (const shard of shards) shard.mesh.castShadow = false;
      }, () => {
        undo.delete(clear);
        clear();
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
    tween(ms, (k, dt) => {
      u.uBurn.value.x = Math.max(0.0001, k);
      u.uFx.value.z = 0.62 * outCubic(clamp01(k / 0.75));
      u.uState.value.x = 0.07 * hump(clamp01(k / 0.6));
      one.extraY = 0.004 * outQuad(clamp01(k / 0.4));
      if (k > 0.08) dropShadow();
      if (!rimmed && k >= 0.3) {
        // The cards beside it take a cool rim of light for a moment.
        rimmed = true;
        flashAt(one.p.x, lift + 0.04, one.p.z, "#cfe2ff", 0.5 * amount);
      }
      // Fine motes of light, pulled up faster and faster, from whatever of the card is still there.
      const wide = lerp(0.5, 0.02, clamp01((k - 0.18) / 0.64));
      if (d.embers) motes += dt * 190 * thin * amount * hump(clamp01((k - 0.08) / 0.92));
      while (motes >= 1) {
        motes -= 1;
        onCard(one, rand(-wide, wide), rand(-0.5 + clamp01((k - 0.5) * 2) * 0.7, 0.55), spot);
        const rise = rand(0.03, 0.12);
        particles.emit({
          x: spot.x, y: spot.y + 0.002, z: spot.z, vx: rand(-0.006, 0.006), vy: RISE.y * rise, vz: RISE.z * rise, gravity: -0.5, az: RISE.z * 0.55, drag: 0.4,
          life: rand(0.35, 0.7), size: rand(0.002, 0.004), grow: 0.001, color: D_.cold, to: D_.coldEnd, add: 1, lit: 0.1, flicker: 0.5, fadeIn: 0.04, fadeOut: 0.6,
        });
      }
    }, () => { one.extraY = 0; end(); });
  };

  const spot = new THREE.Vector3();
  /**
   * A card leaves play. `how` is the destroy variant, "white-out" for exile, or "spell" for an instant that has
   * resolved (a burn in its own mana colour). Afterwards the card is on its pile.
   */
  const leave = (one: Card, how: FxSettings["destroy"]["variant"] | FxSettings["exile"]["variant"] | "spell", ms: number, amount: number, opt: LeaveOptions = {}) => {
    const colour = opt.colour;
    const exiled = how === "white-out" || how === "unmade";
    const where = exiled ? "exile" : "grave";
    const wasRow = one.row !== null;
    one.row = null;
    one.zone = "leaving";
    one.own = true;
    if (one.tab) one.tab.style.opacity = "0";
    if (exiled) E().onExile?.(one.card?.name ?? "card");
    else if (how !== "spell") E().onDestroy?.(one.card?.name ?? "card", how);
    // The row closes the gap once most of the card is gone.
    // The layered deaths hold a beat over the mark they leave before the row closes on it.
    const layers = how === "pyre" || how === "ash" || how === "shatter";
    if (wasRow) after(layers ? ms + 380 : how === "unmade" ? ms + 120 : ms * 0.6, arrange);
    const u = one.face.u;
    const finish = () => arrive(one, where);
    if (calm()) {
      // Reduced motion: a plain fade and nothing else, drawn with real transparency (no dither dots).
      const face = wear(one);
      const off = () => shed(one, face);
      undo.add(off);
      tween(260, (k) => {
        face.u.uState.value.y = 1 - k;
        if (k > 0.5 && one.mesh.castShadow) { one.mesh.castShadow = false; shadowsDirty = true; }
      }, () => { undo.delete(off); off(); finish(); });
      return;
    }
    const dropShadow = () => {
      if (one.mesh.castShadow) {
        one.mesh.castShadow = false;
        shadowsDirty = true;
      }
    };
    if (how === "pyre" || how === "ash" || how === "shatter" || how === "unmade") {
      layered(one, how, ms, amount, opt, dropShadow, finish);
      return;
    }
    one.mesh.material = [one.face.material, noEdge];
    let owed = 0;
    if (how === "burn" || how === "burn-art" || how === "spell") {
      u.uBurn.value.y = how === "burn-art" ? 1 : 0;
      u.uBurn.value.z = 0.2;
      u.uEdge.value.set(colour ?? world.fire);
      const ember = colour ? tint(colour) : C.fire;
      flashAt(one.p.x, one.p.y + 0.04, one.p.z, colour ?? world.fire, 0.45 * amount);
      tween(ms, (k, dt) => {
        u.uBurn.value.x = Math.max(0.0001, inQuad(k) * 0.35 + k * 0.65);
        if (k > 0.35) dropShadow();
        // Embers lift off the card while it burns, a little smoke behind them.
        owed += dt * (70 * amount) * hump(k);
        while (owed >= 1) {
          owed -= 1;
          onCard(one, rand(-0.5, 0.5), rand(-0.5, 0.5), spot);
          particles.emit({
            x: spot.x, y: spot.y, z: spot.z, vx: rand(-0.03, 0.03), vy: rand(0.04, 0.14), vz: rand(-0.16, -0.03),
            life: rand(0.4, 0.9), size: rand(0.004, 0.008), grow: 0.0015, color: ember, add: 1, lit: 0.3, gravity: -0.1, drag: 1.4,
          });
          if (Math.random() < 0.12) {
            particles.emit({
              x: spot.x, y: spot.y + 0.004, z: spot.z, vx: rand(-0.01, 0.01), vy: rand(0.03, 0.07), vz: rand(-0.03, 0),
              life: rand(0.5, 0.8), size: 0.02, grow: 0.06, color: C.smoke, alpha: 0.35, sheet: "smoke", lit: 1, turn: Math.random() * 6,
            });
          }
        }
      }, finish);
    } else if (how === "crumble") {
      u.uBurn.value.y = 2;
      u.uBurn.value.z = 0.1;
      u.uEdge.value.set("#2a1c12");
      tween(ms, (k, dt) => {
        u.uBurn.value.x = Math.max(0.0001, k);
        if (k > 0.4) dropShadow();
        // Ash breaks off along the line that eats down the card and falls away below it.
        owed += dt * (90 * amount) * (k < 0.9 ? 1 : 0);
        while (owed >= 1) {
          owed -= 1;
          onCard(one, rand(-0.5, 0.5), 0.5 - k * 1.05 + rand(-0.04, 0.04), spot);
          particles.emit({
            x: spot.x, y: spot.y + 0.002, z: spot.z, vx: rand(-0.02, 0.02), vy: rand(0.0, 0.04), vz: rand(0.03, 0.12),
            life: rand(0.4, 0.8), size: rand(0.004, 0.009), grow: 0.003, color: Math.random() < 0.5 ? C.ash : C.dust, alpha: rand(0.7, 1), sheet: "flake", lit: 1, gravity: 0.25, drag: 1.5, spin: rand(-6, 6), turn: Math.random() * 6,
          });
        }
      }, finish);
    } else if (how === "cut") {
      // A bright slash crosses the card, then the two halves part and fade.
      const angle = rand(0.5, 1.0) * (Math.random() < 0.5 ? 1 : -1);
      const nx = Math.cos(angle + Math.PI / 2);
      const ny = Math.sin(angle + Math.PI / 2);
      u.uCut.value.set(nx, ny, 0, 0);
      u.uEdge.value.set("#fff4e0");
      const a = onCard(one, -Math.cos(angle) * 0.75, -Math.sin(angle) * 0.75, new THREE.Vector3());
      const b = onCard(one, Math.cos(angle) * 0.75, Math.sin(angle) * 0.75, new THREE.Vector3());
      a.y += 0.004;
      b.y += 0.004;
      const ribbon = takeRibbon();
      if (ribbon) {
        ribbon.u.uColor.value.set("#fff0d8");
        ribbon.u.uBeam.value = 0;
        ribbon.u.uTail.value = 0.7;
      }
      const slash = Math.min(110, ms * 0.25);
      tween(slash, (k) => {
        if (!ribbon) return;
        layRibbon(ribbon, a, b, 0.007 * amount);
        ribbon.u.uHead.value = outCubic(k) * 1.5;
        ribbon.u.uAlpha.value = 1 - inQuad(k) * 0.6;
      }, () => {
        freeRibbon(ribbon);
        u.uCut.value.w = 1;
        flashAt(one.p.x, one.p.y + 0.03, one.p.z, "#fff0d8", 0.5 * amount);
        for (let i = 0; i < Math.round(12 * amount); i += 1) {
          const k = Math.random();
          particles.emit({
            x: lerp(a.x, b.x, k), y: a.y, z: lerp(a.z, b.z, k), vx: rand(-0.15, 0.15), vy: rand(0.02, 0.12), vz: rand(-0.15, 0.15),
            life: rand(0.12, 0.3), size: 0.004, color: C.white, add: 1, lit: 0, sheet: "spark", stretch: 30, drag: 4,
          });
        }
      });
      tween(ms - slash, (k) => {
        u.uCut.value.z = 0.045 * outCubic(k);
        u.uState.value.y = 1 - inQuad(clamp01((k - 0.25) / 0.75));
        if (k > 0.3) dropShadow();
      }, finish, slash);
    } else {
      // White-out: the card overexposes to white, then thins to nothing in fine streaks while light is drawn upward.
      u.uBurn.value.y = 3;
      u.uBurn.value.z = 0.12;
      u.uEdge.value.set("#ffffff");
      flashAt(one.p.x, one.p.y + 0.05, one.p.z, "#f4f8ff", 0.7 * amount);
      tween(ms, (k, dt) => {
        u.uState.value.x = k < 0.32 ? outQuad(k / 0.32) : 1;
        if (k > 0.3) {
          u.uBurn.value.x = Math.max(0.0001, inOutCubic((k - 0.3) / 0.7));
          dropShadow();
        }
        owed += dt * (80 * amount) * hump(clamp01((k - 0.15) / 0.85));
        while (owed >= 1) {
          owed -= 1;
          onCard(one, rand(-0.5, 0.5), rand(-0.5, 0.5), spot);
          particles.emit({
            x: spot.x, y: spot.y, z: spot.z, vx: rand(-0.008, 0.008), vy: rand(0.2, 0.5), vz: rand(-0.14, -0.04),
            life: rand(0.25, 0.5), size: rand(0.003, 0.006), color: C.white, add: 1, lit: 0.2, sheet: "spark", stretch: 22, turn: Math.PI / 2,
          });
        }
      }, finish);
    }
  };

  // ---------------------------------------------------------------------------------------------------------------
  // 2. Travelling damage.

  let edgeGlow: HTMLDivElement | null = null;
  const impact = (target: Card | null, x: number, y: number, z: number, dx: number, dz: number, colour: string, amount: number) => {
    E().onImpact?.(target?.card?.name ?? "player", amount);
    flashAt(x, y + 0.04, z, colour, 1 * amount);
    const quiet = calm();
    // A rendered spell brings its own impact; the bolt's burst and sparks are left out.
    const rendered = S().bolt.spell !== "current";
    if (!quiet && rendered) ripple(x, z, 0.7 * amount);
    if (!quiet && !rendered) {
      const c = tint(colour);
      particles.emit({ x, y: y + 0.006, z, life: 0.24, size: 0.05 * amount, grow: 0.12 * amount, color: c, add: 1, lit: 0, sheet: "burst", turn: Math.random() * 6 });
      particles.emit({ x, y: y + 0.006, z, life: 0.09, size: 0.05 * amount, grow: 0.025, color: C.white, add: 1, lit: 0, alpha: 0.6 });
      for (let i = 0; i < Math.round(12 * amount); i += 1) {
        const a = Math.random() * Math.PI * 2;
        const speed = rand(0.12, 0.4);
        particles.emit({
          x, y: y + 0.004, z, vx: Math.cos(a) * speed + dx * 0.12, vy: rand(0.02, 0.2), vz: Math.sin(a) * speed + dz * 0.12,
          life: rand(0.15, 0.4), size: 0.0035, color: c, add: 1, lit: 0.2, sheet: "spark", stretch: 26, drag: 5, gravity: 0.5,
        });
      }
      particles.emit({ x, y: y + 0.01, z, vy: 0.04, life: 0.55, size: 0.03, grow: 0.09, color: C.smoke, alpha: 0.3, sheet: "smoke", lit: 1, turn: Math.random() * 6 });
      ripple(x, z, 0.7 * amount);
    }
    if (!target) {
      // A player was hit: the edge of the screen they sit at takes the colour for a moment.
      if (!edgeGlow) {
        edgeGlow = document.createElement("div");
        edgeGlow.style.cssText = "position:absolute;left:0;right:0;top:0;height:22%;opacity:0;pointer-events:none";
        overlay.appendChild(edgeGlow);
      }
      const glowing = edgeGlow;
      glowing.style.background = `linear-gradient(to bottom, ${world.hot}, transparent)`;
      tween(quiet ? 400 : 260, (k) => { glowing.style.opacity = String(0.55 * (1 - outQuad(k))); }, () => { glowing.style.opacity = "0"; });
      nudge(0.002 * amount);
      return;
    }
    const u = target.face.u;
    u.uHit.value.set(colour);
    tween(quiet ? 260 : 150, (k) => { u.uState.value.z = (quiet ? 0.3 : 0.5) * (1 - outQuad(k)); }, () => { u.uState.value.z = 0; });
    if (!quiet) target.shake = { t: 0, dx, dz, amp: 0.005 * amount };
    if (target.pt && target.zone === "row") {
      target.damage += 3;
      writeTab(target);
      target.tabPunch = quiet ? 0 : 1;
      target.tabKey = "";
      if (target.pt[1] - target.damage <= 0) {
        // Lethal: a beat to read the number, then the card is destroyed the chosen way.
        const victim = target;
        victim.zone = "leaving";
        // It starts where the bolt struck: just off the middle, on the side the bolt came from.
        const from = sideTowards(victim, victim.p.x - dx * CH * 0.2, victim.p.z - dz * CH * 0.2);
        after(280, () => leave(victim, S().destroy.variant, S().destroy.ms, S().destroy.intensity, { from }));
      }
    }
  };

  /**
   * Rework: a spell reached its target. No white flash on the card and no lamp on the far wall: the spell's own layers
   * (rework.ts) work on the card's face, its outline on the ground and its edges. A lethal hit dies the spell's way.
   */
  const impactReworked = (target: Card | null, kind: ReworkKind, x: number, y: number, z: number, dx: number, dz: number, at: { u: number; v: number }, amount: number) => {
    E().onImpact?.(target?.card?.name ?? "player", amount);
    const quiet = calm();
    if (!quiet) ripple(x, z, (kind === "lightning" ? 0.5 : 0.3) * amount);
    if (!target) {
      rework.onGround(kind, new THREE.Vector3(x, y, z));
      if (!edgeGlow) {
        edgeGlow = document.createElement("div");
        edgeGlow.style.cssText = "position:absolute;left:0;right:0;top:0;height:22%;opacity:0;pointer-events:none";
        overlay.appendChild(edgeGlow);
      }
      const glowing = edgeGlow;
      const c = kind === "dark" ? darkPair(S().rework.darkColour)[0] : kind === "freeze" ? "#9fdcff" : "#b4d2ff";
      glowing.style.background = `linear-gradient(to bottom, ${c}, transparent)`;
      tween(quiet ? 400 : 320, (k) => { glowing.style.opacity = String(0.45 * (1 - outQuad(k))); }, () => { glowing.style.opacity = "0"; });
      nudge(0.002 * amount);
      return;
    }
    let lethal = false;
    if (target.pt && target.zone === "row") {
      target.damage += 3;
      writeTab(target);
      target.tabPunch = quiet ? 0 : 1;
      target.tabKey = "";
      lethal = target.pt[1] - target.damage <= 0;
    }
    rework.onCard(kind, rwCard(target), dx, dz, at, lethal);
    if (!lethal) return;
    const victim = target;
    victim.zone = "leaving";
    const rw = S().rework;
    const d = S().destroy;
    if (!rw.deathMatch) {
      const from = sideTowards(victim, victim.p.x - dx * CH * 0.2, victim.p.z - dz * CH * 0.2);
      after(280, () => leave(victim, d.variant, d.ms, d.intensity, { from }));
      return;
    }
    // The death that belongs to the spell: frozen cards shatter, dark unmakes them to ash in its colour, lightning burns.
    if (kind === "freeze") {
      after(560, () => {
        rework.shatterIce(rwCard(victim));
        leave(victim, "shatter", Math.max(600, d.ms), d.intensity, { from: at, hitColour: "#e8f6ff" });
      });
    } else if (kind === "dark") {
      const colour = darkPair(rw.darkColour)[0];
      victim.ashLine = new THREE.Color(colour);
      after(560, () => leave(victim, "ash", Math.max(800, d.ms * 1.2), d.intensity, { tint: colour }));
    } else {
      after(260, () => leave(victim, "pyre", d.ms, d.intensity, { from: at }));
    }
  };

  const a3 = new THREE.Vector3();
  const b3 = new THREE.Vector3();
  const head = new THREE.Vector3();
  const bolt = (target: Card | null) => {
    const s = S().bolt;
    const colour = spellLight(s.spell) ?? MANA_LIGHT[s.colour];
    const from = cards.find((one) => one.zone === "commander") ?? cards[0];
    const ax = from.p.x;
    const az = from.p.z;
    let bx: number;
    let by = 0.012;
    let bz: number;
    if (target) {
      bx = target.p.x;
      bz = target.p.z;
    } else {
      // The player across the table: the top edge of the screen.
      ndc.set(0.1, 0.97);
      ray.setFromCamera(ndc, camera);
      const reach = ray.ray.direction.y < -0.05 ? Math.min(2.2, (0.02 - ray.ray.origin.y) / ray.ray.direction.y) : 2.2;
      ray.ray.at(reach, scratch);
      bx = scratch.x;
      by = scratch.y;
      bz = scratch.z;
    }
    const long = Math.hypot(bx - ax, bz - az) || 1;
    const dx = (bx - ax) / long;
    const dz = (bz - az) / long;
    E().onBolt?.(s.colour);
    flare(0.35);
    const hit = () => impact(target, target ? target.p.x : bx, by, target ? target.p.z : bz, dx, dz, colour, s.intensity);
    if (calm() && !(s.spell !== "current" && S().rework[s.spell] === "reworked")) {
      after(120, hit);
      return;
    }
    const reworked = s.spell !== "current" && S().rework[s.spell] === "reworked";
    if (reworked) {
      const kind = s.spell as ReworkKind;
      // Where it lands on the card: its frame on the side it came from, just off the middle for the flights.
      const at = target ? sideTowards(target, ax, az) : { u: 0.5, v: 0.5 };
      const strike = kind === "lightning" ? at : { u: lerp(0.5, at.u, 0.55), v: lerp(0.5, at.v, 0.55) };
      const hitR = () => impactReworked(target, kind, target ? target.p.x : bx, by, target ? target.p.z : bz, dx, dz, strike, s.intensity);
      if (calm()) { after(120, hitR); return; }
      const aim = new THREE.Vector3(bx, by + 0.008, bz);
      const toward_ = () => {
        if (!target) return aim;
        onCard(target, strike.u - 0.5, strike.v - 0.5, aim);
        aim.y += 0.002;
        return aim;
      };
      if (kind === "lightning") rework.strike(new THREE.Vector3(ax, 0.026, az), toward_, hitR);
      else rework.fly(kind, new THREE.Vector3(ax, 0.03, az), toward_, s.ms, hitR);
      return;
    }
    flashAt(ax, 0.05, az, colour, 0.35);
    if (s.spell !== "current") {
      // The rendered spell: its projectile loops along the path, its impact plays on the target.
      const aim = new THREE.Vector3(bx, by + 0.008, bz);
      spells.fly(s.spell, new THREE.Vector3(ax, 0.03, az), () => (target ? aim.set(target.p.x, target.p.y + 0.008, target.p.z) : aim), Math.max(360, s.ms * 1.8), hit);
      return;
    }
    if (s.variant === "ember") {
      // A burning coal thrown on a high arc, shedding sparks.
      const c = tint(colour);
      tween(s.ms * 1.5, (k) => {
        const e = k * 0.55 + inQuad(k) * 0.45;
        head.set(lerp(ax, bx, e) - dz * 0.05 * hump(e), 0.02 + lerp(0, by, e) + 0.085 * s.intensity * hump(e), lerp(az, bz, e) + dx * 0.05 * hump(e));
        particles.emit({ x: head.x, y: head.y, z: head.z, life: 0.07, size: 0.022 * s.intensity, grow: 0.008, color: c, add: 1, lit: 0 });
        particles.emit({ x: head.x, y: head.y, z: head.z, life: 0.05, size: 0.009, color: C.white, add: 1, lit: 0 });
        for (let i = 0; i < 2; i += 1) {
          particles.emit({
            x: head.x, y: head.y, z: head.z, vx: rand(-0.03, 0.03), vy: rand(-0.02, 0.04), vz: rand(-0.03, 0.03),
            life: rand(0.2, 0.45), size: rand(0.002, 0.004), grow: 0.001, color: c, add: 1, lit: 0.3, gravity: 0.15, drag: 2,
          });
        }
        flashAt(head.x, head.y, head.z, colour, 0.4);
      }, hit);
      return;
    }
    const ribbon = takeRibbon();
    a3.set(ax, 0.022, az);
    b3.set(bx, by + 0.008, bz);
    const pa = a3.clone();
    const pb = b3.clone();
    if (ribbon) ribbon.u.uColor.value.set(colour);
    if (s.variant === "streak") {
      const streakColour = tint(colour);
      if (ribbon) { ribbon.u.uBeam.value = 0; ribbon.u.uTail.value = 0.38; ribbon.u.uAlpha.value = 1; }
      tween(s.ms, (k) => {
        if (!ribbon) return;
        layRibbon(ribbon, pa, pb, 0.01 * s.intensity);
        ribbon.u.uHead.value = inQuad(k) * 0.4 + k * 0.6;
        // A small hot point rides the head of the streak.
        head.lerpVectors(pa, pb, ribbon.u.uHead.value);
        particles.emit({ x: head.x, y: head.y, z: head.z, life: 0.05, size: 0.014 * s.intensity, grow: 0.006, color: streakColour, add: 1, lit: 0 });
      }, () => {
        hit();
        // The tail catches up with the head after the hit.
        tween(70, (k) => { if (ribbon) { layRibbon(ribbon, pa, pb, 0.01 * s.intensity); ribbon.u.uHead.value = 1; ribbon.u.uTail.value = 0.38 * (1 - k); ribbon.u.uAlpha.value = 1 - k; } }, () => freeRibbon(ribbon));
      });
      return;
    }
    // Beam: there at once, full length; it swells, the hit lands a moment in, and it thins away.
    if (ribbon) ribbon.u.uBeam.value = 1;
    let struck = false;
    tween(s.ms * 1.3, (k) => {
      if (ribbon) {
        layRibbon(ribbon, pa, pb, 0.016 * s.intensity * (0.5 + hump(Math.min(1, k * 2.2)) * 0.5 + 0.25 * (1 - k)));
        ribbon.u.uAlpha.value = k < 0.12 ? k / 0.12 : (1 - (k - 0.12) / 0.88) ** 2;
        ribbon.u.uTime.value = time;
      }
      if (!struck && k >= 0.2) {
        struck = true;
        hit();
      }
    }, () => freeRibbon(ribbon));
  };

  // ---------------------------------------------------------------------------------------------------------------
  // 7. The stack, and playing from the hand.

  const stack: Card[] = [];
  const stackPose = (index: number): Pose => {
    const right = S().stack.variant === "right";
    return {
      x: (right ? 0.262 : 0) + index * 0.022, y: (right ? 0.11 : 0.15) + index * 0.012, z: z0 - (right ? 0.06 : 0.01) - index * 0.008,
      turn: 0, tiltX: FACING * 0.7, tiltZ: -0.06 - index * 0.035, scale: right ? 1.1 : 1.3,
    };
  };
  const manaOf = (name: string): string => MANA_LIGHT[SPELLS[name]?.mana ?? "W"];

  const resolveTop = () => {
    const one = stack.pop();
    if (!one) return;
    const name = one.card?.name ?? "";
    const spell = SPELLS[name];
    E().onResolve?.(name);
    if (spell?.permanent) {
      // A permanent drops out of the stack into its row with the chosen slam.
      one.zone = "row";
      one.row = spell.row ?? "far";
      arrange();
      const s = S().play;
      fly(one, s.variant, s.ms * 0.85, s.intensity);
    } else {
      // An instant burns away where it hangs, in its own colour, and is then in the graveyard.
      leave(one, "spell", 380, 1, { colour: manaOf(name) });
      if (name === "Wrath of God") after(200, wipe);
    }
    // What is left on the stack keeps its place.
  };

  const play = (name: string, at: { x: number; y: number } | null) => {
    const spell = SPELLS[name] ?? { mana: "W" as ManaKey, permanent: false };
    const from = at ?? handSpot();
    const s = S();
    const one = put(find(name), "air", null, false, poseAt(from.x, from.y, 0.42));
    E().onCast?.(name);
    flare(0.7);
    const viaStack = s.stack.variant !== "off" || !spell.permanent;
    if (!viaStack) {
      // Straight from the hand to its row.
      one.zone = "row";
      one.row = spell.row ?? "far";
      arrange();
      flashAt(one.home.x, 0.05, one.home.z, manaOf(name), 0.4);
      fly(one, s.play.variant, s.play.ms, s.play.intensity);
      return;
    }
    // Onto the stack: it rises over the board and hangs there, lit, with the board dimmed a little beneath it.
    const index = stack.length;
    stack.push(one);
    one.zone = "stack";
    one.own = true;
    one.air = true;
    one.mesh.castShadow = false;
    const to = stackPose(index);
    const auto = s.stack.variant === "off";
    if (calm()) {
      Object.assign(one.p, to);
      fadeIn(one, 220);
      if (auto) after(350, resolveTop);
      return;
    }
    const start = { ...one.p };
    tween(s.stack.ms, (k) => {
      const e = outCubic(k);
      const p = one.p;
      p.x = lerp(start.x, to.x, e);
      p.y = lerp(start.y, to.y, e) + 0.02 * hump(k);
      p.z = lerp(start.z, to.z, e);
      p.tiltX = lerp(start.tiltX, to.tiltX, e);
      p.tiltZ = lerp(0, to.tiltZ, outBack(k, 2.2));
      p.scale = lerp(start.scale, to.scale, e);
    }, () => {
      flashAt(to.x, to.y - 0.03, to.z, manaOf(name), 0.6);
      if (auto) after(220, resolveTop);
    });
  };

  // ---------------------------------------------------------------------------------------------------------------
  // 4. The world reacts: the board wipe.

  let wipeDim = 1;
  function wipe(): void {
    const victims = cards.filter((one) => one.zone === "row" && one.row === "far");
    if (victims.length === 0) return;
    const s = S();
    const total = Math.min(1500, s.react.wipeMs);
    E().onWipe?.("dim");
    const dimMs = total * 0.2;
    const length = Math.min(450, s.destroy.ms);
    const first = dimMs + 50;
    const each = victims.length > 1 ? Math.max(0, Math.min(60, (total - first - length - 240) / (victims.length - 1))) : 0;
    // From the middle outward.
    victims.sort((a, b) => Math.abs(a.p.x) - Math.abs(b.p.x));
    for (const one of victims) one.zone = "leaving";
    const quiet = calm();
    // The painting darkens for a beat...
    tween(dimMs, (k) => { wipeDim = lerp(1, 0.28, outCubic(k)); }, () => {
      // ...then the flash, and the light comes back.
      E().onWipe?.("flash");
      if (!quiet) {
        flashAt(0, 0.16, z0, "#fff4dc", 2.4);
        // One real explosion low over the row, kept to its brightness and coloured by the world's fire: the flash,
        // the fireball breaking up, and nothing where the footage turns to black smoke.
        const wide = Math.min(0.56, 0.26 + victims.length * 0.025);
        particles.emit({ x: 0, y: 0.03, z: blastZ, life: 0.88, size: wide * 0.7, grow: wide * 1.1, color: D_.blast, to: tint(world.hot), alpha: 0.3, add: 1, lit: 0.6, clip: "blast", from: 3, turn: rand(-0.4, 0.4), flat: Math.max(0.6, Math.sin(pitch)), fadeIn: 0.03, fadeOut: 0.55 });
        nudge(0.004);
        ripple(0, z0, 1.2);
        flare(1);
        tween(260, (k) => { wipeDim = lerp(1.7, 1, outQuad(k)); }, () => { wipeDim = 1; });
      } else tween(300, (k) => { wipeDim = lerp(0.28, 1, k); }, () => { wipeDim = 1; });
    });
    // Each card dies the chosen way, thinned when there are many, starting on its side nearest the blast.
    const thin = victims.length > 6 ? 0.4 : 0.8;
    const blastZ = z0 + ROW_Z.far;
    victims.forEach((one, i) => after(first + i * each, () => leave(one, s.destroy.variant, length, s.destroy.intensity, { thin, from: sideTowards(one, 0, blastZ + 0.03) })));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // 6. Living card art on inspect.

  let looking: Card | null = null;
  let lookBack: Pose | null = null;
  let lookIn = 0;
  const depths = new Map<string, THREE.Texture>();
  const inspect = (pick: Card | null) => {
    const s = S().inspect;
    if (looking) {
      const one = looking;
      const from = { ...one.p };
      const to = lookBack ?? one.home;
      looking = null;
      E().onInspect?.(one.card?.name ?? "card", false);
      const u = one.face.u;
      const done = () => {
        Object.assign(one.p, to);
        u.uLook.value.set(0, 0, 0, 0);
        one.face.material.envMapIntensity = gloss();
        if (one.zone !== "stack") { one.own = false; one.air = false; one.mesh.castShadow = true; }
        shadowsDirty = true;
      };
      if (calm()) { done(); fadeIn(one); return; }
      const z = u.uLook.value.z;
      const w = u.uLook.value.w;
      tween(s.ms * 0.8, (k) => {
        const e = inOutCubic(k);
        const p = one.p;
        p.x = lerp(from.x, to.x, e); p.y = lerp(from.y, to.y, e); p.z = lerp(from.z, to.z, e);
        p.tiltX = lerp(from.tiltX, to.tiltX, e); p.tiltZ = lerp(from.tiltZ, to.tiltZ, e); p.turn = lerp(from.turn, to.turn, e); p.scale = lerp(from.scale, to.scale, e);
        u.uLook.value.z = z * (1 - e);
        u.uLook.value.w = w * (1 - e);
      }, done);
      return;
    }
    const one = pick ?? cards.find((c) => c.zone === "row" && c.row === "far" && !c.own) ?? null;
    if (!one || !one.card || one.own && one.zone !== "stack") return;
    looking = one;
    lookBack = { ...one.p };
    lookIn = 0;
    one.own = true;
    one.air = true;
    one.mesh.castShadow = false;
    shadowsDirty = true;
    E().onInspect?.(one.card.name, true);
    // The depth map: a real one if listed, else the placeholder made from the card's own image.
    if (s.variant !== "off") {
      let depth = depths.get(one.card.name) ?? null;
      if (!depth) {
        depth = depthFor(one.card.name, (one.face.material.map?.image as HTMLImageElement | undefined) ?? null, loader);
        if (depth) { depths.set(one.card.name, depth); textures.push(depth); }
      }
      if (depth) one.face.u.uDepth.value = depth;
    }
    const from = { ...one.p };
    const centre = { x: camera.position.x, y: camera.position.y - Math.sin(pitch) * 0.205, z: -Math.cos(pitch) * 0.205 };
    const to: Pose = { ...centre, turn: 0, tiltX: FACING, tiltZ: 0, scale: 1 };
    if (calm()) {
      Object.assign(one.p, to);
      lookIn = 1;
      fadeIn(one, 220);
      return;
    }
    tween(s.ms, (k) => {
      const e = outCubic(k);
      const p = one.p;
      p.x = lerp(from.x, to.x, e); p.y = lerp(from.y, to.y, e) ; p.z = lerp(from.z, to.z, e);
      p.turn = lerp(from.turn, 0, e); p.scale = lerp(from.scale, 1, e);
      p.tiltX = lerp(from.tiltX, to.tiltX, e);
      lookIn = e;
    }, () => { lookIn = 1; });
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Pointer: hover, drag, click to tap. Kept in plain variables and read by the render loop.
  const pointer = new THREE.Vector2(0, 0);
  const leaning = new THREE.Vector2();
  const lean = new THREE.Vector2();
  const look = new THREE.Vector2();
  let inside = false;
  let hot: Card | null = null;
  const hotAt = new THREE.Vector3();
  let held: Card | null = null;
  let heldMoved = false;
  const downAt = { x: 0, y: 0 };
  const dragTo = new THREE.Vector3();
  const dragVel = new THREE.Vector2();
  const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const pickable: THREE.Object3D[] = [];

  const onMove = (event: PointerEvent) => {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - r.left) / r.width) * 2 - 1, -((event.clientY - r.top) / r.height) * 2 + 1);
    leaning.copy(pointer);
    inside = true;
    if (held && !heldMoved && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 6) {
      heldMoved = true;
      held.own = true;
      held.air = true;
      held.mesh.castShadow = false;
      dragVel.set(0, 0);
      E().onLift?.(held.card?.name ?? "card");
    }
  };
  const onLeave = () => {
    leaning.set(0, 0);
    inside = false;
  };
  const onDown = (event: PointerEvent) => {
    if (looking) { inspect(null); return; }
    if (!hot || hot.zone !== "row" || hot.own) return;
    held = hot;
    heldMoved = false;
    downAt.x = event.clientX;
    downAt.y = event.clientY;
    renderer.domElement.setPointerCapture(event.pointerId);
  };
  const onUp = () => {
    const one = held;
    held = null;
    if (!one) return;
    if (!heldMoved) {
      if (one.zone === "row" && !one.ownTurn) toggleTap(one);
      return;
    }
    // Dropped: it takes its place in the row by where it was let go, and settles.
    if (one.row) {
      const row = cards.filter((c) => c.row === one.row).sort((a, b) => (a === one ? one.p.x : a.home.x) - (b === one ? one.p.x : b.home.x));
      const rest = cards.filter((c) => c.row !== one.row);
      cards.length = 0;
      cards.push(...rest, ...row);
      arrange();
    }
    fly(one, "soft", 200, S().drag.intensity);
  };
  const canvas = renderer.domElement;
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);

  // ---------------------------------------------------------------------------------------------------------------
  // Size, the frame loop, frame times.
  let boxW = 1;
  let boxH = 1;
  const fit = () => {
    if (box.clientWidth === 0) return;
    boxW = box.clientWidth;
    boxH = box.clientHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(boxW, boxH);
    renderer.getDrawingBufferSize(lit.uSize.value);
    shadowsDirty = true;
  };
  const watch = new ResizeObserver(fit);
  watch.observe(box);
  fit();

  let time = 0;
  let dimNow = 1;
  let glossNow = 0.25;
  let holdNow = 0;
  const corner = new THREE.Vector3();
  const eyeBase = new THREE.Vector3();

  const advance = (dt: number) => {
    const s = S();
    const quiet = calm();
    time += dt;
    const t = quiet ? 0 : time;

    // Tweens. A tween added while these run starts on the next frame.
    for (let i = 0, n = tweens.length; i < n; i += 1) {
      const one = tweens[i];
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
    for (let i = tweens.length - 1; i >= 0; i -= 1) if (tweens[i].d < 0) tweens.splice(i, 1);
    if (tweens.length > 0) shadowsDirty = true;

    // Camera: it leans a little with the pointer and takes a knock from a heavy slam.
    lean.lerp(leaning, toward(dt, 0.27));
    const reach = quiet ? 0 : 0.6;
    let knockY = 0;
    if (knock.t < 1) {
      knock.t = Math.min(1, knock.t + dt / 0.24);
      knockY = -knock.amp * kick(knock.t) * 2.2;
    }
    camera.position.set(view.x0 + lean.x * 0.03 * reach, view.height + lean.y * 0.012 * reach + knockY, 0);
    camera.lookAt(aim);
    camera.zoom = 1 + 0.05 * reach;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    shade.uEye.value.copy(camera.position);
    eyeBase.copy(camera.position);

    // The card under the pointer.
    if (inside && !held) {
      pickable.length = 0;
      for (const one of cards) if (one.card && (one.zone === "row" || one.zone === "commander" || one.zone === "stack" || one.zone === "grave" || one.zone === "exile")) pickable.push(one.mesh);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects(pickable, false)[0];
      hot = hit ? (cards.find((one) => one.mesh === hit.object) ?? null) : null;
      if (hit) hotAt.copy(hit.point);
      canvas.style.cursor = hot ? "pointer" : "default";
    } else if (!inside && !held) hot = null;

    // Drag: the card trails the pointer with some lag and leans with its speed.
    if (held && heldMoved) {
      const lag = (s.drag.variant === "loose" ? 1 : 0.45) * s.drag.ms / 1000;
      const height = 0.03 * s.drag.intensity;
      dragPlane.constant = -height;
      ray.setFromCamera(pointer, camera);
      if (ray.ray.intersectPlane(dragPlane, dragTo)) {
        const p = held.p;
        const k = quiet ? 1 : toward(dt, lag);
        const nx = p.x + (dragTo.x - p.x) * k;
        const nz = p.z + (dragTo.z - p.z) * k;
        if (dt > 0) dragVel.lerp(scratch2.set((nx - p.x) / dt, (nz - p.z) / dt), toward(dt, 0.05));
        p.x = nx;
        p.z = nz;
        p.y += (height - p.y) * toward(dt, 0.06);
        const tilt = quiet ? 0 : (s.drag.variant === "loose" ? 1.5 : 0.7) * s.drag.intensity;
        p.tiltZ = Math.max(-0.6, Math.min(0.6, dragVel.x * tilt));
        p.tiltX = Math.max(-0.6, Math.min(0.6, -dragVel.y * tilt));
      }
      shadowsDirty = true;
    }

    // The inspected card leans with the pointer; its art slides by depth and its foil runs.
    look.lerp(pointer, toward(dt, 0.09));
    if (looking) {
      const u = looking.face.u.uLook.value;
      const amount = s.inspect.variant === "off" || quiet ? 0 : s.inspect.intensity * lookIn;
      looking.p.tiltX = FACING + (quiet ? 0 : -look.y * 0.22 * lookIn);
      looking.p.tiltZ = quiet ? 0 : -look.x * 0.3 * lookIn;
      u.x = look.x;
      u.y = look.y;
      u.z = amount;
      u.w = s.inspect.variant === "foil" ? amount : 0;
      looking.face.material.envMapIntensity = gloss() + u.w * 1.1;
    }

    // Cards: ease home unless an effect owns them, then write the transform.
    const home = toward(dt, 0.07);
    const hoverK = toward(dt, s.hover.ms / 1000);
    let moved = false;
    let blot = 0;
    let mirror = 0;
    for (const one of cards) {
      const p = one.p;
      const before = p.x + p.y * 3 + p.z * 5 + p.turn + p.tiltX + p.tiltZ + one.extraY + one.punch;
      if (!one.own) {
        const h = one.home;
        const isHot = one === hot && !held && !looking && one.zone !== "library";
        const want = isHot ? 0.011 * s.hover.intensity * (quiet ? 0.5 : 1) : 0;
        one.lift += (want - one.lift) * hoverK;
        if (one.lift < 0.00002 && want === 0) one.lift = 0;
        p.x += (h.x - p.x) * home;
        p.z += (h.z - p.z) * home;
        p.y += (h.y + one.lift - p.y) * (quiet ? 1 : 0.6);
        p.scale += (h.scale - p.scale) * home;
        if (!one.ownTurn) {
          p.turn += (h.turn - p.turn) * home;
          // Tilt under the pointer: the corner being pressed goes down.
          let tx = 0;
          let tz = 0;
          if (isHot && s.hover.variant === "lift-tilt" && !quiet) {
            tx = Math.max(-1, Math.min(1, (hotAt.z - p.z) / (CH / 2))) * 0.2 * s.hover.intensity;
            tz = -Math.max(-1, Math.min(1, (hotAt.x - p.x) / (CH / 2))) * 0.2 * s.hover.intensity;
          }
          p.tiltX += (tx - p.tiltX) * hoverK;
          p.tiltZ += (tz - p.tiltZ) * hoverK;
        }
      }
      let sx = 0;
      let sz = 0;
      if (one.shake) {
        one.shake.t += dt / 0.22;
        if (one.shake.t >= 1) one.shake = null;
        else {
          const k = kick(one.shake.t) * one.shake.amp * 1.8;
          sx = one.shake.dx * k;
          sz = one.shake.dz * k;
        }
        moved = true;
      }
      const after_ = p.x + p.y * 3 + p.z * 5 + p.turn + p.tiltX + p.tiltZ + one.extraY + one.punch;
      if (Math.abs(after_ - before) > 0.000002) moved = true;
      one.pivot.position.set(p.x + sx, p.y + one.extraY + one.kick.y, p.z + sz);
      one.pivot.rotation.set(p.tiltX + one.kick.x, p.turn, p.tiltZ + one.kick.z);
      if (one.kick.y !== 0 || one.kick.x !== 0) moved = true;
      one.pivot.scale.setScalar(p.scale * (1 + one.punch));

      // A card in the air: it leaves the ground's light and the board's dimming behind as it rises, throws its
      // own soft shadow, and is mirrored in wet ground.
      const h = p.y - GROUND;
      one.face.u.uState.value.w = one.air ? clamp01(h / 0.05) : 0;
      if (one.air && one.face.u.uState.value.y > 0.5 && one.face.u.uBurn.value.x < 0.4 && h < 0.36 && blot < blots.length) {
        const b = blots[blot];
        blot += 1;
        const plane = Math.min(0.0045, p.y - 0.0004);
        const drop = (p.y - plane) / sunFrom.y;
        b.mesh.visible = true;
        b.mesh.position.set(p.x - sunFrom.x * drop, plane, p.z - sunFrom.z * drop);
        b.mesh.rotation.set(-Math.PI / 2, p.turn, 0);
        b.mesh.scale.setScalar(p.scale * (1 + h * 1.2));
        b.u.uSoft.value = 0.0012 + h * 0.14;
        b.u.uOpacity.value = 0.6 / (1 + h * 9);
      }
      const wet = world.wet * Math.min(1, Math.max(0, (p.y - 0.004) / 0.012)) * 0.55 * (1 - clamp01((h - 0.05) / 0.2)) * one.face.u.uState.value.y;
      if (wet > 0.01 && mirror < mirrors.length && one.zone !== "library") {
        const m = mirrors[mirror];
        mirror += 1;
        const k = camera.position.y / (camera.position.y + p.y);
        m.visible = true;
        m.position.set(camera.position.x + (p.x - camera.position.x) * k, 0.0003, camera.position.z + (p.z - camera.position.z) * k);
        m.rotation.set(-Math.PI / 2, p.turn, 0);
        m.scale.setScalar(p.scale * k);
        (m.material as THREE.MeshBasicMaterial).opacity = wet;
      }
    }
    if (moved) shadowsDirty = true;
    // The squash under a slam: for a frame or two the shadow is wider and darker than the card.
    for (let i = squashes.length - 1; i >= 0; i -= 1) {
      const q = squashes[i];
      q.t += dt;
      if (q.t > 0.09 || quiet) { squashes.splice(i, 1); continue; }
      if (blot >= blots.length) continue;
      const b = blots[blot];
      blot += 1;
      const k = q.t / 0.09;
      b.mesh.visible = true;
      b.mesh.position.set(q.x, 0.0008, q.z);
      b.mesh.rotation.set(-Math.PI / 2, q.turn, 0);
      b.mesh.scale.setScalar(1.1 + 0.1 * k);
      b.u.uSoft.value = 0.004 + 0.008 * k;
      b.u.uOpacity.value = 0.75 * (1 - k);
    }
    for (let i = blot; i < blots.length; i += 1) blots[i].mesh.visible = false;
    // Marks on the ground: held by the death that made them, then cooling and fading by themselves.
    for (const mark of scorches) {
      if (!mark.live) continue;
      if (!mark.held) {
        mark.t += dt;
        const k = clamp01(mark.t / mark.fade);
        mark.amount = mark.peak * (1 - k * k * (3 - 2 * k));
        mark.heat *= Math.exp(-dt / 0.45);
        if (k >= 1) { mark.live = false; mark.mesh.visible = false; }
      }
      mark.u.uAmount.value = mark.amount;
      mark.u.uHeat.value = mark.heat;
    }
    for (let i = mirror; i < mirrors.length; i += 1) mirrors[i].visible = false;

    // The world's lamps.
    fireBoost *= Math.exp(-dt / 0.22);
    flashPower *= Math.exp(-dt / 0.13);
    if (flashPower < 0.004) flashPower = 0;
    const flicker = 0.85 + 0.1 * Math.sin(t * 9.1) + 0.07 * Math.sin(t * 23.7);
    fire.intensity = 0.16 * flicker * (1 + fireBoost * 3);
    shade.uFirePower.value = flicker * 0.9 * (1 + fireBoost * 2.2);
    // A spell hanging on the stack lights the ground under it in its colour.
    const topOfStack = stack.length > 0 ? stack[stack.length - 1] : null;
    holdNow += ((topOfStack ? 0.22 : 0) - holdNow) * toward(dt, 0.12);
    if (topOfStack && holdNow > flashPower) {
      flash.position.set(topOfStack.p.x, Math.max(0.04, topOfStack.p.y - 0.06), topOfStack.p.z + 0.02);
      flash.color.set(manaOf(topOfStack.card?.name ?? ""));
    } else {
      flash.position.copy(flashPos);
      flash.color.copy(flashColour);
    }
    const lampPower = Math.max(flashPower, holdNow) * (quiet ? 0.4 : 1);
    // A local lamp (rework) touches the cards far more gently: it colours them, it never washes the struck one out.
    flash.intensity = lampPower * (flashLocal && !(topOfStack && holdNow > flashPower) ? 0.014 : 0.1);
    shade.uFlash.value.copy(flash.position);
    const local = flashLocal && !(topOfStack && holdNow > flashPower);
    shade.uFlashWall.value = local ? 0 : 1;
    shade.uFlashReach.value = local ? 0.13 : 0.2;
    flash.distance = local ? 0.22 : 0.32;
    // The lamp that lights the cards hangs higher than the one the ground sees, so it washes over a few cards
    // rather than burning out the nearest one.
    flash.position.y += local ? 0.035 : 0.05;
    shade.uFlashColor.value.copy(flash.color);
    shade.uFlashPower.value = lampPower * 2.2;
    shade.uTime.value = t;

    // The board dims under the stack and under an inspected card, and for the beat before a board wipe.
    const dimTo = (looking ? 0.5 : topOfStack ? 1 - 0.32 * s.stack.intensity : 1);
    dimNow += (dimTo - dimNow) * toward(dt, 0.1);
    shade.uDim.value = dimNow * wipeDim;
    // Card readability (the same four settings as the game table's menu): how much the painting's light colours the
    // cards, how dark its shadows may make them (here 1 keeps the lab's own floor of 0.25), shine, and brightness.
    const cardLook = s.cards;
    lit.uDim.value = dimNow * Math.min(1.25, wipeDim) * cardLook.cardBrightness;
    lit.uSoak.value = soaking ? cardLook.cardLight : 0;
    lit.uClamp!.value.x = Math.max(0.05, 1 - 0.75 * cardLook.cardShadow);
    floorShade.opacity = 0.62 * Math.min(1.25, cardLook.cardShadow);
    lit.uAmbient!.value = cardLook.cardAmbient ?? 0;
    if (cardLook.cardGloss !== glossNow) {
      glossNow = cardLook.cardGloss;
      for (const one of cards) if (one !== looking) one.face.material.envMapIntensity = glossNow;
    }

    for (let i = 0; i < 2; i += 1) {
      if (ripples[i].z < 0) continue;
      rippleTime[i].t += dt;
      ripples[i].z = rippleTime[i].t >= rippleTime[i].d ? -1 : rippleTime[i].t / rippleTime[i].d;
    }
    shade.uShimmer.value = s.react.shimmer && world.key === "wasteland" && !quiet ? 1 : 0;

    // The ambient layer: motes of ash or dust drifting through the light, and the odd ember off the fire.
    particles.setCap(s.particles.cap);
    particles.setSheets(s.particles.sheets);
    setParticleLight(particles, s.particles.lit);
    const ambientOn = s.react.ambient && !quiet;
    if (ambientOn) {
      const want = Math.round(s.react.density * 140);
      for (let i = 0; i < 2 && particles.ambient() < want; i += 1) {
        if (Math.random() < 0.15) {
          particles.emit({
            x: fx + rand(-0.01, 0.01), y: 0.03, z: fz + rand(-0.01, 0.01), vx: rand(-0.012, 0.02), vy: rand(0.02, 0.05), vz: rand(-0.01, 0.01),
            life: rand(3, 6), size: rand(0.002, 0.0035), grow: 0.001, color: C.fire, add: 1, lit: 0.2, fadeIn: 0.3, ambient: true,
          });
        } else {
          particles.emit({
            x: rand(-0.6, 0.6), y: rand(0.01, 0.24), z: z0 + rand(-0.32, 0.26), vx: rand(0.004, 0.014), vy: rand(-0.003, 0.004), vz: rand(-0.004, 0.004),
            life: rand(5, 9), size: rand(0.0022, 0.0055), color: world.key === "drevan" ? C.sun : C.mote, alpha: rand(0.4, 0.85), add: 0.7, lit: 1, fadeIn: 1.4, ambient: true,
          });
        }
      }
    }
    particles.update(dt);
    groundDust.update(dt, camera);
    dustLab.update(dt, camera);
    spells.prepare(s.bolt.spell);
    spells.update(dt, camera);
    rework.update(dt, time);
    mists.forEach((mist, i) => {
      mist.visible = s.react.ambient;
      mist.position.x = ((((-1 + i * 0.26 + t * (0.012 + (i % 3) * 0.004)) + 1.3) % 2.6) + 2.6) % 2.6 - 1.3;
    });
    shaftU.uTime.value = t;
    shaftU.uPower.value = s.react.shaftPower;
    shafts[0].visible = s.react.shafts !== "off";
    shafts[1].visible = s.react.shafts === "two";

    // Power and toughness tabs hang from the lower edge of their cards. A tab is drawn over the canvas, so one that
    // would show through a card held above the board (the stack, a card being inspected or carried) is hidden.
    let covers = 0;
    for (const one of cards) {
      if (!one.air || one.p.y < 0.02 || covers >= cover.length) continue;
      const box4 = cover[covers];
      covers += 1;
      box4.set(1e9, 1e9, -1e9, -1e9);
      const c = Math.cos(one.p.turn);
      const sn = Math.sin(one.p.turn);
      for (let i = 0; i < 4; i += 1) {
        const lx = (i % 2 === 0 ? -0.5 : 0.5) * CW * one.p.scale;
        const lz = (i < 2 ? -0.5 : 0.5) * CH * one.p.scale;
        corner.set(lx * c + lz * sn, 0, -lx * sn + lz * c).applyEuler(one.pivot.rotation).add(one.pivot.position).project(camera);
        const px = (corner.x * 0.5 + 0.5) * boxW;
        const py = (0.5 - corner.y * 0.5) * boxH;
        box4.set(Math.min(box4.x, px), Math.min(box4.y, py), Math.max(box4.z, px), Math.max(box4.w, py));
      }
    }
    for (const one of cards) {
      if (!one.tab) continue;
      const show = (one.zone === "row" || one.zone === "leaving") && !one.own && one.face.u.uState.value.y > 0.9;
      if (one.tabPunch > 0) one.tabPunch = Math.max(0, one.tabPunch - dt / 0.26);
      if (!show) {
        if (one.tabKey !== "hidden") { one.tabKey = "hidden"; one.tab.style.opacity = "0"; }
        continue;
      }
      const p = one.p;
      const c = Math.cos(p.turn);
      const sn = Math.sin(p.turn);
      let right = -1e9;
      let bottom = -1e9;
      let left = 1e9;
      for (let i = 0; i < 4; i += 1) {
        const lx = (i % 2 === 0 ? -0.5 : 0.5) * CW * p.scale;
        const lz = (i < 2 ? -0.5 : 0.5) * CH * p.scale;
        corner.set(p.x + lx * c + lz * sn, p.y, p.z - lx * sn + lz * c).project(camera);
        const px = (corner.x * 0.5 + 0.5) * boxW;
        const py = (0.5 - corner.y * 0.5) * boxH;
        if (px > right) right = px;
        if (px < left) left = px;
        if (py > bottom) bottom = py;
      }
      let hidden = false;
      for (let i = 0; i < covers; i += 1) if (right > cover[i].x && right - 20 < cover[i].z && bottom + 14 > cover[i].y && bottom < cover[i].w) hidden = true;
      if (hidden) {
        if (one.tabKey !== "hidden") { one.tabKey = "hidden"; one.tab.style.opacity = "0"; }
        continue;
      }
      const wide = (right - left) * (one.tapped ? CW / CH : 1);
      const size = Math.max(9, wide * 0.19);
      const punch = 1 + 0.7 * (one.tabPunch > 0 ? outBack(1 - one.tabPunch, 2.5) * -1 + 1 : 0);
      const key = `${right.toFixed(1)},${bottom.toFixed(1)},${size.toFixed(1)},${punch.toFixed(3)}`;
      if (key !== one.tabKey) {
        one.tabKey = key;
        one.tab.style.fontSize = `${size.toFixed(1)}px`;
        one.tab.style.opacity = one.damage > 0 ? "1" : "0.86";
        one.tab.style.transform = `translate(${right.toFixed(1)}px, ${(bottom - size * 0.28).toFixed(1)}px) translateX(-100%) scale(${punch.toFixed(3)})`;
      }
    }

    if (shadowsDirty) {
      renderer.shadowMap.needsUpdate = true;
      shadowsDirty = false;
    }
    renderer.render(scene, camera);
  };
  const scratch2 = new THREE.Vector2();
  const cover = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];

  // Frame times: the gap between frames (what the eye sees) and the time this loop itself takes.
  const recent: Array<{ at: number; gap: number; real: number; work: number }> = [];
  const fresh = () => ({ frames: 0, sum: 0, worst: 0, over20: 0, worstReal: 0, over20Real: 0, workSum: 0, workWorst: 0 });
  let mark = fresh();
  let frozen = false;
  let frame = 0;
  let last = -1;
  let lastReal = 0;
  let shown = 0;
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    if (document.hidden) { last = -1; return; }
    if (last < 0) { last = now; lastReal = performance.now(); return; }
    const gap = now - last;
    if (gap < 12) return; // At most 60 frames a second, also on a faster screen.
    last = now;
    const began = performance.now();
    const real = began - lastReal;
    lastReal = began;
    advance(frozen ? 0 : Math.min(0.05, gap / 1000));
    const work = performance.now() - began;
    if (frozen) return;
    recent.push({ at: now, gap, real, work });
    while (recent.length > 0 && recent[0].at < now - 2000) recent.shift();
    mark.frames += 1; mark.sum += gap; mark.worst = Math.max(mark.worst, gap); mark.over20 += gap > 20 ? 1 : 0;
    mark.worstReal = Math.max(mark.worstReal, real); mark.over20Real += real > 20 ? 1 : 0; mark.workSum += work; mark.workWorst = Math.max(mark.workWorst, work);
    if (now - shown > 300) {
      shown = now;
      let sum = 0;
      let worst = 0;
      let workSum = 0;
      let worstReal = 0;
      for (const one of recent) { sum += one.gap; worst = Math.max(worst, one.gap); worstReal = Math.max(worstReal, one.real); workSum += one.work; }
      const n = Math.max(1, recent.length);
      o.onReadout(`frame ${(sum / n).toFixed(1)} ms mean, ${worst.toFixed(1)} worst (last 2 s) · real clock worst ${worstReal.toFixed(1)} · script ${(workSum / n).toFixed(1)} ms · ${particles.alive()} particles · ${cards.length} cards`);
    }
  };
  frame = requestAnimationFrame(tick);

  // ---------------------------------------------------------------------------------------------------------------
  // What the lab's buttons and keys call.
  let turnOf = 0;
  /** The card an effect falls on: the one under the pointer if it will do, else the next in turn. */
  const choose = (ok: (one: Card) => boolean): Card | null => {
    if (hot && ok(hot)) return hot;
    const all = cards.filter(ok);
    if (all.length === 0) return null;
    turnOf += 1;
    return all[turnOf % all.length];
  };
  const inRow = (one: Card) => one.zone === "row" && !one.own;
  const creature = (one: Card) => inRow(one) && one.row === "far";

  const reset = () => {
    tweens.length = 0;
    squashes.length = 0;
    for (const one of [...undo]) one();
    undo.clear();
    for (const mark of scorches) { mark.live = false; mark.mesh.visible = false; }
    rework.clear();
    dustLab.clear();
    particles.clear();
    for (const ribbon of ribbons) freeRibbon(ribbon);
    for (const one of [...cards]) remove(one);
    stack.length = 0;
    looking = null;
    held = null;
    hot = null;
    wipeDim = 1;
    knock = { t: 1, amp: 0 };
    ripples[0].z = -1;
    ripples[1].z = -1;
    if (edgeGlow) edgeGlow.style.opacity = "0";
    populate();
  };

  return {
    play,
    resolve: resolveTop,
    tap: () => { const one = choose((c) => inRow(c) && !c.ownTurn); if (one) toggleTap(one); },
    draw,
    bolt: (toPlayer, pick) => bolt(toPlayer ? null : pick !== undefined ? (cards.filter(creature)[pick] ?? null) : choose(creature)),
    creatures: () => cards.filter(creature).map((one) => `${one.card?.name ?? "?"} ${one.pt ? one.pt.join("/") : ""}`),
    destroy: () => { const one = choose(inRow); if (one) leave(one, S().destroy.variant, S().destroy.ms, S().destroy.intensity); },
    exile: () => { const one = choose(inRow); if (one) leave(one, S().exile.variant, S().exile.ms, S().exile.intensity); },
    wipe,
    inspect: () => inspect(looking ? null : (hot && hot.card && (!hot.own || hot.zone === "stack") ? hot : null)),
    stress: () => {
      // Ten effects on the same frame.
      const s = S();
      const picked = new Set<Card>();
      const take = (ok: (one: Card) => boolean) => {
        const one = cards.find((c) => ok(c) && !picked.has(c)) ?? null;
        if (one) picked.add(one);
        return one;
      };
      for (let i = 0; i < 3; i += 1) bolt(take(creature));
      for (let i = 0; i < 2; i += 1) { const one = take((c) => inRow(c) && c.row === "mid"); if (one) leave(one, s.destroy.variant, s.destroy.ms, s.destroy.intensity); }
      const gone_ = take((c) => inRow(c) && c.row === "near");
      if (gone_) leave(gone_, s.exile.variant, s.exile.ms, s.exile.intensity);
      for (let i = 0; i < 2; i += 1) { const one = take((c) => inRow(c) && c.row === "near"); if (one) toggleTap(one); }
      draw();
      const slammed = put(find("Shivan Dragon"), "row", "far", false, poseAt(window.innerWidth / 2, window.innerHeight * 0.9, 0.42));
      arrange();
      fly(slammed, "heavy", s.play.ms, s.play.intensity);
    },
    reset,
    stackSize: () => stack.length,
    perfMark: () => { mark = fresh(); },
    perfRead: () => ({
      frames: mark.frames, mean: mark.sum / Math.max(1, mark.frames), worst: mark.worst, over20: mark.over20, worstReal: mark.worstReal, over20Real: mark.over20Real,
      workMean: mark.workSum / Math.max(1, mark.frames), workWorst: mark.workWorst, particles: particles.alive(),
    }),
    freeze: (on) => { frozen = on; },
    step: (ms) => {
      let left = ms / 1000;
      while (left > 0.0001) {
        const dt = Math.min(1 / 60, left);
        advance(dt);
        left -= dt;
      }
    },
    dispose: () => {
      gone = true;
      cancelAnimationFrame(frame);
      watch.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      tweens.length = 0;
      for (const one of [...undo]) one();
      undo.clear();
      for (const one of cards) {
        one.face.material.dispose();
        one.tab?.remove();
      }
      edgeGlow?.remove();
      scene.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(material)) material.forEach((m) => m.dispose());
        else material?.dispose();
      });
      particles.dispose();
      groundDust.dispose();
      spells.dispose();
      dustLab.dispose();
      rework.dispose();
      edge.dispose();
      noEdge.dispose();
      iron.dispose();
      for (const texture of textures) texture.dispose();
      around?.dispose();
      pmrem.dispose();
      sky.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      box.removeChild(canvas);
    },
  };
}

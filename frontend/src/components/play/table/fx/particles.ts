/*
 * Every particle on the table: camera-facing quads drawn by ONE instanced mesh from one pool with a hard cap.
 * A particle can add light or cover what is behind it (one blend mode handles both), can play a flipbook from the
 * shared atlas, and takes the painting's light at its place on screen from the same blurred plate texture the cards
 * use, so embers and dust sit in the world.
 *
 * FLIPBOOKS ARE PLACEHOLDERS. No painted footage exists yet, so each sheet is drawn with canvas noise when the page
 * loads. A real sheet replaces a placeholder by file name: put an image with transparency in
 * frontend/public/dev-lab/fx/ (a grid of frames, left to right, top to bottom) and name it in `real` on the sheet
 * below with its grid. Two sheets are wired that way already, from the CC0 Unity Labs set in dev-lab/fx/unity
 * (see SOURCE.md there); the lab's "Flipbooks" switch chooses between them and the placeholders.
 *
 * FOOTAGE. Beside the small atlas there is a second one that holds the Unity sheets whole, every frame at its own
 * shape (a flame is twice as tall as wide). A particle that names a `clip` plays from it at the footage's own
 * frame rate, from any start frame, looping or not, with neighbouring frames blended. The leaving-play effects use
 * these; they do not depend on the "Flipbooks" switch.
 */

import * as THREE from "three";

const COLS = 8;
const CELL = 128;

/**
 * A real sheet: its file, its grid (columns, rows), whether its frames fade out by themselves, and whether to keep
 * only its brightness so the particle's own colour (a mana colour, say) tints it.
 */
interface RealSheet { file: string; grid: [number, number]; selfFade: boolean; mono?: boolean }
interface SheetSpec { frames: number; real?: RealSheet; draw: (g: CanvasRenderingContext2D, k: number, rnd: () => number) => void }
export type SheetSet = "placeholder" | "unity";
export type SheetName = "dot" | "spark" | "flake" | "smoke" | "burst" | "ring";

/** A soft round blob. */
function blob(g: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number): void {
  if (r <= 0 || alpha <= 0) return;
  const fade = g.createRadialGradient(x, y, 0, x, y, r);
  fade.addColorStop(0, `rgba(255,255,255,${alpha})`);
  fade.addColorStop(0.55, `rgba(255,255,255,${alpha * 0.35})`);
  fade.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = fade;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

/** The sheets, in atlas order. `k` runs 0 to 1 over a sheet's frames; `rnd` repeats the same numbers every frame. */
const SHEETS: Record<SheetName, SheetSpec> = {
  dot: { frames: 1, draw: (g) => blob(g, 64, 64, 60, 1) },
  spark: {
    frames: 1,
    draw: (g) => {
      blob(g, 64, 64, 26, 1);
      const line = g.createLinearGradient(4, 0, 124, 0);
      line.addColorStop(0, "rgba(255,255,255,0)");
      line.addColorStop(0.5, "rgba(255,255,255,1)");
      line.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = line;
      g.fillRect(4, 60, 120, 8);
    },
  },
  flake: {
    frames: 1,
    draw: (g, _k, rnd) => {
      g.fillStyle = "rgba(255,255,255,0.95)";
      g.beginPath();
      for (let i = 0; i < 7; i += 1) {
        const a = (i / 7) * Math.PI * 2;
        const r = 26 + rnd() * 26;
        g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r * 0.7);
      }
      g.fill();
    },
  },
  // A puff that swells, breaks up and thins.
  smoke: {
    frames: 16, real: { file: "/dev-lab/fx/unity/WispySmoke01_8x8.webp", grid: [8, 8], selfFade: false },
    draw: (g, k, rnd) => {
      for (let i = 0; i < 14; i += 1) {
        const a = rnd() * Math.PI * 2;
        const reach = (6 + rnd() * 30) * (0.35 + k * 0.9);
        const r = (14 + rnd() * 16) * (0.6 + k * 0.7);
        const born = rnd() * 0.3;
        const alpha = Math.max(0, Math.min(1, (k - born * 0.4) * 6)) * (1 - k) ** 1.4 * (0.22 + rnd() * 0.2);
        blob(g, 64 + Math.cos(a) * reach, 64 + Math.sin(a) * reach - k * 8, Math.min(r, 60), alpha * 1.6);
      }
    },
  },
  // Rays that shoot out of a bright core and die.
  burst: {
    frames: 16, real: { file: "/dev-lab/fx/unity/Explosion01-light_5x5.webp", grid: [5, 5], selfFade: false, mono: true },
    draw: (g, k, rnd) => {
      blob(g, 64, 64, 18 + 40 * Math.sqrt(k), (1 - k) ** 2);
      g.lineCap = "round";
      for (let i = 0; i < 18; i += 1) {
        const a = rnd() * Math.PI * 2;
        const long = 22 + rnd() * 36;
        const head = Math.min(1, k * (1.6 + rnd())) * long;
        const tail = Math.max(0, head - long * (0.5 - k * 0.3));
        g.strokeStyle = `rgba(255,255,255,${(1 - k) ** 1.5 * (0.5 + rnd() * 0.5)})`;
        g.lineWidth = 1 + rnd() * 2.2 * (1 - k);
        g.beginPath();
        g.moveTo(64 + Math.cos(a) * tail, 64 + Math.sin(a) * tail);
        g.lineTo(64 + Math.cos(a) * head, 64 + Math.sin(a) * head);
        g.stroke();
      }
    },
  },
  // A ring of dust that runs outward along the ground and breaks up.
  ring: {
    frames: 16,
    draw: (g, k, rnd) => {
      const radius = 10 + 46 * (1 - (1 - k) ** 2.2);
      for (let i = 0; i < 44; i += 1) {
        const a = (i / 44) * Math.PI * 2 + rnd() * 0.2;
        const r = radius * (0.9 + rnd() * 0.16);
        blob(g, 64 + Math.cos(a) * r, 64 + Math.sin(a) * r, (4 + rnd() * 7) * (0.7 + k), (1 - k) ** 1.3 * (0.2 + rnd() * 0.5));
      }
    },
  },
};

const ORDER: SheetName[] = ["dot", "spark", "flake", "smoke", "burst", "ring"];

/** Where each sheet starts in the atlas, in cells. Each sheet starts on a fresh row unless it is a single frame. */
interface Cells { first: number; frames: number; selfFade: boolean }
function plan(): Record<SheetName, Cells> {
  const out = {} as Record<SheetName, Cells>;
  let cell = 0;
  for (const name of ORDER) {
    const { frames } = SHEETS[name];
    if (frames > 1 && cell % COLS !== 0) cell += COLS - (cell % COLS);
    out[name] = { first: cell, frames, selfFade: frames > 1 };
    cell += frames;
  }
  return out;
}

/** A small repeatable random source, so a sheet's blobs stay put from frame to frame. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildAtlas(): { texture: THREE.CanvasTexture; cells: Record<SheetName, Cells>; rows: number; use: (set: SheetSet) => void } {
  const cells = plan();
  const last = ORDER[ORDER.length - 1];
  const rows = Math.ceil((cells[last].first + cells[last].frames) / COLS);
  const canvas = document.createElement("canvas");
  canvas.width = COLS * CELL;
  canvas.height = rows * CELL;
  const texture = new THREE.CanvasTexture(canvas);
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.flipY = false;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  let current: SheetSet | null = null;
  const use = (set: SheetSet): void => {
    if (!g || set === current) return;
    current = set;
    ORDER.forEach((name, index) => {
      const sheet = SHEETS[name];
      const { first, frames } = cells[name];
      const paint = (frame: number, drawer: () => void) => {
        const cell = first + frame;
        const x = (cell % COLS) * CELL;
        const y = Math.floor(cell / COLS) * CELL;
        g.save();
        g.beginPath();
        g.rect(x, y, CELL, CELL);
        g.clip();
        g.clearRect(x, y, CELL, CELL);
        g.translate(x, y);
        drawer();
        g.restore();
        return [x, y];
      };
      // The placeholder is always drawn first, so a real sheet that is missing leaves it in place.
      for (let frame = 0; frame < frames; frame += 1) {
        const rnd = seeded(index * 977 + 13);
        paint(frame, () => sheet.draw(g, frames === 1 ? 0 : frame / (frames - 1), rnd));
      }
      cells[name].selfFade = frames > 1;
      const real = sheet.real;
      if (set !== "unity" || !real) return;
      const image = new Image();
      image.onload = () => {
        if (current !== set) return;
        const [cols, lines] = real.grid;
        const w = image.width / cols;
        const h = image.height / lines;
        const total = cols * lines;
        for (let frame = 0; frame < frames; frame += 1) {
          // The sheet's frames are spread evenly over ours.
          const from = Math.min(total - 1, Math.floor((frame * total) / frames));
          const [x, y] = paint(frame, () => g.drawImage(image, (from % cols) * w, Math.floor(from / cols) * h, w, h, 0, 0, CELL, CELL));
          if (real.mono) {
            const pixels = g.getImageData(x, y, CELL, CELL);
            const d = pixels.data;
            for (let i = 0; i < d.length; i += 4) {
              const v = Math.max(d[i], d[i + 1], d[i + 2]);
              d[i] = v; d[i + 1] = v; d[i + 2] = v;
            }
            g.putImageData(pixels, x, y);
          }
        }
        cells[name].selfFade = real.selfFade;
        texture.needsUpdate = true;
      };
      image.src = real.file;
    });
    texture.needsUpdate = true;
  };
  use("placeholder");
  return { texture, cells, rows, use };
}

/**
 * Footage clips: where each sheet sits in the footage atlas (pixels), its grid, its own frame rate, whether it loops,
 * a frame's height over its width, and how far up the frame the thing stands (so a flame is placed by its foot).
 * `mono` keeps only brightness, so the particle's colour tints it and dark smoke in the footage adds nothing.
 */
interface ClipSpec { file: string; at: [number, number, number, number]; grid: [number, number]; fps: number; loop: boolean; aspect: number; foot: number; mono?: boolean }
export type ClipName = "flame" | "lick" | "wispy" | "wisp" | "blast" | "hit";
const FOOT_W = 2048;
const FOOT_H = 2048;
const DIR = "/dev-lab/fx/unity/";
const CLIPS: Record<ClipName, ClipSpec> = {
  wispy: { file: "WispySmoke01_8x8.webp", at: [0, 0, 1024, 1024], grid: [8, 8], fps: 30, loop: true, aspect: 1, foot: 0.5 },
  blast: { file: "Explosion02_5x5.webp", at: [1024, 0, 1024, 1024], grid: [5, 5], fps: 25, loop: false, aspect: 1, foot: 0.5, mono: true },
  flame: { file: "Flame03_16x4.webp", at: [0, 1024, 1024, 512], grid: [16, 4], fps: 30, loop: true, aspect: 2, foot: 0.14 },
  lick: { file: "SmallFlame01_16x4.webp", at: [1024, 1024, 1024, 512], grid: [16, 4], fps: 30, loop: true, aspect: 2, foot: 0.13 },
  wisp: { file: "CandleSmoke01_20x4.webp", at: [0, 1536, 1024, 512], grid: [20, 4], fps: 30, loop: true, aspect: 2.5, foot: 0.1 },
  hit: { file: "Explosion01-light_5x5.webp", at: [1024, 1536, 512, 512], grid: [5, 5], fps: 25, loop: false, aspect: 1, foot: 0.5, mono: true },
};
const CLIP_ORDER = Object.keys(CLIPS) as ClipName[];
/** How long a clip takes to play through once, in seconds. */
export const clipSeconds = (name: ClipName): number => (CLIPS[name].grid[0] * CLIPS[name].grid[1]) / CLIPS[name].fps;
export const clipFrames = (name: ClipName): number => CLIPS[name].grid[0] * CLIPS[name].grid[1];

function buildFootage(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = FOOT_W;
  canvas.height = FOOT_H;
  const texture = new THREE.CanvasTexture(canvas);
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return texture;
  for (const name of CLIP_ORDER) {
    const clip = CLIPS[name];
    const image = new Image();
    image.onload = () => {
      const [x, y, w, h] = clip.at;
      g.clearRect(x, y, w, h);
      g.drawImage(image, x, y, w, h);
      if (clip.mono) {
        const pixels = g.getImageData(x, y, w, h);
        const d = pixels.data;
        for (let i = 0; i < d.length; i += 4) {
          const v = Math.max(d[i], d[i + 1], d[i + 2]);
          d[i] = v; d[i + 1] = v; d[i + 2] = v;
        }
        g.putImageData(pixels, x, y);
      }
      texture.needsUpdate = true;
    };
    image.src = DIR + clip.file;
  }
  return texture;
}

export interface Spawn {
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  life: number;
  /** Size at birth and at death, in scene units. */
  size: number; grow?: number;
  color: THREE.Color; alpha?: number;
  /** 1 adds light, 0 covers what is behind. */
  add?: number;
  /** How much of the painting's light it takes, 0 to 1. */
  lit?: number;
  sheet?: SheetName;
  spin?: number; turn?: number;
  /** Pull along y per second squared (negative rises) and how fast speed dies. */
  gravity?: number; drag?: number;
  /** Stretch along the direction of travel (sparks). */
  stretch?: number;
  /** How flat it lies: 1 faces the camera, less squashes it as a ring on the ground would look. */
  flat?: number;
  /** Seconds it takes to appear. */
  fadeIn?: number;
  /** Counted separately, so the ambient layer knows how many of its own are alive. */
  ambient?: boolean;
  /** Footage instead of a sheet. `from` is the frame it starts on; `rate` scales the footage's own speed (1 is natural). */
  clip?: ClipName; from?: number; rate?: number; loop?: boolean;
  /** Mirror the picture left to right. */
  flip?: boolean;
  /** The colour it has cooled or dulled to by the end of its life. */
  to?: THREE.Color;
  /** The share of its life it spends fading out (default 0.6 for a single frame, 0.35 for footage). */
  fadeOut?: number;
  /** A steady push along the ground, per second squared (wind). */
  ax?: number; az?: number;
  /** How deeply its brightness wavers, 0 to 1 (embers). */
  flicker?: number;
  /** Seconds before it appears. */
  delay?: number;
}

export interface Particles {
  mesh: THREE.Mesh;
  emit: (spawn: Spawn) => boolean;
  update: (dt: number) => void;
  alive: () => number;
  ambient: () => number;
  setCap: (cap: number) => void;
  setSheets: (set: SheetSet) => void;
  /**
   * Where the blurred painting lies on the canvas, as a scale and an offset from the canvas's 0 to 1 coordinates to
   * the painting's. The lab's painting fills its canvas (the default, 1 1 0 0); the game table's may not.
   */
  setPlateMap: (sx: number, sy: number, ox: number, oy: number) => void;
  clear: () => void;
  dispose: () => void;
}

const MAX = 1200;

/**
 * `lit` holds the blurred plate-light texture and its mean, shared with the card materials.
 */
export function createParticles(lit: { uGlow: { value: THREE.Texture }; uMean: { value: THREE.Vector3 }; uSoak: { value: number } }): Particles {
  const atlas = buildAtlas();
  const footage = buildFootage();
  let cap = 600;
  let count = 0;
  let ambient = 0;

  // The simulation, one flat array per value.
  const px = new Float32Array(MAX), py = new Float32Array(MAX), pz = new Float32Array(MAX);
  const vx = new Float32Array(MAX), vy = new Float32Array(MAX), vz = new Float32Array(MAX);
  const age = new Float32Array(MAX), life = new Float32Array(MAX);
  const size = new Float32Array(MAX), grow = new Float32Array(MAX);
  const cr = new Float32Array(MAX), cg = new Float32Array(MAX), cb = new Float32Array(MAX), ca = new Float32Array(MAX);
  const add = new Float32Array(MAX), light = new Float32Array(MAX);
  const first = new Float32Array(MAX), frames = new Float32Array(MAX);
  const turn = new Float32Array(MAX), spin = new Float32Array(MAX);
  const gravity = new Float32Array(MAX), drag = new Float32Array(MAX);
  const stretch = new Float32Array(MAX), flat = new Float32Array(MAX), fadeIn = new Float32Array(MAX);
  const tr = new Float32Array(MAX), tg = new Float32Array(MAX), tb = new Float32Array(MAX);
  const clipOf = new Float32Array(MAX), from = new Float32Array(MAX), rate = new Float32Array(MAX), looping = new Float32Array(MAX);
  const flip = new Float32Array(MAX), fadeOut = new Float32Array(MAX), ax = new Float32Array(MAX), az = new Float32Array(MAX), flicker = new Float32Array(MAX);
  const isAmbient = new Uint8Array(MAX);
  const selfFade = new Uint8Array(MAX);
  const all = [px, py, pz, vx, vy, vz, age, life, size, grow, cr, cg, cb, ca, add, light, first, frames, turn, spin, gravity, drag, stretch, flat, fadeIn, tr, tg, tb, clipOf, from, rate, looping, flip, fadeOut, ax, az, flicker];

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const instanced = (name: string, width: number) => {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(MAX * width), width);
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
    return attribute;
  };
  const aPos = instanced("aPos", 3);
  const aMisc = instanced("aMisc", 4); // size, turn, stretch, flat
  const aUv = instanced("aUv", 4); // where this frame and the next start in their atlas
  const aCell = instanced("aCell", 4); // a frame's size in the atlas, blend, which atlas (0 sheets, 1 footage)
  const aShape = instanced("aShape", 3); // height over width, how far up the frame its foot is, mirrored
  const aColor = instanced("aColor", 4);
  const aMix = instanced("aMix", 2); // add, lit
  const aVel = instanced("aVel", 3);
  geometry.instanceCount = 0;

  const material = new THREE.ShaderMaterial({
    uniforms: { uAtlas: { value: atlas.texture }, uFootage: { value: footage }, uGlow: lit.uGlow, uMean: lit.uMean, uSoak: lit.uSoak, uLit: { value: 1 }, uPlate: { value: new THREE.Vector4(1, 1, 0, 0) } },
    vertexShader: `
      attribute vec3 aPos; attribute vec4 aMisc; attribute vec4 aUv; attribute vec4 aCell; attribute vec3 aShape; attribute vec4 aColor; attribute vec2 aMix; attribute vec3 aVel;
      uniform sampler2D uGlow; uniform vec3 uMean; uniform float uSoak; uniform float uLit; uniform vec4 uPlate;
      varying vec2 vA; varying vec2 vB; varying vec2 vBlend; varying vec4 vColor; varying float vAdd;
      void main() {
        vec4 mv = viewMatrix * vec4(aPos, 1.0);
        vec2 corner = position.xy;
        float c = cos(aMisc.y);
        float s = sin(aMisc.y);
        // The quad stands on its foot: a flame grows up from the point it was lit at.
        vec2 shaped = vec2(corner.x, (corner.y + 0.5 - aShape.y) * aShape.x);
        vec2 off = vec2(c * shaped.x - s * shaped.y, s * shaped.x + c * shaped.y) * aMisc.x;
        off.y *= aMisc.w;
        if (aMisc.z > 0.0) {
          vec2 along = (viewMatrix * vec4(aVel, 0.0)).xy;
          float speed = length(along);
          if (speed > 0.00001) {
            along /= speed;
            off = along * corner.x * aMisc.x * (1.0 + aMisc.z * speed) + vec2(-along.y, along.x) * corner.y * aMisc.x * 0.5;
          }
        }
        mv.xy += off;
        gl_Position = projectionMatrix * mv;
        // The painting's light where this particle is on screen.
        vec4 centre = projectionMatrix * viewMatrix * vec4(aPos, 1.0);
        // uPlate maps the screen onto the blurred painting, for a painting that does not fill the canvas.
        vec3 plate = clamp(texture2D(uGlow, clamp((centre.xy / centre.w * 0.5 + 0.5) * uPlate.xy + uPlate.zw, 0.0, 1.0)).rgb / uMean, 0.25, 1.9);
        vColor = vec4(aColor.rgb * mix(vec3(1.0), plate, aMix.y * uSoak * uLit), aColor.a);
        vAdd = aMix.x;
        vec2 uv = vec2(corner.x + 0.5, 0.5 - corner.y);
        if (aShape.z > 0.5) uv.x = 1.0 - uv.x;
        // Footage frames sit edge to edge: stay a hair inside, so a neighbour never shows along the rim.
        if (aCell.w > 0.5) uv = mix(vec2(0.012), vec2(0.988), uv);
        vA = aUv.xy + uv * aCell.xy;
        vB = aUv.zw + uv * aCell.xy;
        vBlend = vec2(aCell.z, aCell.w);
      }`,
    fragmentShader: `
      uniform sampler2D uAtlas; uniform sampler2D uFootage;
      varying vec2 vA; varying vec2 vB; varying vec2 vBlend; varying vec4 vColor; varying float vAdd;
      void main() {
        vec4 t = vBlend.y > 0.5
          ? mix(texture2D(uFootage, vA), texture2D(uFootage, vB), vBlend.x)
          : mix(texture2D(uAtlas, vA), texture2D(uAtlas, vB), vBlend.x);
        float alpha = t.a * vColor.a;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(vColor.rgb * t.rgb * alpha, alpha * (1.0 - vAdd));
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;

  const emit = (spawn: Spawn): boolean => {
    if (count >= Math.min(cap, MAX)) return false;
    const i = count;
    count += 1;
    px[i] = spawn.x; py[i] = spawn.y; pz[i] = spawn.z;
    vx[i] = spawn.vx ?? 0; vy[i] = spawn.vy ?? 0; vz[i] = spawn.vz ?? 0;
    age[i] = -(spawn.delay ?? 0); life[i] = Math.max(0.01, spawn.life);
    size[i] = spawn.size; grow[i] = spawn.grow ?? spawn.size;
    cr[i] = spawn.color.r; cg[i] = spawn.color.g; cb[i] = spawn.color.b; ca[i] = spawn.alpha ?? 1;
    add[i] = spawn.add ?? 0; light[i] = spawn.lit ?? 1;
    const sheet = atlas.cells[spawn.sheet ?? "dot"];
    first[i] = sheet.first; frames[i] = sheet.frames;
    turn[i] = spawn.turn ?? 0; spin[i] = spawn.spin ?? 0;
    gravity[i] = spawn.gravity ?? 0; drag[i] = spawn.drag ?? 0;
    stretch[i] = spawn.stretch ?? 0; flat[i] = spawn.flat ?? 1; fadeIn[i] = spawn.fadeIn ?? 0;
    isAmbient[i] = spawn.ambient ? 1 : 0;
    selfFade[i] = sheet.selfFade ? 1 : 0;
    const to = spawn.to ?? spawn.color;
    tr[i] = to.r; tg[i] = to.g; tb[i] = to.b;
    clipOf[i] = spawn.clip ? CLIP_ORDER.indexOf(spawn.clip) : -1;
    const clip = spawn.clip ? CLIPS[spawn.clip] : null;
    from[i] = spawn.from ?? 0;
    rate[i] = (clip?.fps ?? 0) * (spawn.rate ?? 1);
    looping[i] = (spawn.loop ?? clip?.loop ?? false) ? 1 : 0;
    flip[i] = spawn.flip ? 1 : 0;
    fadeOut[i] = spawn.fadeOut ?? (clip ? 0.35 : sheet.selfFade ? 0 : 0.6);
    ax[i] = spawn.ax ?? 0; az[i] = spawn.az ?? 0; flicker[i] = spawn.flicker ?? 0;
    if (spawn.ambient) ambient += 1;
    return true;
  };

  const update = (dt: number): void => {
    let i = 0;
    while (i < count) {
      age[i] += dt;
      if (age[i] >= life[i]) {
        // Dead: the last live particle takes its place.
        if (isAmbient[i]) ambient -= 1;
        count -= 1;
        if (i !== count) {
          for (const array of all) array[i] = array[count];
          isAmbient[i] = isAmbient[count];
          selfFade[i] = selfFade[count];
        }
        continue;
      }
      if (age[i] < 0) {
        // Not born yet.
        aPos.setXYZ(i, px[i], py[i], pz[i]);
        aColor.setXYZW(i, 0, 0, 0, 0);
        aMisc.setXYZW(i, 0, 0, 0, 1);
        i += 1;
        continue;
      }
      const slow = Math.exp(-drag[i] * dt);
      vx[i] = (vx[i] + ax[i] * dt) * slow; vz[i] = (vz[i] + az[i] * dt) * slow;
      vy[i] = vy[i] * slow - gravity[i] * dt;
      px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
      if (py[i] < 0.0008) { py[i] = 0.0008; vy[i] = 0; vx[i] *= 0.6; vz[i] *= 0.6; }
      turn[i] += spin[i] * dt;
      const k = age[i] / life[i];
      aPos.setXYZ(i, px[i], py[i], pz[i]);
      aMisc.setXYZW(i, size[i] + (grow[i] - size[i]) * k, turn[i], stretch[i], flat[i]);
      if (clipOf[i] >= 0) {
        // Footage plays at its own pace from its start frame, the two nearest frames blended.
        const clip = CLIPS[CLIP_ORDER[clipOf[i]]];
        const [cols, lines] = clip.grid;
        const n = cols * lines;
        let at = from[i] + age[i] * rate[i];
        at = looping[i] ? at % n : Math.min(at, n - 1);
        const now = Math.floor(at);
        const next = looping[i] ? (now + 1) % n : Math.min(now + 1, n - 1);
        const cw = clip.at[2] / cols / FOOT_W;
        const ch = clip.at[3] / lines / FOOT_H;
        const u0 = clip.at[0] / FOOT_W;
        const v0 = clip.at[1] / FOOT_H;
        aUv.setXYZW(i, u0 + (now % cols) * cw, v0 + Math.floor(now / cols) * ch, u0 + (next % cols) * cw, v0 + Math.floor(next / cols) * ch);
        aCell.setXYZW(i, cw, ch, at - now, 1);
        aShape.setXYZ(i, clip.aspect, clip.foot, flip[i]);
      } else {
        let now = 0;
        let next = 0;
        let blend = 0;
        if (frames[i] > 1) {
          const at = k * (frames[i] - 1);
          now = Math.floor(at);
          next = Math.min(now + 1, frames[i] - 1);
          blend = at - now;
        }
        now += first[i];
        next += first[i];
        aUv.setXYZW(i, (now % COLS) / COLS, Math.floor(now / COLS) / atlas.rows, (next % COLS) / COLS, Math.floor(next / COLS) / atlas.rows);
        aCell.setXYZW(i, 1 / COLS, 1 / atlas.rows, blend, 0);
        aShape.setXYZ(i, 1, 0.5, flip[i]);
      }
      // A flipbook carries its own fade; a single frame fades out over its last 60%.
      const out = fadeOut[i] > 0 ? Math.min(1, (1 - k) / fadeOut[i]) : 1;
      const into = fadeIn[i] > 0 ? Math.min(1, age[i] / fadeIn[i]) : 1;
      const waver = flicker[i] > 0 ? 1 - flicker[i] * (0.5 + 0.5 * Math.sin(age[i] * 61 + i * 2.4)) : 1;
      aColor.setXYZW(i, (cr[i] + (tr[i] - cr[i]) * k) * waver, (cg[i] + (tg[i] - cg[i]) * k) * waver, (cb[i] + (tb[i] - cb[i]) * k) * waver, ca[i] * out * into);
      aMix.setXY(i, add[i], light[i]);
      aVel.setXYZ(i, vx[i], vy[i], vz[i]);
      i += 1;
    }
    geometry.instanceCount = count;
    if (count > 0) {
      for (const attribute of [aPos, aMisc, aUv, aCell, aShape, aColor, aMix, aVel]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
    mesh.visible = count > 0;
  };

  return {
    mesh, emit, update,
    alive: () => count,
    ambient: () => ambient,
    setCap: (next) => { cap = next; },
    setSheets: atlas.use,
    setPlateMap: (sx, sy, ox, oy) => { (material.uniforms.uPlate.value as THREE.Vector4).set(sx, sy, ox, oy); },
    clear: () => { count = 0; ambient = 0; geometry.instanceCount = 0; },
    dispose: () => { geometry.dispose(); material.dispose(); atlas.texture.dispose(); footage.dispose(); },
  };
}

/** The uniform that scales how much of the painting's light all particles take (the lab's slider). */
export function setParticleLight(particles: Particles, amount: number): void {
  (particles.mesh.material as THREE.ShaderMaterial).uniforms.uLit.value = amount;
}

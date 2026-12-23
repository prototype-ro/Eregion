/*
 * The face of a card: the table-plate study's material (physical, clear-coated, lit by the painting) with the lab's
 * effects added to its shader. Every card has its own material and its own uniforms, but all of them share one
 * compiled program, so starting an effect never compiles anything.
 *
 * DEPTH MAPS ARE PLACEHOLDERS. No depth map exists for any art, so one is derived from the card image itself
 * (blurred brightness, nearer towards the bottom of the art). To use a real one, list it in DEPTH_FILES by card
 * name: a greyscale image of the whole card, white near, black far.
 */

import * as THREE from "three";

/** Card name to depth map file, e.g. "Shivan Dragon": "/dev-lab/fx/depth/shivan-dragon.jpg". Empty: all placeholder. */
export const DEPTH_FILES: Record<string, string> = {};

export interface FaceUniforms {
  /** Dissolve: x progress 0 to 1, y pattern (0 noise, 1 noise and the art's brightness, 2 top to bottom, 3 thin streaks), z edge width, w seed. */
  uBurn: { value: THREE.Vector4 };
  uEdge: { value: THREE.Color };
  /** x: overexposure to white. y: how visible the card is (1 solid, 0 gone, dithered). z: hit flash. w: 1 keeps it out of the board's dimming and the painting's light. */
  uState: { value: THREE.Vector4 };
  uHit: { value: THREE.Color };
  /** The cut: xy its normal on the card, z how far the halves have parted, w 1 while cut. */
  uCut: { value: THREE.Vector4 };
  /** Inspect: xy the pointer, z parallax amount, w foil amount. */
  uLook: { value: THREE.Vector4 };
  uDepth: { value: THREE.Texture };
  /**
   * Dying faces only. xy: where the burn starts, in card space. z: how high the card curls at the burn front, in
   * scene units. w: the heat of the moment before it catches, 0 to 1.
   */
  uIgnite: { value: THREE.Vector4 };
  /** Dying faces only. x: seconds, for flicker. y: how far the grey has drained in (Ash). z: how far the colours have bled upward (Unmade). w: 1 hides the back of a shard's face. */
  uFx: { value: THREE.Vector4 };
}

export interface Face { material: THREE.MeshPhysicalMaterial; u: FaceUniforms }

const HEAD = `
uniform sampler2D uGlow; uniform vec2 uSize; uniform vec3 uMean; uniform float uSoak; uniform float uDim; uniform vec2 uOrigin; uniform vec2 uClamp; uniform float uAmbient;
uniform vec4 uBurn; uniform vec3 uEdge; uniform vec4 uState; uniform vec3 uHit; uniform vec4 uCut; uniform vec4 uLook; uniform sampler2D uDepth;
uniform vec4 uIgnite; uniform vec4 uFx;
float fxHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fxNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fxHash(i), fxHash(i + vec2(1.0, 0.0)), f.x), mix(fxHash(i + vec2(0.0, 1.0)), fxHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fxFbm(vec2 p) { return fxNoise(p) * 0.5 + fxNoise(p * 2.1 + 3.7) * 0.3 + fxNoise(p * 4.3 + 9.1) * 0.2; }
// An even dither with no clumps (interleaved gradient noise): a card can fade without blending or sorting.
float fxDither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  float fxEdge = 0.0;
  float fxSlash = 0.0;
  float fxArt = 0.0;
  float fxDeep = 0.5;
  float fxAlpha = 1.0;
  vec3 fxLight = vec3(0.0);
`;

/** Replaces three's map lookup: parallax in the art window, the cut, and the dissolves. */
const MAP = `
#ifdef USE_MAP
  vec2 fxUv = vMapUv;
  if (uLook.z > 0.0 || uLook.w > 0.0) {
    // The art window of a standard card frame, in card space (y runs up).
    vec2 lo = vec2(0.085, 0.452);
    vec2 hi = vec2(0.915, 0.888);
    vec2 inside = smoothstep(lo, lo + 0.006, vMapUv) * (1.0 - smoothstep(hi - 0.006, hi, vMapUv));
    fxArt = inside.x * inside.y;
    fxDeep = texture2D(uDepth, vMapUv).r;
    vec2 mid = (lo + hi) * 0.5;
    // The art sits behind its frame: it is drawn a little larger, and slides against the pointer by its depth.
    vec2 moved = mid + (vMapUv - mid) * (1.0 - 0.07 * uLook.z) - uLook.xy * (1.0 - fxDeep * 0.85) * 0.03 * uLook.z;
    fxUv = mix(vMapUv, clamp(moved, lo + 0.004, hi - 0.004), fxArt);
  }
  if (uCut.w > 0.5) {
    float side = dot(vMapUv - 0.5, uCut.xy);
    if (abs(side) < uCut.z) discard;
    fxUv -= sign(side) * uCut.xy * uCut.z;
    fxSlash = (1.0 - smoothstep(uCut.z, uCut.z + 0.025, abs(side))) * max(0.0, 1.0 - uCut.z * 16.0);
  }
#ifdef FX_DYING
  float fxColumn = fxHash(vec2(floor(vMapUv.x * 64.0), uBurn.w));
  float fxBleed = 0.0;
  if (uBurn.y > 5.5) {
    // Unmade: every thin column of the picture is drawn upward, each by its own amount, and blurs as it goes.
    fxBleed = uFx.z * (0.3 + 0.7 * fxColumn);
    fxUv.y = max(0.015, vMapUv.y - fxBleed * (0.25 + 0.75 * vMapUv.y));
  }
  vec4 sampledDiffuseColor = texture2D(map, fxUv, fxBleed * 5.0);
#else
  vec4 sampledDiffuseColor = texture2D(map, fxUv);
#endif
  diffuseColor *= sampledDiffuseColor;
  if (uBurn.x > 0.0 && uBurn.y < 3.5) {
    float grain = fxFbm(vMapUv * vec2(5.0, 7.0) + uBurn.w);
    float pattern = grain;
    if (uBurn.y > 2.5) pattern = clamp(fxFbm(vec2(vMapUv.x * 64.0, vMapUv.y * 2.5) + uBurn.w) * 1.1 - 0.05 + (0.5 - vMapUv.y) * 0.2, 0.0, 1.0);
    else if (uBurn.y > 1.5) pattern = (1.0 - vMapUv.y) * 0.72 + grain * 0.28;
    else if (uBurn.y > 0.5) {
      // The card's own picture decides where it catches: the bright parts go first.
      float bright = dot(texture2D(map, vMapUv, 3.0).rgb, vec3(0.35, 0.5, 0.15));
      pattern = clamp((1.0 - bright) * 0.62 + grain * 0.38, 0.0, 1.0);
    }
    float line = uBurn.x * (1.0 + uBurn.z) - uBurn.z * 0.5;
    if (pattern < line) discard;
    fxEdge = max(fxEdge, 1.0 - smoothstep(0.0, uBurn.z, pattern - line));
  }
#ifdef FX_DYING
  // A dying face is a plain sheet drawn with real transparency: its round corners are cut here.
  {
    vec2 q = abs(vMapUv - 0.5) * vec2(0.063, 0.088) - (vec2(0.0315, 0.044) - 0.003);
    float corner = length(max(q, 0.0)) - 0.003;
    fxAlpha *= 1.0 - smoothstep(-0.0004, 0.0002, corner);
  }
  float fxGrain = fxFbm(vMapUv * vec2(5.0, 7.0) + uBurn.w);
  float fxLum = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
  if (uBurn.y > 3.5 && uBurn.y < 4.5) {
    // Pyre. The front runs out from the point of ignition; the picture's own brightness and a grain bend it, so
    // no two cards burn alike. Ahead of it the card chars, at it a thin white-hot line, then embers that cool.
    vec2 away = (vMapUv - uIgnite.xy) * vec2(0.716, 1.0);
    float farthest = length(max(uIgnite.xy, 1.0 - uIgnite.xy) * vec2(0.716, 1.0));
    float reach = length(away) / farthest;
    float bright = dot(texture2D(map, vMapUv, 3.0).rgb, vec3(0.35, 0.5, 0.15));
    float fine = fxNoise(vMapUv * vec2(46.0, 64.0) + uBurn.w * 1.7);
    float pattern = reach * 0.6 + (1.0 - bright) * 0.14 + fxGrain * 0.22 + fine * 0.04;
    float t = pattern - mix(-0.06, 1.02, uBurn.x);
    float started = step(0.0001, uBurn.x);
    float soft = clamp(fwidth(pattern) * 1.5, 0.004, 0.03);
    fxAlpha *= mix(1.0, smoothstep(0.0, soft, t), started);
    float dull = (1.0 - smoothstep(0.1, 0.34, t)) * started;
    float black = (1.0 - smoothstep(0.015, 0.15, t)) * started;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(fxLum) * vec3(0.62, 0.55, 0.5), dull * 0.85);
    diffuseColor.rgb *= 1.0 - 0.93 * black;
    float ember = (1.0 - smoothstep(0.0, 0.085, t)) * started;
    float flick = 0.65 + 0.7 * fxNoise(vMapUv * vec2(70.0, 98.0) + vec2(uBurn.w, uFx.x * 5.0));
    vec3 cooled = mix(vec3(0.42, 0.03, 0.0), uEdge, ember * ember);
    fxLight += cooled * ember * ember * flick * 1.7;
    fxLight += vec3(1.0, 0.93, 0.8) * (1.0 - smoothstep(0.0, 0.02, t)) * started * 2.6;
    // The moment before it catches: a hot spot swells where it will start, and the near rim of the card glows.
    vec2 rim = min(vMapUv, 1.0 - vMapUv) * vec2(0.716, 1.0);
    float heat = uIgnite.w * exp(-dot(away, away) * 26.0);
    fxLight += (uEdge * heat * 1.3 + vec3(1.0, 0.92, 0.8) * heat * heat * heat * 1.6) * (0.55 + 0.9 * (1.0 - smoothstep(0.0, 0.045, min(rim.x, rim.y))));
  } else if (uBurn.y > 4.5 && uBurn.y < 5.5) {
    // Ash. Grey drains in from the edges; behind it the card lets go in small flakes, with a cold pale line where
    // it is going.
    vec2 rim = min(vMapUv, 1.0 - vMapUv) * vec2(0.716, 1.0);
    float inward = clamp(min(rim.x, rim.y) / 0.358, 0.0, 1.0);
    // Flakes: small angular cells that let go one at a time, so the edge is broken paper, not a smooth line.
    vec2 cellAt = vMapUv * vec2(15.0, 21.0) + (fxNoise(vMapUv * vec2(40.0, 56.0) + uBurn.w) - 0.5) * 0.9;
    float flake = fxHash(floor(cellAt) + floor(uBurn.w));
    float pattern = inward * 0.56 + fxGrain * 0.3 + flake * 0.14;
    float drained = 1.0 - smoothstep(0.0, 0.22, pattern - mix(-0.25, 1.05, uFx.y));
    vec3 grey = vec3(fxLum) * vec3(0.5, 0.52, 0.55) + 0.012;
    diffuseColor.rgb = mix(diffuseColor.rgb, grey, drained);
    float t = pattern - mix(-0.08, 1.04, uBurn.x);
    float started = step(0.0001, uBurn.x);
    fxAlpha *= mix(1.0, smoothstep(0.0, 0.012, t), started);
    diffuseColor.rgb *= 1.0 - 0.7 * (1.0 - smoothstep(0.0, 0.2, t)) * started;
    fxLight += vec3(0.62, 0.74, 0.8) * (1.0 - smoothstep(0.0, 0.022, t)) * started * 0.7;
  } else if (uBurn.y > 5.5) {
    // Unmade. The card narrows to a bright upright line, column by column, and the line leaves from the bottom up.
    float k = uBurn.x;
    float across = abs(vMapUv.x - 0.5);
    float half_ = mix(0.54, 0.008, smoothstep(0.18, 0.82, k)) * (0.8 + 0.4 * fxColumn);
    fxAlpha *= 1.0 - smoothstep(half_ * 0.55, half_, across);
    float gone = mix(-0.35, 1.3, smoothstep(0.5, 1.0, k));
    fxAlpha *= smoothstep(gone - 0.12, gone + 0.12, vMapUv.y + (fxColumn - 0.5) * 0.2);
    // The top is not a cut edge: each column reaches its own height and thins out there.
    float top = 1.0 - (0.05 + 0.5 * fxHash(vec2(floor(vMapUv.x * 64.0) + 7.0, uBurn.w))) * smoothstep(0.0, 0.3, uFx.z);
    fxAlpha *= 1.0 - smoothstep(top - 0.22 * smoothstep(0.0, 0.3, uFx.z) - 0.001, top, vMapUv.y);
    float lit = smoothstep(0.0, 0.5, k);
    float streak = pow(fxNoise(vec2(vMapUv.x * 90.0 + uBurn.w, vMapUv.y * 3.0 - k * 4.0)), 2.0);
    // The picture's own colours turn to light first; only the last thin line is white.
    fxLight += diffuseColor.rgb * lit * 1.5;
    fxLight += vec3(0.8, 0.9, 1.0) * lit * (0.2 + 0.8 * fxLum) * (0.15 + 1.0 * streak) * 0.8;
    fxLight += vec3(0.9, 0.96, 1.0) * exp(-pow(across / max(half_ * 0.6, 0.004), 2.0)) * smoothstep(0.45, 0.9, k) * 2.0;
    diffuseColor.rgb *= 1.0 - 0.5 * lit;
  }
  if (uFx.w > 0.5 && !gl_FrontFacing) diffuseColor.rgb = vec3(0.035, 0.03, 0.028);
  fxAlpha *= uState.y;
  if (fxAlpha < 0.004) discard;
  diffuseColor.a *= fxAlpha;
#else
  if (uState.y < 1.0 && fxDither(gl_FragCoord.xy) >= uState.y) discard;
#endif
#endif
`;

/** After the lit colour is known: the painting's light, the board's dimming, the glowing edge, white-out, hit, foil. */
const OUT = `
#include <opaque_fragment>
  vec3 plateLight = clamp(texture2D(uGlow, clamp((gl_FragCoord.xy - uOrigin) / uSize, 0.0, 1.0)).rgb / uMean, uClamp.x, uClamp.y);
  gl_FragColor.rgb *= max(mix(vec3(1.0), plateLight, uSoak * (1.0 - uState.w)), vec3(0.12));
  gl_FragColor.rgb *= mix(uDim, 1.0, uState.w);
  // Ambient: the dark parts of the card lifted toward its plain art, never darker than it was.
  gl_FragColor.rgb = mix(gl_FragColor.rgb, max(gl_FragColor.rgb, diffuseColor.rgb), uAmbient);
  if (uLook.w > 0.0) {
    // Foil: thin bands of colour that run across the card as it leans, brighter where the art is bright.
    float lean = dot(vMapUv - 0.5, vec2(0.8, 0.6)) * 2.2 + dot(uLook.xy, vec2(1.3, 0.9)) * 1.6 + fxDeep * 0.5;
    vec3 band = 0.5 + 0.5 * cos(6.2831 * (lean + vec3(0.0, 0.33, 0.67)));
    float catchLight = pow(0.5 + 0.5 * sin(lean * 9.0 + fxNoise(vMapUv * 60.0) * 1.5), 6.0);
    float lum = dot(gl_FragColor.rgb, vec3(0.3, 0.6, 0.1));
    gl_FragColor.rgb += uLook.w * (0.3 + 0.7 * fxArt) * (band * 0.035 * (0.35 + min(lum, 0.6)) + catchLight * 0.03 * band);
  }
  // The burning edge, from the card inward to the hole: scorched black, then glowing, then white-hot at the lip.
  float fxGlow = smoothstep(0.35, 1.0, fxEdge);
  gl_FragColor.rgb *= 1.0 - 0.94 * smoothstep(0.0, 0.4, fxEdge) * step(uBurn.y, 2.5);
  gl_FragColor.rgb += uEdge * (fxGlow * fxGlow * 2.6 + pow(fxEdge, 8.0) * 4.0);
  gl_FragColor.rgb += vec3(1.0, 0.94, 0.82) * fxSlash * 3.0;
#ifdef FX_DYING
  gl_FragColor.rgb += fxLight;
#else
  gl_FragColor.rgb *= mix(0.35, 1.0, uState.y);
#endif
  gl_FragColor.rgb = gl_FragColor.rgb * (1.0 + uState.x * 3.0) + vec3(uState.x * uState.x * 1.4);
  gl_FragColor.rgb += uHit * uState.z;
`;

/** The foil's surface: smoother in the art, with a fine grain in its normal, so it mirrors the scene around it. */
const ROUGH = `
#include <roughnessmap_fragment>
  roughnessFactor = mix(roughnessFactor, 0.2 + 0.25 * fxDeep, uLook.w * (0.35 + 0.65 * fxArt));
`;
const NORMAL = `
#include <normal_fragment_maps>
  if (uLook.w > 0.0) normal = normalize(normal + uLook.w * 0.05 * vec3(fxNoise(vMapUv * 90.0) - 0.5, fxNoise(vMapUv * 90.0 + 31.0) - 0.5, 0.0));
`;

/** What every card shares: the blurred plate light and the board's dimming. */
export interface SharedLight {
  uGlow: { value: THREE.Texture }; uSize: { value: THREE.Vector2 }; uMean: { value: THREE.Vector3 }; uSoak: { value: number }; uDim: { value: number };
  /** Where the painting starts on the canvas, in device pixels (the lab's fills it: zero). */
  uOrigin?: { value: THREE.Vector2 };
  /** How dark and how bright the painting may make a card (the lab's 0.25 to 1.9). */
  uClamp?: { value: THREE.Vector2 };
  /** Ambient light on the cards, 0 to 1 (none by default). */
  uAmbient?: { value: number };
}

const ZERO = { value: new THREE.Vector2(0, 0) };
const LAB_CLAMP = { value: new THREE.Vector2(0.25, 1.9) };
const NO_AMBIENT = { value: 0 };

let flatDepth: THREE.DataTexture | null = null;
function noDepth(): THREE.Texture {
  if (!flatDepth) {
    flatDepth = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    flatDepth.needsUpdate = true;
  }
  return flatDepth;
}

/** In the vertex shader of a dying face: the card curls up at the burn front, and an unmade card is drawn upward. */
const BEND = `
#include <begin_vertex>
  if (uBurn.y > 3.5 && uBurn.y < 4.5 && uBurn.x > 0.0) {
    vec2 away = (uv - uIgnite.xy) * vec2(0.716, 1.0);
    float farthest = length(max(uIgnite.xy, 1.0 - uIgnite.xy) * vec2(0.716, 1.0));
    float ahead = max(0.0, length(away) / farthest * 0.6 + 0.2 - mix(-0.06, 1.02, uBurn.x));
    float wave = 0.6 + 0.4 * sin(uv.x * 9.0 + uv.y * 13.0 + uBurn.w);
    transformed.z += uIgnite.z * exp(-ahead / 0.17) * wave * smoothstep(0.0, 0.12, uBurn.x);
  }
  if (uBurn.y > 5.5) transformed.y += uv.y * uFx.z * 0.07;
`;

/**
 * `dying` makes the face a card wears while it is destroyed: the same look, drawn with real transparency on a plain
 * subdivided sheet, with the burn, ash and unmaking added. It is a second compiled program, shared by every dying
 * card; the stage keeps one such face in the scene from the start so the first death never waits for a compile.
 */
export function makeFace(map: THREE.Texture, shared: SharedLight, env: THREE.Texture | null, gloss: number, dying = false): Face {
  const u: FaceUniforms = {
    uBurn: { value: new THREE.Vector4(0, 0, 0.08, Math.random() * 50) },
    uEdge: { value: new THREE.Color("#ff8a3a") },
    uState: { value: new THREE.Vector4(0, 1, 0, 0) },
    uHit: { value: new THREE.Color("#ffffff") },
    uCut: { value: new THREE.Vector4(1, 0, 0, 0) },
    uLook: { value: new THREE.Vector4(0, 0, 0, 0) },
    uDepth: { value: noDepth() },
    uIgnite: { value: new THREE.Vector4(0.5, 0.5, 0, 0) },
    uFx: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  const material = new THREE.MeshPhysicalMaterial({ map, roughness: 0.62, clearcoat: 0.3, clearcoatRoughness: 0.42, envMap: env, envMapIntensity: gloss });
  if (dying) {
    material.transparent = true;
    material.side = THREE.DoubleSide;
    material.defines = { ...material.defines, FX_DYING: "" };
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uOrigin: ZERO, uClamp: LAB_CLAMP, uAmbient: NO_AMBIENT }, shared, u);
    if (dying) {
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", "uniform vec4 uBurn; uniform vec4 uIgnite; uniform vec4 uFx;\nvoid main() {")
        .replace("#include <begin_vertex>", BEND);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", HEAD)
      .replace("#include <map_fragment>", MAP)
      .replace("#include <roughnessmap_fragment>", ROUGH)
      .replace("#include <normal_fragment_maps>", NORMAL)
      .replace("#include <opaque_fragment>", OUT);
  };
  material.customProgramCacheKey = () => (dying ? "fx-face-dying" : "fx-face");
  return { material, u };
}

/** Puts a face back as it was before any effect touched it. */
export function resetFace(face: Face): void {
  face.u.uBurn.value.x = 0;
  face.u.uState.value.set(0, 1, 0, face.u.uState.value.w);
  face.u.uCut.value.w = 0;
  face.u.uCut.value.z = 0;
}

/**
 * A depth map for a card: the listed file if there is one, else a placeholder made from the card image.
 * The placeholder: brightness, well blurred, plus a slope that brings the bottom of the picture nearer.
 */
export function depthFor(name: string, image: HTMLImageElement | null, loader: THREE.TextureLoader): THREE.Texture | null {
  const file = DEPTH_FILES[name];
  if (file) {
    const real = loader.load(file);
    real.colorSpace = THREE.NoColorSpace;
    return real;
  }
  if (!image || !image.complete || image.naturalWidth === 0) return null;
  const w = 96;
  const h = 134;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  try {
    g.filter = "blur(3px)";
    g.drawImage(image, 0, 0, w, h);
    g.filter = "none";
    const pixels = g.getImageData(0, 0, w, h);
    const d = pixels.data;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        const bright = (d[i] * 0.3 + d[i + 1] * 0.6 + d[i + 2] * 0.1) / 255;
        // The art fills roughly rows 11% to 55% of a card; within it, lower is nearer.
        const down = Math.min(1, Math.max(0, (y / h - 0.11) / 0.44));
        const v = Math.round(255 * Math.min(1, bright * 0.6 + down * 0.4));
        d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
      }
    }
    g.putImageData(pixels, 0, 0);
  } catch {
    return null; // An image the browser will not let us read: no parallax depth, the art just slides flat.
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

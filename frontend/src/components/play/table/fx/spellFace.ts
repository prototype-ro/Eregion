/*
 * A spell that reaches a card works on the card itself, from its frame inward, instead of a picture floating over it.
 * Shared by the game table and the effects lab (app/dev/table-fx), moved here from the lab when the owner approved the
 * rework. It splices more code into a card face's own shader, so the face keeps one compiled program per kind of face:
 *  - a lab or dying face (cardFace.ts makeFace): addSpellFace();
 *  - the game table's soaked card face (painted.ts): spliceSpell() inside its own onBeforeCompile.
 *
 * Three looks, one uniform set:
 *  - Dark: the colour drains out of the card from the frame inward behind a thin glowing front; veins of the spell's
 *    colour (green, violet, or green turning violet) run through what it has taken, and a band of glyphs lights along
 *    the frame. The glow is light (emissive); the drained art underneath is still lit by the sun.
 *  - Freeze: frost grows in from the frame as feathers. It is part of the surface, so the sun lights it: the art
 *    whitens and cools, the shine dies (rougher, no clear coat), a few glints catch.
 *  - Lightning: crackling lines run along the frame and fork a little way in, reseeded every other frame. Only the
 *    frame is lit, never the art.
 *
 * The noise here is its own (sp*), the same functions as the card face's, so the splice works on any physical material
 * with a map.
 */

import * as THREE from "three";
import type { Face } from "./cardFace";

export interface SpellFaceUniforms {
  /** x kind (0 none, 1 dark, 2 freeze, 3 lightning), y how far the front has come (0 frame, 1 the middle), z strength 0 to 1, w seed. */
  uSpell: { value: THREE.Vector4 };
  uSpellColour: { value: THREE.Color };
  uSpellColour2: { value: THREE.Color };
  /** xy where it struck, in card space (0 to 1, v up the card); z seconds, for flicker (held at 0 with reduced motion). */
  uSpellFrom: { value: THREE.Vector3 };
  /** Dying faces: the colour of the pale line an ash death lets go along (the shared look is cold grey-blue). */
  uAshLine: { value: THREE.Color };
}

export const ASH_LINE = new THREE.Color(0.62, 0.74, 0.8);

/** Fresh uniforms for one face: no spell on it. */
export function spellUniforms(): SpellFaceUniforms {
  return {
    uSpell: { value: new THREE.Vector4(0, 0, 0, Math.random() * 40) },
    uSpellColour: { value: new THREE.Color("#4dff9a") },
    uSpellColour2: { value: new THREE.Color("#9b5cff") },
    uSpellFrom: { value: new THREE.Vector3(0.5, 0.5, 0) },
    uAshLine: { value: ASH_LINE.clone() },
  };
}

/** Copies what a spell is doing to one face onto another (a card putting on its dying face). */
export function copySpell(from: SpellFaceUniforms, to: SpellFaceUniforms): void {
  to.uSpell.value.copy(from.uSpell.value);
  to.uSpellColour.value.copy(from.uSpellColour.value);
  to.uSpellColour2.value.copy(from.uSpellColour2.value);
  to.uSpellFrom.value.copy(from.uSpellFrom.value);
  to.uAshLine.value.copy(from.uAshLine.value);
}

const PARS = `
uniform vec4 uSpell; uniform vec3 uSpellColour; uniform vec3 uSpellColour2; uniform vec3 uSpellFrom; uniform vec3 uAshLine;
float spHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float spNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(spHash(i), spHash(i + vec2(1.0, 0.0)), f.x), mix(spHash(i + vec2(0.0, 1.0)), spHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float spFbm(vec2 p) { return spNoise(p) * 0.5 + spNoise(p * 2.1 + 3.7) * 0.3 + spNoise(p * 4.3 + 9.1) * 0.2; }
float spRidge(vec2 p) { return 1.0 - abs(spNoise(p) * 2.0 - 1.0); }
void main() {`;

/** After the card's colour is known and before it is lit: what the spell does to the surface itself. */
const SURFACE = `
#include <color_fragment>
  float spFrost = 0.0;
  vec3 spGlow = vec3(0.0);
#ifdef USE_MAP
  if (uSpell.x > 0.5 && uSpell.z > 0.001) {
    vec2 suv = vMapUv;
    vec2 rimv = min(suv, 1.0 - suv) * vec2(0.716, 1.0);
    float d = min(rimv.x, rimv.y);
    // Round the frame: a coordinate that runs along it, in card heights.
    float s = rimv.x < rimv.y ? (suv.y + (suv.x < 0.5 ? 0.0 : 3.0)) : (suv.x * 0.716 + (suv.y < 0.5 ? 1.5 : 4.5));
    float seed = uSpell.w;
    float t = uSpellFrom.z;
    float near = length((suv - uSpellFrom.xy) * vec2(0.716, 1.0));
    float bend = (spFbm(suv * vec2(5.0, 7.0) + seed) - 0.5) * 0.16 + (spNoise(suv * vec2(22.0, 31.0) + seed * 1.3) - 0.5) * 0.035;
    // How far in a point is, as the front sees it: nearer the strike it arrives first, and the grain bends it.
    float reach = d + bend + near * 0.07;
    float front = uSpell.y * 0.4;
    float inside = 1.0 - smoothstep(front - 0.02, front + 0.004, reach);
    float started = step(0.001, uSpell.y);
    float lum = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
    if (uSpell.x < 1.5) {
      // Dark. Drained and stained where it has crept; veins of light in it; a glowing front; glyphs on the frame.
      vec3 drained = mix(vec3(lum), diffuseColor.rgb, 0.25) * 0.42 * mix(vec3(1.0), uSpellColour * 1.4, 0.18);
      diffuseColor.rgb = mix(diffuseColor.rgb, drained, inside * uSpell.z * 0.9);
      // Veins run inward from the frame like roots: noise stretched along the inward direction, warped.
      vec2 rw = vec2(s * 24.0, d * 7.0) + vec2(spNoise(vec2(s * 6.0, d * 20.0) + seed) * 1.4, 0.0) + seed;
      float vein = pow(spRidge(rw), 14.0) + 0.5 * pow(spRidge(rw * vec2(2.1, 1.7) + 5.0), 18.0);
      vein *= 0.45 + 0.55 * smoothstep(front - 0.12, front, reach);
      float pulse = 0.7 + 0.3 * sin(t * 6.0 - d * 70.0);
      vec3 colour = mix(uSpellColour, uSpellColour2, smoothstep(0.02, 0.22, d));
      float frontLine = exp(-pow((reach - front) / 0.009, 2.0)) * started * (1.0 - smoothstep(0.85, 1.0, uSpell.y));
      // Glyphs: short strokes in a band just inside the frame, each cell its own little mark.
      float band = smoothstep(0.008, 0.011, d) * (1.0 - smoothstep(0.026, 0.029, d));
      vec2 cellAt = vec2(s * 34.0, (d - 0.009) / 0.019 * 3.0);
      vec2 cell = floor(cellAt);
      vec2 f = fract(cellAt);
      float on = step(0.52, spHash(cell + floor(seed)));
      float stroke = (1.0 - smoothstep(0.18, 0.3, abs(f.x - 0.5))) + (1.0 - smoothstep(0.2, 0.32, abs(f.y - 0.5))) * step(0.5, spHash(cell.yx + 3.0));
      float glyph = band * on * min(1.0, stroke) * step(mod(cell.x, 7.0), 5.5);
      spGlow += colour * (vein * inside * 1.25 * pulse + glyph * inside * 1.1 + frontLine * 1.5) * uSpell.z;
      // A faint glow soaked into the frame, the spell's colour, so it reads from across the field.
      spGlow += colour * (1.0 - smoothstep(0.0, 0.02, d)) * inside * 0.2 * uSpell.z;
    } else if (uSpell.x < 2.5) {
      // Freeze. Feathers grow in from the frame; behind them the surface is frost, lit like the card.
      float feather = pow(spRidge(vec2(s * 46.0, d * 10.0) + vec2(spNoise(vec2(s * 9.0, d * 30.0) + seed) * 1.6, 0.0) + seed), 5.0);
      float frontF = front * (0.75 + 0.5 * feather);
      float frosted = 1.0 - smoothstep(frontF - 0.025, frontF + 0.003, reach);
      float grain = spFbm(suv * vec2(38.0, 53.0) + seed);
      // Thick at the frame, thinner and more broken further in.
      float thick = mix(1.0, 0.45 + 0.4 * feather, smoothstep(0.0, max(0.02, front), d));
      spFrost = clamp(frosted * thick * uSpell.z, 0.0, 1.0);
      vec3 ice = vec3(0.74, 0.86, 0.97) * (0.78 + 0.3 * grain);
      diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.82, 0.92, 1.05), ice, spFrost * 0.82);
      // Glints: single specks of light that catch and go.
      vec2 g = floor(suv * vec2(70.0, 98.0));
      float glint = step(0.987, spHash(g + floor(t * 6.0 + spHash(g) * 3.0)));
      spGlow += vec3(0.85, 0.95, 1.0) * glint * spFrost * 0.9;
      // The cold line at the front as it grows.
      spGlow += uSpellColour * exp(-pow((reach - frontF) / 0.007, 2.0)) * started * (1.0 - smoothstep(0.85, 1.0, uSpell.y)) * 0.55 * uSpell.z;
    } else {
      // Lightning. Lines along the frame at a wandering inset, forking a little way in; new ones every other frame.
      float tq = floor(t * 30.0);
      float wander = spNoise(vec2(s * 18.0, tq * 1.7) + seed);
      float line = exp(-pow((d - (0.004 + wander * 0.026)) / 0.0018, 2.0));
      float fork = pow(spRidge(vec2(s * 30.0 + tq * 4.3, d * 7.0) + seed), 22.0) * (1.0 - smoothstep(0.0, 0.06, d));
      float gap = step(0.35, spNoise(vec2(s * 7.0, tq * 2.3) + seed + 11.0));
      float close = 0.35 + 0.65 * exp(-near * 5.0);
      float crack = (line * gap + fork) * close * uSpell.z;
      spGlow += mix(uSpellColour, vec3(1.0), 0.55) * crack * 2.4;
      spGlow += uSpellColour * (1.0 - smoothstep(0.0, 0.03, d)) * 0.14 * close * uSpell.z;
    }
  }
#endif
`;

const ROUGH = `
#include <roughnessmap_fragment>
  roughnessFactor = mix(roughnessFactor, 0.86, spFrost);
`;

const LIT = `
#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
  material.clearcoat *= 1.0 - spFrost;
#endif
`;

/** The line the card face shader (cardFace.ts) ends its colour with: the spell's light goes after it. */
export const FACE_GLOW_AFTER = "gl_FragColor.rgb += uHit * uState.z;";

/** The second place the spell's own light can go when a face's last colour line is not found: before tone mapping. */
const GLOW_FALLBACK = "#include <tonemapping_fragment>";
const GLOW = "gl_FragColor.rgb += spGlow;";

/**
 * The spell layer spliced into a physical material's fragment shader text (the material's own replacements done
 * first). `glowAfter` is the line after which the spell's own light is added; when it is missing (the face's shader
 * changed), the light goes in before tone mapping instead. `missing`: the anchors that were not found, the optional
 * ash line (only a dying face has it) aside. Pure, so it can be tested against the real faces' shaders.
 */
export function spliceSpellText(fragment: string, glowAfter: string): { text: string; missing: string[] } {
  const missing: string[] = [];
  let text = fragment;
  const swap = (anchor: string, by: string) => {
    if (text.includes(anchor)) text = text.replace(anchor, by);
    else missing.push(anchor);
  };
  swap("void main() {", PARS);
  swap("#include <color_fragment>", SURFACE);
  swap("#include <roughnessmap_fragment>", ROUGH);
  swap("#include <lights_physical_fragment>", LIT);
  // A dying face's ash lets go along a line of the spell's colour when one is set (otherwise the same grey-blue).
  text = text.replace("vec3(0.62, 0.74, 0.8)", "uAshLine");
  if (text.includes(glowAfter)) text = text.replace(glowAfter, `${glowAfter}\n  ${GLOW}`);
  else {
    missing.push(glowAfter);
    if (text.includes(GLOW_FALLBACK)) text = text.replace(GLOW_FALLBACK, `  ${GLOW}\n${GLOW_FALLBACK}`);
    else {
      const end = text.lastIndexOf("}");
      if (end >= 0) text = `${text.slice(0, end)}  ${GLOW}\n${text.slice(end)}`;
    }
  }
  return { text, missing };
}

let warned = false;

/**
 * Splices the spell layer into a physical material's shader, inside its onBeforeCompile (after the material's own
 * replacements). `glowAfter` is the line after which the spell's own light is added to the final colour. A missing
 * anchor never breaks the face: it is warned about once, in development.
 */
export function spliceSpell(shader: { fragmentShader: string; uniforms: Record<string, THREE.IUniform> }, u: SpellFaceUniforms, glowAfter: string): void {
  Object.assign(shader.uniforms, u);
  const { text, missing } = spliceSpellText(shader.fragmentShader, glowAfter);
  shader.fragmentShader = text;
  if (missing.length > 0 && !warned && process.env.NODE_ENV !== "production") {
    warned = true;
    console.warn("[fx] spell layer: shader anchors not found, using the fallback:", missing);
  }
}

/**
 * Adds the spell layer to a card face made by cardFace.ts (a lab card, or any dying face). Every face so wrapped shares
 * one compiled program per kind of face, like the plain faces do.
 */
export function addSpellFace(face: Face, dying: boolean): SpellFaceUniforms {
  const u = spellUniforms();
  const material = face.material;
  const shared = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    shared.call(material, shader, renderer);
    spliceSpell(shader, u, FACE_GLOW_AFTER);
  };
  material.customProgramCacheKey = () => (dying ? "fx-face-dying-spell" : "fx-face-spell");
  material.needsUpdate = true;
  return u;
}

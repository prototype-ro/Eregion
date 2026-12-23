/*
 * Ground dust thrown out by a card landing: Eregion's own rendered flipbooks (public/dev-lab/fx/eregion/, see the
 * README there). 48 frames on a 2048 x 1536 sheet, 8 x 6 cells of 256 px, straight alpha, neutral grey with its light
 * baked in, so it is tinted by multiplying with the world's dust colour and lit again by the painting.
 *
 * Two clips. "top" was rendered straight down and lies flat on the ground under the card, turned with the card, sized
 * so its card footprint (58 px for the card's long side, centred at px 120,139) matches the card. "side" was rendered
 * from 25 degrees above the ground; it stands facing the camera with its ground point (px 120,136) on the card's
 * middle, for the views across the field, where a flat sheet would be squeezed to a line.
 *
 * The reworked dust (effects rework, step 1, approved by the owner; the default everywhere):
 *  - Timing: the clip bursts out and then hangs (frame = last * (1 - (1 - t/T)^2.2), T about 1.3 s) instead of
 *    inflating at an even 40 fps and vanishing.
 *  - Variety: each landing turns the clip half a turn or not and mirrors it or not, so no two landings share a shape.
 *  - Size and light: 0.8 of the older size and lifted less into the light (2.3 against 3), so it is dust on the ground
 *    rather than a milky veil; it ramps in over three frames instead of appearing at full; its hard core is softened.
 *  - Across the field the standing clip is depth tested after the cards: cards in front of it hide it, the near half
 *    of the landing card is in front of it. From above it is drawn after the ground and before the cards.
 * `legacy` keeps the older dust (even 40 fps, full size, always under the cards), for the lab's "Current" comparison.
 *
 * One pooled set of quads, nothing allocated per landing; when every puff is busy the oldest gives way.
 */

import * as THREE from "three";
import { DUST_LOOK, type DustLook } from "@/lib/play/fx";
import { CARD_H } from "@/lib/play/worlds";

export type DustClip = "top" | "side";
export { DUST_LOOK, type DustLook };

const FILES: Record<DustClip, string> = {
  top: "/dev-lab/fx/eregion/DustImpactTop.png",
  side: "/dev-lab/fx/eregion/DustImpactSide.png",
};
const COLS = 8;
const ROWS = 6;
const CELL = 256;
/** The older dust's frame rate. */
const FPS = 40;
/** Frames 46 to 48 are empty. */
const LAST = 45;
/** The card's long side, in sheet pixels. */
const CARD_PX = 58;
/** Where the card's middle is in a cell, in sheet pixels from the top left. */
const ANCHOR: Record<DustClip, [number, number]> = { top: [120, 139], side: [120, 136] };
const POOL = 8;

interface Puff {
  mesh: THREE.Mesh;
  u: { uFrame: { value: number }; uAlpha: { value: number } };
  t: number;
  live: boolean;
  alpha: number;
  seconds: number;
  x: number;
  y: number;
  z: number;
}

export interface DustLight {
  uGlow: { value: THREE.Texture };
  uSize: { value: THREE.Vector2 };
  uMean: { value: THREE.Vector3 };
  uOrigin?: { value: THREE.Vector2 };
  uDim?: { value: number };
}

export interface Dust {
  /**
   * A landing at the card's middle. `turn`: the card's turn on the ground. `amount`: about 0.15 (soft) to 1.5 (quake).
   * `look`: the reworked dust's size, light and time (ignored by the legacy dust).
   */
  spawn(x: number, y: number, z: number, turn: number, scale: number, amount: number, heavy: boolean, look?: DustLook): void;
  update(dt: number, camera: THREE.Camera): void;
  busy(): boolean;
  clear(): void;
  readonly clip: DustClip;
  dispose(): void;
}

/** Which clip suits a view: the flat one from above, the standing one across the field (pitch in degrees). */
export function dustClipFor(pitchDegrees: number): DustClip {
  return pitchDegrees < 50 ? "side" : "top";
}

export function createDust(scene: THREE.Scene, light: DustLight, clip: DustClip, tint: THREE.Color, opacity = 0.7, legacy = false): Dust {
  const texture = new THREE.TextureLoader().load(FILES[clip]);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  // A unit quad whose origin is the card's middle in the clip.
  const [ax, ay] = ANCHOR[clip];
  const shape = new THREE.PlaneGeometry(1, 1).translate(0.5 - ax / CELL, ay / CELL - 0.5, 0);
  const origin = light.uOrigin ?? { value: new THREE.Vector2() };
  const dim = light.uDim ?? { value: 1 };
  const tone = { value: tint.clone() };
  /** How far the dust is lifted above the floor's brightness, and how much its baked shading is pushed. */
  const lift = { value: legacy ? 3 : DUST_LOOK.lift };
  const contrast = { value: 1.25 };
  // Across the field the reworked dust stands among the cards, depth tested, after them.
  const among = !legacy && clip === "side";
  const puffs: Puff[] = [];
  for (let i = 0; i < POOL; i += 1) {
    const u = { uFrame: { value: 0 }, uAlpha: { value: 0 } };
    const material = new THREE.ShaderMaterial({
      uniforms: { ...u, map: { value: texture }, uTone: tone, uLift: lift, uContrast: contrast, uGlow: light.uGlow, uSize: light.uSize, uMean: light.uMean, uOrigin: origin, uDim: dim },
      defines: legacy ? {} : { DUST_SOFT: "" },
      vertexShader: "varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}",
      fragmentShader: `
        uniform sampler2D map; uniform float uFrame; uniform float uAlpha; uniform vec3 uTone; uniform float uLift; uniform float uContrast;
        uniform sampler2D uGlow; uniform vec2 uSize; uniform vec3 uMean; uniform vec2 uOrigin; uniform float uDim;
        varying vec2 vUv;
        vec4 cell(float f, vec2 uv) {
          float c = mod(f, ${COLS.toFixed(1)});
          float r = floor(f / ${COLS.toFixed(1)});
          // Half a texel in from each cell edge, so filtering never reads the next cell.
          vec2 inner = clamp(uv, vec2(${(0.5 / CELL).toFixed(6)}), vec2(${(1 - 0.5 / CELL).toFixed(6)}));
          return texture2D(map, vec2((c + inner.x) / ${COLS.toFixed(1)}, 1.0 - (r + 1.0 - inner.y) / ${ROWS.toFixed(1)}));
        }
        void main() {
          float f0 = floor(uFrame);
          float k = uFrame - f0;
          vec4 c = mix(cell(f0, vUv), cell(min(f0 + 1.0, ${LAST.toFixed(1)}), vUv), k);
          vec3 plate = clamp(texture2D(uGlow, clamp((gl_FragCoord.xy - uOrigin) / uSize, 0.0, 1.0)).rgb / uMean, 0.3, 1.6);
          // Dust of the ground's own colour, lit exactly like the ground, is invisible on it. What makes it read is
          // that it is lifted into the light: brighter than the floor, with its baked shading pushed a little, and
          // the painting's light at half strength so it still sits in the world.
          // (The clip is linear here: its mid grey is about 0.2.)
          vec3 shade = max(mix(vec3(0.2), c.rgb, uContrast), 0.0);
          float a = c.a;
#ifdef DUST_SOFT
          // The hard opaque core of the early frames is softened: coverage is eased so the middle is not a solid lump.
          a = c.a * (0.72 + 0.28 * c.a);
#endif
          gl_FragColor = vec4(shade * uTone * mix(vec3(1.0), plate, 0.5) * uLift * uDim, a * uAlpha);
          #include <colorspace_fragment>
        }`,
      // From above (and the legacy dust always): the solid pass, after the ground (-2) and before the cards (0), with
      // its own blending. Across (reworked): after the cards, hidden by the ones in front of it.
      transparent: among,
      depthWrite: false,
      depthTest: among,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(shape, material);
    mesh.renderOrder = among ? 16 : -1;
    mesh.visible = false;
    mesh.frustumCulled = false;
    scene.add(mesh);
    puffs.push({ mesh, u, t: 0, live: false, alpha: 0, seconds: DUST_LOOK.seconds, x: 0, y: 0, z: 0 });
  }
  let next = 0;
  const facing = new THREE.Quaternion();
  return {
    clip,
    spawn(x, y, z, turn, scale, amount, heavy, look = DUST_LOOK) {
      if (amount <= 0) return;
      // The oldest puff gives way when all are busy.
      let puff = puffs.find((each) => !each.live);
      if (!puff) {
        puff = puffs[next];
        next = (next + 1) % POOL;
      }
      puff.live = true;
      puff.t = 0;
      puff.x = x;
      puff.y = y;
      puff.z = z;
      const base = ((CARD_H * CELL) / CARD_PX) * scale * (heavy ? 1.12 : 1);
      puff.alpha = opacity * Math.min(1, 0.35 + 0.65 * amount);
      puff.u.uFrame.value = 0;
      let spin = 0;
      if (legacy) {
        puff.mesh.scale.set(base, base, 1);
        puff.u.uAlpha.value = puff.alpha;
      } else {
        // Each landing its own shape: mirrored or not, turned half round or not; it ramps in from nothing.
        lift.value = look.lift;
        puff.seconds = Math.max(0.5, look.seconds) * (heavy ? 1.12 : 1);
        const mirror = Math.random() < 0.5 ? -1 : 1;
        puff.mesh.scale.set(base * look.size * mirror, base * look.size, 1);
        puff.u.uAlpha.value = 0;
        spin = Math.random() < 0.5 ? Math.PI : 0;
      }
      if (clip === "top") {
        // Flat on the ground; the clip's long side runs across the sheet, the card's along its own height.
        puff.mesh.rotation.set(-Math.PI / 2, 0, turn + Math.PI / 2 + spin);
        puff.mesh.position.set(x, y + 0.0004, z);
      } else puff.mesh.position.set(x, y, z);
      puff.mesh.visible = true;
    },
    update(dt, camera) {
      // Across the field the clip faces the camera square on: it was itself rendered from about the views' height.
      if (clip === "side") camera.getWorldQuaternion(facing);
      for (const puff of puffs) {
        if (!puff.live) continue;
        puff.t += dt;
        if (legacy) {
          const frame = puff.t * FPS;
          if (frame >= LAST) {
            puff.live = false;
            puff.mesh.visible = false;
            continue;
          }
          puff.u.uFrame.value = frame;
        } else {
          const k = puff.t / puff.seconds;
          if (k >= 1) {
            puff.live = false;
            puff.mesh.visible = false;
            continue;
          }
          // Out fast, then hanging: most of the clip's spread is spent in the first third.
          puff.u.uFrame.value = LAST * (1 - (1 - k) ** 2.2);
          puff.u.uAlpha.value = puff.alpha * Math.min(1, puff.t / 0.05);
        }
        if (clip === "side") {
          puff.mesh.quaternion.copy(facing);
          puff.mesh.position.set(puff.x, puff.y, puff.z);
        }
      }
    },
    busy() {
      return puffs.some((puff) => puff.live);
    },
    clear() {
      for (const puff of puffs) {
        puff.live = false;
        puff.mesh.visible = false;
      }
    },
    dispose() {
      for (const puff of puffs) {
        scene.remove(puff.mesh);
        (puff.mesh.material as THREE.Material).dispose();
      }
      shape.dispose();
      texture.dispose();
    },
  };
}

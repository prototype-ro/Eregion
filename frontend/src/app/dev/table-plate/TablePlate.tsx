"use client";

/*
 * Table plate: the environment is a painting, the cards are real. A fixed camera is matched to the painting's ground,
 * real 3D cards lie on an invisible floor that only catches their shadows, and lights are set to agree with the
 * painting. Mist and embers move on top. A throw-away study of one player's own table: reading cards, tapping them,
 * playing from the hand, and how the board holds up when it gets crowded.
 */

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import * as THREE from "three";
import { CARDS, type LabCard } from "../table-lab/mock";
import { CH, CT, CW, cardSlab } from "../table-light/TableLight";

const PLATE_W = 1456;
const PLATE_H = 816;

/**
 * The battlefield is one rectangle of ground, the same in every view: this wide and this deep, in card units
 * (a card is 0.063 wide). Rows and zones are laid out inside it, so the board keeps its shape whatever the camera.
 */
const FIELD_W = 0.8;
const FIELD_D = 0.33;

/**
 * One view: a painting, how steeply its ground is seen, and where its clear ground is, in plate pixels: the point
 * the middle of the field should sit on, and how wide the field should be there. The camera is solved from that, so
 * the same field lands on the clear ground of each painting at the same width, whatever the angle.
 */
interface Plate { key: string; name: string; plate: string; focal: number; pitch: number; centre: [number, number]; width: number; fire: [number, number]; wall?: number }
interface View extends Plate { height: number; z0: number; x0: number }

/**
 * A world: its paintings, its slot frame (with how much of the frame image is opening), and the light that agrees
 * with the paintings: the main light's colour and where it comes from, the fill from above and below, the fire,
 * and the drifting air. `wet` is how much the ground mirrors what hangs over it.
 */
interface World {
  key: string; name: string; plates: Plate[];
  frame: { src: string; openX: number; openY: number };
  sun: { color: string; power: number; from: [number, number, number] };
  fill: [string, string, number];
  fire: string; heat: number; air: string; wet: number; glow: number;
}

const WORLDS: World[] = [
  {
    key: "wasteland", name: "Wasteland",
    plates: [
      { key: "1", name: "From above", plate: "/dev-lab/table/plate-map.jpg", focal: 1100, pitch: 74, centre: [775, 400], width: 930, fire: [295, 75] },
      { key: "2", name: "Across the field", plate: "/dev-lab/table/plate-horizon.jpg", focal: 1000, pitch: 34, centre: [728, 480], width: 930, fire: [55, 290], wall: 345 },
    ],
    frame: { src: "/dev-lab/table/slot-frame.png", openX: 0.775, openY: 0.858 },
    sun: { color: "#c4efe8", power: 2.2, from: [-0.12, 0.85, -0.95] },
    fill: ["#b9d6d2", "#7a1c14", 0.6],
    fire: "#ff8a3a", heat: 0.05, air: "#8fd0c8", wet: 0.6, glow: 1,
  },
  {
    key: "drevan", name: "Drevan Table",
    plates: [
      { key: "1", name: "From above", plate: "/dev-lab/table/kaalia-map.jpg", focal: 1100, pitch: 86, centre: [728, 418], width: 1130, fire: [110, 15] },
      { key: "2", name: "Across the field", plate: "/dev-lab/table/kaalia-horizon.jpg", focal: 1000, pitch: 32, centre: [728, 548], width: 1000, fire: [160, 255], wall: 340 },
    ],
    frame: { src: "/dev-lab/table/slot-frame-kaalia.png", openX: 0.83, openY: 0.87 },
    sun: { color: "#ffd2a0", power: 2.4, from: [-0.75, 0.7, -0.8] },
    fill: ["#b4bcd8", "#7a4a26", 0.6],
    fire: "#ffa040", heat: 0, air: "#f0b878", wet: 0.15, glow: 0,
  },
];

/** Camera height and position that put the middle of the field on the plate's chosen point at the chosen width. */
function solve(plate: Plate): View {
  const pitch = (plate.pitch * Math.PI) / 180;
  const v = (plate.centre[1] - PLATE_H / 2) / plate.focal;
  const depth = (FIELD_W * plate.focal) / plate.width;
  return {
    ...plate,
    height: depth * (Math.sin(pitch) + v * Math.cos(pitch)),
    z0: -depth * (Math.cos(pitch) - v * Math.sin(pitch)),
    x0: (-(plate.centre[0] - PLATE_W / 2) / plate.focal) * depth,
  };
}
const VIEWS: View[][] = WORLDS.map((world) => world.plates.map(solve));

/** Where a plate pixel on the ground lies in the scene. */
function ground(view: View, px: number, py: number): [number, number] {
  const pitch = (view.pitch * Math.PI) / 180;
  const v = (py - PLATE_H / 2) / view.focal;
  const depth = view.height / (Math.sin(pitch) + v * Math.cos(pitch));
  return [view.x0 + ((px - PLATE_W / 2) / view.focal) * depth, -depth * (Math.cos(pitch) - v * Math.sin(pitch))];
}

type Row = "far" | "mid" | "near";
const ROW_Z: Record<Row, number> = { far: -0.108, mid: 0, near: 0.108 };
type Slot = [number, number, number];
/**
 * Where the four fixed zones go, as the player chooses. The slots are the game's own layer on top of a clean
 * painting, so one layout holds for every world and every view. Each slot is [x, z offset from the middle row, size];
 * the rows take the space that is left: centred on rowX and never wider than rowMax (past it, cards overlap).
 */
interface Layout { key: string; name: string; rowX: number; rowMax: number; exile: Slot; grave: Slot; commander: Slot; library: Slot }

const LAYOUTS: Layout[] = [
  { key: "right", name: "Right corner", rowX: -0.09, rowMax: 0.58, exile: [0.352, -0.112, 1], grave: [0.352, 0, 1], commander: [0.352, 0.112, 1], library: [0.262, 0.112, 1] },
  { key: "left", name: "Left corner", rowX: 0.09, rowMax: 0.58, exile: [-0.352, -0.112, 1], grave: [-0.352, 0, 1], commander: [-0.352, 0.112, 1], library: [-0.262, 0.112, 1] },
  { key: "split", name: "Commander left, piles right", rowX: 0, rowMax: 0.58, exile: [0.352, -0.112, 1], grave: [0.352, 0, 1], commander: [-0.352, 0.112, 1], library: [0.352, 0.112, 1] },
];

const START: Record<Row, Array<[string, boolean?]>> = {
  far: [["Serra Angel"], ["Baneslayer Angel", true], ["Shivan Dragon"], ["Solemn Simulacrum"], ["Wind Drake"]],
  mid: [["Sol Ring", true], ["Arcane Signet"], ["Rhystic Study"], ["Smothering Tithe"], ["Lightning Greaves"]],
  near: [["Plains"], ["Mountain", true], ["Swamp"], ["Command Tower"], ["Island", true], ["Forest"]],
};
const MORE: Record<Row, Array<[string, boolean?]>> = {
  far: [["Llanowar Elves", true], ["Wind Drake"], ["Serra Angel", true], ["Shivan Dragon"], ["Llanowar Elves"], ["Solemn Simulacrum", true]],
  mid: [["Arcane Signet", true], ["Sol Ring"], ["Rhystic Study"], ["Lightning Greaves"], ["Smothering Tithe"]],
  near: [["Plains", true], ["Plains"], ["Mountain"], ["Swamp", true], ["Island"], ["Forest", true], ["Forest"]],
};

/** The colour of the light a spell throws as it is cast. */
const MANA: Record<string, string> = { "Lightning Bolt": "#ff5a2a", Counterspell: "#4aa8ff", "Swords to Plowshares": "#fff2c8", Cultivate: "#6ee07a", "Kaalia of the Vast": "#ff4a6a", "Demonic Tutor": "#b07aff", "Wrath of God": "#fff2c8" };

const find = (name: string): LabCard => CARDS.find((card) => card.name === name) ?? CARDS[0];

/** What the player's sliders set, read every frame: how much the painting lights the cards, how glossy they are, how much depth. */
interface Tune { soak: number; gloss: number; depth: number; relight: number }

interface Api { play: (name: string) => void; resize: (scale: number) => void }

function Stage({ world, view, layout, crowded, tune, size, api, onHover }: { world: World; view: View; layout: Layout; crowded: boolean; tune: MutableRefObject<Tune>; size: MutableRefObject<number>; api: MutableRefObject<Api | null>; onHover: MutableRefObject<(card: LabCard | null) => void> }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.display = "block";
    box.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera((2 * Math.atan(PLATE_H / 2 / view.focal) * 180) / Math.PI, PLATE_W / PLATE_H, 0.01, 20);
    camera.position.set(view.x0, view.height, 0);
    camera.rotation.set(-(view.pitch * Math.PI) / 180, 0, 0);
    const z0 = view.z0;
    // The camera the painting was fitted to, kept as it is now. The painting is thrown from this camera onto real
    // ground, so when the live camera drifts a little the ground, the cards and the far scenery shift by different
    // amounts, as real depth would.
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const fitted = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const aim = new THREE.Vector3(view.x0, 0, -view.height / Math.tan((view.pitch * Math.PI) / 180));

    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    const anisotropy = renderer.capabilities.getMaxAnisotropy();

    // Light that agrees with the painting: cold shafts from the sky behind, a fire on the left, red heat from below.
    const sky = new THREE.DirectionalLight(world.sun.color, world.sun.power);
    sky.position.set(view.x0 + world.sun.from[0], world.sun.from[1], z0 + world.sun.from[2]);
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
    // The flash of a spell being cast: lights the cards here, and the painted ground through its surface maps.
    const flash = new THREE.PointLight("#ffffff", 0, 0.9, 2);
    scene.add(flash);
    let flashing = 0;

    // The painting as ground. Where the plate says the flat ground ends (`wall`), the geometry turns upright, so what
    // stands at the back (stones, seats, sky) is a backdrop and not something lying flat.
    const plateMap = loader.load(view.plate, () => { land.visible = true; });
    plateMap.colorSpace = THREE.SRGBColorSpace;
    plateMap.anisotropy = anisotropy;
    // The painting's surface maps, baked from the painting: which way each bit of surface faces, how rough it is,
    // and what glows by itself. With them the game's own lights (the fire's flicker, the flash of a spell, the sun's
    // gleam as the camera leans) shade the painted ground. The painted light stays; only changing light is added.
    const mapsMap = loader.load(view.plate.replace(".jpg", "-maps.jpg"));
    mapsMap.colorSpace = THREE.NoColorSpace;
    const glowsMap = loader.load(view.plate.replace(".jpg", "-glow.jpg"));
    glowsMap.colorSpace = THREE.NoColorSpace;
    const shade = {
      uPlate: { value: plateMap }, uMaps: { value: mapsMap }, uGlows: { value: glowsMap }, uFitted: { value: fitted },
      uEye: { value: new THREE.Vector3() }, uTime: { value: 0 }, uRelight: { value: 1 }, uGlowing: { value: world.glow },
      uFire: { value: new THREE.Vector3(fx, 0.06, fz) }, uFireColor: { value: new THREE.Color(world.fire) }, uFirePower: { value: 1 },
      uFlash: { value: new THREE.Vector3(0, 0.05, z0) }, uFlashColor: { value: new THREE.Color("#ffffff") }, uFlashPower: { value: 0 },
      uSun: { value: new THREE.Vector3(...world.sun.from).normalize() }, uSunColor: { value: new THREE.Color(world.sun.color) },
    };
    const surface = (right: THREE.Vector3, up: THREE.Vector3, out: THREE.Vector3) => new THREE.ShaderMaterial({
      uniforms: { ...shade, uRight: { value: right }, uUp: { value: up }, uOut: { value: out } },
      vertexShader: "uniform mat4 uFitted;\nvarying vec4 vAt;\nvarying vec3 vWorld;\nvoid main() {\n  vec4 world = modelMatrix * vec4(position, 1.0);\n  vWorld = world.xyz;\n  vAt = uFitted * world;\n  gl_Position = projectionMatrix * viewMatrix * world;\n}",
      fragmentShader: `
        uniform sampler2D uPlate; uniform sampler2D uMaps; uniform sampler2D uGlows;
        uniform vec3 uEye; uniform float uTime; uniform float uRelight; uniform float uGlowing;
        uniform vec3 uFire; uniform vec3 uFireColor; uniform float uFirePower;
        uniform vec3 uFlash; uniform vec3 uFlashColor; uniform float uFlashPower;
        uniform vec3 uSun; uniform vec3 uSunColor;
        uniform vec3 uRight; uniform vec3 uUp; uniform vec3 uOut;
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
          vec3 base = texture2D(uPlate, uv).rgb;
          vec3 m = texture2D(uMaps, uv).rgb;
          vec2 tilt = m.xy * 2.0 - 1.0;
          vec3 n = normalize(uRight * tilt.x + uUp * tilt.y + uOut * sqrt(max(0.0, 1.0 - dot(tilt, tilt))));
          vec3 eye = normalize(uEye - vWorld);
          vec3 added = lamp(uFire, uFireColor, uFirePower, 0.22, base, n, eye, m.b);
          added += lamp(uFlash, uFlashColor, uFlashPower, 0.2, base, n, eye, m.b);
          added += uSunColor * pow(max(dot(n, normalize(uSun + eye)), 0.0), mix(120.0, 10.0, m.b)) * (1.0 - m.b) * 0.35;
          vec3 extra = texture2D(uGlows, uv).rgb;
          added *= mix(0.35, 1.0, extra.g);
          float hot = extra.r * uGlowing;
          added += base * hot * (0.9 + 0.9 * sin(uTime * 1.3 + vWorld.x * 9.0 + vWorld.z * 7.0));
          gl_FragColor = vec4(base + added * uRelight, 1.0);
          #include <colorspace_fragment>
        }`,
      depthWrite: false,
    });
    const thrown = surface(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0));
    const land = new THREE.Group();
    land.visible = false;
    land.renderOrder = -2;
    const back = view.wall === undefined ? -9 : ground(view, PLATE_W / 2, view.wall)[1];
    const flat = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.5 - back), thrown);
    flat.rotation.x = -Math.PI / 2;
    flat.position.set(view.x0, -0.0006, (1.5 + back) / 2);
    flat.renderOrder = -2;
    land.add(flat);
    if (view.wall !== undefined) {
      const upright = new THREE.Mesh(new THREE.PlaneGeometry(12, 6), surface(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)));
      upright.position.set(view.x0, 3 - 0.0006, back);
      upright.renderOrder = -2;
      land.add(upright);
    }
    scene.add(land);

    // The painting as surroundings: the view with the sky in it is wrapped around the scene, so the gloss on a card
    // mirrors this world's sky and fire and the cards take a little of its colour.
    const pmrem = new THREE.PMREMGenerator(renderer);
    let around: THREE.Texture | null = null;
    loader.load(world.plates[world.plates.length - 1].plate, (wide) => {
      wide.mapping = THREE.EquirectangularReflectionMapping;
      wide.colorSpace = THREE.SRGBColorSpace;
      around = pmrem.fromEquirectangular(wide).texture;
      wide.dispose();
      for (const face of faces.values()) {
        face.envMap = around;
        face.needsUpdate = true;
      }
    });

    // The invisible ground: shows nothing but the shadows that fall on it.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.ShadowMaterial({ opacity: 0.62, color: "#02060a" }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = z0;
    floor.receiveShadow = true;
    scene.add(floor);

    // The painting lights the cards. A blurred, small copy of the plate keeps its light and shadow but none of its
    // detail; every card pixel is multiplied by the plate's light at that same spot on screen. A card lying in a
    // painted shadow goes dark, one by the painted fire goes warm, with no knowledge of the scene's shapes.
    const glow = document.createElement("canvas");
    glow.width = 364;
    glow.height = 204;
    const glowMap = new THREE.CanvasTexture(glow);
    glowMap.colorSpace = THREE.SRGBColorSpace;
    let soaking = false;
    const lit = { uGlow: { value: glowMap }, uSize: { value: new THREE.Vector2(1, 1) }, uMean: { value: new THREE.Vector3(1, 1, 1) }, uSoak: { value: 0 } };
    const source = new Image();
    source.onload = () => {
      const g = glow.getContext("2d", { willReadFrequently: true });
      if (!g) return;
      g.filter = "blur(5px)";
      g.drawImage(source, -12, -12, glow.width + 24, glow.height + 24);
      g.filter = "none";
      // What "normal" light is on this painting: the average over the clear ground in the middle.
      const data = g.getImageData(90, 60, 184, 110).data;
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c += 1) sum[c] += (data[i + c] / 255) ** 2.2;
      const n = data.length / 4;
      const grey = (sum[0] + sum[1] + sum[2]) / (3 * n);
      // Mostly brightness, a share of colour: full colour would stain every card with the ground's own hue.
      lit.uMean.value.set(grey * 0.45 + (sum[0] / n) * 0.55, grey * 0.45 + (sum[1] / n) * 0.55, grey * 0.45 + (sum[2] / n) * 0.55);
      soaking = true;
      glowMap.needsUpdate = true;
    };
    source.src = view.plate;
    const soaked = <T extends THREE.Material>(material: T): T => {
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, lit);
        shader.fragmentShader = shader.fragmentShader
          .replace("void main() {", "uniform sampler2D uGlow;\nuniform vec2 uSize;\nuniform vec3 uMean;\nuniform float uSoak;\nvoid main() {")
          .replace("#include <opaque_fragment>", "#include <opaque_fragment>\n  vec3 plateLight = clamp(texture2D(uGlow, gl_FragCoord.xy / uSize).rgb / uMean, 0.25, 1.9);\n  gl_FragColor.rgb *= max(mix(vec3(1.0), plateLight, uSoak), vec3(0.12));");
      };
      material.customProgramCacheKey = () => "soaked";
      return material;
    };

    const slab = cardSlab();
    const edge = new THREE.MeshStandardMaterial({ color: "#1b1a18", roughness: 0.8 });
    const faces = new Map<string, THREE.MeshPhysicalMaterial>();
    const art = (url: string) => {
      let material = faces.get(url);
      if (!material) {
        const map = loader.load(url);
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = anisotropy;
        material = soaked(new THREE.MeshPhysicalMaterial({ map, roughness: 0.62, clearcoat: 0.3, clearcoatRoughness: 0.42, envMap: around, envMapIntensity: tune.current.gloss }));
        faces.set(url, material);
      }
      return material;
    };

    /** One card on the ground. It eases towards (tx, ty, tz) and its tapped angle every frame. */
    interface Live { mesh: THREE.Mesh; ghost: THREE.Mesh; card: LabCard | null; row: Row | null; tapped: boolean; tx: number; ty: number; tz: number; lift: number; jitter: number }
    const live: Live[] = [];
    let count = 0;
    // What the wet ground mirrors of a card held above it is the card's underside: a dark card shape lying on the
    // ground, slid away from the card the way a reflection is. It fades in as the card leaves the ground.
    const under = loader.load("/dev-lab/table/back.jpg");
    under.colorSpace = THREE.SRGBColorSpace;
    const mirrored = new THREE.PlaneGeometry(CW, CH);
    const put = (card: LabCard | null, row: Row | null, tapped: boolean, x: number, y: number, z: number): Live => {
      count += 1;
      const mesh = new THREE.Mesh(slab, [art(card ? card.full : "/dev-lab/table/back.jpg"), edge]);
      const jitter = (((count * 7) % 5) - 2) * 0.012;
      mesh.rotation.set(-Math.PI / 2, 0, (tapped ? -Math.PI / 2 : 0) + jitter);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      const ghost = new THREE.Mesh(mirrored, new THREE.MeshBasicMaterial({ map: under, color: "#5a5a5a", transparent: true, opacity: 0, depthWrite: false }));
      ghost.rotation.x = -Math.PI / 2;
      ghost.renderOrder = -1;
      ghost.visible = false;
      scene.add(ghost);
      const one = { mesh, ghost, card, row, tapped, tx: x, ty: y, tz: z, lift: 0, jitter };
      live.push(one);
      return one;
    };
    const GROUND = 0.0016;
    const STEP = CT + 0.0003;

    // The player's card size. It applies to the battlefield rows only; commander, library, graveyard and exile keep theirs.
    let scale = size.current;

    /** Spread each row about the middle. A row that would be too wide overlaps its cards rather than shrinking them. */
    const arrange = () => {
      for (const row of ["far", "mid", "near"] as Row[]) {
        const cards = live.filter((one) => one.row === row);
        const gap = 0.013 * scale;
        const widths = cards.map((one) => (one.tapped ? CH : CW) * scale);
        const span = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, cards.length - 1);
        const squeeze = Math.min(1, layout.rowMax / span);
        let x = layout.rowX - (span * squeeze) / 2;
        cards.forEach((one, i) => {
          one.tx = x + (widths[i] * squeeze) / 2;
          one.tz = z0 + ROW_Z[row];
          one.ty = GROUND + (squeeze < 1 ? i * STEP : 0);
          x += (widths[i] + gap) * squeeze;
        });
      }
    };

    for (const row of ["far", "mid", "near"] as Row[]) {
      for (const [name, tapped] of [...START[row], ...(crowded ? MORE[row] : [])]) put(find(name), row, Boolean(tapped), 0, GROUND, z0 + ROW_Z[row]);
    }
    arrange();
    for (const one of live) one.mesh.position.set(one.tx, one.ty, one.tz);
    const fixed = (card: LabCard | null, [x, dz, k]: [number, number, number], level = 0) => {
      const one = put(card, null, false, x + (level ? (((level * 5) % 3) - 1) * 0.0008 : 0), GROUND + level * STEP, z0 + dz);
      one.mesh.scale.set(k, k, 1);
      one.mesh.rotation.z = 0;
      one.jitter = 0;
      return one;
    };
    // The four slots are ours, not the painting's: thin iron frames lying on the ground, lit by the scene's lights,
    // so their place and size are exact in every painting and every view.
    const frameMap = loader.load(world.frame.src);
    frameMap.colorSpace = THREE.SRGBColorSpace;
    frameMap.anisotropy = anisotropy;
    // The painted frame's opening is 77.5% of its width and 86% of its height; size the plane so a card just fits inside.
    const frameShape = new THREE.PlaneGeometry((CW + 0.007) / world.frame.openX, (CH + 0.007) / world.frame.openY);
    const iron = soaked(new THREE.MeshStandardMaterial({ map: frameMap, transparent: true, alphaTest: 0.08, roughness: 0.55, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2 }));
    for (const [x, dz, k] of [layout.exile, layout.grave, layout.commander, layout.library]) {
      const frame = new THREE.Mesh(frameShape, iron);
      frame.rotation.x = -Math.PI / 2;
      frame.scale.set(k, k, 1);
      frame.position.set(x, 0.0004, z0 + dz);
      frame.receiveShadow = true;
      scene.add(frame);
    }
    fixed(find("Kaalia of the Vast"), layout.commander);
    for (let i = 0; i < 12; i += 1) fixed(null, layout.library, i);
    let graveyard = 1;
    fixed(find("Wrath of God"), layout.grave);

    // A card played from the hand falls onto the board: a creature joins the far row, a spell goes to the graveyard.
    let cast: Live | null = null;
    api.current = {
      resize: (next) => {
        scale = next;
        arrange();
      },
      play: (name) => {
        const card = find(name);
        const creature = name === "Kaalia of the Vast";
        const one = put(card, creature ? "far" : null, false, 0, 0.16, z0 + 0.26);
        flash.color.set(MANA[name] ?? "#fff0d8");
        cast = one;
        flashing = 1;
        if (creature) arrange();
        else {
          one.tx = layout.grave[0];
          one.tz = z0 + layout.grave[1];
          one.ty = GROUND + graveyard * STEP;
          one.jitter = 0;
          one.mesh.scale.set(layout.grave[2], layout.grave[2], 1);
          graveyard += 1;
        }
      },
    };

    // Pointer: the card under it rises and is shown large; a click taps or untaps a card in a row.
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let hot: Live | null = null;
    const lean = new THREE.Vector2();
    const leaning = new THREE.Vector2();
    const onMove = (event: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      pointer.set(((event.clientX - r.left) / r.width) * 2 - 1, -((event.clientY - r.top) / r.height) * 2 + 1);
      leaning.copy(pointer);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects(live.filter((one) => one.card).map((one) => one.mesh))[0];
      const next = hit ? (live.find((one) => one.mesh === hit.object) ?? null) : null;
      if (next !== hot) onHover.current(next ? next.card : null);
      hot = next;
      renderer.domElement.style.cursor = hot ? "pointer" : "default";
    };
    const onLeave = () => {
      leaning.set(0, 0);
      hot = null;
      onHover.current(null);
    };
    const onClick = () => {
      if (!hot || !hot.row) return;
      hot.tapped = !hot.tapped;
      arrange();
    };
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerleave", onLeave);
    renderer.domElement.addEventListener("click", onClick);

    // Moving air: slow mist across the far ground, embers from the fire.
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
    const mists: THREE.Sprite[] = [];
    for (let i = 0; i < 9; i += 1) {
      const mist = new THREE.Sprite(new THREE.SpriteMaterial({ map: softMap, color: world.air, opacity: 0.08, depthWrite: false, toneMapped: false }));
      mist.scale.set(0.9 + (i % 3) * 0.3, 0.16, 1);
      mist.position.set(-1 + i * 0.26, 0.04 + (i % 2) * 0.03, z0 - 0.34 - (i % 4) * 0.12);
      scene.add(mist);
      mists.push(mist);
    }
    const EMBERS = 36;
    const at = new Float32Array(EMBERS * 3);
    const embers = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(at, 3)), new THREE.PointsMaterial({ map: softMap, color: "#ff8a4a", size: 0.007, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    embers.frustumCulled = false;
    scene.add(embers);

    const fit = () => {
      if (box.clientWidth === 0) return;
      renderer.setSize(box.clientWidth, box.clientHeight);
      renderer.getDrawingBufferSize(lit.uSize.value);
    };
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    fit();

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let last = -1000;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (document.hidden || now - last < 16) return;
      last = now;
      const t = still ? 0 : now / 1000;
      fire.intensity = 0.16 * (0.85 + 0.1 * Math.sin(t * 9.1) + 0.07 * Math.sin(t * 23.7));
      mists.forEach((mist, i) => {
        mist.position.x = ((((-1 + i * 0.26 + t * (0.012 + (i % 3) * 0.004)) + 1.3) % 2.6) + 2.6) % 2.6 - 1.3;
      });
      for (let i = 0; i < EMBERS; i += 1) {
        const life = (t * (0.1 + (i % 5) * 0.02) + i * 0.137) % 1;
        at[i * 3] = fx + Math.sin(t * 0.8 + i) * 0.012 + life * 0.07 * Math.sin(i * 1.9);
        at[i * 3 + 1] = 0.03 + life * 0.2;
        at[i * 3 + 2] = fz + life * 0.05 * Math.cos(i * 2.3);
      }
      embers.geometry.attributes.position.needsUpdate = true;
      // The player's sliders. Depth: the camera leans a little with the pointer, still aimed at the same spot of
      // ground, and looks a touch closer so the painting's edges never show.
      const { soak, gloss, depth, relight } = tune.current;
      flashing *= still ? 0 : 0.955;
      if (cast) flash.position.set(cast.mesh.position.x, cast.mesh.position.y + 0.05, cast.mesh.position.z);
      flash.intensity = flashing * 0.5 * relight;
      shade.uTime.value = t;
      shade.uRelight.value = relight;
      shade.uFirePower.value = fire.intensity / 0.16 * 0.9;
      shade.uFlash.value.copy(flash.position);
      shade.uFlashColor.value.copy(flash.color);
      shade.uFlashPower.value = flashing * 2.2;
      lit.uSoak.value = soaking ? soak : 0;
      for (const face of faces.values()) face.envMapIntensity = gloss;
      const reach = still ? 0 : depth;
      lean.lerp(leaning, 0.06);
      camera.position.set(view.x0 + lean.x * 0.03 * reach, view.height + lean.y * 0.012 * reach, 0);
      camera.lookAt(aim);
      camera.zoom = 1 + 0.05 * Math.min(1, reach);
      camera.updateProjectionMatrix();
      shade.uEye.value.copy(camera.position);
      const ease = still ? 1 : 0.2;
      for (const one of live) {
        const turn = (one.tapped ? -Math.PI / 2 : 0) + one.jitter;
        one.mesh.rotation.z += (turn - one.mesh.rotation.z) * ease;
        if (one.row) {
          const now = one.mesh.scale.x + (scale - one.mesh.scale.x) * ease;
          one.mesh.scale.set(now, now, 1);
        }
        one.lift += ((one === hot ? 0.012 : 0) - one.lift) * 0.3;
        one.mesh.position.x += (one.tx - one.mesh.position.x) * ease;
        one.mesh.position.z += (one.tz - one.mesh.position.z) * ease;
        one.mesh.position.y += (one.ty + one.lift - one.mesh.position.y) * ease;
        // Where the ground mirrors this card, seen from the camera.
        const h = one.mesh.position.y;
        const shown = world.wet * Math.min(1, Math.max(0, (h - 0.004) / 0.012)) * 0.55;
        one.ghost.visible = shown > 0.01;
        if (one.ghost.visible) {
          const k = camera.position.y / (camera.position.y + h);
          one.ghost.position.set(camera.position.x + (one.mesh.position.x - camera.position.x) * k, 0.0003, camera.position.z + (one.mesh.position.z - camera.position.z) * k);
          one.ghost.rotation.z = one.mesh.rotation.z;
          one.ghost.scale.set(one.mesh.scale.x * k, one.mesh.scale.y * k, 1);
          (one.ghost.material as THREE.MeshBasicMaterial).opacity = shown;
        }
      }
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      api.current = null;
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerleave", onLeave);
      renderer.domElement.removeEventListener("click", onClick);
      scene.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
      pmrem.dispose();
      renderer.dispose();
      box.removeChild(renderer.domElement);
    };
  }, [world, view, layout, crowded, tune, size, api, onHover]);

  return <div ref={host} style={{ position: "absolute", inset: 0 }} />;
}

const HAND = CARDS.filter((card) => card.kind === "hand").map((card) => card.name);

export function TablePlate() {
  const [at, setAt] = useState<[number, number]>([0, 0]);
  const world = WORLDS[at[0]];
  const view = VIEWS[at[0]][at[1]];
  const setView = (one: View) => setAt(([w]) => [w, VIEWS[w].indexOf(one)]);
  const [layout, setLayout] = useState<Layout>(LAYOUTS[0]);
  const [crowded, setCrowded] = useState(false);
  const [knobs, setKnobs] = useState<Tune>({ soak: 1, gloss: 0.25, depth: 0.6, relight: 1 });
  const tune = useRef<Tune>(knobs);
  const turn = (key: keyof Tune, value: number) => {
    tune.current = { ...tune.current, [key]: value };
    setKnobs(tune.current);
  };
  const [hand, setHand] = useState<string[]>(HAND);
  const [shown, setShown] = useState<LabCard | null>(null);
  const [scale, setScale] = useState(1);
  const size = useRef(1);
  const api = useRef<Api | null>(null);
  const onHover = useRef<(card: LabCard | null) => void>(() => {});
  useEffect(() => {
    onHover.current = setShown;
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "1" || event.key === "2") {
        setAt(([w]) => [w, Number(event.key) - 1]);
        setHand(HAND);
      }
      if (event.key === "w") {
        setAt(([w, v]) => [(w + 1) % WORLDS.length, v]);
        setHand(HAND);
      }
      if (event.key === "l") {
        setLayout((now) => LAYOUTS[(LAYOUTS.indexOf(now) + 1) % LAYOUTS.length]);
        setHand(HAND);
      }
      if (event.key === "c") {
        setCrowded((now) => !now);
        setHand(HAND);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const resize = (next: number) => {
    setScale(next);
    size.current = next;
    api.current?.resize(next);
  };

  const play = (name: string) => {
    api.current?.play(name);
    setHand((now) => now.filter((one) => one !== name));
    setShown(null);
  };

  const mid = (hand.length - 1) / 2;
  const ink = "#e9e6df";
  const caps = { letterSpacing: "0.2em", textTransform: "uppercase" } as const;
  const choice = (on: boolean) => ({ textAlign: "left", color: ink, opacity: on ? 1 : 0.5, ...caps, letterSpacing: "0.14em" }) as const;

  return (
    <main style={{ position: "fixed", inset: 0, background: "#020304", color: ink, overflow: "clip", display: "grid", placeItems: "center" }}>
      {/* The plate keeps its own shape and covers the screen; everything inside is measured against it. */}
      <div style={{ position: "relative", width: `max(100vw, calc(100vh * ${PLATE_W} / ${PLATE_H}))`, aspectRatio: `${PLATE_W} / ${PLATE_H}`, containerType: "size", flex: "none", overflow: "clip" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={view.plate} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
        <Stage world={world} view={view} layout={layout} crowded={crowded} tune={tune} size={size} api={api} onHover={onHover} />

        <div style={{ position: "absolute", left: "3cqh", top: "3cqh", display: "grid", gap: "0.9cqh", fontSize: "1.5cqh", textShadow: "0 0 1cqh #000" }}>
          {VIEWS[at[0]].map((one) => (
            <button key={one.key} type="button" onClick={() => { setView(one); setHand(HAND); }} aria-pressed={view.key === one.key} style={choice(view.key === one.key)}>
              <span style={{ display: "inline-block", width: "2.4cqh" }}>{one.key}</span>{one.name}
            </button>
          ))}
          <button type="button" onClick={() => { setAt(([w, v]) => [(w + 1) % WORLDS.length, v]); setHand(HAND); }} style={choice(true)}>
            <span style={{ display: "inline-block", width: "2.4cqh" }}>w</span>World: {world.name}
          </button>
          <div style={{ marginTop: "0.8cqh", opacity: 0.6, ...caps, letterSpacing: "0.14em" }}>Zones (L)</div>
          {LAYOUTS.map((one) => (
            <button key={one.key} type="button" onClick={() => { setLayout(one); setHand(HAND); }} aria-pressed={layout.key === one.key} style={choice(layout.key === one.key)}>
              <span style={{ display: "inline-block", width: "2.4cqh" }} />{one.name}
            </button>
          ))}
          <button type="button" onClick={() => { setCrowded(!crowded); setHand(HAND); }} aria-pressed={crowded} style={{ ...choice(crowded), marginTop: "0.8cqh" }}>
            <span style={{ display: "inline-block", width: "2.4cqh" }}>c</span>Crowded board
          </button>
          {([["soak", "Painting light", 1.5], ["gloss", "Gloss", 1.5], ["depth", "Depth", 1], ["relight", "Ground relight", 2]] as Array<[keyof Tune, string, number]>).map(([key, label, max]) => (
            <label key={key} style={{ display: "grid", gap: "0.6cqh", marginTop: "0.8cqh", ...caps, letterSpacing: "0.14em" }}>
              <span style={{ opacity: 0.6 }}>{label} {Math.round(knobs[key] * 100)}%</span>
              <input type="range" min={0} max={max} step={0.05} value={knobs[key]} onChange={(event) => turn(key, Number(event.target.value))} style={{ width: "22cqh", accentColor: ink }} />
            </label>
          ))}
          <label style={{ display: "grid", gap: "0.6cqh", marginTop: "0.8cqh", ...caps, letterSpacing: "0.14em" }}>
            <span style={{ opacity: 0.6 }}>Card size {Math.round(scale * 100)}%</span>
            <input type="range" min={0.5} max={1} step={0.05} value={scale} onChange={(event) => resize(Number(event.target.value))} style={{ width: "22cqh", accentColor: ink }} />
          </label>
        </div>

        <div style={{ position: "absolute", left: 0, right: 0, top: "3cqh", textAlign: "center", fontSize: "1.7cqh", textShadow: "0 0 1cqh #000", pointerEvents: "none", ...caps }}>
          <span style={{ opacity: 0.6 }}>Turn 7 &nbsp;&nbsp;</span>Your main phase
        </div>

        {/* The card under the pointer, large enough to read. */}
        {shown && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shown.full} alt={shown.name} style={{ position: "absolute", right: "3cqh", top: "9cqh", height: "50cqh", borderRadius: "2.2cqh", boxShadow: "0 2cqh 6cqh rgba(0,0,0,0.8)", pointerEvents: "none" }} />
        )}

        <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "20cqh", background: "linear-gradient(to top, rgba(2,3,4,0.98) 30%, rgba(2,3,4,0))", pointerEvents: "none" }} />
        <div style={{ position: "absolute", left: "3cqh", bottom: "3cqh", textShadow: "0 0 1.4cqh #000", pointerEvents: "none" }}>
          <div style={{ fontSize: "8cqh", lineHeight: 0.9, fontWeight: 200, fontVariantNumeric: "tabular-nums" }}>34</div>
          <div style={{ opacity: 0.6, fontSize: "1.5cqh", marginTop: "0.8cqh", ...caps, letterSpacing: "0.14em" }}>Aldis · library 62</div>
        </div>
        <div style={{ position: "absolute", right: "3cqh", bottom: "3.4cqh", fontSize: "2cqh", paddingBottom: "0.7cqh", borderBottom: `1px solid ${ink}`, ...caps }}>Pass</div>

        <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "15cqh", display: "flex", alignItems: "flex-end", justifyContent: "center", pointerEvents: "none" }}>
          {hand.map((name, i) => {
            const card = find(name);
            const up = shown?.name === name;
            return (
              <button key={name} type="button" aria-label={`Play ${name}`} onClick={() => play(name)} onPointerEnter={() => setShown(card)} onPointerLeave={() => setShown(null)} onFocus={() => setShown(card)} onBlur={() => setShown(null)}
                style={{ pointerEvents: "auto", flex: "none", marginLeft: i === 0 ? 0 : "-4.8cqh", transform: `translateY(${up ? 1 : Math.abs(i - mid) * 0.9 + 8}cqh) rotate(${up ? 0 : (i - mid) * 3.5}deg)`, transition: "transform 140ms ease-out", zIndex: up ? 2 : 1, position: "relative" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={card.full} alt="" style={{ display: "block", height: "24cqh", borderRadius: "1cqh", boxShadow: "0 1cqh 3cqh rgba(0,0,0,0.7)" }} />
              </button>
            );
          })}
        </div>
      </div>
    </main>
  );
}

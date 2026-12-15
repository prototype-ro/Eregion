"use client";

/*
 * Table place: the battlefield as ground in a location, not a table. The cards lie on the floor of a dark hall; the
 * painted marble is an inlaid part of that floor; moonlight and two fires light it for real. A throw-away study of the
 * direction the owner chose ("a place in the world"); surroundings and props come later from generated assets.
 */

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { CARDS } from "../table-lab/mock";
import { CH, CT, CW, cardSlab, layout, surfaceMaps } from "../table-light/TableLight";

const A = "/dev-lab/table";
/** Platform top, in the same units as the cards (a card is 0.063 wide before scaling). */
const PW = 1.16;
const PD = 0.82;
/** How far the ruins lie below the platform. */
const DROP = 1.25;
/** Card scale on this board, and where its rows and single slots sit. */
const S = 1.45;
const ZOFF = 0.035;
const ROWS = [-0.14 * S, -0.028 * S, 0.092 * S];
const COMMANDER: [number, number] = [-0.5, 0.27];
const LIBRARY: [number, number] = [0.5, -0.17];
const GRAVE: [number, number] = [0.5, 0.0];
const EXILE: [number, number] = [0.5, 0.17];

interface Mood {
  key: string;
  name: string;
  note: string;
  moon: number;
  moonColor: string;
  fire: number;
  fireColor: string;
  fog: string;
  exposure: number;
}

const MOODS: Mood[] = [
  { key: "1", name: "Moon and fire", note: "Cold moonlight from behind left, two fires at the far end.", moon: 0.55, moonColor: "#9db4e6", fire: 0.5, fireColor: "#ff9a4a", fog: "#0a1124", exposure: 1.25 },
  { key: "2", name: "Firelight only", note: "No moon. The fires are the only light; the near floor falls dark.", moon: 0.05, moonColor: "#9db4e6", fire: 0.85, fireColor: "#ff8a3c", fog: "#07080d", exposure: 1.3 },
  { key: "3", name: "Moon only", note: "Fires out. Cold, quiet, long shadows.", moon: 0.95, moonColor: "#b4c6f0", fire: 0, fireColor: "#ff9a4a", fog: "#0b1430", exposure: 1.2 },
];

function Stage({ mood }: { mood: Mood }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = mood.exposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = "block";
    box.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(mood.fog);
    scene.fog = new THREE.Fog(mood.fog, 1.7, 5.2);
    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.01, 30);
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    const anisotropy = renderer.capabilities.getMaxAnisotropy();
    let dirty = true;
    const tex = (url: string, srgb: boolean, done?: (texture: THREE.Texture) => void) => {
      const texture = loader.load(url, (loaded) => {
        done?.(loaded);
        dirty = true;
      });
      if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = anisotropy;
      return texture;
    };

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.05;
    pmrem.dispose();

    // Moon: one cold directional light from behind and to the left.
    const moon = new THREE.DirectionalLight(mood.moonColor, mood.moon * 5.2);
    moon.position.set(-1.6, 2.2, -1.9);
    moon.target.position.set(0, 0, 0.05);
    moon.castShadow = true;
    moon.shadow.mapSize.set(4096, 4096);
    const cam = moon.shadow.camera;
    cam.left = -1.0; cam.right = 1.0; cam.top = 0.9; cam.bottom = -0.9; cam.near = 0.5; cam.far = 6;
    moon.shadow.bias = -0.00015;
    moon.shadow.normalBias = 0.0008;
    moon.shadow.radius = 3;
    scene.add(moon, moon.target);

    scene.add(new THREE.HemisphereLight("#5f76ad", "#1a1410", 0.22 + mood.moon * 0.1));
    // A weak warm light from the viewer's side so card faces stay readable; it casts no shadow.
    const key = new THREE.DirectionalLight("#ffe6c8", 0.5);
    key.position.set(0.25, 1.6, 1.1);
    scene.add(key);

    const stoneMaps = (rx: number, ry: number) => {
      const one = (name: string, srgb: boolean) => {
        const texture = tex(`${A}/floor-${name}.jpg`, srgb);
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(rx, ry);
        return texture;
      };
      return { map: one("albedo", true), normalMap: one("normal", false), roughnessMap: one("roughness", false) };
    };
    const solid = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      return mesh;
    };

    // The platform: the top of a tower. Its top face is the board; its sides fall away to the ruins below.
    const dark = new THREE.MeshStandardMaterial({ ...stoneMaps(5, 9), color: "#3a3c46", roughness: 1 });
    const trim = new THREE.MeshStandardMaterial({ color: "#2a2b33", roughness: 0.75 });
    solid(new THREE.BoxGeometry(PW + 0.1, DROP * 2, PD + 0.1), dark, 0, -DROP - 0.0006, 0);

    const top = document.createElement("canvas");
    top.width = 2048;
    top.height = Math.round((2048 * PD) / PW);
    const boardMaterial = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, normalScale: new THREE.Vector2(0.4, 0.4) });
    const boardMap = new THREE.CanvasTexture(top);
    boardMap.colorSpace = THREE.SRGBColorSpace;
    boardMap.anisotropy = anisotropy;
    boardMaterial.map = boardMap;
    const painting = new Image();
    painting.onload = () => {
      const g = top.getContext("2d");
      if (!g) return;
      const W = top.width;
      const H = top.height;
      const scale = Math.max(W / painting.width, H / painting.height);
      g.drawImage(painting, (W - painting.width * scale) / 2, (H - painting.height * scale) / 2, painting.width * scale, painting.height * scale);
      const cx = (x: number) => (x / PW + 0.5) * W;
      const cy = (z: number) => (z / PD + 0.5) * H;
      const px = W / PW;
      const box = (x: number, z: number, w: number, d: number, r: number) => {
        g.beginPath();
        g.roundRect(cx(x - w / 2), cy(z - d / 2), w * px, d * px, r * px);
        g.stroke();
      };
      g.strokeStyle = "rgba(216,172,88,0.95)";
      g.lineWidth = 5;
      box(0, 0, PW - 0.03, PD - 0.03, 0.004);
      g.lineWidth = 2;
      box(0, 0, PW - 0.05, PD - 0.05, 0.002);
      g.lineWidth = 3;
      g.strokeStyle = "rgba(216,172,88,0.7)";
      for (const z of ROWS) box(0, z + ZOFF, 0.84, CH * S + 0.026, 0.008);
      g.strokeStyle = "rgba(216,172,88,0.95)";
      for (const [x, z] of [COMMANDER, LIBRARY, GRAVE, EXILE]) box(x, z, CW * S + 0.022, CH * S + 0.022, 0.008);
      // Small diamond marks at the lane ends, as the reference has between its slots.
      g.fillStyle = "rgba(216,172,88,0.9)";
      for (const z of ROWS) for (const x of [-0.435, 0.435]) {
        g.save();
        g.translate(cx(x), cy(z + ZOFF));
        g.rotate(Math.PI / 4);
        g.fillRect(-7, -7, 14, 14);
        g.restore();
      }
      boardMap.needsUpdate = true;
      const maps = surfaceMaps(top as unknown as HTMLImageElement);
      maps.orm.anisotropy = anisotropy;
      maps.normal.anisotropy = anisotropy;
      boardMaterial.roughnessMap = maps.orm;
      boardMaterial.metalnessMap = maps.orm;
      boardMaterial.normalMap = maps.normal;
      boardMaterial.needsUpdate = true;
      dirty = true;
    };
    painting.src = `${A}/board.jpg`;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(PW, PD), boardMaterial);
    board.rotation.x = -Math.PI / 2;
    board.receiveShadow = true;
    scene.add(board);

    // Rim: a low wall on three sides with posts; the near side stays open towards the player.
    const RH = 0.022;
    solid(new THREE.BoxGeometry(0.03, RH, PD + 0.1), trim, -(PW / 2 + 0.03), RH / 2, 0);
    solid(new THREE.BoxGeometry(0.03, RH, PD + 0.1), trim, PW / 2 + 0.03, RH / 2, 0);
    solid(new THREE.BoxGeometry(PW + 0.1, RH, 0.03), trim, 0, RH / 2, -(PD / 2 + 0.03));
    const cap = new THREE.ConeGeometry(0.026, 0.03, 4);
    cap.rotateY(Math.PI / 4);
    for (const side of [-1, 1]) {
      for (const z of [-PD / 2 - 0.03, -0.19, 0.06, PD / 2 + 0.03]) {
        solid(new THREE.BoxGeometry(0.044, 0.07, 0.044), trim, side * (PW / 2 + 0.03), 0.035, z);
        solid(cap, trim, side * (PW / 2 + 0.03), 0.085, z);
      }
    }
    // An empty plinth on the left edge, where a player's figure will stand.
    solid(new THREE.CylinderGeometry(0.058, 0.066, 0.03, 8), trim, -(PW / 2 + 0.005), 0.015, -0.065);
    solid(new THREE.CylinderGeometry(0.048, 0.058, 0.014, 8), trim, -(PW / 2 + 0.005), 0.037, -0.065);

    // Far end: a wall of pointed arches with the night sky through them.
    const WALL_W = 2.6;
    const WALL_H = 0.46;
    const wallShape = new THREE.Shape();
    wallShape.moveTo(-WALL_W / 2, -DROP * 2);
    wallShape.lineTo(WALL_W / 2, -DROP * 2);
    wallShape.lineTo(WALL_W / 2, WALL_H);
    wallShape.lineTo(-WALL_W / 2, WALL_H);
    wallShape.closePath();
    for (let i = -5; i <= 5; i += 1) {
      const c = i * 0.232;
      const w = i === 0 ? 0.19 : 0.15;
      const spring = i === 0 ? 0.24 : 0.19;
      const apex = i === 0 ? 0.42 : 0.34;
      const hole = new THREE.Path();
      hole.moveTo(c - w / 2, 0.035);
      hole.lineTo(c - w / 2, spring);
      hole.quadraticCurveTo(c - w / 2, apex - 0.03, c, apex);
      hole.quadraticCurveTo(c + w / 2, apex - 0.03, c + w / 2, spring);
      hole.lineTo(c + w / 2, 0.035);
      hole.closePath();
      wallShape.holes.push(hole);
    }
    const wall = solid(new THREE.ExtrudeGeometry(wallShape, { depth: 0.07, bevelEnabled: false, curveSegments: 10 }), new THREE.MeshStandardMaterial({ color: "#23242c", roughness: 0.9 }), 0, 0, -(PD / 2 + 0.2));
    wall.castShadow = false;
    const skyCanvas = document.createElement("canvas");
    skyCanvas.width = 8;
    skyCanvas.height = 256;
    const sg = skyCanvas.getContext("2d");
    if (sg) {
      const grade = sg.createLinearGradient(0, 0, 0, 256);
      grade.addColorStop(0, "#0b1430");
      grade.addColorStop(0.55, "#2c4274");
      grade.addColorStop(1, "#7d8fb8");
      sg.fillStyle = grade;
      sg.fillRect(0, 0, 8, 256);
    }
    const skyMap = new THREE.CanvasTexture(skyCanvas);
    skyMap.colorSpace = THREE.SRGBColorSpace;
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(8, 1.6), new THREE.MeshBasicMaterial({ map: skyMap, fog: false, color: new THREE.Color().setScalar(0.35 + mood.moon * 0.75) }));
    sky.position.set(0, 0.1, -2.6);
    scene.add(sky);

    // The ruins far below, on both sides of the tower.
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshStandardMaterial({ ...stoneMaps(14, 14), color: "#59627c", roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -DROP;
    scene.add(ground);
    const gltf = new GLTFLoader();
    const stone = new THREE.Color("#8d8f9a");
    const prop = (name: string, x: number, y: number, z: number, scale: number, turn = 0, tilt = 0) => {
      gltf.load(`${A}/props/${name}.glb`, (file) => {
        const root = file.scene;
        root.scale.setScalar(scale);
        root.position.set(x, y, z);
        root.rotation.set(tilt, turn, 0);
        root.traverse((node) => {
          const mesh = node as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = y >= 0;
          mesh.receiveShadow = true;
          const material = mesh.material as THREE.MeshStandardMaterial;
          if (material.color) material.color.multiply(stone);
        });
        scene.add(root);
        dirty = true;
      });
    };
    const below: Array<[string, number, number, number, number, number]> = [
      ["column", -1.05, -0.5, 1.5, 0, 0], ["column_broken", -1.25, 0.05, 1.5, 1, 0], ["column", -0.98, 0.5, 1.3, 2, 0], ["column_broken", -1.5, -0.2, 1.4, 0, 1.45],
      ["column", 1.08, -0.42, 1.5, 0, 0], ["column", 1.3, 0.12, 1.4, 1, 0], ["column_broken", 1.0, 0.55, 1.5, 2, 0], ["column_broken", 1.55, -0.1, 1.4, 4, 1.5],
      ["balustrade", -1.2, 0.3, 1.2, 0.5, 0], ["balustrade", 1.22, -0.2, 1.2, -0.4, 0],
    ];
    for (const [name, x, z, scale, turn, tilt] of below) prop(name, x, -DROP, z, scale, turn, tilt);
    const rubble = new THREE.MeshStandardMaterial({ color: "#565c72", roughness: 0.95, flatShading: true });
    for (let i = 0; i < 46; i += 1) {
      const side = i % 2 === 0 ? -1 : 1;
      const r = 0.05 + ((i * 37) % 11) * 0.012;
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), rubble);
      rock.position.set(side * (0.82 + ((i * 53) % 17) * 0.055), -DROP + r * 0.4, -0.75 + ((i * 29) % 19) * 0.085);
      rock.rotation.set(i * 1.3, i * 2.1, i * 0.7);
      rock.scale.set(1, 0.6, 1.3);
      scene.add(rock);
    }

    // Fires: two braziers on pedestals at the far corners, two small bowls on the side posts.
    const flameCanvas = document.createElement("canvas");
    flameCanvas.width = 64;
    flameCanvas.height = 64;
    const fg = flameCanvas.getContext("2d");
    if (fg) {
      const fade = fg.createRadialGradient(32, 38, 0, 32, 32, 30);
      fade.addColorStop(0, "rgba(255,244,214,1)");
      fade.addColorStop(0.3, "rgba(255,170,70,0.85)");
      fade.addColorStop(0.7, "rgba(210,70,20,0.25)");
      fade.addColorStop(1, "rgba(120,20,0,0)");
      fg.fillStyle = fade;
      fg.fillRect(0, 0, 64, 64);
    }
    const flameMap = new THREE.CanvasTexture(flameCanvas);
    const fires: Array<{ light: THREE.PointLight; flames: THREE.Sprite[]; seed: number; top: number; power: number; size: number }> = [];
    const fire = (x: number, y: number, z: number, power: number, size: number, shadow: boolean) => {
      const light = new THREE.PointLight(mood.fireColor, mood.fire * power, 2.2, 2);
      light.position.set(x, y + 0.05, z);
      light.castShadow = shadow && mood.fire > 0;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.bias = -0.002;
      light.shadow.radius = 4;
      scene.add(light);
      const flames: THREE.Sprite[] = [];
      for (let i = 0; i < 4 && mood.fire > 0; i += 1) {
        const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameMap, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false, opacity: 0.85 }));
        flame.position.set(x, y, z);
        scene.add(flame);
        flames.push(flame);
      }
      fires.push({ light, flames, seed: x * 13.7 + z * 5.1, top: y, power, size });
    };
    for (const side of [-1, 1]) {
      const x = side * (PW / 2 - 0.02);
      const z = -(PD / 2 + 0.1);
      solid(new THREE.BoxGeometry(0.1, 0.06, 0.1), trim, x, 0.03, z);
      prop("brazier", x, 0.06, z, 0.26);
      fire(x, 0.06 + 0.31 * 0.26, z, 0.42, 1, true);
      fire(side * (PW / 2 + 0.03), 0.105, 0.06, 0.1, 0.5, false);
    }

    // Embers drifting up from the far braziers.
    const EMBERS = 44;
    const emberAt = new Float32Array(EMBERS * 3);
    const embers = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(emberAt, 3)), new THREE.PointsMaterial({ map: flameMap, size: 0.012, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false, opacity: 0.9 }));
    embers.visible = mood.fire > 0;
    embers.frustumCulled = false;
    scene.add(embers);
    const placeEmbers = (t: number) => {
      for (let i = 0; i < EMBERS; i += 1) {
        const life = (t * (0.08 + (i % 7) * 0.012) + i * 0.173) % 1;
        const side = i % 2 === 0 ? -1 : 1;
        emberAt[i * 3] = side * (PW / 2 - 0.02) + Math.sin(t * 0.9 + i) * 0.03 + life * 0.14 * Math.sin(i * 1.7);
        emberAt[i * 3 + 1] = 0.15 + life * 0.42;
        emberAt[i * 3 + 2] = -(PD / 2 + 0.1) + life * 0.3 * Math.cos(i * 2.3) + 0.04;
      }
      embers.geometry.attributes.position.needsUpdate = true;
    };
    placeEmbers(0);

    // Cards on the board.
    const slab = cardSlab();
    const edge = new THREE.MeshStandardMaterial({ color: "#d9d4c8", roughness: 0.8 });
    const faces = new Map<string, THREE.Material>();
    const face = (url: string) => {
      let material = faces.get(url);
      if (!material) {
        material = new THREE.MeshPhysicalMaterial({ map: tex(url, true), roughness: 0.6, clearcoat: 0.25, clearcoatRoughness: 0.35 });
        faces.set(url, material);
      }
      return material;
    };
    const lay = (url: string, x: number, z: number, turn: number, level: number) => {
      const card = new THREE.Mesh(slab, [face(url), edge]);
      card.scale.set(S, S, 1);
      card.rotation.set(-Math.PI / 2, 0, turn);
      card.position.set(x, 0.0014 + level * (CT + 0.0003), z);
      card.castShadow = true;
      card.receiveShadow = true;
      scene.add(card);
    };
    let n = 0;
    for (const placed of layout()) {
      const copies = placed.copies ?? 1;
      for (let c = 0; c < copies; c += 1) {
        n += 1;
        lay(placed.card.full, (placed.x - ((copies - 1) * CW * 0.14) / 2 + c * CW * 0.14) * S, placed.z * S + ZOFF - c * 0.005, (placed.tapped ? -Math.PI / 2 : 0) + (((n * 7) % 5) - 2) * 0.01, c);
      }
    }
    const named = (name: string) => (CARDS.find((card) => card.name === name) ?? CARDS[0]).full;
    lay(named("Kaalia of the Vast"), COMMANDER[0], COMMANDER[1], 0.02, 0);
    for (let i = 0; i < 14; i += 1) lay(`${A}/back.jpg`, LIBRARY[0] + (((i * 5) % 3) - 1) * 0.0008, LIBRARY[1] + (((i * 3) % 3) - 1) * 0.0008, (((i * 7) % 5) - 2) * 0.006, i);
    lay(named("Wrath of God"), GRAVE[0], GRAVE[1], 0.05, 0);

    const fit = () => {
      const width = box.clientWidth;
      const height = box.clientHeight;
      if (width === 0 || height === 0) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      const pitch = (53 * Math.PI) / 180;
      const d = 1.47;
      camera.position.set(0, d * Math.sin(pitch), -0.07 + d * Math.cos(pitch));
      camera.lookAt(0, 0, -0.07);
      camera.updateProjectionMatrix();
      dirty = true;
    };
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    fit();

    // Fire flickers, so this scene redraws at a calm 30 frames a second while there is fire, otherwise only on change.
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const live = mood.fire > 0 && !still && !document.hidden;
      if (!live && !dirty) return;
      if (live && now - last < 33) return;
      last = now;
      if (live) {
        const t = now / 1000;
        for (const fire of fires) {
          const f = 0.82 + 0.1 * Math.sin(t * 9.1 + fire.seed) + 0.08 * Math.sin(t * 23.7 + fire.seed * 2.1) + 0.05 * Math.sin(t * 3.3 + fire.seed);
          fire.light.intensity = mood.fire * fire.power * f;
          fire.flames.forEach((flame, i) => {
            const wave = Math.sin(t * (7 + i * 2.3) + fire.seed + i);
            const size = (0.05 - i * 0.008) * (0.9 + 0.18 * wave) * f * fire.size;
            flame.scale.set(size, size * 1.5, 1);
            flame.position.y = fire.top + (0.02 + i * 0.013 + 0.004 * wave) * fire.size;
          });
        }
        placeEmbers(t);
      }
      dirty = false;
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      scene.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
      scene.environment?.dispose();
      renderer.dispose();
      box.removeChild(renderer.domElement);
    };
  }, [mood]);

  return <div ref={host} style={{ position: "absolute", inset: 0 }} />;
}

export function TablePlace() {
  const [mood, setMood] = useState<Mood>(MOODS[0]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const found = MOODS.find((one) => one.key === event.key);
      if (found) setMood(found);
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
      <Stage mood={mood} />

      <div style={{ position: "absolute", left: 0, right: 0, top: "3cqh", textAlign: "center", fontSize: "1.7cqh", ...caps }}>
        <span style={dim}>Turn 7 &nbsp;&nbsp;</span>Your main phase
      </div>

      <div style={{ position: "absolute", left: "2.6cqh", top: "2.6cqh", display: "grid", gap: "0.9cqh", fontSize: "1.5cqh" }}>
        {MOODS.map((one) => (
          <button key={one.key} type="button" onClick={() => setMood(one)} aria-pressed={mood.key === one.key} style={{ textAlign: "left", color: ink, opacity: mood.key === one.key ? 1 : 0.45, ...caps, letterSpacing: "0.14em" }}>
            <span style={{ display: "inline-block", width: "2.4cqh" }}>{one.key}</span>{one.name}
          </button>
        ))}
        <p style={{ ...dim, maxWidth: "30cqh", marginTop: "0.6cqh", lineHeight: 1.4 }}>{mood.note}</p>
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

      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "13cqh", background: "linear-gradient(to top, rgba(3,4,7,0.9) 20%, rgba(3,4,7,0))", pointerEvents: "none" }} />
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "15cqh", display: "flex", alignItems: "flex-end", justifyContent: "center", pointerEvents: "none" }}>
        {hand.map((card, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={card.name} src={card.full} alt={card.name} style={{ height: "22cqh", marginLeft: i === 0 ? 0 : "-4.6cqh", transform: `translateY(${Math.abs(i - mid) * 0.9 + 7}cqh) rotate(${(i - mid) * 3.5}deg)`, borderRadius: "1cqh" }} />
        ))}
      </div>
    </main>
  );
}

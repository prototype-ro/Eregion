"use client";

/*
 * Table lab: a throw-away page for choosing how the game table should look and be framed before anything is built for
 * real. One made-up board, every decision on a control. Nothing here is used by the real table.
 */

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { CARDS, type LabCard } from "./mock";

interface Settings {
  view: "mine" | "other" | "all";
  seats: number;
  pitch: number;
  dist: number;
  fov: number;
  yaw: number;
  lift: number;
  form: "full" | "tile";
  cardScale: number;
  count: number;
  tapped: number;
  stack: boolean;
  arrange: "habit" | "grid";
  gap: number;
  strip: number;
  matW: number;
  matD: number;
  mat: "plain" | "art";
  matColor: "indigo" | "wine" | "forest" | "charcoal" | "sand";
  matVeil: number;
  table: "wood" | "stone" | "felt" | "void";
  tone: "dark" | "mid" | "light";
  bg: "void" | "dusk" | "wine" | "indigo" | "day";
  key: number;
  warmth: number;
  angle: number;
  ambient: number;
  shadows: boolean;
  pt: "card" | "crest" | "chip";
  hud: "glass" | "brass" | "parchment" | "minimal";
  hand: number;
  rail: boolean;
}

const CURRENT: Settings = {
  view: "mine", seats: 4, pitch: 52, dist: 0.95, fov: 38, yaw: 0, lift: 0,
  form: "full", cardScale: 1, count: 14, tapped: 20, stack: true, arrange: "habit", gap: 12, strip: 45,
  matW: 0.61, matD: 0.36, mat: "plain", matColor: "indigo", matVeil: 45,
  table: "void", tone: "dark", bg: "void",
  key: 1.1, warmth: 30, angle: 55, ambient: 1, shadows: false,
  pt: "chip", hud: "glass", hand: 150, rail: true,
};

const PRESETS: Array<[string, Settings]> = [
  ["Current", CURRENT],
  ["Paper, top-down", { ...CURRENT, pitch: 88, dist: 0.8, fov: 30, table: "wood", tone: "dark", bg: "dusk", matColor: "charcoal", warmth: 70, shadows: true, pt: "card", hud: "brass" }],
  ["Tilted board", { ...CURRENT, pitch: 66, dist: 0.9, fov: 34, cardScale: 1.25, matW: 0.8, matD: 0.46, table: "wood", tone: "mid", bg: "wine", matColor: "wine", warmth: 80, key: 1.5, shadows: true, pt: "crest", hud: "brass" }],
  ["Big cards", { ...CURRENT, pitch: 74, dist: 0.7, fov: 32, cardScale: 1.6, matW: 0.95, matD: 0.56, gap: 8, table: "stone", tone: "dark", bg: "indigo", matColor: "indigo", shadows: true, pt: "card", hud: "minimal" }],
  ["Crowded, 80", { ...CURRENT, pitch: 78, dist: 1.0, fov: 34, count: 80, tapped: 35, matW: 0.9, matD: 0.56, strip: 30, table: "felt", tone: "dark", bg: "dusk", shadows: true, pt: "card", hud: "parchment" }],
  ["Cinematic", { ...CURRENT, pitch: 34, dist: 1.1, fov: 44, yaw: 14, table: "wood", tone: "mid", bg: "day", mat: "art", matVeil: 25, warmth: 85, key: 1.8, angle: 28, shadows: true, pt: "crest", hud: "minimal" }],
];

const STORE = "eregion.tableLab.v1";

const MAT: Record<Settings["matColor"], string> = { indigo: "#1b1f4a", wine: "#4a1522", forest: "#143524", charcoal: "#232326", sand: "#b9a888" };
const TABLE: Record<Exclude<Settings["table"], "void">, Record<Settings["tone"], string>> = {
  wood: { dark: "#2e1c10", mid: "#5a3a22", light: "#8c6740" },
  stone: { dark: "#2f3236", mid: "#676b70", light: "#a9aaa6" },
  felt: { dark: "#10301e", mid: "#1d5634", light: "#2f7d4a" },
};
const BG: Record<Settings["bg"], [string, string]> = {
  void: ["#0a0a0b", "#050506"],
  dusk: ["#2a2233", "#15111a"],
  wine: ["#2b0f16", "#16080b"],
  indigo: ["#10143a", "#080a1e"],
  day: ["#b9cbe0", "#6d6a62"],
};

const HUD: Record<Settings["hud"], React.CSSProperties> = {
  glass: { background: "rgba(22,22,26,0.72)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: 14, color: "#eeeeee" },
  brass: { background: "#2a1c12", border: "2px solid #b08a3e", borderRadius: 4, color: "#f1e3c2", boxShadow: "inset 0 1px 0 rgba(255,220,150,0.25), 0 3px 0 #120b06" },
  parchment: { background: "#e9dcc0", border: "1px solid #7a6240", borderRadius: 3, color: "#2a2018", boxShadow: "0 2px 6px rgba(0,0,0,0.4)" },
  minimal: { background: "transparent", border: "none", color: "#ffffff", textShadow: "0 1px 3px rgba(0,0,0,0.9)" },
};

/* ---------- the made-up board ---------- */

interface Group { card: LabCard; tapped: boolean; n: number }

function boardOf(count: number, tappedPct: number, stack: boolean, seed: number): Record<"creature" | "other" | "land", Group[]> {
  const by = (kind: LabCard["kind"]) => CARDS.filter((card) => card.kind === kind);
  const lands = Math.round(count * 0.4);
  const creatures = Math.round(count * 0.36);
  const others = Math.max(0, count - lands - creatures);
  const make = (pool: LabCard[], n: number, spread: number) => {
    const singles: Group[] = [];
    for (let i = 0; i < n; i += 1) {
      const card = pool[Math.floor((i * spread + seed) % pool.length)];
      const tapped = ((i * 37 + seed * 11) % 100) < tappedPct;
      singles.push({ card, tapped, n: 1 });
    }
    if (!stack) return singles;
    const merged = new Map<string, Group>();
    for (const one of singles) {
      const id = `${one.card.name}|${one.tapped}`;
      const have = merged.get(id);
      if (have) have.n += 1;
      else merged.set(id, { ...one });
    }
    return [...merged.values()].sort((a, b) => a.card.name.localeCompare(b.card.name) || Number(a.tapped) - Number(b.tapped));
  };
  return { creature: make(by("creature"), creatures, 1), other: make(by("other"), others, 1), land: make(by("land"), lands, 0.45) };
}

/* ---------- small drawing helpers ---------- */

const textures = new Map<string, THREE.Texture>();
const labels = new Map<string, THREE.Texture>();

function labelTexture(text: string, style: "count" | "crest" | "chip"): THREE.Texture {
  const id = `${style}:${text}`;
  const have = labels.get(id);
  if (have) return have;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const g = canvas.getContext("2d");
  if (g) {
    g.textAlign = "center";
    g.textBaseline = "middle";
    if (style === "crest") {
      g.fillStyle = "#1a1208";
      g.strokeStyle = "#d9b25a";
      g.lineWidth = 8;
      g.beginPath();
      g.moveTo(40, 10); g.lineTo(216, 10); g.lineTo(216, 70); g.lineTo(128, 120); g.lineTo(40, 70); g.closePath();
      g.fill(); g.stroke();
      g.fillStyle = "#f3dfa8";
      g.font = "700 58px Georgia, serif";
      g.fillText(text, 128, 56);
    } else {
      g.fillStyle = style === "count" ? "rgba(10,10,12,0.92)" : "rgba(20,22,28,0.92)";
      g.strokeStyle = style === "count" ? "#e8e2d2" : "#7fb6d8";
      g.lineWidth = 5;
      const r = 50;
      g.beginPath();
      g.moveTo(20 + r, 14); g.lineTo(236 - r, 14); g.arc(236 - r, 64, r, -Math.PI / 2, Math.PI / 2); g.lineTo(20 + r, 114); g.arc(20 + r, 64, r, Math.PI / 2, -Math.PI / 2); g.closePath();
      g.fill(); g.stroke();
      g.fillStyle = "#ffffff";
      g.font = "600 60px ui-monospace, Menlo, monospace";
      g.fillText(text, 128, 68);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  labels.set(id, texture);
  return texture;
}

/* ---------- the scene ---------- */

interface Stage { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; world: THREE.Group; draw: () => void }

function build(stage: Stage, s: Settings) {
  const { scene, camera, world } = stage;
  world.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material as THREE.Material | undefined;
    if (material) material.dispose();
  });
  world.clear();

  const [sky, ground] = BG[s.bg];
  scene.background = new THREE.Color(sky);

  const cw = (s.form === "full" ? 0.063 : 0.075) * s.cardScale;
  const ch = (s.form === "full" ? 0.088 : 0.06) * s.cardScale;
  const gap = s.gap / 1000;
  const seats = s.seats;
  const radius = seats === 2 ? s.matD / 2 + 0.07 : Math.max(s.matW / 2 / Math.tan(Math.PI / seats), 0) + s.matD / 2 + 0.07;
  const reach = Math.hypot(s.matW / 2, radius + s.matD / 2) + 0.12;

  // Light
  world.add(new THREE.HemisphereLight(new THREE.Color(sky).lerp(new THREE.Color("#ffffff"), 0.6), new THREE.Color(ground), s.ambient * 1.6));
  const sun = new THREE.DirectionalLight(new THREE.Color("#cfe0ff").lerp(new THREE.Color("#ffcf8f"), s.warmth / 100), s.key * 2.2);
  const up = (s.angle * Math.PI) / 180;
  sun.position.set(-Math.cos(up) * 3, Math.sin(up) * 3, 1.2);
  world.add(sun);

  // Ground and table
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: ground, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.06;
  world.add(floor);
  if (s.table !== "void") {
    const top = new THREE.Mesh(new THREE.CylinderGeometry(reach, reach * 0.985, 0.05, 96), new THREE.MeshStandardMaterial({ color: TABLE[s.table][s.tone], roughness: s.table === "felt" ? 1 : 0.55 }));
    top.position.y = -0.026;
    world.add(top);
  }

  const cardGeo = new THREE.PlaneGeometry(cw, ch);
  const shadowGeo = new THREE.PlaneGeometry(cw * 1.08, ch * 1.08);
  const shadowMat = new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.32, depthWrite: false });
  const faces = new Map<string, THREE.MeshStandardMaterial>();
  const face = (card: LabCard) => {
    const url = s.form === "full" ? card.full : card.art;
    let material = faces.get(url);
    if (!material) {
      let texture = textures.get(url);
      if (!texture) {
        const loader = new THREE.TextureLoader();
        loader.setCrossOrigin("anonymous");
        texture = loader.load(url, () => stage.draw());
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 8;
        textures.set(url, texture);
      }
      material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.75 });
      faces.set(url, material);
    }
    return material;
  };
  const sprite = (text: string, style: "count" | "crest" | "chip", size: number) => {
    const made = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(text, style), depthTest: false }));
    made.scale.set(size, size / 2, 1);
    made.renderOrder = 5;
    return made;
  };

  for (let k = 0; k < seats; k += 1) {
    const a = (k * 2 * Math.PI) / seats;
    const seat = new THREE.Group();
    seat.position.set(Math.sin(a) * radius, 0, Math.cos(a) * radius);
    seat.rotation.y = a;
    world.add(seat);

    const veil = 1 - s.matVeil / 100;
    const matMaterial = new THREE.MeshStandardMaterial({ color: s.mat === "art" ? new THREE.Color(veil, veil, veil) : new THREE.Color(MAT[s.matColor]), roughness: 0.95 });
    if (s.mat === "art") {
      const art = CARDS.find((card) => card.name === "Kaalia of the Vast") ?? CARDS[0];
      let texture = textures.get(art.art);
      if (!texture) {
        const loader = new THREE.TextureLoader();
        loader.setCrossOrigin("anonymous");
        texture = loader.load(art.art, () => stage.draw());
        texture.colorSpace = THREE.SRGBColorSpace;
        textures.set(art.art, texture);
      }
      matMaterial.map = texture;
    }
    const mat = new THREE.Mesh(new THREE.PlaneGeometry(s.matW, s.matD), matMaterial);
    mat.rotation.x = -Math.PI / 2;
    mat.position.y = 0.001;
    seat.add(mat);

    const board = boardOf(s.count, s.tapped, s.stack, k * 3);
    const rows: Array<[Group[], number]> = s.arrange === "habit"
      ? [[board.creature, -s.matD * 0.29], [board.other, 0], [board.land, s.matD * 0.29]]
      : [[[...board.creature, ...board.other, ...board.land], 0]];
    const usable = s.matW - cw * 0.3;
    let layer = 0;
    for (const [groups, zBase] of rows) {
      if (groups.length === 0) continue;
      const widths = groups.map((group) => (group.tapped ? ch : cw) + (Math.min(group.n, 4) - 1) * cw * 0.12);
      const natural = widths.reduce((sum, w) => sum + w, 0) + gap * (groups.length - 1);
      const minStep = cw * (s.strip / 100);
      const perRow = natural <= usable ? groups.length : Math.max(1, Math.floor((usable - cw) / minStep) + 1);
      const subRows = Math.ceil(groups.length / perRow);
      for (let r = 0; r < subRows; r += 1) {
        const slice = groups.slice(r * perRow, (r + 1) * perRow);
        const sliceWidths = widths.slice(r * perRow, (r + 1) * perRow);
        const sliceNatural = sliceWidths.reduce((sum, w) => sum + w, 0) + gap * (slice.length - 1);
        const fits = sliceNatural <= usable;
        let x = fits ? -sliceNatural / 2 : -usable / 2;
        const step = fits ? 0 : (usable - sliceWidths[sliceWidths.length - 1]) / Math.max(1, slice.length - 1);
        const z = zBase + (r - (subRows - 1) / 2) * ch * (s.arrange === "grid" ? 1.08 : 0.42);
        slice.forEach((group, i) => {
          const w = sliceWidths[i];
          const cx = fits ? x + w / 2 : x + (group.tapped ? ch : cw) / 2;
          const copies = Math.min(group.n, 4);
          for (let c = 0; c < copies; c += 1) {
            layer += 1;
            const y = 0.002 + layer * 0.00012;
            const px = cx - ((copies - 1) * cw * 0.12) / 2 + c * cw * 0.12;
            if (s.shadows) {
              const shade = new THREE.Mesh(shadowGeo, shadowMat);
              shade.rotation.set(-Math.PI / 2, 0, group.tapped ? -Math.PI / 2 : 0);
              shade.position.set(px + cw * 0.04, y - 0.00006, z + ch * 0.05);
              seat.add(shade);
            }
            const mesh = new THREE.Mesh(cardGeo, face(group.card));
            mesh.rotation.set(-Math.PI / 2, 0, group.tapped ? -Math.PI / 2 : 0);
            mesh.position.set(px, y, z);
            seat.add(mesh);
          }
          const halfH = (group.tapped ? cw : ch) / 2;
          if (group.n > 1) {
            const count = sprite(`x${group.n}`, "count", cw * 0.55);
            count.position.set(cx, 0.012, z + halfH);
            seat.add(count);
          }
          if (group.card.pt && s.pt !== "card") {
            const stat = sprite(group.card.pt, s.pt, cw * (s.pt === "crest" ? 0.62 : 0.6));
            stat.position.set(cx + (group.tapped ? ch : cw) * 0.28, 0.012, z + halfH * (group.n > 1 ? 0.35 : 0.85));
            seat.add(stat);
          }
          x += fits ? w + gap : step;
        });
      }
    }
  }

  // Camera
  const pitch = (Math.min(s.pitch, 89.5) * Math.PI) / 180;
  const fovRad = (s.fov * Math.PI) / 180;
  camera.fov = s.fov;
  const aspect = camera.aspect || 1.6;
  if (s.view === "all") {
    const d = (reach * 1.12) / Math.tan(fovRad / 2) / Math.min(1, aspect);
    const p = Math.max(pitch, (60 * Math.PI) / 180);
    camera.position.set(0, d * Math.sin(p), d * Math.cos(p));
    camera.up.set(0, p > 1.5 ? 0 : 1, p > 1.5 ? -1 : 0);
    camera.lookAt(0, 0, 0);
  } else {
    const k = s.view === "mine" ? 0 : Math.min(1, seats - 1);
    const a = (k * 2 * Math.PI) / seats + (s.yaw * Math.PI) / 180;
    const base = (k * 2 * Math.PI) / seats;
    const out = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
    const target = new THREE.Vector3(Math.sin(base), 0, Math.cos(base)).multiplyScalar(radius - s.lift);
    const d = s.dist * (s.matD / 2 / Math.tan(fovRad / 2)) * 1.9;
    camera.position.copy(target).addScaledVector(out, d * Math.cos(pitch)).add(new THREE.Vector3(0, d * Math.sin(pitch), 0));
    if (pitch > 1.5) camera.up.copy(out).multiplyScalar(-1);
    else camera.up.set(0, 1, 0);
    camera.lookAt(target);
  }
  camera.updateProjectionMatrix();
  stage.draw();
}

/* ---------- controls ---------- */

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div>
      <p className="mb-1.5 text-xs text-muted">{label}</p>
      <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {options.map(([key, text]) => (
          <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
            className={`min-h-8 rounded-full border px-3 text-xs transition-colors ${value === key ? "border-ink bg-ink text-bg" : "border-line text-muted hover:text-ink"}`}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function Slide({ label, value, min, max, step = 1, unit = "", onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="grid grid-cols-[92px_1fr_48px] items-center gap-2 text-xs">
      <span className="text-muted">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="accent-[var(--accent-text)]" />
      <span className="text-right font-mono tabular-nums">{value}{unit}</span>
    </label>
  );
}

function Flag({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={value} onClick={() => onChange(!value)} className="flex w-full items-center justify-between gap-3 text-xs">
      <span className="text-muted">{label}</span>
      <span className={`relative h-5 w-9 rounded-full border transition-colors ${value ? "border-accent-text bg-accent" : "border-line bg-surface"}`}>
        <span className={`absolute top-0.5 size-3.5 rounded-full bg-ink transition-all ${value ? "left-[18px]" : "left-0.5"}`} />
      </span>
    </button>
  );
}

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 border-t border-line pt-3">
      <legend className="pr-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">{title}</legend>
      {children}
    </fieldset>
  );
}

/* ---------- the page ---------- */

export function TableLab() {
  const [s, setS] = useState<Settings>(CURRENT);
  const [copied, setCopied] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const latest = useRef(s);
  latest.current = s;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORE);
      if (saved) setS({ ...CURRENT, ...(JSON.parse(saved) as Partial<Settings>) });
    } catch {}
  }, []);

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    box.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1.6, 0.01, 60);
    const world = new THREE.Group();
    scene.add(world);
    let queued = false;
    const made: Stage = {
      renderer, scene, camera, world,
      draw: () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          renderer.render(scene, camera);
        });
      },
    };
    stage.current = made;
    const fit = () => {
      const width = box.clientWidth;
      const height = box.clientHeight;
      if (width === 0 || height === 0) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      build(made, latest.current);
    };
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    fit();
    return () => {
      watch.disconnect();
      renderer.dispose();
      box.removeChild(renderer.domElement);
      stage.current = null;
    };
  }, []);

  useEffect(() => {
    if (stage.current) build(stage.current, s);
  }, [s]);

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setS((cur) => {
      const next = { ...cur, [key]: value };
      try { localStorage.setItem(STORE, JSON.stringify(next)); } catch {}
      return next;
    });
  const preset = (value: Settings) => {
    setS(value);
    try { localStorage.setItem(STORE, JSON.stringify(value)); } catch {}
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(s, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {}
  };

  const hud = HUD[s.hud];
  const hand = CARDS.filter((card) => card.kind === "hand");
  const players = [["Aldis", 34], ["Mirel", 9], ["Thane", 26], ["Orla", 31], ["Bexley", 40], ["Iven", 38], ["Sunniva", 17], ["Kato", 22]].slice(0, s.seats) as Array<[string, number]>;

  return (
    <main className="mx-auto grid w-full max-w-[2000px] gap-4 p-4 lg:grid-cols-[320px_minmax(0,1fr)]">
      <aside className="space-y-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-32px)] lg:overflow-auto lg:pr-2">
        <div>
          <h1 className="text-lg font-semibold">Table lab</h1>
          <p className="mt-1 text-xs text-muted">Made-up board. Move things until it feels right, then copy the settings and paste them in the chat.</p>
        </div>
        <div className="flex flex-wrap gap-1">
          {PRESETS.map(([name, value]) => (
            <button key={name} type="button" onClick={() => preset(value)} className="min-h-8 rounded-full border border-line px-3 text-xs text-muted hover:text-ink">{name}</button>
          ))}
        </div>
        <button type="button" onClick={copy} className="min-h-9 w-full rounded-full bg-accent px-4 text-sm font-semibold text-on-accent">{copied ? "Copied" : "Copy these settings"}</button>

        <Box title="View">
          <Seg label="What is on screen" value={s.view} options={[["mine", "My table"], ["other", "Another player's"], ["all", "All tables"]]} onChange={(v) => set("view", v)} />
          <Slide label="Players" value={s.seats} min={2} max={8} onChange={(v) => set("seats", v)} />
        </Box>
        <Box title="Camera">
          <Slide label="Tilt" value={s.pitch} min={25} max={90} unit="°" onChange={(v) => set("pitch", v)} />
          <Slide label="Distance" value={s.dist} min={0.4} max={2.4} step={0.05} onChange={(v) => set("dist", v)} />
          <Slide label="Lens" value={s.fov} min={18} max={60} unit="°" onChange={(v) => set("fov", v)} />
          <Slide label="Turn" value={s.yaw} min={-35} max={35} unit="°" onChange={(v) => set("yaw", v)} />
          <Slide label="Look further" value={s.lift} min={-0.3} max={0.4} step={0.01} unit="m" onChange={(v) => set("lift", v)} />
        </Box>
        <Box title="Cards on the board">
          <Seg label="Shown as" value={s.form} options={[["full", "Full card"], ["tile", "Art tile"]]} onChange={(v) => set("form", v)} />
          <Slide label="Card size" value={s.cardScale} min={0.6} max={2.2} step={0.05} unit="x" onChange={(v) => set("cardScale", v)} />
          <Slide label="How many" value={s.count} min={4} max={120} onChange={(v) => set("count", v)} />
          <Slide label="Tapped" value={s.tapped} min={0} max={70} unit="%" onChange={(v) => set("tapped", v)} />
          <Flag label="Pile identical cards" value={s.stack} onChange={(v) => set("stack", v)} />
          <Seg label="Arrangement" value={s.arrange} options={[["habit", "Creatures, others, lands"], ["grid", "One open field"]]} onChange={(v) => set("arrange", v)} />
          <Slide label="Space between" value={s.gap} min={2} max={40} unit="mm" onChange={(v) => set("gap", v)} />
          <Slide label="Least visible" value={s.strip} min={15} max={100} unit="%" onChange={(v) => set("strip", v)} />
          <Seg label="Power and toughness" value={s.pt} options={[["card", "On the card only"], ["crest", "Gold crest"], ["chip", "Chip (today)"]]} onChange={(v) => set("pt", v)} />
        </Box>
        <Box title="Playmat">
          <Slide label="Width" value={s.matW} min={0.4} max={1.6} step={0.01} unit="m" onChange={(v) => set("matW", v)} />
          <Slide label="Depth" value={s.matD} min={0.26} max={1} step={0.01} unit="m" onChange={(v) => set("matD", v)} />
          <Seg label="Surface" value={s.mat} options={[["plain", "Plain"], ["art", "Picture"]]} onChange={(v) => set("mat", v)} />
          <Seg label="Colour" value={s.matColor} options={[["indigo", "Indigo"], ["wine", "Wine"], ["forest", "Forest"], ["charcoal", "Charcoal"], ["sand", "Sand"]]} onChange={(v) => set("matColor", v)} />
          <Slide label="Picture veil" value={s.matVeil} min={0} max={85} unit="%" onChange={(v) => set("matVeil", v)} />
        </Box>
        <Box title="Table and room">
          <Seg label="Table" value={s.table} options={[["void", "None (today)"], ["wood", "Wood"], ["stone", "Stone"], ["felt", "Felt"]]} onChange={(v) => set("table", v)} />
          <Seg label="Tone" value={s.tone} options={[["dark", "Dark"], ["mid", "Mid"], ["light", "Light"]]} onChange={(v) => set("tone", v)} />
          <Seg label="Around it" value={s.bg} options={[["void", "Black"], ["dusk", "Dusk"], ["wine", "Wine"], ["indigo", "Indigo"], ["day", "Daylight"]]} onChange={(v) => set("bg", v)} />
        </Box>
        <Box title="Light">
          <Slide label="Sun" value={s.key} min={0} max={3} step={0.05} onChange={(v) => set("key", v)} />
          <Slide label="Warmth" value={s.warmth} min={0} max={100} unit="%" onChange={(v) => set("warmth", v)} />
          <Slide label="Sun height" value={s.angle} min={10} max={85} unit="°" onChange={(v) => set("angle", v)} />
          <Slide label="Fill" value={s.ambient} min={0} max={2} step={0.05} onChange={(v) => set("ambient", v)} />
          <Flag label="Shadow under cards" value={s.shadows} onChange={(v) => set("shadows", v)} />
        </Box>
        <Box title="Interface over the table">
          <Seg label="Panels" value={s.hud} options={[["glass", "Dark glass (today)"], ["brass", "Wood and brass"], ["parchment", "Parchment"], ["minimal", "No panels"]]} onChange={(v) => set("hud", v)} />
          <Slide label="Hand size" value={s.hand} min={70} max={260} unit="px" onChange={(v) => set("hand", v)} />
          <Flag label="Player list" value={s.rail} onChange={(v) => set("rail", v)} />
        </Box>
      </aside>

      <section className="relative h-[calc(100vh-32px)] min-h-[560px] overflow-hidden rounded-2xl border border-line">
        <div ref={host} className="absolute inset-0" />
        {s.rail ? (
          <div className="pointer-events-none absolute left-3 top-3 flex w-44 flex-col gap-2">
            {players.map(([name, life], i) => (
              <div key={name} style={hud} className="flex items-center justify-between px-3 py-2 text-sm">
                <span>{name}{i === 0 ? " (you)" : ""}</span>
                <span className="font-mono text-lg tabular-nums">{life}</span>
              </div>
            ))}
          </div>
        ) : null}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-center" style={{ height: s.hand * 0.86 }}>
          {hand.map((card, i) => {
            const mid = (hand.length - 1) / 2;
            return (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={card.name} src={card.full} alt={card.name} style={{ height: s.hand, marginLeft: i === 0 ? 0 : -s.hand * 0.2, transform: `translateY(${Math.abs(i - mid) * s.hand * 0.035 + s.hand * 0.22}px) rotate(${(i - mid) * 4}deg)`, borderRadius: s.hand * 0.045, boxShadow: "0 6px 18px rgba(0,0,0,0.55)" }} />
            );
          })}
        </div>
        <div style={hud} className="pointer-events-none absolute bottom-3 right-3 w-72 px-4 py-3 text-sm">
          <p className="font-semibold">Your main phase.</p>
          <p className="mt-1 opacity-80">Play a land, cast a spell, or pass.</p>
        </div>
      </section>
    </main>
  );
}

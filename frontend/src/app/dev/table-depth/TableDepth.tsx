"use client";

/*
 * Environment depth study. One painting fills the screen and the view leans a little, with the mouse or by itself.
 * Three ways to show it:
 *   Flat: the painting moves as one picture (roughly what the table does today above the ground).
 *   Depth: each pixel moves by its own distance, read from a depth map made from the painting (Depth Anything V2
 *     Small, run once offline): near things slide against far ones.
 *   Depth + living: as Depth, and the painting moves a little by itself: banners and cloth sway, the sky drifts,
 *     fire and embers flicker.
 * The depth map is relative (1 near, 0 far). The lean is an inverse warp: for each screen pixel, find the painting
 * pixel that would have moved there, by a few rounds of fixed-point search, which keeps edges from tearing much.
 */

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

type Variant = "flat" | "depth" | "living";
type Painting = "across" | "above";

const PAINTINGS: Record<Painting, { plate: string; depth: string; name: string }> = {
  across: { plate: "/dev-lab/table/kaalia2-horizon.jpg", depth: "/dev-lab/table/kaalia2-horizon-depth.png", name: "Across the field" },
  above: { plate: "/dev-lab/table/kaalia2-map.jpg", depth: "/dev-lab/table/kaalia2-map-depth.png", name: "From above" },
};

const STORE = "eregion.dev.table-depth.v1";
interface Settings { painting: Painting; variant: Variant; strength: number; lean: number; auto: boolean; sway: number; drift: number }
const DEFAULTS: Settings = { painting: "across", variant: "depth", strength: 1, lean: 1, auto: true, sway: 1, drift: 1 };

const INK = "#efe9dd";
const caps: React.CSSProperties = { textTransform: "uppercase", letterSpacing: "0.12em" };

export function TableDepth() {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<Settings>(DEFAULTS);
  const [s, setS] = useState<Settings>(DEFAULTS);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORE);
      if (raw) {
        const next = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
        live.current = next;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setS(next);
      }
    } catch { /* no storage: defaults */ }
  }, []);

  const set = (patch: Partial<Settings>) => {
    const next = { ...live.current, ...patch };
    live.current = next;
    setS(next);
    try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* forget */ }
  };

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const renderer = new THREE.WebGLRenderer({ antialias: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    box.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const loader = new THREE.TextureLoader();
    const textures = new Map<string, THREE.Texture>();
    const tex = (url: string, colour: boolean) => {
      let t = textures.get(url);
      if (!t) {
        t = loader.load(url);
        t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.minFilter = THREE.LinearFilter;
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        textures.set(url, t);
      }
      return t;
    };
    const u = {
      uPlate: { value: tex(PAINTINGS.across.plate, true) },
      uDepth: { value: tex(PAINTINGS.across.depth, false) },
      uLean: { value: new THREE.Vector2() },
      uStrength: { value: 1 },
      uMode: { value: 1 },
      uTime: { value: 0 },
      uSway: { value: 1 },
      uDrift: { value: 1 },
      uAspect: { value: new THREE.Vector2(1, 1) },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: "varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `
        uniform sampler2D uPlate; uniform sampler2D uDepth;
        uniform vec2 uLean; uniform float uStrength; uniform float uMode; uniform float uTime;
        uniform float uSway; uniform float uDrift; uniform vec2 uAspect;
        varying vec2 vUv;
        float depthAt(vec2 p) { return texture2D(uDepth, p).r; }
        void main() {
          // Cover the screen with the painting (crop the long side), leaving a margin so the lean never shows an edge.
          vec2 uv = (vUv - 0.5) * uAspect * 0.92 + 0.5;
          vec2 shift = uLean * 0.018 * uStrength;
          vec2 src = uv;
          if (uMode < 0.5) {
            src = uv - shift * 0.55;
          } else {
            // Near (1) moves most, far (0) barely: solve src + shift * d(src) = uv by fixed-point rounds.
            for (int i = 0; i < 6; i += 1) src = uv - shift * depthAt(src);
          }
          vec3 base = texture2D(uPlate, src).rgb;
          if (uMode > 1.5) {
            float d = depthAt(src);
            // Banners and cloth: saturated red that stands clear of the far ground. They sway, more toward their tips.
            float red = clamp((base.r - max(base.g, base.b)) * 3.0 - 0.25, 0.0, 1.0);
            float cloth = red * smoothstep(0.02, 0.2, d) * uSway;
            vec2 wave = vec2(sin(uTime * 2.1 + src.y * 38.0 + src.x * 11.0), sin(uTime * 1.7 + src.x * 29.0)) * vec2(0.0022, 0.0012) * cloth;
            // The sky: the farthest, upper part of the painting drifts slowly sideways and breathes.
            float sky = (1.0 - smoothstep(0.0, 0.05, d)) * smoothstep(0.45, 0.75, 1.0 - src.y) * uDrift;
            vec2 drift = vec2(sin(uTime * 0.11) * 0.004 + uTime * 0.0006, sin(uTime * 0.07 + src.x * 3.0) * 0.0015) * sky;
            drift.x = mod(drift.x + 0.5, 1.0) - 0.5;
            vec2 moved = src + wave - drift;
            base = texture2D(uPlate, moved).rgb;
            // Fire: bright warm pixels flicker.
            float hot = clamp((base.r - base.b) * 1.8 - 0.5, 0.0, 1.0) * smoothstep(0.55, 0.85, dot(base, vec3(0.33)));
            float flick = 0.86 + 0.14 * sin(uTime * 13.0 + src.x * 90.0) * sin(uTime * 7.3 + src.y * 70.0);
            base *= mix(1.0, flick * 1.08, hot);
          }
          gl_FragColor = vec4(base, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));

    const mouse = new THREE.Vector2();
    const lean = new THREE.Vector2();
    const onMove = (e: PointerEvent) => mouse.set((e.clientX / window.innerWidth) * 2 - 1, -((e.clientY / window.innerHeight) * 2 - 1));
    window.addEventListener("pointermove", onMove);
    const resize = () => {
      const w = box.clientWidth, h = box.clientHeight;
      renderer.setSize(w, h);
      const screen = w / h, painting = 1456 / 816;
      u.uAspect.value.set(screen > painting ? 1 : screen / painting, screen > painting ? painting / screen : 1);
    };
    resize();
    window.addEventListener("resize", resize);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const clock = new THREE.Clock();
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const now = live.current;
      const t = clock.getElapsedTime();
      const p = PAINTINGS[now.painting];
      u.uPlate.value = tex(p.plate, true);
      u.uDepth.value = tex(p.depth, false);
      u.uMode.value = now.variant === "flat" ? 0 : now.variant === "depth" ? 1 : 2;
      u.uStrength.value = now.strength;
      u.uSway.value = now.sway;
      u.uDrift.value = now.drift;
      u.uTime.value = reduce ? 0 : t;
      const target = now.auto ? new THREE.Vector2(Math.sin(t * 0.45), Math.sin(t * 0.31) * 0.6) : mouse;
      lean.lerp(target.clone().multiplyScalar(reduce ? 0 : now.lean), 0.06);
      u.uLean.value.copy(lean);
      renderer.render(scene, camera);
    };
    frame();
    (window as unknown as { __depth?: unknown }).__depth = {
      set: (patch: Partial<Settings>) => { live.current = { ...live.current, ...patch }; },
      lean: (x: number, y: number) => { lean.set(x, y); u.uLean.value.set(x, y); renderer.render(scene, camera); },
      time: (t: number) => { u.uTime.value = t; renderer.render(scene, camera); },
    };
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("resize", resize);
      material.dispose();
      textures.forEach((t) => t.dispose());
      renderer.dispose();
      renderer.domElement.remove();
      delete (window as unknown as { __depth?: unknown }).__depth;
    };
  }, []);

  const Choice = <T extends string>({ value, options, onPick }: { value: T; options: Array<[T, string]>; onPick: (v: T) => void }) => (
    <div style={{ display: "flex", gap: 14, margin: "6px 0" }}>
      {options.map(([key, label]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onPick(key)}
          style={{ color: INK, opacity: value === key ? 1 : 0.5, borderBottom: value === key ? `1px solid ${INK}` : "1px solid transparent", paddingBottom: 2, fontSize: 12 }}>
          {label}
        </button>
      ))}
    </div>
  );
  const Slide = ({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) => (
    <label style={{ display: "grid", gridTemplateColumns: "70px 1fr 34px", gap: 8, alignItems: "center", fontSize: 11, margin: "6px 0" }}>
      <span style={{ opacity: 0.6 }}>{label}</span>
      <input type="range" min={min} max={max} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{value.toFixed(2)}</span>
    </label>
  );

  return (
    <div style={{ position: "fixed", inset: 0, background: "#000", color: INK }}>
      <div ref={host} style={{ position: "absolute", inset: 0 }} />
      <aside style={{ position: "absolute", left: 0, top: 0, width: 260, padding: "12px 14px", background: "rgba(4,5,6,0.88)", fontSize: 12 }}>
        <h1 style={{ ...caps, fontSize: 12, fontWeight: 600, marginBottom: 8 }}>Environment depth</h1>
        <Choice value={s.painting} options={[["across", "Across the field"], ["above", "From above"]]} onPick={(painting) => set({ painting })} />
        <Choice value={s.variant} options={[["flat", "Flat"], ["depth", "Depth"], ["living", "Depth + living"]]} onPick={(variant) => set({ variant })} />
        <Choice value={s.auto ? "auto" : "mouse"} options={[["auto", "Sway by itself"], ["mouse", "Follow mouse"]]} onPick={(v) => set({ auto: v === "auto" })} />
        <Slide label="Lean" value={s.lean} min={0} max={2} onChange={(lean) => set({ lean })} />
        <Slide label="Depth" value={s.strength} min={0} max={3} onChange={(strength) => set({ strength })} />
        {s.variant === "living" && (
          <>
            <Slide label="Cloth" value={s.sway} min={0} max={2} onChange={(sway) => set({ sway })} />
            <Slide label="Sky" value={s.drift} min={0} max={2} onChange={(drift) => set({ drift })} />
          </>
        )}
        <button type="button" style={{ marginTop: 8, fontSize: 11, opacity: 0.8, color: INK }}
          onClick={() => { try { void navigator.clipboard.writeText(JSON.stringify(live.current, null, 2)); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch { /* no clipboard */ } }}>
          {copied ? "Copied" : "Copy settings"}
        </button>
        <p style={{ fontSize: 10.5, opacity: 0.55, marginTop: 10, lineHeight: 1.45 }}>The lean is exaggerated here to judge it; in the game it follows the camera&apos;s small lean.</p>
      </aside>
    </div>
  );
}

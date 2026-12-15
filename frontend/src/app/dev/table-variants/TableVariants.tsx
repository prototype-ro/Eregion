"use client";

/*
 * Table variants: the same made-up board in four levels of dress, side by side, so the owner can point at how much
 * decoration is right. A throw-away comparison; nothing here is used by the real table.
 */

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { CARDS, type LabCard } from "../table-lab/mock";

const A = "/dev-lab/table";
const BOARD_W = 0.86;
const BOARD_D = BOARD_W * (816 / 1456);
const CW = 0.063;
const CH = 0.088;

interface Look {
  key: string;
  name: string;
  note: string;
  board: "painting" | "drawn" | "bare";
  backdrop: "none" | "faint";
  ground: string;
  ui: "quiet" | "edge" | "print";
  ink: string;
  accent: string;
  shadow: number;
}

const LOOKS: Look[] = [
  { key: "a", name: "A. Bare", note: "No board art at all. Dark ground, cards and plain type only.", board: "bare", backdrop: "none", ground: "radial-gradient(90% 80% at 50% 45%, #1b1d22 0%, #0c0d10 70%, #060608 100%)", ui: "quiet", ink: "#e9e6df", accent: "#e9e6df", shadow: 0.55 },
  { key: "b", name: "B. Drawn board", note: "A designed board made of thin lines, no painting, no ornament.", board: "drawn", backdrop: "none", ground: "linear-gradient(#0b0f1a, #070910)", ui: "edge", ink: "#dfe5f2", accent: "#c9a45a", shadow: 0.6 },
  { key: "c", name: "C. Painted board, nothing else", note: "Your marble board alone. No frame, no backdrop, no gold pieces.", board: "painting", backdrop: "none", ground: "radial-gradient(90% 80% at 50% 45%, #10131c 0%, #07080c 75%)", ui: "quiet", ink: "#ece7da", accent: "#d8b56a", shadow: 0.8 },
  { key: "d", name: "D. Painted board, faint world", note: "Marble board with the backdrop far back, dark and out of focus.", board: "painting", backdrop: "faint", ground: "#07080c", ui: "print", ink: "#f0eadb", accent: "#d8b56a", shadow: 0.8 },
];

interface Placed { card: LabCard; x: number; z: number; tapped?: boolean; copies?: number }

function layout(): Placed[] {
  const pick = (name: string) => CARDS.find((card) => card.name === name) ?? CARDS[0];
  const row = (names: Array<[string, boolean?, number?]>, z: number, gap: number): Placed[] => {
    const widths = names.map(([, tapped, copies]) => (tapped ? CH : CW) + ((copies ?? 1) - 1) * CW * 0.14);
    const total = widths.reduce((sum, w) => sum + w, 0) + gap * (names.length - 1);
    let x = -total / 2 - 0.03;
    return names.map(([name, tapped, copies], i) => {
      const placed = { card: pick(name), x: x + widths[i] / 2, z, tapped, copies };
      x += widths[i] + gap;
      return placed;
    });
  };
  return [
    ...row([["Serra Angel"], ["Baneslayer Angel", true], ["Shivan Dragon"], ["Solemn Simulacrum"], ["Wind Drake", true], ["Llanowar Elves"]], -0.135, 0.016),
    ...row([["Sol Ring", true], ["Arcane Signet"], ["Rhystic Study"], ["Smothering Tithe"], ["Lightning Greaves"]], -0.022, 0.018),
    ...row([["Plains", false, 3], ["Mountain", true, 2], ["Swamp", false, 2], ["Command Tower"], ["Island", true], ["Forest"]], 0.098, 0.014),
  ];
}

function softShadow(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 176;
  const g = canvas.getContext("2d");
  if (g) {
    g.filter = "blur(11px)";
    g.fillStyle = "rgba(0,0,0,0.9)";
    g.fillRect(22, 22, 84, 132);
  }
  return new THREE.CanvasTexture(canvas);
}

/** The board of look B: zones marked by hairlines, like a printed game board. */
function drawnBoard(accent: string): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1148;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "#111827";
    g.fillRect(0, 0, 2048, 1148);
    const shade = g.createRadialGradient(1024, 574, 100, 1024, 574, 1200);
    shade.addColorStop(0, "rgba(40,52,84,0.55)");
    shade.addColorStop(1, "rgba(0,0,0,0.35)");
    g.fillStyle = shade;
    g.fillRect(0, 0, 2048, 1148);
    g.strokeStyle = "rgba(223,229,242,0.22)";
    g.lineWidth = 2;
    g.strokeRect(36, 36, 1976, 1076);
    g.beginPath();
    for (const y of [418, 712]) { g.moveTo(250, y); g.lineTo(1700, y); }
    for (const x of [250, 1700]) { g.moveTo(x, 36); g.lineTo(x, 1112); }
    g.stroke();
    g.strokeStyle = accent;
    g.globalAlpha = 0.5;
    g.lineWidth = 3;
    g.strokeRect(76, 110, 136, 190);
    g.globalAlpha = 1;
    g.fillStyle = "rgba(223,229,242,0.34)";
    g.font = "500 22px ui-sans-serif, system-ui, sans-serif";
    const label = (text: string, x: number, y: number) => g.fillText(text.split("").join(" "), x, y);
    label("COMMAND", 76, 92);
    label("CREATURES", 274, 78);
    label("OTHER", 274, 452);
    label("LANDS", 274, 746);
    label("LIBRARY", 1730, 92);
    label("GRAVEYARD", 1730, 512);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function roundedCard(w: number, h: number): THREE.ShapeGeometry {
  const r = w * 0.048;
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2 + r, -h / 2);
  shape.lineTo(w / 2 - r, -h / 2);
  shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  shape.lineTo(w / 2, h / 2 - r);
  shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  shape.lineTo(-w / 2 + r, h / 2);
  shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  shape.lineTo(-w / 2, -h / 2 + r);
  shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  const geometry = new THREE.ShapeGeometry(shape, 6);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) / w + 0.5, uv.getY(i) / h + 0.5);
  return geometry;
}

function Stage({ look }: { look: Look }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.domElement.style.display = "block";
    box.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.01, 20);
    let queued = false;
    const draw = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        renderer.render(scene, camera);
      });
    };
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    const tex = (url: string) => {
      const texture = loader.load(url, draw);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
      return texture;
    };
    const flat = (mesh: THREE.Mesh, x: number, y: number, z: number, turn = 0) => {
      mesh.rotation.set(-Math.PI / 2, 0, turn);
      mesh.position.set(x, y, z);
      scene.add(mesh);
      return mesh;
    };

    if (look.board !== "bare") {
      const map = look.board === "painting" ? tex(`${A}/board.jpg`) : drawnBoard(look.accent);
      map.anisotropy = renderer.capabilities.getMaxAnisotropy();
      flat(new THREE.Mesh(new THREE.PlaneGeometry(BOARD_W, BOARD_D), new THREE.MeshBasicMaterial({ map, color: look.board === "painting" ? "#c9c9c9" : "#ffffff" })), 0, 0, 0);
    }

    const cardGeo = roundedCard(CW, CH);
    const shadowGeo = new THREE.PlaneGeometry(CW * 1.5, CH * 1.5);
    const shadowMat = new THREE.MeshBasicMaterial({ map: softShadow(), transparent: true, opacity: look.shadow, depthWrite: false });
    const maps = new Map<string, THREE.Texture>();
    let layer = 0;
    const lay = (url: string, x: number, z: number, turn: number) => {
      layer += 1;
      const y = 0.002 + layer * 0.0001;
      let map = maps.get(url);
      if (!map) {
        map = tex(url);
        maps.set(url, map);
      }
      flat(new THREE.Mesh(shadowGeo, shadowMat), x + 0.005, y - 0.00005, z + 0.007, turn).renderOrder = 2;
      flat(new THREE.Mesh(cardGeo, new THREE.MeshBasicMaterial({ map })), x, y, z, turn).renderOrder = 3;
    };
    for (const placed of layout()) {
      const copies = placed.copies ?? 1;
      for (let c = 0; c < copies; c += 1) lay(placed.card.full, placed.x - ((copies - 1) * CW * 0.14) / 2 + c * CW * 0.14, placed.z - c * 0.004, placed.tapped ? -Math.PI / 2 : 0);
    }
    for (let i = 0; i < 6; i += 1) lay(`${A}/back.jpg`, 0.365 + i * 0.0006, -0.09 - i * 0.0008, 0);
    lay((CARDS.find((card) => card.name === "Wrath of God") ?? CARDS[0]).full, 0.365, 0.05, 0);
    lay((CARDS.find((card) => card.name === "Kaalia of the Vast") ?? CARDS[0]).full, -0.372, -0.1, 0);

    const fit = () => {
      const width = box.clientWidth;
      const height = box.clientHeight;
      if (width === 0 || height === 0) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      const pitch = (60 * Math.PI) / 180;
      const d = 1.08;
      camera.position.set(0, d * Math.sin(pitch), 0.04 + d * Math.cos(pitch));
      camera.lookAt(0, 0, 0.04);
      camera.updateProjectionMatrix();
      draw();
    };
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    fit();
    return () => {
      watch.disconnect();
      renderer.dispose();
      box.removeChild(renderer.domElement);
    };
  }, [look]);

  const hand = CARDS.filter((card) => card.kind === "hand");
  const mid = (hand.length - 1) / 2;
  const rivals: Array<[string, number]> = [["Mirel", 9], ["Thane", 26], ["Orla", 31]];
  const sans = "var(--font-sans, ui-sans-serif), system-ui, sans-serif";
  const serif = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
  const face = look.ui === "print" ? serif : sans;
  const dim = { color: look.ink, opacity: 0.55 } as const;

  return (
    <div style={{ position: "absolute", inset: 0, containerType: "size", background: look.ground, overflow: "hidden", fontFamily: face, color: look.ink }}>
      {look.backdrop === "faint" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`${A}/backdrop.jpg`} alt="" style={{ position: "absolute", left: "-6%", top: "-22%", width: "112%", opacity: 0.3, filter: "blur(1.2cqh) saturate(0.55)" }} />
      ) : null}
      <div ref={host} style={{ position: "absolute", inset: 0 }} />
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none", background: "radial-gradient(80% 75% at 50% 46%, rgba(0,0,0,0) 60%, rgba(0,0,0,0.55) 100%)" }} />

      {/* Turn and phase */}
      <div style={{ position: "absolute", left: 0, right: 0, top: "3.2cqh", textAlign: "center", fontSize: "1.9cqh", letterSpacing: look.ui === "print" ? "0.04em" : "0.22em", textTransform: look.ui === "print" ? "none" : "uppercase" }}>
        <span style={dim}>{look.ui === "print" ? "Turn 7, " : "Turn 7    "}</span>
        <span>{look.ui === "print" ? "your main phase" : "Your main phase"}</span>
        {look.ui === "edge" ? <div style={{ margin: "1cqh auto 0", width: "5cqh", height: 2, background: look.accent }} /> : null}
      </div>

      {/* Rivals */}
      <div style={{ position: "absolute", right: "3cqh", top: "9cqh", display: "grid", gap: "2.2cqh", textAlign: "right" }}>
        {rivals.map(([name, life]) => (
          <div key={name} style={look.ui === "edge" ? { borderRight: `2px solid ${look.ink}33`, paddingRight: "1.4cqh" } : undefined}>
            <div style={{ fontSize: "4.4cqh", lineHeight: 1, fontVariantNumeric: "tabular-nums", fontWeight: look.ui === "print" ? 400 : 300 }}>{life}</div>
            <div style={{ ...dim, fontSize: "1.6cqh", marginTop: "0.4cqh", letterSpacing: look.ui === "print" ? "0.02em" : "0.14em", textTransform: look.ui === "print" ? "none" : "uppercase" }}>{name}</div>
          </div>
        ))}
      </div>

      {/* You */}
      <div style={{ position: "absolute", left: "3cqh", bottom: "3.4cqh", ...(look.ui === "edge" ? { borderLeft: `2px solid ${look.accent}`, paddingLeft: "1.6cqh" } : {}) }}>
        <div style={{ fontSize: "9cqh", lineHeight: 0.9, fontVariantNumeric: "tabular-nums", fontWeight: look.ui === "print" ? 400 : 200, color: look.ui === "quiet" ? look.ink : look.accent }}>34</div>
        <div style={{ ...dim, fontSize: "1.7cqh", marginTop: "0.8cqh", letterSpacing: look.ui === "print" ? "0.02em" : "0.14em", textTransform: look.ui === "print" ? "none" : "uppercase" }}>Aldis &nbsp;·&nbsp; library 62</div>
      </div>

      {/* Pass */}
      <div style={{ position: "absolute", right: "3cqh", bottom: "3.6cqh", fontSize: "2.1cqh", letterSpacing: look.ui === "print" ? "0.03em" : "0.2em", textTransform: look.ui === "print" ? "none" : "uppercase", paddingBottom: "0.7cqh", borderBottom: `${look.ui === "quiet" ? 1 : 2}px solid ${look.ui === "quiet" ? look.ink : look.accent}` }}>
        {look.ui === "print" ? "Pass the turn" : "Pass"} <span style={dim}>&nbsp;space</span>
      </div>

      {/* Hand */}
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "16cqh", display: "flex", alignItems: "flex-end", justifyContent: "center", pointerEvents: "none" }}>
        {hand.map((card, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={card.name} src={card.full} alt={card.name} style={{ height: "22cqh", marginLeft: i === 0 ? 0 : "-4.6cqh", transform: `translateY(${Math.abs(i - mid) * 0.9 + 7}cqh) rotate(${(i - mid) * 3.5}deg)`, borderRadius: "1cqh", boxShadow: "0 1cqh 2.4cqh rgba(0,0,0,0.65)" }} />
        ))}
      </div>
    </div>
  );
}

export function TableVariants() {
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
      const found = LOOKS.find((look) => look.key === event.key.toLowerCase());
      if (found) setOpen((cur) => (cur === found.key ? null : found.key));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const shown = open ? LOOKS.filter((look) => look.key === open) : LOOKS;

  return (
    <main className="mx-auto w-full max-w-[2200px] p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-semibold">Table variants</h1>
        <p className="text-xs text-muted">Same board, four levels of dress. Click one (or press A, B, C, D) to see it large; Esc to return.</p>
      </div>
      <div className={open ? "grid gap-4" : "grid gap-4 lg:grid-cols-2"}>
        {shown.map((look) => (
          <section key={look.key}>
            <button type="button" onClick={() => setOpen(open ? null : look.key)} className="relative block w-full overflow-hidden rounded-lg border border-line" style={{ aspectRatio: "16 / 9" }} aria-label={look.name}>
              <Stage look={look} />
            </button>
            <p className="mt-2 text-sm"><span className="font-semibold">{look.name}</span> <span className="text-muted">{look.note}</span></p>
          </section>
        ))}
      </div>
    </main>
  );
}

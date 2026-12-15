"use client";

/*
 * Table proof: one screen that puts the owner's painted layers (board, frame, card back, interface pieces) under real
 * cards, to judge how close a browser gets to the approved mockups in docs/play/visual-target. Not the real table.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { CARDS, type LabCard } from "../table-lab/mock";

const A = "/dev-lab/table";
const BOARD_W = 0.86;
const BOARD_D = BOARD_W * (816 / 1456);
// The opening of the frame painting, as a share of the picture (measured from its cut-out).
const OPEN = { x0: 139 / 1456, x1: 1315 / 1456, y0: 121 / 816, y1: 695 / 816 };
const CW = 0.063;
const CH = 0.088;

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

/** A card face with rounded corners, so the square picture does not show its black corners on the board. */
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

const serif = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
const gold = "#ead9a8";

function Piece({ src, style, children }: { src: string; style: React.CSSProperties; children?: React.ReactNode }) {
  return (
    <div style={{ position: "absolute", backgroundImage: `url(${A}/${src}.png)`, backgroundSize: "100% 100%", backgroundRepeat: "no-repeat", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: serif, color: gold, textShadow: "0 1px 2px #000", ...style }}>
      {children}
    </div>
  );
}

export function TableProof() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.domElement.style.display = "block";
    box.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 1.6, 0.01, 20);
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

    // The painted board, and the painted frame laid over its edge.
    flat(new THREE.Mesh(new THREE.PlaneGeometry(BOARD_W * 1.02, BOARD_D * 1.02), new THREE.MeshBasicMaterial({ map: tex(`${A}/board.jpg`) })), 0, 0, 0);
    const frameW = BOARD_W / (OPEN.x1 - OPEN.x0);
    const frameD = BOARD_D / (OPEN.y1 - OPEN.y0);
    const frame = new THREE.Mesh(new THREE.PlaneGeometry(frameW, frameD), new THREE.MeshBasicMaterial({ map: tex(`${A}/frame.png`), transparent: true, depthWrite: false }));
    flat(frame, ((OPEN.x0 + OPEN.x1) / 2 - 0.5) * -frameW, 0.0006, ((OPEN.y0 + OPEN.y1) / 2 - 0.5) * -frameD);
    frame.renderOrder = 1;

    // Warm light pooled on the board from the upper left, like the braziers in the mockup.
    const glowCanvas = document.createElement("canvas");
    glowCanvas.width = 256;
    glowCanvas.height = 256;
    const gg = glowCanvas.getContext("2d");
    if (gg) {
      const fade = gg.createRadialGradient(128, 128, 0, 128, 128, 128);
      fade.addColorStop(0, "rgba(255,170,90,0.42)");
      fade.addColorStop(1, "rgba(255,170,90,0)");
      gg.fillStyle = fade;
      gg.fillRect(0, 0, 256, 256);
    }
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.5), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(glowCanvas), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    flat(glow, -0.3, 0.0004, -0.16);

    const cardGeo = roundedCard(CW, CH);
    const shadowGeo = new THREE.PlaneGeometry(CW * 1.5, CH * 1.5);
    const shadowMat = new THREE.MeshBasicMaterial({ map: softShadow(), transparent: true, opacity: 0.8, depthWrite: false });
    const maps = new Map<string, THREE.Texture>();
    const warm = new THREE.Color("#fff1dc");
    const cool = new THREE.Color("#c3c9e2");
    // Each card is tinted by where it lies: warm near the light at the upper left, cooler and dimmer away from it.
    const face = (url: string, x: number, z: number) => {
      let map = maps.get(url);
      if (!map) {
        map = tex(url);
        maps.set(url, map);
      }
      const far = Math.min(1, Math.hypot(x + 0.34, z + 0.2) / 0.85);
      return new THREE.MeshBasicMaterial({ map, color: warm.clone().lerp(cool, far).multiplyScalar(1 - far * 0.16) });
    };
    let layer = 0;
    const lay = (url: string, x: number, z: number, turn: number, lift = 0) => {
      layer += 1;
      const y = 0.002 + layer * 0.0001 + lift;
      const shade = flat(new THREE.Mesh(shadowGeo, shadowMat), x + 0.006, y - 0.00005, z + 0.008, turn);
      shade.renderOrder = 2;
      const card = flat(new THREE.Mesh(cardGeo, face(url, x, z)), x, y, z, turn);
      card.renderOrder = 3;
    };
    for (const placed of layout()) {
      const copies = placed.copies ?? 1;
      for (let c = 0; c < copies; c += 1) {
        lay(placed.card.full, placed.x - ((copies - 1) * CW * 0.14) / 2 + c * CW * 0.14, placed.z - c * 0.004, placed.tapped ? -Math.PI / 2 : (((layer * 7) % 5) - 2) * 0.006);
      }
    }
    // Library and graveyard at the right edge, command zone at the left.
    for (let i = 0; i < 7; i += 1) lay(`${A}/back.jpg`, 0.365 + i * 0.0006, -0.09 - i * 0.0008, 0.01 * (i % 3) - 0.01);
    lay((CARDS.find((card) => card.name === "Wrath of God") ?? CARDS[0]).full, 0.365, 0.05, 0.05);
    lay((CARDS.find((card) => card.name === "Kaalia of the Vast") ?? CARDS[0]).full, -0.372, -0.1, -0.03);

    const fit = () => {
      const width = box.clientWidth;
      const height = box.clientHeight;
      if (width === 0 || height === 0) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      const pitch = (57 * Math.PI) / 180;
      const d = 1.24 * Math.max(1, 1.75 / camera.aspect);
      camera.position.set(0, d * Math.sin(pitch), 0.035 + d * Math.cos(pitch));
      camera.lookAt(0, 0, 0.035);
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
  }, []);

  const hand = CARDS.filter((card) => card.kind === "hand");
  const mid = (hand.length - 1) / 2;
  const rivals: Array<[string, number]> = [["Mirel", 9], ["Thane", 26], ["Orla", 31]];

  return (
    <main style={{ position: "fixed", inset: 0, overflow: "hidden", background: "radial-gradient(120% 90% at 50% 0%, #5a2a1c 0%, #2a1730 22%, #0e1026 52%, #05060d 100%)" }}>
      <div ref={host} style={{ position: "absolute", inset: 0 }} />
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none", background: "radial-gradient(75% 70% at 50% 48%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.72) 100%)" }} />

      <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
        <Piece src="corner-tl" style={{ left: 0, top: 0, width: 190, height: 190 }} />
        <Piece src="corner-tr" style={{ right: 0, top: 0, width: 190, height: 190 }} />
        <Piece src="corner-bl" style={{ left: 0, bottom: 0, width: 190, height: 190 }} />
        <Piece src="corner-br" style={{ right: 0, bottom: 0, width: 190, height: 190 }} />

        <Piece src="bar" style={{ left: "50%", top: 10, width: 420, height: 72, marginLeft: -210, fontSize: 17, letterSpacing: "0.14em" }}>
          TURN 7 &nbsp;·&nbsp; YOUR MAIN PHASE
        </Piece>

        {rivals.map(([name, life], i) => (
          <div key={name} style={{ position: "absolute", right: 34, top: 96 + i * 92, display: "flex", alignItems: "center", gap: 10, fontFamily: serif, color: gold, textShadow: "0 1px 3px #000" }}>
            <span style={{ fontSize: 16, letterSpacing: "0.06em" }}>{name}</span>
            <Piece src="medal2" style={{ position: "relative", width: 74, height: 74, fontSize: 26 }}>{life}</Piece>
          </div>
        ))}

        <Piece src="medal" style={{ left: 30, bottom: 30, width: 132, height: 132, fontSize: 48 }}>34</Piece>
        <div style={{ position: "absolute", left: 172, bottom: 76, fontFamily: serif, color: gold, fontSize: 18, letterSpacing: "0.08em", textShadow: "0 1px 3px #000" }}>Aldis</div>

        <Piece src="shield" style={{ right: 44, bottom: 150, width: 84, height: 122, fontSize: 30, paddingTop: 6 }}>62</Piece>
        <Piece src="bar" style={{ right: 150, bottom: 22, width: 300, height: 62, fontSize: 16, letterSpacing: "0.16em" }}>PASS</Piece>
      </div>

      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 150, display: "flex", alignItems: "flex-end", justifyContent: "center", pointerEvents: "none" }}>
        {hand.map((card, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={card.name} src={card.full} alt={card.name} style={{ height: 200, marginLeft: i === 0 ? 0 : -44, transform: `translateY(${Math.abs(i - mid) * 8 + 62}px) rotate(${(i - mid) * 3.5}deg)`, borderRadius: 9, boxShadow: "0 10px 24px rgba(0,0,0,0.7)" }} />
        ))}
      </div>
    </main>
  );
}

"use client";

/*
 * World lab: a freshly made painting tried as a Play table world, on this device only. The table is the real one
 * (components/play/table) on the practice engine; the painting reaches it as a world that is not in WORLDS. The
 * panel lays the three guides the camera is solved from, sets the light and the colours, and gives the literal for
 * lib/play/worlds.ts.
 */

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createMockAdapter } from "@/lib/play/mockAdapter";
import type { Answer } from "@/lib/play/protocol";
import { withMockSocial } from "@/lib/play/social/mockSocial";
import { fieldCorners, GUESS, labWorld, plateFromGuides, sampleLight, worldKey, worldLiteral, type Guides, type LabLight } from "@/lib/play/worldLab";
import { PLATE_H, PLATE_W, type TableSettings, type ViewKey } from "@/lib/play/worlds";
import { field, std } from "@/lib/ui";
import { DEFAULTS, dropFile, loadLab, readFile, SLOTS, storeLab, writeFile, type LabSettings, type Slot } from "./store";
import "./world-lab.css";

const Table = dynamic(() => import("@/components/play/table/Table"), { ssr: false });

const VIEW_NAMES: Record<ViewKey, string> = { above: "Above", across: "Across" };
const SLOT_NAMES: Record<Slot, string> = { above: "Above painting", across: "Across painting", sleeve: "Sleeve (card backs)" };
/** How many extra permanents each seat gets on a crowded board. */
const CROWD = 14;

/** A value that follows another a moment later, so dragging a guide does not rebuild the table on every pixel. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** First colours and light direction from a picture. */
async function sampleUrl(url: string): Promise<LabLight> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 54;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("no canvas");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return sampleLight(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

type Handle = "far" | "near" | "left" | "right" | "centre" | "fire" | "wall";

/** The painting with its guides on it: drag a line or a dot. */
function GuidePlate({ url, guides, onChange }: { url: string; guides: Guides; onChange: (patch: Partial<Guides>) => void }) {
  const box = useRef<SVGSVGElement>(null);
  const held = useRef<Handle | null>(null);
  const plate = useMemo(() => plateFromGuides(guides, "above", ""), [guides]);
  const corners = useMemo(() => fieldCorners(plate), [plate]);
  const move = (event: React.PointerEvent) => {
    const handle = held.current;
    const rect = box.current?.getBoundingClientRect();
    if (!handle || !rect) return;
    const x = Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * PLATE_W);
    const y = Math.round(Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) * PLATE_H);
    if (handle === "far") onChange({ farY: Math.min(y, guides.nearY - 8) });
    else if (handle === "near") onChange({ nearY: Math.max(y, guides.farY + 8) });
    else if (handle === "left" || handle === "right") onChange({ nearW: Math.max(120, Math.abs(x - guides.centreX) * 2) });
    else if (handle === "centre") onChange({ centreX: x });
    else if (handle === "fire") onChange({ fire: [x, y] });
    else onChange({ wall: y });
  };
  const grab = (handle: Handle) => ({
    onPointerDown: (event: React.PointerEvent) => {
      held.current = handle;
      box.current?.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
  });
  const left = guides.centreX - guides.nearW / 2;
  const right = guides.centreX + guides.nearW / 2;
  return (
    <div className="wl-plate">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="" draggable={false} />
      <svg ref={box} viewBox={`0 0 ${PLATE_W} ${PLATE_H}`} preserveAspectRatio="none" onPointerMove={move} onPointerUp={() => (held.current = null)} onPointerCancel={() => (held.current = null)}>
        <polygon className="wl-field" points={corners.map((corner) => corner.join(",")).join(" ")} />
        {guides.wall !== null && (
          <g className="wl-guide wl-guide-wall" {...grab("wall")}>
            <line x1={0} x2={PLATE_W} y1={guides.wall} y2={guides.wall} className="wl-hit" />
            <line x1={0} x2={PLATE_W} y1={guides.wall} y2={guides.wall} />
          </g>
        )}
        <g className="wl-guide" {...grab("far")}>
          <line x1={0} x2={PLATE_W} y1={guides.farY} y2={guides.farY} className="wl-hit" />
          <line x1={0} x2={PLATE_W} y1={guides.farY} y2={guides.farY} />
        </g>
        <g className="wl-guide" {...grab("near")}>
          <line x1={0} x2={PLATE_W} y1={guides.nearY} y2={guides.nearY} className="wl-hit" />
          <line x1={0} x2={PLATE_W} y1={guides.nearY} y2={guides.nearY} />
        </g>
        {(["left", "right"] as const).map((side) => {
          const x = side === "left" ? left : right;
          return (
            <g key={side} className="wl-guide wl-guide-side" {...grab(side)}>
              <line x1={x} x2={x} y1={guides.nearY - 70} y2={guides.nearY + 70} className="wl-hit" />
              <line x1={x} x2={x} y1={guides.nearY - 70} y2={guides.nearY + 70} />
            </g>
          );
        })}
        <circle className="wl-dot" cx={guides.centreX} cy={(guides.farY + guides.nearY) / 2} r={26} {...grab("centre")} />
        <circle className="wl-dot wl-dot-fire" cx={guides.fire[0]} cy={guides.fire[1]} r={26} {...grab("fire")} />
      </svg>
    </div>
  );
}

function Slider({ label, value, min, max, step = 1, unit = "", onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (value: number) => void }) {
  return (
    <label className="wl-row">
      <span className="wl-label">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <span className="wl-num">
        {value}
        {unit}
      </span>
    </label>
  );
}

function Colour({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="wl-row">
      <span className="wl-label">{label}</span>
      <input type="color" value={value} onChange={(event) => onChange(event.target.value)} />
      <span className="wl-num">{value}</span>
    </label>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="wl-row wl-check">
      <span className="wl-label">{label}</span>
      <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

export function WorldLab() {
  const [lab, setLab] = useState<LabSettings>(DEFAULTS);
  const [urls, setUrls] = useState<Record<Slot, string | null>>({ above: null, across: null, sleeve: null });
  const [shapes, setShapes] = useState<Partial<Record<Slot, string>>>({});
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  const [over, setOver] = useState(false);
  const made = useRef<string[]>([]);

  // What was kept on this device.
  useEffect(() => {
    let gone = false;
    setLab(loadLab());
    void Promise.all(SLOTS.map((slot) => readFile(slot).catch(() => undefined))).then((files) => {
      if (gone) return;
      const next = { above: null, across: null, sleeve: null } as Record<Slot, string | null>;
      files.forEach((file, index) => {
        if (!file) return;
        const url = URL.createObjectURL(file);
        made.current.push(url);
        next[SLOTS[index]] = url;
      });
      setUrls(next);
      setReady(true);
    });
    return () => {
      gone = true;
      for (const url of made.current) URL.revokeObjectURL(url);
      made.current = [];
    };
  }, []);
  useEffect(() => {
    if (ready) storeLab(lab);
  }, [lab, ready]);

  const set = useCallback((patch: Partial<LabSettings>) => setLab((current) => ({ ...current, ...patch })), []);
  const view = lab.view;
  const guides = lab.guides[view];
  const setGuides = useCallback((patch: Partial<Guides>) => setLab((current) => ({ ...current, guides: { ...current.guides, [current.view]: { ...current.guides[current.view], ...patch } } })), []);
  const setLight = useCallback((patch: Partial<LabLight>) => setLab((current) => ({ ...current, light: { ...current.light, ...patch } })), []);

  const take = useCallback(
    (slot: Slot, file: File | undefined | null) => {
      if (!file || !file.type.startsWith("image/")) return;
      const url = URL.createObjectURL(file);
      made.current.push(url);
      const first = slot !== "sleeve" && !urls.above && !urls.across;
      setUrls((current) => ({ ...current, [slot]: url }));
      void writeFile(slot, file).catch(() => undefined);
      // The first painting brings its own light and colours; after that they are the owner's.
      if (first) void sampleUrl(url).then((light) => setLab((current) => ({ ...current, light })), () => undefined);
    },
    [urls.above, urls.across],
  );
  const clear = useCallback((slot: Slot) => {
    setUrls((current) => ({ ...current, [slot]: null }));
    void dropFile(slot).catch(() => undefined);
  }, []);

  // A view with no painting of its own shows the other view's, so one picture can be tried either way.
  const painting = urls[view] ?? urls[view === "above" ? "across" : "above"];
  const world = useMemo(() => {
    const above = urls.above ?? urls.across;
    const across = urls.across ?? urls.above;
    if (!above || !across) return null;
    return labWorld(worldKey(lab.name), lab.name, [plateFromGuides(lab.guides.above, "above", above), plateFromGuides(lab.guides.across, "across", across)], lab.light);
  }, [urls.above, urls.across, lab.name, lab.guides, lab.light]);
  const shown = useSettled(world, 160);
  const plate = world?.plates.find((one) => one.key === view);
  const literal = useMemo(() => (world ? worldLiteral(world) : ""), [world]);

  const sleeve = urls.sleeve;
  const createAdapter = useCallback(() => {
    const game = createMockAdapter({ seats: 4, setup: "developed", crowd: lab.crowded ? CROWD : 0, seed: 7, respond: true, youLook: sleeve ? { sleeve, playmat: null } : undefined });
    // The lab is about the board. The opening hand is kept without asking, and what the opening triggers ask (their
    // targets, their order, passing while they resolve) is answered for the owner, because those prompts hold cards
    // over the board. From the first free moment with an empty stack the game is the owner's to play.
    let opening = true;
    let stacked = 0;
    game.onMessage((message) => {
      if (message.t === "state") stacked = message.state.stack.length;
      if (message.t !== "prompt" || !message.prompt || !opening) return;
      const prompt = message.prompt;
      const answer = (reply: Answer) => window.setTimeout(() => game.send({ t: "answer", id: prompt.id, answer: reply }), 0);
      if (prompt.kind === "mulligan") answer({ kind: "mulligan", keep: true });
      else if (prompt.kind === "pick" && prompt.min > 0) answer({ kind: "pick", ids: [...prompt.seats, ...prompt.objects].slice(0, prompt.min) });
      else if (prompt.kind === "order") answer({ kind: "order", ids: prompt.objects });
      else if (prompt.kind === "priority" && stacked > 0) answer({ kind: "pass" });
      else opening = false;
    });
    return withMockSocial(game);
  }, [lab.crowded, sleeve]);
  const settingsPatch = useMemo<Partial<TableSettings>>(() => ({ view, zoneFrames: lab.zoneFrames, zoneLabels: true }), [view, lab.zoneFrames]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(literal);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // No clipboard here: the text is in the box below, to select by hand.
    }
  };

  const fileRow = (slot: Slot) => (
    <div
      key={slot}
      className="wl-file"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        take(slot, event.dataTransfer.files[0]);
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {urls[slot] ? <img src={urls[slot] ?? ""} alt="" className={slot === "sleeve" ? "wl-thumb wl-thumb-card" : "wl-thumb"} onLoad={(event) => { const shape = `${event.currentTarget.naturalWidth} x ${event.currentTarget.naturalHeight}`; setShapes((current) => ({ ...current, [slot]: shape })); }} /> : <span className={slot === "sleeve" ? "wl-thumb wl-thumb-card" : "wl-thumb"} />}
      <span className="wl-file-text">
        <span className="wl-label">{SLOT_NAMES[slot]}</span>
        <span className="wl-num">{urls[slot] ? (shapes[slot] ?? "") : "none"}</span>
      </span>
      <label className={std("secondary")}>
        {urls[slot] ? "Replace" : "Choose"}
        <input
          type="file"
          accept="image/*"
          className="wl-hidden"
          data-slot={slot}
          onChange={(event) => {
            take(slot, event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </label>
      {urls[slot] && (
        <button type="button" className={std("quiet")} onClick={() => clear(slot)}>
          Remove
        </button>
      )}
    </div>
  );

  return (
    <main
      id="main"
      className="wl"
      data-open={open || undefined}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        take(view, event.dataTransfer.files[0]);
      }}
    >
      <div className="wl-stage">
        {ready && shown ? (
          <Table key={`${lab.crowded}|${sleeve ?? ""}`} createAdapter={createAdapter} exitHref="/dev/world-lab" settingsPatch={settingsPatch} worldOverride={shown} />
        ) : (
          <div className="wl-empty">
            <h1 className="font-display wl-title">World lab</h1>
            <p>{ready ? "Drop a painting anywhere on this page, or choose one in the panel. It stays in this browser." : "Loading"}</p>
          </div>
        )}
        {over && <div className="wl-over">Drop for the {VIEW_NAMES[view].toLowerCase()} view</div>}
      </div>

      {!open && (
        <button type="button" className={`${std("secondary")} wl-toggle`} aria-expanded={false} aria-controls="wl-panel" onClick={() => setOpen(true)}>
          Controls
        </button>
      )}

      {open && (
        <aside id="wl-panel" className="wl-panel" aria-label="World lab controls" onDrop={(event) => event.stopPropagation()}>
          <div className="wl-head">
            <h2 className="font-display wl-heading">World lab</h2>
            <button type="button" className={std("quiet")} aria-expanded aria-controls="wl-panel" onClick={() => setOpen(false)}>
              Hide controls
            </button>
          </div>
          <p className="wl-note">A painting tried on the real table with the practice engine. Nothing is uploaded.</p>

          <section className="wl-group">
            <h3 className="wl-caps">Paintings</h3>
            <label className="wl-row wl-row-stack">
              <span className="wl-label">Name</span>
              <input className={field.md} value={lab.name} onChange={(event) => set({ name: event.target.value })} />
            </label>
            {SLOTS.map(fileRow)}
            <p className="wl-note">16:9 expected (1456 x 816 in the table). Another shape is stretched to it.</p>
          </section>

          <section className="wl-group">
            <h3 className="wl-caps">View</h3>
            <div className="wl-options" role="group" aria-label="View">
              {(["above", "across"] as const).map((key) => (
                <button key={key} type="button" className={std(view === key ? "primary" : "secondary")} aria-pressed={view === key} onClick={() => set({ view: key })}>
                  {VIEW_NAMES[key]}
                </button>
              ))}
            </div>
            <Toggle label="Zone frames" on={lab.zoneFrames} onChange={(zoneFrames) => set({ zoneFrames })} />
            <Toggle label="Crowded board" on={lab.crowded} onChange={(crowded) => set({ crowded })} />
          </section>

          <details className="wl-fine">
            <summary className="wl-caps wl-fine-summary">Fine tune</summary>

          <section className="wl-group">
            <h3 className="wl-caps">Fit, {VIEW_NAMES[view].toLowerCase()}</h3>
            {painting ? <GuidePlate url={painting} guides={guides} onChange={setGuides} /> : <p className="wl-note">No painting yet.</p>}
            <p className="wl-note">Drag the two lines onto the ground where creatures and lands should lie, the side marks to the field&apos;s edges at the near row. The dot in the middle slides the field sideways; the other dot is the painted fire or lamp.</p>
            <Slider label="Far row" value={guides.farY} min={0} max={PLATE_H} onChange={(farY) => setGuides({ farY: Math.min(farY, guides.nearY - 8) })} />
            <Slider label="Near row" value={guides.nearY} min={0} max={PLATE_H} onChange={(nearY) => setGuides({ nearY: Math.max(nearY, guides.farY + 8) })} />
            <Slider label="Near width" value={guides.nearW} min={300} max={2200} onChange={(nearW) => setGuides({ nearW })} />
            <Slider label="Middle" value={guides.centreX} min={300} max={PLATE_W - 300} onChange={(centreX) => setGuides({ centreX })} />
            <Slider label="Focal" value={guides.focal} min={500} max={2400} step={10} onChange={(focal) => setGuides({ focal })} />
            <Toggle label="Backdrop behind the ground" on={guides.wall !== null} onChange={(on) => setGuides({ wall: on ? Math.max(40, guides.farY - 110) : null })} />
            {guides.wall !== null && <Slider label="Ground ends at" value={guides.wall} min={0} max={PLATE_H} onChange={(wall) => setGuides({ wall })} />}
            {plate && (
              <p className="wl-readout">
                pitch {plate.pitch} centre {plate.centre.join(", ")} width {plate.width}
                {plate.pitch >= 90 && <span className="wl-warn"> The rows are further apart than a view from straight above shows them at this width: bring them closer or widen the field.</span>}
              </p>
            )}
            <div className="wl-options">
              <button type="button" className={std("secondary")} onClick={() => setGuides(GUESS[view])}>
                Guess for {VIEW_NAMES[view].toLowerCase()}
              </button>
            </div>
          </section>

          <section className="wl-group">
            <h3 className="wl-caps">Light</h3>
            <Colour label="Light colour" value={lab.light.sun} onChange={(sun) => setLight({ sun })} />
            <Slider label="Comes from" value={lab.light.angle} min={-180} max={180} step={5} unit="°" onChange={(angle) => setLight({ angle })} />
            <p className="wl-note">0 from the far side, 90 from the right, -90 from the left.</p>
            <Slider label="Strength" value={lab.light.power} min={0} max={4} step={0.1} onChange={(power) => setLight({ power })} />
            <Colour label="Accent" value={lab.light.accent} onChange={(accent) => setLight({ accent })} />
            <Colour label="Hot" value={lab.light.hot} onChange={(hot) => setLight({ hot })} />
            <Colour label="Deep" value={lab.light.deep} onChange={(deep) => setLight({ deep })} />
            <div className="wl-options">
              <button type="button" className={std("secondary")} disabled={!painting} onClick={() => painting && void sampleUrl(painting).then((light) => setLight({ ...light, power: lab.light.power }), () => undefined)}>
                Sample from image
              </button>
            </div>
          </section>

          <section className="wl-group">
            <h3 className="wl-caps">For worlds.ts</h3>
            <div className="wl-options">
              <button type="button" className={std("primary")} disabled={!literal} onClick={() => void copy()}>
                {copied ? "Copied" : "Copy settings"}
              </button>
            </div>
            <textarea className="wl-literal" readOnly value={literal} rows={12} aria-label="World literal" spellCheck={false} />
            <p className="wl-note">
              Paste into WORLDS, and save the paintings as public/play/worlds/{worldKey(lab.name)}/above.jpg and across.jpg. The -maps and -glow files are optional: without them the ground is lit plainly.
            </p>
          </section>
          </details>
        </aside>
      )}
    </main>
  );
}

"use client";

/*
 * Effects lab for the painted play table. A development page: the owner tries game-feel effects on a made-up board,
 * picks variants and strengths, and copies the settings out. Nothing here is wired to a game. The scene is in
 * stage.ts; this file is the controls, the hand, and the keys.
 */

import { CARD_LOOK } from "@/lib/play/worlds";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { soundEvents, unlock } from "@/components/play/table/fx/sound";
import { DEFAULTS, MANA_LIGHT, loadSettings, saveSettings, type FxEvents, type FxSettings, type ManaKey } from "./settings";
import { createStage, type StageApi } from "./stage";
import { HAND, PLATE_H, PLATE_W, SPELLS, VIEWS, WORLDS, find } from "./world";

const INK = "#e9e6df";
const caps: CSSProperties = { letterSpacing: "0.12em", textTransform: "uppercase" };
const mono: CSSProperties = { fontFamily: "var(--font-mono), ui-monospace, monospace", fontVariantNumeric: "tabular-nums" };

interface Held { id: number; name: string }
let nextId = 0;
const freshHand = (): Held[] => HAND.map((name) => ({ id: (nextId += 1), name }));

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section style={{ borderTop: "1px solid rgba(233,230,223,0.16)", padding: "10px 0 12px", display: "grid", gap: 7 }}>
      <h2 style={{ ...caps, fontSize: 11, fontWeight: 600 }}>{title}</h2>
      {children}
      {note && <p style={{ fontSize: 11, lineHeight: 1.35, opacity: 0.55 }}>{note}</p>}
    </section>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <div style={{ ...caps, fontSize: 10, opacity: 0.55, marginTop: 3 }}>{children}</div>;
}

function Choice<T extends string>({ value, options, onPick }: { value: T; options: Array<[T, string]>; onPick: (next: T) => void }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px" }}>
      {options.map(([key, label]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={(event) => { event.currentTarget.blur(); onPick(key); }}
          style={{ fontSize: 12, padding: "2px 0", color: INK, opacity: value === key ? 1 : 0.5, borderBottom: `1px solid ${value === key ? INK : "transparent"}` }}>
          {label}
        </button>
      ))}
    </div>
  );
}

function Slide({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (next: number) => void }) {
  return (
    <label style={{ display: "grid", gridTemplateColumns: "92px 1fr 44px", alignItems: "center", gap: 6, fontSize: 11 }}>
      <span style={{ opacity: 0.7 }}>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} style={{ width: "100%", accentColor: INK, height: 14 }} />
      <span style={{ ...mono, textAlign: "right", opacity: 0.8 }}>{step >= 1 ? Math.round(value) : value.toFixed(2)}{unit ? ` ${unit}` : ""}</span>
    </label>
  );
}

function Act({ label, hint, onClick }: { label: string; hint?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={(event) => { event.currentTarget.blur(); onClick(); }}
      style={{ fontSize: 12, color: INK, textAlign: "left", padding: "3px 7px", border: "1px solid rgba(233,230,223,0.4)", display: "inline-flex", gap: 8, alignItems: "baseline" }}>
      {label}{hint && <span style={{ ...mono, fontSize: 10, opacity: 0.55 }}>{hint}</span>}
    </button>
  );
}

const Row = ({ children }: { children: ReactNode }) => <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{children}</div>;

export function TableFx() {
  const [settings, setSettings] = useState<FxSettings>(DEFAULTS);
  const [ready, setReady] = useState(false);
  const live = useRef<FxSettings>(DEFAULTS);
  const api = useRef<StageApi | null>(null);
  const [hand, setHand] = useState<Held[]>([]);
  const handNow = useRef<Held[]>([]);
  const [panel, setPanel] = useState(true);
  const [copied, setCopied] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const lastEvent = useRef<HTMLDivElement>(null);
  const events = useRef<FxEvents>({});

  // Saved settings are read after the first paint, so the server's page and the browser's agree.
  useEffect(() => {
    const saved = loadSettings();
    live.current = saved;
    const first = freshHand();
    handNow.current = first;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSettings(saved);
    setHand(first);
    setReady(true);
  }, []);

  const apply = useCallback((next: FxSettings) => {
    live.current = next;
    setSettings(next);
    saveSettings(next);
  }, []);
  const group = useCallback(<K extends keyof FxSettings>(key: K, patch: Partial<FxSettings[K]>) => {
    apply({ ...live.current, [key]: { ...(live.current[key] as object), ...patch } });
  }, [apply]);
  const top = useCallback(<K extends keyof FxSettings>(key: K, value: FxSettings[K]) => {
    apply({ ...live.current, [key]: value });
  }, [apply]);

  const putHand = useCallback((next: Held[]) => {
    handNow.current = next;
    setHand(next);
  }, []);

  // One hook per event: the lab shows the last one, counts them, and plays its stand-in sound.
  useEffect(() => {
    const counts: Record<string, number> = {};
    const sound = soundEvents(() => live.current.sound);
    const wake = () => unlock();
    window.addEventListener("pointerdown", wake, { once: true });
    window.addEventListener("keydown", wake, { once: true });
    const say = (name: string, detail: string, play?: () => void) => {
      counts[name] = (counts[name] ?? 0) + 1;
      if (lastEvent.current) lastEvent.current.textContent = `${name} ${detail}`;
      play?.();
    };
    events.current = {
      onLift: (card) => say("onLift", card, () => sound.onLift?.(card)),
      onLand: (card, strength) => say("onLand", `${card} ${strength.toFixed(2)}`, () => sound.onLand?.(card, strength)),
      onTap: (card, tapped) => say("onTap", `${card} ${tapped ? "tapped" : "untapped"}`, () => sound.onTap?.(card, tapped)),
      onDraw: (card) => say("onDraw", card, () => sound.onDraw?.(card)),
      onCast: (card) => say("onCast", card, () => sound.onCast?.(card)),
      onResolve: (card) => say("onResolve", card, () => sound.onResolve?.(card)),
      onBolt: (colour) => say("onBolt", colour, () => sound.onBolt?.(colour)),
      onImpact: (target, strength) => say("onImpact", `${target} ${strength.toFixed(2)}`, () => sound.onImpact?.(target, strength)),
      onDestroy: (card, variant) => say("onDestroy", `${card} ${variant}`, () => sound.onDestroy?.(card, variant)),
      onExile: (card) => say("onExile", card, () => sound.onExile?.(card)),
      onArrive: (card, pile) => say("onArrive", `${card} ${pile}`, () => sound.onArrive?.(card, pile)),
      onWipe: (stage) => say("onWipe", stage, () => sound.onWipe?.(stage)),
      onInspect: (card, open) => say("onInspect", `${card} ${open ? "open" : "closed"}`, () => sound.onInspect?.(card, open)),
    };
    const lab = { api: () => api.current, settings: () => live.current, apply, events: counts, hand: () => handNow.current.map((one) => one.name) };
    (window as unknown as { __fx?: typeof lab }).__fx = lab;
    return () => {
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
      delete (window as unknown as { __fx?: typeof lab }).__fx;
    };
  }, [apply]);

  // The scene. A new one for each world and view; everything else is read live from the settings.
  const worldIndex = settings.world === "drevan" ? 1 : 0;
  const world = WORLDS[worldIndex];
  const view = VIEWS[worldIndex][settings.view];
  useEffect(() => {
    if (!ready || !host.current || !overlay.current) return;
    const stage = createStage({
      box: host.current, overlay: overlay.current, world, view, settings: live, events,
      onDrawn: (name) => putHand([...handNow.current, { id: (nextId += 1), name }]),
      onReadout: (text) => { if (readout.current) readout.current.textContent = text; },
    });
    api.current = stage;
    return () => {
      api.current = null;
      stage.dispose();
    };
  }, [ready, world, view, putHand]);

  const playCard = useCallback((one: Held) => {
    const button = document.querySelector<HTMLElement>(`[data-hand="${one.id}"]`);
    const r = button?.getBoundingClientRect();
    api.current?.play(one.name, r ? { x: r.left + r.width / 2, y: r.top + r.height * 0.4 } : null);
    putHand(handNow.current.filter((other) => other.id !== one.id));
  }, [putHand]);
  /** Play the first card of a kind from the hand; a hand without one is dealt again first. */
  const playKind = useCallback((permanent: boolean) => {
    const has = (list: Held[]) => list.find((one) => Boolean(SPELLS[one.name]?.permanent) === permanent);
    let one = has(handNow.current);
    if (!one) {
      const dealt = freshHand();
      one = has(dealt);
      handNow.current = dealt;
    }
    if (one) playCard(one);
  }, [playCard]);

  const resetBoard = useCallback(() => {
    api.current?.reset();
    putHand(freshHand());
  }, [putHand]);
  const setCrowded = useCallback((on: boolean) => {
    top("crowded", on);
    resetBoard();
  }, [top, resetBoard]);
  const setWorld = useCallback((patch: Partial<Pick<FxSettings, "world" | "view">>) => {
    apply({ ...live.current, ...patch });
    putHand(freshHand());
  }, [apply, putHand]);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(live.current, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt("Copy the settings", JSON.stringify(live.current));
    }
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "TEXTAREA" || (target.tagName === "INPUT" && (target as HTMLInputElement).type !== "range"))) return;
      const stage = api.current;
      const s = live.current;
      const key = event.key.toLowerCase();
      if (key === " ") { event.preventDefault(); stage?.inspect(); }
      else if (key === "p") playKind(true);
      else if (key === "i") playKind(false);
      else if (key === "r") stage?.resolve();
      else if (key === "t") stage?.tap();
      else if (key === "g") stage?.draw();
      else if (key === "b") stage?.bolt(false);
      else if (key === "n") stage?.bolt(true);
      else if (key === "x") stage?.destroy();
      else if (key === "e") stage?.exile();
      else if (key === "k") stage?.wipe();
      else if (key === "s") stage?.stress();
      else if (key === "0") resetBoard();
      else if (key === "c") setCrowded(!s.crowded);
      else if (key === "m") top("reducedMotion", !s.reducedMotion);
      else if (key === "w") setWorld({ world: s.world === "wasteland" ? "drevan" : "wasteland" });
      else if (key === "1") setWorld({ view: 0 });
      else if (key === "2") setWorld({ view: 1 });
      else if (key === "h") setPanel((now) => !now);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playKind, resetBoard, setCrowded, setWorld, top]);

  const s = settings;
  const mid = (hand.length - 1) / 2;
  const onOff: Array<["on" | "off", string]> = [["off", "Off"], ["on", "On"]];
  const rework: Array<["current" | "reworked", string]> = [["current", "Current"], ["reworked", "Reworked"]];

  return (
    <main style={{ position: "fixed", inset: 0, background: "#020304", color: INK, overflow: "clip", display: "grid", placeItems: "center", placeContent: "center" }}>
      {/* The plate keeps its own shape and covers the screen; everything inside is measured against it. */}
      <div style={{ position: "relative", width: `max(100vw, calc(100vh * ${PLATE_W} / ${PLATE_H}))`, aspectRatio: `${PLATE_W} / ${PLATE_H}`, containerType: "size", flex: "none", overflow: "clip" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={view.plate} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
        <div ref={host} style={{ position: "absolute", inset: 0 }} />
        <div ref={overlay} style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "clip" }} />
      </div>

      <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, height: "17vh", background: "linear-gradient(to top, rgba(2,3,4,0.96) 25%, rgba(2,3,4,0))", pointerEvents: "none" }} />
      <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, height: "15vh", display: "flex", alignItems: "flex-end", justifyContent: "center", pointerEvents: "none" }}>
        {hand.map((one, i) => {
          const card = find(one.name);
          return (
            <button key={one.id} type="button" data-hand={one.id} aria-label={`Play ${one.name}`} className="fx-hand" onClick={() => playCard(one)}
              style={{ pointerEvents: "auto", flex: "none", marginLeft: i === 0 ? 0 : "-4.8vh", ["--rest" as string]: `translateY(${Math.abs(i - mid) * 0.9 + 8}vh) rotate(${(i - mid) * 3.5}deg)`, position: "relative" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={card.full} alt="" style={{ display: "block", height: "24vh", borderRadius: "1vh", boxShadow: "0 1vh 3vh rgba(0,0,0,0.7)" }} />
            </button>
          );
        })}
      </div>
      <style>{`
        .fx-hand { transform: var(--rest); transition: transform 140ms ease-out; z-index: 1; }
        .fx-hand:hover, .fx-hand:focus-visible { transform: translateY(1vh); z-index: 2; }
        @media (prefers-reduced-motion: reduce) { .fx-hand { transition: none; } }
        .fx-panel button { cursor: pointer; }
        .fx-panel button:focus-visible { outline: 1px solid ${INK}; outline-offset: 2px; }
      `}</style>

      {!panel && (
        <button type="button" onClick={() => setPanel(true)} style={{ position: "fixed", left: 12, top: 10, fontSize: 11, color: INK, opacity: 0.6, ...caps }}>Controls (H)</button>
      )}
      <aside className="fx-panel" hidden={!panel} style={{ position: "fixed", left: 0, top: 0, bottom: 0, width: 278, overflowY: "auto", background: "rgba(4,5,6,0.93)", borderRight: "1px solid rgba(233,230,223,0.16)", padding: "12px 14px 40px", fontSize: 12 }}>
        <h1 style={{ ...caps, fontSize: 12, fontWeight: 600 }}>Table effects lab</h1>
        <div ref={readout} style={{ ...mono, fontSize: 10.5, lineHeight: 1.4, opacity: 0.85, margin: "8px 0 2px", minHeight: 30 }}>frame times appear here</div>
        <div style={{ ...mono, fontSize: 10.5, opacity: 0.55, marginBottom: 8, minHeight: 15 }}>last event: <span ref={lastEvent}>none</span></div>

        <Section title="Board">
          <Choice value={s.world} options={[["wasteland", "Wasteland"], ["drevan", "Drevan Table"]]} onPick={(next) => setWorld({ world: next })} />
          <Choice value={String(s.view) as "0" | "1"} options={[["0", "From above (1)"], ["1", "Across the field (2)"]]} onPick={(next) => setWorld({ view: next === "1" ? 1 : 0 })} />
          <Choice value={s.crowded ? "on" : "off"} options={[["off", "12 cards"], ["on", "Crowded, 40 cards (C)"]]} onPick={(next) => setCrowded(next === "on")} />
          <Choice value={s.reducedMotion ? "on" : "off"} options={[["off", "Full motion"], ["on", "Reduced motion (M)"]]} onPick={(next) => top("reducedMotion", next === "on")} />
          <Choice value={s.sound.enabled ? "on" : "off"} options={[["on", "Stand-in sound"], ["off", "Silent"]]} onPick={(next) => group("sound", { enabled: next === "on" })} />
          <Slide label="Volume" value={s.sound.volume} min={0} max={1} step={0.05} onChange={(volume) => group("sound", { volume })} />
          {/* Card readability: the same four settings as the game table's menu, same ranges and defaults. */}
          <Slide label="Light on cards" value={s.cards.cardLight} min={CARD_LOOK.cardLight.min} max={CARD_LOOK.cardLight.max} step={CARD_LOOK.cardLight.step} onChange={(cardLight) => group("cards", { cardLight })} />
          <Slide label="Shadow on cards" value={s.cards.cardShadow} min={CARD_LOOK.cardShadow.min} max={CARD_LOOK.cardShadow.max} step={CARD_LOOK.cardShadow.step} onChange={(cardShadow) => group("cards", { cardShadow })} />
          <Slide label="Shine" value={s.cards.cardGloss} min={CARD_LOOK.cardGloss.min} max={CARD_LOOK.cardGloss.max} step={CARD_LOOK.cardGloss.step} onChange={(cardGloss) => group("cards", { cardGloss })} />
          <Slide label="Brightness" value={s.cards.cardBrightness} min={CARD_LOOK.cardBrightness.min} max={CARD_LOOK.cardBrightness.max} step={CARD_LOOK.cardBrightness.step} onChange={(cardBrightness) => group("cards", { cardBrightness })} />
          <Slide label="Ambient" value={s.cards.cardAmbient ?? 0} min={CARD_LOOK.cardAmbient.min} max={CARD_LOOK.cardAmbient.max} step={CARD_LOOK.cardAmbient.step} onChange={(cardAmbient) => group("cards", { cardAmbient })} />
          <Row>
            <Act label="Reset card look" onClick={() => group("cards", { ...DEFAULTS.cards })} />
          </Row>
          <Row>
            <Act label="Reset board" hint="0" onClick={resetBoard} />
            <Act label="Stress: 10 at once" hint="S" onClick={() => api.current?.stress()} />
          </Row>
          <Row>
            <Act label={copied ? "Copied" : "Copy settings"} onClick={copy} />
            <Act label="Default settings" onClick={() => { apply({ ...DEFAULTS, world: live.current.world, view: live.current.view, crowded: live.current.crowded }); }} />
            <Act label="Hide" hint="H" onClick={() => setPanel(false)} />
          </Row>
        </Section>

        <Section title="1. Card weight" note="Hover a card. Drag one and let go. Click taps. Cards in the hand play on click.">
          <Label>Hover</Label>
          <Choice value={s.hover.variant} options={[["lift", "Lift"], ["lift-tilt", "Lift and tilt"]]} onPick={(variant) => group("hover", { variant })} />
          <Slide label="Intensity" value={s.hover.intensity} min={0} max={2} step={0.05} onChange={(intensity) => group("hover", { intensity })} />
          <Slide label="Ease time" value={s.hover.ms} min={20} max={400} step={10} unit="ms" onChange={(ms) => group("hover", { ms })} />
          <Label>Drag</Label>
          <Choice value={s.drag.variant} options={[["stiff", "Stiff"], ["loose", "Loose"]]} onPick={(variant) => group("drag", { variant })} />
          <Slide label="Intensity" value={s.drag.intensity} min={0} max={2} step={0.05} onChange={(intensity) => group("drag", { intensity })} />
          <Slide label="Lag" value={s.drag.ms} min={0} max={300} step={10} unit="ms" onChange={(ms) => group("drag", { ms })} />
          <Label>Play from hand</Label>
          <Choice value={s.play.variant} options={[["soft", "Soft settle"], ["firm", "Firm slam"], ["heavy", "Heavy slam"], ["flutter", "Flutter"], ["planted", "Planted"], ["seal", "Seal of light"], ["quake", "Quake"]]} onPick={(variant) => group("play", { variant })} />
          <Slide label="Intensity" value={s.play.intensity} min={0} max={2} step={0.05} onChange={(intensity) => group("play", { intensity })} />
          <Slide label="Flight" value={s.play.ms} min={150} max={1000} step={10} unit="ms" onChange={(ms) => group("play", { ms })} />
          <Label>Landing dust (rework, step 1)</Label>
          <Choice value={s.rework.dust} options={rework} onPick={(dust) => group("rework", { dust })} />
          <Slide label="Dust size" value={s.rework.dustSize} min={0.4} max={1.2} step={0.05} onChange={(dustSize) => group("rework", { dustSize })} />
          <Slide label="Dust light" value={s.rework.dustLift} min={0.8} max={3} step={0.05} onChange={(dustLift) => group("rework", { dustLift })} />
          <Slide label="Dust hangs" value={s.rework.dustTime} min={0.6} max={2.4} step={0.05} unit="s" onChange={(dustTime) => group("rework", { dustTime })} />
          <Row><Act label="Play a permanent" hint="P" onClick={() => playKind(true)} /></Row>
          <Label>Tap and untap</Label>
          <Choice value={s.tap.variant} options={[["snap", "Snap"], ["weighted", "Weighted"]]} onPick={(variant) => group("tap", { variant })} />
          <Slide label="Intensity" value={s.tap.intensity} min={0} max={2} step={0.05} onChange={(intensity) => group("tap", { intensity })} />
          <Slide label="Turn" value={s.tap.ms} min={60} max={800} step={10} unit="ms" onChange={(ms) => group("tap", { ms })} />
          <Row><Act label="Tap" hint="T" onClick={() => api.current?.tap()} /></Row>
          <Label>Draw</Label>
          <Choice value={s.draw.variant} options={[["slide", "Slide"], ["flip", "Flip over"]]} onPick={(variant) => group("draw", { variant })} />
          <Slide label="Intensity" value={s.draw.intensity} min={0} max={2} step={0.05} onChange={(intensity) => group("draw", { intensity })} />
          <Slide label="Flight" value={s.draw.ms} min={150} max={1000} step={10} unit="ms" onChange={(ms) => group("draw", { ms })} />
          <Row><Act label="Draw" hint="G" onClick={() => api.current?.draw()} /></Row>
        </Section>

        <Section title="2. Travelling damage" note="From the commander to the card under the pointer, or the next creature. Three damage each; a creature that runs out is destroyed. Pick Dark, Lightning or Freeze above, then Current or Reworked for it; the sliders only change the reworked ones.">
          <Choice value={s.bolt.spell} options={[["current", "Current"], ["dark", "Dark"], ["lightning", "Lightning"], ["freeze", "Freeze"]]} onPick={(spell) => group("bolt", { spell })} />
          <Choice value={s.bolt.variant} options={[["streak", "Thin streak"], ["ember", "Arcing ember"], ["beam", "Beam"]]} onPick={(variant) => group("bolt", { variant })} />
          <Label>Rework, step 1: current or reworked, per spell</Label>
          {(["dark", "lightning", "freeze"] as const).map((kind) => (
            <div key={kind} style={{ display: "grid", gridTemplateColumns: "70px 1fr", alignItems: "baseline" }}>
              <span style={{ fontSize: 11, opacity: 0.7 }}>{kind === "dark" ? "Dark" : kind === "lightning" ? "Lightning" : "Freeze"}</span>
              <Choice value={s.rework[kind]} options={rework} onPick={(next) => group("rework", { [kind]: next })} />
            </div>
          ))}
          <div style={{ display: "grid", gridTemplateColumns: "70px 1fr", alignItems: "baseline" }}>
            <span style={{ fontSize: 11, opacity: 0.7 }}>Dark colour</span>
            <Choice value={s.rework.darkColour} options={[["green", "Green"], ["purple", "Violet"], ["mix", "Green to violet"]]} onPick={(darkColour) => group("rework", { darkColour })} />
          </div>
          <Slide label="Impact size" value={s.rework.impact} min={0.5} max={1.6} step={0.05} onChange={(impact) => group("rework", { impact })} />
          <Slide label="Creep speed" value={s.rework.creep} min={0.4} max={2.5} step={0.05} onChange={(creep) => group("rework", { creep })} />
          <Slide label="Path curve" value={s.rework.curve} min={0} max={2} step={0.05} onChange={(curve) => group("rework", { curve })} />
          <Slide label="Card recoil" value={s.rework.recoil} min={0} max={2} step={0.05} onChange={(recoil) => group("rework", { recoil })} />
          <Choice value={s.rework.ice ? "on" : "off"} options={[["on", "Ice crystals"], ["off", "No crystals"]]} onPick={(next) => group("rework", { ice: next === "on" })} />
          <Choice value={s.rework.deathMatch ? "on" : "off"} options={[["on", "Death matches the spell"], ["off", "Death as chosen below"]]} onPick={(next) => group("rework", { deathMatch: next === "on" })} />
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            {(Object.keys(MANA_LIGHT) as ManaKey[]).map((key) => (
              <button key={key} type="button" aria-label={`Mana colour ${key}`} aria-pressed={s.bolt.colour === key} onClick={(event) => { event.currentTarget.blur(); group("bolt", { colour: key }); }}
                style={{ width: 16, height: 16, background: MANA_LIGHT[key], opacity: s.bolt.colour === key ? 1 : 0.4, outline: s.bolt.colour === key ? `1px solid ${INK}` : "none", outlineOffset: 2 }} />
            ))}
          </div>
          <Slide label="Intensity" value={s.bolt.intensity} min={0.2} max={2} step={0.05} onChange={(intensity) => group("bolt", { intensity })} />
          <Slide label="Travel" value={s.bolt.ms} min={80} max={650} step={10} unit="ms" onChange={(ms) => group("bolt", { ms })} />
          <Row>
            <Act label="At a creature" hint="B" onClick={() => api.current?.bolt(false)} />
            <Act label="At a player" hint="N" onClick={() => api.current?.bolt(true)} />
          </Row>
        </Section>

        <Section title="3. Leaving play" note="Pyre, Ash and Shatter are layered: a beat of anticipation, the card's own shader, real footage (flame, smoke), embers or flakes, and a mark left on the ground. The switches take one layer away at a time. A board wipe uses the chosen destroy on every card.">
          <Label>Destroy</Label>
          <Choice value={s.destroy.variant} options={[["pyre", "Pyre"], ["ash", "Ash"], ["shatter", "Shatter"]]} onPick={(variant) => group("destroy", { variant })} />
          <div style={{ fontSize: 10, opacity: 0.45 }}>Before, for comparison</div>
          <Choice value={s.destroy.variant} options={[["burn", "Burn"], ["burn-art", "Burn by the art"], ["crumble", "Crumble"], ["cut", "Cut"]]} onPick={(variant) => group("destroy", { variant })} />
          <Slide label="Intensity" value={s.destroy.intensity} min={0.2} max={2} step={0.05} onChange={(intensity) => group("destroy", { intensity })} />
          <Slide label="Length" value={s.destroy.ms} min={200} max={1000} step={10} unit="ms" onChange={(ms) => group("destroy", { ms })} />
          <Row><Act label="Destroy" hint="X" onClick={() => api.current?.destroy()} /></Row>
          <Label>Layers (Pyre, Ash, Shatter)</Label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px" }}>
            {([["flame", "Flame"], ["smoke", "Smoke"], ["embers", "Embers and flakes"], ["scorch", "Scorch"], ["curl", "Curl"]] as const).map(([key, label]) => (
              <button key={key} type="button" role="switch" aria-checked={s.death[key]} onClick={(event) => { event.currentTarget.blur(); group("death", { [key]: !s.death[key] }); }}
                style={{ fontSize: 12, padding: "2px 0", color: INK, opacity: s.death[key] ? 1 : 0.4, borderBottom: `1px solid ${s.death[key] ? INK : "transparent"}`, textDecoration: s.death[key] ? "none" : "line-through" }}>
                {label}
              </button>
            ))}
          </div>
          <Slide label="Scorch stays" value={s.death.scorchMs} min={4000} max={6000} step={100} unit="ms" onChange={(scorchMs) => group("death", { scorchMs })} />
          <Label>Exile</Label>
          <Choice value={s.exile.variant} options={[["unmade", "Unmade"], ["white-out", "White-out (before)"]]} onPick={(variant) => group("exile", { variant })} />
          <Slide label="Intensity" value={s.exile.intensity} min={0.2} max={2} step={0.05} onChange={(intensity) => group("exile", { intensity })} />
          <Slide label="Length" value={s.exile.ms} min={200} max={1000} step={10} unit="ms" onChange={(ms) => group("exile", { ms })} />
          <Row><Act label="Exile" hint="E" onClick={() => api.current?.exile()} /></Row>
        </Section>

        <Section title="4. The world reacts">
          <Slide label="Cast flare" value={s.react.castFlare} min={0} max={2} step={0.05} onChange={(castFlare) => group("react", { castFlare })} />
          <Slide label="Wipe, whole" value={s.react.wipeMs} min={800} max={1500} step={20} unit="ms" onChange={(wipeMs) => group("react", { wipeMs })} />
          <Row><Act label="Board wipe" hint="K" onClick={() => api.current?.wipe()} /></Row>
          <Label>Ambient air</Label>
          <Choice value={s.react.ambient ? "on" : "off"} options={onOff} onPick={(next) => group("react", { ambient: next === "on" })} />
          <Slide label="Density" value={s.react.density} min={0} max={1} step={0.05} onChange={(density) => group("react", { density })} />
          <Label>Heat shimmer (Wasteland)</Label>
          <Choice value={s.react.shimmer ? "on" : "off"} options={onOff} onPick={(next) => group("react", { shimmer: next === "on" })} />
          <Label>Light shafts</Label>
          <Choice value={s.react.shafts} options={[["off", "Off"], ["one", "One sheet"], ["two", "Two sheets"]]} onPick={(shafts) => group("react", { shafts })} />
          <Slide label="Strength" value={s.react.shaftPower} min={0} max={1.5} step={0.05} onChange={(shaftPower) => group("react", { shaftPower })} />
        </Section>

        <Section title="5. Particles" note="One pooled instanced mesh. The placeholder flipbooks (smoke puff, spark burst, dust ring) are drawn at load. Unity sheets swaps the smoke and the burst for rendered CC0 sheets; the dust ring stays a placeholder.">
          <Label>Flipbooks</Label>
          <Choice value={s.particles.sheets} options={[["placeholder", "Placeholders"], ["unity", "Unity sheets"]]} onPick={(sheets) => group("particles", { sheets })} />
          <Slide label="Hard cap" value={s.particles.cap} min={100} max={1200} step={50} onChange={(cap) => group("particles", { cap })} />
          <Slide label="Painting light" value={s.particles.lit} min={0} max={1} step={0.05} onChange={(lit) => group("particles", { lit })} />
        </Section>

        <Section title="6. Living art on inspect" note="Hover a card and press Space; move the pointer. Depth maps are placeholders made from the card image.">
          <Choice value={s.inspect.variant} options={[["off", "Off"], ["parallax", "Parallax"], ["foil", "Parallax and foil"]]} onPick={(variant) => group("inspect", { variant })} />
          <Slide label="Intensity" value={s.inspect.intensity} min={0} max={2} step={0.05} onChange={(intensity) => group("inspect", { intensity })} />
          <Slide label="Rise" value={s.inspect.ms} min={100} max={800} step={10} unit="ms" onChange={(ms) => group("inspect", { ms })} />
          <Row><Act label="Inspect" hint="Space" onClick={() => api.current?.inspect()} /></Row>
        </Section>

        <Section title="7. The stack as a stage" note="With the stack on, a card from the hand hangs over the board until it resolves. Wrath of God resolving wipes the board.">
          <Choice value={s.stack.variant} options={[["off", "Off"], ["centre", "Hang centre"], ["right", "Hang right side"]]} onPick={(variant) => group("stack", { variant })} />
          <Slide label="Board dim" value={s.stack.intensity} min={0} max={2} step={0.05} onChange={(intensity) => group("stack", { intensity })} />
          <Slide label="Rise" value={s.stack.ms} min={150} max={800} step={10} unit="ms" onChange={(ms) => group("stack", { ms })} />
          <Row>
            <Act label="Cast an instant" hint="I" onClick={() => playKind(false)} />
            <Act label="Resolve" hint="R" onClick={() => api.current?.resolve()} />
          </Row>
        </Section>

        <Section title="Impact ripple" note="The painted ground is pushed outward for a moment under a heavy slam, a bolt, a board wipe.">
          <Choice value={s.ripple.variant} options={onOff} onPick={(variant) => group("ripple", { variant })} />
          <Slide label="Intensity" value={s.ripple.intensity} min={0} max={3} step={0.05} onChange={(intensity) => group("ripple", { intensity })} />
          <Slide label="Length" value={s.ripple.ms} min={80} max={600} step={10} unit="ms" onChange={(ms) => group("ripple", { ms })} />
        </Section>
      </aside>
    </main>
  );
}

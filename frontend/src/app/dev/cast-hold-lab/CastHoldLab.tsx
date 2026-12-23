"use client";

/*
 * Cast hold lab: where the card being cast is held while its spell waits on payment, in six variants, on the real
 * painted table (laid out at 1440 by 900 and scaled to fit, a phone included; not in a frame, as the site refuses
 * to be framed). The
 * moment loops by itself: the card goes to the field, the payment waits with the lands lit, two lands are tapped, the
 * rest is paid, it resolves. Variant A is the table today.
 */

import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { std } from "@/lib/ui";
import { LabTable } from "./stage/LabStage";
import { PRESETS, readSettings, TODAY, VARIANTS, variantOf, type LabSettings } from "./settings";
import "./cast-hold-lab.css";

const W = 1440;
const H = 900;
const KEY = "eregion.dev.castHoldLab";

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (value: T) => void }) {
  return (
    <div className="chl-row" role="group" aria-label={label}>
      <span className="chl-label">{label}</span>
      <div className="chl-options">
        {options.map(([key, text]) => (
          <button key={key} type="button" className={std(value === key ? "primary" : "secondary")} aria-pressed={value === key} onClick={() => onChange(key)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A failure in the table shows as words in the box, never as a blank one. */
class Fails extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  render() {
    if (this.state.error) return <p className="chl-note chl-error">The table could not be drawn here: {this.state.error}</p>;
    return this.props.children;
  }
}

/** WebGL as the table needs it, or why not. */
function glProblem(): string | null {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!gl) return "this browser gives no WebGL.";
    (gl.getExtension("WEBGL_lose_context") as { loseContext?: () => void } | null)?.loseContext?.();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "WebGL failed.";
  }
}

export function CastHoldLab() {
  const [settings, setSettings] = useState<LabSettings>(TODAY);
  const [loaded, setLoaded] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [copied, setCopied] = useState(false);

  // The last settings on this device.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) setSettings(readSettings(JSON.parse(raw)));
    } catch {
      // Defaults.
    }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      // Not kept.
    }
  }, [settings, loaded]);

  // The desktop table, scaled to the width there is.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setScale(Math.min(1, element.clientWidth / W));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The table starts once the box is measured; the pixels it draws follow the size it is shown at.
  const [dpr, setDpr] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!loaded || scale <= 0 || dpr !== null) return;
    setProblem(glProblem());
    setDpr(Math.round(scale * (window.devicePixelRatio || 1) * 100) / 100);
  }, [loaded, scale, dpr]);

  // Nothing drawn while the page is hidden or the table is scrolled away.
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let seen = true;
    const send = () => setPaused(document.visibilityState === "hidden" || !seen);
    const observer = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      send();
    });
    observer.observe(element);
    document.addEventListener("visibilitychange", send);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", send);
    };
  }, []);

  // Loading: until the painted table has drawn its cards; then how long it took, or that it is still waiting.
  const [drawn, setDrawn] = useState(false);
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    if (dpr === null || drawn || problem) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const stage = (window as unknown as { __paintedStage?: { counts(): { cards: number } } }).__paintedStage;
      if (stage && stage.counts().cards > 4) setDrawn(true);
      setWaited(Math.round((Date.now() - started) / 1000));
    }, 400);
    return () => window.clearInterval(timer);
  }, [dpr, drawn, problem]);
  const [replay, setReplay] = useState(0);

  const set = (patch: Partial<LabSettings>) => setSettings((current) => ({ ...current, ...patch }));
  const variant = variantOf(settings.mode);
  const restart = () => setReplay((n) => n + 1);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(settings, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <main id="main" className="chl">
      <header className="chl-head">
        <h1 className="chl-title font-display">Cast hold</h1>
        <p className="chl-lede">Where the card waits while you pay for it. Pick a variant; the moment plays by itself.</p>
      </header>

      <nav className="chl-variants" aria-label="Held card while paying">
        {VARIANTS.map((one) => (
          <button key={one.mode} type="button" className={`chl-variant ${settings.mode === one.mode ? "is-on" : ""}`} aria-pressed={settings.mode === one.mode} onClick={() => set({ mode: one.mode, size: one.size })}>
            <span className="chl-letter">{one.letter}</span>
            <span className="chl-name">{one.title}</span>
          </button>
        ))}
      </nav>

      <div ref={box} className="chl-preview" style={{ height: scale > 0 ? Math.round(H * scale) : undefined }}>
        {/* Scaled down, the table is to watch: its pointer would land beside what is drawn. */}
        <div className="chl-frame" style={{ width: W, height: H, transform: `scale(${scale})`, pointerEvents: scale < 0.999 ? "none" : undefined }} aria-hidden={scale < 0.999 || undefined}>
          {dpr !== null && !problem && (
            <Fails>
              <LabTable settings={settings} paused={paused} dpr={dpr} replay={replay} box={{ width: W, height: H }} />
            </Fails>
          )}
        </div>
        {problem && <p className="chl-note chl-error">The table could not be drawn here: {problem}</p>}
        {!problem && !drawn && <p className="chl-note">{waited < 2 ? "Loading the table" : `Loading the table and the card pictures, ${waited} s`}</p>}
      </div>
      <p className="chl-caption">
        <span className="chl-caption-letter">{variant.letter}.</span> {variant.caption}
      </p>

      <details className="chl-controls">
        <summary>Controls</summary>
        <Choice label="Drop point" value={settings.drop} options={[["lands", "Over the lands"], ["empty", "Empty field"], ["creatures", "Over creatures"]]} onChange={(drop) => set({ drop })} />
        <Choice label="Gesture" value={settings.gesture} options={[["drag", "Drag and drop"], ["lift", "Lift and Cast"]]} onChange={(gesture) => set({ gesture })} />
        <Choice label="Board" value={settings.board} options={[["crowded", "Crowded"], ["packed", "Packed"], ["light", "Light"]]} onChange={(board) => set({ board })} />
        <Choice label="Words and Undo" value={settings.words} options={[["beside", "Beside"], ["above", "Above"], ["below", "Below"]]} onChange={(words) => set({ words })} />
        <Choice label="View" value={settings.view} options={[["above", "Seat"], ["across", "Across"]]} onChange={(view) => set({ view })} />
        <Choice label="Spell" value={settings.spell} options={[["Hellrider", "Creature"], ["Fiery Confluence", "Sorcery"], ["Lightning Bolt", "Instant with a target"]]} onChange={(spell) => set({ spell })} />
        <Choice label="Opponent responds" value={settings.response ? "yes" : "no"} options={[["no", "No"], ["yes", "Yes"]]} onChange={(answer) => set({ response: answer === "yes" })} />
        <label className="chl-row">
          <span className="chl-label">Card size while held</span>
          <span className="chl-slider">
            <input type="range" min={0.5} max={1.2} step={0.05} value={settings.size} onChange={(event) => set({ size: Number(event.target.value) })} />
            <span className="chl-num">{Math.round(settings.size * 100)}%</span>
          </span>
        </label>
        <label className="chl-row">
          <span className="chl-label">Payment waits</span>
          <span className="chl-slider">
            <input type="range" min={800} max={8000} step={200} value={settings.wait} onChange={(event) => set({ wait: Number(event.target.value) })} />
            <span className="chl-num">{(settings.wait / 1000).toFixed(1)} s</span>
          </span>
        </label>
        <div className="chl-row">
          <span className="chl-label">Presets</span>
          <div className="chl-options">
            {PRESETS.map(([name, preset]) => (
              <button key={name} type="button" className={std("quiet")} onClick={() => setSettings({ ...preset, drop: settings.drop, board: settings.board, view: settings.view, gesture: settings.gesture })}>
                {name}
              </button>
            ))}
          </div>
        </div>
        <div className="chl-row">
          <span className="chl-label">Loop</span>
          <div className="chl-options">
            <button type="button" className={std(settings.loop ? "primary" : "secondary")} aria-pressed={settings.loop} onClick={() => set({ loop: !settings.loop })}>
              {settings.loop ? "Looping" : "Once"}
            </button>
            <button type="button" className={std("secondary")} onClick={restart}>
              Play again
            </button>
            <button type="button" className={std("secondary")} onClick={copy}>
              {copied ? "Copied" : "Copy settings"}
            </button>
          </div>
        </div>
        <pre className="chl-json">{JSON.stringify(settings, null, 2)}</pre>
      </details>
    </main>
  );
}

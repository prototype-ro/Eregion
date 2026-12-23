"use client";

/*
 * Actions lab: how the table asks the player to act. One board driven by a scripted game (mock.ts) and one Settings
 * object; presets, controls, a side-by-side view of one question at a time, Copy settings, and localStorage.
 */

import "@/components/play/table/play-table.css";
import "./actions-lab.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Board, useSize } from "./Board";
import { MEMO, SCENES, hasTargets, type Memo, type Step } from "./mock";
import { COMPARE, PRESETS, TODAY, type Settings } from "./settings";

const STORE = "eregion-dev-actions-lab";

function load(): Settings {
  try {
    const raw = localStorage.getItem(STORE);
    return raw ? { ...TODAY, ...JSON.parse(raw) } : TODAY;
  } catch {
    return TODAY;
  }
}

function needsConfirm(settings: Settings, step: Step, id: string): boolean {
  if (settings.confirmWhen === "off") return false;
  if (settings.confirmWhen === "always") return true;
  const card = step.state.seats.find((seat) => seat.id === step.you)?.hand?.find((one) => one.id === id);
  return hasTargets(card);
}

// ---- Controls (the same three primitives as the other labs) ----

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (next: T) => void }) {
  return (
    <div>
      <p className="mb-1.5 text-xs text-muted">{label}</p>
      <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {options.map(([key, text]) => (
          <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)} className={`min-h-8 rounded-full border px-3 text-xs transition-colors ${value === key ? "border-ink bg-ink text-bg" : "border-line text-muted hover:text-ink"}`}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function Slide({ label, value, min, max, step = 1, unit = "", onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (next: number) => void }) {
  return (
    <label className="grid grid-cols-[84px_1fr_52px] items-center gap-2 text-xs">
      <span className="text-muted">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} className="accent-[var(--accent-text)]" />
      <span className="text-right font-mono tabular-nums">
        {value}
        {unit}
      </span>
    </label>
  );
}

function Flag({ label, value, onChange }: { label: string; value: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={value} onClick={() => onChange(!value)} className="flex min-h-8 w-full items-center justify-between gap-3 text-xs">
      <span className="text-muted">{label}</span>
      <span className={`relative h-5 w-9 rounded-full border transition-colors ${value ? "border-accent-text bg-accent" : "border-line bg-surface"}`}>
        <span className={`absolute top-0.5 size-3.5 rounded-full bg-ink transition-all ${value ? "left-[18px]" : "left-0.5"}`} />
      </span>
    </button>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-3 border-t border-line pt-3">
      <legend className="pr-2 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">{title}</legend>
      {children}
    </fieldset>
  );
}

// ---- The lab ----

export function ActionsLab() {
  const [s, setS] = useState<Settings>(TODAY);
  const [sceneKey, setSceneKey] = useState("cast");
  const [memo, setMemo] = useState<Memo>(MEMO);
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(false);
  const [bar, setBar] = useState(true);
  const [compare, setCompare] = useState<string>("off");
  const [copied, setCopied] = useState(false);
  const [ref, size] = useSize<HTMLDivElement>();

  useEffect(() => {
    // Saved settings load after the first paint so the server and client render the same page.
    const saved = load();
    const id = window.setTimeout(() => setS(saved), 0);
    return () => window.clearTimeout(id);
  }, []);

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setS((cur) => {
      const next = { ...cur, [key]: value };
      try {
        localStorage.setItem(STORE, JSON.stringify(next));
      } catch {}
      return next;
    });
  const apply = (next: Settings) => {
    setS(next);
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {}
  };

  const scene = SCENES.find((one) => one.key === sceneKey)!;
  const steps = useMemo(() => scene.build(memo), [scene, memo]);
  const index = Math.min(at, steps.length - 1);
  const step = steps[index];

  /** Lands on a step, skipping quiet triggers when the brief setting resolves them without asking. */
  const land = useCallback(
    (target: number, dir: number, list: Step[]) => {
      let i = Math.max(0, Math.min(list.length - 1, target));
      while (list[i] && list[i].ui.quiet && s.quietTriggers === "brief" && i + dir >= 0 && i + dir < list.length) i += dir;
      return i;
    },
    [s.quietTriggers],
  );
  const goLabel = useCallback(
    (label: string, list: Step[] = steps, from = index) => {
      const i = label === "next" ? from + 1 : list.findIndex((one) => one.label === label);
      if (i < 0 || i >= list.length) return false;
      setAt(land(i, i >= from ? 1 : -1, list));
      return true;
    },
    [steps, index, land],
  );

  const onEvent = (event: string): boolean => {
    if (event === "menu") return true;
    if (event.startsWith("modes:") && step.go.modes) {
      const next = { ...memo, modes: event.slice(6).split(",").filter(Boolean) };
      setMemo(next);
      return goLabel(step.go.modes, scene.build(next));
    }
    if (scene.key === "jace" && step.label === "abilities" && event.startsWith("answer:") && step.go[event]) {
      const next = { ...memo, jace: event.slice(7) };
      setMemo(next);
      return goLabel(step.go[event], scene.build(next));
    }
    const target = step.go[event];
    if (!target) return false;
    if (event.startsWith("drop:") && !s.dragPlay) return false;
    if (event.startsWith("card:")) {
      const next = steps.find((one) => one.label === target);
      if (next?.ui.phase === "chosen" && !needsConfirm(s, step, event.slice(5))) return goLabel(next.go.confirm);
    }
    return goLabel(target);
  };

  // Opponents answer by themselves after a moment.
  useEffect(() => {
    if (!s.autoplay || !step.auto || !step.go.next) return;
    const id = window.setTimeout(() => goLabel(step.go.next), step.auto);
    return () => window.clearTimeout(id);
  }, [s.autoplay, step, goLabel]);

  // Step keys: Alt plus arrows (plain arrows stay free for the board).
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (!event.altKey) return;
      if (event.key === "ArrowRight") setAt((cur) => land(Math.min(steps.length - 1, cur + 1), 1, steps));
      if (event.key === "ArrowLeft") setAt((cur) => land(Math.max(0, cur - 1), -1, steps));
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [steps, land]);

  // For the screenshot script: set scene, step, settings and the compare view from outside.
  useEffect(() => {
    (window as unknown as { __lab: unknown }).__lab = {
      scene: (key: string) => {
        setSceneKey(key);
        setAt(0);
      },
      step: (label: string) => setAt(Math.max(0, steps.findIndex((one) => one.label === label))),
      index: (i: number) => setAt(i),
      settings: (patch: Partial<Settings>) => setS((cur) => ({ ...cur, ...patch })),
      preset: (name: string) => {
        const found = PRESETS.find(([key]) => key === name);
        if (found) setS({ ...found[1], world: s.world });
      },
      compare: (key: string) => setCompare(key),
      bar: (on: boolean) => setBar(on),
      memo: (patch: Partial<Memo>) => setMemo((cur) => ({ ...cur, ...patch })),
      labels: () => steps.map((one) => one.label),
    };
  }, [steps, s.world]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(s, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  const narrowPage = size.w > 0 && size.w < 720;
  const cmp = compare !== "off" ? COMPARE[compare] : null;

  const compareSelect = (extra: string) => (
    <select aria-label="Side by side" value={compare} onChange={(event) => setCompare(event.target.value)} className={`min-h-9 rounded-full border border-line bg-bg px-3 text-xs ${extra}`}>
      <option value="off">Single board</option>
      {Object.entries(COMPARE).map(([key]) => (
        <option key={key} value={key}>
          Side by side: {key === "tokenStacks" ? "token stacks" : key === "pileStyle" ? "pile look" : key}
        </option>
      ))}
    </select>
  );
  const controls = (
    <div className="grid gap-4 p-4 text-ink">
      <div className="flex flex-wrap gap-1">
        {PRESETS.map(([name, preset]) => (
          <button key={name} type="button" onClick={() => apply({ ...preset, world: s.world })} className="min-h-8 rounded-full border border-line px-3 text-xs text-muted hover:text-ink">
            {name}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={copy} className="min-h-9 flex-1 rounded-full bg-ink px-4 text-xs text-bg">
          {copied ? "Copied" : "Copy settings"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-9 rounded-full border border-line px-4 text-xs text-muted hover:text-ink">
          Close
        </button>
      </div>
      <div className="flex flex-wrap gap-2 sm:hidden">
        {compareSelect("")}
        <button type="button" className="min-h-9 rounded-full border border-line px-3 text-xs text-muted" onClick={() => { setAt(0); setMemo(MEMO); setOpen(false); }}>
          Restart
        </button>
        <button type="button" className="min-h-9 rounded-full border border-line px-3 text-xs text-muted" onClick={() => { setBar(false); setOpen(false); }}>
          Hide bar
        </button>
      </div>
      <Group title="Play a card">
        <Seg label="Confirm style" value={s.confirm} options={[["lift", "A. Lift + confirm"], ["arm", "B. Arm + battlefield"], ["hold", "C. Press and hold"]]} onChange={(v) => set("confirm", v)} />
        <Seg label="Confirm when" value={s.confirmWhen} options={[["always", "Always"], ["targets", "Spells with targets"], ["off", "Off (today)"]]} onChange={(v) => set("confirmWhen", v)} />
        <Flag label="Drag to battlefield plays at once" value={s.dragPlay} onChange={(v) => set("dragPlay", v)} />
      </Group>
      <Group title="Choices">
        <Seg label="Where choices open" value={s.choices} options={[["at", "At the thing"], ["focus", "Centre focus"], ["side", "Side band (today)"]]} onChange={(v) => set("choices", v)} />
        <Seg label="Mana colours at a land" value={s.manaShape} options={[["arc", "Arc"], ["radial", "Ring"], ["row", "Row"]]} onChange={(v) => set("manaShape", v)} />
        <Seg label="Choose one or more" value={s.modePicker} options={[["all", "One picker, life summed"], ["oneByOne", "One per mode (today)"]]} onChange={(v) => set("modePicker", v)} />
      </Group>
      <Group title="Stack and resolving">
        <Seg label="Spotlight" value={s.spotlight} options={[["centre", "Centre"], ["stage", "Stage between rows"], ["column", "Right column (today)"]]} onChange={(v) => set("spotlight", v)} />
        <Slide label="Card size" value={s.spotSize} min={22} max={56} unit="%" onChange={(v) => set("spotSize", v)} />
        <Slide label="Board dim" value={s.dim} min={0} max={80} unit="%" onChange={(v) => set("dim", v)} />
        <Slide label="Linger" value={s.linger} min={800} max={6000} step={200} unit="ms" onChange={(v) => set("linger", v)} />
        <Flag label="Lines to targets" value={s.arrows} onChange={(v) => set("arrows", v)} />
        <Seg label="Triggers and responses" value={s.announce} options={[["banner", "Banner"], ["spot", "Spotlight only"], ["log", "Log only (today)"]]} onChange={(v) => set("announce", v)} />
        <Seg label="Triggers with no decision" value={s.quietTriggers} options={[["stop", "Stop and ask (today)"], ["brief", "Brief, no stop"]]} onChange={(v) => set("quietTriggers", v)} />
      </Group>
      <Group title="Hand">
        <Seg label="Hand count" value={s.handCount} options={[["corner", "Corner"], ["hand", "By the hand"], ["both", "Both"], ["off", "Off (today)"]]} onChange={(v) => set("handCount", v)} />
        <Seg label="Over seven" value={s.sizeAlert} options={[["line", "Count + warning line"], ["count", "Count only"], ["off", "Off"]]} onChange={(v) => set("sizeAlert", v)} />
        <Seg label="Discard to seven" value={s.discard} options={[["lift", "Lift in hand"], ["spread", "Spread over board"]]} onChange={(v) => set("discard", v)} />
      </Group>
      <Group title="Take back">
        <Seg label="Undo while casting" value={s.undo} options={[["band", "In the band"], ["spot", "Beside the card"], ["both", "Both"], ["off", "None (today)"]]} onChange={(v) => set("undo", v)} />
        <Slide label="Ask window" value={s.undoWindow} min={2} max={15} unit="s" onChange={(v) => set("undoWindow", v)} />
      </Group>
      <Group title="Tokens">
        <Seg label="Token stacks (per viewer)" value={s.tokenStacks} options={[["noncreature", "Stack non-creatures"], ["all", "Stack all"], ["spread", "Spread all (today)"]]} onChange={(v) => set("tokenStacks", v)} />
        <Seg label="Pile look" value={s.pileStyle} options={[["offset", "A. Offset pile"], ["numeral", "B. Numeral beside"], ["ribbon", "C. Ribbon"]]} onChange={(v) => set("pileStyle", v)} />
      </Group>
      <Group title="Board">
        <Seg label="World" value={s.world} options={[["drevan", "Drevan"], ["wasteland", "Wasteland"]]} onChange={(v) => set("world", v)} />
        <Flag label="Opponents answer by themselves" value={s.autoplay} onChange={(v) => set("autoplay", v)} />
        <Flag label="Keys beside answers" value={s.keys} onChange={(v) => set("keys", v)} />
      </Group>
    </div>
  );

  const btn = "min-h-9 rounded-full border border-line px-3 text-xs text-muted hover:text-ink disabled:opacity-40";
  const header = bar ? (
    <header className="flex-none border-b border-line bg-bg px-3 py-2 text-ink">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="hidden font-mono text-[11px] uppercase tracking-[0.14em] text-muted sm:inline">Actions lab</span>
        <label className="sr-only" htmlFor="al-scene">
          Scene
        </label>
        <select id="al-scene" value={sceneKey} onChange={(event) => { setSceneKey(event.target.value); setAt(0); }} className="min-h-9 max-w-[150px] rounded-full border border-line bg-bg px-3 text-xs sm:max-w-none">
          {SCENES.map((one) => (
            <option key={one.key} value={one.key}>
              {one.name}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1">
          <button type="button" className={btn} disabled={index === 0} onClick={() => setAt(land(index - 1, -1, steps))} aria-label="Previous step">
            Prev
          </button>
          <span className="min-w-14 text-center font-mono text-xs tabular-nums">
            {index + 1} / {steps.length}
          </span>
          <button type="button" className={btn} disabled={index >= steps.length - 1} onClick={() => setAt(land(index + 1, 1, steps))} aria-label="Next step">
            Next
          </button>
          <button type="button" className={`${btn} hidden sm:inline-block`} onClick={() => { setAt(0); setMemo(MEMO); }}>
            Restart
          </button>
        </div>
        {compareSelect("hidden sm:inline-block")}
        <button type="button" className={btn} aria-expanded={open} onClick={() => setOpen((cur) => !cur)}>
          Settings
        </button>
        <button type="button" className={`${btn} hidden sm:inline-block`} onClick={() => setBar(false)}>
          Hide bar
        </button>
      </div>
      <p className="line-clamp-3 pt-1.5 text-xs leading-snug text-muted sm:line-clamp-none">{step.caption}</p>
    </header>
  ) : null;

  let boards: React.ReactNode = null;
  if (size.w > 0 && size.h > 0) {
    if (cmp) {
      const cols = narrowPage ? 1 : cmp.values.length;
      const logical = narrowPage ? { w: 390, h: 720 } : { w: 1280, h: 800 };
      const colW = (size.w - (cols - 1) * 8) / cols;
      const scale = Math.min(colW / logical.w, narrowPage ? 1 : (size.h - 30) / logical.h);
      boards = (
        <div className="flex h-full w-full flex-wrap content-start justify-center gap-2 overflow-auto">
          {cmp.values.map(([value, name]) => (
            <div key={value} style={{ width: logical.w * scale }}>
              <p className="h-6 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">{name}</p>
              <div style={{ width: logical.w * scale, height: logical.h * scale, overflow: "hidden" }}>
                <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0", width: logical.w, height: logical.h }}>
                  <Board step={step} settings={{ ...s, [cmp.key]: value }} W={logical.w} H={logical.h} live={false} onEvent={() => true} />
                </div>
              </div>
            </div>
          ))}
        </div>
      );
    } else boards = <Board step={step} settings={s} W={size.w} H={size.h} live onEvent={onEvent} />;
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg" data-scene={sceneKey} data-step={step.label}>
      {header}
      <div className="relative min-h-0 flex-1">
        <div ref={ref} className="absolute inset-0">
          {boards}
        </div>
        {!bar && (
          <button type="button" onClick={() => setBar(true)} className="absolute left-1/2 top-1 z-[70] min-h-7 -translate-x-1/2 rounded-full border border-line bg-bg/70 px-3 text-[11px] text-muted opacity-60 hover:opacity-100">
            Lab bar
          </button>
        )}
        {open && (
          <aside className="absolute inset-y-0 left-0 z-[80] w-full overflow-auto border-r border-line bg-bg sm:w-[340px]" aria-label="Lab settings">
            {controls}
          </aside>
        )}
      </div>
    </div>
  );
}

"use client";

/*
 * Mulligan lab: a dedicated screen for the opening hand, in four variants, over the dimmed painted battlefield.
 * Everyone decides at the same time; you see where the others are without waiting on them. The flow follows the
 * London mulligan (CR 103.5): every hand is seven, you decide looking at seven, and only after keeping do you put N
 * on the bottom, N being your mulligans less one free mulligan in a game of three or more. Opening-hand actions
 * (CR 103.6) come after everyone keeps, in turn order. The data has the protocol's shapes (see mock.ts); answers
 * that would be sent are shown in the panel. Nothing here is wired to a game.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import "@/components/play/table/play-table.css";
import "./mulligan-lab.css";
import { WORLDS, worldVars } from "@/lib/play/worlds";
import type { Answer, Prompt } from "@/lib/play/protocol";
import { bandHeights, layout, RATIO, type Moment, type Pose, type Variant } from "./geometry";
import { bottomCount, bottomPrompt, COMMANDER, firstIsFree, firstSeat, HANDS, mulliganPrompt, openingPrompt, othersAt, seats, type LabCard, type Pregame } from "./mock";

// ---- Settings ----

interface Settings {
  variant: Variant;
  view: "one" | "compare";
  frame: "fill" | "phone";
  moment: Moment;
  world: "wasteland" | "drevan";
  players: number;
  /** Mulligans taken so far (each one deals the next mock hand). */
  taken: number;
  /** Percent of the size that fits. */
  size: number;
  spacing: number;
  /** Fan arc (A), stack scatter (C), lean into the ground (D). */
  arc: number;
  dim: number;
  light: number;
  motion: boolean;
  keys: boolean;
  commander: boolean;
  tabs: boolean;
  simulate: boolean;
}

const CURRENT: Settings = {
  variant: "today",
  view: "one",
  frame: "fill",
  moment: "keep",
  world: "wasteland",
  players: 4,
  taken: 0,
  size: 100,
  spacing: 50,
  arc: 50,
  dim: 0,
  light: 0,
  motion: true,
  keys: true,
  commander: true,
  tabs: true,
  simulate: false,
};

const LOOK = { dim: 68, light: 55 };
const PRESETS: Array<[string, Settings]> = [
  ["Today", CURRENT],
  ["A. Fan", { ...CURRENT, ...LOOK, variant: "fan", arc: 45, spacing: 55 }],
  ["B. Row", { ...CURRENT, ...LOOK, variant: "row", spacing: 40 }],
  ["C. Deck", { ...CURRENT, ...LOOK, variant: "deck", spacing: 50, arc: 40 }],
  ["D. Ground", { ...CURRENT, ...LOOK, variant: "ground", arc: 40, spacing: 45, dim: 58 }],
  ["Compare four", { ...CURRENT, ...LOOK, variant: "fan", view: "compare" }],
];

const VARIANTS: Array<[Variant, string, string]> = [
  ["today", "Today", "What the table does now: the hand stays low at the bottom edge and the question sits in the band."],
  ["fan", "A. Fan", "The seven held up in an arc in the middle of the dimmed field; the one under the pointer rises."],
  ["row", "B. Row", "A straight row, slightly overlapping; the card in focus grows and its name shows under it. Cards for the bottom drop into a shelf below."],
  ["deck", "C. Deck", "One card at a time, large, with the rest stacked behind it and a strip of all seven; flip through and decide card by card."],
  ["ground", "D. Ground", "The hand stands on the battlefield beside your library; cards for the bottom are tucked under the pile, in order."],
];
const MOMENTS: Array<[Moment, string]> = [
  ["keep", "Keep or mulligan"],
  ["bottom", "Bottom pick"],
  ["waiting", "Waiting"],
  ["reveal", "Opening hand"],
  ["game", "Into the game"],
];

const STORE = "eregion.dev.mulligan-lab.v1";

// ---- The lab ----

type Phase = "idle" | "gather" | "dealing";

export function MulliganLab() {
  const [s, setS] = useState<Settings>(CURRENT);
  const [panel, setPanel] = useState(true);
  const [bare, setBare] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [focus, setFocus] = useState(-1);
  const [phase, setPhase] = useState<Phase>("idle");
  const [stagger, setStagger] = useState(false);
  const [inspect, setInspect] = useState<{ card: LabCard; back: boolean } | null>(null);
  const [sent, setSent] = useState<string>("");
  const [clock, setClock] = useState(3000);
  const [flash, setFlash] = useState<{ text: string; key: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORE);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
      if (saved) setS({ ...CURRENT, ...(JSON.parse(saved) as Partial<Settings>) });
    } catch {}
    const params = new URLSearchParams(window.location.search);
    if (params.has("bare")) {
      setBare(true);
      setPanel(false);
    }
    if (window.innerWidth < 1100) setPanel(false);
    // Every hand a mulligan can deal, fetched ahead so a new hand never lands as blank faces.
    for (const card of [...HANDS.flat(), COMMANDER]) {
      for (const url of [card.image!.normal, card.image!.normal.replace("/normal/", "/small/"), card.image!.back]) {
        if (url) new Image().src = url;
      }
    }
  }, []);

  const save = (next: Settings) => {
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {}
    return next;
  };
  const set = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => setS((cur) => save({ ...cur, [key]: value })), []);
  const patch = useCallback((p: Partial<Settings>) => setS((cur) => save({ ...cur, ...p })), []);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  // The others decide on their own clock; with the simulation off the clock stays where it gives a mix of states.
  useEffect(() => {
    if (!s.simulate) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a fixed snapshot when the simulation is off
      setClock(3000);
      return;
    }
    setClock(0);
    const start = performance.now();
    const id = window.setInterval(() => setClock(performance.now() - start), 250);
    return () => window.clearInterval(id);
  }, [s.simulate]);

  // The hand: each mulligan deals the next mock hand. The opening-hand moment needs a hand that holds a Leyline.
  const dealt = HANDS[s.taken % HANDS.length];
  const forced = s.moment === "reveal" && !dealt.some((card) => card.opening && !chosen.includes(card.id));
  const hand = forced ? HANDS[0] : dealt;
  const chosenHere = forced ? [] : chosen.filter((id) => hand.some((card) => card.id === id));
  const n = bottomCount(s.taken, s.players);
  // Opening-hand actions and the game come only after everyone has kept.
  const others = useMemo(() => othersAt(s.players, s.moment === "reveal" || s.moment === "game" ? 1e9 : clock, s.players), [s.players, clock, s.moment]);
  const revealCard = hand.find((card) => card.opening && !chosenHere.includes(card.id)) ?? null;

  const prompt: Prompt | null =
    s.moment === "keep" ? mulliganPrompt(7, s.taken, s.players) : s.moment === "bottom" ? bottomPrompt(hand, n) : s.moment === "reveal" && revealCard ? openingPrompt(revealCard) : null;

  const send = (answer: Answer) => {
    if (!prompt) return;
    setSent(JSON.stringify({ t: "answer", id: prompt.id, answer }, null, 2));
  };
  const show = (text: string) => setFlash({ text, key: Math.random() });

  const keep = () => {
    if (s.moment !== "keep" || phase !== "idle") return;
    send({ kind: "mulligan", keep: true });
    setFocus(-1);
    if (n > 0) {
      setChosen([]);
      patch({ moment: "bottom" });
    } else {
      patch({ moment: "waiting" });
      show(`You keep ${hand.length}`);
    }
  };
  const mulligan = () => {
    if (s.moment !== "keep" || phase !== "idle" || s.taken >= 6) return;
    send({ kind: "mulligan", keep: false });
    setChosen([]);
    setFocus(-1);
    setInspect(null);
    if (!s.motion) {
      set("taken", s.taken + 1);
      return;
    }
    setPhase("gather");
    later(() => {
      set("taken", s.taken + 1);
      setPhase("dealing");
      later(() => {
        setStagger(true);
        setPhase("idle");
        later(() => setStagger(false), 1300);
      }, 40);
    }, 560);
  };
  const toggle = (id: string) => {
    if (s.moment !== "bottom") return;
    setChosen((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (cur.length >= n) return [...cur.slice(0, n - 1), id];
      return [...cur, id];
    });
  };
  const confirm = () => {
    if (s.moment !== "bottom" || chosenHere.length !== n) return;
    send({ kind: "pick", ids: chosenHere });
    patch({ moment: "waiting" });
    show(`You keep ${hand.length - n}`);
  };
  const answerReveal = (yes: boolean) => {
    if (s.moment !== "reveal") return;
    send({ kind: "yesNo", value: yes });
    toGame();
  };
  const toGame = () => {
    setStagger(true);
    later(() => setStagger(false), 1300);
    patch({ moment: "game" });
    show("The game begins");
  };
  const replay = () => {
    setChosen([]);
    setFocus(-1);
    setInspect(null);
    setSent("");
    setPhase("idle");
    patch({ moment: "keep", taken: 0 });
  };
  const setMoment = (moment: Moment) => {
    setInspect(null);
    setFocus(-1);
    if (moment === "bottom" && n === 0) patch({ moment, taken: firstIsFree(s.players) ? 2 : 1 });
    else patch({ moment });
    if (moment === "keep") setChosen([]);
  };

  // Simulated: once every other seat has kept, the opening-hand question (if any), then the game.
  const allKept = others.every((o) => o.status.kind === "kept");
  useEffect(() => {
    if (!s.simulate || s.moment !== "waiting" || !allKept) return;
    const id = window.setTimeout(() => {
      if (revealCard) setS((cur) => save({ ...cur, moment: "reveal" }));
      else {
        setStagger(true);
        setS((cur) => save({ ...cur, moment: "game" }));
      }
    }, 1400);
    return () => window.clearTimeout(id);
  }, [s.simulate, s.moment, allKept, revealCard]);

  // Keys: K keep, M mulligan, arrows move, Space chooses, Enter confirms or looks closer, I looks closer, F turns over.
  const keyState = useRef({ s, hand, focus, inspect, chosenHere, n });
  keyState.current = { s, hand, focus, inspect, chosenHere, n };
  const actions = useRef({ keep, mulligan, toggle, confirm, answerReveal });
  actions.current = { keep, mulligan, toggle, confirm, answerReveal };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".ml-panel") || target?.tagName === "INPUT" || event.metaKey || event.ctrlKey || event.altKey) return;
      const { s: st, hand: h, focus: f, inspect: ins, chosenHere: ch, n: need } = keyState.current;
      const a = actions.current;
      const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
      if (key === "H") return setPanel((p) => !p);
      if (ins) {
        if (key === "Escape" || key === "I" || key === "Enter") setInspect(null);
        if (key === "F" && ins.card.image?.back) setInspect({ ...ins, back: !ins.back });
        event.preventDefault();
        return;
      }
      const visible = h.map((_, i) => i).filter((i) => !(st.moment !== "keep" && st.moment !== "bottom" && ch.includes(h[i].id)));
      const move = (d: number) => {
        const at = visible.indexOf(f);
        const next = at < 0 ? (d > 0 ? visible[0] : visible[visible.length - 1]) : visible[(at + d + visible.length) % visible.length];
        setFocus(next);
      };
      if (key === "ArrowRight") move(1);
      else if (key === "ArrowLeft") move(-1);
      else if (key === "K") a.keep();
      else if (key === "M") a.mulligan();
      else if (key === "Y") a.answerReveal(true);
      else if (key === "N") a.answerReveal(false);
      else if (key === "I" && f >= 0) setInspect({ card: h[f], back: false });
      else if (key === " " && f >= 0 && st.moment === "bottom") a.toggle(h[f].id);
      else if (key === "Enter") {
        if (st.moment === "bottom" && ch.length === need) a.confirm();
        else if (f >= 0) setInspect({ card: h[f], back: false });
      } else if (/^[1-7]$/.test(key)) {
        const i = Number(key) - 1;
        if (i < h.length) {
          setFocus(i);
          if (st.moment === "bottom") a.toggle(h[i].id);
        }
      } else if (key === "Escape") setFocus(-1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A scripting hook for the screenshot checks.
  useEffect(() => {
    (window as unknown as { __mlab?: unknown }).__mlab = {
      patch: (p: Partial<Settings>) => setS((cur) => save({ ...cur, ...p })),
      choose: (indexes: number[]) => setChosen(indexes.map((i) => HANDS[s.taken % HANDS.length][i].id)),
      focus: (i: number) => setFocus(i),
      inspect: (i: number, back = false) => setInspect(i < 0 ? null : { card: i === 99 ? COMMANDER : hand[i], back }),
      keep,
      mulligan,
      confirm,
    };
  });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(s, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  const stageProps: StageProps = {
    s,
    variant: s.variant,
    hand,
    chosen: chosenHere,
    n,
    focus,
    setFocus,
    phase,
    stagger,
    others,
    inspect,
    setInspect,
    flash,
    revealCard,
    allKept,
    on: { keep, mulligan, toggle, confirm, clear: () => setChosen([]), answerReveal },
  };

  return (
    <main className="ml-root">
      {panel && !bare && (
        <aside className="ml-panel" aria-label="Lab controls">
          <div className="flex items-baseline justify-between pb-2">
            <h1 className="text-sm">Mulligan lab</h1>
            <button type="button" className="text-xs text-muted underline" onClick={() => setPanel(false)}>
              Hide (H)
            </button>
          </div>
          <fieldset>
            <legend>Presets</legend>
            <div className="ml-seg">
              {PRESETS.map(([name, preset]) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={JSON.stringify({ ...preset, moment: s.moment, taken: s.taken, players: s.players, world: s.world }) === JSON.stringify(s)}
                  onClick={() => {
                    patch({ ...preset, moment: s.moment, taken: s.taken, players: s.players, world: s.world });
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Variant</legend>
            <Seg value={s.variant} options={VARIANTS.map(([key, name]) => [key, name])} onChange={(v) => set("variant", v)} />
            <p className="text-muted leading-snug">{VARIANTS.find(([key]) => key === s.variant)?.[2]}</p>
            <Seg value={s.view} options={[["one", "One"], ["compare", "Compare four"]]} onChange={(v) => set("view", v)} />
            <Seg value={s.frame} options={[["fill", "Fill"], ["phone", "Phone 390"]]} onChange={(v) => set("frame", v)} />
          </fieldset>
          <fieldset>
            <legend>Moment</legend>
            <Seg value={s.moment} options={MOMENTS} onChange={setMoment} />
            <div className="flex gap-2">
              <button type="button" className="ml-btn" onClick={replay}>
                Start over
              </button>
              <button type="button" className="ml-btn" onClick={() => patch({ simulate: !s.simulate })}>
                {s.simulate ? "Stop the others" : "Let the others play"}
              </button>
            </div>
          </fieldset>
          <fieldset>
            <legend>Game</legend>
            <Slide label="Players" value={s.players} min={2} max={8} onChange={(v) => set("players", v)} />
            <Slide label="Mulligans" value={s.taken} min={0} max={6} onChange={(v) => set("taken", v)} />
            <p className="text-muted leading-snug">
              {firstIsFree(s.players) ? "Three or more players: the first mulligan is free." : "Two players: every mulligan counts."} After keeping, {n} {n === 1 ? "card goes" : "cards go"} to the bottom.
            </p>
            <Seg value={s.world} options={WORLDS.map((w) => [w.key as Settings["world"], w.name])} onChange={(v) => set("world", v)} />
          </fieldset>
          <fieldset>
            <legend>Cards</legend>
            <Slide label="Size" value={s.size} min={60} max={140} unit="%" onChange={(v) => set("size", v)} />
            <Slide label="Spacing" value={s.spacing} min={0} max={100} onChange={(v) => set("spacing", v)} />
            <Slide label={s.variant === "ground" ? "Lean" : s.variant === "deck" ? "Scatter" : "Arc"} value={s.arc} min={0} max={100} onChange={(v) => set("arc", v)} />
            <Flag label="Hanging tabs" value={s.tabs} onChange={(v) => set("tabs", v)} />
            <Flag label="Commander beside" value={s.commander} onChange={(v) => set("commander", v)} />
          </fieldset>
          <fieldset>
            <legend>Light</legend>
            <Slide label="Dim field" value={s.dim} min={0} max={95} unit="%" onChange={(v) => set("dim", v)} />
            <Slide label="Light pool" value={s.light} min={0} max={100} onChange={(v) => set("light", v)} />
            <Flag label="Motion" value={s.motion} onChange={(v) => set("motion", v)} />
            <Flag label="Show keys" value={s.keys} onChange={(v) => set("keys", v)} />
          </fieldset>
          <fieldset>
            <legend>Keep these</legend>
            <button type="button" className="ml-btn" onClick={copy}>
              {copied ? "Copied" : "Copy settings"}
            </button>
            <p className="text-muted leading-snug">K keep, M mulligan, arrows move, Space or 1 to 7 choose, Enter confirms, I looks closer, F turns a card over, H hides this panel. On touch: tap to choose, hold to look closer.</p>
          </fieldset>
          <fieldset>
            <legend>Last answer sent</legend>
            <pre className="ml-sent">{sent || "Nothing yet."}</pre>
            <pre className="ml-sent">{prompt ? JSON.stringify({ t: "prompt", prompt }, null, 2) : "No prompt open."}</pre>
          </fieldset>
        </aside>
      )}
      <div className="ml-main">
        {s.view === "compare" ? (
          <div className="ml-grid">
            {(["fan", "row", "deck", "ground"] as const).map((variant) => (
              <div className="ml-cell" key={variant}>
                <p>{VARIANTS.find(([key]) => key === variant)?.[1]}</p>
                <div style={{ position: "relative", flex: 1, minHeight: 0 }}>
                  <Scaled w={s.frame === "phone" ? 390 : 1440} h={s.frame === "phone" ? 844 : 900}>
                    <Stage {...stageProps} variant={variant} />
                  </Scaled>
                </div>
              </div>
            ))}
          </div>
        ) : s.frame === "phone" ? (
          <Scaled w={390} h={844}>
            <Stage {...stageProps} />
          </Scaled>
        ) : (
          <Stage {...stageProps} fill />
        )}
        {!panel && !bare && (
          <button type="button" className="ml-lab-toggle" style={{ color: "#efe9dd" }} onClick={() => setPanel(true)}>
            Lab (H)
          </button>
        )}
      </div>
    </main>
  );
}

/** A stage drawn at a fixed screen size (a phone, a wide screen) and scaled to fit the space it is given. */
function Scaled({ w, h, children }: { w: number; h: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const fit = () => setScale(Math.min(1, (parent.clientWidth - 8) / w, (parent.clientHeight - 8) / h));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [w, h]);
  return (
    <div ref={ref} className="ml-phone" style={{ width: w, height: h, transform: `translate(-50%, -50%) scale(${scale})` }}>
      <div style={{ position: "absolute", inset: 0, display: "flex" }}>{children}</div>
    </div>
  );
}

// ---- One screen ----

interface StageProps {
  s: Settings;
  variant: Variant;
  hand: LabCard[];
  chosen: string[];
  n: number;
  focus: number;
  setFocus: (i: number) => void;
  phase: Phase;
  stagger: boolean;
  others: Array<{ seat: ReturnType<typeof seats>[number]; status: Pregame }>;
  inspect: { card: LabCard; back: boolean } | null;
  setInspect: (value: { card: LabCard; back: boolean } | null) => void;
  flash: { text: string; key: number } | null;
  revealCard: LabCard | null;
  allKept: boolean;
  fill?: boolean;
  on: { keep: () => void; mulligan: () => void; toggle: (id: string) => void; confirm: () => void; clear: () => void; answerReveal: (yes: boolean) => void };
}

const SHADOW: Record<Settings["world"], { sx: number; sy: number; sheen: number }> = {
  wasteland: { sx: 0, sy: 16, sheen: 178 },
  drevan: { sx: 12, sy: 11, sheen: 128 },
};

function Stage(props: StageProps) {
  const { s, variant, hand, chosen, n, focus, setFocus, phase, stagger, others, inspect, setInspect, on } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ W: 0, H: 0 });
  const [hover, setHover] = useState(-1);
  const press = useRef<{ timer: number; fired: boolean }>({ timer: 0, fired: false });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setSize({ W: el.clientWidth, H: el.clientHeight });
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const world = WORLDS.find((w) => w.key === s.world) ?? WORLDS[0];
  const plate = world.plates.find((p) => p.key === "across") ?? world.plates[0];
  const box = bandHeights(size.W || 1, size.H || 1);
  const moment = s.moment;
  const order = hand.map((card) => chosen.indexOf(card.id));
  const revealIndex = props.revealCard ? hand.findIndex((card) => card.id === props.revealCard!.id) : -1;
  // The deck variant always has a front card: the focused one, or the first still in hand once the bottom cards left.
  const keptIdx = hand.map((_, i) => i).filter((i) => !(chosen.includes(hand[i].id) && (moment === "waiting" || moment === "reveal")));
  const focusIndex =
    moment === "game" ? -1 : variant !== "deck" ? focus : moment === "reveal" && revealIndex >= 0 ? revealIndex : keptIdx.includes(focus) ? focus : keptIdx[0];
  const out = layout({
    variant,
    moment,
    box,
    count: hand.length,
    order,
    focus: moment === "reveal" ? revealIndex : focusIndex,
    hover: moment === "reveal" ? -1 : hover,
    reveal: revealIndex,
    size: s.size / 100,
    spacing: s.spacing / 100,
    arc: s.arc / 100,
    commander: s.commander,
    gather: phase === "gather",
    dealing: phase === "dealing",
  });
  const shadow = SHADOW[s.world];
  const firstId = firstSeat(s.players);
  const all = seats(s.players);
  const first = all.find((seat) => seat.id === firstId)!;
  const dim = moment === "game" ? 0.08 : s.dim / 100;
  const keptCount = hand.length - n;

  const stageStyle = {
    ...worldVars(world),
    "--sx": `${shadow.sx}px`,
    "--sy": `${shadow.sy}px`,
    "--sheen-angle": `${shadow.sheen}deg`,
    ...(props.fill ? { position: "absolute", inset: 0 } : {}),
    ...(!props.fill ? { flex: 1, minHeight: 0 } : {}),
  } as CSSProperties;

  const onCard = (i: number) => {
    if (press.current.fired) {
      press.current.fired = false;
      return;
    }
    const card = hand[i];
    if (moment === "bottom") {
      if (variant === "deck" && i !== focusIndex) return setFocus(i);
      setFocus(i);
      on.toggle(card.id);
      return;
    }
    if (variant === "deck" && i !== focusIndex && moment === "keep") return setFocus(i);
    setFocus(i);
    setInspect({ card, back: false });
  };
  const holdStart = (event: ReactPointerEvent, card: LabCard) => {
    if (event.pointerType === "mouse") return;
    press.current.fired = false;
    window.clearTimeout(press.current.timer);
    press.current.timer = window.setTimeout(() => {
      press.current.fired = true;
      setInspect({ card, back: false });
    }, 480);
  };
  const holdEnd = () => window.clearTimeout(press.current.timer);

  const deciding = others.filter((o) => o.status.kind !== "kept");
  const stateText = (status: Pregame, short = box.narrow) =>
    status.kind === "kept"
      ? `Kept ${status.count}`
      : status.kind === "bottom"
        ? short
          ? `Bottom ${status.count}`
          : `${status.count} to the bottom`
        : status.kind === "revealing"
          ? "Opening hand"
          : status.taken > 0
            ? short
              ? `Mulligan ${status.taken}`
              : `Mulligan ${status.taken}, deciding`
            : "Deciding";

  return (
    <div ref={ref} className="ml-stage" data-narrow={box.narrow} data-motion={s.motion} data-keys={s.keys} style={stageStyle}>
      <div className="ml-plate" style={{ backgroundImage: `url(${plate.plate})` }} />
      <div
        className="ml-dim"
        style={{ background: `radial-gradient(ellipse at 50% 52%, rgba(${world.deep.join(",")}, ${dim * 0.82}) 0%, rgba(${world.deep.join(",")}, ${Math.min(0.98, dim * 1.18)}) 78%)` }}
      />
      {size.W > 0 && (
        <div
          className="ml-pool"
          style={{
            width: out.centre.r * 2,
            height: out.centre.r * 1.25,
            transform: `translate(${out.centre.x - out.centre.r}px, ${out.centre.y - out.centre.r * 0.62}px)`,
            background: `radial-gradient(closest-side, color-mix(in srgb, ${world.accent} ${Math.round(s.light * 0.24)}%, transparent), color-mix(in srgb, ${world.accent} ${Math.round(s.light * 0.08)}%, transparent) 55%, transparent)`,
            opacity: moment === "game" || variant === "today" ? 0 : 1,
          }}
        />
      )}

      {size.W > 0 && (
        <>
          {out.pile && <Pile pose={out.pile} count={92} tabs={s.tabs} />}
          {out.shelf && (
            <div className="ml-shelf ml-caps" style={{ left: out.shelf.x, top: out.shelf.y - 8, width: out.shelf.w }}>
              <span style={{ opacity: 0.7 }}>Bottom of library</span>
            </div>
          )}
          {hand.map((card, i) => {
            const pose = out.cards[i];
            const pick = order[i];
            const tab = tabFor(card, i, pick, moment, s, box.narrow, variant);
            return (
              <Card
                key={card.id}
                card={card}
                pose={pose}
                delay={stagger ? i * 0.07 : 0}
                pressed={moment === "bottom" ? pick >= 0 : undefined}
                label={`${card.name}${pick >= 0 && moment === "bottom" ? `, going to the bottom, number ${pick + 1}` : ""}`}
                tab={s.tabs ? tab : null}
                onClick={() => onCard(i)}
                onEnter={(event) => event.pointerType === "mouse" && setHover(i)}
                onLeave={() => setHover((h) => (h === i ? -1 : h))}
                onHold={(event) => holdStart(event, card)}
                onHoldEnd={holdEnd}
                onContext={() => setInspect({ card, back: false })}
                onFocus={() => setFocus(i)}
              />
            );
          })}
          {out.commander && (
            <>
              <Card card={COMMANDER} pose={out.commander} delay={0} label={`${COMMANDER.name}, your commander`} tab={null} onClick={() => setInspect({ card: COMMANDER, back: false })} />
              {moment !== "game" && variant !== "today" && (
                <div
                  className="ml-cmd-label ml-caps"
                  style={
                    box.narrow
                      ? { left: out.commander.x + out.commander.w / 2 + 12, top: out.commander.y - 18, width: box.W - out.commander.x - out.commander.w / 2 - 24 }
                      : { left: out.commander.x - out.commander.w / 2, top: out.commander.y - (out.commander.w * RATIO) / 2 - 26, width: out.commander.w + 40 }
                  }
                >
                  <span style={{ opacity: 0.6 }}>Commander</span>
                  {box.narrow && <div style={{ textTransform: "none", letterSpacing: 0, fontSize: 14, paddingTop: 4 }}>{COMMANDER.name}</div>}
                </div>
              )}
            </>
          )}
          {variant === "row" && out.info && focus >= 0 && moment !== "game" && (
            <div className="ml-info" style={{ left: out.info.x, top: out.info.y, width: out.info.w }}>
              <div className="ml-info-name">{hand[focus].name}</div>
              <div className="ml-info-detail">
                {hand[focus].typeLine}
                {hand[focus].manaCost && <span className="ml-mono"> {hand[focus].manaCost}</span>}
                {hand[focus].backName && <span>. Other face: {hand[focus].backName}</span>}
              </div>
            </div>
          )}
          {variant === "deck" && moment !== "game" && out.info && <DeckInfo {...props} focusIndex={focusIndex} info={out.info} />}
          {variant === "deck" && moment !== "game" && out.strip && (
            <div className="ml-strip" style={{ left: out.strip.x, top: out.strip.y, gap: out.strip.gap }}>
              {hand.map((card, i) => {
                const gone = chosen.includes(card.id) && (moment === "waiting" || moment === "reveal");
                if (gone) return null;
                return (
                  <button
                    key={card.id}
                    type="button"
                    className="ml-thumb"
                    data-current={i === focusIndex}
                    data-chosen={order[i] >= 0 && moment === "bottom"}
                    aria-label={`Show ${card.name}`}
                    style={{ width: out.strip!.w, height: out.strip!.w * RATIO }}
                    onClick={() => setFocus(i)}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- Scryfall pictures, as the table loads them */}
                    <img src={card.image!.normal.replace("/normal/", "/small/")} alt="" draggable={false} />
                    {order[i] >= 0 && moment === "bottom" && (
                      <span className="ml-tab" data-lit="true">
                        <span className="ml-mono">{order[i] + 1}</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {variant === "deck" && out.arrows && (moment === "keep" || moment === "bottom") && (
            <>
              <button type="button" className="play-sign ml-arrow" style={{ left: out.arrows.left, top: out.arrows.y }} aria-label="Previous card" onClick={() => setFocus((focusIndex - 1 + hand.length) % hand.length)}>
                <Caret dir={-1} />
              </button>
              <button type="button" className="play-sign ml-arrow" style={{ left: out.arrows.right, top: out.arrows.y }} aria-label="Next card" onClick={() => setFocus((focusIndex + 1) % hand.length)}>
                <Caret dir={1} />
              </button>
            </>
          )}
          {variant === "deck" && <Swipe moment={moment} onSwipe={(d) => setFocus((focusIndex + d + hand.length) % hand.length)} />}
        </>
      )}

      {/* ---- Top band ---- */}
      <header className="ml-top">
        <div className="ml-top-line">
          <div className="ml-title ml-caps">
            {moment === "game" ? (
              <>
                <b>Turn 1</b>
                <span className="ml-title-note">{first.name}</span>
              </>
            ) : (
              <>
                <b>Opening hands</b>
                <span className="ml-title-note">
                  {first.name} plays first{s.players === 2 ? ", without drawing on turn 1" : ""}
                </span>
              </>
            )}
          </div>
          {moment !== "game" && (
            <div className="ml-others" role="list" aria-label="The other players">
              {others.map(({ seat, status }) => (
                <div key={seat.id} role="listitem" className="ml-seat" data-kept={status.kind === "kept"} data-first={seat.id === firstId}>
                  <span className="ml-seat-name">{seat.name}</span>
                  <Ticks status={status} />
                  <span className="ml-seat-state ml-caps">{stateText(status)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* ---- Bottom band: the question ---- */}
      {moment !== "game" && (
        <footer className="ml-bottom" aria-busy={phase !== "idle"}>
          {moment === "waiting" && !box.narrow && (
            <div className="ml-progress">
              {others.map(({ seat, status }) => (
                <div key={seat.id}>
                  <span className="ml-caps" style={{ opacity: 0.6 }}>
                    {seat.name}
                  </span>
                  <span style={{ display: "flex", alignItems: "center", gap: 8, color: status.kind === "kept" ? "var(--w-accent)" : undefined }}>
                    <Ticks status={status} />
                    <span style={{ fontSize: 13, opacity: status.kind === "kept" ? 1 : 0.7 }}>{stateText(status)}</span>
                  </span>
                </div>
              ))}
            </div>
          )}
          <Ask {...props} keptCount={keptCount} deciding={deciding.map((o) => o.seat.name)} first={first.name} />
        </footer>
      )}

      {props.flash && moment !== "keep" && moment !== "bottom" && (
        <div key={props.flash.key} className="ml-flash">
          {props.flash.text}
        </div>
      )}

      {inspect && <Inspect inspect={inspect} setInspect={setInspect} box={box} />}
    </div>
  );
}

function tabFor(card: LabCard, i: number, pick: number, moment: Moment, s: Settings, narrow: boolean, variant: Variant): React.ReactNode {
  if (moment === "game" || variant === "deck") return null;
  if (moment === "bottom" && pick >= 0)
    return (
      <span className="ml-tab" data-lit="true">
        Bottom <span className="ml-mono">{pick + 1}</span>
      </span>
    );
  if (moment === "reveal" && card.opening)
    return (
      <span className="ml-tab" data-lit="true">
        Opening hand
      </span>
    );
  const key = s.keys && !narrow && (moment === "keep" || moment === "bottom");
  const faces = card.image?.back;
  if (!key && !faces) return null;
  return (
    <span className="ml-tab">
      {key && <span className="ml-mono ml-quiet">{i + 1}</span>}
      {faces && <span>Two faces</span>}
    </span>
  );
}

function Ask(props: StageProps & { keptCount: number; deciding: string[]; first: string }) {
  const { s, variant, n, chosen, on, phase, keptCount, deciding } = props;
  const nextN = bottomCount(s.taken + 1, s.players);
  const free = firstIsFree(s.players) && s.taken === 0;

  if (variant === "today" && s.moment === "keep") {
    return (
      <div className="ml-ask">
        <div className="ml-ask-title">Mulligan with 7 cards</div>
        <div className="ml-ask-detail">Choose to keep or take a mulligan.</div>
        <div className="ml-answers">
          <Act k="M" onClick={on.mulligan}>
            Mulligan
          </Act>
          <Act main k="K" onClick={on.keep}>
            Keep
          </Act>
        </div>
      </div>
    );
  }
  if (s.moment === "keep") {
    return (
      <div className="ml-ask">
        <div className="ml-ask-title">{s.taken === 0 ? "Your opening hand" : `Mulligan ${s.taken}: seven new cards`}</div>
        <div className="ml-ask-detail">{n === 0 ? "Keep, and all seven stay in your hand." : `Keep, then put ${n} of these seven on the bottom and play with ${7 - n}.`}</div>
        <div className="ml-ask-detail">
          {free ? "Mulligan: shuffle, draw seven new cards. Your first mulligan is free." : `Mulligan: shuffle, draw seven new cards, and put ${nextN} on the bottom when you keep.`}
        </div>
        <div className="ml-answers">
          <Act k="M" onClick={on.mulligan} disabled={phase !== "idle" || s.taken >= 6}>
            {free ? "Mulligan, free" : "Mulligan"}
          </Act>
          <Act main k="K" onClick={on.keep} disabled={phase !== "idle"}>
            {n === 0 ? "Keep 7" : `Keep 7, bottom ${n}`}
          </Act>
        </div>
      </div>
    );
  }
  if (s.moment === "bottom") {
    const left = n - chosen.length;
    return (
      <div className="ml-ask">
        <div className="ml-ask-title">
          Put {n} on the bottom of your library
        </div>
        <div className="ml-ask-detail">
          {left > 0 ? `Choose ${left} more. ` : `Ready. `}
          {n > 1 ? "They go under your library in the order you choose them." : `You play with ${7 - n}.`}
        </div>
        <div className="ml-answers">
          <Act onClick={on.clear} disabled={chosen.length === 0}>
            Clear
          </Act>
          <Act main k="Enter" onClick={on.confirm} disabled={chosen.length !== n}>
            {`Put ${n} on the bottom`}
          </Act>
        </div>
      </div>
    );
  }
  if (s.moment === "waiting") {
    return (
      <div className="ml-ask">
        <div className="ml-ask-title">You keep {keptCount}</div>
        <div className="ml-ask-detail">
          {deciding.length === 0 ? "Everyone has kept. The game begins." : `Waiting for ${list(deciding)}. You can still look at your hand.`}
        </div>
      </div>
    );
  }
  // Opening-hand actions, in turn order from the first player.
  const card = props.revealCard;
  const order = turnOrder(s.players);
  const me = order.indexOf("Aldis");
  return (
    <div className="ml-ask">
      <div className="ml-ask-title">{card ? `Begin the game with ${card.name} on the battlefield?` : "No opening-hand cards"}</div>
      <div className="ml-ask-detail">
        Everyone has kept. Opening-hand cards go in turn order: {order.slice(0, me).length ? `${list(order.slice(0, me))} chose, now you.` : "you are first."}
      </div>
      {card && (
        <div className="ml-answers">
          <Act k="N" onClick={() => on.answerReveal(false)}>
            Keep it in hand
          </Act>
          <Act main k="Y" onClick={() => on.answerReveal(true)}>
            Put it onto the battlefield
          </Act>
        </div>
      )}
    </div>
  );
}

function DeckInfo(props: StageProps & { focusIndex: number; info: { x: number; y: number; w: number } }) {
  const { hand, focusIndex, chosen, s, on, info } = props;
  const card = hand[focusIndex];
  if (!card) return null;
  const pick = chosen.indexOf(card.id);
  return (
    <div className="ml-info" style={{ left: info.x, top: info.y, width: info.w }}>
      {s.moment === "bottom" ? (
        <div className="ml-answers">
          <Act onClick={() => pick >= 0 && on.toggle(card.id)} pressed={pick < 0}>
            Keep in hand
          </Act>
          <Act k="Space" onClick={() => pick < 0 && on.toggle(card.id)} pressed={pick >= 0}>
            {pick >= 0 ? `Bottom ${pick + 1}` : "To the bottom"}
          </Act>
        </div>
      ) : (
        <>
          <div className="ml-info-name">
            {s.moment === "keep" && (
              <span className="ml-mono" style={{ opacity: 0.5, marginRight: 10 }}>
                {focusIndex + 1}/{hand.length}
              </span>
            )}
            {card.name}
          </div>
          <div className="ml-info-detail">
            {card.typeLine}
            {card.backName && <span>. Other face: {card.backName}</span>}
          </div>
        </>
      )}
    </div>
  );
}

function Act({ children, main, k, onClick, disabled, pressed }: { children: React.ReactNode; main?: boolean; k?: string; onClick: () => void; disabled?: boolean; pressed?: boolean }) {
  return (
    <button type="button" className="play-act" data-main={main ? "true" : undefined} aria-pressed={pressed} onClick={onClick} disabled={disabled}>
      <span className="play-act-label">{children}</span>
      {k && <span className="play-key">{k}</span>}
    </button>
  );
}

function Ticks({ status }: { status: Pregame }) {
  const count = status.kind === "kept" ? status.count : 7;
  const deciding = status.kind !== "kept";
  return (
    <span className="ml-ticks" data-deciding={deciding} aria-hidden="true">
      {Array.from({ length: 7 }, (_, i) => (
        <i key={i} data-on={!deciding && i < count} style={{ "--i": i, opacity: !deciding && i >= count ? 0.12 : undefined } as CSSProperties} />
      ))}
    </span>
  );
}

function Card({
  card,
  pose,
  delay,
  pressed,
  label,
  tab,
  onClick,
  onEnter,
  onLeave,
  onHold,
  onHoldEnd,
  onContext,
  onFocus,
}: {
  card: LabCard;
  pose: Pose;
  delay: number;
  pressed?: boolean;
  label: string;
  tab: React.ReactNode;
  onClick: () => void;
  onEnter?: (event: ReactPointerEvent) => void;
  onLeave?: () => void;
  onHold?: (event: ReactPointerEvent) => void;
  onHoldEnd?: () => void;
  onContext?: () => void;
  onFocus?: () => void;
}) {
  const h = pose.w * RATIO;
  const style = {
    width: pose.w,
    height: h,
    zIndex: pose.z,
    transform: `translate3d(${pose.x - pose.w / 2}px, ${pose.y - h / 2}px, 0) perspective(1400px) rotateX(${pose.tilt}deg) rotate(${pose.rot}deg) scale(${pose.scale})`,
    "--lift": pose.lift,
    "--dim": pose.dim,
    "--w": `${pose.w}px`,
    "--delay": `${delay}s`,
    "--tab-scale": Math.max(0.75, Math.min(1, pose.w / 150)),
  } as CSSProperties;
  return (
    <button
      type="button"
      className="ml-card"
      style={style}
      data-flip={pose.flip}
      data-gone={pose.gone}
      aria-pressed={pressed}
      aria-label={label}
      tabIndex={pose.gone ? -1 : 0}
      onClick={onClick}
      onPointerEnter={onEnter}
      onPointerLeave={() => {
        onLeave?.();
        onHoldEnd?.();
      }}
      onPointerDown={onHold}
      onPointerUp={onHoldEnd}
      onPointerCancel={onHoldEnd}
      onFocus={onFocus}
      onContextMenu={(event) => {
        event.preventDefault();
        onContext?.();
      }}
    >
      <span className="ml-inner">
        <span className="ml-face">
          {/* eslint-disable-next-line @next/next/no-img-element -- Scryfall pictures, as the table loads them */}
          <img src={pose.w < 120 ? card.image!.normal.replace("/normal/", "/small/") : card.image!.normal} alt="" draggable={false} decoding="async" />
          <span className="ml-sheen" />
          <span className="ml-shade" />
        </span>
        <span className="ml-face ml-back">
          <span>Eregion</span>
        </span>
      </span>
      {!pose.flip && tab}
    </button>
  );
}

function Pile({ pose, count, tabs }: { pose: Pose; count: number; tabs: boolean }) {
  const h = pose.w * RATIO;
  return (
    <div
      className="ml-pile"
      style={
        {
          width: pose.w,
          height: h,
          zIndex: pose.z,
          transform: `translate3d(${pose.x - pose.w / 2}px, ${pose.y - h / 2}px, 0) perspective(1400px) rotateX(${pose.tilt}deg)`,
          "--w": `${pose.w}px`,
        } as CSSProperties
      }
    >
      {[5, 4, 3, 2, 1].map((d) => (
        <i key={d} style={{ transform: `translate(${d * 0.6}px, ${d * 1.4}px)`, opacity: 1 - d * 0.08 }} />
      ))}
      <span className="ml-face ml-back" style={{ transform: "none", "--lift": 0.06 } as CSSProperties}>
        <span>Eregion</span>
      </span>
      {tabs && (
        <span className="ml-caps" style={{ position: "absolute", bottom: "100%", left: 0, paddingBottom: 8, whiteSpace: "nowrap", opacity: 0.7 }}>
          Library <span className="ml-mono">{count}</span>
        </span>
      )}
    </div>
  );
}

function Inspect({ inspect, setInspect, box }: { inspect: { card: LabCard; back: boolean }; setInspect: (v: { card: LabCard; back: boolean } | null) => void; box: ReturnType<typeof bandHeights> }) {
  const { card, back } = inspect;
  const h = box.narrow ? Math.min(box.H - 300, (box.W - 28) * RATIO) : Math.min(box.H * 0.84, 720);
  const w = h / RATIO;
  const src = back && card.image?.back ? card.image.back : card.image!.normal;
  return (
    <div className="ml-inspect" role="dialog" aria-label={card.name} onClick={() => setInspect(null)}>
      <div className="ml-inspect-card" style={{ width: w, height: h }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- Scryfall pictures, as the table loads them */}
        <img src={src} alt={back && card.backName ? card.backName : card.name} draggable={false} />
      </div>
      <div className="ml-inspect-text" onClick={(event) => event.stopPropagation()}>
        <div style={{ fontSize: 20 }}>{back && card.backName ? card.backName : card.name}</div>
        <div className="ml-caps" style={{ opacity: 0.6 }}>
          {back && card.backName ? (
            `Other face of ${card.name}`
          ) : (
            <>
              {card.isCommander ? "Commander · " : ""}
              {card.typeLine} {card.manaCost && <span className="ml-mono">{card.manaCost}</span>}
            </>
          )}
        </div>
        {card.opening && <div style={{ fontSize: 13, opacity: 0.75 }}>{card.opening}</div>}
        <div className="ml-answers">
          {card.image?.back && (
            <Act k="F" onClick={() => setInspect({ card, back: !back })}>
              {back ? "Front face" : "Turn over"}
            </Act>
          )}
          <Act k="Esc" onClick={() => setInspect(null)}>
            Close
          </Act>
        </div>
      </div>
    </div>
  );
}

/** Swipes left and right over the deck variant's front card. Pointer only, no layout of its own. */
function Swipe({ moment, onSwipe }: { moment: Moment; onSwipe: (d: number) => void }) {
  const start = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (moment !== "keep" && moment !== "bottom") return;
    const down = (event: PointerEvent) => {
      if (event.pointerType === "mouse") return;
      start.current = { x: event.clientX, y: event.clientY };
    };
    const up = (event: PointerEvent) => {
      const from = start.current;
      start.current = null;
      if (!from) return;
      const dx = event.clientX - from.x;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(event.clientY - from.y) * 1.4) onSwipe(dx < 0 ? 1 : -1);
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
    };
  }, [moment, onSwipe]);
  return null;
}

function Caret({ dir }: { dir: 1 | -1 }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d={dir > 0 ? "M5 2l5 5-5 5" : "M9 2L4 7l5 5"} fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Names in turn order starting from the first player. */
function turnOrder(players: number): string[] {
  const all = seats(players);
  const start = all.findIndex((seat) => seat.id === firstSeat(players));
  return [...all.slice(start), ...all.slice(0, start)].map((seat) => seat.name);
}

// ---- Lab controls (square, the site's tokens) ----

function Seg<T extends string>({ value, options, onChange }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div className="ml-seg" role="group">
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Slide({ label, value, min, max, step = 1, unit = "", onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="ml-slide">
      <span className="text-muted">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="text-right font-mono tabular-nums">
        {value}
        {unit}
      </span>
    </label>
  );
}

function Flag({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={value} className="ml-flag" onClick={() => onChange(!value)}>
      <span className="text-muted">{label}</span>
      <i />
    </button>
  );
}

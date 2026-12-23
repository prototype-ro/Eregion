"use client";

/*
 * One board of the actions lab: the painted plate, the two B1 smoke bands, both battlefields, the hand, and every way
 * the table asks the player to act, driven by one scripted Step (protocol state + prompt + the table's own ui part) and
 * the lab's Settings. Plain DOM over the top-down plate, so overlays can sit exactly at the card they are about.
 */

import { MinusIcon, PlusIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ManaCost, ManaText } from "@/components/Mana";
import type { GameObject, Prompt, SeatId } from "@/lib/play/protocol";
import { BMC_MODES, NAMES, PLATES, type Step } from "./mock";
import type { Settings } from "./settings";

const RATIO = 1.396;
const COLOR_NAMES: Record<string, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green", C: "Colourless" };

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

interface Item {
  key: string;
  objs: GameObject[];
  seat: SeatId;
  front: boolean;
  tapped: boolean;
  attacking: boolean;
  stacked: boolean;
  rect: Rect;
}

export interface BoardProps {
  step: Step;
  settings: Settings;
  W: number;
  H: number;
  live: boolean;
  /** Returns false when the lab's script has nothing for this event. */
  onEvent: (event: string) => boolean;
}

// ---------------------------------------------------------------------------------------------------------------------
// Layout

function geometry(W: number, H: number) {
  const narrow = W < 720;
  const topH = narrow ? 46 : 54;
  const hw = narrow ? Math.max(58, Math.min(84, W / 5.6)) : Math.max(86, Math.min(124, W * 0.07));
  const hh = hw * RATIO;
  const handTop = H - hh * (narrow ? 0.7 : 0.6);
  const lowerH = narrow ? 118 : 0;
  const fieldTop = topH + 4;
  const fieldBottom = handTop - lowerH - 6;
  const fieldH = fieldBottom - fieldTop;
  const mid = fieldTop + fieldH * (narrow ? 0.5 : 0.44);
  const gap = narrow ? 9 : 14;
  const bh = Math.min((mid - fieldTop - gap * 2.6) / 2, narrow ? 76 : 128);
  const bw = bh / RATIO;
  const zoneW = bw + (narrow ? 10 : 26);
  return { narrow, topH, hw, hh, handTop, lowerH, fieldTop, fieldBottom, fieldH, mid, gap, bh, bw, zoneW, W, H };
}
type Geo = ReturnType<typeof geometry>;

function stackable(object: GameObject, settings: Settings, overrides: Record<string, "stack" | "spread">): boolean {
  if (object.kind !== "token") return false;
  const override = overrides[object.name];
  if (override) return override === "stack";
  if (settings.tokenStacks === "all") return true;
  if (settings.tokenStacks === "spread") return false;
  return !/Creature/.test(object.typeLine);
}

function itemsFor(step: Step, seat: SeatId, settings: Settings, overrides: Record<string, "stack" | "spread">): Omit<Item, "rect">[] {
  const fighting = new Set(step.state.combat.map((group) => group.attacker));
  const own = step.state.seats.find((one) => one.id === seat)!;
  const items: Omit<Item, "rect">[] = [];
  const piles = new Map<string, Omit<Item, "rect">>();
  for (const object of own.battlefield) {
    const attacking = fighting.has(object.id);
    const front = /Creature|Planeswalker/.test(object.typeLine);
    if (stackable(object, settings, overrides)) {
      const key = [object.name, object.typeLine, object.power, object.toughness, JSON.stringify(object.counters), object.tapped, object.attachedTo, object.controller, attacking].join("|");
      const pile = piles.get(key);
      if (pile) {
        pile.objs.push(object);
        continue;
      }
      const item = { key, objs: [object], seat, front, tapped: object.tapped, attacking, stacked: true };
      piles.set(key, item);
      items.push(item);
    } else items.push({ key: object.id, objs: [object], seat, front, tapped: object.tapped, attacking, stacked: false });
  }
  return items;
}

function slotWidth(item: Omit<Item, "rect">, geo: Geo, settings: Settings) {
  const base = item.tapped ? geo.bh : geo.bw;
  if (!item.stacked || item.objs.length < 2) return base;
  if (settings.pileStyle === "offset") return base + Math.min(item.objs.length - 1, 3) * 3;
  if (settings.pileStyle === "numeral") return base + geo.bw * 0.5;
  return base + Math.min(item.objs.length - 1, 11) * geo.bw * 0.13;
}

function layoutField(step: Step, geo: Geo, settings: Settings, overrides: Record<string, "stack" | "spread">) {
  const out: Item[] = [];
  const you = step.you;
  const other = step.state.seats.find((seat) => seat.id !== you)!.id;
  const margin = geo.narrow ? 8 : 28;
  const left = margin;
  const right = geo.W - margin - geo.zoneW;
  for (const seat of [you, other]) {
    const items = itemsFor(step, seat, settings, overrides);
    for (const front of [true, false]) {
      const row = items.filter((item) => item.front === front);
      if (!row.length) continue;
      const near = seat === you;
      const offset = front ? geo.gap + geo.bh / 2 : geo.gap * 2 + geo.bh * 1.5;
      const cy = near ? geo.mid + offset : geo.mid - offset;
      const widths = row.map((item) => slotWidth(item, geo, settings));
      const gap = geo.bw * 0.16;
      const total = widths.reduce((sum, w) => sum + w, 0) + gap * (row.length - 1);
      const room = right - left;
      const squeeze = total > room ? (room - widths[widths.length - 1]) / (total - widths[widths.length - 1]) : 1;
      let x = left + Math.max(0, (room - Math.min(total, room)) / 2);
      row.forEach((item, at) => {
        const w = widths[at];
        const h = item.tapped ? geo.bw : geo.bh;
        const forward = item.attacking ? (near ? -1 : 1) * geo.bh * 0.28 : 0;
        out.push({ ...item, rect: { x, y: cy - h / 2 + forward, w, h } });
        x += (w + gap) * squeeze;
      });
    }
  }
  return out;
}

function layoutHand(hand: GameObject[], geo: Geo, raised: Set<string>) {
  const n = hand.length;
  const maxW = geo.narrow ? geo.W - 24 : geo.W * 0.42;
  const step = Math.min(geo.hw * 0.8, n > 1 ? (maxW - geo.hw) / (n - 1) : 0);
  const total = geo.hw + step * (n - 1);
  const x0 = geo.W / 2 - total / 2;
  return hand.map((card, at) => {
    const off = at - (n - 1) / 2;
    const lift = (card.canAct ? (geo.narrow ? 6 : 10) : 0) + (raised.has(card.id) ? (geo.narrow ? 16 : 30) : 0);
    return { card, rect: { x: x0 + step * at, y: geo.handTop + Math.abs(off) * Math.abs(off) * 1.1 - lift, w: geo.hw, h: geo.hh }, rot: off * (geo.narrow ? 2.6 : 2) };
  });
}

/** The casting spot: above the middle of the hand, where a picked card waits and a spell is put together. */
function castingRect(geo: Geo): Rect {
  const h = geo.narrow ? Math.min(150, geo.fieldH * 0.36) : Math.min(geo.H * 0.29, 260);
  const w = h / RATIO;
  return { x: geo.narrow ? geo.W - w - 16 : geo.W / 2 - w / 2, y: geo.handTop - geo.lowerH - 14 - h, w, h };
}

// ---------------------------------------------------------------------------------------------------------------------
// Small pieces

function cardImage(object: GameObject | undefined) {
  return object?.image ? `url("${object.image.normal}")` : undefined;
}

function Key({ k, show }: { k: string; show: boolean }) {
  if (!show) return null;
  return (
    <kbd className="play-key" aria-hidden>
      {k}
    </kbd>
  );
}

function Act({ main, onClick, children, k, keys, disabled, tone, label }: { main?: boolean; onClick: () => void; children: React.ReactNode; k?: string; keys: boolean; disabled?: boolean; tone?: "hot"; label?: string }) {
  return (
    <button type="button" className="play-act" data-main={main || undefined} data-tone={tone} disabled={disabled} onClick={onClick} aria-label={label} aria-keyshortcuts={k}>
      <span className="play-act-label">{children}</span>
      {k && <Key k={k} show={keys} />}
    </button>
  );
}

/** K1 hanging tab under a card: power/toughness, loyalty, or a pile's count. Quiet unless something differs. */
function Tab({ object, count, settings }: { object: GameObject; count: number; settings: Settings }) {
  const pt = object.power !== null ? `${object.power}/${Number(object.toughness) - object.damage}` : object.counters.loyalty !== undefined ? String(object.counters.loyalty) : null;
  const raised = object.basePower !== null && object.basePower !== undefined && object.power !== object.basePower;
  const hurt = object.damage > 0;
  const pileMark = count > 1 && settings.pileStyle !== "numeral";
  const counters = Object.entries(object.counters).filter(([name]) => name !== "loyalty");
  if (!pt && !pileMark && !counters.length) return null;
  return (
    <span className="al-tab" data-lit={hurt ? "hot" : raised ? "accent" : undefined}>
      {pileMark && (
        <span className="al-tab-count">
          <i aria-hidden className="al-diamond" />
          {count}
        </span>
      )}
      {counters.map(([name, n]) => (
        <span key={name} className="al-tab-counter">
          {name} {n > 1 ? `x${n}` : ""}
        </span>
      ))}
      {pt && <span>{pt}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------------------------------

export function Board({ step, settings: s, W, H, live, onEvent }: BoardProps) {
  const geo = geometry(W, H);
  const plate = PLATES[s.world];
  const you = step.you;
  const them = step.state.seats.find((seat) => seat.id !== you)!;
  const me = step.state.seats.find((seat) => seat.id === you)!;
  const prompt = step.prompt;
  const ui = step.ui;
  const keys = s.keys && !geo.narrow;

  // Local state belongs to one step: it starts over when the step changes.
  const [picks, setPicks] = useState<string[]>([]);
  const [peek, setPeek] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, "stack" | "spread">>({});
  const [attack, setAttack] = useState<Record<string, number>>({});
  const [holding, setHolding] = useState<string | null>(null);
  const [lingered, setLingered] = useState(false);
  const [stepKey, setStepKey] = useState(step);
  if (stepKey !== step) {
    setStepKey(step);
    setLingered(false);
    setPicks([]);
    setPeek(false);
    setMenu(null);
    setAttack({});
    setHolding(null);
  }

  useEffect(() => {
    if (!live || !step.ui.resolved) return;
    const id = window.setTimeout(() => setLingered(true), s.linger);
    return () => window.clearTimeout(id);
  }, [live, step, s.linger]);

  const say = (text: string) => {
    setFlash(text);
    window.setTimeout(() => setFlash((cur) => (cur === text ? null : cur)), 1800);
  };
  const send = (event: string) => {
    if (!live) return;
    if (!onEvent(event)) say("Not scripted in this lab: follow the step caption above the board.");
  };

  // ---- what is lit, chosen, lifted ----
  const items = layoutField(step, geo, s, overrides);
  const itemOf = (id: string) => items.find((item) => item.objs.some((object) => object.id === id));
  const rectOf = (id: string): Rect | null => {
    const item = itemOf(id);
    if (item) return item.rect;
    if (ui.casting && ui.casting.id === id) return castingRect(geo);
    const card = handRects.find((one) => one.card.id === id);
    return card ? card.rect : null;
  };
  const menuItem = menu ? items.find((item) => item.key === menu) : ui.menu ? itemOf(ui.menu) : undefined;

  const hand = me.hand ?? [];
  const raised = new Set<string>();
  if (ui.phase === "chosen" && ui.chosen && s.confirm !== "lift") raised.add(ui.chosen);
  if (holding) raised.add(holding);
  const discarding = ui.phase === "discard" && prompt?.kind === "pick";
  if (discarding && s.discard === "lift") picks.forEach((id) => raised.add(id));
  const handRects = layoutHand(
    hand.filter((card) => !(ui.phase === "chosen" && s.confirm === "lift" && card.id === ui.chosen)),
    geo,
    raised,
  );

  const pickable = new Set<string>(prompt?.kind === "pick" ? prompt.objects : prompt?.kind === "mana" ? prompt.payable : prompt?.kind === "attackers" ? prompt.canAttack : []);
  const hits = ui.result?.hits ?? [];
  const stackTop: GameObject | undefined = step.state.stack[0];
  // What just resolved holds the spotlight for the linger time, with the rest of the stack behind it; then the new top.
  const resolvedNow = !!ui.resolved && !lingered;
  const showSpot = s.spotlight !== "column" && !peek && (!!stackTop || resolvedNow);
  const spotObj = resolvedNow ? ui.resolved : stackTop;
  const castingObj = ui.casting ?? (ui.phase === "chosen" && s.confirm === "lift" ? hand.find((card) => card.id === ui.chosen) : undefined);
  const sourceId = prompt?.source ?? null;
  const choiceOpen = prompt?.kind === "choice";
  const focusOpen = choiceOpen && s.choices === "focus";
  const isMana = choiceOpen && prompt.options.every((option) => /^Add \{[WUBRGC]\}$/.test(option.label));
  const lifted = new Set<string>([...pickable, ...(sourceId ? [sourceId] : []), ...hits.map((hit) => hit.id), ...(ui.castTargets ?? []), ...(spotObj?.targets ?? [])]);

  let dim = 0;
  if (castingObj || choiceOpen || prompt?.kind === "pick" || prompt?.kind === "mana") dim = s.dim * 0.6;
  if (showSpot) dim = Math.max(dim, s.spotlight === "stage" ? s.dim * 0.6 : s.dim);
  if (focusOpen) dim = Math.max(dim, Math.min(85, s.dim + 15));
  if (discarding && s.discard === "spread") dim = Math.max(dim, 55);
  if (s.choices === "side" && s.spotlight === "column") dim = 0;

  // ---- keys ----
  const keyMap = useRef<Record<string, () => void>>({});
  const map: Record<string, () => void> = {};

  // ---- spotlight geometry ----
  const spotH = geo.narrow ? Math.min(H * s.spotSize * 0.0075, W * 0.36 * RATIO, geo.fieldH * 0.42) : Math.min(H * s.spotSize * 0.01, geo.fieldH * 0.62);
  const stageH = Math.min(geo.fieldH * 0.32, geo.narrow ? 110 : 220, spotH);
  const cardH = s.spotlight === "stage" ? stageH : spotH;
  const cardW = cardH / RATIO;
  const textW = geo.narrow ? W - cardW - 40 : Math.min(360, W * 0.3);
  // The spotlight takes the place, among a few, that covers least of what it points at (its targets, its source).
  const avoid: Rect[] = [];
  for (const id of [...(spotObj?.targets ?? []), ...(ui.result?.hits.map((hit) => hit.id) ?? []), ...step.state.stack.flatMap((one) => one.targets)]) {
    const item = itemOf(id);
    if (item) avoid.push(item.rect);
  }
  const overlap = (a: Rect) => avoid.reduce((sum, b) => sum + Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)), 0);
  const blockW = s.spotlight === "stage" ? cardW : cardW + 28 + textW;
  const spotY = s.spotlight === "stage" ? geo.mid - cardH / 2 : geo.narrow ? geo.fieldTop + 18 : geo.fieldTop + (geo.fieldH - cardH) * 0.42;
  const spanW = s.spotlight === "stage" ? cardW + 26 + textW : blockW;
  const lastX = W - geo.zoneW - 30 - spanW;
  // The middle first, then outward: the first place that covers nothing wins, else the one that covers least.
  const xs = geo.narrow
    ? [14, W - cardW - 14]
    : [0, 0.5, 0.25, 0.75, 1, 0.12, 0.88].map((f) => 30 + (lastX - 30) * (f === 0 ? 0.5 : f)).filter((x, at, all) => all.indexOf(x) === at);
  const ys = geo.narrow && s.spotlight !== "stage" ? [spotY, geo.mid - cardH / 2, geo.fieldBottom - cardH - 10] : [spotY];
  let spotRect: Rect = { x: xs[0], y: ys[0], w: cardW, h: cardH };
  let best = Infinity;
  for (const y of ys)
    for (const x of xs) {
      const score = overlap(geo.narrow ? { x: 0, y, w: W, h: cardH } : { x, y, w: s.spotlight === "stage" ? cardW + textW : blockW, h: cardH });
      if (score < best - 1) {
        best = score;
        spotRect = { x, y, w: cardW, h: cardH };
      }
    }
  const spotText: React.CSSProperties = geo.narrow
    ? { left: spotRect.x < W / 2 ? spotRect.x + cardW + 14 : 14, top: spotRect.y, width: textW }
    : s.spotlight === "stage"
      ? { left: spotRect.x + cardW + 26, top: spotRect.y + 4, width: textW }
      : { left: spotRect.x + cardW + 28, top: spotRect.y + 6, width: textW };

  const seatPoint = (seat: SeatId) => (seat === you ? { x: geo.narrow ? 30 : 60, y: H - (geo.narrow ? geo.hh * 0.7 + geo.lowerH - 20 : 40) } : { x: W - (geo.narrow ? 90 : 220), y: geo.topH / 2 });

  // ---- the casting card's undo / cancel near it ----
  const undoTo = step.go.undo;
  const canUndo = ui.undo === "cast" && !!undoTo;
  const undoInBand = canUndo && (s.undo === "band" || s.undo === "both");
  const undoAtSpot = canUndo && (s.undo === "spot" || s.undo === "both");
  if (canUndo && s.undo !== "off") map["z"] = () => send("undo");
  if (prompt?.cancellable) map["Escape"] = () => send("cancel");

  // ---------------------------------------------------------------------------------------------------------------
  // The question in the lower band

  const playable = hand.filter((card) => card.canAct).length + items.filter((item) => item.seat === you && item.objs.some((object) => object.canAct)).length;
  let title: React.ReactNode = null;
  const details: React.ReactNode[] = [];
  let body: React.ReactNode = null;
  const actions: React.ReactNode[] = [];
  const overBy = hand.length - 7;

  const options = choiceOpen ? <Options prompt={prompt} settings={s} picks={picks} setPicks={setPicks} send={send} keys={keys} map={map} big={focusOpen} life={me.life} /> : null;

  if (!prompt) {
    if (ui.undo === "asked") {
      title = `Asked ${them.name} to take it back`;
      details.push(
        <span key="who" className="al-who">
          <i className="al-diamond al-pulse" aria-hidden /> {them.name}: deciding
        </span>,
      );
    } else title = ui.waitingFor ? `Waiting for ${NAMES[ui.waitingFor]}` : "Nothing to do";
  } else if (prompt.kind === "priority") {
    const own = stackTop && stackTop.controller === you;
    if (stackTop && s.spotlight !== "column" && !peek) {
      title = own ? `Your ${stackTop.name} is on the stack` : `${NAMES[stackTop.controller]}'s ${stackTop.name} is on the stack`;
      details.push(<span key="p">{own ? `Pass to let ${them.name} answer it.` : "Respond with a lit card, or let it resolve."}</span>);
    } else {
      title = <ManaText text={prompt.text} />;
      details.push(<span key="p">{playable > 0 ? `${playable} can be played: they are lit` : "Nothing can be played"}</span>);
    }
    if (peek) details.push(<span key="peek">Click a lit card to respond. Esc to go back.</span>);
    if (ui.undo === "ask" && s.undo !== "off")
      actions.push(
        <span key="ask" className="al-ask-wrap">
          <Act keys={keys} onClick={() => send("ask")}>
            Ask to take back
          </Act>
          <i className="al-drain" style={{ animationDuration: `${s.undoWindow}s` }} aria-hidden />
        </span>,
      );
    if (stackTop && geo.narrow && s.spotlight !== "column" && !peek) actions.push(<Act key="resp" keys={keys} onClick={() => setPeek(true)}>Respond</Act>);
    else if (stackTop) actions.push(<Act key="all" keys={keys} k="F6" onClick={() => send("pass")}>Resolve all</Act>);
    else actions.push(<Act key="end" keys={keys} k="F4" onClick={() => say("End turn is not scripted here.")}>End turn</Act>);
    const passWord = stackTop ? (s.spotlight === "column" ? "Pass" : "Let it resolve") : step.state.phase === "main2" ? "To end of turn" : "Next step";
    actions.push(
      <Act key="pass" main keys={keys} k="Space" onClick={() => send("pass")}>
        {passWord}
      </Act>,
    );
    map[" "] = () => send("pass");
    if (peek) map["Escape"] = () => setPeek(false);
  } else if (prompt.kind === "choice") {
    title = <ManaText text={prompt.text} />;
    if (s.choices === "side") body = options;
    else if (s.choices === "at") details.push(<span key="at">{isMana ? "Choose at the land" : "The options are at the card"}</span>);
    if (prompt.cancellable) actions.push(<Act key="c" keys={keys} k="Esc" onClick={() => send("cancel")}>Cancel</Act>);
  } else if (prompt.kind === "pick") {
    title = <ManaText text={prompt.text} />;
    if (discarding) {
      details.push(<span key="n">{`${picks.length} of ${prompt.min} chosen`}</span>);
      const ready = picks.length === prompt.min;
      actions.push(
        <Act key="d" main keys={keys} k="Enter" disabled={!ready} onClick={() => send("picks")}>
          Discard {prompt.min}
        </Act>,
      );
      if (ready) map["Enter"] = () => send("picks");
    } else {
      details.push(<span key="n">{prompt.seats.length ? "Choose a player" : "Click a lit card"}</span>);
      if (s.choices === "side") prompt.seats.forEach((seat) => actions.push(<Act key={seat} keys={keys} onClick={() => send(`pick:${seat}`)}>{NAMES[seat]}</Act>));
      if (undoInBand) actions.push(<Act key="u" keys={keys} k="Ctrl Z" onClick={() => send("undo")}>Undo</Act>);
      if (prompt.cancellable) actions.push(<Act key="c" keys={keys} k="Esc" onClick={() => send("cancel")}>Cancel</Act>);
    }
  } else if (prompt.kind === "mana") {
    title = (
      <span>
        Pay <ManaCost cost={prompt.cost} className="text-[1.05em]" />
      </span>
    );
    details.push(<span key="m">Tap a lit land, or pay automatically</span>);
    if (undoInBand) actions.push(<Act key="u" keys={keys} k="Ctrl Z" onClick={() => send("undo")}>Undo</Act>);
    if (prompt.cancellable) actions.push(<Act key="c" keys={keys} k="Esc" onClick={() => send("cancel")}>Cancel</Act>);
    actions.push(<Act key="a" main keys={keys} k="Enter" onClick={() => send("auto")}>Pay automatically</Act>);
    map["Enter"] = () => send("auto");
  } else if (prompt.kind === "attackers") {
    const count = Object.values(attack).reduce((sum, n) => sum + n, 0);
    title = "Declare attackers";
    details.push(<span key="a">{count ? `${count} attacking ${them.name}` : "Set how many attack from each pile, or click a creature"}</span>);
    actions.push(<Act key="n" keys={keys} onClick={() => setAttack({})}>Clear</Act>);
    actions.push(
      <Act key="y" main keys={keys} k="Enter" onClick={() => (count ? send("attack") : say("No attack is not scripted here: set a count on the Soldier pile."))}>
        {count ? `Attack with ${count}` : "No attack"}
      </Act>,
    );
    if (count) map["Enter"] = () => send("attack");
  } else if (prompt.kind === "yesNo") {
    title = prompt.text;
    actions.push(<Act key="n" keys={keys} k="N" onClick={() => send("no")}>{prompt.no}</Act>);
    actions.push(<Act key="y" main keys={keys} k="Y" onClick={() => send("yes")}>{prompt.yes}</Act>);
    map["y"] = () => send("yes");
    map["n"] = () => send("no");
  }
  if (ui.phase === "chosen" && s.confirm === "arm") details.push(<span key="arm">Click the battlefield to cast it, or the card again to put it back.</span>);
  if (ui.phase === "chosen") {
    map["Enter"] = () => send("confirm");
    map["Escape"] = () => send("cancel");
  }
  if (overBy > 0 && s.sizeAlert === "line" && !discarding) {
    // On a phone the warning takes the place of the quieter line.
    if (geo.narrow) details.splice(0, details.length);
    details.push(
      <span key="over" className="al-hot">
        {geo.narrow ? `${overBy} over seven: discard ${overBy} at end of turn` : `${overBy} over seven: you discard ${overBy} at the end of your turn`}
      </span>,
    );
  }
  if (ui.undo === "approved") details.push(<span key="ap">{them.name} allowed the take-back.</span>);

  keyMap.current = map;
  useEffect(() => {
    if (!live) return;
    const down = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        keyMap.current.z?.();
        event.preventDefault();
        return;
      }
      const fn = keyMap.current[event.key];
      if (fn) {
        event.preventDefault();
        fn();
      }
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [live]);

  // ---------------------------------------------------------------------------------------------------------------
  // Pointer on hand cards: click, press and hold, drag to the battlefield

  const drag = useRef<{ id: string; x: number; y: number; moved: boolean; timer: number; el: HTMLElement | null; held: boolean } | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const handDown = (event: React.PointerEvent, card: GameObject) => {
    if (!live || event.button !== 0) return;
    const el = event.currentTarget as HTMLElement;
    el.setPointerCapture(event.pointerId);
    const timer =
      s.confirm === "hold" && card.canAct && ui.phase === "idle"
        ? window.setTimeout(() => {
            if (drag.current && !drag.current.moved) {
              drag.current.held = true;
              setHolding(null);
              send(`hold:${card.id}`);
            }
          }, 520)
        : 0;
    if (timer) setHolding(card.id);
    drag.current = { id: card.id, x: event.clientX, y: event.clientY, moved: false, timer, el, held: false };
  };
  const handMove = (event: React.PointerEvent, card: GameObject) => {
    const d = drag.current;
    if (!d || d.id !== card.id) return;
    const dx = event.clientX - d.x;
    const dy = event.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) > 8) {
      d.moved = true;
      window.clearTimeout(d.timer);
      setHolding(null);
    }
    if (d.moved && ghost.current && root.current) {
      const box = root.current.getBoundingClientRect();
      const scale = box.width / W;
      ghost.current.style.display = "block";
      ghost.current.style.backgroundImage = cardImage(card) ?? "";
      ghost.current.style.transform = `translate(${(event.clientX - box.left) / scale - geo.hw * 0.6}px, ${(event.clientY - box.top) / scale - geo.hh * 0.6}px)`;
    }
  };
  const handUp = (event: React.PointerEvent, card: GameObject) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== card.id) return;
    window.clearTimeout(d.timer);
    setHolding(null);
    if (ghost.current) ghost.current.style.display = "none";
    if (d.held) return;
    if (d.moved) {
      const box = root.current!.getBoundingClientRect();
      const y = (event.clientY - box.top) / (box.height / H);
      if (y < geo.handTop - 40) {
        if (!s.dragPlay) say("Drag to play is off in these settings.");
        else send(`drop:${card.id}`);
      }
      return;
    }
    if (discarding) {
      setPicks((cur) => (cur.includes(card.id) ? cur.filter((one) => one !== card.id) : cur.length < (prompt?.kind === "pick" ? prompt.max : 0) ? [...cur, card.id] : cur));
      return;
    }
    if (s.confirm === "hold" && card.canAct && ui.phase === "idle" && s.confirmWhen !== "off") {
      say("Press and hold a card to play it.");
      return;
    }
    send(`card:${card.id}`);
  };

  const fieldClick = (item: Item) => {
    const id = item.objs[0].id;
    if (prompt?.kind === "pick") {
      const target = item.objs.find((object) => pickable.has(object.id));
      if (target) return send(`pick:${target.id}`);
    }
    if (prompt?.kind === "attackers") {
      const can = item.objs.filter((object) => pickable.has(object.id)).length;
      if (!can) return;
      setAttack((cur) => ({ ...cur, [item.key]: cur[item.key] ? 0 : item.stacked ? can : 1 }));
      return;
    }
    if (ui.phase === "chosen" && s.confirm === "arm") return send("field");
    send(`card:${id}`);
  };
  const openMenu = (item: Item) => {
    if (!live) return;
    if (item.objs[0].kind !== "token") return;
    setMenu((cur) => (cur === item.key ? null : item.key));
    onEvent("menu");
  };

  // long-press on touch opens a pile's menu
  const press = useRef<number>(0);

  // ---------------------------------------------------------------------------------------------------------------
  // Render

  const field = items.map((item) => {
    const top = item.objs[0];
    const hit = hits.filter((one) => item.objs.some((object) => object.id === one.id));
    const dies = hit.some((one) => one.kind === "dies") && item.objs.length === 1;
    const fresh = hit.some((one) => one.kind === "new");
    const damage = hit.find((one) => one.kind === "damage");
    const lit = item.objs.some((object) => pickable.has(object.id)) || (prompt?.kind === "priority" && !peek && item.objs.some((object) => object.canAct)) || (peek && item.objs.some((object) => object.canAct));
    const chosenTarget = (ui.castTargets ?? []).some((id) => item.objs.some((object) => object.id === id));
    const isSource = sourceId !== null && item.objs.some((object) => object.id === sourceId);
    const up = item.objs.some((object) => lifted.has(object.id)) || isSource;
    const announced = ui.announce && item.objs.some((object) => object.id === ui.announce!.source);
    const count = item.objs.length;
    const cw = geo.bw;
    const ch = geo.bh;
    const attackN = attack[item.key] ?? 0;
    const canAttackN = prompt?.kind === "attackers" ? item.objs.filter((object) => pickable.has(object.id)).length : 0;
    const layers = item.stacked && count > 1 ? (s.pileStyle === "offset" ? Math.min(count, 4) : s.pileStyle === "ribbon" ? Math.min(count, 12) : 1) : 1;
    return (
      <div
        key={item.key}
        className="al-item"
        data-lit={lit || undefined}
        data-up={up || undefined}
        data-target={chosenTarget || undefined}
        data-dies={dies || undefined}
        data-new={fresh || undefined}
        data-announced={announced || undefined}
        data-attacking={item.attacking || attackN > 0 || undefined}
        style={{ left: item.rect.x, top: item.rect.y, width: item.rect.w, height: item.rect.h, zIndex: up || chosenTarget || menuItem === item ? 34 : canAttackN > 0 ? 33 - Math.round(item.rect.x / 100) : 10, ["--linger" as string]: `${s.linger}ms` }}
        onClick={() => fieldClick(item)}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu(item);
        }}
        onPointerDown={(event) => {
          if (event.pointerType !== "mouse") press.current = window.setTimeout(() => openMenu(item), 550);
        }}
        onPointerUp={() => window.clearTimeout(press.current)}
        onPointerLeave={() => {
          window.clearTimeout(press.current);
          setHover((cur) => (cur === item.key ? null : cur));
        }}
        onPointerEnter={() => setHover(item.key)}
        role="button"
        tabIndex={live && (lit || item.stacked) ? 0 : -1}
        aria-label={`${count > 1 ? `${count} ` : ""}${top.name}${item.tapped ? ", tapped" : ""}`}
        onKeyDown={(event) => {
          // Enter takes the card; Space stays the pass, wherever the focus is.
          if (event.target === event.currentTarget && event.key === "Enter" && (lit || prompt?.kind === "attackers")) {
            event.preventDefault();
            event.stopPropagation();
            fieldClick(item);
          }
        }}
      >
        {Array.from({ length: layers }, (_, at) => {
          // Offset: the pile climbs up and right, 3px a card. Ribbon: a sliver of each, side by side.
          const offX = s.pileStyle === "ribbon" ? at * cw * 0.13 : at * 3;
          const offY = s.pileStyle === "ribbon" ? 0 : (layers - 1 - at) * 3 - (layers - 1) * 3;
          const w = item.tapped ? ch : cw;
          const h = item.tapped ? cw : ch;
          return (
            <span
              key={at}
              className="al-card"
              data-layer={at < layers - 1 || undefined}
              style={{
                left: offX + (item.tapped ? (w - h) / 2 : 0),
                top: offY + (item.tapped ? (h - w) / 2 : 0),
                width: item.tapped ? h : w,
                height: item.tapped ? w : h,
                backgroundImage: cardImage(item.objs[Math.min(at, count - 1)]),
                transform: item.tapped ? "rotate(90deg)" : undefined,
              }}
            />
          );
        })}
        {item.stacked && count > 1 && s.pileStyle === "numeral" && (
          <span className="al-numeral play-num" style={{ left: (item.tapped ? ch : cw) + 6, fontSize: Math.max(20, cw * 0.42) }}>
            {count}
          </span>
        )}
        <Tab object={top} count={count} settings={s} />
        {damage && <span className="al-hitnum play-num">{damage.amount}</span>}
        {dies && <span className="al-under play-caps al-hot">Dies</span>}
        {fresh && <span className="al-under play-caps">New</span>}
        {canAttackN > 1 && item.stacked && (
          <span className="al-stepper" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="play-sign" aria-label="One fewer attacks" disabled={attackN <= 0} onClick={() => setAttack((cur) => ({ ...cur, [item.key]: Math.max(0, attackN - 1) }))}>
              <MinusIcon size={13} />
            </button>
            <span className="play-num">
              {attackN}
              <span className="al-of"> of {canAttackN}</span>
            </span>
            <button type="button" className="play-sign" aria-label="One more attacks" disabled={attackN >= canAttackN} onClick={() => setAttack((cur) => ({ ...cur, [item.key]: Math.min(canAttackN, attackN + 1) }))}>
              <PlusIcon size={13} />
            </button>
          </span>
        )}
        {hover === item.key && item.stacked && count > 1 && !menuItem && canAttackN < 2 && (
          <span className="al-readout">
            {count} {top.name}
            {top.kind === "token" ? " tokens" : ""}, {item.tapped ? "tapped" : "untapped"}
            {item.attacking ? ", attacking" : ""}
          </span>
        )}
      </div>
    );
  });

  // Libraries and graveyards at the right.
  const zones = [you, them.id].map((seat) => {
    const own = step.state.seats.find((one) => one.id === seat)!;
    const near = seat === you;
    const x = W - geo.zoneW + (geo.narrow ? 2 : 6);
    const yFront = near ? geo.mid + geo.gap : geo.mid - geo.gap - geo.bh;
    const yBack = near ? geo.mid + geo.gap * 2 + geo.bh : geo.mid - geo.gap * 2 - geo.bh * 2;
    const gy = own.graveyard[own.graveyard.length - 1];
    return (
      <div key={seat}>
        <span className="al-pile al-library" style={{ left: x, top: yBack, width: geo.bw, height: geo.bh }}>
          <span className="play-num">{own.libraryCount}</span>
          <span className="play-caps">Library</span>
        </span>
        <span className="al-pile al-grave" style={{ left: x, top: yFront, width: geo.bw, height: geo.bh, backgroundImage: cardImage(gy) }}>
          {!gy && <span className="play-caps">Graveyard</span>}
          {gy && <span className="al-tab">{own.graveyard.length}</span>}
        </span>
      </div>
    );
  });

  // Hand.
  const spreadDiscard = discarding && s.discard === "spread";
  const handView = spreadDiscard
    ? null
    : handRects.map(({ card, rect, rot }) => {
        const drawn = hits.some((hit) => hit.kind === "draw" && hit.id === card.id);
        const armed = ui.phase === "chosen" && ui.chosen === card.id;
        const chosenDiscard = discarding && picks.includes(card.id);
        return (
          <div
            key={card.id}
            className="al-hand-card"
            data-can={(card.canAct && prompt?.kind === "priority") || (discarding && !chosenDiscard) || undefined}
            data-armed={armed || undefined}
            data-discard={chosenDiscard || undefined}
            data-drawn={drawn || undefined}
            data-holding={holding === card.id || (armed && s.confirm === "hold") || undefined}
            style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, transform: `rotate(${rot}deg)`, backgroundImage: cardImage(card) }}
            onPointerDown={(event) => handDown(event, card)}
            onPointerMove={(event) => handMove(event, card)}
            onPointerUp={(event) => handUp(event, card)}
            onPointerCancel={() => {
              drag.current = null;
              setHolding(null);
            }}
            role="button"
            tabIndex={live && (card.canAct || discarding) ? 0 : -1}
            aria-label={card.name}
            aria-pressed={discarding ? chosenDiscard : undefined}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              if (discarding) {
                // Enter with the discard complete is the confirm; otherwise Enter or Space chooses this card.
                if (event.key === "Enter" && prompt?.kind === "pick" && picks.length === prompt.min) return;
                event.stopPropagation();
                event.preventDefault();
                setPicks((cur) => (cur.includes(card.id) ? cur.filter((one) => one !== card.id) : prompt?.kind === "pick" && cur.length < prompt.max ? [...cur, card.id] : cur));
                return;
              }
              if (event.key !== "Enter" || ui.phase === "chosen") return;
              event.stopPropagation();
              event.preventDefault();
              send(`card:${card.id}`);
            }}
          >
            {drawn && <span className="al-over play-caps">Drawn</span>}
            {chosenDiscard && <span className="al-over play-caps al-hot">Discard</span>}
            {(holding === card.id || (armed && s.confirm === "hold")) && <i className="al-holdline" data-run={holding === card.id || undefined} aria-hidden />}
            {armed && s.confirm === "hold" && <span className="al-over play-caps">Keep holding</span>}
          </div>
        );
      });

  // Hand count.
  const count = hand.length;
  const over = count > 7;
  const countAlert = over && s.sizeAlert !== "off";
  const handLeft = handRects.length ? handRects[0].rect.x : W / 2;
  const handCountView =
    (s.handCount === "hand" || s.handCount === "both") && !spreadDiscard ? (
      geo.narrow ? null : (
        <p className="al-handcount al-handcount-wide" style={{ right: W - handLeft + 18, top: geo.handTop + 10 }} data-over={countAlert || undefined}>
          <span className="play-num al-handcount-n">
            {count}
            {countAlert && <span className="al-of">/7</span>}
          </span>
          <span className="play-caps">{countAlert ? `${overBy} over` : "in hand"}</span>
        </p>
      )
    ) : null;

  // The casting spot: a picked card waiting for its confirm, or a spell being put together.
  const castRect = castingRect(geo);
  const castView = castingObj ? (
    <div className="al-casting" style={{ left: castRect.x, top: castRect.y, width: castRect.w, height: castRect.h }}>
      <span className="al-card al-card-big" style={{ inset: 0, backgroundImage: cardImage(castingObj) }} data-announced={(ui.phase === "chosen") || undefined} />
      <div className="al-casting-side" style={geo.narrow ? { right: castRect.w + 18, bottom: 0, maxWidth: W - castRect.w - 60 } : { right: castRect.w + 22, bottom: 0 }}>
        {ui.phase === "chosen" && s.confirm === "lift" ? (
          <>
            <p className="play-caps al-dimtext">{castingObj.typeLine}</p>
            <p className="al-cast-name">{castingObj.name}</p>
            <p className="al-cast-cost">
              <ManaCost cost={castingObj.manaCost} />
            </p>
            <div className="al-acts">
              <Act keys={keys} k="Esc" onClick={() => send("cancel")}>
                Cancel
              </Act>
              <Act main keys={keys} k="Enter" onClick={() => send("confirm")}>
                Cast
              </Act>
            </div>
          </>
        ) : (
          <>
            <p className="play-caps al-dimtext">Casting</p>
            <p className="al-cast-name">{castingObj.name}</p>
            {ui.castNote && <p className="al-cast-note">{ui.castNote}</p>}
            {ui.left && (
              <p className="al-cast-cost">
                <span className="play-caps al-dimtext">Left to pay </span>
                <ManaCost cost={ui.left} />
              </p>
            )}
            {undoAtSpot && (
              <div className="al-acts">
                <Act keys={keys} onClick={() => send("undo")}>
                  Undo
                </Act>
                {prompt?.cancellable && (
                  <Act keys={keys} onClick={() => send("cancel")}>
                    Cancel
                  </Act>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  ) : null;

  // "Arm" variant: the battlefield invites the second click.
  const armInvite =
    ui.phase === "chosen" && s.confirm === "arm" ? (
      <button type="button" className="al-invite" style={{ left: 28, right: geo.zoneW + 28, top: geo.mid + 4, height: geo.fieldBottom - geo.mid - 8 }} onClick={() => send("field")}>
        <span className="play-caps">Click here to cast {hand.find((card) => card.id === ui.chosen)?.name}</span>
      </button>
    ) : null;

  // Target instruction near the centre top (at and focus).
  const targetLine =
    prompt?.kind === "pick" && !discarding && s.choices !== "side" ? (
      <div className="al-instruct" style={{ top: geo.topH + 8 }}>
        <p className="play-caps al-dimtext">{ui.casting?.name ?? (sourceId ? nameOf(step, sourceId) : "")}</p>
        <p className="al-instruct-title">
          <ManaText text={prompt.text} />
        </p>
        <div className="al-acts al-acts-centre">
          {prompt.seats.map((seat) => (
            <Act key={seat} main keys={keys} onClick={() => send(`pick:${seat}`)}>
              {seat === you ? "You" : NAMES[seat]}
            </Act>
          ))}
          {prompt.cancellable && (
            <Act keys={keys} k="Esc" onClick={() => send("cancel")}>
              Cancel
            </Act>
          )}
        </div>
      </div>
    ) : null;

  // Choices at the thing, or in a centred focus panel.
  let choiceView: React.ReactNode = null;
  if (choiceOpen && s.choices !== "side") {
    const anchor = sourceId ? rectOf(sourceId) : null;
    if (s.choices === "focus" || !anchor) {
      const source = sourceId ? findObject(step, sourceId) ?? ui.casting : ui.casting;
      const ch = geo.narrow ? 130 : Math.min(260, H * 0.3);
      choiceView = (
        <div className="al-focus" data-narrow={geo.narrow || undefined} style={{ top: geo.narrow ? geo.fieldTop + 10 : geo.fieldTop + geo.fieldH * 0.12 }}>
          {source && <span className="al-card al-card-big al-focus-card" style={{ width: ch / RATIO, height: ch, backgroundImage: cardImage(source) }} />}
          <div className="al-focus-body">
            <p className="play-caps al-dimtext">
              {ui.announce?.kind === "trigger" && ui.announce.source === sourceId && <span className="al-accent">Trigger · </span>}
              {source?.name}
            </p>
            <p className="al-focus-title">
              <ManaText text={short(prompt.text, source?.name)} />
            </p>
            {options}
          </div>
        </div>
      );
    } else if (isMana) {
      const n = prompt.options.length;
      const c = centre(anchor);
      const R = Math.max(anchor.h * 0.5 + 34, 74);
      // Each symbol needs about 58px: the arc opens up to that, and the whole group moves in from an edge.
      const minSpread = (2 * Math.asin(Math.min(1, 30 / R)) * 180) / Math.PI;
      const symbolAt = prompt.options.map((_, at) => {
        if (s.manaShape === "row") return { x: c.x + (at - (n - 1) / 2) * 58, y: anchor.y - 40 };
        const spread = s.manaShape === "radial" ? 360 / n : Math.max(minSpread, Math.min(34, 150 / Math.max(1, n - 1)));
        const angle = s.manaShape === "radial" ? -90 + at * spread : -90 + (at - (n - 1) / 2) * spread;
        let y = c.y + R * Math.sin((angle * Math.PI) / 180);
        if (y < geo.topH + 30) y = anchor.y + anchor.h + 40;
        return { x: c.x + R * Math.cos((angle * Math.PI) / 180), y };
      });
      const lo = Math.min(...symbolAt.map((p) => p.x)) - 30;
      const hi = Math.max(...symbolAt.map((p) => p.x)) + 30;
      const shift = lo < 4 ? 4 - lo : hi > W - 4 ? W - 4 - hi : 0;
      symbolAt.forEach((p) => (p.x += shift));
      choiceView = (
        <div className="al-symbols" aria-label={prompt.text} role="group">
          {prompt.options.map((option, at) => {
            const colour = option.label.match(/\{([WUBRGC])\}/)![1];
            const p = symbolAt[at];
            const x = p.x;
            const y = p.y;
            map[String(at + 1)] = () => send(`answer:${option.key}`);
            return (
              <button key={option.key} type="button" className="al-symbol" style={{ left: x, top: y }} onClick={() => send(`answer:${option.key}`)} aria-label={option.label}>
                <i className={`ms ms-cost ms-shadow ms-${colour.toLowerCase()}`} aria-hidden />
                <span className="play-caps">{COLOR_NAMES[colour]}</span>
                {keys && <kbd className="play-key">{at + 1}</kbd>}
              </button>
            );
          })}
        </div>
      );
    } else {
      const pw = geo.narrow ? W - 20 : 360;
      let style: React.CSSProperties;
      if (geo.narrow) style = anchor.y > H * 0.45 ? { left: 10, width: pw, bottom: H - anchor.y + 14 } : { left: 10, width: pw, top: anchor.y + anchor.h + 14 };
      else {
        const right = anchor.x + anchor.w + 22;
        const top = Math.max(geo.topH + 8, Math.min(anchor.y + anchor.h / 2 - 110, H - 360));
        style = right + pw < W - 12 ? { left: right, top, width: pw } : { left: Math.max(12, anchor.x - 22 - pw), top, width: pw };
      }
      const source = sourceId ? findObject(step, sourceId) ?? ui.casting : null;
      choiceView = (
        <div className="al-at" style={style}>
          <p className="play-caps al-dimtext">
            {ui.announce?.kind === "trigger" && ui.announce.source === sourceId && <span className="al-accent">Trigger · </span>}
            {source?.name}
          </p>
          <p className="al-focus-title">
            <ManaText text={short(prompt.text, source?.name)} />
          </p>
          {options}
        </div>
      );
    }
  }

  // Spotlight: the stack as a pile around the top object, what it does, its targets, and its state.
  let spotView: React.ReactNode = null;
  let lines: React.ReactNode = null;
  if (showSpot && spotObj) {
    const rest = resolvedNow ? step.state.stack : step.state.stack.slice(1);
    const own = spotObj.controller === you;
    const kindWord = spotObj.kind === "ability" ? (spotObj.typeLine === "Activated ability" ? "Ability" : "Trigger") : "Spell";
    const status = resolvedNow
      ? "Resolved"
      : ui.phase === "wait"
        ? `Waiting for ${NAMES[ui.waitingFor ?? them.id]} to respond`
        : prompt?.kind === "priority"
          ? own
            ? `You hold priority: pass to let ${them.name} answer`
            : "Your answer: respond or let it resolve"
          : "On the stack";
    const showModes = ui.modes && ui.modes.length > 0;
    spotView = (
      <>
        {rest.map((object, at) => {
          const off = (at + 1) * (s.spotlight === "stage" ? -0.52 : 0.1);
          const r = s.spotlight === "stage" ? { x: spotRect.x + off * cardW * 1.9 - 10 * (at + 1), y: spotRect.y + cardH * 0.12, w: cardW * 0.8, h: cardH * 0.8 } : { x: spotRect.x - cardW * off * 1.1 - 8, y: spotRect.y - cardH * off * 0.5 - 8, w: cardW, h: cardH };
          return <span key={object.id} className="al-card al-spot-rest" style={{ left: r.x, top: r.y, width: r.w, height: r.h, backgroundImage: cardImage(object), zIndex: 39 - at }} title={object.name} />;
        })}
        <span className="al-card al-card-big al-spot-card" data-resolved={resolvedNow || undefined} style={{ left: spotRect.x, top: spotRect.y, width: cardW, height: cardH, backgroundImage: cardImage(spotObj), ["--linger" as string]: `${s.linger}ms` }} />
        {spotObj.kind === "ability" && <span className="al-spot-kind play-caps" style={{ left: spotRect.x, top: spotRect.y + cardH + 6, width: cardW }}>{kindWord}</span>}
        <div className="al-spot-text" data-resolved={resolvedNow || undefined} style={{ ...spotText, ["--linger" as string]: `${s.linger}ms` }}>
          <p className="play-caps al-dimtext">
            {kindWord} · {own ? "yours" : `${NAMES[spotObj.controller]}'s`}
            {rest.length > 0 && ` · ${rest.length} more below`}
          </p>
          <p className="al-spot-name">{spotObj.name}</p>
          {showModes ? (
            <ul className="al-spot-modes">
              {ui.modes!.map((mode) => {
                const life = BMC_MODES.find((one) => one.name === mode)?.life;
                return (
                  <li key={mode}>
                    <i className="al-diamond" aria-hidden /> {mode}
                    {life ? <span className="al-dimtext"> · {own ? "you lose" : `${NAMES[spotObj.controller]} loses`} {life}</span> : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="al-spot-rules">
              <ManaText text={spotObj.rulesText.split("\n")[0]} />
            </p>
          )}
          {spotObj.targets.length > 0 && <p className="al-spot-target">Target: {spotObj.targets.map((id) => nameOf(step, id)).join(", ")}</p>}
          {resolvedNow && ui.result ? <p className="al-spot-result">{ui.result.text}</p> : <p className="al-spot-status">{status}</p>}
          {ui.phase === "wait" && !resolvedNow && <i className="al-waitline" aria-hidden />}
          {prompt?.kind === "priority" && stackTop && !resolvedNow && !geo.narrow && (
            <div className="al-acts">
              <Act keys={keys} k="R" onClick={() => setPeek(true)}>
                Respond
              </Act>
              <Act main keys={keys} k="Space" onClick={() => send("pass")}>
                Let it resolve
              </Act>
            </div>
          )}
        </div>
      </>
    );
    if (prompt?.kind === "priority" && stackTop) map["r"] = () => setPeek(true);
    if (s.arrows && spotObj.targets.length > 0) {
      lines = (
        <svg className="al-lines" width={W} height={H} aria-hidden>
          {spotObj.targets.map((id) => {
            const to = rectOf(id);
            const p = to ? centre(to) : seatPoint(id);
            const from = { x: spotRect.x + cardW, y: spotRect.y + cardH * 0.45 };
            const start = p.x < spotRect.x ? { x: spotRect.x, y: from.y } : from;
            const bend = { x: (start.x + p.x) / 2, y: Math.min(start.y, p.y) - 60 };
            const d = `M ${start.x} ${start.y} Q ${bend.x} ${bend.y} ${p.x} ${p.y}`;
            return (
              <g key={id}>
                <path d={d} className="al-line-under" />
                <path d={d} className="al-line" data-hot={spotObj.controller !== you || undefined} />
                <rect x={p.x - 5} y={p.y - 5} width={10} height={10} transform={`rotate(45 ${p.x} ${p.y})`} className="al-line-end" data-hot={spotObj.controller !== you || undefined} />
              </g>
            );
          })}
        </svg>
      );
    }
  } else if (castingObj && s.arrows && ui.castTargets?.length) {
    lines = (
      <svg className="al-lines" width={W} height={H} aria-hidden>
        {ui.castTargets.map((id) => {
          const to = rectOf(id);
          if (!to) return null;
          const p = centre(to);
          const start = { x: castRect.x + castRect.w / 2, y: castRect.y };
          const d = `M ${start.x} ${start.y} Q ${(start.x + p.x) / 2} ${Math.min(start.y, p.y) - 50} ${p.x} ${p.y}`;
          return (
            <g key={id}>
              <path d={d} className="al-line-under" />
              <path d={d} className="al-line" />
            </g>
          );
        })}
      </svg>
    );
  }

  // Today's stack: a column at the right edge.
  const columnView =
    (s.spotlight === "column" || peek) && step.state.stack.length > 0 ? (
      <div className="al-column" style={{ right: geo.narrow ? 8 : 28, top: geo.topH + 14, width: geo.narrow ? 84 : 132 }}>
        <p className="play-caps">
          Stack <span className="play-num">{step.state.stack.length}</span>
        </p>
        {step.state.stack.map((object, at) => (
          <div key={object.id} className="al-column-entry" data-first={at === 0 || undefined}>
            <span className="al-column-thumb" style={{ backgroundImage: cardImage(object) }} />
            <span className="al-column-name">{object.name}</span>
            {object.targets.length > 0 && <span className="al-column-facts">→ {object.targets.map((id) => nameOf(step, id)).join(", ")}</span>}
          </div>
        ))}
      </div>
    ) : null;

  // Announcements: a banner under the top band.
  const banner = (() => {
    if (ui.undo === "approved") return { tag: "Taken back", title: `${them.name} allowed the take-back`, text: "Back to before Abrade was cast.", source: undefined as GameObject | undefined };
    if (ui.brief && s.quietTriggers === "brief") return { tag: "Resolved", title: ui.brief.title, text: ui.brief.text, source: findObject(step, ui.brief.source) };
    if (ui.announce && s.announce === "banner") return { tag: ui.announce.kind === "trigger" ? "Trigger" : ui.announce.kind === "response" ? "Response" : "Cast", title: ui.announce.title, text: ui.announce.text, source: findObject(step, ui.announce.source) };
    return null;
  })();
  const bannerView =
    banner && !targetLine && !(choiceOpen && s.choices !== "side") && !(geo.narrow && showSpot && spotObj) ? (
      <div className="al-banner" key={`${step.label}-${banner.title}`} style={{ top: geo.topH + 2, ["--linger" as string]: `${Math.max(2600, s.linger * 1.6)}ms` }}>
        {banner.source && <span className="al-banner-art" style={{ backgroundImage: cardImage(banner.source) }} />}
        <span className="min-w-0">
          <span className="play-caps al-accent">{banner.tag}</span>
          <span className="al-banner-title"> {banner.title}</span>
          <span className="al-banner-text">
            <ManaText text={banner.text} />
          </span>
        </span>
      </div>
    ) : null;

  const logText = ui.result?.text ?? (ui.announce ? `${ui.announce.title}: ${ui.announce.text}` : null);

  // The pile menu (right-click or long-press).
  const menuView = menuItem ? (
    <div className="al-menu" style={{ left: Math.min(W - 250, Math.max(8, menuItem.rect.x)), top: menuItem.seat === you ? Math.max(geo.topH + 6, menuItem.rect.y - 168) : menuItem.rect.y + menuItem.rect.h + 22 }} onClick={(event) => event.stopPropagation()}>
      <p className="play-caps al-dimtext">
        {menuItem.objs.length} {menuItem.objs[0].name}
        {menuItem.objs.length > 1 ? " tokens" : " token"}
      </p>
      <p className="al-menu-sub">
        {menuItem.tapped ? "Tapped" : "Untapped"}
        {menuItem.objs[0].power ? `, ${menuItem.objs[0].power}/${menuItem.objs[0].toughness}` : ""}
        {`. Only your view changes.`}
      </p>
      <ul className="play-list">
        {(menuItem.stacked
          ? [["Spread this pile", () => setOverrides((cur) => ({ ...cur, [menuItem.objs[0].name]: "spread" }))]]
          : [["Stack identical", () => setOverrides((cur) => ({ ...cur, [menuItem.objs[0].name]: "stack" }))]]
        )
          .concat([
            ["Tap one", () => say("Tapping is not scripted here: a tapped part leaves the pile as its own pile.")],
            ["Close", () => setMenu(null)],
          ])
          .map(([label, fn]) => (
            <li key={label as string}>
              <button type="button" className="play-opt" onClick={() => {
                (fn as () => void)();
                if (label !== "Tap one") setMenu(null);
              }}>
                {label as string}
              </button>
            </li>
          ))}
      </ul>
    </div>
  ) : null;

  // Discard by spreading the hand over the board.
  const spreadView = spreadDiscard
    ? (() => {
        const n = hand.length;
        const perRow = geo.narrow ? Math.ceil(n / 2) : n;
        const rows = Math.ceil(n / perRow);
        const gap = geo.narrow ? 6 : 14;
        const fit = (W - 40 - gap * (perRow - 1)) / perRow;
        const cw = Math.min((geo.narrow ? Math.min(118, (geo.fieldH - 120) / rows - 16) : Math.min(230, geo.fieldH * 0.42)) / RATIO, fit);
        const ch = cw * RATIO;
        const rowW = Math.min(perRow, n) * (cw + gap) - gap;
        const top0 = geo.fieldTop + (geo.narrow ? 70 : geo.fieldH * 0.2);
        return (
          <div className="al-spread">
            <div className="al-instruct" style={{ top: top0 - (geo.narrow ? 62 : 74) }}>
              <p className="play-caps al-dimtext">Cleanup</p>
              <p className="al-instruct-title">Discard down to seven</p>
              <p className="al-dimtext">
                Choose {prompt!.kind === "pick" ? prompt!.min : 0}: {picks.length} chosen
              </p>
            </div>
            {hand.map((card, at) => {
              const r = Math.floor(at / perRow);
              const c = at % perRow;
              const inRow = Math.min(perRow, n - r * perRow);
              const x0 = (W - (inRow * (cw + gap) - gap)) / 2;
              const on = picks.includes(card.id);
              return (
                <button
                  key={card.id}
                  type="button"
                  className="al-card al-card-big al-spread-card"
                  data-discard={on || undefined}
                  style={{ left: x0 + c * (cw + gap), top: top0 + r * (ch + gap + 14) + (on ? 14 : 0), width: cw, height: ch, backgroundImage: cardImage(card) }}
                  onClick={() => setPicks((cur) => (cur.includes(card.id) ? cur.filter((one) => one !== card.id) : cur.length < 2 ? [...cur, card.id] : cur))}
                  aria-pressed={on}
                  aria-label={`Discard ${card.name}`}
                >
                  {on && <span className="al-under play-caps al-hot">Discard</span>}
                </button>
              );
            })}
            <span style={{ display: "none" }}>{rowW}</span>
          </div>
        );
      })()
    : null;

  const otherSeat = them;
  const steps = ["Upkeep", "Draw", "Main", "Combat", "Main 2", "End"];
  const nowStep = step.state.phase === "main1" ? 2 : step.state.phase === "combat" ? 3 : step.state.phase === "main2" ? 4 : step.state.phase === "ending" ? 5 : 2;
  const lifeDelta = (seat: SeatId) => ui.result?.life?.[seat];

  const askStyle: React.CSSProperties = geo.narrow ? { left: 0, right: 0, bottom: H - geo.handTop + 4 } : { right: 0, bottom: 4, width: Math.max(300, Math.min(520, (W - geo.W * 0.42) / 2 - 10)) };

  return (
    <div
      ref={root}
      className="play-table al-board font-sans"
      style={{ width: W, height: H, ["--w-accent" as string]: plate.accent, ["--w-hot" as string]: plate.hot, ["--w-deep" as string]: plate.deep }}
      onClick={() => menu && setMenu(null)}
    >
      <img className="al-plate" src={plate.src} alt="" draggable={false} />
      <div className="al-band-bottom" style={{ height: H - geo.handTop + (geo.narrow ? geo.lowerH + 40 : 70) }} />
      {zones}
      {field}
      {armInvite}
      {dim > 0 && <div className="al-dim" style={{ background: `rgba(${plate.deep}, ${dim / 100})` }} />}
      {lines}
      {spotView}
      {columnView}
      {castView}
      {choiceView}
      {targetLine}
      {spreadView}
      {menuView}

      {/* Top band (B1) */}
      <header className="play-band-top" data-narrow={geo.narrow || undefined}>
        <div className="play-band-line">
          {!geo.narrow && (
            <ol className="play-steps play-caps">
              {steps.map((name, at) => (
                <li key={name} data-when={at < nowStep ? "past" : at === nowStep ? "now" : undefined}>
                  {name}
                </li>
              ))}
            </ol>
          )}
          {geo.narrow && <span className="play-caps al-accent">{steps[nowStep]}</span>}
          <div className="play-others">
            <span className="play-seat" data-active={step.state.activeSeat === otherSeat.id || undefined}>
              <span className="play-seat-view">
                {step.state.prioritySeat === otherSeat.id && <i className="play-seat-mark" aria-hidden />}
                <span className="play-caps play-seat-name">{otherSeat.name}</span>
                <span className="play-num play-seat-life">
                  {otherSeat.life}
                  {lifeDelta(otherSeat.id) && <span className="play-delta al-hot">{lifeDelta(otherSeat.id)}</span>}
                </span>
                <span className="play-caps al-dimtext">{otherSeat.handCount} in hand</span>
              </span>
            </span>
            <button type="button" className="play-act">
              Menu
            </button>
          </div>
        </div>
      </header>
      {bannerView}

      {/* The hand and the lower band */}
      {handView}
      {handCountView}
      <div className="al-ghost" ref={ghost} aria-hidden />

      <div className="play-own al-own" data-narrow={geo.narrow || undefined} style={geo.narrow ? { left: 10, top: geo.handTop - geo.lowerH - 2 } : { left: 28, bottom: 14 }}>
        <span className="play-num play-own-life">
          {me.life}
          {lifeDelta(you) && <span className="play-delta al-hot">{lifeDelta(you)}</span>}
        </span>
        <p className="play-caps play-own-facts">
          <span>{me.name}</span>
          {(s.handCount === "corner" || s.handCount === "both" || (geo.narrow && s.handCount === "hand")) && (
            <span className={countAlert ? "al-hot" : undefined}>
              Hand {count}
              {countAlert ? " / 7" : ""}
            </span>
          )}
          <span>Library {me.libraryCount}</span>
          {Object.entries(me.manaPool)
            .filter(([, n]) => n > 0)
            .map(([colour, n]) => (
              <span key={colour} className="play-own-pool">
                Pool {Array.from({ length: n }, (_, at) => <i key={at} className={`ms ms-cost ms-${colour.toLowerCase()}`} aria-hidden />)}
              </span>
            ))}
        </p>
      </div>

      {!geo.narrow && logText && (
        <p className="play-log-last al-log" style={{ left: 28, bottom: 78 }}>
          <span>{logText}</span>
        </p>
      )}

      <section className="play-ask al-ask" data-narrow={geo.narrow || undefined} data-open={body ? "true" : undefined} style={askStyle} aria-live="polite">
        {body && <div className="play-ask-body play-scroll">{body}</div>}
        <div className="play-ask-row">
          <div className="play-ask-text">
            <p className="play-ask-title">{title}</p>
            {details.map((detail, at) => (
              <p key={at} className="play-ask-detail">
                {detail}
              </p>
            ))}
            {flash && <p className="play-ask-detail al-hot">{flash}</p>}
          </div>
          {actions.length > 0 && <div className="play-ask-answers">{actions}</div>}
        </div>
      </section>
      {(prompt || ui.phase === "chosen") && <div className="play-waiting" />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------

function findObject(step: Step, id: string): GameObject | undefined {
  for (const seat of step.state.seats) {
    const found = [...(seat.hand ?? []), ...seat.battlefield, ...seat.graveyard].find((object) => object.id === id);
    if (found) return found;
  }
  return step.state.stack.find((object) => object.id === id) ?? (step.ui.casting?.id === id ? step.ui.casting : undefined) ?? (step.ui.resolved?.id === id ? step.ui.resolved : undefined);
}

/** A question without its card's name in front, where the name is already written above it. */
function short(text: string, name: string | undefined): string {
  if (!name || !text.startsWith(`${name}: `)) return text;
  const rest = text.slice(name.length + 2);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

function nameOf(step: Step, id: string): string {
  if (NAMES[id]) return NAMES[id];
  return findObject(step, id)?.name ?? "";
}

/** The options of a choice: plain rows, numbered by their key; several to choose: a diamond on each, a confirm. */
function Options({ prompt, settings, picks, setPicks, send, keys, map, big, life }: { prompt: Extract<Prompt, { kind: "choice" }>; settings: Settings; picks: string[]; setPicks: (next: string[]) => void; send: (event: string) => void; keys: boolean; map: Record<string, () => void>; big: boolean; life: number }) {
  const multi = prompt.max > 1;
  const oneByOne = multi && settings.modePicker === "oneByOne";
  const costs = BMC_MODES.filter((mode) => picks.includes(mode.key)).reduce((sum, mode) => sum + mode.life, 0);
  const isBmc = prompt.options.some((option) => BMC_MODES.some((mode) => mode.key === option.key));
  const shown = oneByOne ? prompt.options.filter((option) => !picks.includes(option.key)) : prompt.options;
  const finish = () => picks.length >= prompt.min && send(`modes:${picks.join(",")}`);
  const manaOnly = !multi && prompt.options.every((option) => /^Add \{[WUBRGC]\}$/.test(option.label));
  if (big && manaOnly)
    return (
      <div className="al-symrow" role="group" aria-label={prompt.text}>
        {prompt.options.map((option, at) => {
          const colour = option.label.match(/\{([WUBRGC])\}/)![1];
          map[String(at + 1)] = () => send(`answer:${option.key}`);
          return (
            <button key={option.key} type="button" className="al-symbol al-symbol-big" onClick={() => send(`answer:${option.key}`)} aria-label={option.label}>
              <i className={`ms ms-cost ms-shadow ms-${colour.toLowerCase()}`} aria-hidden />
              <span className="play-caps">{COLOR_NAMES[colour]}</span>
              {keys && <kbd className="play-key">{at + 1}</kbd>}
            </button>
          );
        })}
      </div>
    );
  const rows = shown.map((option, at) => {
    const on = picks.includes(option.key);
    const press = () => {
      if (!multi) return send(`answer:${option.key}`);
      if (oneByOne) {
        const next = [...picks, option.key];
        if (next.length >= prompt.max) send(`modes:${next.join(",")}`);
        else setPicks(next);
        return;
      }
      setPicks(on ? picks.filter((key) => key !== option.key) : [...picks, option.key]);
    };
    map[String(at + 1)] = press;
    const mode = BMC_MODES.find((one) => one.key === option.key);
    return (
      <li key={option.key}>
        <button type="button" className="play-opt al-opt" data-big={big || undefined} aria-pressed={multi && !oneByOne ? on : undefined} onClick={press}>
          {keys && (
            <span className="play-opt-key" aria-hidden>
              {at + 1}
            </span>
          )}
          {multi && !oneByOne && <i className="al-check" data-on={on || undefined} aria-hidden />}
          <span className="min-w-0 flex-1">
            {mode ? (
              <>
                <span className="al-opt-name">{mode.name}</span>
                <span className="al-opt-rest">{mode.label.replace(`${mode.name}: `, "").replace(/ You lose \d life\./, "")}</span>
              </>
            ) : (
              <ManaText text={option.label} />
            )}
          </span>
          {mode && <span className="play-num al-opt-cost">−{mode.life}</span>}
        </button>
      </li>
    );
  });
  if (oneByOne && picks.length >= prompt.min) {
    map["Enter"] = finish;
    rows.push(
      <li key="done">
        <button type="button" className="play-opt al-opt" onClick={finish}>
          <span className="min-w-0 flex-1">Done choosing</span>
        </button>
      </li>,
    );
  }
  if (multi && !oneByOne) map["Enter"] = finish;
  return (
    <div className="al-options">
      {oneByOne && <p className="play-ask-detail">{picks.length ? `Chosen so far: ${BMC_MODES.filter((mode) => picks.includes(mode.key)).map((mode) => mode.name).join(", ")}. Choose another, or Done.` : "Choose a mode. You will be asked again for each one."}</p>}
      <ul className="play-list">{rows}</ul>
      {multi && !oneByOne && (
        <div className="al-sum">
          {isBmc && (
            <p className="al-sum-line">
              <span className="play-caps al-dimtext">You lose</span> <span className="play-num al-sum-n">{costs}</span> <span className="al-dimtext">life</span>
              {costs > 0 && (
                <span className="al-dimtext">
                  , {life} to {life - costs}
                </span>
              )}
            </p>
          )}
          <div className="al-acts">
            <button type="button" className="play-act" data-main="true" disabled={picks.length < prompt.min} onClick={finish}>
              <span className="play-act-label">{picks.length ? `Confirm ${picks.length}` : "Choose at least one"}</span>
              {keys && picks.length > 0 && <kbd className="play-key">Enter</kbd>}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Measures a box and renders a board at its size. */
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setSize({ w: Math.round(entry.contentRect.width), h: Math.round(entry.contentRect.height) }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

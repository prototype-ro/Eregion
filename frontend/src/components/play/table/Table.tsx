"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { t } from "@/lib/play/copy";
import { indexState, seatChanges } from "@/lib/play/diff";
import { handHeight, NARROW_BELOW } from "@/lib/play/layout";
import { AUTO_PASS_KEY, STOPS_KEY, loadAutoPass, loadStops, playableCount, shouldAutoPass, stepKey, storeAutoPass, storeStops, type StepKey } from "@/lib/play/priority";
import type { Answer, EngineAdapter, GameObject, ObjectId, Prompt, TableState } from "@/lib/play/protocol";
import { keepSelection, startSelection, togglePick, type Selection } from "@/lib/play/selection";
import { initialSession, sessionReducer } from "@/lib/play/session";
import type { ZoneKey } from "@/lib/play/tableWorld";
import { actionView, boardNews, cycleView, homeIndex, sameView, type TableView } from "@/lib/play/views";
import { btn } from "@/lib/ui";
import { HoverPreview, InspectSheet, ZoneSheet } from "./CardPanel";
import { LogList, TopBar } from "./Hud";
import "./play-table.css";
import { PromptBar } from "./PromptBar";
import { PlayerRail, type LifeFlash } from "./PlayerRail";
import { ShownTray } from "./ShownTray";
import type { StageArrow, StageHit, StageScene, StageUi } from "./stage";
import TableCanvas, { type CanvasHandlers } from "./TableCanvas";

const EMPTY = new Set<string>();
const MATS_KEY = "eregion.play.otherMats";
const FOLLOW_KEY = "eregion.play.follow";
const ZONE_NAMES: Record<ZoneKey, string> = {
  creatures: "Creatures",
  lands: "Lands",
  others: "Artifacts and enchantments",
  command: t("zone.command.name"),
  library: t("zone.library.name"),
  graveyard: t("zone.graveyard.name"),
  exile: t("zone.exile.name"),
};

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

/**
 * The game table. It knows the protocol and nothing about any engine: `createAdapter` hands it the link, and from then
 * on it shows snapshots and answers prompts.
 */
export default function Table({ createAdapter, exitHref, lookPanel }: { createAdapter: () => EngineAdapter; exitHref: string; lookPanel?: (close: () => void) => React.ReactNode }) {
  const [session, dispatch] = useReducer(sessionReducer, initialSession);
  const adapter = useRef<EngineAdapter | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const pointerX = useRef(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [stored, setStored] = useState<Selection>(() => startSelection(null));
  /** The view the player chose, or was taken to; null is their own table. */
  const [chosenView, setView] = useState<TableView | null>(null);
  const [news, setNews] = useState<ReadonlySet<string>>(EMPTY);
  // "Follow the action": the view goes by itself to where the game asks for something. Kept on this device.
  const [follow, setFollow] = useState(true);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(FOLLOW_KEY) === "off") setFollow(false);
    } catch {
      // No storage: the choice lasts for this visit.
    }
  }, []);
  const toggleFollow = () =>
    setFollow((on) => {
      try {
        window.localStorage.setItem(FOLLOW_KEY, on ? "off" : "on");
      } catch {
        // As above.
      }
      return !on;
    });
  const [hovered, setHovered] = useState<ObjectId | null>(null);
  const [inspected, setInspected] = useState<ObjectId | null>(null);
  const [zone, setZone] = useState<{ seat: string; zone: "graveyard" | "exile" } | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [overSeen, setOverSeen] = useState(false);
  const [lookOpen, setLookOpen] = useState(false);
  // Other players' playmats can be turned off, for speed or for taste. The choice is kept on this device.
  const [mats, setMats] = useState(true);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(MATS_KEY) === "off") setMats(false);
    } catch {
      // No storage: the choice lasts for this visit.
    }
  }, []);
  const toggleMats = () =>
    setMats((on) => {
      try {
        window.localStorage.setItem(MATS_KEY, on ? "off" : "on");
      } catch {
        // As above.
      }
      return !on;
    });
  // Priority passes itself when nothing can be played; the choice and the steps it must stop at are kept on this device.
  const [autoPass, setAutoPass] = useState(true);
  const [stops, setStops] = useState<StepKey[]>([]);
  useEffect(() => {
    try {
      setAutoPass(loadAutoPass(window.localStorage.getItem(AUTO_PASS_KEY)));
      setStops(loadStops(window.localStorage.getItem(STOPS_KEY)));
    } catch {
      // No storage: the defaults last for this visit.
    }
  }, []);
  const toggleAutoPass = () =>
    setAutoPass((on) => {
      const next = !on;
      try {
        window.localStorage.setItem(AUTO_PASS_KEY, storeAutoPass(next));
      } catch {
        // As above.
      }
      return next;
    });
  const holdPriority = useCallback(() => {
    setAutoPass(false);
    try {
      window.localStorage.setItem(AUTO_PASS_KEY, storeAutoPass(false));
    } catch {
      // As above.
    }
  }, []);
  const toggleStop = (step: StepKey) =>
    setStops((current) => {
      const next = current.includes(step) ? current.filter((key) => key !== step) : [...current, step];
      try {
        window.localStorage.setItem(STOPS_KEY, storeStops(next));
      } catch {
        // As above.
      }
      return next;
    });
  /** The prompt that was just answered, kept in place, inert, while the next one is on its way. */
  const [pendingPrompt, setPendingPrompt] = useState<Prompt | null>(null);
  const lastAutoPass = useRef<string | null>(null);
  /** What was chosen for the last answer sent, in case the engine refuses it and asks again. */
  const [carried, setCarried] = useState<{ id: string; kind: string; selection: Selection } | null>(null);
  const [flashes, setFlashes] = useState<Record<string, LifeFlash>>({});
  const reducedMotion = useReducedMotion();

  // ---- The link ----
  useEffect(() => {
    const link = createAdapter();
    adapter.current = link;
    const offMessage = link.onMessage((message) => dispatch({ type: "message", message }));
    const offStatus = link.onStatus?.((status) => dispatch({ type: "link", status }));
    link.connect().catch((error: unknown) => dispatch({ type: "failed", message: error instanceof Error ? error.message : "The game cannot be reached." }));
    return () => {
      offMessage();
      offStatus?.();
      link.close();
      adapter.current = null;
    };
  }, [createAdapter]);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { state, prompt, you } = session;
  // A prompt that comes back after a refusal (an error, then the same question) starts from what the player had chosen.
  // The error names the prompt it refused; the question that follows is that one again, under the same id or a new one.
  const fresh = useMemo(() => (prompt && carried && carried.kind === prompt.kind && (session.errorPrompt === carried.id || prompt.id === carried.id) ? keepSelection(prompt, carried.selection) : startSelection(prompt)), [prompt, session.errorPrompt, carried]);
  const selection = stored.promptId === (prompt?.id ?? null) ? stored : fresh;
  const change = useCallback((patch: Partial<Selection>) => setStored((current) => ({ ...(current.promptId === (prompt?.id ?? null) ? current : fresh), ...patch })), [prompt, fresh]);

  const index = useMemo(() => (state ? indexState(state) : new Map()), [state]);
  const playable = prompt?.kind === "priority" ? [...index.values()].filter((placed) => placed.object.canAct).length : 0;
  const meaningfulPlayable = prompt?.kind === "priority" ? playableCount(index.values()) : 0;
  const activeStep = stepKey(state?.step ?? null, state?.phase ?? null);
  const opponentQuiet = !!state && state.stage === "playing" && state.activeSeat !== you && state.stack.length === 0;
  const autoPassing = shouldAutoPass({ prompt, playable: meaningfulPlayable, step: activeStep, stops, enabled: autoPass, opponentQuiet });
  const narrow = size.width < NARROW_BELOW;
  const youIndex = state ? state.seats.findIndex((seat) => seat.id === you) : -1;
  const home = state ? homeIndex(state, you) : 0;
  const view = useMemo<TableView>(() => (chosenView && (chosenView.kind === "overview" || (state && state.seats[chosenView.index])) ? chosenView : { kind: "seat", index: home }), [chosenView, state, home]);
  const atHome = view.kind === "seat" && view.index === home;

  const railWidth = narrow ? 0 : 236;
  const top = narrow ? 66 + 52 : 52;
  const bottom = size.width === 0 ? 0 : handHeight(size.width, size.height) + (narrow ? 128 : 6);
  const inset = useMemo(() => ({ top: top + (narrow ? 6 : 14), right: narrow ? 6 : 150, bottom: bottom + (narrow ? 4 : 10), left: narrow ? 6 : railWidth }), [top, bottom, narrow, railWidth]);

  // Life totals that just moved are marked on the plates for a moment.
  const previous = useRef<TableState | null>(null);
  useEffect(() => {
    if (!state) return;
    const changes = seatChanges(previous.current, state).filter((change) => change.life !== 0);
    previous.current = state;
    if (changes.length === 0) return;
    const key = Date.now();
    setFlashes((current) => ({ ...current, ...Object.fromEntries(changes.map((change) => [change.seat, { delta: change.life, key }])) }));
    const timer = setTimeout(() => setFlashes((current) => Object.fromEntries(Object.entries(current).filter(([, flash]) => flash.key !== key))), 1800);
    return () => clearTimeout(timer);
  }, [state]);

  // Follow the action: a new question, or a combat that starts or ends, takes the view to where it happens. What the
  // player is asked about is never left out of sight; in between they are free to look anywhere.
  const promptId = prompt?.id;
  const combatKey = state ? state.combat.map((group) => `${group.attacker}>${group.defending}`).join(",") : "";
  useEffect(() => {
    if (!state) return;
    const to = actionView(state, prompt, you);
    if (!to) return;
    // Without the setting, only a question that cannot be answered from here moves the view.
    if (!follow && !(prompt && prompt.kind !== "priority")) return;
    setView((current) => (current && sameView(current, to) ? current : to));
    // Only when a new prompt arrives or the combat changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptId, combatKey, follow]);

  // A table that changed while the player looked elsewhere is marked on the rail until they look at it.
  const newsFrom = useRef<TableState | null>(null);
  useEffect(() => {
    if (!state) return;
    const changed = boardNews(newsFrom.current, state);
    newsFrom.current = state;
    setNews((current) => {
      const next = new Set(current);
      for (const id of changed) next.add(id);
      if (view.kind === "overview") next.clear();
      else {
        const seen = state.seats[view.index]?.id;
        if (seen) next.delete(seen);
      }
      return next.size === current.size && [...next].every((id) => current.has(id)) ? current : next;
    });
  }, [state, view]);

  // Development only: lets a browser test read what the table was last told.
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") (window as unknown as { __playSession?: unknown }).__playSession = session;
  }, [session]);

  // ---- Answering ----
  const submit = useCallback(
    (answer: Answer, keepVisible: boolean) => {
      if (!prompt) return;
      // Cleared first: an adapter may answer within the call, and that next prompt must not be wiped.
      setCarried({ id: prompt.id, kind: prompt.kind, selection });
      if (keepVisible) setPendingPrompt(prompt);
      dispatch({ type: "answered" });
      adapter.current?.send({ t: "answer", id: prompt.id, answer });
    },
    [prompt, selection],
  );
  const send = useCallback((answer: Answer) => submit(answer, true), [submit]);
  const cancel = useCallback(() => {
    if (!prompt) return;
    setPendingPrompt(null);
    dispatch({ type: "answered" });
    adapter.current?.send({ t: "cancel", id: prompt.id });
  }, [prompt]);

  // When the player has nothing to play and the step is not a stop, pass without a click.
  useEffect(() => {
    if (!prompt) {
      lastAutoPass.current = null;
      return;
    }
    if (!autoPassing || lastAutoPass.current === prompt.id) return;
    lastAutoPass.current = prompt.id;
    submit({ kind: "pass" }, false);
  }, [prompt, autoPassing, submit]);

  // The answered prompt stays in its place, inert, for a short moment while the next one is on its way.
  useEffect(() => {
    if (!pendingPrompt) return;
    if (prompt) {
      setPendingPrompt(null);
      return;
    }
    const timer = window.setTimeout(() => setPendingPrompt(null), 600);
    return () => window.clearTimeout(timer);
  }, [pendingPrompt, prompt]);

  /** Cards the prompt brought with it, that lie in no zone on the table. */
  const shown = useMemo<GameObject[]>(() => (prompt && (prompt.kind === "pick" || prompt.kind === "order" || prompt.kind === "piles") ? prompt.shown : []), [prompt]);

  const label = useCallback(
    (id: string): string => {
      const seat = state?.seats.find((candidate) => candidate.id === id);
      if (seat) return seat.id === you ? `${seat.name} (you)` : seat.name;
      const object = index.get(id)?.object ?? shown.find((candidate) => candidate.id === id);
      if (!object) return "A hidden card";
      return object.name || t("badge.faceDown");
    },
    [state, index, you, shown],
  );

  /** Tries a tap on an object as an answer to the open prompt. True when the tap was used. */
  const choose = useCallback(
    (id: ObjectId): boolean => {
      if (!prompt) return false;
      switch (prompt.kind) {
        case "priority":
          if (!index.get(id)?.object.canAct) return false;
          send({ kind: "act", object: id });
          return true;
        case "pick":
          if (!prompt.objects.includes(id) && !prompt.seats.includes(id)) return false;
          change({ picks: togglePick(selection.picks, id, prompt.max) });
          return true;
        case "mana":
          if (!prompt.payable.includes(id)) return false;
          send({ kind: "mana", source: id });
          return true;
        case "attackers": {
          if (!prompt.canAttack.includes(id)) return false;
          const attacks = { ...selection.attacks };
          if (attacks[id]) delete attacks[id];
          else attacks[id] = selection.defender ?? prompt.defenders[0];
          change({ attacks });
          return true;
        }
        case "blockers": {
          if (prompt.canBlock.includes(id)) {
            const blocks = { ...selection.blocks };
            if (blocks[id]) {
              delete blocks[id];
              change({ blocks, armed: null });
            } else if (prompt.attackers.length === 1) change({ blocks: { ...blocks, [id]: prompt.attackers[0] }, armed: null });
            else change({ armed: selection.armed === id ? null : id });
            return true;
          }
          if (prompt.attackers.includes(id) && selection.armed) {
            change({ blocks: { ...selection.blocks, [selection.armed]: id }, armed: null });
            return true;
          }
          return false;
        }
        default:
          return false;
      }
    },
    [prompt, index, selection, change, send],
  );

  const actionFor = (object: GameObject): string | null => {
    if (!prompt) return null;
    const id = object.id;
    if (prompt.kind === "priority" && object.canAct) return index.get(id)?.zone === "battlefield" ? "Use" : object.typeLine.includes("Land") ? "Play" : "Cast";
    if (prompt.kind === "pick" && prompt.objects.includes(id)) return selection.picks.includes(id) ? "Remove choice" : "Choose";
    if (prompt.kind === "mana" && prompt.payable.includes(id)) return "Tap for mana";
    if (prompt.kind === "attackers" && prompt.canAttack.includes(id)) return selection.attacks[id] ? "Hold back" : "Attack";
    if (prompt.kind === "blockers" && (prompt.canBlock.includes(id) || (prompt.attackers.includes(id) && selection.armed))) return selection.blocks[id] ? "Do not block" : "Block";
    return null;
  };

  // ---- What the stage is told ----
  const ui = useMemo<StageUi>(() => {
    const selectable = new Set<string>();
    const selected = new Set<string>();
    const attacking = new Set<ObjectId>();
    const arrows: StageArrow[] = [];
    let dimOthers = false;
    if (state) {
      for (const group of state.combat) {
        attacking.add(group.attacker);
        arrows.push({ from: group.attacker, to: group.defending, strong: false });
        for (const blocker of group.blockers) arrows.push({ from: blocker, to: group.attacker, strong: true });
      }
      for (const object of state.stack) for (const target of object.targets) arrows.push({ from: object.id, to: target, strong: false });
    }
    if (prompt && state) {
      switch (prompt.kind) {
        case "priority":
          for (const placed of index.values()) if (placed.object.canAct) selectable.add(placed.object.id);
          break;
        case "pick":
          prompt.objects.forEach((id) => selectable.add(id));
          selection.picks.forEach((id) => selected.add(id));
          if (prompt.source) for (const id of selection.picks) arrows.push({ from: prompt.source, to: id, strong: true });
          dimOthers = prompt.objects.length > 0;
          break;
        case "mana":
          prompt.payable.forEach((id) => selectable.add(id));
          dimOthers = prompt.payable.length > 0;
          break;
        case "attackers":
          prompt.canAttack.forEach((id) => selectable.add(id));
          for (const [attacker, defender] of Object.entries(selection.attacks)) {
            selected.add(attacker);
            attacking.add(attacker);
            arrows.push({ from: attacker, to: defender, strong: true });
          }
          dimOthers = true;
          break;
        case "blockers":
          prompt.canBlock.forEach((id) => selectable.add(id));
          prompt.attackers.forEach((id) => selectable.add(id));
          for (const [blocker, attacker] of Object.entries(selection.blocks)) {
            selected.add(blocker);
            arrows.push({ from: blocker, to: attacker, strong: true });
          }
          if (selection.armed) selected.add(selection.armed);
          dimOthers = true;
          break;
        case "order":
          prompt.objects.forEach((id) => selected.add(id));
          break;
        case "distribute":
          prompt.among.forEach((id) => selected.add(id));
          break;
        default:
          break;
      }
    }
    return { selectable, selected, dimOthers, attacking, arrows, raised: hovered };
  }, [state, prompt, selection, index, hovered]);

  const scene = useMemo<Omit<StageScene, "dpr"> | null>(
    () => (state && size.width > 0 ? { width: size.width, height: size.height, state, you, ui, reducedMotion, view, inset, narrow, mats, zoneNames: ZONE_NAMES } : null),
    [state, size.width, size.height, you, ui, reducedMotion, view, inset, narrow, mats],
  );

  // ---- Pointer ----
  const pickSeat = useCallback(
    (id: string) => {
      if (prompt?.kind === "pick" && prompt.seats.includes(id)) change({ picks: togglePick(selection.picks, id, prompt.max) });
      else if (prompt?.kind === "attackers" && prompt.defenders.includes(id)) change({ defender: id });
    },
    [prompt, selection, change],
  );
  const onTap = (hit: StageHit, touch: boolean) => {
    if (!state) return;
    if (hit.kind === "object") {
      if (choose(hit.id)) return;
      const placed = index.get(hit.id);
      if (!placed) return;
      const seatIndex = state.seats.findIndex((seat) => seat.id === placed.seat);
      const onBoard = placed.zone !== "stack" && placed.zone !== "hand";
      // From far away a tap first walks over to that table; there, the same tap opens the card or the pile.
      if (onBoard && seatIndex >= 0 && !(view.kind === "seat" && view.index === seatIndex)) return setView({ kind: "seat", index: seatIndex });
      if (placed.zone === "graveyard" || placed.zone === "exile") return setZone({ seat: placed.seat, zone: placed.zone });
      if (touch) setInspected(hit.id);
      return;
    }
    if (hit.kind === "seat") {
      const seat = state.seats[hit.index];
      if (!seat) return;
      if (view.kind === "seat" && view.index === hit.index) return;
      setView({ kind: "seat", index: hit.index });
    }
  };
  const handlers: CanvasHandlers = {
    onHover: setHovered,
    onTap,
    onInspect: (id) => {
      setHovered(null);
      setInspected(id);
    },
    isActive: (hit) => hit.kind === "object" && (ui.selectable.has(hit.id) || ["graveyard", "exile"].includes(index.get(hit.id)?.zone ?? "")),
  };

  // Space passes priority, so a desktop player need not reach for the button every time.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key === "Escape") {
        setInspected(null);
        setZone(null);
        setLogOpen(false);
        return;
      }
      const typing = target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      const sheet = inspected !== null || zone !== null || logOpen || lookOpen;
      if (state && !typing && !sheet && !event.metaKey && !event.ctrlKey && !event.altKey) {
        // Tab walks round the table, Home comes back, O is the overview.
        if (event.key === "Tab") {
          event.preventDefault();
          return setView(cycleView(state, view, you, event.shiftKey ? -1 : 1));
        }
        if (event.key === "Home") {
          event.preventDefault();
          return setView(null);
        }
        if (event.key === "o" || event.key === "O") {
          event.preventDefault();
          return setView(view.kind === "overview" ? null : { kind: "overview" });
        }
      }
      if (event.code !== "Space" || prompt?.kind !== "priority" || (target && ["BUTTON", "INPUT", "A", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      event.preventDefault();
      send({ kind: "pass" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prompt, send, state, view, you, inspected, zone, logOpen, lookOpen]);

  // ---- Words ----
  const seatName = (id: string) => state?.seats.find((seat) => seat.id === id)?.name ?? null;
  const mine = state?.seats.find((seat) => seat.id === you) ?? null;
  const waiting = !session.ready
    ? session.error ?? "Sitting down at the table..."
    : session.winners
      ? "The game is over."
      : mine?.lost
        ? "You are out of this game. The others play on."
        : you === null
        ? t("status.spectating")
        : state?.stage === "pregame"
          ? "Waiting for the others to keep their hands."
          : `${t("status.waitingFor", { player: seatName(state?.prioritySeat ?? state?.activeSeat ?? "") ?? "the table" })}.`;
  const viewedSeat = state && view.kind === "seat" ? state.seats[view.index] : null;
  /** One line that says whose table this is and whose move it is. */
  const turnOf = state?.seats.find((seat) => seat.id === state.activeSeat) ?? null;
  const turnLine = !state || state.stage !== "playing" || !turnOf ? null : turnOf.id === you ? t("status.yourTurn") : `${turnOf.name}'s turn`;
  const offTable = prompt?.kind === "pick" ? prompt.objects.filter((id) => !index.has(id) && !shown.some((object) => object.id === id)) : [];
  const visiblePrompt = autoPassing ? null : (prompt ?? pendingPrompt);
  const promptBusy = visiblePrompt !== null && !prompt;
  const sourceObject = useMemo(() => {
    if (!visiblePrompt) return null;
    if (visiblePrompt.source) {
      const found = index.get(visiblePrompt.source)?.object ?? shown.find((object) => object.id === visiblePrompt.source);
      if (found) return found;
    }
    if (visiblePrompt.kind === "priority" && state && state.stack.length > 0) return state.stack[0];
    return null;
  }, [visiblePrompt, index, shown, state]);
  const sourceTag = sourceObject
    ? sourceObject.kind === "spell"
      ? "Spell"
      : sourceObject.kind === "ability"
        ? "Ability"
        : visiblePrompt?.kind === "priority"
          ? t("prompt.priority.title")
          : "Trigger"
    : null;
  const passLabel = visiblePrompt?.kind !== "priority"
    ? undefined
    : state && state.stack.length > 0
      ? t("prompt.priority.pass")
      : state?.activeSeat === you && state?.phase === "main1"
        ? "Pass to combat"
        : state?.activeSeat === you && state?.phase === "main2"
          ? "Pass to end step"
          : t("prompt.priority.pass");
  const hoverObject = hovered ? index.get(hovered)?.object : undefined;
  const inspectObject = inspected ? (index.get(inspected)?.object ?? shown.find((object) => object.id === inspected)) : undefined;
  const zoneSeat = zone ? state?.seats.find((seat) => seat.id === zone.seat) : undefined;
  const winners = session.winners?.map((id) => seatName(id) ?? "Someone") ?? null;
  const handBand = size.width > 0 ? handHeight(size.width, size.height) : 0;
  const sideRoom = Math.max(0, (size.width - Math.min(size.width * 0.46, 820)) / 2 - 28);

  return (
    <div ref={root} className="play-table font-sans" onPointerMove={(event) => (pointerX.current = event.clientX)}>
      <TableCanvas scene={scene} handlers={handlers} />

      {state && (
        <PlayerRail
          state={state}
          you={you}
          view={view}
          narrow={narrow}
          top={narrow ? 66 : 52}
          bottom={handBand + 20}
          onView={(to) => setView(to.kind === "seat" && to.index === home ? null : to)}
          pickable={prompt?.kind === "pick" ? new Set(prompt.seats) : prompt?.kind === "attackers" && prompt.defenders.length > 1 ? new Set(prompt.defenders) : EMPTY}
          picked={prompt?.kind === "pick" ? new Set(selection.picks) : prompt?.kind === "attackers" ? new Set([selection.defender ?? prompt.defenders[0]]) : EMPTY}
          pickLabel={prompt?.kind === "attackers" ? "Attack" : "Choose"}
          onPick={pickSeat}
          flashes={flashes}
          news={news}
        />
      )}

      {/* Where the player is looking, whose turn it is, and the way home. */}
      {state && (
        <div className="pointer-events-none absolute z-10 flex items-center gap-2" style={narrow ? { left: 8, right: 8, top: top + 6, justifyContent: "space-between" } : { left: railWidth + 8, top: top + 12 }}>
          <p className="play-where" role="status">
            <span className="font-semibold text-ink">{view.kind === "overview" ? "Overview" : atHome ? "Your table" : `${viewedSeat?.name ?? "A player"}'s table`}</span>
            {turnLine && <span className={turnOf?.id === you ? "text-accent-text" : "text-muted"}>{turnLine}</span>}
          </p>
          {!atHome && (
            <button type="button" className={`${btn.glass} pointer-events-auto`} onClick={() => setView(null)}>
              {narrow ? "My table" : "Back to my table"}
            </button>
          )}
        </div>
      )}

      {/* The stack is held up at the right edge; this names it. */}
      {state && state.stack.length > 0 && (
        <p className="play-where pointer-events-none absolute z-10 !gap-2" style={{ right: narrow ? 8 : 20, top: top + (narrow ? 50 : 12), ...(narrow ? { height: 28, fontSize: 12 } : null) }}>
          <span className="font-semibold text-ink">{t("zone.stack.name")}</span>
          <span className="font-mono text-muted">{state.stack.length}</span>
        </p>
      )}

      <TopBar
        state={state}
        narrow={narrow}
        exitHref={exitHref}
        lastLog={session.log.at(-1)?.text ?? null}
        linkNote={session.mismatch ? "Protocol mismatch" : session.ready && session.link === "connecting" ? "Reconnecting" : session.link === "closed" && session.ready ? "Disconnected" : null}
        canConcede={!!mine && !mine.lost && !session.winners}
        onLog={() => setLogOpen(true)}
        onConcede={() => adapter.current?.send({ t: "concede" })}
        onResync={() => adapter.current?.send({ t: "resync" })}
        onUndo={() => adapter.current?.send({ t: "undo" })}
        onLook={lookPanel ? () => setLookOpen(true) : undefined}
        mats={mats}
        onMats={toggleMats}
        follow={follow}
        onFollow={toggleFollow}
        autoPass={autoPass}
        onAutoPass={toggleAutoPass}
        stops={stops}
        onStop={toggleStop}
      />

      {prompt && (prompt.kind === "pick" || prompt.kind === "order" || prompt.kind === "piles") && prompt.shown.length > 0 && (
        <ShownTray key={prompt.id} prompt={prompt} selection={selection} narrow={narrow} top={top} pick={(id) => prompt.kind === "pick" && change({ picks: togglePick(selection.picks, id, prompt.max) })} choosePile={(pile) => send({ kind: "piles", pile })} onInspect={(object) => setInspected(object.id)} />
      )}

      {lookOpen && lookPanel?.(() => setLookOpen(false))}

      {/* The prompt: above the hand on a phone, in the corner beside it on a wide screen. */}
      <div className="absolute z-20" style={narrow ? { left: 6, right: 6, bottom: handBand + 4, maxHeight: "62%", display: "flex" } : { right: 14, bottom: 14, width: Math.max(300, Math.min(400, sideRoom)), maxHeight: "70%", display: "flex" }}>
        <div className="flex max-h-full w-full flex-col justify-end">
          <PromptBar
            prompt={visiblePrompt}
            selection={selection}
            change={change}
            answer={send}
            cancel={cancel}
            label={label}
            offTable={offTable}
            pick={(id) => prompt?.kind === "pick" && change({ picks: togglePick(selection.picks, id, prompt.max) })}
            error={session.ready ? session.error : null}
            waiting={waiting}
            playable={playable}
            source={sourceObject}
            sourceTag={sourceTag}
            busy={promptBusy}
            passLabel={passLabel}
            onHold={visiblePrompt?.kind === "priority" && autoPass ? holdPriority : null}
          />
        </div>
      </div>

      {!narrow && sideRoom >= 240 && (
        <aside className="play-panel absolute z-10 flex flex-col px-4 py-3" style={{ left: 14, bottom: 14, width: Math.min(380, sideRoom), height: Math.max(110, handBand - 20) }}>
          <LogList log={session.log} seatName={seatName} you={you} />
        </aside>
      )}

      {hoverObject && !inspectObject && !narrow && shown.length === 0 && <HoverPreview object={hoverObject} controller={seatName(hoverObject.controller)} side={pointerX.current < size.width - 420 ? "right" : "left"} offset={pointerX.current < size.width - 420 ? 14 : railWidth + 8} top={pointerX.current < size.width - 420 ? top + 14 : top + 58} />}

      {zone && zoneSeat && <ZoneSheet title={`${t(zone.zone === "graveyard" ? "zone.graveyard.name" : "zone.exile.name")}: ${zoneSeat.name}`} objects={zoneSeat[zone.zone]} onInspect={(object) => setInspected(object.id)} onClose={() => setZone(null)} />}

      {logOpen && (
        <div className="absolute inset-0 z-40 flex items-end" role="dialog" aria-modal="true" aria-label="Game log">
          <button type="button" className="absolute inset-0 cursor-default bg-black/70" onClick={() => setLogOpen(false)} aria-label="Close" />
          <div className="play-panel play-rise relative flex h-[62%] w-full flex-col !rounded-b-none p-4">
            <div className="flex items-center justify-between pb-3">
              <h2 className="font-display text-[28px] leading-none">Log</h2>
              <button type="button" className={btn.secondary} onClick={() => setLogOpen(false)}>
                Close
              </button>
            </div>
            <LogList log={session.log} seatName={seatName} you={you} />
          </div>
        </div>
      )}

      {inspectObject && (
        <InspectSheet
          object={inspectObject}
          controller={seatName(inspectObject.controller)}
          action={actionFor(inspectObject)}
          onAct={() => {
            choose(inspectObject.id);
            setInspected(null);
          }}
          onClose={() => setInspected(null)}
        />
      )}

      {winners && !overSeen && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Game over">
          <div className="absolute inset-0 bg-black/70" />
          <div className="play-panel play-rise relative w-[min(440px,100%)] p-7 text-center">
            <p className="font-mono text-[12px] tracking-[0.18em] text-muted uppercase">{t("over.title")}</p>
            <h2 className="pt-2 font-display text-[52px] leading-none">{winners.length === 0 ? "No winner" : session.winners?.includes(you ?? "") ? t("over.youWon") : winners.length === 1 ? t("over.winner", { player: winners[0] }) : `${winners.join(" and ")} win`}</h2>
            <div className="flex flex-wrap justify-center gap-3 pt-7">
              <button type="button" className={btn.large.secondary} onClick={() => setOverSeen(true)}>
                Look at the table
              </button>
              <Link href={exitHref} className={btn.large.primary}>
                Back to Play
              </Link>
            </div>
          </div>
        </div>
      )}

      {!state && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
          <div>
            <p className="font-display text-[44px] leading-none">Eregion</p>
            <p className={`pt-3 text-[15px] ${session.error ? "text-danger" : "text-muted"}`} role="status">
              {session.error ?? "Sitting down at the table..."}
            </p>
            {session.error && (
              <Link href={exitHref} className={`${btn.large.secondary} mt-6`}>
                Back to Play
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

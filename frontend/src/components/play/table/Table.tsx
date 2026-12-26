"use client";

import Link from "next/link";
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { t } from "@/lib/play/copy";
import { countRender } from "@/lib/play/devCount";
import { indexState, seatChanges, type Placed } from "@/lib/play/diff";
import { canNudge, countdown, errorCopy, isFatal, isQuiet, mayTryAgain, NUDGE_EVERY_MS, nudgedFrom, takeBackWhy, waitedSeat, type Nudged } from "@/lib/play/liveness";
import { cardMenu, hasOtherFace, type MenuEntry } from "@/lib/play/cardMenu";
import { AUTO_PAY_KEY, cleanLabel, isQuickPick, KEY_HINTS_KEY, keyOutcome, loadSwitch, passingOver, payKey, shouldAutoPay, storeSwitch, type Passing } from "@/lib/play/flow";
import { handHeight, NARROW_BELOW, planHand, planStack } from "@/lib/play/layout";
import { onlyFreeMana, playableSplit } from "@/lib/play/priority";
import type { Answer, EngineAdapter, GameObject, LinkStatus, ManualAction, ObjectId, Prompt, ServerMessage, TableState } from "@/lib/play/protocol";
import { webglWorks } from "@/lib/play/webgl";
import { aboutTop, announcements, castingSpot, engineLost, ENGINE_LOST_MS, offerStands, type TakeBackOffer, dropsOnField, groupPiles, isHandDiscard, leftTop, liftsOnClick, liftVerb, overLimit, ownResolved, pileKey, pileMap, planSpot, setPileAttack, stackKind, TABLE_ACTIONS, type Announcement, type PileOverrides } from "@/lib/play/actions";
import { mulliganView, type MulliganView } from "@/lib/play/mulligan";
import { chooseKey, keepSelection, startSelection, togglePick, type Selection } from "@/lib/play/selection";
import { initialSession, sessionReducer } from "@/lib/play/session";
import type { ZoneKey } from "@/lib/play/tableWorld";
import { actionView, boardNews, cycleView, homeIndex, sameView, showsOwnHand, type TableView } from "@/lib/play/views";
import { DEFAULT_SETTINGS, layoutOf, loadSettings, SETTINGS_KEY, storeSettings, worldOf, worldVars, type TableSettings, type World } from "@/lib/play/worlds";
import { CardMenu } from "./CardMenu";
import { HoverPreview, InspectSheet, ZoneSheet } from "./CardPanel";
import { GlBoundary, GlOff } from "./GlOff";
import { LogList, OwnCorner, TopBand, type LifeFlash } from "./Hud";
import PaintedCanvas from "./PaintedCanvas";
import { soundEvents, unlock } from "./fx/sound";
import { applyFxJson, FX_DEFAULTS, FX_KEY, paceFx, type TableFx } from "@/lib/play/fx";
import { bannerMs, queueBanners } from "@/lib/play/beats";
import { DEFAULT_SPEED, loadSpeed, nextSpeed, PACE_VAR, paceOf, SPEED_KEY, storeSpeed, type Speed } from "@/lib/play/pace";
import { useBeats } from "./useBeats";
import type { PaintedScene, PaintedStage } from "./painted";
import "./play-table.css";
import { Act, PromptBar } from "./PromptBar";
import { legalLine, notLegalWhy, ownTargetQuestion, pickTitle, respondLine } from "@/lib/play/targets";
import { ShownTray } from "./ShownTray";
import { clearPlace, besideClear, boxAt } from "@/lib/play/placement";
import { castsOnField, CHOSEN_HOLD, fieldDepths, wordsOrder, type CastHoldOptions } from "@/lib/play/castHold";
import { Banner, CarryGhost, CastSpot, ChoiceAt, NoteAt, WaitingAt, useKeepOff, PileAttackAt, SpotLinger, SpotWords, TakeBack, UndoAt, useAnchor } from "./Actions";
import { Mulligan } from "./Mulligan";
import { StackColumn, StackSheet } from "./StackColumn";
import type { StageArrow, StageHit, StageScene, StageUi, TableStage } from "./stage";
import TableCanvas, { type CanvasHandlers } from "./TableCanvas";
import { createPileStore, ZoneLabel } from "./ZoneLabel";
// social: talk, pointers, spectators, rematch, summary (components/play/table/social)
import { SocialLayer } from "./social/SocialLayer";
import { TalkButton } from "./social/Talk";
import { useSocial } from "./social/useSocial";
// manual: actions by hand (components/play/table/manual, lib/play/manual.ts)
import { actionLabel, approvalOf, MANUAL_COPY, manualLine } from "@/lib/play/manual";
import { ApprovalAt, ApprovalDocked, ManualNotes } from "./manual/ManualLayer";
import { ManualPanelView } from "./manual/Panels";
import { SeatMenu, useSeatMenu } from "./manual/SeatMenu";
import { useManual } from "./manual/useManual";

const EMPTY = new Set<string>();
const NO_IDS: string[] = [];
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

/** A function that never changes and always calls the latest one given: for handlers handed to memoised children. */
function useStable<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
}

/** The card under the pointer and whether F turned it over. Kept outside React's state: a hover renders only the card panel. */
interface Hover {
  id: ObjectId | null;
  flip: boolean;
}
const NO_HOVER: Hover = { id: null, flip: false };
interface HoverStore {
  get: () => Hover;
  set: (id: ObjectId | null) => void;
  toggleFlip: () => void;
  subscribe: (listener: () => void) => () => void;
}
function createHoverStore(): HoverStore {
  let now = NO_HOVER;
  const listeners = new Set<() => void>();
  const put = (next: Hover) => {
    now = next;
    listeners.forEach((listener) => listener());
  };
  return {
    get: () => now,
    // The other face shown by F is for that one card.
    set: (id) => {
      if (id !== now.id) put(id === null ? NO_HOVER : { id, flip: false });
    },
    toggleFlip: () => {
      if (now.id !== null) put({ id: now.id, flip: !now.flip });
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The card under the pointer, large, beside the table. The only thing a hover renders. */
const HoverCard = memo(function HoverCard({ store, index, off, liftedId, seatName, pointerX, width, top }: { store: HoverStore; index: Map<ObjectId, Placed>; off: boolean; liftedId: ObjectId | null; seatName: (id: string) => string | null; pointerX: React.RefObject<number>; width: number; top: number }) {
  countRender("HoverCard");
  const at = useSyncExternalStore(store.subscribe, store.get, () => NO_HOVER);
  const object = at.id ? index.get(at.id)?.object : undefined;
  if (!object || off || object.id === liftedId) return null;
  return <HoverPreview object={object} controller={seatName(object.controller)} side={pointerX.current < width - 420 ? "right" : "left"} offset={28} top={top} flipped={at.flip && hasOtherFace(object)} />;
});

/** What a nudged player is shown: who nudged, how long until the game answers for them, and "I am here". */
function NudgedNotice({ nudged, by, top, narrow, onHere }: { nudged: Nudged; by: string; top: number; narrow: boolean; onHere: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);
  const left = nudged.until - now;
  return (
    <div className="play-nudged" data-narrow={narrow} role="alert" style={{ top }}>
      <span>
        {t("nudged.title", { player: by })} {left > 0 ? t("nudged.countdown", { time: countdown(nudged.until, now) }) : t("nudged.away")}
      </span>
      <Act main onClick={onHere}>
        {t("nudged.here")}
      </Act>
    </div>
  );
}

/** How long the outlines of what could be chosen stay after a question was answered, for the next question to arrive. */
const LIT_HOLD_MS = 900;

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
/**
 * How long a cost paid without asking stays in view first, to pay at once (Enter) or stop it (Esc). Short: the player
 * just cast the spell, and every such cast waited this long before anything happened. Not stretched by the speed
 * setting: it is a wait on the player's own action, not something to read.
 */
const PAY_BEAT_MS = 200;
/** After the view moved by itself, the next snapshot waits this long for it to arrive (at Fast). */
const VIEW_ARRIVE_MS = 320;

/** How long the drawing just left stays under the new one. The new one fades in over it (play-actions.css). */
const CANVAS_HANDOVER_MS = 700;

const BandTop = memo(TopBand);
const Corner = memo(OwnCorner);
const Log = memo(LogList);
const Ask = memo(PromptBar);
const Stack = memo(StackColumn);

export default function Table({ createAdapter, exitHref, lookPanel, castHold = CHOSEN_HOLD, settingsPatch, worldOverride }: { createAdapter: () => EngineAdapter; exitHref: string; lookPanel?: (close: () => void) => React.ReactNode; /** How the card being cast is held (lib/play/castHold.ts): on the field, clear of the player's permanents, unless a lab says otherwise. */ castHold?: CastHoldOptions; /** A lab's own settings, laid over this device's and never stored. */ settingsPatch?: Partial<TableSettings>; /** Development only (/dev/world-lab): a world that is not in WORLDS, drawn in place of the chosen one. */ worldOverride?: World }) {
  countRender("Table");
  const [session, dispatch] = useReducer(sessionReducer, initialSession);
  const adapter = useRef<EngineAdapter | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const pointerX = useRef(0);
  const pointerY = useRef(0);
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
  // The card under the pointer goes straight to the stage (setRaised) and to the card panel (HoverCard): the table
  // itself does not render for a hover.
  const hover = useMemo(createHoverStore, []);
  // The pile under the pointer goes the same way: to its own store, which only the pile's floating name reads.
  const pileHover = useMemo(createPileStore, []);
  const raisedStage = useRef<{ setRaised(id: ObjectId | null): void } | null>(null);
  const setHovered = useCallback(
    (id: ObjectId | null) => {
      hover.set(id);
      raisedStage.current?.setRaised(id);
    },
    [hover],
  );
  const [inspected, setInspected] = useState<ObjectId | null>(null);
  /** How the inspected card opens: on its other face, or on its words alone. */
  const [inspectMode, setInspectMode] = useState<{ back: boolean; text: boolean }>({ back: false, text: false });
  /** A card's menu, open at a point of the window. */
  const [cardMenuAt, setCardMenuAt] = useState<{ id: ObjectId; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!inspected) setInspectMode((mode) => (mode.back || mode.text ? { back: false, text: false } : mode));
  }, [inspected]);
  /** The browser has no WebGL: the battlefield is not drawn and the table says why. */
  // Asked before the first drawing, so a stage is not even tried (the table only renders in the browser).
  const [glOff, setGlOff] = useState(() => typeof document !== "undefined" && !webglWorks(() => document.createElement("canvas")));
  const [zone, setZone] = useState<{ seat: string; zone: "graveyard" | "exile" } | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  /**
   * The last log line above the player's corner. Closing the log puts it away for the rest of this visit: the Log
   * button in the top band (always there, at every width) is what opens the log again.
   */
  const [logLine, setLogLine] = useState(true);
  const closeLog = useCallback(() => {
    setLogOpen(false);
    setLogLine(false);
  }, []);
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
  // The effects as this player likes them: the lab's "Copy settings" JSON kept under FX_KEY applies as it is. Sound is
  // the one switch in the menu; it is off until the player turns it on, and audio wakes only on their own click.
  const [fx, setFx] = useState<TableFx>(FX_DEFAULTS);
  useEffect(() => {
    try {
      setFx(applyFxJson(window.localStorage.getItem(FX_KEY)));
    } catch {
      // No storage: the defaults.
    }
  }, []);
  const fxLive = useRef(fx);
  fxLive.current = fx;
  const fxEvents = useMemo(() => soundEvents(() => fxLive.current.sound), []);
  const toggleSound = () =>
    setFx((was) => {
      const next = { ...was, sound: { ...was.sound, enabled: !was.sound.enabled } };
      if (next.sound.enabled) unlock();
      try {
        const kept = JSON.parse(window.localStorage.getItem(FX_KEY) ?? "{}") as Record<string, unknown>;
        window.localStorage.setItem(FX_KEY, JSON.stringify({ ...kept, sound: next.sound }));
      } catch {
        // As above.
      }
      return next;
    });
  // The painted battlefield as this player likes it: which world, seen from where, where the zones lie, how large the
  // cards are. Kept on this device.
  const [settings, setSettings] = useState<TableSettings>(DEFAULT_SETTINGS);
  useEffect(() => {
    try {
      setSettings({ ...loadSettings(window.localStorage.getItem(SETTINGS_KEY)), ...settingsPatch });
    } catch {
      // No storage: the defaults last for this visit.
    }
  }, [settingsPatch]);
  const changeSettings = useCallback((patch: Partial<TableSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      try {
        window.localStorage.setItem(SETTINGS_KEY, storeSettings(next));
      } catch {
        // As above.
      }
      return next;
    });
  }, []);
  // A cost with nothing to choose in it is paid without asking, and a line of keys is written under the answers. Both
  // can be turned off, on this device.
  const [autoPay, setAutoPay] = useState(true);
  const [keyHintsOn, setKeyHintsOn] = useState(true);
  useEffect(() => {
    try {
      setAutoPay(loadSwitch(window.localStorage.getItem(AUTO_PAY_KEY)));
      setKeyHintsOn(loadSwitch(window.localStorage.getItem(KEY_HINTS_KEY)));
    } catch {
      // No storage: the defaults last for this visit.
    }
  }, []);
  const toggleStored = (set: React.Dispatch<React.SetStateAction<boolean>>, key: string) => () =>
    set((on) => {
      try {
        window.localStorage.setItem(key, storeSwitch(!on));
      } catch {
        // As above.
      }
      return !on;
    });
  /** The payment under way: whether the player asked to pay it by hand, and which cost was last paid for them. */
  const [payRun, setPayRun] = useState<{ byHand: boolean; paid: string | null }>({ byHand: false, paid: null });
  const lastAutoPay = useRef<string | null>(null);
  /** Whether Shift was down at the last press, which casts a spell to be paid by hand. */
  const shiftDown = useRef(false);
  /** Whether Ctrl or Cmd was down at the last press, which casts a spell and keeps priority. */
  const holdDown = useRef(false);
  /** The payment being shown for a moment before it is paid without asking: its prompt id. */
  const [payBeat, setPayBeat] = useState<string | null>(null);
  /** End turn (or OK to all) the player pressed, until it runs out or the game asks them something. */
  const [passing, setPassing] = useState<Passing | null>(null);
  /** The stack entry the pointer or the keyboard is on, and whether the stack is open as a sheet. */
  const [stackLit, setStackLit] = useState<ObjectId | null>(null);
  const [stackOpen, setStackOpen] = useState(false);
  /** The prompt that was just answered, kept in place, inert, while the next one is on its way. */
  const [pendingPrompt, setPendingPrompt] = useState<Prompt | null>(null);
  /** What was chosen for the last answer sent, in case the engine refuses it and asks again. */
  const [carried, setCarried] = useState<{ id: string; kind: string; selection: Selection } | null>(null);
  const [flashes, setFlashes] = useState<Record<string, LifeFlash>>({});
  /** This viewer's own choice to stack or spread the tokens of a name: layout only, for this visit. */
  const [pileChoice, setPileChoice] = useState<PileOverrides>({});
  /** The painted stage, to write beside the cards it draws. */
  const [paintedStage, setPaintedStage] = useState<PaintedStage | null>(null);
  const paintedNow = useRef<PaintedStage | null>(null);
  paintedNow.current = paintedStage;
  // ---- Liveness (lib/play/liveness.ts) ----
  /** Another player nudged this one: shown with its countdown until the player says they are here, or does anything. */
  const [nudged, setNudged] = useState<Nudged | null>(null);
  /** When this player last nudged someone: the bridge takes one every 20 s. */
  const [nudgeAt, setNudgeAt] = useState<number | null>(null);
  useEffect(() => {
    if (nudgeAt === null) return;
    const timer = window.setTimeout(() => setNudgeAt(null), Math.max(0, nudgeAt + NUDGE_EVERY_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [nudgeAt]);
  /** A card lifted out of the hand to the casting spot, waiting for Cast or Cancel, and how it was clicked. */
  const [lifted, setLifted] = useState<{ id: ObjectId; hold: boolean; byHand: boolean } | null>(null);
  /** The spell just cast: Undo stays beside it while its targets and cost are asked. */
  const [casting, setCasting] = useState<ObjectId | null>(null);
  /** A card dropped on the battlefield from the hand, while its spell is under way. */
  const [droppedId, setDroppedId] = useState<ObjectId | null>(null);
  /** A card carried out of the hand by the pointer. */
  const [carry, setCarry] = useState<{ id: ObjectId; x: number; y: number } | null>(null);
  /** The banners to show, the first on show now: each has its turn, none replaces another. */
  const [banners, setBanners] = useState<{ news: Announcement; key: number }[]>([]);
  const banner = banners[0] ?? null;
  const [takeBack, setTakeBack] = useState<TakeBackOffer | null>(null);
  /** When the engine last reported a failure, and when the last state or question came: together they say it is gone. */
  const engineErrorAt = useRef<number | null>(null);
  const newsAt = useRef(0);
  const [lostEngine, setLostEngine] = useState(false);
  /** The kind of view just left, drawn under the new one for a moment. */
  const [leavingView, setLeavingView] = useState<TableView["kind"] | null>(null);
  /** The last object the player played or activated: a question with no source that follows is about it. */
  const acted = useRef<ObjectId | null>(null);
  const [tableStage, setTableStage] = useState<TableStage | null>(null);
  const [linger, setLinger] = useState<{ object: GameObject; card: { x: number; y: number; w: number; h: number }; key: number } | null>(null);
  /** The opening hands are over: the kept cards fly into the hand. */
  const [flying, setFlying] = useState<{ view: MulliganView; key: number } | null>(null);
  const reducedMotion = useReducedMotion();

  // ---- Pacing (lib/play/pace.ts, lib/play/beats.ts) ----
  // How fast the table plays, kept on this device: one multiplier over the beat queue, the effects, the stage's moves,
  // the table's own timers and (as --play-pace) the style sheets.
  const [speed, setSpeed] = useState<Speed>(DEFAULT_SPEED);
  useEffect(() => {
    try {
      setSpeed(loadSpeed(window.localStorage.getItem(SPEED_KEY)));
    } catch {
      // No storage: the default lasts for this visit.
    }
  }, []);
  const cycleSpeed = () =>
    setSpeed((current) => {
      const next = nextSpeed(current);
      try {
        window.localStorage.setItem(SPEED_KEY, storeSpeed(next));
      } catch {
        // As above.
      }
      return next;
    });
  const pace = paceOf(speed);
  // What the game sends reaches the table through the beat queue: one snapshot at a time, each for a readable beat.
  // What the table sends never waits on it.
  const deliver = useCallback((message: ServerMessage) => dispatch({ type: "message", message }), []);
  const beats = useBeats({ deliver, you: session.you, pace, calm: reducedMotion });
  const { push: pushBeat, drawn: beatDrawn, hurry: hurryBeats, hold: holdBeats, free: freeBeats } = beats;

  // ---- The link ----
  useEffect(() => {
    const link = createAdapter();
    adapter.current = link;
    if (process.env.NODE_ENV !== "production") {
      // Development only: a browser test can read what the table sent, and hand the table a message of its own.
      const hooks = window as unknown as { __playSent?: unknown[]; __playInject?: (message: ServerMessage) => void; __playLink?: (status: LinkStatus) => void };
      hooks.__playLink = (status) => dispatch({ type: "link", status });
      const sent: unknown[] = (hooks.__playSent = []);
      const send = link.send.bind(link);
      link.send = (message) => {
        sent.push(message);
        send(message);
      };
      hooks.__playInject = (message) => {
        if (message.t === "state") paintedNow.current?.preload(message.state);
        if (message.t === "nudged") return setNudged(nudgedFrom(message, Date.now()));
        dispatch({ type: "message", message });
      };
    }
    // What arrives is handed on once a frame, in order: a burst (a state, its log lines, the prompt) is one render,
    // not one each. A hidden tab has no frames: there a timer does it. Pictures a snapshot names start loading at
    // once, ahead of the beat queue, and a nudge is shown at once: neither waits for the table's pacing.
    let waiting: ServerMessage[] = [];
    let frame = 0;
    let timer = 0;
    const flush = () => {
      if (frame) cancelAnimationFrame(frame);
      if (timer) window.clearTimeout(timer);
      frame = 0;
      timer = 0;
      const batch = waiting;
      waiting = [];
      for (const message of batch) pushBeat(message);
    };
    const offMessage = link.onMessage((message) => {
      if (message.t === "state") paintedNow.current?.preload(message.state);
      if (message.t === "nudged") {
        setNudged(nudgedFrom(message, Date.now()));
        return;
      }
      waiting.push(message);
      if (frame || timer) return;
      if (document.hidden) timer = window.setTimeout(flush, 0);
      else {
        frame = requestAnimationFrame(flush);
        // A tab hidden before its frame came would hold the batch until it is shown again.
        timer = window.setTimeout(flush, 120);
      }
    });
    const offStatus = link.onStatus?.((status) => dispatch({ type: "link", status }));
    link.connect().catch((error: unknown) => dispatch({ type: "failed", message: error instanceof Error ? error.message : "The game cannot be reached." }));
    return () => {
      offMessage();
      offStatus?.();
      if (frame) cancelAnimationFrame(frame);
      if (timer) window.clearTimeout(timer);
      link.close();
      adapter.current = null;
    };
  }, [createAdapter, pushBeat]);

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

  const index = useMemo<Map<ObjectId, Placed>>(() => (state ? indexState(state) : new Map()), [state]);
  const playable = prompt?.kind === "priority" ? [...index.values()].filter((placed) => placed.object.canAct).length : 0;
  const canDo = useMemo(() => (prompt?.kind === "priority" ? playableSplit(index.values()) : { cards: 0, abilities: 0 }), [prompt, index]);
  const meaningfulPlayable = canDo.cards + canDo.abilities;
  /** The player's own take-back offer still stands: it ends with the turn it was made in. */
  const offerOpen = offerStands(takeBack, state);
  const mine = state?.seats.find((seat) => seat.id === you) ?? null;
  const paySources = useMemo(() => (prompt?.kind === "mana" ? prompt.payable.map((id) => index.get(id)?.object ?? null) : []), [prompt, index]);
  const autoPaying = shouldAutoPay({ prompt, enabled: autoPay, byHand: payRun.byHand, tried: !!prompt && payRun.paid === payKey(prompt), sources: paySources, pool: mine?.manaPool ?? {} });
  /** The payment is in its moment on view: keys and clicks work on it as on any question. */
  const payShown = autoPaying && !!prompt && payBeat === prompt.id;
  /** Hidden while the table answers it itself: a cost it pays without asking. Priority is never answered for the player. */
  const answeringItself = autoPaying && !payShown;
  const narrow = size.width < NARROW_BELOW;
  const youIndex = state ? state.seats.findIndex((seat) => seat.id === you) : -1;
  const home = state ? homeIndex(state, you) : 0;
  const view = useMemo<TableView>(() => (chosenView && (chosenView.kind === "overview" || (state && state.seats[chosenView.index])) ? chosenView : { kind: "seat", index: home }), [chosenView, state, home]);
  /** At another player's table, that player: the hand along the bottom is theirs, not the viewer's. */
  const viewedSeat = state && view.kind === "seat" ? (state.seats[view.index] ?? null) : null;
  const viewedHand = viewedSeat && viewedSeat.id !== mine?.id ? viewedSeat : null;

  // What the two bands take: one line of type at the top (two on a phone: the game, then the players), and at the
  // bottom the hand, with the player's corner and the question beside it (above it on a phone).
  const top = narrow ? 88 : 46;
  // On a wide screen the rows also keep clear of the hand by the height of the tabs that hang from the cards.
  const bottom = size.width === 0 ? 0 : handHeight(size.width, size.height) + (narrow ? 132 : 34);
  const inset = useMemo(() => ({ top: top + (narrow ? 6 : 14), right: narrow ? 6 : 150, bottom: bottom + (narrow ? 4 : 10), left: narrow ? 6 : 24 }), [top, bottom, narrow]);
  const handBandNow = size.width > 0 ? handHeight(size.width, size.height) : 0;

  // ---- The opening hands (Mulligan.tsx) ----
  const mulligan = useMemo(() => mulliganView(state, prompt, you), [state, prompt, you]);
  const mulliganUp = !!mulligan;
  const lastMulligan = useRef<MulliganView | null>(null);
  const wasPregame = useRef(false);
  useEffect(() => {
    if (mulligan) lastMulligan.current = mulligan;
  }, [mulligan]);
  useEffect(() => {
    const pre = state?.stage === "pregame";
    const was = wasPregame.current;
    wasPregame.current = pre;
    // The game began: the kept hand flies down into the hand, then the screen goes.
    if (was && !pre && state && lastMulligan.current && !reducedMotion) {
      const key = Date.now();
      setFlying({ view: lastMulligan.current, key });
      window.setTimeout(() => setFlying((current) => (current?.key === key ? null : current)), 950);
    }
  }, [state, reducedMotion]);

  // Noted while rendering, not after: the drawing left must never be unmounted for a frame before it is kept.
  const [shownKind, setShownKind] = useState(view.kind);
  if (shownKind !== view.kind) {
    setShownKind(view.kind);
    setLeavingView(shownKind);
  }
  useEffect(() => {
    if (!leavingView) return;
    const timer = window.setTimeout(() => setLeavingView(null), CANVAS_HANDOVER_MS);
    return () => window.clearTimeout(timer);
  }, [leavingView, shownKind]);

  // ---- Keeping clear of the player's own permanents (lib/play/placement.ts) ----
  // What the player has on the battlefield, and what of it can pay or act now: nothing the table puts on the field
  // while a spell is cast (the card, its words, Undo, the answers) may cover these, the lit ones least of all.
  const ownIds = useMemo(() => (mine ? mine.battlefield.map((object) => object.id) : []), [mine]);
  const litIds = useMemo<ReadonlySet<ObjectId>>(() => {
    if (prompt?.kind === "mana") return new Set(prompt.payable);
    return new Set(mine ? mine.battlefield.filter((object) => object.canAct).map((object) => object.id) : []);
  }, [prompt, mine]);
  // Today the card lies where it was let go and nothing moves aside for the player's permanents (castHold "stay").
  const placing = castHold.mode !== "stay";
  // On a phone the prompt spans the bottom of the table: a card waiting on the field stays above its top.
  const [lowerTop, setLowerTop] = useState<number | null>(null);
  const lowerWatch = useRef<ResizeObserver | null>(null);
  const lowerRef = useCallback((el: HTMLDivElement | null) => {
    lowerWatch.current?.disconnect();
    lowerWatch.current = null;
    if (!el) {
      setLowerTop(null);
      return;
    }
    const measure = () => {
      const box = el.getBoundingClientRect();
      const root = el.parentElement?.getBoundingClientRect();
      // Only content counts: an empty band adds nothing.
      setLowerTop(box.height > 4 ? Math.round(box.top - (root?.top ?? 0)) : null);
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      lowerWatch.current = new ResizeObserver(measure);
      lowerWatch.current.observe(el);
    }
  }, []);
  // Looked up only while something is placed against them: a card being cast or lifted, a spell in the spotlight, a
  // question other than "do you act". The rest of the time nothing reads them, and nothing is measured.
  const keepWanted = placing && (!!lifted || !!casting || !!droppedId || (state?.stack.length ?? 0) > 0 || (!!prompt && prompt.kind !== "priority"));
  const keepBoxes = useKeepOff(view.kind === "seat" ? paintedStage : tableStage, keepWanted ? ownIds : NO_IDS, litIds);
  // The ground words and buttons may use: above the hand, and on a phone above the prompt across the bottom.
  const fieldBox = useMemo(() => {
    const bottom = Math.min(size.height - handBandNow - 8, narrow && lowerTop !== null ? lowerTop - 6 : Infinity);
    return { left: 10, top: top + 8, width: Math.max(1, size.width - 20), height: Math.max(1, bottom - top - 8) };
  }, [top, size.width, size.height, handBandNow, narrow, lowerTop]);
  const keep = useMemo(() => (placing ? { obstacles: keepBoxes, bounds: fieldBox } : undefined), [placing, keepBoxes, fieldBox]);

  // ---- The spotlight: the top of the stack between the rows (lib/play/actions.ts) ----
  const stackTop = state?.stack[0] ?? null;
  const stack = state?.stack;
  // The player's own cards cast onto the field wait and resolve there (castHold "clear"). Until the stage has followed
  // a card's new id onto the stack, a spell of that name just cast by the player counts as on the field.
  const onFieldNow = useRef(new Set<ObjectId>());
  const castNames = useRef<string[]>([]);
  const castOnField = useCallback(
    (id: ObjectId) => {
      onFieldNow.current.add(id);
      const name = index.get(id)?.object.name;
      if (name) castNames.current = [...castNames.current.slice(-4), name];
    },
    [index],
  );
  const isOnField = (object: GameObject | null): boolean =>
    !!object && view.kind === "seat" && castsOnField(castHold.mode) && (!!paintedStage?.onField(object.id) || onFieldNow.current.has(object.id) || (object.kind === "spell" && object.controller === you && castNames.current.includes(object.name)));
  const topOnField = isOnField(stackTop);
  // Forgotten once the stack has emptied after holding something (not while a cast is still being set up, before its
  // spell reaches the stack).
  const stackHeld = useRef(false);
  useEffect(() => {
    if (!state) return;
    if (state.stack.length > 0) stackHeld.current = true;
    else if (stackHeld.current) {
      stackHeld.current = false;
      castNames.current = [];
      onFieldNow.current.clear();
    }
  }, [state]);
  // Back on the player's own table (after the view went elsewhere, to aim at another table's card), their spell still on
  // the stack waits on the field again, not in the spotlight.
  useEffect(() => {
    if (!state || !paintedStage || view.kind !== "seat" || !castsOnField(castHold.mode)) return;
    for (const object of state.stack) {
      if (object.kind !== "spell" || object.controller !== you || paintedStage.onField(object.id)) continue;
      if (onFieldNow.current.has(object.id) || castNames.current.includes(object.name)) paintedStage.placeOnField(object.id);
    }
  }, [state, paintedStage, view.kind, castHold.mode, you]);
  // In every view: at one seat's table the painted stage holds the card up (painted.ts); over all the tables (the view
  // goes there when a spell's targets are on several) the card is drawn over the overview (SpotCard below), so another
  // player's spell is always seen in the middle, and lingers there once it resolved.
  const spotOn = !!state && state.stack.length > 0 && size.width > 0;
  const spotStage = view.kind === "seat" ? paintedStage : tableStage;
  const spot = useMemo(() => {
    if (!spotOn || !stackTop) return null;
    const avoid = spotStage
      ? stackTop.targets
          .map((id) => spotStage.screenOf(id))
          .filter((at): at is NonNullable<typeof at> => !!at)
          .map((at) => {
            const w = Math.hypot(at.x - at.left.x, at.y - at.left.y) / 0.38;
            return { x: at.x, y: at.y, w, h: w * 1.4 };
          })
      : [];
    const own = (view.kind === "seat" && (castHold.mode === "aside" || castHold.mode === "clear") ? keepBoxes : []).map((one) => ({ x: one.left + one.width / 2, y: one.top + one.height / 2, w: one.width, h: one.height, weight: one.weight }));
    // The player's own cards waiting on the field under the top of the stack, with their stack number: kept in sight.
    const waiting =
      paintedStage && view.kind === "seat" && castsOnField(castHold.mode)
        ? (stack ?? [])
            .slice(1)
            .filter((object) => paintedStage.onField(object.id))
            .map((object) => paintedStage.rectOf(object.id))
            .filter((box): box is NonNullable<typeof box> => !!box)
            .map((box) => ({ x: box.left + box.width / 2 - 10, y: box.top + box.height / 2, w: box.width + 44, h: box.height + 20, weight: 60 }))
        : [];
    return planSpot({ width: size.width, height: size.height, narrow }, inset, TABLE_ACTIONS.spotSize, [...avoid, ...own, ...waiting]);
  }, [spotOn, stackTop, stack, size.width, size.height, narrow, inset, paintedStage, spotStage, view.kind, keepBoxes, castHold.mode]);
  /** The one casting place (castHold "spot"): the top middle of the field, past the player's rows, the same every time. */
  const castPlace = useMemo(() => {
    if (castHold.mode !== "spot" || size.width <= 0) return null;
    const w = Math.round(Math.max(84, size.height * 0.13));
    return { x: size.width / 2, y: top + 26 + (w * 1.4) / 2, w };
  }, [castHold.mode, size.width, size.height, top]);
  /** The card lifted to be cast: above the hand, moved off the player's permanents when it would cover them. */
  const liftSpot = useMemo(() => {
    const at = castingSpot(size.width, size.height, narrow, handBandNow);
    if (narrow || (castHold.mode !== "aside" && castHold.mode !== "clear") || keepBoxes.length === 0) return at;
    const to = clearPlace(boxAt(at.x, at.y, at.w, at.w * 1.4), keepBoxes, { ...fieldBox, height: fieldBox.height + handBandNow }, { pad: 10 });
    return { ...at, x: to.x, y: to.y };
  }, [size.width, size.height, narrow, handBandNow, keepBoxes, fieldBox, castHold.mode]);
  const lastSpot = useRef(spot);
  useEffect(() => {
    if (spot) lastSpot.current = spot;
  }, [spot]);
  // What the stack did between two snapshots: banners, what lingers in the spotlight, the offer to take back.
  const actionsFrom = useRef<TableState | null>(null);
  useEffect(() => {
    if (!state) return;
    const before = actionsFrom.current;
    actionsFrom.current = state;
    if (!before || before.stage !== "playing" || state.stage !== "playing") return;
    const said = announcements(before, state, you, !!prompt);
    if (said.length > 0) {
      const key = Date.now();
      setBanners((line) => queueBanners(line, said.map((news, i) => ({ news, key: key + i }))));
    }
    const gone = leftTop(before, state);
    // A card the player cast onto the field resolved there: nothing of it goes up to the spotlight.
    if (gone && lastSpot.current && !(paintedStage?.onField(gone.id) || onFieldNow.current.has(gone.id))) setLinger({ object: gone, card: lastSpot.current.card, key: Date.now() });
    const own = ownResolved(before, state, you);
    if (own && own.kind !== "ability") {
      setTakeBack({ name: own.name || "Your spell", turn: state.turn, key: Date.now() });
    }
    // Only when a new snapshot arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  // The banner on show stays its time (shorter while others wait behind it), then the next has its turn.
  const bannerKey = banner?.key;
  // The time is fixed when the banner comes on show: one arriving behind it does not start it again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bannerFor = useMemo(() => (banner ? bannerMs(banner.news.tag === "Resolved" ? 1200 : 2200, banners.length - 1, pace) : 0), [bannerKey]);
  useEffect(() => {
    if (bannerKey === undefined) return;
    const timer = window.setTimeout(() => setBanners((line) => (line[0]?.key === bannerKey ? line.slice(1) : line)), bannerFor);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bannerKey]);
  useEffect(() => {
    if (!linger) return;
    const timer = window.setTimeout(() => setLinger(null), TABLE_ACTIONS.linger * pace);
    return () => window.clearTimeout(timer);
  }, [linger, pace]);
  useEffect(() => {
    if (!takeBack) return;
    const timer = window.setTimeout(() => setTakeBack(null), Math.max(0, takeBack.key + TABLE_ACTIONS.undoWindow * 1000 - Date.now()));
    return () => window.clearTimeout(timer);
  }, [takeBack]);
  // A new turn ends the offer: "the start of this turn" would be another turn.
  useEffect(() => {
    if (takeBack && !offerOpen) setTakeBack(null);
  }, [takeBack, offerOpen]);

  // The engine failed and then went quiet: said plainly, with the way out, instead of a table that waits for ever.
  useEffect(() => {
    newsAt.current = Date.now();
    setLostEngine(false);
  }, [session.stateSeq, session.prompt]);
  useEffect(() => {
    if (session.errorCode !== "engine_message") {
      engineErrorAt.current = null;
      return;
    }
    const at = Date.now();
    engineErrorAt.current = at;
    const timer = window.setTimeout(() => {
      if (engineLost({ code: "engine_message", errorAt: engineErrorAt.current, newsAt: newsAt.current, now: Date.now(), over: !!session.winners })) setLostEngine(true);
    }, ENGINE_LOST_MS + 50);
    return () => window.clearTimeout(timer);
  }, [session.error, session.errorCode, session.winners]);

  // Life totals that just moved are marked on the plates for a moment.
  const previous = useRef<TableState | null>(null);
  const flashTimers = useRef(new Set<number>());
  // How far up from the bottom the player's corner reaches (its facts wrap to two or three lines beside a wide hand):
  // the last log line and the open log start above it, never over the life total.
  const [cornerTop, setCornerTop] = useState<number | null>(null);
  const measureCorner = useRef<(() => void) | null>(null);
  useEffect(() => {
    const host = root.current;
    if (!host || typeof ResizeObserver === "undefined") return;
    let watched: Element | null = null;
    const measure = () => {
      const corner = host.querySelector(".play-own");
      if (corner !== watched) {
        if (watched) watch.unobserve(watched);
        if (corner) watch.observe(corner);
        watched = corner;
      }
      if (!corner) return setCornerTop(null);
      const box = corner.getBoundingClientRect();
      const frame = host.getBoundingClientRect();
      setCornerTop(Math.round(frame.bottom - box.top));
    };
    const watch = new ResizeObserver(measure);
    watch.observe(host);
    measureCorner.current = measure;
    measure();
    return () => {
      measureCorner.current = null;
      watch.disconnect();
    };
  }, []);
  // The corner comes and goes with the player's seat and the opening hands: looked for again then, not on a timer.
  const cornerShown = !!mine && !mulliganUp && !flying;
  useEffect(() => {
    measureCorner.current?.();
  }, [cornerShown, narrow, size.width, size.height]);
  useEffect(() => {
    if (!state) return;
    const changes = seatChanges(previous.current, state).filter((change) => change.life !== 0);
    previous.current = state;
    if (changes.length === 0) return;
    const key = Date.now();
    // Changes close together add up: two hits of 2 read as one "−4", not a "−2" that replaced another.
    setFlashes((current) => ({ ...current, ...Object.fromEntries(changes.map((change) => [change.seat, { delta: (current[change.seat]?.delta ?? 0) + change.life, key }])) }));
    // Not cleared by the next snapshot (that would leave the mark, and add the next change to it): only on leaving.
    flashTimers.current.add(window.setTimeout(() => setFlashes((current) => Object.fromEntries(Object.entries(current).filter(([, flash]) => flash.key !== key))), 3000 * pace));
    // Only when a new snapshot arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  useEffect(() => {
    const timers = flashTimers.current;
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);

  // Follow the action: a new question, or a combat that starts or ends, takes the view to where it happens. What the
  // player is asked about is never left out of sight; in between they are free to look anywhere.
  const promptId = prompt?.id;
  const combatKey = state ? state.combat.map((group) => `${group.attacker}>${group.defending}`).join(",") : "";
  // The view does not move in the middle of a beat: a move to another table draws that table afresh, and whatever
  // was playing on the one left would be cut off. The move waits for the beat on show to have its time, the queue holds
  // the next snapshot meanwhile, and that snapshot then waits a moment more for the view to arrive.
  const [viewDue, setViewDue] = useState<TableView | null>(null);
  const viewDueNow = useRef<TableView | null>(null);
  const viewNow = useRef(view);
  viewNow.current = view;
  const settledNow = useRef(beats.settled);
  settledNow.current = beats.settled;
  useEffect(() => {
    if (!state) return;
    const to = actionView(state, prompt, you);
    // Without the setting, only a question that cannot be answered from here moves the view.
    const wanted = to && (follow || (prompt && prompt.kind !== "priority")) ? to : null;
    if (!wanted || sameView(viewNow.current, wanted)) {
      // Nothing to move to (any more): a move that was waiting is given up.
      if (viewDueNow.current) {
        viewDueNow.current = null;
        setViewDue(null);
        freeBeats();
      }
      return;
    }
    if (settledNow.current) {
      viewDueNow.current = null;
      setViewDue(null);
      setView(wanted);
      freeBeats(VIEW_ARRIVE_MS * pace);
      return;
    }
    holdBeats();
    viewDueNow.current = wanted;
    setViewDue(wanted);
    // Only when a new prompt arrives or the combat changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptId, combatKey, follow]);
  useEffect(() => {
    if (!viewDue || !beats.settled) return;
    viewDueNow.current = null;
    setView(viewDue);
    setViewDue(null);
    freeBeats(VIEW_ARRIVE_MS * pace);
  }, [viewDue, beats.settled, freeBeats, pace]);
  // The table drew the snapshot it was handed: the queue may hand over the next. After the effect above, so a move of
  // the view this snapshot asks for holds the queue first.
  useEffect(() => {
    beatDrawn(state);
  }, [state, beatDrawn]);
  // While the queue catches up the stage's own clock runs as fast as the queue does.
  useEffect(() => {
    if (paintedStage) paintedStage.timeScale = beats.rate;
  }, [paintedStage, beats.rate]);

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
      // End turn and OK to all run on past this question: remembered, to say so while they last. A plain pass, or
      // anything else the player does, ends that.
      const long: Passing | null = answer.kind === "pass" && (answer.until === "endOfTurn" || answer.until === "stackEmpty") && state ? { until: answer.until, turn: state.turn } : null;
      if (keepVisible && !long) setPendingPrompt(prompt);
      setPassing(long ?? ((current) => (keepVisible ? null : current)));
      // It says so at once, in place of the question it answered.
      if (long) setPendingPrompt(null);
      dispatch({ type: "answered" });
      // Anything the player does closes the offer to take back, and answers a nudge.
      setTakeBack(null);
      if (keepVisible) setNudged(null);
      // The player's own answer (not one the table gives for them) tells the beat queue to catch up: what is waiting
      // now plays fast. Told first, so what this answer brings is not counted as waiting. The answer itself is sent
      // at once, whatever the table is still showing: the queue never holds anything the table sends.
      if (keepVisible) hurryBeats();
      adapter.current?.send({ t: "answer", id: prompt.id, answer });
    },
    [prompt, selection, state, hurryBeats],
  );
  const send = useCallback((answer: Answer) => submit(answer, true), [submit]);
  const cancel = useCallback(() => {
    if (!prompt) return;
    setPendingPrompt(null);
    dispatch({ type: "answered" });
    hurryBeats();
    adapter.current?.send({ t: "cancel", id: prompt.id });
  }, [prompt, hurryBeats]);

  // A cost with no choice in it is paid without asking. One try for each payment: if the same cost comes back, the
  // engine could not finish it and the player is asked. A new priority prompt starts the next payment afresh.
  useEffect(() => {
    if (!prompt) return;
    if (prompt.kind === "priority") {
      setPayRun((current) => (current.byHand || current.paid ? { byHand: false, paid: null } : current));
      return;
    }
    if (!autoPaying || lastAutoPay.current === prompt.id) return;
    lastAutoPay.current = prompt.id;
    // Shown for a moment first, so a target just chosen can still be reconsidered (Esc) or paid at once (Enter).
    setPayBeat(prompt.id);
  }, [prompt, autoPaying]);
  const payNow = useRef<() => void>(() => undefined);
  payNow.current = () => {
    if (!prompt || prompt.kind !== "mana") return;
    setPayBeat(null);
    setPayRun((current) => ({ ...current, paid: payKey(prompt) }));
    submit({ kind: "mana", done: true }, false);
  };
  useEffect(() => {
    if (!payShown) return;
    const timer = window.setTimeout(() => payNow.current(), PAY_BEAT_MS);
    return () => window.clearTimeout(timer);
  }, [payShown]);
  /** Stops the payment's moment: the cost is then paid by hand, as when Shift was held. */
  const payByHand = useCallback(() => {
    setPayBeat(null);
    setPayRun((current) => ({ ...current, byHand: true }));
  }, []);

  // The bridge taps for the player too: it has to know when the player wants to pay by hand. Told after every hello.
  useEffect(() => {
    if (session.ready) adapter.current?.send({ t: "autoPay", on: autoPay && !payRun.byHand });
  }, [session.ready, session.epoch, autoPay, payRun.byHand]);
  /** This cast is paid by hand. The adapter is told at once: the effect above would only reach it after the cast. */
  const castByHand = useCallback(() => {
    setPayRun((current) => ({ ...current, byHand: true }));
    adapter.current?.send({ t: "autoPay", on: false });
  }, []);

  /** Stops every long pass under way. */
  const stopPassing = useCallback(() => {
    setPassing(null);
    adapter.current?.send({ t: "stopPassing" });
  }, []);
  // Hold: with it on the bridge asks this player at every chance to act (an instant at the end of another player's
  // turn). The bridge turns it off at the player's own first main phase and says so; the table only follows.
  const hold = session.hold;
  const toggleHold = useCallback(() => {
    const next = !hold;
    dispatch({ type: "hold", on: next });
    adapter.current?.send({ t: "flow", hold: next });
  }, [hold]);
  // A bridge that was reconnected to is told again, so a Hold that is on stays on.
  const holdNow = useRef(hold);
  holdNow.current = hold;
  useEffect(() => {
    if (session.ready && holdNow.current) adapter.current?.send({ t: "flow", hold: true });
  }, [session.ready, session.epoch]);

  // A long pass is over when the table shows it has run out, or when the game gives the player priority after all.
  // Another question on the way (attackers, a target) is answered and the pass goes on, as the engine keeps it.
  const asked = !!prompt && !answeringItself;
  const askedPriority = asked && prompt?.kind === "priority";
  useEffect(() => {
    if (passing && (askedPriority || (state && passingOver(passing, state)))) setPassing(null);
  }, [passing, askedPriority, state]);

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
      if (seat) return seat.id === you ? t("table.you", { player: seat.name }) : seat.name;
      const object = index.get(id)?.object ?? shown.find((candidate) => candidate.id === id);
      if (!object) return t("table.hiddenCard");
      return object.name || t("badge.faceDown");
    },
    [state, index, you, shown],
  );

  /** Chooses an object or a player for a pick. When exactly one is wanted, that is the whole answer and it is sent. */
  // A harmful spell or ability aimed at the player's own permanent, or at the player: one line to confirm first.
  const [askOwn, setAskOwn] = useState<{ prompt: string; id: string; text: string } | null>(null);
  const pickOne = useCallback(
    (id: string, sure = false) => {
      if (prompt?.kind !== "pick") return;
      if (isQuickPick(prompt)) {
        const source = prompt.source ? index.get(prompt.source)?.object : undefined;
        const placed = index.get(id);
        const question = sure ? null : ownTargetQuestion(placed ? { object: placed.object } : { seat: id }, you, source);
        if (question) return setAskOwn({ prompt: prompt.id, id, text: question });
        setAskOwn(null);
        send({ kind: "pick", ids: [id] });
      } else change({ picks: togglePick(selection.picks, id, prompt.max) });
    },
    [prompt, selection, change, send, index, you],
  );
  const askOwnOpen = askOwn && prompt?.kind === "pick" && askOwn.prompt === prompt.id ? askOwn : null;
  const confirmOwn = useCallback(() => {
    if (askOwnOpen) pickOne(askOwnOpen.id, true);
  }, [askOwnOpen, pickOne]);
  // A note beside a card that cannot be chosen for the pick open now (a spell still on the stack), for a moment.
  const [notLegal, setNotLegal] = useState<{ id: ObjectId; text: string; key: number } | null>(null);
  useEffect(() => {
    if (!notLegal) return;
    const timer = window.setTimeout(() => setNotLegal((current) => (current?.key === notLegal.key ? null : current)), 2600);
    return () => window.clearTimeout(timer);
  }, [notLegal]);
  const explainPick = useCallback(
    (id: ObjectId): boolean => {
      if (prompt?.kind !== "pick") return false;
      const placed = index.get(id);
      const why = placed ? notLegalWhy(placed.object, placed.zone, prompt.objects) : null;
      if (why) setNotLegal({ id, text: why, key: Date.now() });
      return !!why;
    },
    [prompt, index],
  );

  /** Plays, casts or activates: with the ability the engine named, and keeping priority after it when asked to (Ctrl or Cmd). */
  const act = useCallback(
    (id: ObjectId, how: { ability?: string; hold?: boolean } = {}) => {
      acted.current = id;
      send({ kind: "act", object: id, ...(how.ability ? { ability: how.ability } : {}), ...(how.hold ? { hold: true } : {}) });
    },
    [send],
  );

  /** Casts the card waiting at the casting spot, as it was clicked (Ctrl or Cmd keeps priority, Shift pays by hand). */
  const confirmLift = useCallback(() => {
    if (!lifted) return;
    if (lifted.byHand) castByHand();
    // Cast with a click, it comes down onto the field and waits there, as a dragged card does (castHold "clear").
    if (castsOnField(castHold.mode) && view.kind === "seat" && paintedStage?.placeOnField(lifted.id)) {
      setDroppedId(lifted.id);
      castOnField(lifted.id);
    }
    setCasting(lifted.id);
    setLifted(null);
    act(lifted.id, { hold: lifted.hold });
  }, [lifted, act, castHold.mode, view.kind, paintedStage]);
  // The lifted card goes back when it can no longer be played from where it is.
  useEffect(() => {
    if (!lifted) return;
    const placed = index.get(lifted.id);
    if (!(prompt?.kind === "priority" && placed?.object.canAct && (placed.zone === "hand" || placed.zone === "command"))) setLifted(null);
  }, [lifted, prompt, index]);
  // A card dropped on the field whose cast was given up (priority again, the card still in the hand) goes back.
  useEffect(() => {
    if (!droppedId) return;
    const inHand = !!mine?.hand?.some((card) => card.id === droppedId);
    if (!inHand) setDroppedId(null);
    else if (prompt?.kind === "priority") {
      paintedStage?.letGo(droppedId);
      setDroppedId(null);
    }
  }, [droppedId, prompt, mine, paintedStage]);
  // Undo beside the spell lasts while its targets and cost are asked, and the engine lets it back out.
  useEffect(() => {
    if (casting && prompt && (prompt.kind === "priority" || !prompt.cancellable)) setCasting(null);
  }, [casting, prompt]);

  /** Tries a tap on an object as an answer to the open prompt. True when the tap was used. */
  const choose = useCallback(
    (id: ObjectId): boolean => {
      if (!prompt) return false;
      switch (prompt.kind) {
        case "priority": {
          const placed = index.get(id);
          if (!placed?.object.canAct) return false;
          // A card from the hand or the command zone lifts to the casting spot first, for Cast or Cancel; a second
          // click on it there casts it.
          if (liftsOnClick(placed.object, placed.zone, prompt)) {
            if (lifted?.id === id) confirmLift();
            else setLifted({ id, hold: holdDown.current, byHand: shiftDown.current });
            return true;
          }
          // A land or mana source with nothing to pay: a click would only float mana that a pass then empties (the
          // owner's "plays a land, it taps and skips"). Its menu still offers the ability.
          if (onlyFreeMana(placed.object, placed.zone)) return false;
          // Shift held: whatever this costs is paid by hand, also when costs are otherwise paid without asking.
          if (shiftDown.current) castByHand();
          act(id, { hold: holdDown.current });
          return true;
        }
        case "pick":
          if (!prompt.objects.includes(id) && !prompt.seats.includes(id)) return false;
          pickOne(id);
          return true;
        case "mana":
          if (!prompt.payable.includes(id)) return false;
          acted.current = id;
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
    [prompt, index, selection, change, send, pickOne, act, lifted, confirmLift],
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
  // The outlines of what could be chosen stay through the gap between one question and the next (the answer is on its
  // way, the next question not here yet), so a board of playable cards does not blink at every answer. They go when
  // the next question says otherwise, or after a moment when none comes.
  const lastSelectable = useRef<ReadonlySet<string>>(EMPTY);
  const hadPrompt = useRef(false);
  const promptGoneAt = useRef(-Infinity);
  if (prompt) hadPrompt.current = true;
  else if (hadPrompt.current) {
    hadPrompt.current = false;
    promptGoneAt.current = performance.now();
  }
  const [litOver, setLitOver] = useState(0);
  const keepLit = !prompt && !session.winners && performance.now() - promptGoneAt.current < LIT_HOLD_MS;
  useEffect(() => {
    if (prompt) return;
    const timer = window.setTimeout(() => setLitOver((n) => n + 1), LIT_HOLD_MS + 30);
    return () => window.clearTimeout(timer);
  }, [prompt]);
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
      for (const object of state.stack) for (const target of object.targets) arrows.push({ from: object.id, to: target, strong: object.id === stackLit });
      // The stack entry being pointed at: what it aims at is lit, and for an ability the permanent it comes from.
      const lit = stackLit ? state.stack.find((object) => object.id === stackLit) : undefined;
      if (lit) {
        lit.targets.forEach((target) => selected.add(target));
        if (lit.kind === "ability" && lit.name) {
          const from = state.seats.find((seat) => seat.id === lit.controller)?.battlefield.find((permanent) => permanent.name === lit.name);
          if (from) {
            selected.add(from.id);
            arrows.push({ from: from.id, to: lit.id, strong: true });
          }
        }
      }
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
    if (prompt) lastSelectable.current = selectable;
    else if (keepLit) for (const id of lastSelectable.current) if (index.has(id)) selectable.add(id);
    // Identical tokens lie in piles; attackers being declared stand apart from theirs.
    const piles = state ? pileMap(state.seats.flatMap((seat) => groupPiles(seat.battlefield, settings.tokenStacks, pileChoice, attacking))) : new Map<ObjectId, ObjectId[]>();
    const liftedAt = lifted && mine?.hand?.some((card) => card.id === lifted.id) ? { id: lifted.id, ...liftSpot } : null;
    const handUp = isHandDiscard(prompt, mine?.hand ?? null) ? new Set(selection.picks) : undefined;
    return {
      selectable,
      selected,
      dimOthers,
      attacking,
      arrows,
      // The card under the pointer is told to the stage directly (setRaised), not through a scene.
      raised: null,
      lifted: liftedAt,
      handUp,
      hideHand: mulliganUp || !!flying,
      spot: spot ? { x: spot.card.x, y: spot.card.y, w: spot.card.w } : null,
      // The board darkens behind the spotlight only for what is shown there, not for the player's card waiting on the field.
      boardDim: (spot && !topOnField) || linger ? TABLE_ACTIONS.dim / 100 : 0,
      piles,
      // While the player casts or pays, a card dropped on the field keeps off their permanents.
      held: castsOnField(castHold.mode) || lifted || droppedId || casting || prompt?.kind === "mana" ? { mode: castHold.mode, size: castHold.size, ids: new Set(ownIds), lit: litIds, fixed: castHold.mode === "hand" ? castingSpot(size.width, size.height, narrow, handBandNow) : castHold.mode === "spot" ? castPlace : null, floor: narrow ? lowerTop : null } : null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keepLit, litOver, lowerTop, state, prompt, selection, index, stackLit, settings.tokenStacks, pileChoice, lifted, mine, mulliganUp, flying, spot, linger, liftSpot, droppedId, casting, ownIds, litIds, castHold.mode, castHold.size, castPlace, size.width, size.height, narrow, handBandNow, topOnField]);

  const scene = useMemo<Omit<StageScene, "dpr"> | null>(
    () => (state && size.width > 0 ? { width: size.width, height: size.height, state, you, ui, reducedMotion, view, inset, narrow, mats, zoneNames: ZONE_NAMES, zoneFrames: settings.zoneFrames } : null),
    [state, size.width, size.height, you, ui, reducedMotion, view, inset, narrow, mats, settings.zoneFrames],
  );

  // One seat's table is drawn as the painted battlefield; only the overview of every table keeps the old drawing.
  // Effects rework: the menu's dark magic colour laid over the effects' own settings.
  const fxShown = useMemo<TableFx>(() => paceFx({ ...fx, rework: { ...fx.rework, darkColour: settings.darkColour } }, pace), [fx, settings.darkColour, pace]);
  const painted = useMemo<PaintedScene | null>(
    () => (state && size.width > 0 && view.kind === "seat" ? { width: size.width, height: size.height, state, you, ui, reducedMotion, inset, narrow, seat: view.index, layout: layoutOf(settings.layout), cardSize: settings.cardSize, fx: fxShown, seq: session.stateSeq, epoch: session.epoch, zoneFrames: settings.zoneFrames, pace, index } : null),
    [index, state, size.width, size.height, you, ui, reducedMotion, view, inset, narrow, settings.layout, settings.cardSize, fxShown, session.stateSeq, session.epoch, settings.zoneFrames, pace],
  );

  const cardLook = useMemo(
    () => ({ light: settings.cardLight, shadow: settings.cardShadow, gloss: settings.cardGloss, brightness: settings.cardBrightness, ambient: settings.cardAmbient }),
    [settings.cardLight, settings.cardShadow, settings.cardGloss, settings.cardBrightness, settings.cardAmbient],
  );

  // ---- Pointer ----
  const pickSeat = useCallback(
    (id: string) => {
      if (prompt?.kind === "pick" && prompt.seats.includes(id)) pickOne(id);
      else if (prompt?.kind === "attackers" && prompt.defenders.includes(id)) change({ defender: id });
    },
    [prompt, selection, change, pickOne],
  );
  const onTap = (hit: StageHit, touch: boolean) => {
    if (!state) return;
    // A tap beside the lifted card puts it back.
    if (lifted && (hit.kind !== "object" || (hit.id !== lifted.id && !index.get(hit.id)?.object.canAct))) setLifted(null);
    if (hit.kind === "object") {
      if (choose(hit.id)) return;
      if (explainPick(hit.id)) return;
      const placed = index.get(hit.id);
      if (!placed) return;
      const seatIndex = state.seats.findIndex((seat) => seat.id === placed.seat);
      const onBoard = placed.zone !== "stack" && placed.zone !== "hand";
      // From the overview a tap first walks over to that table; there, the same tap opens the card or the pile.
      if (onBoard && seatIndex >= 0 && view.kind === "overview") return setView({ kind: "seat", index: seatIndex });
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
    onPile: pileHover.set,
    onTap,
    onInspect: (id) => {
      setHovered(null);
      setInspected(id);
    },
    isActive: (hit) => hit.kind === "object" && ((!!prompt && ui.selectable.has(hit.id)) || ["graveyard", "exile"].includes(index.get(hit.id)?.zone ?? "")),
    onMenu: (id, x, y) => {
      setHovered(null);
      setCardMenuAt({ id, x, y });
    },
    // A playable card dragged out of the hand onto the battlefield is played at once, without the casting spot.
    carries: (id) => {
      const placed = index.get(id);
      return TABLE_ACTIONS.dragPlay && !!placed && !answeringItself && placed.zone === "hand" && liftsOnClick(placed.object, placed.zone, prompt);
    },
    onCarry: (id, phase, x, y) => {
      // On the painted battlefield the card itself is carried (painted.ts); elsewhere a picture of it.
      if (phase === "move") {
        setHovered(null);
        if (paintedStage) paintedStage.carry(id, x, y);
        else setCarry({ id, x, y });
        return;
      }
      setCarry(null);
      const onField = phase === "drop" && dropsOnField(y, size.height, handBandNow);
      paintedStage?.release(onField);
      if (!onField) return;
      setDroppedId(id);
      castOnField(id);
      setLifted(null);
      if (shiftDown.current) castByHand();
      setCasting(id);
      act(id, { hold: holdDown.current });
    },
  };

  // Development only: a lab (app/dev/cast-hold-lab) plays gestures through the same handlers the canvas calls.
  if (process.env.NODE_ENV !== "production") (window as unknown as { __playLab?: unknown }).__playLab = { handlers, confirmLift };

  /** Hold is offered to a seated player who is still in a game under way. */
  const canHold = you !== null && state?.stage === "playing" && !!mine && !mine.lost && !session.winners;
  // Space is the main button, so a desktop player need not reach for it every time.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      const sheet = inspected !== null || zone !== null || logOpen || lookOpen || stackOpen;
      const menuOpen = !!root.current?.querySelector("[role='menu']");
      // Aiming a harmful spell at one's own side: Enter confirms, Escape goes back to choosing.
      if (askOwnOpen && !sheet && !menuOpen && !typing && (event.key === "Enter" || event.key === "Escape")) {
        event.preventDefault();
        if (event.key === "Enter") confirmOwn();
        else setAskOwn(null);
        return;
      }
      // The card at the casting spot: Enter casts it, Escape puts it back.
      if (lifted && !sheet && !menuOpen && !typing && (event.key === "Enter" || event.key === "Escape") && !(event.key === "Enter" && target && ["BUTTON", "A"].includes(target.tagName))) {
        event.preventDefault();
        if (event.key === "Enter") confirmLift();
        else setLifted(null);
        return;
      }
      if (event.key === "Escape") {
        setInspected(null);
        setZone(null);
        if (logOpen) closeLog();
        setStackOpen(false);
        if (sheet || menuOpen || typing) return;
        // A cost about to be paid without asking: Escape backs out of the cast, or else leaves the paying to the player.
        if (payShown && prompt) {
          if (prompt.cancellable) cancel();
          else payByHand();
          return;
        }
        // With nothing open to close, Escape backs out of the question, where the engine allows that.
        if (prompt?.cancellable && !answeringItself) cancel();
        // With nothing asked, it stops a long pass.
        else if (!prompt && passing) stopPassing();
        return;
      }
      // A card's menu from the keyboard: the card under the pointer, at the pointer.
      const hovered = hover.get().id;
      if ((event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) && hovered && !sheet && !menuOpen && !typing) {
        event.preventDefault();
        setCardMenuAt({ id: hovered, x: pointerX.current, y: pointerY.current });
        setHovered(null);
        return;
      }
      if (!typing && !sheet && !menuOpen && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
        // F shows the other face of the card under the pointer.
        if ((event.key === "f" || event.key === "F") && hovered) {
          event.preventDefault();
          return hover.toggleFlip();
        }
        // H turns Hold on or off.
        if ((event.key === "h" || event.key === "H") && canHold) {
          event.preventDefault();
          return toggleHold();
        }
      }
      if (state && !typing && !sheet && !event.metaKey && !event.ctrlKey && !event.altKey) {
        // Tab walks round the table, Home comes back, O is the overview. Once the keyboard is on a control (or the
        // menu is open) Tab is left alone, so it moves from control to control as it does everywhere else.
        if (event.key === "Tab" && !target?.closest?.("button, a, [role='menu']") && !root.current?.querySelector("[role='menu']")) {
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
      // The keys of the open question (lib/play/flow.ts): Space is the main button, E ends the turn; Y and N; 1 to 9;
      // Enter confirms.
      if (!prompt || answeringItself || typing || sheet || menuOpen || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      // The opening hands have their own keys (Mulligan.tsx); a card at the casting spot waits for Enter or Escape.
      if (mulliganUp || lifted) return;
      // Space and Enter on a control press that control, as everywhere.
      // Not Enter on the + and - of a count (a pile's attackers, a mode chosen twice): there Enter confirms the question.
      const sign = !!target?.classList.contains("play-sign");
      if ((event.code === "Space" || (event.key === "Enter" && !sign)) && target && ["BUTTON", "A"].includes(target.tagName)) return;
      if (payShown && event.key === "Enter") {
        event.preventDefault();
        return payNow.current();
      }
      const outcome = keyOutcome(prompt, selection, { key: event.key, code: event.code, shift: event.shiftKey });
      if (!outcome) return;
      event.preventDefault();
      if (outcome.do === "answer") send(outcome.answer);
      else if (outcome.do === "toggle" && prompt.kind === "choice") change({ keys: chooseKey(prompt, selection.keys, outcome.key) });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prompt, send, cancel, change, selection, answeringItself, payShown, payByHand, passing, stopPassing, toggleHold, canHold, hover, setHovered, state, view, you, inspected, zone, logOpen, lookOpen, stackOpen, lifted, confirmLift, mulliganUp, askOwnOpen, confirmOwn]);

  // The stage that draws the cards now is the one told what the pointer is on; a stage that just came is told at once.
  const drawing = view.kind === "seat" ? paintedStage : tableStage;
  raisedStage.current = drawing;
  useEffect(() => {
    drawing?.setRaised(hover.get().id);
  }, [drawing, hover]);

  // ---- Words ----
  const seatName = (id: string) => state?.seats.find((seat) => seat.id === id)?.name ?? null;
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
  const offTable = useMemo(() => (prompt?.kind === "pick" ? prompt.objects.filter((id) => !index.has(id) && !shown.some((object) => object.id === id)) : NO_IDS), [prompt, index, shown]);
  const visiblePrompt = answeringItself ? null : (prompt ?? pendingPrompt);
  const promptBusy = visiblePrompt !== null && !prompt;
  // A choice opens at the card it is about, where that card is drawn; Undo stays beside a spell while it is cast.
  // What draws the cards now: the painted table at one seat, the plain one in the overview.
  const locator = view.kind === "seat" ? paintedStage : tableStage;
  // A choice with no source (a colour for Command Tower, as the bridge sends it now) opens at what the player just used.
  const choiceAt = visiblePrompt?.kind === "choice" && prompt === visiblePrompt && !mulliganUp ? (visiblePrompt.source ?? (acted.current && index.has(acted.current) ? acted.current : null)) : null;
  /** The choice is about the spell or ability in the spotlight: it opens beside that card, in place of its words. */
  const choiceOnSpot = !!choiceAt && !!spot && aboutTop(choiceAt, stackTop, index.get(choiceAt)?.object ?? null);
  // Where that card is drawn: in the spotlight, or where it was dropped on the field while it is being cast.
  const drawnAnchor = useAnchor(locator, choiceOnSpot ? (stackTop?.id ?? null) : choiceAt);
  const choiceAnchor = drawnAnchor ?? (choiceOnSpot && spot ? { ...spot.card } : null);
  // The spotlight's words go beside the card as it is drawn (where it was dropped, while it is cast), on a clear side.
  const topDrawn = useAnchor(spot ? paintedStage : null, spot && stackTop ? stackTop.id : null);
  const spotWordsAt = useMemo(() => {
    if (!spot || !placing) return null;
    const card = topDrawn ?? spot.card;
    const placed = besideClear(boxAt(card.x, card.y, card.w, card.h || card.w * 1.4), { width: spot.text.width, height: narrow ? 120 : 170 }, keepBoxes, fieldBox, { gap: 26, order: wordsOrder(castHold.words) });
    // The words' first line sits a little above the box they are given: beside the card, start them a line lower.
    return { left: placed.left, top: placed.top + (placed.side === "right" || placed.side === "left" ? 14 : 0), width: spot.text.width };
  }, [spot, placing, topDrawn, keepBoxes, fieldBox, narrow, castHold.words]);
  const castAnchor = useAnchor(locator, casting && prompt && prompt.kind !== "priority" && prompt.kind !== "choice" && prompt.cancellable && !droppedId ? (prompt.source ?? casting) : null);
  // What the bar says: a pick names what is legal; a respond moment says in one sentence what happens and what to do.
  const respondNow = visiblePrompt?.kind === "priority" && !!state && state.stack.length > 0;
  const barPrompt = useMemo(() => {
    if (!visiblePrompt || !state) return visiblePrompt;
    if (visiblePrompt.kind === "pick" && visiblePrompt.source) {
      const objects = visiblePrompt.objects.map((id) => index.get(id)?.object).filter((object): object is GameObject => !!object);
      return { ...visiblePrompt, text: pickTitle(visiblePrompt.text, legalLine(objects, visiblePrompt.seats.length)) };
    }
    if (visiblePrompt.kind === "priority" && state.stack.length > 0) {
      const line = respondLine(state.stack[0], you, meaningfulPlayable);
      return line ? { ...visiblePrompt, text: line } : visiblePrompt;
    }
    return visiblePrompt;
  }, [visiblePrompt, state, index, you, meaningfulPlayable]);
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
      ? t("table.source.spell")
      : sourceObject.kind === "ability"
        ? t("table.source.ability")
        : visiblePrompt?.kind === "priority"
          ? t("prompt.priority.title")
          : null
    : null;
  // The stack: a written column on a wide screen at one seat's table; elsewhere one line that opens it as a sheet.
  const stackCount = state?.stack.length ?? 0;
  const stackPlan = useMemo(() => (stackCount > 0 && !narrow && view.kind === "seat" && !spot ? planStack(stackCount, size.width, size.height, inset.top, inset.bottom) : null), [stackCount, narrow, view.kind, spot, size.width, size.height, inset.top, inset.bottom]);
  // A spell or ability on the stack that the open question can take (a spell to counter) is chosen from its entry.
  const stackPickable = useMemo<ReadonlySet<string>>(() => (prompt?.kind === "pick" ? new Set(prompt.objects) : EMPTY), [prompt]);
  const openStackEntry = (id: ObjectId) => {
    if (stackPickable.has(id) && choose(id)) return;
    if (explainPick(id)) return;
    setInspected(id);
  };
  const litObject = stackLit && stackPlan ? state?.stack.find((object) => object.id === stackLit) : undefined;
  const inspectObject = inspected ? (index.get(inspected)?.object ?? shown.find((object) => object.id === inspected)) : undefined;
  const zoneSeat = zone ? state?.seats.find((seat) => seat.id === zone.seat) : undefined;
  const winners = session.winners?.map((id) => seatName(id) ?? "Someone") ?? null;
  // social: its listener is attached after the link effect above, so it hears every frame from the first.
  const social = useSocial(adapter, createAdapter, session);
  // manual: the same, for actions by hand and their statuses.
  const manual = useManual(adapter, createAdapter, you);
  const manualSend = (action: ManualAction) => manual.send(action, actionLabel(action, label));
  const seatMenu = useSeatMenu({ state, you, hovered: () => hover.get().id, root, proven: manual.proven });
  // manual: one menu at a time; the one opened last stays.
  const seatMenuAt = seatMenu.at;
  const closeSeatMenu = seatMenu.close;
  useEffect(() => {
    if (seatMenuAt) setCardMenuAt(null);
  }, [seatMenuAt]);
  useEffect(() => {
    if (cardMenuAt) closeSeatMenu();
  }, [cardMenuAt, closeSeatMenu]);
  // manual: another player asks to act by hand on this player's things. Shown at the card, else in the question's place.
  const approval = approvalOf(visiblePrompt);
  const approvalAnchor = useAnchor(locator, approval?.prompt.source ?? null);
  const handBand = size.width > 0 ? handHeight(size.width, size.height) : 0;
  /** The room at each side of the hand, where the player's corner and the question are written. */
  const sideRoom = Math.max(0, (size.width - Math.min(size.width * 0.46, 820)) / 2 - 44);
  const lastLog = session.log.at(-1)?.text ?? null;
  // A card's menu: what the engine allows with it now, then the ways to read it.
  const menuObject = cardMenuAt ? (index.get(cardMenuAt.id)?.object ?? shown.find((object) => object.id === cardMenuAt.id)) : undefined;
  // A token's menu also spreads its pile, or stacks it with its twins: for this viewer only.
  const pileEntries = ((): MenuEntry[] => {
    if (!menuObject || menuObject.kind !== "token" || index.get(menuObject.id)?.zone !== "battlefield" || !state) return [];
    const seat = state.seats.find((one) => one.battlefield.some((object) => object.id === menuObject.id));
    if (!seat) return [];
    if (groupPiles(seat.battlefield, settings.tokenStacks, pileChoice).some((pile) => pile.ids.includes(menuObject.id))) return [{ key: "pile:spread", label: "Spread this pile", run: { do: "pile", name: menuObject.name, to: "spread" } }];
    const key = pileKey(menuObject, false);
    return seat.battlefield.some((object) => object.kind === "token" && object.id !== menuObject.id && pileKey(object, false) === key) ? [{ key: "pile:stack", label: "Stack identical", run: { do: "pile", name: menuObject.name, to: "stack" } }] : [];
  })();
  const menuEntries = menuObject ? [...cardMenu({ object: menuObject, zone: index.get(menuObject.id)?.zone ?? "shown", prompt: answeringItself ? null : prompt, selection, autoPay, manual: you !== null }), ...pileEntries] : [];
  const runMenu = (object: GameObject, entry: MenuEntry) => {
    const run = entry.run;
    if (run.do === "act") {
      if (run.byHand) castByHand();
      act(object.id, { ability: run.ability, hold: run.hold });
    } else if (run.do === "choose") choose(object.id);
    else if (run.do === "pile") setPileChoice((current) => ({ ...current, [run.name]: run.to }));
    // manual: actions by hand (components/play/table/manual); panels and other players' menus open inside the menu.
    else if (run.do === "manual") manualSend(run.action);
    else if (run.do === "inspect") {
      setInspectMode({ back: !!run.back, text: !!run.text });
      setInspected(object.id);
    }
  };
  // Players that can be chosen for the open question, and those that are.
  const pickableSeats = useMemo<ReadonlySet<string>>(() => (prompt?.kind === "pick" ? new Set(prompt.seats) : prompt?.kind === "attackers" && prompt.defenders.length > 1 ? new Set(prompt.defenders) : EMPTY), [prompt]);
  const pickedSeats = useMemo<ReadonlySet<string>>(() => (prompt?.kind === "pick" ? new Set(selection.picks) : prompt?.kind === "attackers" ? new Set([selection.defender ?? prompt.defenders[0]]) : EMPTY), [prompt, selection.picks, selection.defender]);
  const pickLabel = prompt?.kind === "attackers" ? t("table.attack") : t("prompt.pick.title");
  // Players being attacked or targeted: their life is shown in the world's heat.
  const struck = useMemo<ReadonlySet<string>>(() => {
    const hit = new Set<string>();
    if (!state) return EMPTY;
    const seatIds = new Set(state.seats.map((seat) => seat.id));
    for (const group of state.combat) if (seatIds.has(group.defending)) hit.add(group.defending);
    for (const object of state.stack) for (const target of object.targets) if (seatIds.has(target)) hit.add(target);
    if (prompt?.kind === "attackers") for (const defender of Object.values(selection.attacks)) if (seatIds.has(defender)) hit.add(defender);
    if (prompt?.kind === "pick") for (const id of selection.picks) if (seatIds.has(id)) hit.add(id);
    return hit.size > 0 ? hit : EMPTY;
  }, [state, prompt, selection.attacks, selection.picks]);

  // ---- What the memoised parts are handed: the same function or value for as long as nothing in it changed ----
  const logToggle = useStable(() => (logOpen ? closeLog() : setLogOpen(true)));
  const concede = useStable(() => adapter.current?.send({ t: "concede" }));
  const resync = useStable(() => adapter.current?.send({ t: "resync" }));
  const undo = useStable(() => adapter.current?.send({ t: "undo" }));
  const openLook = useStable(() => setLookOpen(true));
  const goView = useStable((to: TableView | null) => setView(to && to.kind === "seat" && to.index === home ? null : to));
  const pickSeatStable = useStable(pickSeat);
  const matsToggle = useStable(toggleMats);
  const followToggle = useStable(toggleFollow);
  const autoPayToggle = useStable(toggleStored(setAutoPay, AUTO_PAY_KEY));
  const keyHintsToggle = useStable(toggleStored(setKeyHintsOn, KEY_HINTS_KEY));
  const speedCycle = useStable(cycleSpeed);
  const soundToggle = useStable(toggleSound);
  const rollback = useStable((turns: number) => adapter.current?.send({ t: "rollback", turns }));
  const retryLink = useStable(() => adapter.current?.retry?.());
  const linkAction = useMemo(() => (session.link === "elsewhere" && adapter.current?.retry ? { label: t("table.link.useHere"), run: retryLink } : null), [session.link, retryLink]);
  const mineId = mine?.id ?? null;
  const offersMine = !!mineId && seatMenu.offers(mineId);
  const menuOnMine = !!mineId && seatMenu.at?.seat === mineId;
  const openSeatMenu = seatMenu.open;
  const talk = useMemo(
    () => (
      <>
        {mineId && !narrow && offersMine && (
          // manual: the player's own menu by hand, also where there is no right click (a phone).
          <button type="button" className="play-act" aria-haspopup="menu" aria-expanded={menuOnMine} onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            openSeatMenu(mineId, box.left, box.bottom + 4);
          }}>
            {MANUAL_COPY.byHand}
          </button>
        )}
        <TalkButton social={social} />
      </>
    ),
    [mineId, narrow, offersMine, menuOnMine, openSeatMenu, social],
  );
  const pickMine = useStable(() => {
    if (mineId) pickSeat(mineId);
  });
  const cornerStyle = useMemo<React.CSSProperties>(() => (narrow ? { position: "relative", flex: "none", padding: "0 10px" } : { left: 28, bottom: 12, maxWidth: sideRoom }), [narrow, sideRoom]);
  const cornerExtra = useMemo(
    () =>
      narrow && mineId && offersMine ? (
        // manual: on a phone the top band has no room: the player's own menu by hand opens from their corner.
        <button type="button" className="play-act self-start" aria-haspopup="menu" aria-expanded={menuOnMine} onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          openSeatMenu(mineId, box.left, box.top);
        }}>
          {MANUAL_COPY.byHand}
        </button>
      ) : undefined,
    [narrow, mineId, offersMine, menuOnMine, openSeatMenu],
  );
  const openSource = useStable((object: GameObject) => setInspected(object.id));
  const seatNameStable = useStable(seatName);
  const openStackEntryStable = useStable(openStackEntry);

  // ---- Liveness: who the table waits on, a nudge, refusals (lib/play/liveness.ts) ----
  const waitedOn = waitedSeat(state, you, !!visiblePrompt, !!session.winners);
  const nudge = useStable(() => {
    if (!waitedOn || !canNudge(nudgeAt, Date.now())) return;
    setNudgeAt(Date.now());
    adapter.current?.send({ t: "nudge", seat: waitedOn.id });
  });
  const imHere = useStable(() => {
    adapter.current?.send({ t: "beat", here: true });
    setNudged(null);
  });
  // A refusal the table words itself; a quiet one (a nudge not taken) is a note, not an error.
  const refusal = errorCopy(session.errorCode);
  const errorText = session.error === null ? null : refusal ? t(refusal) : session.error;
  const quietNote = isQuiet(session.errorCode) ? errorText : null;
  /** The bridge closed the link for good and said why: the table stops, says it, and offers the way back. */
  const fatal = isFatal(session.errorCode) && session.link === "closed" ? session.errorCode : null;

  return (
    <div ref={root} className="play-table font-sans" style={{ ...worldVars(worldOverride ?? worldOf(settings.world)), [PACE_VAR]: pace } as React.CSSProperties} onPointerMove={(event) => ((pointerX.current = event.clientX), (pointerY.current = event.clientY))}
      onPointerDownCapture={(event) => ((shiftDown.current = event.shiftKey), (holdDown.current = event.ctrlKey || event.metaKey))}
      onContextMenu={seatMenu.onContextMenu /* manual: a player's menu by hand */}
    >
      {glOff ? (
        <GlOff />
      ) : (
        <GlBoundary onFail={() => setGlOff(true)}>
          {/* Changing between a seat and the overview changes the drawing: the one left stays under the new one, as it
              was, until the new one has drawn, so the change never shows an empty frame. */}
          <div className="play-canvases">
          {(view.kind === "overview" || leavingView === "overview") && (
            <div className="play-canvas" data-leaving={leavingView === "overview" || undefined}>
              <TableCanvas scene={scene} handlers={handlers} onStage={setTableStage} />
            </div>
          )}
          {(view.kind === "seat" || leavingView === "seat") && (
            <div className="play-canvas" data-leaving={leavingView === "seat" || undefined}>
              <PaintedCanvas scene={painted} world={settings.world} worldOverride={worldOverride} view={settings.view} handlers={handlers} events={fxEvents} look={cardLook} onFail={() => setGlOff(true)} onStage={setPaintedStage} />
            </div>
          )}
          <ZoneLabel store={pileHover} state={state} you={you} off={!settings.zoneLabels} width={size.width} />
          </div>
        </GlBoundary>
      )}

      {/* The stack. On a wide screen it is written out at the right edge; where there is no room for that (a phone,
          the overview) one line names it and opens it; with nothing on it, the same line, dim. */}
      {state && stackPlan && <Stack stack={state.stack} plan={stackPlan} seatName={seatNameStable} label={label} lit={stackLit} onHover={setStackLit} onOpen={openStackEntryStable} selectable={stackPickable} selected={ui.selected} />}
      {state && !stackPlan && state.stack.length > 0 && (
        <div className="absolute z-10" style={{ right: narrow ? 10 : 28, top: top + (narrow ? 4 : 10) }}>
          <button type="button" className="play-act !items-baseline" style={{ opacity: 1 }} onClick={() => setStackOpen(true)} aria-label={t("table.stack.open")} aria-haspopup="dialog">
            <span>{t("zone.stack.name")}</span>
            <span className="play-num text-[1.5em] !font-light">{state.stack.length}</span>
          </button>
        </div>
      )}
      {state && state.stage === "playing" && state.stack.length === 0 && !narrow && view.kind === "seat" && (
        <p className="play-caps pointer-events-none absolute z-10 flex items-baseline gap-2 opacity-35" style={{ right: 24, top: top + 18 }}>
          <span>{t("zone.stack.name")}</span>
          <span className="play-num text-[1.5em] !font-light">0</span>
        </p>
      )}

      <BandTop
        state={state}
        you={you}
        narrow={narrow}
        width={size.width}
        view={view}
        home={home}
        exitHref={exitHref}
        linkNote={session.mismatch ? t("table.link.mismatch") : session.link === "elsewhere" ? t("table.link.elsewhere") : session.ready && session.link === "connecting" ? t("table.link.reconnecting") : session.link === "closed" && session.ready ? t("table.link.closed") : null}
        linkAction={linkAction}
        canConcede={!!mine && !mine.lost && !session.winners}
        logOpen={logOpen}
        onLog={logToggle}
        onConcede={concede}
        onResync={resync}
        onUndo={undo}
        onLook={lookPanel ? openLook : undefined}
        onView={goView}
        pickable={pickableSeats}
        picked={pickedSeats}
        pickLabel={pickLabel}
        onPick={pickSeatStable}
        flashes={flashes}
        news={news}
        struck={struck}
        mats={mats}
        onMats={matsToggle}
        follow={follow}
        onFollow={followToggle}
        autoPay={autoPay}
        onAutoPay={autoPayToggle}
        speed={speed}
        onSpeed={speedCycle}
        keyHints={keyHintsOn}
        onKeyHints={keyHintsToggle}
        sound={fx.sound.enabled}
        onSound={soundToggle}
        settings={settings}
        onSettings={changeSettings}
        canRollback={prompt?.kind === "priority" && !answeringItself}
        onRollback={rollback}
        talk={talk}
      />

      {/* Nudged by another player: who, how long is left, and the one press that says this player is here. */}
      {nudged && state && !session.winners && !fatal && <NudgedNotice nudged={nudged} by={seatName(nudged.by) ?? "A player"} top={top + (narrow ? 4 : 10)} narrow={narrow} onHere={imHere} />}

      {prompt && (prompt.kind === "pick" || prompt.kind === "order" || prompt.kind === "piles") && prompt.shown.length > 0 && (
        <ShownTray key={prompt.id} prompt={prompt} selection={selection} narrow={narrow} top={top} pick={pickOne} choosePile={(pile) => send({ kind: "piles", pile })} onInspect={(object) => setInspected(object.id)} />
      )}

      {lookOpen && lookPanel?.(() => setLookOpen(false))}

      {/* The opening hands, over the dimmed battlefield; then the kept cards fly down into the hand. */}
      {(mulligan || flying) && size.width > 0 && (
        <Mulligan
          view={mulligan ?? flying!.view}
          promptId={prompt?.id ?? null}
          width={size.width}
          height={size.height}
          top={top}
          narrow={narrow}
          answer={send}
          flyTo={!mulligan && flying && mine?.hand ? planHand(mine.hand.map((card) => card.id), size.width, size.height) : null}
        />
      )}

      {/* The card lifted to the casting spot: Cast or Cancel before anything is sent. */}
      {lifted &&
        (() => {
          const object = index.get(lifted.id)?.object;
          if (!object) return null;
          const at = liftSpot;
          const inHand = !!mine?.hand?.some((card) => card.id === lifted.id);
          return (
            <>
              {!inHand && <SpotLinger object={object} card={{ x: at.x, y: at.y, w: at.w, h: at.w * 1.4 }} still />}
              <CastSpot object={object} at={at} verb={liftVerb(object)} hold={lifted.hold} byHand={lifted.byHand} narrow={narrow} width={size.width} onCast={confirmLift} onCancel={() => setLifted(null)} keep={keep} />
            </>
          );
        })()}
      {/* The spotlight's words beside the top of the stack, and what resolved, a moment longer. */}
      {/* On a phone the prompt already names the player's own spell while it is paid for or aimed: no second copy of its words. */}
      {/* Over all the tables nothing is held up in the scene: the top of the stack is drawn here, in the same place. */}
      {spot && stackTop && view.kind === "overview" && !mulliganUp && <SpotLinger key={`spot:${stackTop.id}`} object={stackTop} card={spot.card} still />}
      {spot && stackTop && !mulliganUp && !choiceOnSpot && !(narrow && topOnField && prompt?.source === stackTop.id) && (
        <SpotWords object={stackTop} tag={stackKind(stackTop)} owner={seatName(stackTop.controller) ?? ""} targets={stackTop.targets.map(label)} at={spotWordsAt ?? spot.text} narrow={narrow} resolved={false} below={(state?.stack.length ?? 1) - 1} />
      )}
      {(!spot || topOnField) && linger && (
        <>
          <SpotLinger key={linger.key} object={linger.object} card={linger.card} />
          <SpotWords object={linger.object} tag={stackKind(linger.object)} owner={seatName(linger.object.controller) ?? ""} targets={[]} at={{ left: linger.card.x + linger.card.w / 2 + 26, top: linger.card.y - linger.card.h / 2 + 4, width: narrow ? Math.max(140, size.width - linger.card.x - linger.card.w / 2 - 40) : 320 }} narrow={narrow} resolved below={0} />
        </>
      )}
      {banner && !mulliganUp && <Banner key={banner.key} news={banner.news} owner={seatName(banner.news.seat) ?? ""} top={top + (narrow ? 4 : 8)} ms={bannerFor} />}
      {/* What is being chosen on the table, said once over the field while the choices glow. */}
      {visiblePrompt?.kind === "pick" && !mulliganUp && !banner && visiblePrompt.objects.some((id) => index.has(id)) && (
        <p className="pa-instruct" style={{ top: top + 8 }}>
          <span className="play-caps pa-tag">{`${selection.picks.length} of ${visiblePrompt.max}`}</span>
          <span>{cleanLabel(visiblePrompt.text)}</span>
        </p>
      )}
      {visiblePrompt?.kind === "choice" && choiceAnchor && (
        <ChoiceAt seat={mine} prompt={visiblePrompt} selection={selection} change={change} answer={send} cancel={cancel} at={choiceAnchor} screen={{ width: size.width, height: size.height, top: top + 8, bottom: narrow ? handBandNow + 220 : handBandNow + 10 }} about={choiceOnSpot && stackTop ? { tag: stackKind(stackTop), name: stackTop.name, owner: seatName(stackTop.controller) ?? "" } : null} keep={keep} />
      )}
      {/* The player's cards waiting on the field, when something else is on the stack: where each stands in it. */}
      {state &&
        view.kind === "seat" &&
        !mulliganUp &&
        state.stack
          .filter((object) => isOnField(object))
          .map((object) => <WaitingAt key={object.id} stage={paintedStage} id={object.id} depth={fieldDepths(state.stack, (id) => id === object.id)[0]?.depth ?? null} />)}
      {notLegal && prompt?.kind === "pick" && <NoteAt key={notLegal.key} stage={view.kind === "seat" ? paintedStage : tableStage} id={notLegal.id} text={notLegal.text} />}
      {askOwnOpen && (
        <div className="pa-ask-own" data-narrow={narrow} role="alertdialog" aria-label={askOwnOpen.text} style={lowerTop !== null ? { top: lowerTop, transform: "translateY(-100%)" } : { bottom: handBand + 120 }}>
          <span>{askOwnOpen.text}</span>
          <Act keys="Esc" onClick={() => setAskOwn(null)}>
            {t("target.own.back")}
          </Act>
          <Act main keys="Enter" onClick={confirmOwn}>
            {t("target.own.confirm")}
          </Act>
        </div>
      )}
            {castAnchor && !choiceAnchor && <UndoAt at={castAnchor} onUndo={cancel} keep={keep && spotWordsAt ? { ...keep, obstacles: [...keep.obstacles, { left: spotWordsAt.left, top: spotWordsAt.top, width: spotWordsAt.width, height: narrow ? 120 : 170, weight: 12 }] } : keep} />}
      {takeBack && offerOpen && !mulliganUp && (
        <TakeBack
          key={takeBack.key}
          name={takeBack.name}
          ms={TABLE_ACTIONS.undoWindow * 1000}
          since={takeBack.key}
          canAsk={prompt?.kind === "priority" && !answeringItself}
          why={(() => {
            const key = takeBackWhy({ canAsk: prompt?.kind === "priority" && !answeringItself, ownTurn: state?.activeSeat === you, hold, stackSize: state?.stack.length ?? 0 });
            return key ? t(key) : null;
          })()}
          onPass={() => (prompt?.kind === "priority" ? send({ kind: "pass" }) : setTakeBack(null))}
          onAsk={() => {
            adapter.current?.send({ t: "rollback", turns: 0 });
            setTakeBack(null);
          }}
          style={narrow ? { left: 8, top: top + 40 } : { right: 20, top: top + 64 }}
        />
      )}
      {/* At another player's table the hand along the bottom is theirs (painted.ts): whose it is and how many. */}
      {viewedHand && !narrow && !logOpen && !mulliganUp && !flying && size.width > 0 && (() => {
        const count = viewedHand.hand ? viewedHand.hand.length : viewedHand.handCount;
        const slots = planHand(count > 0 ? Array.from({ length: count }, (_, i) => String(i)) : ["0"], size.width, size.height);
        const first = slots[0];
        const edge = first.x - first.w / 2;
        const room = edge > 160;
        return (
          <div className="pa-hand-count" style={room ? { left: edge - 8, top: first.y - (first.w * 1.4) / 2 - 4, transform: "translateX(-100%)" } : { left: Math.max(8, edge), top: first.y - (first.w * 1.4) / 2 - 34 }} aria-label={`${viewedHand.name}: ${count} cards in hand`}>
            <span className="play-caps opacity-60">{`${viewedHand.name} · ${t("zone.hand.name")}`}</span>
            <span className="play-num text-[22px]">{count}</span>
          </div>
        );
      })()}
      {/* The hand's count by the hand, and a line when it holds more than seven on the player's own turn. */}
      {mine?.hand && showsOwnHand(view, state, you) && !mulliganUp && !flying && size.width > 0 && mine.hand.length > 0 && (() => {
        const slots = planHand(mine.hand.map((card) => card.id), size.width, size.height);
        // At the hand's left end: the right of the band is where questions and their lists are.
        const first = slots[0];
        const edge = first.x - first.w / 2;
        const room = edge > 44;
        const over = overLimit(mine.hand.length);
        return (
          <>
            {/* On a phone the question's words sit right over the hand: the count is in the player's corner only. */}
            {/* Nor while the log is open: the log rises over that place, and the count would lie on its lines. */}
            {!narrow && !logOpen && <div className="pa-hand-count" data-over={over > 0 || undefined} style={room ? { left: edge - 8, top: first.y - (first.w * 1.4) / 2 - 4, transform: "translateX(-100%)" } : { left: Math.max(8, edge), top: first.y - (first.w * 1.4) / 2 - 34 }} aria-label={`${mine.hand.length} cards in hand`}>
              <span className="play-num text-[22px]">{mine.hand.length}</span>
            </div>}
            {/* Not while the discard itself is asked: the question says it, and the chosen cards rise where this line is. */}
            {over > 0 && state?.activeSeat === you && !isHandDiscard(prompt, mine.hand) && (
              <p className="pa-alert play-caps" style={narrow ? { top: top + 8 } : { bottom: handBandNow + 30 }} role="status">
                {`${mine.hand.length} cards in hand. At the end of your turn you discard down to seven.`}
              </p>
            )}
          </>
        );
      })()}
      {/* A pile of tokens that can attack: how many of it attack. */}
      {prompt?.kind === "attackers" &&
        mine &&
        view.kind === "seat" &&
        groupPiles(mine.battlefield, settings.tokenStacks, pileChoice)
          .filter((pile) => pile.ids.filter((id) => prompt.canAttack.includes(id)).length > 1)
          .map((pile) => {
            const able = pile.ids.filter((id) => prompt.canAttack.includes(id));
            const count = able.filter((id) => selection.attacks[id]).length;
            const anchorId = able.find((id) => !selection.attacks[id]) ?? able[0];
            return (
              <PileAttackAt
                key={pile.key}
                stage={paintedStage}
                anchorId={anchorId}
                count={count}
                max={able.length}
                name={index.get(pile.top)?.object.name ?? "tokens"}
                onChange={(n) => change({ attacks: setPileAttack(selection.attacks, pile, prompt.canAttack, n, selection.defender ?? prompt.defenders[0]) })}
              />
            );
          })}
      {carry && index.get(carry.id) && <CarryGhost object={index.get(carry.id)!.object} x={carry.x} y={carry.y} w={Math.min(150, size.width * 0.22)} over={dropsOnField(carry.y, size.height, handBandNow)} />}

      {/* The lower band. On a wide screen the player's corner is at the left of the hand and the question at its right;
          on a phone both sit above the hand, the corner first. */}
      {!mulliganUp && !flying && (() => {
        const corner = mine && <Corner seat={mine} narrow={narrow} flash={flashes[mine.id]} struck={struck.has(mine.id)} pick={pickableSeats.has(mine.id)} chosen={pickedSeats.has(mine.id)} pickLabel={pickLabel} onPick={pickMine} style={cornerStyle} extra={cornerExtra} />;
        const ask = approval && (!approvalAnchor || narrow) ? (
          <ApprovalDocked approval={approval} answer={(value) => send({ kind: "yesNo", value })} narrow={narrow} />
        ) : (
          <Ask
            prompt={approval ? null : barPrompt /* manual: the approval is answered at its card */}
            seat={mine}
            respond={respondNow}
            selection={selection}
            change={change}
            answer={send}
            cancel={cancel}
            label={label}
            offTable={offTable}
            pick={pickOne}
            error={session.ready && !quietNote ? (session.errorCode === "cannot_cancel" ? t("table.error.cannotCancel") : errorText) : null}
            waiting={approval ? MANUAL_COPY.approvalAtCard : /* manual */ passing && !visiblePrompt ? t(passing.until === "stackEmpty" ? "table.passing.stackEmpty" : "table.passing.endOfTurn") : waiting}
            waitingNote={quietNote ?? (passing && !visiblePrompt ? t("table.passing.note") : hold && !visiblePrompt ? t("flow.hold.on") : null)}
            onNudge={waitedOn && !passing && !approval ? nudge : null}
            nudgeName={waitedOn?.name ?? ""}
            nudgeResting={!canNudge(nudgeAt, Date.now())}
            onStopPassing={passing && !visiblePrompt ? stopPassing : null}
            onHold={canHold ? toggleHold : null}
            holding={hold}
            payBeat={payShown}
            onByHand={payByHand}
            ownTurn={state?.activeSeat === you}
            onSource={openSource}
            keyLine={keyHintsOn}
            autoPay={autoPay}
            stackSize={state?.stack.length ?? 0}
            choiceAt={!!choiceAnchor && visiblePrompt?.kind === "choice"}
            playable={respondNow ? meaningfulPlayable : playable}
            source={sourceObject}
            sourceTag={sourceTag}
            busy={promptBusy}
            narrow={narrow}
          />
        );
        return narrow ? (
          <div ref={lowerRef} className="play-lower absolute z-20 flex flex-col justify-end" style={{ left: 0, right: 0, bottom: handBand + 2, maxHeight: "64%" }}>
            {corner}
            {ask}
          </div>
        ) : (
          <>
            {corner}
            <div className="absolute z-20 flex flex-col justify-end" style={{ right: 0, bottom: 0, width: Math.max(250, sideRoom) + 28 + 20, maxHeight: "66%" }}>
              {ask}
            </div>
          </>
        );
      })()}

      {/* The game is waiting for this player. */}
      {asked && <div className="play-waiting" />}

      {/* The last thing that happened, above the player's corner; it opens the log, which rises from the same place. */}
      {!narrow && !logOpen && logLine && lastLog && sideRoom >= 200 && (
        <button type="button" className="play-log-last absolute z-20" style={{ left: 28, bottom: cornerTop !== null ? cornerTop + 10 : "calc(12px + var(--life) + 10px)", width: sideRoom }} onClick={() => setLogOpen(true)} aria-label={t("control.gameLog.label")} title={t("control.gameLog.label")}>
          <span>{manualLine(lastLog).manual && <span className="mn-log-tag">{MANUAL_COPY.logTag}</span> /* manual */}{manualLine(lastLog).text}</span>
        </button>
      )}
      {!narrow && logOpen && (
        <aside className="play-log play-rise" style={{ left: 0, bottom: 0, paddingBottom: cornerTop !== null ? cornerTop + 8 : "calc(12px + var(--life) + 8px)", width: Math.min(480, Math.max(300, sideRoom + 48)), maxHeight: "60%" }} aria-label={t("control.gameLog.label")}>
          {/* Closed by this, by Escape, or by the band's log button; nothing opens it again but the player. */}
          <div className="play-log-head">
            <h2 className="play-caps">{t("control.gameLog.label")}</h2>
            <button type="button" className="play-act" onClick={closeLog} aria-label={`${t("table.close")} ${t("control.gameLog.label")}`}>
              {t("table.close")}
              <kbd className="play-key" aria-hidden>Esc</kbd>
            </button>
          </div>
          <Log log={session.log} you={you} />
        </aside>
      )}

      <HoverCard store={hover} index={index} off={!!inspectObject || !!cardMenuAt || narrow || shown.length > 0 || mulliganUp} liftedId={lifted?.id ?? null} seatName={seatName} pointerX={pointerX} width={size.width} top={top + 18} />

      {litObject && !inspectObject && stackPlan && <HoverPreview object={litObject} controller={seatName(litObject.controller)} side="right" offset={stackPlan.right + stackPlan.width + 22} top={top + 18} />}

      {stackOpen && state && !inspectObject && <StackSheet stack={state.stack} seatName={seatName} label={label} onOpen={(id) => (stackPickable.has(id) && setStackOpen(false), openStackEntry(id))} selectable={stackPickable} selected={ui.selected} onClose={() => setStackOpen(false)} />}

      {zone && zoneSeat && <ZoneSheet title={`${t(zone.zone === "graveyard" ? "zone.graveyard.name" : "zone.exile.name")}: ${zoneSeat.name}`} objects={zoneSeat[zone.zone]} onInspect={(object) => setInspected(object.id)} onMenu={(object, x, y) => setCardMenuAt({ id: object.id, x, y })} onClose={() => setZone(null)} />}

      {cardMenuAt && menuObject && <CardMenu title={menuObject.name || t("badge.faceDown")} entries={menuEntries} x={cardMenuAt.x} y={cardMenuAt.y} onRun={(entry) => runMenu(menuObject, entry)} onClose={() => setCardMenuAt(null)}
        renderPanel={state ? (panel, close) => <ManualPanelView panel={panel} object={menuObject} zone={index.get(menuObject.id)?.zone ?? "shown"} state={state} you={you} send={manualSend} close={close} /> : undefined /* manual */} />}
      {/* manual: a player's menu by hand, the status of each action, the approval asked of this player */}
      {seatMenu.at && state && <SeatMenu at={seatMenu.at} state={state} you={you} proven={manual.proven} send={manualSend} onClose={seatMenu.close} onSeat={(seat) => seatMenu.setAt((current) => (current ? { seat, x: current.x, y: current.y } : null))} />}
      {state && !mulliganUp && <ManualNotes records={manual.records} locator={locator} narrow={narrow} top={top} />}
      {approval && approvalAnchor && !mulliganUp && <ApprovalAt approval={approval} at={approvalAnchor} outlineOnly={narrow} screen={{ width: size.width, height: size.height, top: top + 8, bottom: narrow ? handBandNow + 220 : handBandNow + 10 }} answer={(value) => send({ kind: "yesNo", value })} />}

      {narrow && logOpen && (
        <div className="absolute inset-0 z-40 flex items-end" role="dialog" aria-modal="true" aria-label={t("control.gameLog.label")}>
          <button type="button" className="absolute inset-0 cursor-default bg-black/60" onClick={closeLog} aria-label={t("table.close")} />
          <div className="play-panel play-rise relative flex h-[62%] w-full flex-col px-4 pb-4">
            <div className="flex flex-none items-center justify-between">
              <h2 className="play-caps">{t("control.gameLog.label")}</h2>
              <button type="button" className="play-act" onClick={closeLog}>
                {t("table.close")}
              </button>
            </div>
            <Log log={session.log} you={you} />
          </div>
        </div>
      )}

      {inspectObject && (
        <InspectSheet
          key={`${inspectObject.id}:${inspectMode.back}:${inspectMode.text}`}
          startBack={inspectMode.back}
          textOnly={inspectMode.text}
          object={inspectObject}
          controller={seatName(inspectObject.controller)}
          action={actionFor(inspectObject)}
          onAct={() => {
            choose(inspectObject.id);
            setInspected(null);
          }}
          // Without a keyboard there is no Shift to hold: the sheet offers the cast that is paid by hand.
          other={
            autoPay && prompt?.kind === "priority" && inspectObject.canAct && index.get(inspectObject.id)?.zone !== "battlefield" && !inspectObject.typeLine.includes("Land")
              ? {
                  label: t("table.payByHand"),
                  onAct: () => {
                    castByHand();
                    act(inspectObject.id);
                    setInspected(null);
                  },
                }
              : null
          }
          onClose={() => setInspected(null)}
        />
      )}

      {winners && !overSeen && !social.on /* social: the summary takes this place */ && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Game over">
          <div className="absolute inset-0 bg-black/60" />
          <div className="play-panel play-rise relative w-[min(460px,100%)] px-8 pt-8 pb-5 text-center">
            <p className="play-caps play-dim">{t("over.title")}</p>
            <h2 className="pt-3 text-[40px] leading-[1.05] font-extralight text-balance">{winners.length === 0 ? t("table.noWinner") : session.winners?.includes(you ?? "") ? t("over.youWon") : winners.length === 1 ? t("over.winner", { player: winners[0] }) : t("table.winners", { players: winners.join(", ") })}</h2>
            <div className="flex flex-wrap justify-center gap-x-8 pt-6">
              <button type="button" className="play-act" onClick={() => setOverSeen(true)}>
                {t("table.lookAtTable")}
              </button>
              <Link href={exitHref} className="play-act" data-main="true">
                {t("table.backToPlay")}
              </Link>
            </div>
          </div>
        </div>
      )}

      {state && lostEngine && !session.winners && (
        <div className="play-lost absolute inset-0 z-[60] flex items-center justify-center p-6 text-center" role="alertdialog" aria-labelledby="play-lost-words">
          <div>
            <p id="play-lost-words" className="text-[20px]">
              The game lost its connection to the engine.
            </p>
            <p className="pt-2 text-[14px]" style={{ opacity: 0.7 }}>
              Nothing more can happen in this game. The lobby is where a new one starts.
            </p>
            <Link href={exitHref} className="play-act mt-5" data-main="true">
              {t("over.backToLobby")}
            </Link>
          </div>
        </div>
      )}

      {/* The bridge closed the link for good (a lost game, a full server, a limit): said plainly, with the way back.
          The table does not open the link again by itself; where another try can work, the player asks for it. */}
      {state && fatal && !lostEngine && !session.winners && (
        <div className="play-lost absolute inset-0 z-[60] flex items-center justify-center p-6 text-center" role="alertdialog" aria-labelledby="play-fatal-words">
          <div>
            <p id="play-fatal-words" className="mx-auto max-w-[34em] text-[20px] text-balance">
              {errorText}
            </p>
            <div className="flex flex-wrap justify-center gap-x-8 pt-5">
              {mayTryAgain(fatal) && adapter.current?.retry && (
                <button type="button" className="play-act" onClick={retryLink}>
                  {t("table.tryAgain")}
                </button>
              )}
              <Link href={exitHref} className="play-act" data-main="true">
                {t("table.backToPlay")}
              </Link>
            </div>
          </div>
        </div>
      )}

      {!state && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
          <div>
            <p className="font-display text-[44px] leading-none">Eregion</p>
            <p className="mx-auto max-w-[34em] pt-3 text-[15px] text-balance" style={session.error ? { color: "var(--w-hot)" } : { opacity: 0.6 }} role="status">
              {errorText ?? "Sitting down at the table..."}
            </p>
            {session.error && (
              <div className="flex flex-wrap justify-center gap-x-8 pt-4">
                {mayTryAgain(session.errorCode) && session.link === "closed" && adapter.current?.retry && (
                  <button type="button" className="play-act" onClick={retryLink}>
                    {t("table.tryAgain")}
                  </button>
                )}
                <Link href={exitHref} className="play-act" data-main="true">
                  {t("table.backToPlay")}
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      {/* social: talk, pointers, the summary (components/play/table/social) */}
      <SocialLayer
        social={social}
        session={session}
        stage={view.kind === "seat" ? paintedStage : view.kind === "overview" ? tableStage : null}
        narrow={narrow}
        width={size.width}
        height={size.height}
        top={top}
        exitHref={exitHref}
        headline={!winners ? "" : winners.length === 0 ? t("table.noWinner") : session.winners?.includes(you ?? "") ? t("over.youWon") : winners.length === 1 ? t("over.winner", { player: winners[0] }) : t("table.winners", { players: winners.join(", ") })}
      />
    </div>
  );
}

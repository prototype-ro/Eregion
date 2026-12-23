"use client";

/*
 * The table's social side as one hook: it listens to the adapter beside the table's own reducer, keeps the talk, the
 * pointers, the rematch and the game's life story, and sends the social messages (docs/play/protocol.md, "Social
 * channel"). Table.tsx calls it once, after its link effect, so this listener is attached before the first frame.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { ClientMessage, EngineAdapter, SeatId } from "@/lib/play/protocol";
import type { Session } from "@/lib/play/session";
import { canSay, CHAT_MAX, charCount, cleanText, initialSocial, PING_GAP_MS, PING_MS, socialReducer, type SocialState } from "@/lib/play/social/store";
import { emptyTrack, track, type LifeTrack } from "@/lib/play/social/summary";
import type { SocialClientMessage } from "@/lib/play/social/types";

export const SOCIAL_KEY = "eregion.play.social";
/** The table's social side is on unless the player turned it off (?social=0 on the address turns it off and keeps that). */
export const SOCIAL_DEFAULT_ON = true;

interface Stored {
  on: boolean;
  hear: boolean;
}

function loadStored(): Stored {
  const fallback: Stored = { on: SOCIAL_DEFAULT_ON, hear: false };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = JSON.parse(window.localStorage.getItem(SOCIAL_KEY) ?? "null") as Partial<Stored> | null;
    const stored: Stored = { on: typeof raw?.on === "boolean" ? raw.on : fallback.on, hear: raw?.hear === true };
    const flag = new URLSearchParams(window.location.search).get("social");
    if (flag === "0" || flag === "1") {
      stored.on = flag === "1";
      window.localStorage.setItem(SOCIAL_KEY, JSON.stringify(stored));
    }
    return stored;
  } catch {
    return fallback;
  }
}

const muteKey = () => `eregion.play.muted:${typeof window === "undefined" ? "" : window.location.pathname}`;

export interface SocialHandle {
  /** The table setting: social on or off. Off, nothing of it shows and nothing is sent. */
  on: boolean;
  state: SocialState;
  you: SeatId | null;
  open: boolean;
  setOpen: (open: boolean) => void;
  muted: SeatId[];
  toggleMute: (seat: SeatId) => void;
  hearSpectators: boolean;
  setHearSpectators: (on: boolean) => void;
  /** Sends a line; returns why not when it cannot go. */
  say: (text: string) => "ok" | "empty" | "long" | "slow";
  /** Points at a card or a player, for everyone, a short while. */
  point: (target: string) => boolean;
  vote: (on: boolean) => void;
  history: LifeTrack;
  summaryOpen: boolean;
  setSummaryOpen: (open: boolean) => void;
  /** The next tap on a card or a player points at it (for touch, where there is no Alt+click). */
  pointMode: boolean;
  setPointMode: (on: boolean) => void;
  endedAt: number | null;
}

export function useSocial(adapter: React.RefObject<EngineAdapter | null>, link: unknown, session: Session): SocialHandle {
  const [stored, setStored] = useState<Stored>({ on: false, hear: false });
  useEffect(() => setStored(loadStored()), []);
  const [state, dispatch] = useReducer(socialReducer, initialSocial);
  const [open, setOpenState] = useState(false);
  const [muted, setMuted] = useState<SeatId[]>([]);
  const [history, setHistory] = useState<LifeTrack>(emptyTrack);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [pointMode, setPointMode] = useState(false);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const sentAt = useRef<number[]>([]);
  const lastPoint = useRef(0);

  // What the reducer needs at the moment a frame lands, without re-subscribing on every change.
  const live = useRef({ open, muted, seats: [] as SeatId[] });
  useEffect(() => {
    live.current.open = open;
    live.current.muted = muted;
  }, [open, muted]);

  useEffect(() => {
    try {
      const raw = JSON.parse(window.sessionStorage.getItem(muteKey()) ?? "[]") as unknown;
      if (Array.isArray(raw)) setMuted(raw.filter((v): v is string => typeof v === "string").slice(0, 16));
    } catch {
      // nothing kept
    }
  }, []);

  // The listener: attached right after the table's own (this hook is called after the link effect is declared).
  useEffect(() => {
    const current = adapter.current;
    dispatch({ type: "reset" });
    if (!current) return;
    return current.onMessage((message) => {
      // The seats are known from the first state on; a pointer before that is from nobody known and is dropped.
      if (message.t === "state") live.current.seats = message.state.seats.map((seat) => seat.id);
      dispatch({ type: "message", message, now: performance.now(), open: live.current.open, seats: live.current.seats, muted: live.current.muted });
    });
  }, [adapter, link]);

  // Pointers fade on their own.
  useEffect(() => {
    if (state.pings.length === 0) return;
    const timer = window.setTimeout(() => dispatch({ type: "expire", now: performance.now() }), PING_MS + 50);
    return () => window.clearTimeout(timer);
  }, [state.pings]);

  const send = useCallback((message: SocialClientMessage) => adapter.current?.send(message as unknown as ClientMessage), [adapter]);

  // A player who asked to hear spectators says so again on every hello (a reconnect starts the bridge afresh).
  useEffect(() => {
    if (stored.on && session.ready && session.you !== null && stored.hear) send({ t: "listen", spectators: true });
  }, [stored.on, stored.hear, session.ready, session.you, session.epoch, send]);

  // The game's story, for the summary.
  useEffect(() => {
    if (session.state) setHistory((previous) => track(previous, session.state, Date.now()));
  }, [session.state]);

  // The end: the summary opens once.
  const over = session.winners !== null;
  useEffect(() => {
    if (over) {
      setEndedAt((at) => at ?? Date.now());
      setSummaryOpen(true);
      // The summary takes the middle of the screen: the talk folds away under it, the button brings it back.
      setOpenState(false);
    }
  }, [over]);

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    if (next) dispatch({ type: "read" });
  }, []);
  useEffect(() => {
    if (open && state.unread > 0) dispatch({ type: "read" });
  }, [open, state.unread]);

  const toggleMute = useCallback((seat: SeatId) => {
    setMuted((current) => {
      const next = current.includes(seat) ? current.filter((each) => each !== seat) : [...current, seat];
      try {
        window.sessionStorage.setItem(muteKey(), JSON.stringify(next));
      } catch {
        // kept for this visit only
      }
      return next;
    });
  }, []);

  const setHearSpectators = useCallback(
    (hear: boolean) => {
      setStored((current) => {
        const next = { ...current, hear };
        try {
          window.localStorage.setItem(SOCIAL_KEY, JSON.stringify(next));
        } catch {
          // kept for this visit only
        }
        return next;
      });
      if (session.you !== null) send({ t: "listen", spectators: hear });
    },
    [send, session.you],
  );

  const say = useCallback(
    (raw: string) => {
      const text = cleanText(raw);
      if (!text) return "empty" as const;
      if (charCount(text) > CHAT_MAX) return "long" as const;
      const now = Date.now();
      if (!canSay(sentAt.current, now).ok) return "slow" as const;
      sentAt.current = [...sentAt.current.filter((at) => now - at < 10_000), now];
      dispatch({ type: "sent" });
      send({ t: "chat", text });
      return "ok" as const;
    },
    [send],
  );

  const point = useCallback(
    (target: string) => {
      if (session.you === null || !target) return false;
      const now = Date.now();
      if (now - lastPoint.current < PING_GAP_MS) return false;
      lastPoint.current = now;
      send({ t: "presence", act: { kind: "point", object: target } });
      return true;
    },
    [send, session.you],
  );

  const vote = useCallback((on: boolean) => send({ t: "rematch", on }), [send]);

  // One object for as long as nothing in it changed, so what is handed it (the top band's Talk button) can be kept.
  const hear = stored.hear;
  const on = stored.on;
  const youNow = session.you;
  return useMemo(
    () => ({ on, state, you: youNow, open, setOpen, muted, toggleMute, hearSpectators: hear, setHearSpectators, say, point, vote, history, summaryOpen, setSummaryOpen, pointMode, setPointMode, endedAt }),
    [on, state, youNow, open, setOpen, muted, toggleMute, hear, setHearSpectators, say, point, vote, history, summaryOpen, setSummaryOpen, pointMode, setPointMode, endedAt],
  );
}

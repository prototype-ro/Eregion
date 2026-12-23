"use client";

/*
 * Everything social drawn over the table: the talk, lines said while it is closed, the pointers, pointing by touch,
 * and the summary at the end. Mounted once at the end of Table.tsx; nothing here changes how the game is played.
 *
 * Pointing: Alt and click (Option on a Mac) on a card or a player's name points at it for everyone; on touch the
 * talk's Point arms the next tap. A card is found through the painted stage (hit and screenOf), a player
 * through the [data-seat] the top band and the player's corner carry.
 */

import "./social.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameObject, SeatId, TableState } from "@/lib/play/protocol";
import type { Session } from "@/lib/play/session";
import { rematchHref } from "@/lib/play/social/store";
import { W } from "@/lib/play/social/words";
import type { StageHit } from "../stage";

/** What pointing needs from a drawn table: the painted seat view and the overview both have it. */
export type PointStage = {
  hit(px: number, py: number): StageHit;
  screenOf(id: string): { x: number; y: number } | null;
};
import { Summary } from "./Summary";
import { TalkPanel } from "./Talk";
import type { SocialHandle } from "./useSocial";

const TICKER_MS = 7_000;

interface LayerProps {
  social: SocialHandle;
  session: Session;
  stage: PointStage | null;
  narrow: boolean;
  width: number;
  height: number;
  /** Where the top band ends. */
  top: number;
  exitHref: string;
  headline: string;
}

export function SocialLayer({ social, session, stage, narrow, width, height, top, exitHref, headline }: LayerProps) {
  const { state, winners, log } = session;
  const seats = useMemo(() => state?.seats.map((seat) => seat.id) ?? [], [state]);

  // Escape closes the talk (the field blurs first, then the next Escape closes).
  useEffect(() => {
    if (!social.open && !social.pointMode) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key !== "Escape" || (target && ["INPUT", "TEXTAREA"].includes(target.tagName))) return;
      social.setOpen(false);
      social.setPointMode(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [social]);

  // Alt and click points instead of playing: caught before the table sees the press. Registered once; what it needs
  // is read from a ref, so a re-render between the press and its click does not lose the click it must swallow.
  const live = useRef({ social, stage, seats });
  useEffect(() => {
    live.current = { social, stage, seats };
  });
  const armed = social.on && social.you !== null;
  useEffect(() => {
    if (!armed) return;
    let swallow = false;
    const down = (event: PointerEvent) => {
      if (!event.altKey || event.button !== 0) return;
      const { social: now, stage: drawn, seats: ids } = live.current;
      const target = targetAt(event.clientX, event.clientY, drawn, ids);
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      swallow = true;
      now.point(target);
    };
    const eat = (event: Event) => {
      if (!swallow) return;
      if (event.type === "click") swallow = false;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("mousedown", eat, true);
    window.addEventListener("pointerup", eat, true);
    window.addEventListener("mouseup", eat, true);
    window.addEventListener("click", eat, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("mousedown", eat, true);
      window.removeEventListener("pointerup", eat, true);
      window.removeEventListener("mouseup", eat, true);
      window.removeEventListener("click", eat, true);
    };
  }, [armed]);

  // All agreed: the players go to the rematch on their own, a moment after it is ready. Spectators choose.
  const rematch = social.state.rematch;
  useEffect(() => {
    if (rematch?.status !== "ready" || !rematch.room || social.you === null || !rematch.votes.includes(social.you)) return;
    const timer = window.setTimeout(() => window.location.assign(rematchHref(rematch.room!, window.location)), 1400);
    return () => window.clearTimeout(timer);
  }, [rematch, social.you]);

  if (!social.on) return null;

  return (
    <>
      {social.open && state && (
        <TalkPanel
          social={social}
          log={log}
          seats={state.seats}
          narrow={narrow}
          top={narrow ? top + 4 : top + 44}
          bottom="calc(12px + var(--life) + 46px)"
          width={Math.min(760, Math.max(420, width * 0.5))}
          onClose={() => social.setOpen(false)}
        />
      )}
      {!social.open && <Ticker social={social} state={state} stage={stage} top={top} narrow={narrow} />}
      <Pings social={social} state={state} stage={stage} width={width} height={height} />
      {social.pointMode && <PointMode social={social} stage={stage} seats={seats} top={top} />}
      {winners && state && social.summaryOpen && <Summary social={social} state={state} winners={winners} narrow={narrow} exitHref={exitHref} headline={headline} />}
      {winners && state && !social.summaryOpen && (
        <div className="absolute z-20" style={{ left: narrow ? 10 : 28, top: top + (narrow ? 2 : 8) }}>
          <button type="button" className="play-act" data-main="true" onClick={() => social.setSummaryOpen(true)}>
            {W.summary}
          </button>
        </div>
      )}
    </>
  );
}

/** A card under a pixel (the painted stage), or a player's name or corner; null when nothing there can be pointed at. */
function targetAt(x: number, y: number, stage: PointStage | null, seats: readonly SeatId[]): string | null {
  for (const element of document.elementsFromPoint(x, y)) {
    if (element.closest(".play-talk, .play-pointing-say, [role='dialog'], [role='menu']")) return null;
    const seat = element.closest("[data-seat]")?.getAttribute("data-seat");
    if (seat && seats.includes(seat)) return seat;
  }
  const root = document.querySelector(".play-table");
  const box = root?.getBoundingClientRect();
  const hit = stage?.hit(x - (box?.left ?? 0), y - (box?.top ?? 0));
  return hit && hit.kind === "object" ? hit.id : null;
}

function objectNamed(state: TableState | null, id: string): string | null {
  if (!state) return null;
  const all: GameObject[] = [...state.stack];
  for (const seat of state.seats) all.push(...seat.battlefield, ...seat.graveyard, ...seat.exile, ...seat.command, ...(seat.hand ?? []));
  const found = all.find((object) => object.id === id);
  return found ? found.name || W.aCard : null;
}

/** Lines said while the talk is closed, a few seconds each; a pointer at something not on screen says what it is. */
function Ticker({ social, state, stage, top, narrow }: { social: SocialHandle; state: TableState | null; stage: PointStage | null; top: number; narrow: boolean }) {
  const [now, setNow] = useState(() => performance.now());
  const shown = social.state.chat.filter((line) => (line.from === null || !social.muted.includes(line.from)) && now - line.seenAt < TICKER_MS).slice(-3);
  const offScreen = social.state.pings.filter((ping) => !locate(ping.target, state, stage)).slice(-2);
  const busy = shown.length > 0 || offScreen.length > 0;
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => setNow(performance.now()), 500);
    return () => window.clearInterval(timer);
  }, [busy]);
  // A new line wakes the clock.
  useEffect(() => setNow(performance.now()), [social.state.chat.length, social.state.pings.length]);
  if (!busy) return null;
  const seatName = (id: SeatId) => state?.seats.find((seat) => seat.id === id)?.name ?? "";
  return (
    <div className="play-ticker" style={{ left: narrow ? 10 : 28, top: top + (narrow ? 6 : 42) }} aria-live="polite">
      {shown.map((line) => (
        <button key={`c${line.id}`} type="button" onClick={() => social.setOpen(true)}>
          <span className="play-talk-who" style={line.from !== null && line.from === social.you ? { color: "var(--w-accent)" } : undefined}>
            {line.name}
            {line.spectator ? " (watching)" : ""}
          </span>
          {line.text}
        </button>
      ))}
      {offScreen.map((ping) => {
        const what = state?.seats.some((seat) => seat.id === ping.target) ? seatName(ping.target) : objectNamed(state, ping.target);
        return what ? (
          <button key={`p${ping.key}`} type="button" style={{ color: "var(--w-accent)" }} onClick={() => social.setOpen(true)}>
            {W.pointsAt(seatName(ping.seat), what)}
          </button>
        ) : null;
      })}
    </div>
  );
}

/** Where a pointer's target is on the screen now, or null when it is not drawn. */
function locate(target: string, state: TableState | null, stage: PointStage | null): { x: number; y: number } | null {
  if (typeof document === "undefined") return null;
  if (state?.seats.some((seat) => seat.id === target)) {
    const element = document.querySelector(`.play-table [data-seat="${CSS.escape(target)}"]`);
    if (!element) return null;
    const box = element.getBoundingClientRect();
    if (box.width === 0) return null;
    return { x: box.left + box.width / 2, y: box.bottom + 4 };
  }
  const at = stage?.screenOf(target);
  return at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : null;
}

/** The pointers, each on its card or player, following it while it moves. */
function Pings({ social, state, stage, width, height }: { social: SocialHandle; state: TableState | null; stage: PointStage | null; width: number; height: number }) {
  const pings = social.state.pings;
  const [, setFrame] = useState(0);
  useEffect(() => {
    if (pings.length === 0) return;
    let raf = 0;
    const step = () => {
      setFrame((n) => (n + 1) % 1_000_000);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [pings.length]);
  if (pings.length === 0) return null;
  const root = typeof document !== "undefined" ? document.querySelector(".play-table")?.getBoundingClientRect() : undefined;
  const seatName = (id: SeatId) => state?.seats.find((seat) => seat.id === id)?.name ?? "";
  return (
    <>
      {pings.map((ping) => {
        const at = locate(ping.target, state, stage);
        if (!at) return null;
        const x = Math.max(12, Math.min(width - 12, at.x - (root?.left ?? 0)));
        const y = Math.max(12, Math.min(height - 12, at.y - (root?.top ?? 0)));
        return (
          <div key={ping.key} className="play-ping" style={{ left: x, top: y }} aria-hidden="true">
            <span className="play-ping-ring" />
            <span className="play-ping-mark" />
            <span className="play-ping-name">{ping.seat === social.you ? W.you : seatName(ping.seat)}</span>
          </div>
        );
      })}
      <p className="sr-only" aria-live="polite">
        {pings.map((ping) => W.pointsAt(seatName(ping.seat), (state?.seats.some((seat) => seat.id === ping.target) ? seatName(ping.target) : objectNamed(state, ping.target)) ?? W.aCard)).join(". ")}
      </p>
    </>
  );
}

/** Pointing by touch: the next tap on a card or a player points at it; a tap on nothing stops. */
function PointMode({ social, stage, seats, top }: { social: SocialHandle; stage: PointStage | null; seats: readonly SeatId[]; top: number }) {
  return (
    <div
      className="play-pointing"
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest(".play-pointing-say")) return;
        event.preventDefault();
        const overlay = event.currentTarget;
        // Look through this layer at what is under the tap.
        overlay.style.pointerEvents = "none";
        const target = targetAt(event.clientX, event.clientY, stage, seats);
        overlay.style.pointerEvents = "";
        if (target) social.point(target);
        social.setPointMode(false);
      }}
    >
      <div className="play-pointing-say" style={{ top: top + 6, minHeight: "var(--hit)" }} role="status">
        <span>{W.pointing}</span>
        <button type="button" className="play-act" onClick={() => social.setPointMode(false)}>
          {W.stop}
        </button>
      </div>
    </div>
  );
}

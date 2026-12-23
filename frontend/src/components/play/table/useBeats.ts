"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { acked, block, emptyQueue, hurry, isIdle, isSettled, push, release, take, type BeatQueue } from "@/lib/play/beats";
import type { SeatId, ServerMessage, TableState } from "@/lib/play/protocol";

/** If the table never says it drew a snapshot (it was unmounted, a render was thrown away), the queue moves on after this. */
const ACK_LIMIT_MS = 400;

export interface Beats {
  /** A message from the game: it reaches the table when its turn comes (lib/play/beats.ts). */
  push: (message: ServerMessage) => void;
  /** The table drew this snapshot: the next may follow. Call from an effect on the session's state. */
  drawn: (state: TableState | null) => void;
  /** The player did something: what waits plays fast. Never delays what the player sent. */
  hurry: () => void;
  /** The view is about to move: no snapshot until free(). */
  hold: () => void;
  /** The view moved; the next snapshot waits `ms` more for it to arrive. */
  free: (ms?: number) => void;
  /** Nothing waits and the beat on show has had its time. */
  idle: boolean;
  /** The beat on show has had its time, whatever waits behind it. */
  settled: boolean;
  /** How fast the stage plays: 1, or faster while catching up. */
  rate: number;
}

/**
 * Drives the beat queue with the browser's clock. `deliver` hands a message to the table's reducer. The queue only
 * orders what the table is SHOWN; nothing the table sends passes through here.
 */
export function useBeats({ deliver, you, pace, calm }: { deliver: (message: ServerMessage) => void; you: SeatId | null; pace: number; calm: boolean }): Beats {
  const queue = useRef<BeatQueue>(emptyQueue);
  const timer = useRef<number | null>(null);
  const ackTimer = useRef<number | null>(null);
  const live = useRef({ deliver, you, pace, calm });
  live.current = { deliver, you, pace, calm };
  const [flags, setFlags] = useState({ idle: true, settled: true, rate: 1 });
  const pump = useRef<() => void>(() => undefined);

  pump.current = () => {
    const now = performance.now();
    const { deliver: hand, you: seat, pace: factor, calm: quiet } = live.current;
    const taken = take(queue.current, now, { you: seat, pace: factor, calm: quiet, instant: typeof document !== "undefined" && document.hidden });
    queue.current = taken.queue;
    for (const message of taken.out) hand(message);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = taken.wait !== null ? window.setTimeout(() => pump.current(), Math.max(0, Math.ceil(taken.wait))) : null;
    if (taken.queue.awaiting && taken.out.some((message) => message.t === "state")) {
      if (ackTimer.current !== null) window.clearTimeout(ackTimer.current);
      ackTimer.current = window.setTimeout(() => {
        queue.current = acked(queue.current, null);
        pump.current();
      }, ACK_LIMIT_MS);
    }
    const next = { idle: isIdle(taken.queue, now), settled: isSettled(taken.queue, now), rate: taken.queue.rate };
    setFlags((current) => (current.idle === next.idle && current.settled === next.settled && current.rate === next.rate ? current : next));
  };

  useEffect(() => {
    // A tab that comes back plays what waited at once (take() holds nothing while it is hidden).
    const wake = () => pump.current();
    document.addEventListener("visibilitychange", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      if (timer.current !== null) window.clearTimeout(timer.current);
      if (ackTimer.current !== null) window.clearTimeout(ackTimer.current);
    };
  }, []);

  const pushMessage = useCallback((message: ServerMessage) => {
    const result = push(queue.current, message, performance.now());
    queue.current = result.queue;
    for (const now of result.out) live.current.deliver(now);
    pump.current();
  }, []);
  const drawn = useCallback((state: TableState | null) => {
    const next = acked(queue.current, state);
    if (next === queue.current) return;
    queue.current = next;
    if (ackTimer.current !== null) window.clearTimeout(ackTimer.current);
    ackTimer.current = null;
    pump.current();
  }, []);
  const hurryNow = useCallback(() => {
    const next = hurry(queue.current, performance.now());
    if (next === queue.current) return;
    queue.current = next;
    pump.current();
  }, []);
  const hold = useCallback(() => {
    queue.current = block(queue.current);
  }, []);
  const free = useCallback((ms = 0) => {
    const next = release(queue.current, performance.now(), ms);
    if (next === queue.current) return;
    queue.current = next;
    pump.current();
  }, []);

  return useMemo(() => ({ push: pushMessage, drawn, hurry: hurryNow, hold, free, idle: flags.idle, settled: flags.settled, rate: flags.rate }), [pushMessage, drawn, hurryNow, hold, free, flags]);
}

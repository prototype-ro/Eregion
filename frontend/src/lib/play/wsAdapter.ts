/*
 * The adapter for an engine reached over a WebSocket (the XMage bridge): protocol messages as JSON text frames, one
 * message per frame, both ways. It reconnects on its own, except where the bridge closed the link on purpose; the bridge
 * then sends hello, state and the open prompt again, as the protocol says. Nothing here knows which engine is on the other end.
 */

import type { ClientMessage, EngineAdapter, LinkStatus, ServerMessage } from "./protocol.ts";

const RETRY_MS = [500, 1000, 2000, 4000, 8000];

/** Whether a parsed frame is a message the table can take: one that would break the drawing is dropped. */
export function usable(message: unknown): message is ServerMessage {
  if (!message || typeof message !== "object") return false;
  const m = message as { t?: unknown; state?: { seats?: unknown; stack?: unknown; combat?: unknown } | null; prompt?: unknown };
  if (typeof m.t !== "string") return false;
  if (m.t === "state") return !!m.state && typeof m.state === "object" && Array.isArray(m.state.seats) && Array.isArray(m.state.stack) && Array.isArray(m.state.combat);
  if (m.t === "prompt") return m.prompt === null || (typeof m.prompt === "object" && typeof (m.prompt as { id?: unknown }).id === "string" && typeof (m.prompt as { kind?: unknown }).kind === "string");
  return true;
}

/**
 * Close codes the bridge means ("Limits, liveness and lost games" in docs/play/protocol.md): opening the link again
 * would only be closed again. The ticket was refused (4401), the seat is not this player's (4403), a spectator's game
 * is not there (4404), the connection flooded (4428), too many watch (4429), the player is in too many games (4430),
 * too many refused connections from this address (4431), the room failed or its game is lost (4500), the bridge is
 * full (4503).
 */
export const FINAL_CLOSE_CODES: readonly number[] = [4401, 4403, 4404, 4428, 4429, 4430, 4431, 4500, 4503];
/** The seat was opened in another tab or on another device, which took the link. */
export const ELSEWHERE_CLOSE_CODE = 4409;
/** The bridge heard nothing for too long (a sleeping tab): the link is simply opened again. */
export const BEAT_MISSED_CLOSE_CODE = 4408;

/** How often the table says it is there. The protocol asks for every 15 to 20 s. */
export const BEAT_MS = 17_000;
/** Beats sent and nothing at all heard for this long: the link is dead, whatever the socket says. Three beats. */
export const BEAT_SILENCE_MS = 3 * BEAT_MS + 2_000;

/** Whether a link that has sent beats and last heard anything at `heardAt` is to be given up and opened again. */
export function beatSilent(heardAt: number, now: number, limit = BEAT_SILENCE_MS): boolean {
  return now - heardAt > limit;
}

export interface LinkFailure {
  /** What failed: fetching the address (the ticket), or the socket. */
  cause: "ticket" | "socket";
  /** This socket had opened before it closed. */
  opened: boolean;
  /** It is the connection connect() is still waiting on. */
  first: boolean;
  /** The socket's close code, when it closed. */
  code?: number;
}

/**
 * What the adapter does after a failure:
 * - "reject": the first connection never opened; connect() fails with the reason;
 * - "stop": the bridge closed the link on purpose (FINAL_CLOSE_CODES); opening it again would only be closed again;
 * - "elsewhere": another tab took the seat. Reconnecting would take it back and the two would fight for ever, so the
 *   adapter waits for the player ("Use here");
 * - "retry": anything else, a ticket that could not be fetched included: wait, then try again. A link the bridge
 *   closed for silence (4408, `beat_missed`) or because the browser read too slowly (1013) is among these.
 */
export function afterFailure(failure: LinkFailure): "reject" | "stop" | "elsewhere" | "retry" {
  if (failure.cause === "socket" && failure.opened) {
    if (failure.code === ELSEWHERE_CLOSE_CODE) return "elsewhere";
    if (failure.code !== undefined && FINAL_CLOSE_CODES.includes(failure.code)) return "stop";
    return "retry";
  }
  return failure.first ? "reject" : "retry";
}

/** How long to wait before the reconnect after `attempt` failed ones. */
export function retryDelay(attempt: number): number {
  return RETRY_MS[Math.max(0, Math.min(attempt, RETRY_MS.length - 1))];
}

/**
 * `url` may be a function: it is called for every connection, the first and each reconnect, so an address that
 * carries a short-lived ticket is always fresh. When it throws on the first connection, connect() rejects with that
 * error; on a reconnect the adapter waits and tries again, as for a lost socket. A wait is cut short when the browser
 * comes back online or the tab is shown again.
 */
export function createSocketAdapter(url: string | (() => Promise<string>)): EngineAdapter {
  const listeners = new Set<(message: ServerMessage) => void>();
  const statusListeners = new Set<(status: LinkStatus) => void>();
  let socket: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const status = (value: LinkStatus) => statusListeners.forEach((listener) => listener(value));

  // The heartbeat: `beat` while the link is open, also in a hidden tab as far as the browser lets timers run. The
  // bridge answers each one; a link that stays silent through three of them is closed here and opened again.
  let beat: ReturnType<typeof setInterval> | null = null;
  let heardAt = 0;
  const stopBeat = () => {
    if (beat !== null) clearInterval(beat);
    beat = null;
  };
  const startBeat = (current: WebSocket) => {
    stopBeat();
    heardAt = Date.now();
    beat = setInterval(() => {
      if (socket !== current || current.readyState !== WebSocket.OPEN) return;
      if (beatSilent(heardAt, Date.now())) {
        // Closing it here raises onclose with the browser's own code, which is a retry.
        current.close();
        return;
      }
      current.send(JSON.stringify({ t: "beat" } satisfies ClientMessage));
    }, BEAT_MS);
  };

  const again = () => {
    status("connecting");
    timer = setTimeout(() => {
      timer = null;
      void open();
    }, retryDelay(attempt));
    attempt += 1;
  };
  /** The network or the tab came back while a reconnect was waiting: try now. */
  const wake = () => {
    if (closed || timer === null) return;
    if (typeof document !== "undefined" && document.hidden) return;
    clearTimeout(timer);
    timer = null;
    void open();
  };
  const watching = typeof window !== "undefined" && typeof document !== "undefined";
  if (watching) {
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
  }

  async function open(onFirst?: { resolve: () => void; reject: (error: Error) => void }): Promise<void> {
    status("connecting");
    let opened = false;
    const failed = (cause: "ticket" | "socket", error?: unknown, code?: number) => {
      const next = afterFailure({ cause, opened, first: !!onFirst, code });
      if (next === "reject") {
        status("closed");
        onFirst?.reject(error instanceof Error ? error : new Error("The game server cannot be reached."));
      } else if (next === "retry") again();
      else status(next === "elsewhere" ? "elsewhere" : "closed");
    };
    let address: string;
    try {
      address = typeof url === "string" ? url : await url();
    } catch (error) {
      if (!closed) failed("ticket", error);
      return;
    }
    if (closed) return;
    let current: WebSocket;
    try {
      current = new WebSocket(address);
    } catch {
      // An address the browser refuses (a wrong scheme) throws here instead of closing.
      failed("socket");
      return;
    }
    socket = current;
    current.onopen = () => {
      opened = true;
      attempt = 0;
      status("open");
      startBeat(current);
      onFirst?.resolve();
      // From here on this is a link that was open: what follows is a reconnect, never a failed first connection.
      onFirst = undefined;
    };
    current.onmessage = (event) => {
      heardAt = Date.now();
      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      // The bridge's answer to a beat is the adapter's own business: the table has nothing to show for it.
      if (usable(message) && message.t !== "beat") listeners.forEach((listener) => listener(message));
    };
    current.onclose = (event) => {
      if (closed || socket !== current) return;
      stopBeat();
      failed("socket", undefined, event?.code);
    };
  }

  return {
    connect() {
      return new Promise<void>((resolve, reject) => void open({ resolve, reject }));
    },
    onMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    send(message: ClientMessage) {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
    retry() {
      if (closed) return;
      if (timer) clearTimeout(timer);
      timer = null;
      attempt = 0;
      // The socket given up is forgotten first, so its late close is not taken for this new link's.
      const old = socket;
      socket = null;
      stopBeat();
      old?.close();
      void open();
    },
    close() {
      closed = true;
      stopBeat();
      if (timer) clearTimeout(timer);
      if (watching) {
        window.removeEventListener("online", wake);
        document.removeEventListener("visibilitychange", wake);
      }
      socket?.close();
      status("closed");
    },
  };
}

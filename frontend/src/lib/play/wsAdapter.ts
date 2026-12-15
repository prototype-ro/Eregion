/*
 * The adapter for an engine reached over a WebSocket (the XMage bridge): protocol messages as JSON text frames, one
 * message per frame, both ways. It reconnects on its own; the bridge then sends hello, state and the open prompt again,
 * as the protocol says. Nothing here knows which engine is on the other end.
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
 * `url` may be a function: it is called for every connection, the first and each reconnect, so an address that
 * carries a short-lived ticket is always fresh. When it throws on the first connection, connect() rejects with that
 * error; on a reconnect the adapter gives up and reports the link closed.
 */
export function createSocketAdapter(url: string | (() => Promise<string>)): EngineAdapter {
  const listeners = new Set<(message: ServerMessage) => void>();
  const statusListeners = new Set<(status: LinkStatus) => void>();
  let socket: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const status = (value: LinkStatus) => statusListeners.forEach((listener) => listener(value));

  async function open(onFirst?: { resolve: () => void; reject: (error: Error) => void }): Promise<void> {
    status("connecting");
    let address: string;
    try {
      address = typeof url === "string" ? url : await url();
    } catch (error) {
      status("closed");
      onFirst?.reject(error instanceof Error ? error : new Error("The game server cannot be reached."));
      return;
    }
    if (closed) return;
    let opened = false;
    const lost = () => {
      if (!opened && onFirst) {
        status("closed");
        onFirst.reject(new Error("The game server cannot be reached."));
        return;
      }
      status("connecting");
      timer = setTimeout(() => void open(), RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]);
      attempt += 1;
    };
    let current: WebSocket;
    try {
      current = new WebSocket(address);
    } catch {
      // An address the browser refuses (a wrong scheme) throws here instead of closing.
      lost();
      return;
    }
    socket = current;
    current.onopen = () => {
      opened = true;
      attempt = 0;
      status("open");
      onFirst?.resolve();
    };
    current.onmessage = (event) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      if (usable(message)) listeners.forEach((listener) => listener(message));
    };
    current.onclose = () => {
      if (closed || socket !== current) return;
      lost();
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
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      socket?.close();
      status("closed");
    },
  };
}

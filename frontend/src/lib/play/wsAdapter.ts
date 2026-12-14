/*
 * The adapter for an engine reached over a WebSocket (the XMage bridge): protocol messages as JSON text frames, one
 * message per frame, both ways. It reconnects on its own; the bridge then sends hello, state and the open prompt again,
 * as the protocol says. Nothing here knows which engine is on the other end.
 */

import type { ClientMessage, EngineAdapter, LinkStatus, ServerMessage } from "./protocol.ts";

const RETRY_MS = [500, 1000, 2000, 4000, 8000];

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
    const current = new WebSocket(address);
    socket = current;
    let opened = false;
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
      if (message && typeof message === "object" && typeof message.t === "string") listeners.forEach((listener) => listener(message));
    };
    current.onclose = () => {
      if (closed || socket !== current) return;
      if (!opened && onFirst) {
        status("closed");
        onFirst.reject(new Error("The game server cannot be reached."));
        return;
      }
      status("connecting");
      timer = setTimeout(() => void open(), RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]);
      attempt += 1;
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

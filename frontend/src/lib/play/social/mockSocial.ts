/*
 * The practice table's side of the social channel: the mock engine knows nothing of it, so this wraps the mock adapter
 * and answers the way the bridge does (docs/play/protocol.md, "Social channel"). Lines and pointers come back stamped
 * with the local seat; after the game the other seats agree to a rematch on their own, a moment later. A spectator
 * list is empty: nobody watches a practice table.
 */

import type { ClientMessage, EngineAdapter, SeatId, ServerMessage } from "../protocol.ts";
import { canSay, CHAT_MAX, charCount, cleanText } from "./store.ts";

export interface MockSocialOptions {
  /** For tests: how to wait. */
  schedule?: (run: () => void, ms: number) => unknown;
  now?: () => number;
  /** The rematch's room code. */
  room?: () => string;
}

export function withMockSocial(inner: EngineAdapter, options: MockSocialOptions = {}): EngineAdapter {
  const schedule = options.schedule ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const now = options.now ?? (() => Date.now());
  const room = options.room ?? (() => `practice-${Math.random().toString(36).slice(2, 8)}`);
  const listeners = new Set<(message: ServerMessage) => void>();
  let you: SeatId | null = null;
  let seats: { id: SeatId; name: string }[] = [];
  let over = false;
  let chatId = 0;
  const sentAt: number[] = [];
  let votes: SeatId[] = [];
  let rematchDone = false;

  const deliver = (message: unknown) => listeners.forEach((listener) => listener(message as ServerMessage));
  const nameOf = (seat: SeatId) => seats.find((each) => each.id === seat)?.name ?? "You";

  inner.onMessage((message) => {
    if (message.t === "hello") {
      you = message.you;
      deliver(message);
      deliver({ t: "spectators", names: [] });
      return;
    }
    if (message.t === "state") seats = message.state.seats.map((seat) => ({ id: seat.id, name: seat.name }));
    if (message.t === "over") over = true;
    deliver(message);
  });

  const rematchFrame = (status: string, extra: Record<string, unknown> = {}) => ({ t: "rematch", status, votes, needed: seats.map((seat) => seat.id), ...extra });

  function social(message: { t: string; [key: string]: unknown }): boolean {
    if (message.t === "chat") {
      const text = cleanText(String(message.text ?? ""));
      const at = now();
      if (!text) deliver({ t: "chatRefused", reason: "empty" });
      else if (charCount(text) > CHAT_MAX) deliver({ t: "chatRefused", reason: "long" });
      else {
        const may = canSay(sentAt, at);
        if (!may.ok) deliver({ t: "chatRefused", reason: "slow", waitMs: may.waitMs });
        else {
          sentAt.push(at);
          deliver({ t: "chat", id: ++chatId, from: you, name: you ? nameOf(you) : "You", text, at });
        }
      }
      return true;
    }
    if (message.t === "listen") return true;
    if (message.t === "presence") {
      const act = message.act as { kind?: unknown; object?: unknown } | undefined;
      if (you && act && act.kind === "point" && typeof act.object === "string") deliver({ t: "presence", seat: you, act: { kind: "point", object: act.object }, at: now() });
      return true;
    }
    if (message.t === "rematch") {
      if (!over || !you || rematchDone) return true;
      votes = message.on === false ? votes.filter((seat) => seat !== you) : [...new Set([...votes, you])];
      deliver(rematchFrame(votes.length ? "open" : "idle"));
      if (message.on !== false) {
        // The others agree, one after another, then the new table is ready.
        schedule(() => {
          if (!votes.includes(you!)) return;
          votes = seats.map((seat) => seat.id);
          rematchDone = true;
          deliver(rematchFrame("starting"));
          schedule(() => deliver(rematchFrame("ready", { room: room() })), 700);
        }, 1200);
      }
      return true;
    }
    return false;
  }

  return {
    connect: () => inner.connect(),
    onMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onStatus: inner.onStatus?.bind(inner),
    send(message: ClientMessage) {
      if (social(message as unknown as { t: string })) return;
      inner.send(message);
    },
    close: () => inner.close(),
  };
}

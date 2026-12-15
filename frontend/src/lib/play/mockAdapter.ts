/*
 * The mock engine as an EngineAdapter. The game itself (lib/play/mockGame.ts) answers at once; this file only spreads
 * its messages over time, the way a real game arrives, so the table has something to animate between snapshots.
 * Swapping it for a real engine is a change of adapter (lib/play/connect.ts), nothing else.
 */

import { MockGame, type MockOptions } from "./mockGame.ts";
import type { ClientMessage, EngineAdapter, LinkStatus, ServerMessage } from "./protocol.ts";

export interface MockAdapterOptions extends MockOptions {
  /** Milliseconds between one snapshot and the next message. 0 delivers everything at once. */
  pace?: number;
  /** For tests: how to wait. Defaults to setTimeout. */
  schedule?: (run: () => void, ms: number) => unknown;
}

export const MOCK_PACE_MS = 520;

export function createMockAdapter(options: MockAdapterOptions): EngineAdapter & { readonly game: MockGame } {
  const game = new MockGame(options);
  const pace = options.pace ?? MOCK_PACE_MS;
  const schedule = options.schedule ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const listeners = new Set<(message: ServerMessage) => void>();
  const statusListeners = new Set<(status: LinkStatus) => void>();
  const queue: ServerMessage[] = [];
  let pumping = false;
  let closed = false;
  let seenState = false;

  const deliver = (message: ServerMessage) => listeners.forEach((listener) => listener(message));

  function pump(): void {
    if (closed) return;
    pumping = true;
    while (queue.length > 0) {
      const message = queue.shift()!;
      deliver(message);
      // A pause after each snapshot but the first, so one change is seen before the next lands.
      if (message.t === "state") {
        const wait = seenState && pace > 0 && queue.length > 0;
        seenState = true;
        if (wait) {
          schedule(pump, pace);
          return;
        }
      }
    }
    pumping = false;
    if (game.wantsAdvance) {
      // The local seat is out and the others play on: one turn at a time.
      schedule(() => {
        if (closed) return;
        enqueue(game.advance());
      }, pace);
    }
  }

  function enqueue(messages: ServerMessage[]): void {
    queue.push(...messages);
    if (!pumping) pump();
  }

  return {
    game,
    async connect() {
      statusListeners.forEach((listener) => listener("open"));
      // Listeners are attached before connect() in the table, but let the caller's own turn finish first.
      schedule(() => enqueue(game.start()), 0);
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
      if (closed) return;
      enqueue(game.receive(message));
    },
    close() {
      closed = true;
      queue.length = 0;
      statusListeners.forEach((listener) => listener("closed"));
    },
  };
}

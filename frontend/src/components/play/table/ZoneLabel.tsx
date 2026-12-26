"use client";

import { memo, useSyncExternalStore } from "react";
import { countRender } from "@/lib/play/devCount";
import type { SeatId, TableState } from "@/lib/play/protocol";
import { pileText, samePile, type PileAt } from "@/lib/play/zonePiles";

/**
 * The pile under the pointer, kept outside React's state like the card under the pointer: the pointer tells this
 * store, and only the label below renders for it. The table itself never renders for a pile.
 */
export interface PileStore {
  get: () => PileAt | null;
  set: (pile: PileAt | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createPileStore(): PileStore {
  let now: PileAt | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => now,
    set: (pile) => {
      if (samePile(now, pile)) return;
      now = pile;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const NO_PILE = () => null;
/** Nearer than this to a side of the table, the name is set against that side instead of centred on the pile. */
const EDGE = 96;

/**
 * The floating name of the pile under the pointer, just above the pile: "Graveyard · 7", "Maren's exile · 2",
 * "Library · 63", "Commander". Plain spaced capitals, nothing around them; it takes no clicks.
 */
export const ZoneLabel = memo(function ZoneLabel({ store, state, you, off, width }: { store: PileStore; state: TableState | null; you: SeatId | null; off: boolean; width: number }) {
  countRender("ZoneLabel");
  const pile = useSyncExternalStore(store.subscribe, store.get, NO_PILE);
  const text = pile && state && !off ? pileText(state, you, pile) : null;
  if (!pile || !text) return null;
  const side = pile.x > width - EDGE ? "end" : pile.x < EDGE ? "start" : "middle";
  const place = side === "end" ? { right: 10 } : side === "start" ? { left: 10 } : { left: pile.x };
  return (
    <span key={`${pile.seat}:${pile.kind}`} className="play-pile-name play-caps" data-side={side} role="status" style={{ ...place, top: pile.y }}>
      {text}
    </span>
  );
});

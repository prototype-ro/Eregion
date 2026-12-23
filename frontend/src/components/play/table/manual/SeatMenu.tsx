"use client";

/*
 * A player's menu by hand: life, counters, the library actions, tokens, dice. It opens from a right click on a
 * player's name (or a long press where the browser gives one), from the keyboard (Shift+F10 or the menu key on a
 * player, or on nothing in particular for the player's own), and from the "By hand" control in the player's corner.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { MenuEntry } from "@/lib/play/cardMenu";
import { MANUAL_COPY, seatManualEntries, type ManualPanel } from "@/lib/play/manual";
import type { ManualAction, ObjectId, SeatId, TableState } from "@/lib/play/protocol";
import { CardMenu } from "../CardMenu";
import { ManualPanelView } from "./Panels";

export interface SeatMenuAt {
  seat: SeatId;
  x: number;
  y: number;
  panel?: { panel: ManualPanel; label: string } | null;
}

/** The player whose things an element on the table speaks for: the nearest `data-seat` around it, or null. */
export function seatOfElement(element: Element | null, root: Element | null): SeatId | null {
  const holder = element?.closest?.("[data-seat]");
  if (!holder || (root && !root.contains(holder)) || holder.closest("[role='menu']")) return null;
  return holder.getAttribute("data-seat");
}

export function useSeatMenu({ state, you, hovered, root, proven }: { state: TableState | null; you: SeatId | null; /** The card under the pointer, asked when the key is pressed. */ hovered: () => ObjectId | null; root: React.RefObject<HTMLElement | null>; proven: boolean }) {
  const [at, setAt] = useState<SeatMenuAt | null>(null);
  const hoveredNow = useRef(hovered);
  hoveredNow.current = hovered;

  /** Whether a player's menu has anything for this seat. */
  const offers = useCallback((seat: SeatId) => {
    const found = state?.seats.find((one) => one.id === seat);
    return !!found && !!state && seatManualEntries(found, state, you, proven).length > 0;
  }, [state, you, proven]);

  const open = useCallback((seat: SeatId, x: number, y: number) => {
    if (offers(seat)) setAt({ seat, x, y });
  }, [offers]);

  // A right click on a player's name, life or corner.
  const onContextMenu = useCallback(
    (event: React.MouseEvent) => {
      const seat = seatOfElement(event.target as Element, root.current);
      if (!seat || !offers(seat)) return;
      event.preventDefault();
      setAt({ seat, x: event.clientX, y: event.clientY });
    },
    [offers, root],
  );

  // From the keyboard: Shift+F10 or the menu key. Over a card the card's menu opens (Table.tsx); on a player's name, that
  // player's; anywhere else, the player's own.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) return;
      if (hoveredNow.current() || at) return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (root.current?.querySelector("[role='menu'], [role='dialog']")) return;
      const focused = document.activeElement;
      const seat = seatOfElement(focused, root.current) ?? you;
      if (!seat || !offers(seat)) return;
      event.preventDefault();
      const box = focused && focused !== document.body ? focused.getBoundingClientRect() : null;
      setAt({ seat, x: box ? box.left : 24, y: box ? box.bottom + 4 : window.innerHeight - 320 });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [at, root, you, offers]);

  // A seat that left the game, or a menu that has nothing left, closes.
  useEffect(() => {
    if (at && !offers(at.seat)) setAt(null);
  }, [at, offers]);

  const close = useCallback(() => setAt(null), []);
  return { at, open, close, onContextMenu, offers, setAt };
}

export function SeatMenu({ at, state, you, proven, send, onClose, onSeat }: { at: SeatMenuAt; state: TableState; you: SeatId | null; proven: boolean; send: (action: ManualAction) => void; onClose: () => void; onSeat: (seat: SeatId) => void }) {
  const seat = state.seats.find((one) => one.id === at.seat);
  if (!seat) return null;
  const entries: MenuEntry[] = seatManualEntries(seat, state, you, proven);
  return (
    <CardMenu
      key={`${at.seat}:${at.panel?.panel ?? ""}`}
      title={seat.id === you ? `${seat.name} · ${MANUAL_COPY.byHand}` : seat.name}
      entries={entries}
      x={at.x}
      y={at.y}
      startPanel={at.panel ?? null}
      onClose={onClose}
      onRun={(entry) => {
        if (entry.run.do === "manual") send(entry.run.action);
        else if (entry.run.do === "seat") onSeat(entry.run.seat);
      }}
      renderPanel={(panel, close) => <ManualPanelView panel={panel} seat={seat} state={state} you={you} send={send} close={close} />}
    />
  );
}

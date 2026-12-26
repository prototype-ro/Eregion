/*
 * Mouse and touch on the table's draw surface: hover, tap, long press to inspect, drag to look around, pinch and
 * wheel to zoom. Both drawings of the table (the old one and the painted battlefield) are driven through this, so a
 * tap means the same thing on either.
 */

import type { ObjectId } from "@/lib/play/protocol";
import { samePile, type PileAt } from "@/lib/play/zonePiles";
import type { StageHit } from "./stage";

export interface CanvasHandlers {
  /** The card under a mouse pointer, or null. */
  onHover: (id: ObjectId | null) => void;
  onTap: (hit: StageHit, touch: boolean) => void;
  /** A long press on a card, when there is no card menu. */
  onInspect: (id: ObjectId) => void;
  /** A right click or a long press on a card: its menu, at that point of the window. */
  onMenu?: (id: ObjectId, clientX: number, clientY: number) => void;
  /**
   * The pile under the pointer (graveyard, exile, command zone, library) and where its name goes, or null. With a
   * mouse: while it is over the pile. With a finger: from the press until a little after it lifts.
   */
  onPile?: (pile: PileAt | null) => void;
  /** Whether tapping this does something, for the cursor. */
  isActive: (hit: StageHit) => boolean;
  /** Whether a drag that starts on this card carries the card (to play it) instead of looking around. */
  carries?: (id: ObjectId) => boolean;
  /** A card being carried: where the pointer is, and where it was let go (`drop`) or that it was not (`cancel`). */
  onCarry?: (id: ObjectId, phase: "move" | "drop" | "cancel", clientX: number, clientY: number) => void;
}

/** What a drawing of the table must answer for the pointer. */
export interface PointerStage {
  hit(px: number, py: number): StageHit;
  /** The pile under a pixel, for its floating name (lib/play/zonePiles.ts). */
  pileAt?(px: number, py: number): PileAt | null;
  drag(dx: number, dy: number): void;
  zoom(factor: number): void;
  resetView(): void;
}

const LONG_PRESS_MS = 420;
const SLOP = 10;
/** A pile's name stays this long after the finger that asked for it lifts. */
const PILE_LINGER_MS = 1800;

/** Listens on the surface. Returns the function that stops listening. */
export function wirePointer(element: HTMLElement, stage: () => PointerStage | null, handlers: () => CanvasHandlers): () => void {
  let down: { x: number; y: number; lastX: number; lastY: number; id: number; held: boolean; timer: ReturnType<typeof setTimeout> | null; card?: ObjectId; carrying?: boolean } | null = null;
  let hovered: string | null = null;
  let queued = false;
  let last: PointerEvent | null = null;

  const at = (event: PointerEvent): StageHit => {
    const rect = element.getBoundingClientRect();
    return stage()?.hit(event.clientX - rect.left, event.clientY - rect.top) ?? ({ kind: "none" } as StageHit);
  };
  const hover = (id: string | null) => {
    if (id === hovered) return;
    hovered = id;
    handlers().onHover(id);
  };
  // The pile under the pointer: told only when it changes, so resting on a pile says nothing more.
  let pile: PileAt | null = null;
  let pileTimer: ReturnType<typeof setTimeout> | null = null;
  const overPile = (next: PileAt | null) => {
    if (pileTimer) clearTimeout(pileTimer);
    pileTimer = null;
    if (samePile(pile, next)) return;
    pile = next;
    handlers().onPile?.(next);
  };
  const pileUnder = (event: PointerEvent): PileAt | null => {
    const rect = element.getBoundingClientRect();
    return stage()?.pileAt?.(event.clientX - rect.left, event.clientY - rect.top) ?? null;
  };
  // Fingers on the surface, for a pinch.
  const touches = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  const move = (event: PointerEvent) => {
    if (touches.has(event.pointerId)) {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        const spread = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && spread > 0) stage()?.zoom(pinch / spread);
        pinch = spread;
        if (down) {
          if (down.timer) clearTimeout(down.timer);
          down.held = true;
        }
        return;
      }
    }
    if (down && down.card && event.pointerId === down.id && (down.carrying || (!down.held && Math.hypot(event.clientX - down.x, event.clientY - down.y) > SLOP))) {
      // A card carried out of the hand: it follows the pointer, and the view stays still.
      if (down.timer) clearTimeout(down.timer);
      down.carrying = true;
      down.held = true;
      handlers().onCarry?.(down.card, "move", event.clientX, event.clientY);
      return;
    }
    if (down && (down.held || Math.hypot(event.clientX - down.x, event.clientY - down.y) > SLOP)) {
      if (down.timer) clearTimeout(down.timer);
      // A drag looks around: it turns the view of a seat's table a little, or slides over the overview.
      if (down.held && event.pointerId === down.id) stage()?.drag(event.clientX - down.lastX, event.clientY - down.lastY);
      down.held = true;
      down.lastX = event.clientX;
      down.lastY = event.clientY;
    }
    if (event.pointerType !== "mouse") return;
    last = event;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!last) return;
      const hit = at(last);
      hover(hit.kind === "object" ? hit.id : null);
      overPile(pileUnder(last));
      element.style.cursor = handlers().isActive(hit) ? "pointer" : "default";
    });
  };
  const press = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const start = { x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, id: event.pointerId, held: false, timer: null as ReturnType<typeof setTimeout> | null };
    if (event.pointerType !== "mouse") {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      pinch = 0;
      if (touches.size > 1) {
        if (down?.timer) clearTimeout(down.timer);
        if (down) down.held = true;
        return;
      }
    }
    element.setPointerCapture?.(event.pointerId);
    down = start;
    const under = at(event);
    if (under.kind === "object" && handlers().carries?.(under.id)) (start as { card?: ObjectId }).card = under.id;
    if (event.pointerType !== "mouse") {
      // A finger has no hover: pressing a pile names it, and the name outlasts the press a little.
      overPile(pileUnder(event));
      const hit = at(event);
      if (hit.kind === "object") {
        start.timer = setTimeout(() => {
          start.held = true;
          const now = handlers();
          if (now.onMenu) now.onMenu(hit.id, start.lastX, start.lastY);
          else now.onInspect(hit.id);
        }, LONG_PRESS_MS);
      }
    }
  };
  const release = (event: PointerEvent) => {
    touches.delete(event.pointerId);
    pinch = 0;
    const start = down;
    down = null;
    if (event.pointerType !== "mouse" && pile) {
      if (pileTimer) clearTimeout(pileTimer);
      pileTimer = setTimeout(() => overPile(null), PILE_LINGER_MS);
    }
    if (!start || start.id !== event.pointerId) return;
    if (start.timer) clearTimeout(start.timer);
    if (start.card && start.carrying) return handlers().onCarry?.(start.card, "drop", event.clientX, event.clientY);
    if (start.held) return;
    handlers().onTap(at(event), event.pointerType !== "mouse");
  };
  const cancel = () => {
    if (down?.timer) clearTimeout(down.timer);
    if (down?.card && down.carrying) handlers().onCarry?.(down.card, "cancel", down.lastX, down.lastY);
    down = null;
    touches.clear();
    pinch = 0;
    overPile(null);
  };
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    stage()?.zoom(Math.exp(Math.max(-60, Math.min(60, event.deltaY)) * 0.0022));
  };
  const again = () => stage()?.resetView();
  const leave = (event: PointerEvent) => {
    last = null;
    hover(null);
    // A finger lifting leaves the surface too: the name it asked for stays its little while (release).
    if (event.pointerType === "mouse") overPile(null);
  };
  // The browser's own menu never opens on the table. A right click on a card opens the card's menu; Ctrl and a click
  // on a Mac also arrive here, and that is a cast that holds priority, so it is left to the tap.
  const menu = (event: MouseEvent) => {
    event.preventDefault();
    if (event.ctrlKey) return;
    // A long press on a touch screen raises this too; the press timer has opened the menu already.
    if (down?.held || touches.size > 0) return;
    const hit = at(event as PointerEvent);
    const open = handlers().onMenu;
    if (hit.kind === "object" && open) open(hit.id, event.clientX, event.clientY);
  };

  element.addEventListener("pointermove", move);
  element.addEventListener("pointerdown", press);
  element.addEventListener("pointerup", release);
  element.addEventListener("pointercancel", cancel);
  element.addEventListener("pointerleave", leave);
  element.addEventListener("contextmenu", menu);
  element.addEventListener("wheel", wheel, { passive: false });
  element.addEventListener("dblclick", again);
  return () => {
    cancel();
    hover(null);
    element.removeEventListener("pointermove", move);
    element.removeEventListener("pointerdown", press);
    element.removeEventListener("pointerup", release);
    element.removeEventListener("pointercancel", cancel);
    element.removeEventListener("pointerleave", leave);
    element.removeEventListener("contextmenu", menu);
    element.removeEventListener("wheel", wheel);
    element.removeEventListener("dblclick", again);
  };
}

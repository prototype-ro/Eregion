"use client";

import { useEffect, useRef } from "react";
import type { FxEvents } from "@/lib/play/fx";
import { viewOf, worldOf, type ViewKey, type World } from "@/lib/play/worlds";
import { PaintedStage, type CardLook, type PaintedScene } from "./painted";
import { wirePointer, type CanvasHandlers } from "./pointer";

/**
 * The draw surface of the painted battlefield: one seat's table. A world or a view is a different painting with a
 * different camera, so changing either builds the stage again; everything else reaches the stage as a new scene.
 */
export default function PaintedCanvas({ scene, world, worldOverride, view, handlers, events, look, onFail, onStage }: { scene: PaintedScene | null; world: string; /** Development only (/dev/world-lab): a world that is not in WORLDS, drawn in place of the chosen one. A new object builds the stage again. */ worldOverride?: World; view: ViewKey; handlers: CanvasHandlers; events?: FxEvents; look?: CardLook; /** The stage could not start (no WebGL): the table says so instead. */ onFail?: (error: unknown) => void; /** The stage, once made and when it goes: for what the table writes beside a card. */ onStage?: (stage: PaintedStage | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<PaintedStage | null>(null);
  const live = useRef(handlers);
  live.current = handlers;
  const latest = useRef(scene);
  latest.current = scene;
  const hooks = useRef(events);
  hooks.current = events;
  const looks = useRef(look);
  looks.current = look;
  const failed = useRef(onFail);
  failed.current = onFail;
  const told = useRef(onStage);
  told.current = onStage;

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    const chosen = worldOverride ?? worldOf(world);
    // Arrows at a player end at that player's name: under it in the top band, above the player's own corner.
    const seatPoint = (seat: string) => {
      const plate = box.parentElement?.querySelector<HTMLElement>(`[data-seat="${CSS.escape(seat)}"]`);
      if (!plate) return null;
      const own = box.getBoundingClientRect();
      const at = plate.getBoundingClientRect();
      if (at.width === 0) return null;
      return at.top < own.top + own.height / 2 ? { x: at.left + at.width / 2 - own.left, y: at.bottom + 2 - own.top } : { x: at.left + Math.min(at.width / 2, 36) - own.left, y: at.top - 6 - own.top };
    };
    let made: PaintedStage;
    try {
      made = new PaintedStage(box, chosen, viewOf(chosen, view), seatPoint);
    } catch (error) {
      // A browser without WebGL (hardware acceleration off, a blocked driver): nothing is drawn, the table says why.
      box.replaceChildren();
      failed.current?.(error);
      return;
    }
    stage.current = made;
    if (hooks.current) made.setEvents(hooks.current);
    if (looks.current) made.setLook(looks.current);
    if (latest.current) made.setScene(latest.current);
    const unwire = wirePointer(made.element, () => stage.current, () => live.current);
    told.current?.(made);
    // Development only: lets a browser test find where a card is drawn.
    if (process.env.NODE_ENV !== "production") {
      (window as unknown as { __playStage?: PaintedStage }).__playStage = made;
      // The overview's stage takes __playStage while it is open; this one always names the painted table.
      (window as unknown as { __paintedStage?: PaintedStage }).__paintedStage = made;
    }
    return () => {
      unwire();
      stage.current = null;
      told.current?.(null);
      made.dispose();
    };
  }, [world, view, worldOverride]);

  useEffect(() => {
    if (scene) stage.current?.setScene(scene);
  }, [scene]);

  useEffect(() => {
    if (events) stage.current?.setEvents(events);
  }, [events]);

  useEffect(() => {
    if (look) stage.current?.setLook(look);
  }, [look]);

  return <div ref={host} style={{ position: "absolute", inset: 0, overflow: "hidden" }} />;
}

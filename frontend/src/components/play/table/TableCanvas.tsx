"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type * as THREE from "three";
import type { ObjectId } from "@/lib/play/protocol";
import { TableStage, type StageHit, type StageScene } from "./stage";

export interface CanvasHandlers {
  /** The card under a mouse pointer, or null. */
  onHover: (id: ObjectId | null) => void;
  onTap: (hit: StageHit, touch: boolean) => void;
  /** A long press on a card. */
  onInspect: (id: ObjectId) => void;
  /** Whether tapping this does something, for the cursor. */
  isActive: (hit: StageHit) => boolean;
}

const LONG_PRESS_MS = 420;
const SLOP = 10;

function Bridge({ scene, handlers }: { scene: Omit<StageScene, "dpr"> | null; handlers: CanvasHandlers }) {
  const camera = useThree((three) => three.camera) as THREE.PerspectiveCamera;
  const invalidate = useThree((three) => three.invalidate);
  const gl = useThree((three) => three.gl);
  const root = useThree((three) => three.scene);
  const dpr = useThree((three) => three.viewport.dpr);
  const stage = useRef<TableStage | null>(null);
  const live = useRef(handlers);
  live.current = handlers;

  useEffect(() => {
    const made = new TableStage(camera, () => invalidate());
    made.bank.setAnisotropy(gl.capabilities.getMaxAnisotropy());
    root.add(made.root);
    stage.current = made;
    // Development only: lets a browser test find where a card is drawn.
    if (process.env.NODE_ENV !== "production") (window as unknown as { __playStage?: TableStage }).__playStage = made;
    return () => {
      root.remove(made.root);
      made.dispose();
      stage.current = null;
    };
  }, [camera, invalidate, gl, root]);

  useEffect(() => {
    if (scene && scene.width > 0 && scene.height > 0) stage.current?.setScene({ ...scene, dpr });
  }, [scene, dpr]);

  useFrame((_, delta) => {
    if (stage.current?.update(delta)) invalidate();
  });

  useEffect(() => {
    const element = gl.domElement;
    let down: { x: number; y: number; lastX: number; lastY: number; id: number; held: boolean; timer: ReturnType<typeof setTimeout> | null } | null = null;
    let hovered: string | null = null;
    let queued = false;
    let last: PointerEvent | null = null;

    const at = (event: PointerEvent): StageHit => {
      const rect = element.getBoundingClientRect();
      return stage.current?.hit(event.clientX - rect.left, event.clientY - rect.top) ?? { kind: "none" };
    };
    const hover = (id: string | null) => {
      if (id === hovered) return;
      hovered = id;
      live.current.onHover(id);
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
          if (pinch > 0 && spread > 0) stage.current?.zoom(pinch / spread);
          pinch = spread;
          if (down) {
            if (down.timer) clearTimeout(down.timer);
            down.held = true;
          }
          return;
        }
      }
      if (down && (down.held || Math.hypot(event.clientX - down.x, event.clientY - down.y) > SLOP)) {
        if (down.timer) clearTimeout(down.timer);
        // A drag looks around: it turns the view of a seat's table a little, or slides over the overview.
        if (down.held && event.pointerId === down.id) stage.current?.drag(event.clientX - down.lastX, event.clientY - down.lastY);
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
        element.style.cursor = live.current.isActive(hit) ? "pointer" : "default";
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
      if (event.pointerType !== "mouse") {
        const hit = at(event);
        if (hit.kind === "object") {
          start.timer = setTimeout(() => {
            start.held = true;
            live.current.onInspect(hit.id);
          }, LONG_PRESS_MS);
        }
      }
    };
    const release = (event: PointerEvent) => {
      touches.delete(event.pointerId);
      pinch = 0;
      const start = down;
      down = null;
      if (!start || start.id !== event.pointerId) return;
      if (start.timer) clearTimeout(start.timer);
      if (start.held) return;
      live.current.onTap(at(event), event.pointerType !== "mouse");
    };
    const cancel = () => {
      if (down?.timer) clearTimeout(down.timer);
      down = null;
      touches.clear();
      pinch = 0;
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      stage.current?.zoom(Math.exp(Math.max(-60, Math.min(60, event.deltaY)) * 0.0022));
    };
    const again = () => stage.current?.resetView();
    const leave = () => {
      last = null;
      hover(null);
    };
    const menu = (event: Event) => event.preventDefault();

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
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerdown", press);
      element.removeEventListener("pointerup", release);
      element.removeEventListener("pointercancel", cancel);
      element.removeEventListener("pointerleave", leave);
      element.removeEventListener("contextmenu", menu);
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("dblclick", again);
    };
  }, [gl]);

  return null;
}

/** The one draw surface of the table. */
export default function TableCanvas({ scene, handlers }: { scene: Omit<StageScene, "dpr"> | null; handlers: CanvasHandlers }) {
  return (
    <Canvas
      flat
      frameloop="demand"
      dpr={[1, 2]}
      gl={{ alpha: true, antialias: true, powerPreference: "high-performance" }}
      camera={{ fov: 28, near: 2, far: 220, position: [0, 40, 17] }}
      style={{ position: "absolute", inset: 0, touchAction: "none", WebkitTouchCallout: "none", userSelect: "none" }}
      role="img"
      aria-label="The game table"
    >
      <Bridge scene={scene} handlers={handlers} />
    </Canvas>
  );
}

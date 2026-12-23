"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type * as THREE from "three";
import { wirePointer, type CanvasHandlers } from "./pointer";
import { TableStage, type StageScene } from "./stage";

export type { CanvasHandlers };

function Bridge({ scene, handlers, onStage }: { scene: Omit<StageScene, "dpr"> | null; handlers: CanvasHandlers; onStage?: (stage: TableStage | null) => void }) {
  const camera = useThree((three) => three.camera) as THREE.PerspectiveCamera;
  const invalidate = useThree((three) => three.invalidate);
  const gl = useThree((three) => three.gl);
  const root = useThree((three) => three.scene);
  const dpr = useThree((three) => three.viewport.dpr);
  const stage = useRef<TableStage | null>(null);
  const live = useRef(handlers);
  live.current = handlers;
  const told = useRef(onStage);
  told.current = onStage;

  useEffect(() => {
    const made = new TableStage(camera, () => invalidate());
    made.bank.setAnisotropy(gl.capabilities.getMaxAnisotropy());
    root.add(made.root);
    stage.current = made;
    // What the table writes beside a card in the overview (Undo, pointing), and the social layer's pointing.
    told.current?.(made);
    // Development only: lets a browser test find where a card is drawn.
    if (process.env.NODE_ENV !== "production") (window as unknown as { __playStage?: TableStage }).__playStage = made;
    return () => {
      told.current?.(null);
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

  useEffect(() => wirePointer(gl.domElement, () => stage.current, () => live.current), [gl]);

  return null;
}

/** The one draw surface of the table. */
export default function TableCanvas({ scene, handlers, onStage }: { scene: Omit<StageScene, "dpr"> | null; handlers: CanvasHandlers; onStage?: (stage: TableStage | null) => void }) {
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
      <Bridge scene={scene} handlers={handlers} onStage={onStage} />
    </Canvas>
  );
}

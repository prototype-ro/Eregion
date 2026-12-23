"use client";

/*
 * The real table (components/play/table/Table.tsx) on the lab's engine, inside the lab's frame at a desktop size. It
 * plays the moment over and over: the card is dragged (or lifted and cast) onto the field, the payment waits, two
 * lands are tapped, the rest is paid, it resolves. The gestures go through the same handlers the canvas calls.
 */

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CastHoldOptions } from "@/lib/play/castHold";
import { createLabEngine, SPELL_ID, tapsFor, type LabEngine } from "../scene";
import { readSettings, type LabSettings } from "../settings";

const Table = dynamic(() => import("@/components/play/table/Table"), { ssr: false });

type Hit = { kind: "object"; id: string };
interface LabHooks {
  handlers: { onCarry: (id: string, phase: "move" | "drop" | "cancel", x: number, y: number) => void; onTap: (hit: Hit, touch: boolean) => void };
  confirmLift: () => void;
}
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
interface Painted {
  screenOf(id: string): { x: number; y: number; left: { x: number; y: number } } | null;
  rectOf?(id: string): Box | null;
}

const hooks = () => (window as unknown as { __playLab?: LabHooks }).__playLab ?? null;
const painted = () => (window as unknown as { __paintedStage?: Painted }).__paintedStage ?? null;

/** The frame is shown smaller than it draws (scaled to a phone): draw no more pixels than are seen, and none when hidden. */
function capPixels(dpr: number | null, paused: { current: boolean }): void {
  if (dpr && Number.isFinite(dpr)) {
    const cap = Math.max(0.6, Math.min(2, dpr));
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: () => cap });
  }
  const real = Object.getOwnPropertyDescriptor(Document.prototype, "hidden");
  Object.defineProperty(document, "hidden", { configurable: true, get: () => paused.current || !!real?.get?.call(document) });
}

/** The standalone page (for recording): settings from the link, the table filling the window. */
export function LabStage() {
  const [settings] = useState<LabSettings>(() => {
    if (typeof window === "undefined") return readSettings(null);
    try {
      return readSettings(JSON.parse(new URLSearchParams(window.location.search).get("s") ?? "null"));
    } catch {
      return readSettings(null);
    }
  });
  return <LabTable settings={settings} paused={false} dpr={null} />;
}

/**
 * The table and its loop. `paused`: hidden or scrolled away, nothing is drawn and the clock stops. `dpr`: the pixels
 * drawn per table pixel, when the table is shown smaller than it is laid out. `replay` changes to deal it again now.
 */
export function LabTable({ settings, paused: pausedNow, dpr, replay = 0, box = null }: { settings: LabSettings; paused: boolean; dpr: number | null; replay?: number; /** The table's own size when it does not fill the window. */ box?: { width: number; height: number } | null }) {
  const paused = useRef(pausedNow);
  paused.current = pausedNow;
  const engine = useRef<LabEngine | null>(null);
  const current = useRef(settings);
  current.current = settings;
  const [ready, setReady] = useState(false);
  const room = useRef(box);
  room.current = box;

  useEffect(() => {
    capPixels(dpr, paused);
    setReady(true);
    // Set once, before the table makes its renderer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const createAdapter = useCallback(() => {
    const made = createLabEngine(current.current);
    engine.current = made;
    return made;
  }, []);
  const castHold = useMemo<CastHoldOptions>(() => ({ mode: settings.mode, size: settings.size, words: settings.words }), [settings.mode, settings.size, settings.words]);
  const settingsPatch = useMemo(() => ({ view: settings.view }), [settings.view]);

  // The moment, again and again. A change of settings deals it afresh.
  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        const step = () => {
          if (stopped) return;
          // Paused (hidden or scrolled away): the clock stops too.
          if (paused.current) window.setTimeout(step, 250);
          else window.setTimeout(resolve, ms);
        };
        step();
      });
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    /** The middle one, as drawn, of the player's cards whose ids start so (L lands, C creatures). */
    const middle = (prefix: string) => {
      const boxes = Array.from({ length: 12 }, (_, index) => painted()?.rectOf?.(`${prefix}${index}`) ?? null).filter((box): box is Box => !!box);
      boxes.sort((a, b) => a.left - b.left);
      const box = boxes[Math.floor((boxes.length - 1) / 2)];
      // A hand lets go a little off centre.
      return box ? { x: box.left + box.width * 0.62, y: box.top + box.height * 0.45 } : null;
    };
    const target = (): { x: number; y: number } | null => {
      const lab = current.current;
      if (lab.drop === "lands") return middle("L");
      if (lab.drop === "creatures") return middle("C");
      // Empty field: above the player's rows, left of the middle.
      const rows = ["L0", "C0"].map((id) => painted()?.rectOf?.(id)).filter((box): box is Box => !!box);
      const top = rows.length ? Math.min(...rows.map((one) => one.top)) : (room.current?.height ?? window.innerHeight) * 0.4;
      const width = room.current?.width ?? window.innerWidth;
      const height = room.current?.height ?? window.innerHeight;
      return { x: width * 0.36, y: Math.max(140, Math.min(top - 110, height * 0.4)) };
    };
    const run = async () => {
      // The table and its engine come up.
      for (let tries = 0; tries < 200 && (!hooks() || !painted() || !engine.current); tries++) await wait(100);
      engine.current?.reset(current.current);
      while (!stopped) {
        const lab = current.current;
        await wait(1600);
        if (stopped) return;
        const from = painted()?.screenOf(SPELL_ID);
        const to = target();
        const hand = hooks();
        if (!from || !to || !hand) {
          await wait(500);
          continue;
        }
        if (lab.gesture === "drag") {
          const start = from.left;
          const steps = 28;
          for (let i = 1; i <= steps && !stopped; i++) {
            const t = i / steps;
            const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
            hand.handlers.onCarry(SPELL_ID, "move", start.x + (to.x - start.x) * ease, start.y + (to.y - start.y) * ease - Math.sin(Math.PI * t) * 40);
            await frame();
          }
          await wait(160);
          hooks()?.handlers.onCarry(SPELL_ID, "drop", to.x, to.y);
        } else {
          hand.handlers.onTap({ kind: "object", id: SPELL_ID }, false);
          await wait(1300);
          hooks()?.confirmLift();
        }
        // A target first, when the spell has one: the opponent, as the prompt offers it.
        await wait(700);
        if (engine.current?.phase === "targeting") {
          await wait(900);
          engine.current.send({ t: "answer", id: "lab", answer: { kind: "pick", ids: ["s-foe"] } });
        }
        // Paying: the moment to look at.
        await wait(lab.wait);
        for (const id of tapsFor(lab.board)) {
          if (stopped || engine.current?.phase !== "paying") break;
          hooks()?.handlers.onTap({ kind: "object", id }, false);
          await wait(900);
        }
        // The rest, as the "Pay automatically" button pays it.
        if (engine.current?.phase === "paying") engine.current.send({ t: "answer", id: "lab", answer: { kind: "mana", done: true } });
        await wait(lab.response ? 7200 : 3200);
        if (!current.current.loop) return;
        engine.current?.reset(current.current);
      }
    };
    void run();
    return () => {
      stopped = true;
    };
  }, [ready, settings, replay]);

  if (!ready) return null;
  return <Table createAdapter={createAdapter} exitHref="/dev/cast-hold-lab" castHold={castHold} settingsPatch={settingsPatch} />;
}

"use client";

/*
 * Manual mode's side of the table as one hook: it sends actions by hand ({t:"manual"}) and follows each one by the
 * statuses the adapter sends back for its id (docs/play/protocol.md, "Manual mode"). Like the social hook, it listens
 * to the adapter beside the table's own reducer: Table.tsx calls it after its link effect.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { actionTarget, manualId, statusLife, type ManualRecord } from "@/lib/play/manual";
import type { ClientMessage, EngineAdapter, ManualAction, ManualStatus, SeatId, ServerMessage } from "@/lib/play/protocol";

const STATUSES: readonly ManualStatus[] = ["asking", "queued", "done", "refused", "denied"];

export interface ManualHandle {
  /** The actions sent and still in view, oldest first. */
  records: ManualRecord[];
  /** Sends an action; `label` is how its status line names it. */
  send: (action: ManualAction, label: string) => void;
  /** The adapter has answered a manual message: it speaks manual mode (dice are offered at a strict table). */
  proven: boolean;
  dismiss: (id: string) => void;
}

/** Reads a frame as a manual status, or null. */
export function manualStatusOf(message: ServerMessage | { t: string }): { id: string; status: ManualStatus; message: string | null } | null {
  if (message.t !== "manual") return null;
  const raw = message as { id?: unknown; status?: unknown; message?: unknown };
  if (typeof raw.id !== "string" || !STATUSES.includes(raw.status as ManualStatus)) return null;
  return { id: raw.id, status: raw.status as ManualStatus, message: typeof raw.message === "string" ? raw.message : null };
}

export function useManual(adapter: React.RefObject<EngineAdapter | null>, link: unknown, you: SeatId | null): ManualHandle {
  const [records, setRecords] = useState<ManualRecord[]>([]);
  const [proven, setProven] = useState(false);
  const count = useRef(0);

  useEffect(() => {
    const current = adapter.current;
    setRecords([]);
    if (!current) return;
    return current.onMessage((message) => {
      const got = manualStatusOf(message);
      if (!got) return;
      setProven(true);
      const now = Date.now();
      // Only the table's own actions are followed; a status for an id this table never sent (a reload) is dropped.
      setRecords((current) => current.map((record) => (record.id === got.id ? { ...record, status: got.status, message: got.message, at: now } : record)));
    });
  }, [adapter, link]);

  // Each status stays its while, then goes.
  useEffect(() => {
    if (records.length === 0) return;
    const now = Date.now();
    const next = Math.min(...records.map((record) => record.at + (statusLife(record.status) ?? 60_000) - now));
    const timer = window.setTimeout(
      () => {
        const at = Date.now();
        setRecords((current) => current.filter((record) => record.at + (statusLife(record.status) ?? 60_000) > at));
      },
      Math.max(50, next + 20),
    );
    return () => window.clearTimeout(timer);
  }, [records]);

  const send = useCallback(
    (action: ManualAction, label: string) => {
      const link = adapter.current;
      if (!link) return;
      count.current += 1;
      const id = manualId(count.current);
      const target = actionTarget(action, you);
      // A new action about the same thing takes the place of the last one's status.
      setRecords((current) => [...current.filter((record) => !(record.object === target.object && record.seat === target.seat && record.status !== "asking")).slice(-3), { id, label, ...target, status: "sent", message: null, at: Date.now() }]);
      link.send({ t: "manual", id, action } as ClientMessage);
    },
    [adapter, you],
  );

  const dismiss = useCallback((id: string) => setRecords((current) => current.filter((record) => record.id !== id)), []);

  return { records, send, proven, dismiss };
}

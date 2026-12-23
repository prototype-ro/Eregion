/** How long after the last edit the deck editor keeps the draft on the server by itself. */
export const AUTOSAVE_DELAY_MS = 3000;

export interface AutosaveInput {
  /** The Autosave switch. */
  enabled: boolean;
  /** The list differs from the open version. */
  dirty: boolean;
  /** A draft or a version is on its way to the server. */
  saving: boolean;
  /** The server has not yet said whether it holds a draft from an earlier visit, which sending would replace. */
  checking: boolean;
  /** Edits from an earlier visit are waiting to be restored or dropped. */
  recovered: boolean;
  /** Names the version open now and the list on screen, and what became of the last one dealt with. */
  key: string;
  last: LastTry | null;
}

/** sent: the server holds it as the draft. saved: it is in a version, so it needs no draft. failed: neither. */
export interface LastTry {
  key: string;
  outcome: "sent" | "saved" | "failed";
}

export type AutosaveDecision = { action: "send" } | { action: "wait" } | { action: "blocked"; reason: string };

/** Whether the editor should send the draft now, and if it cannot, why, in words for the person editing. */
export function autosaveDecision(input: AutosaveInput): AutosaveDecision {
  if (!input.enabled || !input.dirty || input.saving || input.checking) return { action: "wait" };
  if (input.recovered) return { action: "blocked", reason: "Restore or discard your earlier changes first." };
  if (input.last?.key !== input.key) return { action: "send" };
  return input.last.outcome === "failed" ? { action: "blocked", reason: "It tries again after your next edit." } : { action: "wait" };
}

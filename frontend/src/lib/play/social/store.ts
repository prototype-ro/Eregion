/*
 * What the table knows of the social channel: the talk, who watches, the rematch vote and the pointers now showing.
 * A plain reducer over the social messages, so it can be tested without a browser. Every received message is checked
 * again here: the table never trusts a frame to have the right shape, and text is only ever shown as text.
 */

import type { SeatId } from "../protocol.ts";
import type { ChatLine, Ping, Rematch, RematchStatus } from "./types.ts";

export const CHAT_MAX = 280;
export const CHAT_KEEP = 200;
/** As the bridge: at most this many lines in CHAT_BURST_MS, and never two closer than CHAT_GAP_MS. */
export const CHAT_BURST = 5;
export const CHAT_BURST_MS = 10_000;
export const CHAT_GAP_MS = 300;
/** How long a pointer shows. */
export const PING_MS = 2_800;
/** The least time between two pointers from this table. */
export const PING_GAP_MS = 600;

export interface SocialState {
  chat: ChatLine[];
  spectators: string[];
  rematch: Rematch | null;
  /** The bridge's last refusal of a line this table sent, until the next line goes out. */
  refused: { reason: string; waitMs: number } | null;
  pings: Ping[];
  /** Lines that arrived while the talk was closed. */
  unread: number;
  nextKey: number;
  /** The adapter speaks the social channel: it said who watches after this hello. An older bridge never does, and
   * then the table offers no talk field and no rematch rather than lines that go nowhere. */
  live: boolean;
}

export const initialSocial: SocialState = { chat: [], spectators: [], rematch: null, refused: null, pings: [], unread: 0, nextKey: 1, live: false };

export type SocialAction =
  | { type: "message"; message: unknown; now: number; open: boolean; seats: readonly SeatId[]; muted: readonly SeatId[] }
  | { type: "read" }
  | { type: "sent" }
  | { type: "expire"; now: number }
  | { type: "reset" };

const STATUSES: readonly RematchStatus[] = ["idle", "open", "starting", "ready", "failed"];

const str = (value: unknown, max: number): string | null => (typeof value === "string" && value.length <= max ? value : null);
const ids = (value: unknown): SeatId[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.length <= 64).slice(0, 16) : []);

/**
 * One line of plain text, as the bridge makes it: control and format characters (zero-width, direction overrides)
 * removed, every run of white space one space, trimmed.
 */
export function cleanText(raw: string): string {
  // \p{Cc} control, \p{Cf} format, \p{Co} private use, \p{Cs} lone surrogates, \p{Cn} unassigned.
  return raw
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}]/gu, (ch) => (/\s/.test(ch) ? " " : ""))
    .replace(/\s+/gu, " ")
    .trim();
}

export function charCount(text: string): number {
  return [...text].length;
}

/** Whether a line may go out now, by the same limits the bridge keeps: wait = ms until it may. */
export function canSay(sentAt: readonly number[], now: number): { ok: true } | { ok: false; waitMs: number } {
  const recent = sentAt.filter((at) => now - at < CHAT_BURST_MS);
  let wait = 0;
  if (recent.length > 0) wait = Math.max(wait, CHAT_GAP_MS - (now - recent[recent.length - 1]));
  if (recent.length >= CHAT_BURST) wait = Math.max(wait, recent[0] + CHAT_BURST_MS - now);
  return wait > 0 ? { ok: false, waitMs: wait } : { ok: true };
}

/** A chat frame as a line, or null when it is not one. */
export function chatLine(message: unknown): ChatLine | null {
  if (!message || typeof message !== "object") return null;
  const m = message as Record<string, unknown>;
  if (m.t !== "chat" || typeof m.id !== "number" || !Number.isFinite(m.id)) return null;
  const text = str(m.text, CHAT_MAX * 4);
  const name = str(m.name, 120);
  if (text === null || name === null) return null;
  const from = m.from === null || m.from === undefined ? null : str(m.from, 64);
  if (m.from !== null && m.from !== undefined && from === null) return null;
  const clean = cleanText(text);
  if (!clean) return null;
  return { id: m.id, from, name: cleanText(name).slice(0, 60) || "Someone", text: [...clean].slice(0, CHAT_MAX).join(""), at: typeof m.at === "number" ? m.at : 0, spectator: m.spectator === true, seenAt: 0 };
}

/** A presence frame that points at something, as a ping; other presence acts are not this table's business. */
export function pingOf(message: unknown, seats: readonly SeatId[]): { seat: SeatId; target: string } | null {
  if (!message || typeof message !== "object") return null;
  const m = message as { t?: unknown; seat?: unknown; act?: unknown };
  if (m.t !== "presence" || typeof m.seat !== "string" || !seats.includes(m.seat)) return null;
  const act = m.act as { kind?: unknown; object?: unknown } | null;
  if (!act || typeof act !== "object" || act.kind !== "point") return null;
  const target = str(act.object, 64);
  return target ? { seat: m.seat, target } : null;
}

export function socialReducer(state: SocialState, action: SocialAction): SocialState {
  switch (action.type) {
    case "read":
      return state.unread === 0 ? state : { ...state, unread: 0 };
    case "sent":
      return state.refused ? { ...state, refused: null } : state;
    case "reset":
      return initialSocial;
    case "expire": {
      const pings = state.pings.filter((ping) => action.now - ping.shownAt < PING_MS);
      return pings.length === state.pings.length ? state : { ...state, pings };
    }
    case "message":
      return onMessage(state, action);
  }
}

function onMessage(state: SocialState, action: Extract<SocialAction, { type: "message" }>): SocialState {
  const message = action.message;
  if (!message || typeof message !== "object") return state;
  const t = (message as { t?: unknown }).t;
  if (t === "hello") return { ...state, pings: [], live: false };
  if (t === "chat") {
    const read = chatLine(message);
    if (!read || state.chat.some((each) => each.id === read.id)) return state;
    const line = { ...read, seenAt: action.now };
    const muted = line.from !== null && action.muted.includes(line.from);
    return { ...state, chat: [...state.chat, line].slice(-CHAT_KEEP), unread: action.open || muted ? state.unread : state.unread + 1 };
  }
  if (t === "chatRefused") {
    const m = message as { reason?: unknown; waitMs?: unknown };
    return { ...state, refused: { reason: typeof m.reason === "string" ? m.reason.slice(0, 20) : "slow", waitMs: typeof m.waitMs === "number" ? Math.max(0, m.waitMs) : 0 } };
  }
  if (t === "spectators") {
    const names = (message as { names?: unknown }).names;
    const list = Array.isArray(names) ? names.filter((n): n is string => typeof n === "string").map((n) => cleanText(n).slice(0, 60)).filter(Boolean).slice(0, 50) : [];
    return { ...state, spectators: list, live: true };
  }
  if (t === "rematch") {
    const m = message as Record<string, unknown>;
    const status = STATUSES.find((s) => s === m.status);
    if (!status) return state;
    return { ...state, rematch: { status, votes: ids(m.votes), needed: ids(m.needed), room: str(m.room, 64), message: str(m.message, 300) } };
  }
  if (t === "presence") {
    const ping = pingOf(message, action.seats);
    if (!ping || action.muted.includes(ping.seat)) return state;
    // A seat points at one thing at a time: its last pointer gives way.
    const pings = state.pings.filter((each) => each.seat !== ping.seat && action.now - each.shownAt < PING_MS);
    return { ...state, pings: [...pings, { key: state.nextKey, seat: ping.seat, target: ping.target, shownAt: action.now }], nextKey: state.nextKey + 1 };
  }
  return state;
}

/** Where a rematch's table is, for the page this table was opened from. */
export function rematchHref(room: string, from: { pathname: string; search: string }): string {
  const code = encodeURIComponent(room);
  if (from.pathname.startsWith("/play/w/")) return `/play/w/${code}`;
  const query = new URLSearchParams(from.search);
  if (query.get("mock") === "1" || query.get("engine") === "mock") {
    const next = new URLSearchParams();
    next.set("mock", "1");
    next.set("seats", query.get("seats") ?? "2");
    return `/play/t/${code}?${next.toString()}`;
  }
  const next = new URLSearchParams();
  next.set("engine", query.get("engine") ?? "xmage");
  next.set("lobby", room);
  return `/play/t/${code}?${next.toString()}`;
}

/*
 * Turns a table address into an adapter. This is the one place that changes when a real engine is wired in: the
 * table itself only ever sees an EngineAdapter.
 *
 *   /play/t/{room}?mock=1&seats=N[&setup=fresh][&crowd=N][&seed=N][&pace=ms][&manual=relaxed|free]   the local mock
 *   /play/t/{code}?engine=xmage                                       the bridge over WebSocket: a ticket from
 *                                                                     POST /api/play/lobbies/{code}/ticket, then
 *                                                                     {bridge}/ws?ticket=...
 *
 * {bridge} is the address the bridge last announced to the API, sent with every ticket (bridgeUrl), because a tunnel's
 * address can change on every restart of the game server. A ticket from an API that sends none falls back to
 * NEXT_PUBLIC_PLAY_BRIDGE_URL, the address the site was built with. A bridge the API says is offline is not tried.
 */

import { t } from "./copy.ts";
import { createMockAdapter } from "./mockAdapter.ts";
import type { EngineAdapter } from "./protocol.ts";
import { createSocketAdapter } from "./wsAdapter.ts";

export interface TableAddress {
  room: string;
  mock: boolean;
  engine: string | null;
  seats: number;
  setup: "developed" | "fresh";
  /** Extra permanents per seat on the mock's developed table. */
  crowd?: number;
  seed: number | undefined;
  pace: number | undefined;
  /** The lobby the game was started from, when it was. */
  lobby: string | null;
  /** The mock's rule level for actions by hand; absent plays strict. */
  manual?: "relaxed" | "free";
}

export function readTableAddress(room: string, search: { get(name: string): string | null }): TableAddress {
  const number = (name: string) => {
    const raw = search.get(name);
    const value = raw === null || raw === "" ? NaN : Number(raw);
    return Number.isFinite(value) ? value : undefined;
  };
  const engine = search.get("engine");
  return {
    room,
    mock: search.get("mock") === "1" || engine === "mock",
    engine: engine && engine !== "mock" ? engine : null,
    seats: Math.max(2, Math.min(8, Math.round(number("seats") ?? 4))),
    setup: search.get("setup") === "fresh" ? "fresh" : "developed",
    crowd: number("crowd"),
    seed: number("seed"),
    pace: number("pace"),
    lobby: search.get("lobby"),
    ...(search.get("manual") === "relaxed" || search.get("manual") === "free" ? { manual: search.get("manual") as "relaxed" | "free" } : {}),
  };
}

/** Said when there is no game server to reach: none was set up, or the one there was has gone quiet. */
export const NO_GAME_SERVER = "No game server is set up for this table yet.";

/** The bridge's socket address for a ticket, or null when there is no bridge address. */
export function bridgeUrl(ticket: string, base: string | undefined | null = process.env.NEXT_PUBLIC_PLAY_BRIDGE_URL): string | null {
  if (!base) return null;
  return `${base.replace(/\/+$/, "")}/ws?ticket=${encodeURIComponent(ticket)}`;
}

/**
 * Where to open the socket for a ticket answer: the address the API sent first, the build's address second, none when
 * the API says the bridge is offline (it announced an address once and then went quiet).
 */
export function socketFor(got: TicketAnswer, fallback: string | undefined = process.env.NEXT_PUBLIC_PLAY_BRIDGE_URL): string | null {
  if (got.bridgeState === "offline") return null;
  return bridgeUrl(got.ticket, got.bridgeUrl || fallback);
}

/** What to tell the player when no ticket is given, by the status the backend answered with. */
export function ticketProblem(status: number): string {
  if (status === 401) return t("lobby.error.signedOut");
  if (status === 403) return t("error.notSeated");
  if (status === 404) return t("error.roomNotFound");
  if (status === 409) return "This game has not started yet, or it is already over. Return to the lobby.";
  if (status === 503) return "This server has no game engine set up, so tables cannot be played here yet.";
  if (status === 0) return t("lobby.error.network");
  return t("lobby.error.unknown");
}

/**
 * The backend's answer to a ticket request (docs/play/lobby-api.md). bridgeUrl and bridgeState are missing from an
 * older backend, which reads as "unannounced".
 */
export interface TicketAnswer {
  ticket: string;
  expiresAt?: string;
  bridgeUrl?: string | null;
  bridgeState?: "online" | "offline" | "unannounced";
}

/** Asks the backend for a ticket to the bridge: a seated player of a started lobby gets one, good for a minute. */
export type TicketSource = (code: string) => Promise<TicketAnswer>;

/**
 * The adapter for an address, or a sentence saying why there is none. A real table is reached with a ticket: the room
 * is the lobby code, and a fresh ticket is fetched for every connection, the first and each reconnect.
 */
export function adapterFor(address: TableAddress, options: { youName?: string; youLook?: { sleeve: string | null; playmat: string | null }; ticket?: TicketSource } = {}): EngineAdapter | string {
  if (address.mock) return createMockAdapter({ seats: address.seats, setup: address.setup, crowd: address.crowd, seed: address.seed, pace: address.pace, manual: address.manual, respond: true, youName: options.youName, youLook: options.youLook });
  // Whether a bridge is there is only known from a ticket answer, so only a missing ticket source stops here.
  const ticket = options.ticket;
  if (!ticket) return NO_GAME_SERVER;
  return createSocketAdapter(async () => {
    let got: TicketAnswer;
    try {
      got = await ticket(address.lobby ?? address.room);
    } catch (error) {
      const status = typeof error === "object" && error !== null && "status" in error ? Number((error as { status: unknown }).status) : -1;
      throw new Error(ticketProblem(status));
    }
    const socket = socketFor(got);
    if (!socket) throw new Error(NO_GAME_SERVER);
    return socket;
  });
}

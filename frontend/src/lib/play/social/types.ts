/*
 * The social channel (docs/play/protocol.md, "Social channel"): table chat, spectators, the rematch vote, and the
 * presence channel's pointer. These travel beside the game messages; the engine never sees them. They are kept out of
 * protocol.ts's unions so a table without them stays exactly as it was: the adapter carries them as it carries
 * anything, and the table's own reducer ignores types it does not know.
 */

import type { ObjectId, SeatId } from "../protocol.ts";

/** What the table sends. */
export type SocialClientMessage =
  | { t: "chat"; text: string } // one line of plain text, at most CHAT_MAX characters
  | { t: "listen"; spectators: boolean } // a player: also hear what spectators say (off until asked)
  | { t: "rematch"; on: boolean } // a player, after the game: play again with the same seats and decks
  | { t: "presence"; act: PointAct }; // the presence channel's pointer

/** The presence channel's `point`: at a card, or at a player when `object` is a SeatId. */
export type PointAct = { kind: "point"; object: ObjectId | SeatId };

export type RematchStatus = "idle" | "open" | "starting" | "ready" | "failed";

/** What the adapter sends. */
export type SocialServerMessage =
  | { t: "chat"; id: number; from: SeatId | null; name: string; text: string; at: number; spectator?: boolean }
  | { t: "chatRefused"; reason: "slow" | "long" | "empty"; waitMs?: number }
  | { t: "spectators"; names: string[] }
  | { t: "rematch"; status: RematchStatus; votes: SeatId[]; needed: SeatId[]; room?: string; message?: string }
  | { t: "presence"; seat: SeatId; act: unknown; at: number };

export interface ChatLine {
  id: number;
  from: SeatId | null;
  name: string;
  text: string;
  at: number;
  spectator: boolean;
  /** Local time it arrived (performance.now), for the lines shown while the talk is closed. */
  seenAt: number;
}

export interface Ping {
  /** Local key, for drawing and expiry. */
  key: number;
  seat: SeatId;
  target: string;
  /** Local time it arrived, ms. */
  shownAt: number;
}

export interface Rematch {
  status: RematchStatus;
  votes: SeatId[];
  needed: SeatId[];
  room: string | null;
  message: string | null;
}

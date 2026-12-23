/*
 * What the table knows about the game: the last snapshot, the open prompt, the log. A plain reducer over protocol
 * messages, so it can be tested without a browser.
 */

import { PROTOCOL_VERSION, type LinkStatus, type Prompt, type SeatId, type ServerMessage, type TableState } from "./protocol.ts";

export interface LogLine {
  seq: number;
  text: string;
  seat?: SeatId;
}

export interface Session {
  /** False until the adapter said hello. */
  ready: boolean;
  /** The local seat, or null for a spectator. */
  you: SeatId | null;
  state: TableState | null;
  prompt: Prompt | null;
  log: LogLine[];
  /** The last thing the engine refused, until the next answer. */
  error: string | null;
  /** The id of the prompt that error is about, when the engine said. */
  errorPrompt: string | null;
  /** The code of that refusal ("cannot_cancel"), so the table can word the ones it knows. */
  errorCode: string | null;
  winners: SeatId[] | null;
  link: LinkStatus;
  /** A protocol version this table does not speak. */
  mismatch: boolean;
  /** The seq of the last state, and how many hellos there have been: the effects play nothing across a reconnect or for a frame older than the last. */
  stateSeq: number;
  epoch: number;
  /** Hold: the player asked to be asked at every chance to act. The bridge turns it off; the table follows. */
  hold: boolean;
}

export type SessionAction = { type: "message"; message: ServerMessage } | { type: "answered" } | { type: "link"; status: LinkStatus } | { type: "failed"; message: string } | { type: "hold"; on: boolean };

export const LOG_LIMIT = 400;

export const initialSession: Session = { ready: false, you: null, state: null, prompt: null, log: [], error: null, errorPrompt: null, errorCode: null, winners: null, link: "connecting", mismatch: false, stateSeq: -1, epoch: 0, hold: false };

export function sessionReducer(session: Session, action: SessionAction): Session {
  if (action.type === "answered") return { ...session, prompt: null, error: null, errorPrompt: null, errorCode: null };
  // A prompt does not survive the connection: the bridge sends the open one again after a reconnect, with its own id.
  if (action.type === "link") return action.status === "open" ? { ...session, link: action.status } : { ...session, link: action.status, prompt: null };
  if (action.type === "hold") return session.hold === action.on ? session : { ...session, hold: action.on };
  if (action.type === "failed") return { ...session, link: "closed", error: action.message };
  const message = action.message;
  switch (message.t) {
    case "hello":
      // A hello also arrives after a reconnect: the state and prompt that follow replace what is here.
      return { ...session, ready: true, you: message.you, mismatch: message.protocol !== PROTOCOL_VERSION, link: "open", epoch: session.epoch + 1 };
    case "state":
      return { ...session, state: message.state, stateSeq: message.seq };
    case "prompt":
      return { ...session, prompt: message.prompt };
    case "log": {
      if (session.log.some((line) => line.seq === message.seq)) return session;
      const line: LogLine = message.seat ? { seq: message.seq, text: message.text, seat: message.seat } : { seq: message.seq, text: message.text };
      return { ...session, log: [...session.log, line].slice(-LOG_LIMIT) };
    }
    case "error":
      return { ...session, error: message.message, errorPrompt: message.prompt ?? null, errorCode: message.code };
    case "over":
      return { ...session, winners: message.winners, prompt: null };
    case "flow":
      return session.hold === !!message.hold ? session : { ...session, hold: !!message.hold };
    default:
      return session;
  }
}

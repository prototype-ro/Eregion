/*
 * Eregion Play protocol, v1. The TypeScript side of docs/play/protocol.md, which is the contract between an
 * engine adapter and the table. Shapes here must match that file exactly: change the document first (through the
 * lead), then this file.
 */

export const PROTOCOL_VERSION = 1;

/** Identifies a seat for the whole game: the lobby seat number as a string. */
export type SeatId = string;
/** Identifies one game object. Opaque, and may change when the object changes zone. */
export type ObjectId = string;

export type ManaColor = "W" | "U" | "B" | "R" | "G" | "C";
export type Phase = "beginning" | "main1" | "combat" | "main2" | "ending";
/** pregame = mulligans and who starts. */
export type Stage = "pregame" | "playing" | "over";
/** The longer passes a priority prompt may offer. */
export type PassUntil = "nextStep" | "stackEmpty" | "endOfTurn" | "myTurn";

// ---- Adapter to table ----

export type ServerMessage =
  | { t: "hello"; protocol: 1; you: SeatId | null } // null = spectator
  | { t: "state"; seq: number; state: TableState } // full snapshot, replaces the last
  | { t: "prompt"; prompt: Prompt | null } // null = nothing asked of you
  | { t: "log"; seq: number; text: string; seat?: SeatId }
  | { t: "error"; code: string; message: string; prompt?: string } // prompt = the id it refers to
  | { t: "over"; winners: SeatId[] };

export interface CombatGroup {
  attacker: ObjectId;
  defending: SeatId | ObjectId;
  blockers: ObjectId[];
}

export interface TableState {
  stage: Stage;
  /** 0 in pregame. */
  turn: number;
  /** null in pregame. */
  phase: Phase | null;
  /** Engine step name, shown as is; null in pregame. */
  step: string | null;
  /** null in pregame. */
  activeSeat: SeatId | null;
  prioritySeat: SeatId | null;
  /** In turn order; length 2 or more, never assumed 4. */
  seats: Seat[];
  /** Top first. */
  stack: GameObject[];
  combat: CombatGroup[];
}

export interface Seat {
  id: SeatId;
  name: string;
  /** Eregion user, null for guest. */
  userId: string | null;
  connected: boolean;
  lost: boolean;
  life: number;
  /** poison, energy, experience... */
  counters: Record<string, number>;
  /** Keyed "<owner SeatId>:<commander card name>". */
  commanderDamage: Record<string, number>;
  manaPool: Record<ManaColor, number>;
  handCount: number;
  libraryCount: number;
  /** Image URL for this player's card backs (5:7); null = Eregion's own back. */
  sleeve: string | null;
  /** Image URL for this player's side of the table (12:7 landscape); null = none. */
  playmat: string | null;
  /** null when hidden from you. */
  hand: GameObject[] | null;
  battlefield: GameObject[];
  graveyard: GameObject[];
  exile: GameObject[];
  command: GameObject[];
}

export interface GameObject {
  id: ObjectId;
  /** "" when face down and hidden from you. */
  name: string;
  faceDown: boolean;
  kind: "card" | "token" | "spell" | "ability" | "emblem";
  typeLine: string;
  /** "{2}{W}{B}" form. */
  manaCost: string;
  rulesText: string;
  power: string | null;
  toughness: string | null;
  loyalty: string | null;
  owner: SeatId;
  controller: SeatId;
  tapped: boolean;
  summoningSick: boolean;
  counters: Record<string, number>;
  damage: number;
  attachedTo: ObjectId | null;
  /** For stack objects. */
  targets: (ObjectId | SeatId)[];
  isCommander: boolean;
  /** null = draw a plain card frame with the name. */
  image: CardImage | null;
  /** You may play or activate this right now. */
  canAct: boolean;
}

export interface CardImage {
  /** "custom" for player art. */
  setCode: string;
  collectorNumber: string;
  /** Absolute or site-relative URL. */
  normal: string;
  artCrop: string | null;
  back: string | null;
}

// ---- Prompts ----

export type PromptBody =
  | { kind: "priority"; canPass: true; passUntil: PassUntil[] } // act (click a canAct object) or pass; longer passes on offer
  | { kind: "yesNo"; yes: string; no: string }
  | { kind: "pick"; min: number; max: number; objects: ObjectId[]; seats: SeatId[]; optional: boolean; shown: GameObject[] } // targets, cards, players; shown = candidates in no visible zone
  | { kind: "choice"; options: { key: string; label: string }[]; min: number; max: number }
  | { kind: "number"; min: number; max: number }
  | { kind: "mana"; cost: string; payable: ObjectId[]; pool: ManaColor[] } // tap sources or spend from pool
  | { kind: "attackers"; canAttack: ObjectId[]; defenders: (SeatId | ObjectId)[] }
  | { kind: "blockers"; canBlock: ObjectId[]; attackers: ObjectId[] }
  | { kind: "order"; objects: ObjectId[]; shown: GameObject[] } // triggers, blockers, library top
  | { kind: "piles"; piles: ObjectId[][]; shown: GameObject[] } // choose one of the piles
  | { kind: "distribute"; total: number; among: (ObjectId | SeatId)[]; min: number }
  | { kind: "mulligan"; handSize: number };

/** One prompt at most is open per seat. Every prompt has an id; the answer repeats it. */
export type Prompt = { id: string; text: string; source: ObjectId | null; /** true: `cancel` backs out without penalty. */ cancellable: boolean } & PromptBody;
export type PromptKind = Prompt["kind"];
export type PromptOf<K extends PromptKind> = Extract<Prompt, { kind: K }>;

// ---- Table to adapter ----

export type Answer =
  | { kind: "pass"; until?: PassUntil }
  | { kind: "act"; object: ObjectId; ability?: string } // play, cast, activate
  | { kind: "yesNo"; value: boolean }
  | { kind: "pick"; ids: (ObjectId | SeatId)[] }
  | { kind: "choice"; keys: string[] }
  | { kind: "number"; value: number }
  | { kind: "mana"; source?: ObjectId; pool?: string; done?: boolean } // done: true = pay the rest automatically
  | { kind: "attackers"; attacks: { attacker: ObjectId; defender: SeatId | ObjectId }[] }
  | { kind: "blockers"; blocks: { blocker: ObjectId; attacker: ObjectId }[] }
  | { kind: "order"; ids: ObjectId[] }
  | { kind: "piles"; pile: number }
  | { kind: "distribute"; amounts: Record<string, number> }
  | { kind: "mulligan"; keep: boolean };

export type ClientMessage =
  | { t: "answer"; id: string; answer: Answer }
  | { t: "cancel"; id: string } // back out of a cast or choice
  | { t: "concede" }
  | { t: "undo" } // request; engine may refuse
  | { t: "resync" }; // ask for a fresh state + prompt

// ---- The adapter ----

/** What the adapter tells the table about its own link, apart from protocol messages. */
export type LinkStatus = "connecting" | "open" | "closed";

/**
 * The only thing the table knows about an engine. Transport is the adapter's business (WebSocket, WebRTC, in-page
 * calls). After connect() resolves, and again after every reconnect, the adapter delivers hello, then state, then the
 * open prompt.
 */
export interface EngineAdapter {
  /** Opens the link. Rejects when the game cannot be reached at all. */
  connect(): Promise<void>;
  /** Registers a listener for protocol messages. Returns the function that removes it. */
  onMessage(listener: (message: ServerMessage) => void): () => void;
  send(message: ClientMessage): void;
  close(): void;
  /** Optional: link changes, so the table can say when it is reconnecting. */
  onStatus?(listener: (status: LinkStatus) => void): () => void;
}

export const MANA_COLORS: readonly ManaColor[] = ["W", "U", "B", "R", "G", "C"];
export const PHASES: readonly Phase[] = ["beginning", "main1", "combat", "main2", "ending"];

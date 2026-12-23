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
export type PassUntil =
  | "nextStep"
  | "stackEmpty"
  | "endOfTurn"
  | "myTurn"
  /** The end step of this turn (XMage PASS_PRIORITY_UNTIL_TURN_END_STEP). */
  | "endStep"
  /** The next main phase (XMage UNTIL_NEXT_MAIN_PHASE). */
  | "nextMain"
  /** The end step of the turn before the player's next turn (XMage UNTIL_END_STEP_BEFORE_MY_NEXT_TURN). */
  | "endStepBeforeMyTurn";

/**
 * Why a seat is asked for priority (the bridge decides when; "Hidden steps" in docs/play/protocol.md). A table shows
 * one main button for it. A value a table does not know is shown as a single OK, a plain pass.
 */
export type PromptFlow =
  /** Something is on the stack and the seat can respond. OK = pass. */
  | "respond"
  /** The seat's own turn, before combat, empty stack. Attack = pass, End turn = pass until endOfTurn. */
  | "main"
  /** The seat's own turn, after combat (or before it with no legal attackers), empty stack. End turn. */
  | "afterCombat"
  /** In combat with an empty stack, the seat attacking or attacked and able to respond. OK = pass. */
  | "combat"
  /** Asked only because the seat has Hold on. OK = pass. */
  | "held";

// ---- Adapter to table ----

export type ServerMessage =
  | { t: "hello"; protocol: 1; you: SeatId | null } // null = spectator
  | { t: "state"; seq: number; state: TableState } // full snapshot, replaces the last
  | { t: "prompt"; prompt: Prompt | null } // null = nothing asked of you
  | { t: "log"; seq: number; text: string; seat?: SeatId }
  | { t: "error"; code: string; message: string; prompt?: string } // prompt = the id it refers to
  | { t: "over"; winners: SeatId[] }
  /** The seat's Hold went off by itself (at its own first main phase). */
  | { t: "flow"; hold: boolean }
  /** What became of an action by hand the table sent (see "Manual mode"); `message` says why, or what it waits for. */
  | { t: "manual"; id: string; status: ManualStatus; message?: string }
  /** The answer to every `beat` the table sends: the adapter is there too ("Limits, liveness and lost games"). */
  | { t: "beat" }
  /** To the nudged seat only: answer within `awayInMs`, or the adapter starts answering for you. */
  | { t: "nudged"; by: SeatId; awayInMs: number };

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
  /** Day or night once a card has made it one; null or absent before that. */
  dayNight?: "day" | "night" | null;
  /** Who takes the first turn (CR 103.1), known before mulligans. */
  startingSeat?: SeatId | null;
  /** Manual mode: the table's rule level and whether other players are asked first. Absent at strict: nothing by hand. */
  manual?: { level: "relaxed" | "free"; ask: boolean };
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
  /** This player is the monarch. */
  monarch?: boolean;
  /** This player has the initiative. */
  initiative?: boolean;
  /** Other designations the engine names, shown as given ("City's Blessing"). */
  designations?: string[];
  /** Where this player is in the mulligans; every seat sees everyone's. null outside pregame. */
  pregame?: { state: "deciding" | "bottom" | "kept"; mulligans: number } | null;
  /** Manual mode: what the viewer may do by hand to or as this player. */
  manual?: SeatManualKey[];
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
  /**
   * Printed on the card (for a copy, a transformed card or a token: of what it currently is). Absent or null when the
   * object has no power and toughness, when the printed value is not a number ("*") or when the engine cannot tell.
   */
  basePower?: string | null;
  baseToughness?: string | null;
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
  /** The engine's playable abilities of this object, only when canAct; `key` goes back as `ability` in an act answer. */
  actions?: { key: string; label: string }[];
  /** The face that is not showing of a two-faced, modal, adventure or flip card; absent when hidden. */
  otherFace?: OtherFace;
  /** Manual mode: what the viewer may do to it by hand now. */
  manual?: ManualKey[];
}

export interface OtherFace {
  name: string;
  typeLine: string;
  manaCost: string;
  rulesText: string;
  power: string | null;
  toughness: string | null;
  loyalty: string | null;
}

export interface CardImage {
  /** "custom" for player art. */
  setCode: string;
  collectorNumber: string;
  /** Absolute or site-relative URL. */
  normal: string;
  artCrop: string | null;
  /** The picture of the face `normal` does not show. */
  back: string | null;
  /** Which face `normal` shows, when the card has a `back`. */
  face?: "front" | "back";
}

// ---- Prompts ----

export type PromptBody =
  | { kind: "priority"; canPass: true; passUntil: PassUntil[]; /** The engine lists something to do now other than free mana abilities. */ canRespond?: boolean; /** The player holds priority: never pass this prompt for them. */ held?: boolean; /** Why the seat is asked: which buttons the table shows. Missing from an older bridge. */ flow?: PromptFlow } // act (click a canAct object) or pass; longer passes on offer
  | { kind: "yesNo"; yes: string; no: string; /** "manualApproval": another player asks to act by hand on your things; `source` is the object, null for an action on you. */ purpose?: "manualApproval" }
  | { kind: "pick"; min: number; max: number; objects: ObjectId[]; seats: SeatId[]; optional: boolean; shown: GameObject[]; /** "mulliganBottom": the London mulligan's cards to the bottom, put there in the order given (the last id ends at the very bottom). */ purpose?: "mulliganBottom" } // targets, cards, players; shown = candidates in no visible zone
  | { kind: "choice"; options: { key: string; label: string }[]; min: number; max: number; /** A key may be given more than once, up to `max` keys in all (Confluences). */ repeats?: boolean; /** Option keys worth showing first, best first: the types the chooser's own deck carries. */ suggested?: string[] }
  | { kind: "number"; min: number; max: number }
  | { kind: "mana"; cost: string; payable: ObjectId[]; pool: ManaColor[] } // tap sources or spend from pool
  | { kind: "attackers"; canAttack: ObjectId[]; defenders: (SeatId | ObjectId)[] }
  | { kind: "blockers"; canBlock: ObjectId[]; attackers: ObjectId[] }
  | { kind: "order"; objects: ObjectId[]; shown: GameObject[] } // triggers, blockers, library top
  | { kind: "piles"; piles: ObjectId[][]; shown: GameObject[] } // choose one of the piles
  | { kind: "distribute"; total: number; among: (ObjectId | SeatId)[]; min: number; /** The least the amounts may add up to. Missing: exactly `total`. */ totalMin?: number; /** Per entry of `among`. Missing: `min` to `total` each. */ limits?: { min: number; max: number; start: number }[] }
  | {
      kind: "mulligan";
      handSize: number;
      /** Mulligans taken so far. */
      mulligans?: number;
      /** Cards to put on the bottom if this hand is kept. */
      bottomIfKept?: number;
      /** The next mulligan does not count toward the bottom (the first one in a game of three or more). */
      nextFree?: boolean;
      /** The hand this question is about. */
      hand?: ObjectId[];
    };

/** One prompt at most is open per seat. Every prompt has an id; the answer repeats it. */
export type Prompt = { id: string; text: string; source: ObjectId | null; /** true: `cancel` backs out without penalty. */ cancellable: boolean } & PromptBody;
export type PromptKind = Prompt["kind"];
export type PromptOf<K extends PromptKind> = Extract<Prompt, { kind: K }>;

// ---- Table to adapter ----

export type Answer =
  | { kind: "pass"; until?: PassUntil }
  | { kind: "act"; object: ObjectId; ability?: string; /** Keep priority after this spell or ability is put on the stack. */ hold?: boolean } // play, cast, activate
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
  | { t: "resync" } // ask for a fresh state + prompt
  | { t: "stopPassing" } // cancel every long pass under way
  | { t: "hold"; on: boolean } // hold priority after the next spell
  | { t: "rollback"; turns: number } // 0 = start of this turn, 1 = previous turn; needs priority, the others vote
  | { t: "flow"; hold: boolean } // Hold: on, the seat is asked at every priority; the adapter turns it off at the seat's own first main phase
  | { t: "autoPay"; on: boolean } // off: the adapter asks for every payment instead of tapping free sources itself
  | { t: "manual"; id?: string; action: ManualAction } // an action by hand, followed by `manual` statuses for its id
  | { t: "beat"; here?: boolean } // heartbeat, every 15 to 20 s; here: true = the player says "I am here"
  | { t: "nudge"; seat: SeatId }; // a player: the table is waiting on that seat

// ---- Manual mode (stage 2, docs/play/protocol.md "Manual mode") ----

/** What the viewer may do to an object by hand: `move` to X needs `toX`, `token.copyOf` needs `tokenCopy`, `face` needs `faceDown` / `faceUp`. */
export type ManualKey =
  | "toHand"
  | "toGraveyard"
  | "toExile"
  | "toLibraryTop"
  | "toLibraryBottom"
  | "toBattlefield"
  | "toBattlefieldBack"
  | "toBattlefieldFaceDown"
  | "tap"
  | "untap"
  | "counters"
  | "pt"
  | "control"
  | "tokenCopy"
  | "faceDown"
  | "faceUp"
  | "transform"
  | "flip"
  | "reveal";

/** What the viewer may do by hand to or as a player. */
export type SeatManualKey = "life" | "counters" | "draw" | "mill" | "scry" | "surveil" | "shuffle" | "untapAll" | "token";

export type ManualStatus = "asking" | "queued" | "done" | "refused" | "denied";

export type ManualMoveTo = "hand" | "graveyard" | "exile" | "libraryTop" | "libraryBottom" | "battlefield";

export type ManualAction =
  | { kind: "move"; object: ObjectId; to: ManualMoveTo; tapped?: boolean; faceDown?: boolean; back?: true }
  | { kind: "tap"; object: ObjectId; tapped: boolean }
  | { kind: "untapAll" }
  | { kind: "counters"; object?: ObjectId; seat?: SeatId; counter: string; delta: number }
  | { kind: "life"; seat: SeatId; delta: number }
  | { kind: "pt"; object: ObjectId; mode: "set" | "add" | "reset"; power?: number; toughness?: number }
  | { kind: "control"; object: ObjectId; to: SeatId }
  | { kind: "token"; copyOf?: ObjectId; name?: string; power?: number; toughness?: number; colors?: string; types?: string; count?: number; tapped?: boolean }
  | { kind: "face"; object: ObjectId; down: boolean }
  | { kind: "transform" | "flip" | "reveal"; object: ObjectId }
  | { kind: "draw" | "mill" | "scry" | "surveil"; count: number }
  | { kind: "shuffle" }
  | { kind: "roll"; sides?: number; count?: number }
  | { kind: "coin"; count?: number };

// ---- The adapter ----

/** What the adapter tells the table about its own link, apart from protocol messages. */
export type LinkStatus =
  | "connecting"
  | "open"
  | "closed"
  /** The seat was opened in another tab or device, which took the link: the adapter waits for retry(). */
  | "elsewhere";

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
  /** Optional: opens the link again after it was given up ("elsewhere", "closed"). */
  retry?(): void;
}

export const MANA_COLORS: readonly ManaColor[] = ["W", "U", "B", "R", "G", "C"];
export const PHASES: readonly Phase[] = ["beginning", "main1", "combat", "main2", "ending"];

# Eregion Play protocol, v1

The table UI never talks to a rules engine directly. It talks to an `EngineAdapter` that speaks
the messages below. Each engine (XMage through the bridge, phase through WASM, a mock) gets an
adapter that maps its own state into these shapes. Transport is the adapter's business
(WebSocket, WebRTC, in-page calls); the shapes are the same.

TypeScript source of truth: `frontend/src/lib/play/protocol.ts` (must match this file).

## Ids

All ids are opaque strings. `SeatId` identifies a seat for the whole game. `ObjectId` identifies
one game object (card, token, spell, ability on the stack) and may change when the object
changes zone.

## Adapter to table

```ts
type ServerMessage =
  | { t: "hello"; protocol: 1; you: SeatId | null }        // null = spectator
  | { t: "state"; seq: number; state: TableState }          // full snapshot, replaces the last
  | { t: "prompt"; prompt: Prompt | null }                  // null = nothing asked of you
  | { t: "log"; seq: number; text: string; seat?: SeatId }
  | { t: "error"; code: string; message: string; prompt?: string }   // prompt = id it refers to
  | { t: "over"; winners: SeatId[] };

interface TableState {
  stage: "pregame" | "playing" | "over";   // pregame = mulligans and who starts
  turn: number;                       // 0 in pregame
  phase: "beginning" | "main1" | "combat" | "main2" | "ending" | null;   // null in pregame
  step: string | null;                // engine step name, shown as is; null in pregame
  activeSeat: SeatId | null;          // null in pregame
  prioritySeat: SeatId | null;
  seats: Seat[];                      // in turn order; length 2 or more, never assumed 4
  stack: GameObject[];                // top first
  combat: { attacker: ObjectId; defending: SeatId | ObjectId; blockers: ObjectId[] }[];
}

interface Seat {
  id: SeatId;
  name: string;
  userId: string | null;              // Eregion user, null for guest
  connected: boolean;
  lost: boolean;
  life: number;
  counters: Record<string, number>;   // poison, energy, experience...
  commanderDamage: Record<string, number>;     // key "<owner SeatId>:<commander card name>",
                                               // stable across zone changes
  manaPool: Record<"W" | "U" | "B" | "R" | "G" | "C", number>;
  handCount: number;
  libraryCount: number;
  hand: GameObject[] | null;          // null when hidden from you
  battlefield: GameObject[];
  graveyard: GameObject[];
  exile: GameObject[];
  command: GameObject[];
  sleeve: string | null;              // image URL for this player's card backs; null = Eregion's
  playmat: string | null;             // image URL for this player's side of the table; null = none
}

interface GameObject {
  id: ObjectId;
  name: string;                       // "" when face down and hidden from you
  faceDown: boolean;
  kind: "card" | "token" | "spell" | "ability" | "emblem";
  typeLine: string;
  manaCost: string;                   // "{2}{W}{B}" form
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
  targets: (ObjectId | SeatId)[];     // for stack objects
  isCommander: boolean;
  image: CardImage | null;            // null = draw a plain card frame with the name
  canAct: boolean;                    // you may play or activate this right now
}

interface CardImage {
  setCode: string;                    // "custom" for player art
  collectorNumber: string;
  normal: string;                     // absolute or site-relative URL
  artCrop: string | null;
  back: string | null;
}
```

## Prompts

One prompt at most is open per seat. Every prompt has an `id`; the answer repeats it.

```ts
type Prompt = { id: string; text: string; source: ObjectId | null;
                cancellable: boolean } & (       // true: `cancel` backs out without penalty
  | { kind: "priority"; canPass: true;                        // act (click a canAct object) or pass
      passUntil: ("nextStep" | "stackEmpty" | "endOfTurn" | "myTurn")[] }   // longer passes on offer
  | { kind: "yesNo"; yes: string; no: string }
  | { kind: "pick"; min: number; max: number;                 // targets, cards, players
      objects: ObjectId[]; seats: SeatId[]; optional: boolean;
      shown: GameObject[] }                                   // candidates that are in no visible zone
                                                              // (cards from a library, revealed cards)
  | { kind: "choice"; options: { key: string; label: string }[]; min: number; max: number }
  | { kind: "number"; min: number; max: number }
  | { kind: "mana"; cost: string; payable: ObjectId[];        // tap sources or spend from pool
      pool: ("W" | "U" | "B" | "R" | "G" | "C")[] }
  | { kind: "attackers"; canAttack: ObjectId[]; defenders: (SeatId | ObjectId)[] }
  | { kind: "blockers"; canBlock: ObjectId[]; attackers: ObjectId[] }
  | { kind: "order"; objects: ObjectId[]; shown: GameObject[] }   // triggers, blockers, library top
  | { kind: "piles"; piles: ObjectId[][]; shown: GameObject[] }   // choose one of the piles
  | { kind: "distribute"; total: number; among: (ObjectId | SeatId)[]; min: number }
  | { kind: "mulligan"; handSize: number }
);
```

## Table to adapter

```ts
type ClientMessage =
  | { t: "answer"; id: string; answer:
      | { kind: "pass"; until?: "nextStep" | "stackEmpty" | "endOfTurn" | "myTurn" }
      | { kind: "act"; object: ObjectId; ability?: string }   // play, cast, activate
      | { kind: "yesNo"; value: boolean }
      | { kind: "pick"; ids: (ObjectId | SeatId)[] }
      | { kind: "choice"; keys: string[] }
      | { kind: "number"; value: number }
      | { kind: "mana"; source?: ObjectId; pool?: string; done?: boolean }
      | { kind: "attackers"; attacks: { attacker: ObjectId; defender: SeatId | ObjectId }[] }
      | { kind: "blockers"; blocks: { blocker: ObjectId; attacker: ObjectId }[] }
      | { kind: "order"; ids: ObjectId[] }
      | { kind: "piles"; pile: number }
      | { kind: "distribute"; amounts: Record<string, number> }
      | { kind: "mulligan"; keep: boolean } }
  | { t: "cancel"; id: string }                               // back out of a cast or choice
  | { t: "concede" }
  | { t: "undo" }                                             // request; engine may refuse
  | { t: "resync" };                                          // ask for a fresh state + prompt
```

## Rules

- `SeatId` is the lobby seat number as a string, so table and lobby agree.
- In a `mana` answer, `source` taps one permanent, `pool` spends one mana from the pool, and
  `done: true` asks the adapter to pay the rest automatically; a table may send only that.

- Custom look is a core feature: every card shows the printing or custom art chosen in its
  owner's deck (`GameObject.image`, also in other players' views), every face-down or hidden
  card of a player shows that player's `sleeve`, and each seat's area shows its `playmat`.
  The adapter fills these from the lobby's deck export.

- The open prompt is the authority on who must act. `prioritySeat` is a hint for display.
- A long pass (`until`) ends early whenever the engine needs a real decision from that seat.
- Answers are whole: the table sends all picks, all attackers or all blockers in one answer. An
  adapter whose engine works one step at a time does the stepping itself. When the engine
  refuses part of an answer, the adapter sends `error` and then the prompt again.
- A choice of mode or ability arrives as a `choice` prompt, also when it follows an `act`.
- Prompt ids are made by the adapter; an answer to an id that is no longer open is dropped.
- `commanderDamage`, `Seat.connected`, `Seat.userId` and all `seq` numbers are kept by the
  adapter when the engine does not provide them.

- `state` is always a full snapshot from the receiver's point of view; hidden cards arrive with
  `name: ""`, `image: null`. The table diffs snapshots by `ObjectId` to animate.
- After a reconnect the adapter sends `hello`, then `state`, then the open `prompt`.
- Unknown `step` values, counter names and prompt texts are shown as given.
- An engine that cannot express something here reports it; the lead extends this file. Adapters
  do not invent fields.

## Presence channel

Social signals that never touch game state travel beside the game messages and are relayed by
the adapter without the engine seeing them. First use: each player's avatar, which can walk
onto another seat's playmat, emote, point at a card and knock. The avatar's look is open; the
logic lives in `frontend/src/lib/play/presence/` (types in `types.ts`) and ends in a neutral
pose a renderer draws.

```ts
// table to adapter
| { t: "presence"; act: PresenceAct }
// adapter to table: sender's seat and the adapter's clock added
| { t: "presence"; seat: SeatId; act: PresenceAct; at: number }

type PresenceAct =
  | { kind: "move"; to: SeatId; spot?: { u: number; v: number } }   // 0..1 inside that mat
  | { kind: "home" }
  | { kind: "emote"; id: string }
  | { kind: "point"; object: ObjectId }
  | { kind: "knock" };
```

- The adapter relays to every browser in the room, at most 8 a second per seat, and drops
  oversized messages. Receivers validate again (`sanitizeAct`) and may mute any seat.
- Reactions to the game (charge on attack, flinch on life loss, cheer, fall on losing, ready on
  turn start) are derived by each browser from state changes and are never sent.
- Adapters must ignore and tables must tolerate unknown `t` values.

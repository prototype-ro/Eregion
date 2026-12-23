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
  | { t: "over"; winners: SeatId[] }
  | { t: "flow"; hold: boolean }                            // the seat's Hold switch, see "Hidden steps"
  | { t: "manual"; id: string; status: ManualStatus; message?: string };   // see "Manual mode"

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
  dayNight?: "day" | "night" | null;  // null until day or night has come up in the game
  startingSeat?: SeatId | null;       // who takes the first turn (CR 103.1); null until chosen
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
  monarch?: boolean;
  initiative?: boolean;
  designations?: string[];            // others by the engine's name: "City's Blessing"...
  pregame?: { state: "deciding" | "bottom" | "kept"; mulligans: number } | null;
                                      // opening hand progress, seen by everyone; null outside pregame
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
  basePower?: string | null;          // printed on the card, see Rules; absent or null = not known
  baseToughness?: string | null;
  loyalty: string | null;
  owner: SeatId;
  controller: SeatId;
  tapped: boolean;
  summoningSick: boolean;
  counters: Record<string, number>;
  damage: number;
  attachedTo: ObjectId | null;
  targets: (ObjectId | SeatId)[];     // for stack objects
  source?: ObjectId | null;           // an ability on the stack: the object it comes from
  isCommander: boolean;
  image: CardImage | null;            // null = draw a plain card frame with the name
  canAct: boolean;                    // you may play or activate this right now
  actions?: { key: string; label: string }[];  // with canAct: what the engine offers for it now
                                      // ("Cast X", an ability's text); key goes back as act.ability
  otherFace?: { name: string; typeLine: string; manaCost: string; rulesText: string;
                power: string | null; toughness: string | null; loyalty: string | null };
                                      // the face not showing of a two-faced, adventure or flip card;
                                      // absent when hidden
}

interface CardImage {
  setCode: string;                    // "custom" for player art
  collectorNumber: string;
  normal: string;                     // absolute or site-relative URL
  artCrop: string | null;
  back: string | null;
  face?: "front" | "back";            // with a back: which face `normal` shows
}
```

## Prompts

One prompt at most is open per seat. Every prompt has an `id`; the answer repeats it.

```ts
type Prompt = { id: string; text: string; source: ObjectId | null;
                cancellable: boolean } & (       // true: `cancel` backs out without penalty
  | { kind: "priority"; canPass: true;                        // act (click a canAct object) or pass
      passUntil: PassUntil[];                                 // longer passes on offer
      canRespond?: boolean;                                   // the engine lists something you can do
                                                              // now other than free mana abilities
      held?: boolean;                                         // the player holds priority after a spell
                                                              // (`act.hold`, the `hold` message)
      flow?: "respond" | "main" | "afterCombat" | "combat" | "held" }
                                                              // why the seat is asked, and so which buttons
                                                              // it gets: see "Hidden steps"
  | { kind: "yesNo"; yes: string; no: string }
  | { kind: "pick"; min: number; max: number;                 // targets, cards, players
      objects: ObjectId[]; seats: SeatId[]; optional: boolean;
      purpose?: "mulliganBottom" | "openingHand";            // the London mulligan's bottom cards; the
                                                              // card for an opening-hand action (Leylines)
      shown: GameObject[] }                                   // candidates that are in no visible zone
                                                              // (cards from a library, revealed cards)
  | { kind: "choice"; options: { key: string; label: string }[]; min: number; max: number;
      repeats?: boolean;                                      // a key may be given more than once
      suggested?: string[] }                                  // option keys worth showing first, best first
  | { kind: "number"; min: number; max: number }
  | { kind: "mana"; cost: string; payable: ObjectId[];        // tap sources or spend from pool
      pool: ("W" | "U" | "B" | "R" | "G" | "C")[];
      special?: boolean }                                     // delve, convoke or improvise can pay part:
                                                              // answer { kind: "mana", special: true }
  | { kind: "attackers"; canAttack: ObjectId[]; defenders: (SeatId | ObjectId)[] }
  | { kind: "blockers"; canBlock: ObjectId[]; attackers: ObjectId[] }
  | { kind: "order"; objects: ObjectId[]; shown: GameObject[] }   // triggers, blockers, library top
  | { kind: "piles"; piles: ObjectId[][]; shown: GameObject[] }   // choose one of the piles
  | { kind: "distribute"; total: number; among: (ObjectId | SeatId)[]; min: number; totalMin?: number;
      limits?: { min: number; max: number; start: number }[] }
                                                              // `limits[i]` belongs to `among[i]`. The amounts
                                                              // must add up to between `totalMin` and `total`.
                                                              // Combat damage with trample: the defending player
                                                              // is a row, and a blocker's `min` is its lethal
                                                              // damage.
  | { kind: "mulligan"; handSize: number;
      mulligans?: number; bottomIfKept?: number;              // taken so far; cards to the bottom on a keep
      nextFree?: boolean; hand?: ObjectId[] }                 // next mulligan does not count; the hand meant
);

type PassUntil = "nextStep" | "stackEmpty" | "endOfTurn" | "myTurn"
  | "endStep"                 // to the end step of this turn
  | "nextMain"                // to the next main phase
  | "endStepBeforeMyTurn";    // to the end step of the turn before mine
```

## Table to adapter

```ts
type ClientMessage =
  | { t: "answer"; id: string; answer:
      | { kind: "pass"; until?: PassUntil }
      | { kind: "act"; object: ObjectId; ability?: string;    // play, cast, activate
          hold?: boolean }                                    // keep priority after it (Ctrl/Cmd)
      | { kind: "yesNo"; value: boolean }
      | { kind: "pick"; ids: (ObjectId | SeatId)[] }
      | { kind: "choice"; keys: string[] }
      | { kind: "number"; value: number }
      | { kind: "mana"; source?: ObjectId; pool?: string; done?: boolean;
          special?: boolean }                                 // with the prompt's special: delve/convoke/improvise
      | { kind: "attackers"; attacks: { attacker: ObjectId; defender: SeatId | ObjectId }[] }
      | { kind: "blockers"; blocks: { blocker: ObjectId; attacker: ObjectId }[] }
      | { kind: "order"; ids: ObjectId[] }
      | { kind: "piles"; pile: number }
      | { kind: "distribute"; amounts: Record<string, number> }
      | { kind: "mulligan"; keep: boolean } }
  | { t: "cancel"; id: string }                               // back out of a cast or choice
  | { t: "concede" }
  | { t: "undo" }                                             // request; engine may refuse
  | { t: "resync" }                                           // ask for a fresh state + prompt
  | { t: "stopPassing" }                                      // end every long pass
  | { t: "hold"; on: boolean }                                // keep priority after my next spell
  | { t: "rollback"; turns: number }                          // ask to go back: 0 start of this turn,
                                                              // 1 the one before; needs priority
  | { t: "autoPass"; noResponse: boolean }                    // older tables; accepted and ignored
  | { t: "flow"; hold: boolean }                              // Hold on or off, see "Hidden steps"
  | { t: "autoPay"; on: boolean }                             // off: ask for every payment, never tap
                                                              // free sources for me; default on
  | { t: "manual"; id?: string; action: ManualAction };       // an action by hand, see "Manual mode"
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
- A long pass (`until`) ends early whenever the engine needs a real decision from that seat, and when the seat's
  own turn starts.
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
- `basePower` and `baseToughness` are the values printed on the card, for the table to show a
  creature as raised or lowered against `power` and `toughness`. For a copy, a transformed or
  double-faced permanent and a token they are the printed values of what the object currently
  is. They are null when the object has no power and toughness, when the printed value is not
  a number (`*`, `1+*`) and when the engine cannot tell; a table then falls back to what it
  can see (counters). An adapter never works them out from counters.
- Stage 1 additions (2026-12-15), all optional, still v1: `dayNight`, `startingSeat`,
  `monarch`, `initiative`, `designations`, `pregame`, `actions`, `otherFace`, `CardImage.face`,
  the three new `PassUntil` values, `canRespond`, `held`, the choice's `repeats`, the mulligan prompt's `mulligans`,
  `bottomIfKept`, `nextFree`, `hand`, the pick's `purpose`, `act.hold`, and the messages
  `stopPassing`, `hold`, `rollback`, `autoPass`, `autoPay`. An older table ignores them, an older
  adapter leaves them out (an adapter may ignore the five messages). With no `autoPay` sent the
  adapter keeps paying as before.
- Paying: with `autoPay.on` false the adapter asks for every payment. The table sends it when its
  switch or a cast by hand changes, and before the `act` of a cast by hand. The player's own
  `done: true` answer still pays the rest automatically.
- Passing is the adapter's, by the rule in "Hidden steps" below; it is always on. The `autoPass` message of
  older tables is accepted and ignored, and a table no longer passes a priority prompt by itself. `canRespond`
  still says whether the engine lists something the seat can do now other than free mana abilities. A free mana
  ability costs only {T}, {Q} and mana ("{T}: Add {G}.", "{1}, {T}: Add {U}{B}."); one that sacrifices, discards,
  exiles, pays life or removes counters (Ashnod's Altar, Treasure, Food Chain) is a response (CR 605.3a). Whose
  spell or trigger is on the stack makes no difference.
- Holding priority: `act.hold` or `hold {on: true}` holds priority after the seat's next spell
  or ability. The hold lasts until the seat answers a priority prompt shown while held (that
  prompt has `held: true`); a reconnect does not end it.
- "Choose one or more": the modes come as one `choice` with `max` above 1 (and `min` the least
  number of modes); the answer's `keys` lists them all. "Choose one" stays `min` 1, `max` 1.
  With `repeats: true` (Confluences, CR 700.2d) a key may appear more than once, up to `max`
  keys in all: `["k2", "k2", "k2"]` is the second mode three times. With `min` 0 (modes that
  may all be left out) an answer with no keys chooses none; elsewhere no keys is a cancel.
- Long choices: on a `choice` with 16 or more options the adapter may add `suggested`, at most 8
  option keys: the subtypes most cards in the chooser's own deck and command zone carry, the most
  common first. It is missing when none match. A table shows these first and may keep the full
  list behind a search or a "show all".
- Opening hands: every seat gets its `mulligan` prompt as soon as it sees its hand, without
  waiting for the others. Each decision is on a full seven (London, CR 103.5); after a keep with
  `bottomIfKept` above 0 a `pick` with `purpose: "mulliganBottom"`, `min` = `max` = that number
  and `objects` = the hand follows. The cards go to the bottom in the order given: the last id
  ends up the bottom card. `nextFree` is true for the first mulligan in a game of three or more
  players (CR 103.5c). `Seat.pregame` shows everyone where each seat is: a seat sees its own
  decision at once, the others see it only once the engine, going round in turn order
  (CR 103.5), has asked that seat and been answered.
- A request from another player (a rollback vote) arrives as a `yesNo` prompt with the
  engine's button texts; it is shown before any other prompt of that seat, which comes back
  after the answer. A rollback request reads "<Name> asks to roll back to the start of this
  turn. Allow?" with the asking player's name (the engine's own title names the player asked).
- Sources (2026-12-16): a mana colour choice ("Pick a mana color", a Treasure's "Select a color
  of mana") has `source` = the object whose mana ability is being activated, also a Treasure
  sacrificed for it. An opening-hand action comes as a `pick` with `purpose: "openingHand"`
  (which card), then a `yesNo` ("Put X onto the battlefield?") with `source` = that card.
- Paying automatically: `done: true` pays only with free sources, lands and rocks whose cost is
  only {T} or {Q}; never a Treasure, a Signet or anything else with a further cost. When the
  free sources and the pool can pay all of a new cost of the seat's own spell or ability, the
  adapter pays it without asking and no `mana` prompt is sent; otherwise the `mana` prompt
  goes to the player.
- Library top: Ponder, Index and the like arrive as the engine asks them (one `pick` per
  card, "Select a card to put on top"), not as one `order` prompt; `order` is for triggers.
- Blocks: a blocker may appear in several `blocks` entries, one per attacker it blocks (Palace
  Guard); a block the engine does not take is refused with an `error`, never dropped quietly.
- Away seats: after 60 s without a connection (or the adapter's pass time, if longer) a seat's
  attackers and blockers prompts are answered with none, a `yesNo` with no, and a `pick` or
  modes `choice` that allows nothing with nothing; the game log says so ("Ana is away: no
  blocks."). Required choices wait for the seat or its concession. Refined 2026-12-23, see "Limits, liveness and
  lost games": which `yesNo` gets which answer, and when a connected seat counts as away.
- Face down: a face-down permanent or spell has `power`/`toughness` (2/2 with any changes) for every
  viewer; its controller also gets its `image`. A battle's defense is sent in `loyalty`.
- Numbers: a `number` prompt's `max` is at most 99 when the engine sets no real bound (X costs).
  A `pick` that has nothing to choose and allows nothing is answered by the adapter, not sent.
- Battles: `defenders` lists every battle the seat does not protect, its own Sieges included
  (CR 506.2); `attackers` in a blockers prompt includes attacks on battles the seat protects.
- Text: every text the adapter sends (rules, prompt texts, log lines) has HTML character
  references decoded ("&mdash;" arrives as a dash).
- Versions: a field that is optional and only adds information does not change the protocol
  number. `basePower` and `baseToughness` were added this way (2026-12-15), so this is still
  v1 and `hello.protocol` stays 1: an older table ignores them, an older adapter leaves them
  out. A change that removes a field, makes one required or changes a meaning takes a new number.
- An engine that cannot express something here reports it; the lead extends this file. Adapters
  do not invent fields.

## Hidden steps

A player does not walk through the steps of a turn. They see: my turn, play cards, **Attack** or **End turn**. The
engine still runs every step, so triggers fire; a trigger goes on the stack and is asked about like any spell.
Play flow part 2 (2026-12-23); optional, still v1: an older table ignores `flow` and the `flow` message, an older
adapter leaves them out and ignores the message.

- The adapter decides when a seat is asked for priority. A seat gets a `priority` prompt only when
  (a) the stack is not empty and the seat can respond (`canRespond`),
  (b) it is the seat's own main phase with an empty stack,
  (c) the seat attacks or is attacked, can respond, the stack is empty and a combat trick is possible, or
  (d) the seat has Hold on.
  Every other priority is passed by the adapter or never asked by the engine: untap, upkeep, draw, beginning of
  combat, the combat steps, end of combat, end step, cleanup, and both main phases of another player's turn. The
  other prompts (targets, choices, payments, attackers, blockers, damage) come as before; a defending seat that has
  creatures always gets its `blockers` prompt.
- A `priority` prompt says why it is asked in `flow`, and the table's buttons follow from it:

  | `flow` | When | Buttons |
  |---|---|---|
  | `respond` | something is on the stack and the seat can respond | **OK** = `{ kind: "pass" }`; with two or more objects on the stack also **OK to all** = `{ kind: "pass", until: "stackEmpty" }` |
  | `main` | own turn, first main phase, empty stack, the seat has a creature that could attack | **Attack** = `{ kind: "pass" }`, **End turn** = `{ kind: "pass", until: "endOfTurn" }` |
  | `afterCombat` | own turn, second main phase, empty stack; also the first main phase when the seat has nothing to attack with | **End turn** = `{ kind: "pass", until: "endOfTurn" }` |
  | `combat` | empty stack, the seat attacks or is attacked and can respond: once after attackers are declared, once after blockers are declared, once after first-strike damage when that step exists | **OK** = `{ kind: "pass" }` |
  | `held` | asked only because Hold is on | **OK** = `{ kind: "pass" }` |

  With Hold on the flow is still `respond`, `main`, `afterCombat` or `combat` where that reason holds, and `held`
  everywhere else. `act` answers are as before in every flow.
- **Attack** is a plain pass: the engine goes to combat and sends the seat its `attackers` prompt. When no
  creature can attack after all, nothing is asked and the next prompt is `afterCombat`.
- **End turn** where Attack was offered (`main`) ends the turn without an attack: the adapter answers that
  turn's attackers question with none. The seat is still asked about anything it can respond to on the stack (a
  trigger in its end step), and the turn goes on ending after its answer. From `afterCombat` it is a pass that
  lets an extra combat phase ask for attackers and an extra main phase ask again. It never reaches a later turn.
- "Could attack" is read from the seat's view (an untapped creature without summoning sickness or defender), not
  from the engine. When the engine finds an attacker the view did not promise (a token made at the beginning of
  combat) after End turn from a first main phase shown as `afterCombat`, the `attackers` prompt is sent.
- **OK to all** (`until: "stackEmpty"`): the seat's priorities are passed until the stack is empty, or until an
  object that was not on the stack when it was said is there and the seat can respond; then `respond` again. This
  holds on every player's turn.
- `combat` is asked once at each of its points: after the seat passes it, the same step does not ask again on an
  empty stack. Seats outside the combat, or with nothing to respond with, are passed.
- Hold: `{ t: "flow", hold: true }` asks the seat at every priority (an instant in another player's end step, its
  own upkeep), and ends any long pass of the seat. The adapter answers every `flow` message with the state it now
  has, sends it after the open prompt when a table attaches, and turns Hold off by itself when the seat's own next
  first main phase starts, telling the table with `{ t: "flow", hold: false }`. Hold switched on in the seat's own
  turn at or after its first main phase lasts until the first main phase of its next turn. Turning Hold off passes a
  prompt that was open only because of it. Hold is not `hold` (`{ t: "hold" }`, `act.hold`: keep priority after my
  next spell), which stays as it was and shows as `held: true`.
- The older `PassUntil` values still work for older tables; the new table sends only a plain pass, `endOfTurn` and
  `stackEmpty`. `endStep`, `nextMain` and `endStepBeforeMyTurn` end in a `priority` prompt at the step they name
  (`flow: "held"` where no other flow applies). `endStep` sent in an end step is a plain pass. Every long pass of a
  seat is ended when its own turn starts, and by `stopPassing`.
- A prompt without `flow` (an older adapter) is shown with the buttons a table had before.

## Manual mode

Players may do the small hand actions of a paper table on top of the rules engine, as far as the lobby's rule level
(`ruleLevel`, docs/play/lobby-api.md) allows: `strict` nothing by hand, `relaxed` allowed with the players whose
things an action touches asked first, `free` allowed without asking. Normal play is unchanged and stays
rules-enforced. Stage 2 (2026-12-16); all optional, still v1: an older table ignores the fields and the message, an
older adapter leaves them out and ignores `manual` (a table then offers nothing by hand).

```ts
// Adapter to table
  | { t: "manual"; id: string;                        // the id the table gave the action
      status: "asking" | "queued" | "done" | "refused" | "denied";
      message?: string }                              // why, or what it waits for

interface TableState {
  manual?: { level: "strict" | "relaxed" | "free"; ask: boolean }
                                                      // strict: only dice and coins; ask: others are asked first
}
interface Seat {
  manual?: ("life" | "counters" | "draw" | "mill" | "scry" | "surveil" | "shuffle" | "untapAll" | "token")[]
                                                      // what the viewer may do to or as this player
}
interface GameObject {
  manual?: ManualKey[]                                // what the viewer may do to it by hand now
}
type ManualKey = "toHand" | "toGraveyard" | "toExile" | "toLibraryTop" | "toLibraryBottom" | "toBattlefield"
  | "toBattlefieldBack" | "toBattlefieldFaceDown" | "tap" | "untap" | "counters" | "pt" | "control" | "tokenCopy" | "faceDown"
  | "faceUp" | "transform" | "flip" | "reveal";
// a yesNo prompt may carry purpose: "manualApproval" (another player asks; source = the object)

// Table to adapter
  | { t: "manual"; id?: string; action: ManualAction }
type ManualAction =
  | { kind: "move"; object: ObjectId; to: "hand" | "graveyard" | "exile" | "libraryTop" | "libraryBottom"
      | "battlefield"; tapped?: boolean; faceDown?: boolean; back?: true }
  | { kind: "tap"; object: ObjectId; tapped: boolean }
  | { kind: "untapAll" }
  | { kind: "counters"; object?: ObjectId; seat?: SeatId; counter: string; delta: number }
  | { kind: "life"; seat: SeatId; delta: number }
  | { kind: "pt"; object: ObjectId; mode: "set" | "add" | "reset"; power?: number; toughness?: number }
  | { kind: "control"; object: ObjectId; to: SeatId }
  | { kind: "token"; copyOf?: ObjectId; name?: string; power?: number; toughness?: number;
      colors?: string; types?: string; count?: number; tapped?: boolean }
  | { kind: "face"; object: ObjectId; down: boolean }
  | { kind: "transform" | "flip" | "reveal"; object: ObjectId }
  | { kind: "draw" | "mill" | "scry" | "surveil"; count: number }
  | { kind: "shuffle" }
  | { kind: "roll"; sides?: number; count?: number }
  | { kind: "coin"; count?: number };
```

- A table offers an action only when its key is in the object's or the seat's `manual` list: `move` to X needs
  `toX` (`toBattlefieldFaceDown` with `faceDown: true`, `toBattlefieldBack` with `back: true`), `token.copyOf` needs the object's `tokenCopy`, a named
  token needs the actor's own seat `token`, `face` needs `faceDown` / `faceUp`, `tap` with `tapped: false` needs
  `untap`. Dice and coins (`roll`, `coin`) change nothing in the game and are allowed at every level: a table
  offers them whenever `TableState.manual` is present. At `strict` the adapter sends `manual: { level: "strict",
  ask: false }` and no `Seat.manual` or `GameObject.manual` lists. An adapter without manual mode sends no
  `manual` at all.
- `toBattlefieldBack` comes with `toBattlefield` for a face-up card whose `otherFace` is not an instant or sorcery;
  `back: true` puts it onto the battlefield as that face, and is refused with any other destination or with
  `faceDown`. A table names the face in the entry ("Put onto the battlefield as <otherFace.name>"). The engine may
  still refuse (a flip card's or a split card's other half is no back face).
- Limits the adapter checks: `counters.delta` and `pt` values 1 to 99 (`set` 0 to 99), `life.delta` 1 to 999 either
  way, `count` 1 to 20 for tokens, draw, mill, scry and surveil, dice 1 to 10 at once with 2 to 1000 sides. A
  counter name is up to 24 letters, digits, spaces, `+`, `-`, `/` and `'` ("+1/+1", "loyalty", "poison"). A token
  name is up to 40 characters; `colors` is any of `WUBRGC`; `types` is words ("Artifact Creature - Golem").
- Every action is followed by statuses for its `id` (the adapter makes one when the table gave none) and ends in
  `done`, `refused` (not allowed, or the engine could not do it; `message` says why) or `denied` (a player asked
  refused, did not answer in 60 s, or is away). `asking` comes first when other players are asked; its `message`
  names them. `queued`: the engine does it when the actor next gets priority. A priority prompt shown when the action
  was sent stays open (the engine asks the same again); the table answers it as usual. The result shows in the next
  `state` and in everyone's log, as one line that ends "(manual)"; the engine's own lines for what the action did
  ("Ana loses 3 life") are not sent. What follows from it (triggers, a creature dying) is logged as usual.
- At `relaxed`, an action that touches another player's things (their card as owner or controller, their life or
  counters, giving them control) is asked of them as a `yesNo` prompt with `purpose: "manualApproval"`, buttons
  Allow and Refuse, `source` the object acted on (null for an action on the player), text naming the actor and the
  action ("Rodrigo asks to tap Sol Ring (manual). Allow it?"). It comes after a request already shown.
- Never at any level: anything in a library or on the stack, another player's hand, another player's hidden
  face-down card beyond tapping it or putting counters on it, looking at any library. Draw, mill, scry, surveil,
  shuffle and reveal act on the actor's own cards only.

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
- Social, stage 3 (2026-12-16): the table's pointer is `point`. Its `object` may also be a
  `SeatId`: point at that player. It shows for everyone for about three seconds, on the card or
  the player's name where the receiver can see it, else as a line ("Ana points at Sol Ring").
  Tables send only `point` for now; the other acts are kept for the avatar and are not shown.
  The adapter relays presence to spectators too; a spectator's own presence is dropped.

## Social channel

Talk at the table, spectators and the rematch (stage 3, 2026-12-16). Like presence, none of it
reaches the engine. Optional for an adapter and a table: one without it ignores these types; the
protocol number stays 1. Types: `frontend/src/lib/play/social/types.ts`.

```ts
// table to adapter
| { t: "chat"; text: string }                 // one line, at most 280 characters after cleaning
| { t: "listen"; spectators: boolean }        // a player: also hear spectators (off until sent)
| { t: "rematch"; on: boolean }               // a player, once the game is over: play again or not

// adapter to table
| { t: "chat"; id: number; from: SeatId | null; name: string; text: string; at: number;
    spectator?: true }                        // from null: a spectator said it
| { t: "chatRefused"; reason: "slow" | "long" | "empty"; waitMs?: number }   // to the sender only
| { t: "spectators"; names: string[] }        // who watches, sent on every change and on attach
| { t: "rematch"; status: "idle" | "open" | "starting" | "ready" | "failed";
    votes: SeatId[]; needed: SeatId[];        // who agreed; every seat of the game must
    room?: string;                            // with "ready": the new lobby's code (and room)
    message?: string }                        // with "failed": why, in words for the player
```

- Text is plain text, never markup: the adapter removes control and format characters
  (zero-width, direction overrides), folds white space to one space and trims; the table shows
  it as text. A seat or spectator may send 5 lines in 10 seconds and never two within 300 ms;
  past that, `chatRefused` with `waitMs`. Muting is the receiver's own: a table hides a muted
  seat's lines and pointers and tells nobody.
- A player's line goes to every seat and every spectator. A spectator's line goes to the other
  spectators, and to a player only after that player sent `listen` with `spectators: true`
  (resent after every `hello`; a reconnect starts with it off).
- The adapter keeps the last 80 lines and sends a browser that attaches the ones it may read,
  after `hello`, `state` and `prompt`, followed by `spectators` and, once there is a vote, `rematch`.
- Spectators: a browser that opens with a spectator's pass (the API's
  `POST /api/play/lobbies/{code}/watch`, a ticket with `watch: true` and `seat: -1`) gets
  `hello` with `you: null`, then `state` snapshots made public (every `hand` null, every face-down
  card blank as for another player, `canAct` false, no `actions`) and `prompt: null`, the log,
  presence and `over`. It never gets a prompt. It may send `chat` and `resync`; anything else is
  dropped. A spectator does not start a game: when the room is not running the connection is
  refused with `not_running`. At most 24 spectators per room (`too_many_spectators`).
- Rematch: after `over`, each player may send `rematch` (`on: false` takes it back). When every
  seat agreed, the adapter asks the site for a new lobby with the same seats and decks, started
  (`POST /api/play/bridge/lobbies/{code}/rematch`, bridge only, answers `{ "code": "..." }`;
  the same answer again for the same finished lobby), and sends `ready` with its code. A table
  then opens the new room as it opened this one (players their table, spectators the watch
  page). `failed` clears the votes.

## Limits, liveness and lost games

What keeps one table, one browser or one silent seat from holding up the others (2026-12-23). All of it is additive
and still v1: an older table ignores the new messages and error codes and is treated as before; an older adapter
ignores `beat` and `nudge`.

```ts
// table to adapter
| { t: "beat"; here?: boolean }               // heartbeat, every 15 to 20 s; here: true = the player says "I am here"
| { t: "nudge"; seat: SeatId }                // a player: the table is waiting on that seat

// adapter to table
| { t: "beat" }                               // the answer to every beat: the adapter is there too
| { t: "nudged"; by: SeatId; awayInMs: number }   // to the nudged seat only: answer within awayInMs, or the
                                                  // adapter starts answering for you
```

Close codes of the bridge's WebSocket, each with an `error` of the same `code` sent just before (`message` is text
for the player):

| Close | `error.code` | When |
|---|---|---|
| 4401 | `ticket_refused` | no ticket, a bad, expired or used one |
| 4403 | `origin_refused`, `not_seated` | the page may not connect; the ticket's player has no seat in the game |
| 4404 | `not_running` | a spectator's game is not on this bridge |
| 4408 | `beat_missed` | the table sent beats and then nothing for 100 s |
| 4409 | `replaced` | the seat was opened in another window |
| 4428 | `flooding` | the connection kept sending past its limit |
| 4429 | `too_many_spectators` | 24 already watch |
| 4430 | `too_many_rooms` | the player is already in as many games as one user may be (3) |
| 4431 | `too_many_connections` | too many refused or unproven connections from one address; try again in a minute |
| 4500 | the room's failure (`engine_lost`, `game_lost`, `deck_refused`, ...) | the room cannot go on |
| 4503 | `bridge_full` | the bridge runs as many games as it takes (8); try again later |
| 1013 | none | the browser read too slowly; reconnect |

- Sending: a seat may send 60 messages at once and 20 a second after that, a spectator 12 and 2. Messages past
  that are dropped without an answer; a connection that keeps it up is closed with `flooding`. `resync` is answered
  at most once every 2 s (the ones between are dropped), for seats and spectators.
- Heartbeat: a table sends `beat` every 15 to 20 s and gets `beat` back. Once a table has sent one, 100 s without any
  message from it means its page is gone: the adapter closes the connection (`beat_missed`) and the seat is away
  from the moment it was last heard. A table that never sends `beat` is never judged this way. A table may treat a
  missing `beat` answer as a dead connection and reconnect.
- Sign of life: `answer`, `cancel`, `concede`, `undo`, `stopPassing`, `flow`, `hold`, `rollback`, `manual`, `chat`,
  a `beat` with `here: true`, and attaching. Not `resync`, a plain `beat`, `presence`, `autoPay`, `listen`.
- Nudge: any seated player may send `nudge` about a seat that has a prompt open (its own priority, a choice, a vote,
  its opening hand); not about itself, and at most once every 20 s (`error` with `nudge_refused` otherwise). The
  nudged seat gets `nudged`, and everyone a log line ("Ana nudges Bo."). If that seat then shows no sign of life
  until its oldest unanswered prompt is 90 s old (and at least 15 s after the nudge; `awayInMs` is that time), it
  is away although connected: the away rules below answer for it, counted from that prompt, and it concedes 300 s
  after they started. Any sign of life ends it; a table shows the nudged player an "I am here" control that sends
  `{ t: "beat", here: true }`.
- Away seats, refined: priority is passed after 30 s away; everything else after 60 s (or the adapter's pass time,
  if longer): the opening hand is kept (it was 30 s), attackers and blockers are none, a `pick` or modes `choice`
  that allows nothing gets nothing. A `yesNo` gets: yes when it is the commander's move to the command zone
  ("Ana is away: its commander goes to the command zone."); no answer at all when its `source` is an object the
  away seat controls or owns (its own "may", its own cost: it waits for the player or the concession); no
  otherwise. A vote asked of an away seat (a rollback request) is refused for it after the same 60 s; the asker
  gets `error` with `rollback_refused` and everyone a log line.
- Manual approvals (relaxed tables): a player has one request to the others open at a time, and after one was
  refused or ran out may not ask again for 20 s; the action's status is `refused` with a `message` saying so.
- Lost games: a room lives in the bridge's memory. When a ticket arrives for a lobby whose game had already begun
  and whose room is gone (the engine was lost, the room was closed as idle, the bridge restarted), no new game is
  dealt: the table gets `error` with `game_lost` and the connection is closed (4500). A table shows the message
  and offers the way back to the lobbies; reconnecting will not help. A room is closed as idle only when no
  browser has been attached and the engine has said nothing for the idle time.
- Face-down ids: an object that is face down and hidden from a viewer (`faceDown: true`, `name: ""`) reaches that
  viewer under an `ObjectId` of its own, made for that viewer and that time face down; the adapter reads it back
  in whatever the table sends. So besides a zone change, an `ObjectId` also changes, for the viewers who may not
  look, when a card is turned face down or face up: a table sees one object leave and another arrive in its
  place. Two viewers may hold different ids for the same face-down card; a `presence` pointer at it is translated
  for each receiver. An ability on the stack whose source is face down has `image: null` for everyone but the
  source's controller.
- `/health` of the bridge: `{ "status": "ok" | "engine_unreachable", "protocol": 1 }`, HTTP 200 or 503. Nothing
  else (a development bridge on its own machine adds `rooms`, `engine`, `engineReachable`, `dev`).

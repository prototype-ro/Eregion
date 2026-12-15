## Bridge behaviour as built (XMage)

What `play-bridge` does where `protocol.md` leaves room, after the fix round of 2026-12-15. Written from
the code (`play-bridge/src/main/java/io/eregion/play/bridge/`); file names are given, line numbers are not,
because they move.

### `hello`

- The bridge only attaches a browser to a seat of the lobby, so `hello.you` is always a seat id. There is no
  spectator path (`you: null` is never sent).
- On every attach the bridge reads the lobby again from the Eregion API (not in dev mode; skipped when the last
  read is under 3 s old). A seat whose player is no longer in the lobby gets `error` `not_seated` and close code
  4403, and no `hello`. If that read fails, the attach goes on with what the bridge already knows (Room.java).
- Order on attach and reconnect: `hello`, `state`, `prompt` (the open one, or `prompt: null`), then stored
  notices (errors about decks), then the last 100 `log` lines, then `over` if the game has ended.

### `state`

- `stage` is `"pregame"` while XMage reports no phase or step, then `"playing"`, then `"over"`. In pregame
  `turn` is 0 and `phase`, `step`, `activeSeat` are null.
- `phase` maps XMage's five turn phases; `step` is XMage's step name as text.
- `prioritySeat` is found by XMage's priority player name; null when it matches no seat.
- `seats` is in turn order: XMage's player list read backwards (turns pass that way in XMage). It is the same
  list for every viewer and it does not start with the player who took the first turn; it is a rotation of the
  turn order (StateMapper.java). Checked by QA's script in 2-, 4- and 6-seat games.
- `stack` is in the order XMage lists it; the bridge does not reorder it (whether that is top first was not checked).
- A combat group with no defender left (the attacked planeswalker died) is left out of `combat`.
- For each combat group the group's whole `blockers` list is put on every attacker of the group.
- `Seat.name` is the lobby display name; XMage's internal user names never reach a browser, in any text.
- `Seat.lost` is XMage's "has left". A seat that has left has `handCount` 0.
- A card in exile is listed under the seat XMage lists it under (the player holding it there), with `owner`
  the seat whose deck it came from when the bridge can tell (seen earlier, or only one deck has that name).
- `commanderDamage` is keyed `"<owner seat>:<card name>"`. It is learned from XMage's rules line
  "did N combat damage to player X" on the commander; other wordings are missed.
- `hand` is null for every seat but the viewer's.
- `attachedTo` and `targets` only carry ids that name a seat or an object of the same `state` message. An id
  XMage gives that the viewer is not shown (an Aura in the moment its creature changes zone, a target in a
  hidden zone) becomes `attachedTo: null`, or is left out of `targets`.
- Face-down objects, in every zone (battlefield, stack, exile, graveyard, hand, `shown`): XMage decides who may
  look. To those who may not, the object has `faceDown: true`, `name: ""`, empty type, cost and text, null
  power, toughness, loyalty and image, and `isCommander: false`. To those who may, it has `faceDown: true` and
  XMage's name for it, such as `"Morph: Gathan Raiders"` or `"Foretell: Saw It Coming"`, with the card's image
  (a face-down spell on the stack has no image even for its owner). XMage shows face-down cards to everyone once
  the game has ended, and so does the bridge. Checked with `qa/facedown.mjs`.
- Tokens have `image: null`. Copies of permanents use the copied card's image when it is known.
- Objects outside the battlefield have `tapped: false`, `summoningSick: false`, `damage: 0`, `attachedTo: null`.
- `canAct` is XMage's "can play" mark for the viewer, on any object in any zone.
- `typeLine`, `rulesText`, prompt text and log text are plain text: no HTML, XMage's three-character object
  tags (`[9ad]`) removed, single spaces, no spaces at line ends.
- A spell whose card the bridge cannot yet match has `image: null` and an owner guessed from the only seat known
  to have a card of that name, else the player with priority.
- Emblems and other command objects are `kind: "emblem"` with no image.
- A `state` equal to the last one sent to that browser is not sent again; `resync` and reconnect always send.

### `prompt` general

- Questions come from XMage's `GAME_ASK`, `GAME_SELECT`, `GAME_TARGET`, `GAME_CHOOSE_ABILITY`,
  `GAME_CHOOSE_CHOICE`, `GAME_CHOOSE_PILE`, `GAME_PLAY_MANA`, `GAME_PLAY_XMANA`, `GAME_GET_AMOUNT` and
  `GAME_GET_MULTI_AMOUNT`. `USER_REQUEST_DIALOG` is only written to the bridge log.
- Recognising attackers, blockers, mulligans, trigger order, mana costs and pick counters relies on XMage's
  English message text.
- `source` is an id of the same `state` or null: the object XMage names if the viewer sees it, else the spell
  or ability on the stack that comes from it, else null.
- When XMage asks the same question again while its prompt is still unanswered, the prompt keeps its id and
  nothing is sent.
- When XMage asks the same question again after an answer (targets, mana, and priority after an `act`), the
  answer was not taken: the browser gets `error` code `refused` with `prompt` set to the answered prompt's id,
  then the prompt again under a new id. A mana source or pool colour that changed nothing is no longer offered
  for that payment; a pick is no longer offered after it was refused twice.
- When the same question comes back after a `cancel`, the browser gets `error` `cannot_cancel` with the
  cancelled prompt's id and the prompt comes back with `cancellable: false`.
- If the answer cannot be sent to XMage, the prompt is opened again and the browser gets `error`
  `engine_unreachable` with the prompt id.
- A question asked 25 times in a row to one seat is named in the bridge log.

#### `priority`

- `canPass` is always true and `passUntil` always lists all four values.

#### `yesNo`, `mulligan`

- A `GAME_ASK` whose text starts with "Mulligan" is `mulligan`, with `handSize` the viewer's hand size; every
  other `GAME_ASK` is `yesNo`, labelled from XMage's button texts, else "Yes" and "No".

#### `pick`

- `objects` and `seats` hold only what XMage says can be chosen (its possible targets), not every card of the
  zone. `shown` holds the choosable cards that are in no visible zone (all the cards XMage sends when none is
  marked choosable).
- `min` and `max` come from XMage's counter "(selected x of y, min z)" and count what is still to pick. A
  counter without "of y" ("any number of targets") gives `max` = the number of candidates. Without a counter:
  `max` 1, `min` 1 when XMage requires the pick, else 0.
- `optional` is true exactly when `min` is 0.
- One answer is the whole pick: after the last id is taken the bridge tells XMage "done" itself.

#### `choice`

- `min` is 1 when XMage requires a choice, else 0; `max` is always 1. Ability pickers always have `min` 1.

#### `order`

- Only XMage's "Pick triggered ability" question. `shown` entries for triggers are `kind: "ability"`, named
  after their source card and carrying its image (null for a source that is not a card, such as the monarch).

#### `piles`

- Always two piles. `shown` holds the pile cards that are in no visible zone.

#### `number`

- `min` and `max` are XMage's (the maximum can be 2147483647 for X).

#### `mana`

- `cost` is what follows "Pay " in XMage's text, `""` when it does not read that way.
- `payable`: the viewer's permanents and hand cards that XMage marks playable and that have an ability reading
  like a mana ability whose mana can pay part of the cost (a colour symbol of the cost, or any mana when the
  cost has a generic part; abilities whose mana cannot be read, such as "any color", always count). This is
  read from ability text, so an unusual source can be missing or a useless one present; a useless one earns
  `error` `refused` and leaves the list for the rest of that payment. That includes a source that itself costs
  mana (a Signet, Cabal Coffers): XMage opens a second `mana` prompt for the source's own cost, and when the
  player cancels that one, the first payment comes back without the source.
- `pool` lists one letter per mana in the pool that can pay part of the cost.

#### `attackers`, `blockers`

- `canAttack` and `canBlock` are XMage's lists plus the viewer's creatures already declared in this combat (an
  answer is the whole declaration, so those must be on offer too). `defenders` is built by the bridge: every other player still in
  the game plus the planeswalkers and battles they control. `blockers.attackers` is limited to creatures
  attacking the viewer or the viewer's permanents.

#### `distribute`

- `among` holds object ids read from XMage's per-amount lines; a line that names a player holds that seat's
  id; a line that names neither (mana colours) gets the key `"#i"` (i = its position). `total` is XMage's maximum and `min` its minimum.

#### `cancellable`

- True for `mana`; for `pick` when XMage does not require it or a pick was already taken; for an ability picker
  when one option is "Cancel"; for other choices when not required. False for every other kind, and false after
  a cancel that XMage did not act on.

### `log`

- The last 100 lines are kept and replayed on reconnect. `seq` is one sequence for the room.
- XMage's personal messages go only to their seat. `seat` on a game line is guessed from the name the line
  starts with and may be absent.

### `error`

Codes in use: `ticket_refused`, `not_seated`, `replaced`, `bad_message`, `bad_answer`, `refused`,
`cannot_cancel`, `mana_unpaid`, `undo_refused`, `engine_unreachable`, `engine_message`, `engine_error`,
`engine_lost`, `room_closed`, and the start failures `lobby_unavailable`, `lobby_too_small`, `deck_missing`,
`deck_unknown_cards`, `deck_refused`, `engine_unavailable`, `engine_refused`.

- An error about an answer carries `prompt` (the id of the prompt it is about) and is followed by a prompt.
- Messages that name cards of one player's deck (`deck_unknown_cards`, `deck_refused`, the log line about
  left-out cards) go with the names to that seat only; the other seats get a message without names.
- Close codes: 4401 ticket refused, 4403 not seated, 4409 replaced by another window, 4500 room failed,
  1000 room closed.

### Engine connection

- When a seat's XMage connection drops, the bridge logs that seat in again under the same XMage user (up to
  three times per seat in a game); XMage sends the game and the open question again and the game goes on.
  Browsers are told nothing. Checked with `qa/resilience.mjs`. XMage itself can stand still for up to 60 s
  after a silent drop: when it is in the middle of sending to the dead connection, its game thread waits for
  that send to time out, and nobody is asked anything meanwhile. The game goes on after that. An answer sent
  while the connection is down comes back as `engine_unreachable` with the prompt.
- When that fails, every browser gets `error` `engine_lost` and is closed with 4500. No `over` is sent and no
  result is reported. The lobby stays "started" on the site; the next ticket for it starts a new game from the
  beginning.
- XMage runs at most `maxGameThreads` games at once (10 in its `config.xml`); a game beyond that waits without
  any message.

### `over` and the result

- After XMage's `GAME_OVER` the bridge waits for every seat's end info, at most 15 s, then sends `over`.
  `winners` are the seats XMage's end info marks as winners; if the wait ran out and none is marked, the one
  seat that has not left. `winners` can be empty (everybody conceded).
- The result is posted to the Eregion API and tried again after 2, 5, 10, 20, 40 and then every 60 s for
  `BRIDGE_RESULT_RETRY_MINUTES` (10). A 4xx answer (other than 408 and 429) stops the retries. Every failed try
  and the final outcome are in the bridge log.
- The room stays readable for reconnects for 11 minutes after `over`.

### Players who are away or gone

- `concede` is acted on at once whoever holds priority: XMage only looks at a concession when the player it
  waits for answers, so the bridge wakes that wait with an answer that names nothing. It cannot do that while
  the waiting player is in an ability or mode picker; the concession then takes effect when that player answers
  or times out.
- A seat with no browser attached passes priority by itself (and keeps its hand at a mulligan) once it has been
  away `BRIDGE_ABSENT_PASS_SECONDS` (30), and concedes after `BRIDGE_ABSENT_CONCEDE_SECONDS` (300). Other
  questions wait for the player or for the concession.
- A seat whose player left the lobby on the site concedes. The bridge notices on any attach and every 20 s.

### `presence`

- Relayed to every browser of the room when the sender has sent at most 8 in the current second and `act` is
  at most 2048 characters of JSON; otherwise dropped without an error. `act` is not inspected. `seat` and `at`
  are added by the bridge.

### Answers

- An answer or cancel for a prompt that is no longer open is dropped without an error.
- The answer `kind` must be the prompt's kind (`pass` or `act` for `priority`), else `bad_answer`.
- `pass`: `until` defaults to `nextStep`; an unknown value is a plain pass. `stackEmpty` with an empty stack is
  a plain pass. Longer passes are held until the question is 300 ms old (XMage loses them otherwise).
- `act`: only an object XMage marks playable for the seat is passed on, else `bad_answer`. The `ability`
  field is ignored; XMage asks with a `choice` prompt when the object has several.
- `pick`: every id must be one the prompt offered and there may be at most `max` of them, else `bad_answer`;
  `min` is left to XMage (too few: the prompt comes back).
- `order`: ids XMage does not offer are skipped; the rest are sent in the order given.
- `choice`: the first key is used and must be one of the options; empty `keys` is a cancel.
- `number`: must be within `min` and `max`.
- `mana`: `source` must be in `payable` and `pool` in `pool`, else `bad_answer`. `done: true` on an X payment
  is XMage's own "done". On any other payment the bridge pays the rest itself: one source per XMage question,
  the least flexible first (fewest mana abilities and colours), skipping a source that changed nothing. XMage's
  ability and colour pickers still go to the player during that. When no source is left the browser gets
  `error` `mana_unpaid` and the prompt back. This is a rule of thumb, not a solver: it can tap a land a later
  spell wanted. `cancel` takes the whole spell back, taps included.
- `attackers`, `blockers`: one entry per creature (a creature named twice keeps its last entry). The answer
  replaces what was declared before; an empty list declares none. An impossible attack or block is `refused`
  and nothing of it stays declared. The bridge cannot tell beforehand which attacker a given creature may
  block: `blockers.attackers` lists every creature attacking the viewer. When a creature can block only one
  attacker XMage puts it there without asking; if that is not the attacker answered, the bridge takes the
  block back and answers `refused` "That creature cannot block that attacker."
- `piles`: 0 or 1. `distribute`: amounts are sent in `among` order, missing keys as 0; sums are left to XMage.
- `cancel`: `cannot_cancel` when the prompt is not cancellable.
- `undo`: passed to XMage. When neither the state nor the open prompt has changed 1.5 s later the browser gets
  `error` `undo_refused`.
- `resync`: `state` and the open prompt again; no `hello`, no logs.

### Dev mode

- `--dev` accepts unsigned connections, so the bridge refuses to start with it unless it listens on loopback
  only (`BRIDGE_BIND`, default 127.0.0.1 in dev mode and 0.0.0.0 otherwise), and prints a warning block.
- `/health` asks XMage's port at most once every 5 s.

### Open questions

- A blocker that blocks two attackers cannot be said in one `blockers` answer through this bridge.
- `distribute` over things that are not objects (see the wording asked for `protocol.md`).
- Prompt `source` is a guess from XMage's message text when XMage names several objects.

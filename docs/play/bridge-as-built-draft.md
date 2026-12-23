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
- Tokens: a token that copies a card of a deck shows that deck entry's picture. Any other token gets Scryfall's
  printing of it (TokenArt): searched by name without XMage's " Token" ending in the token set of XMage's set code
  ("C21" gives "tc21"), then by name anywhere; the printing with the same power, toughness and colours wins. Each
  look-up runs once per bridge (misses included), off the room threads, at most one request every 120 ms; until it
  answers the token has `image: null` and the room sends its states again when the answer arrives.
  `BRIDGE_TOKEN_ART=off` turns the look-ups off. Where a "token art style" choice (the deck's own art) will go:
  `TokenArt.Style` and `Table.tokenStyle`; only the official art exists now.
- Copies of permanents use the copied card's image when it is known.
- Objects outside the battlefield have `tapped: false`, `summoningSick: false`, `damage: 0`, `attachedTo: null`.
- `canAct` is XMage's "can play" mark for the viewer, on any object in any zone.
- `typeLine`, `rulesText`, prompt text and log text are plain text: no HTML, XMage's three-character object
  tags (`[9ad]`) removed, single spaces, no spaces at line ends.
- A spell on the stack is matched to its card (the card of that name that just left its owner's view and is not
  behind another spell on the stack), each time the card is cast: a commander cast again from the command zone
  or a card returned to hand and cast again is the same card, with its owner, `isCommander` and deck picture.
- A spell the bridge cannot match (until its owner's view arrives; a copy of a spell; a card nobody saw before it
  was cast) has a guessed owner: the seat that held priority when the spell first showed, when that seat's deck
  has a card of the name; else the only seat whose deck has it; else the seat with priority and `image: null`.
  With a guessed owner the picture is that deck's first entry of the name, or, when that seat has a commander of
  the name and the spell is not a copy, the commander's own picture with `isCommander: true`.
- An ability on the stack is named "<source name> ability" (XMage calls them all "Ability"); "Ability" when the
  source is face down or unknown.
- Emblems, dungeons and planes are `kind: "emblem"` with `typeLine` "Emblem", "Dungeon" or "Plane", XMage's text
  (a dungeon's rooms, the Ring's abilities so far) and Scryfall's printing as the picture when one is found (an
  emblem named "Emblem Chandra" is looked up as type Emblem, subtype Chandra).
- `actions` lists XMage's playable abilities of an object the viewer can act with (`getCanPlayObjects` stats:
  "Cast X", "Play X", an ability's text); the key is the ability's id. `otherFace` is XMage's second face of the
  card (`getSecondCardFace`), absent for hidden and face-down objects. `image.face` says which face `normal` is
  when the deck entry has a back.
- `monarch` and `initiative` are XMage's player flags; `designations` its other designation names. `dayNight` is
  read from the game log ("It has become day/night"): XMage's views do not carry it. `startingSeat` is read from
  the log line "X chooses that Y take(s) the first turn".
- A `state` equal to the last one sent to that browser is not sent again; `resync` and reconnect always send.

### `prompt` general

- Questions come from XMage's `GAME_ASK`, `GAME_SELECT`, `GAME_TARGET`, `GAME_CHOOSE_ABILITY`,
  `GAME_CHOOSE_CHOICE`, `GAME_CHOOSE_PILE`, `GAME_PLAY_MANA`, `GAME_PLAY_XMANA`, `GAME_GET_AMOUNT` and
  `GAME_GET_MULTI_AMOUNT`. `USER_REQUEST_DIALOG` (another player asks to roll back) becomes a `yesNo` prompt
  shown before any other question of that seat; yes sends the dialog's first button action, no its second, with
  the asking user's id, as XMage's own client does. A hand-see request never comes: the bridge tells XMage that
  players do not allow it.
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

- `canPass` is always true and `passUntil` lists all seven values. `canRespond` is true when XMage lists
  anything the seat can do now other than a free mana ability: an ability whose text has ": Add" and whose cost
  (before the first colon) is only {T}, {Q}, mana symbols and commas. A mana ability that sacrifices, discards,
  exiles, pays life or removes counters (Ashnod's Altar, Phyrexian Altar, Treasure, Food Chain, KCI) counts as a
  response (CR 605.3a), also under split second. The same rule as the table's (priority.ts `freeManaCost`).
  XMage only sends the abilities' texts, cut at 50 characters; a text cut before its colon counts as a response.
  The bridge runs in its own process and cannot reach XMage's cost objects.
- `held` is true while the seat holds priority (`act.hold` or `{t:"hold", on:true}`); a table never passes
  such a prompt. The hold lasts until the seat answers a priority prompt shown while held, survives a reconnect,
  and a later `autoPass` message never passes over it. Toggling `hold` re-sends the open priority prompt with
  the new `held`.
- Smart passing (on unless `BRIDGE_SMART_PASS=off`):
  - after casting a spell or activating a non-mana ability the caster passes at once, unless they hold priority:
    XMage's own user settings "pass priority after cast / activation" are on, and `act.hold` or `{t:"hold"}`
    sends XMage's HOLD_PRIORITY;
  - with something on the stack and nothing but free mana abilities in XMage's playable list, the seat is passed
    for and gets a log line only it sees, "Passed: nothing to respond with.", when its `autoPass.noResponse` is on
    (default) and it does not hold priority. Whose spell or trigger is on the stack makes no difference. The
    bridge log names every such pass and what XMage listed (`seat N passed for (...)`). A prompt still open on
    the table is closed (a null prompt) when the bridge passes for the seat.
  - It never passes a seat for which XMage lists a playable spell or non-mana ability: removal in the beginning
    of combat, a flash creature in declare attackers, a flashback card in the graveyard, a sacrifice outlet and a
    commander with flash all stopped the player in QA (2026-12-15). With an empty stack the table decides, from
    `canRespond` and the player's stops.
- XMage asks each seat every time it holds priority: in upkeep, draw, both main phases, beginning of combat,
  declare attackers, declare blockers, combat damage, end of combat and the end step, on every player's turn
  (XmageSession.tableStops: all of XMage's per-step stops on). XMage has the declare attackers step, with its
  priority, also when nobody attacks; declare blockers and combat damage only when somebody does. With an empty
  stack that is 8 priority prompts per seat in a turn without an attack and 10 with one; which of them pass by
  themselves is the browser's choice. Untap and cleanup have none.
- The long passes are XMage's own and do not depend on those stops: `stackEmpty` ends at the same step with the
  stack empty; `endOfTurn` at the next turn's upkeep, or earlier when something goes on the stack; `myTurn` at
  the passer's upkeep. XMage ends any of them at declare attackers when the passer is attacked and has a
  creature that can block.

#### `yesNo`, `mulligan`

- A `GAME_ASK` whose text starts with "Mulligan" is a mulligan question (see Opening hands below); every other
  `GAME_ASK` is `yesNo`, labelled from XMage's button texts, else "Yes" and "No".

#### Opening hands

XMage asks the players in turn order (each waits for the ones before) and its London mulligan has a player put
cards on the bottom right after every new seven, before deciding about it. The bridge puts the questions in the
rules' order and answers XMage from what the players chose (`Mulligans`):

- Every seat gets its `mulligan` prompt (the bridge's own, id `<seat>-m<n>`) as soon as it sees a hand, whatever
  XMage is doing with the other seats. The answer is kept; XMage's question is answered from it at once, or held
  until the player answers.
- After a mulligan XMage deals a fresh seven and asks for a card to put on the bottom: that question is held and
  the player decides on the new seven. Mulligan again: XMage's bottom question is answered with any card (that
  hand is shuffled back into the library, so the log's "puts a card on the bottom" changes nothing). Keep:
  the player picks the cards once (`pick`, `purpose: "mulliganBottom"`, from the seven) and XMage's questions are
  answered with them in that order.
- Free mulligans: XMage's table option, set to 1 in a game of three or more players and 0 for two (CR 103.5c).
- `Seat.pregame` (deciding / bottom / kept, mulligans taken) is in every seat's state during pregame. A seat
  sees its own decision at once. The others see it in XMage's turn order (CR 103.5): mulligans and a keep only
  once XMage has asked that seat and the bridge has answered, "bottom" only while XMage waits on that seat.
- A seat away for `BRIDGE_ABSENT_PASS_SECONDS` keeps its hand (and bottoms its first cards); a connected player
  is never decided for.
- QA (2026-12-15): two seats, seat 0 mulligans twice answering after 3 s, seat 1 keeps at once: both asked within
  15 ms of each other, every decision on 7 cards, then one pick of 2 from 7, hand 5. Three seats: first
  mulligan logged "mulligans for free", second "down to 6", one pick of 1 from 7, hand 6.

#### Start of the game

In XMage's order, as QA saw it:
1. Who starts (CR 103.1): XMage picks a random player, who chooses the starting player (a `pick` of seats).
2. Companion (103.2b): not offered; XMage 1.4.63's Commander deck checks take no companion. Unverified.
3. Commanders start in the command zone (103.2c, 903.6): seen in every seat's `command`.
4. Life 40 (903.7) and seven cards each: seen.
5. Mulligans (103.5, 103.5c): see Opening hands.
6. Opening-hand actions (103.6: Leylines, Gemstone Caverns, Chancellor reveals): XMage asks each player in turn
   order after the mulligans ("Put X onto the battlefield?" arrives as `yesNo`). Not covered by QA yet.
7. First draw (103.8): in a two-player game the starting player skips it. The bridge plays two seats as
   "Commander Two Player Duel" (same Commander rules, commander damage 21, deck type "Variant Magic - Commander")
   because XMage's "Commander Free For All" lets the starter draw; three or more seats stay on the free-for-all,
   where nobody skips it (103.8c). Freeform uses "Freeform Unlimited Commander", which tells the two apart itself.
   QA: two seats, starter had its kept 7 at the end of turn 1; three seats, starter had 8.

#### `pick`

- `objects` and `seats` hold only what XMage says can be chosen (its possible targets), not every card of the
  zone. `shown` holds the choosable cards that are in no visible zone (all the cards XMage sends when none is
  marked choosable).
- `min` and `max` come from XMage's counter "(selected x of y, min z)" and count what is still to pick. A
  counter without "of y" ("any number of targets") gives `max` = the number of candidates. Whether no further
  pick is allowed is XMage's "Done" button (option `UI.right.btn.text`, set only when the picks so far meet the
  target's minimum): with it `min` is 0, without it at least 1. (XMage marks targets chosen while casting as not
  required for human players, so `required` alone made Lightning Bolt's target look optional.) Without a counter
  or that option: `max` 1, `min` 1 when XMage requires the pick, else 0.
- A pick outside casting or activating (a choice while a spell resolves, a trigger's target) is never
  `cancellable`: XMage's "no" there is a real choice, offered as a pick with `min` 0. The room follows a cast
  by the stack (top first): the first new spell or ability on top after the act is the one being cast; anything
  else new on top (a cast trigger, a death trigger from a sacrifice cost) ends the cast, so its targets are never
  cancellable and never answered for the player.
- Cancelling a cast at a pick XMage counts as done (any number of targets, none chosen): XMage would go on and
  cast it with no targets. The bridge answers XMage's following questions of that cast with its own way out
  (the payment is refused, which puts the card back and undoes the mana and life spent). It never answers a
  target XMage requires (it would ask again forever) and stops when the same question comes back; the player is
  then shown it with `cannot_cancel` "This cannot be cancelled here." Cancel is offered at a spell's own
  optional target only when a payment is still to come: not for a spell cast for free (XMage's view of it on the
  stack is marked paid) nor with mana in the pool (XMage pays from the pool without asking). QA: Clever
  Concealment cancelled at its target stayed in hand with every land untapped (before the fix it went to the
  graveyard with four lands tapped).
- "Choose one or more" (XMage's mode picker "Choose mode (selected 0 of N, min M)" with N above 1) is one
  `choice` with `min` M and `max` N; the room gives XMage the chosen modes one at a time and then "Done". A
  "choose one" and modes paid with paws keep XMage's one question at a time. XMage's own "Cancel" entry is not
  listed as an option; it is the prompt's cancel.
- Repeatable modes (CR 700.2d, "You may choose the same mode more than once", read from the spell's rules on the
  stack): the choice has `repeats: true` and `max` N even with fewer options; a key given three times is fed to
  XMage three times (XMage keeps such a mode on offer). Where XMage offers "Done" before any mode is chosen
  (min 0, or modes that may all be left out) the choice has `min` 0 and no keys chooses none. A queued mode
  XMage no longer offers stops the feeding: the player gets `refused` and XMage's next question.
- A pick answer is checked against `min` and `max` and for repeated ids (`bad_answer` "Choose at least N
  here.").
- `optional` is true exactly when `min` is 0.
- One answer is the whole pick: after the last id is taken the bridge tells XMage "done" itself.

#### `choice`

- `min` is 1 when XMage requires a choice, else 0; `max` is always 1. Ability pickers always have `min` 1.
- XMage's "Choose spell or ability to play" picker with a single entry is answered by the bridge and never
  shown: that picker has no cancel, so one entry is no choice. Pickers with other texts (modes, which half to
  cast) are always shown, also with one entry.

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
- Sending (2026-12-23, B1): every browser has its own outbound queue (Outbox.java) and a writer off the room's
  thread, so a browser that reads slowly holds up only itself. Frames go out in the order they were made and none
  is dropped, except that a `state` not yet written is replaced, in its place, by a newer one. More than 2000
  frames waiting closes that connection with 1013 (the browser reconnects and gets hello, state, prompt). A close
  the browser does not take within 10 s is cut.
- Engine views (B1): a game update whose engine message id is below the last one applied for that seat is not
  applied (ViewGuard.java, XMage's own client rule plus update against update). Questions, game start and end and
  messages are always handled; a late personal message is shown without its old view.
- A `distribute` answer is checked against the prompt's `limits`, `totalMin` and `total`; a split outside them
  gets `bad_answer` with a sentence and the prompt again (XMage would quietly use its own default split).
- A message the bridge cannot use gets `bad_message`; for an `answer` or `cancel` the prompt the seat has now
  follows, also when the failed answer had already closed it.
- An `act` is checked against the seat's newest view (what is playable changes after an undo with no new prompt).
- A payment the bridge started by itself stops (the prompt is shown) when the seat's `autoPay` goes off or the
  seat is no longer casting or activating; the player's own `done: true` goes on either way.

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

### Public address

- With `EREGION_PLAY_TUNNEL_METRICS` (cloudflared's metrics, read every 15 s at `/quicktunnel`) or
  `EREGION_PLAY_PUBLIC_URL` set, the bridge announces where browsers reach it with
  `PUT /api/play/bridge/address` on start, within 15 s of a tunnel address change, and every 5 minutes;
  failures are retried after 5 s, doubling up to 5 minutes. Not in dev mode. The API sends the address
  with each ticket (`bridgeUrl`, `bridgeState`, see lobby-api.md); the messages on the socket are unchanged.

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
- A seat with no browser attached passes priority by itself (and keeps its hand at a mulligan, see Opening hands) once it has been
  away `BRIDGE_ABSENT_PASS_SECONDS` (30), and concedes after `BRIDGE_ABSENT_CONCEDE_SECONDS` (300). Once it is
  away that long, each priority question is passed the moment it is asked (a turn of eight stops takes about
  0.1 s). Other questions (a discard at cleanup among them) wait for the player or for the concession.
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
- `act`: only an object XMage marks playable for the seat is passed on, else `bad_answer` ("That cannot be played
  or used now."; QA: a sorcery sent during the opponent's turn). `ability` must be one of the object's `actions`
  keys; XMage's ability picker for that object is then answered with it. `hold: true` sends HOLD_PRIORITY first.
- `stopPassing` sends PASS_PRIORITY_CANCEL_ALL_ACTIONS; `hold` HOLD_PRIORITY / UNHOLD_PRIORITY; `rollback`
  ROLLBACK_TURNS with `turns` (0 to 3). XMage takes a rollback only from the player with priority and asks every
  other player (USER_REQUEST_DIALOG); its refusals arrive as engine messages in the log. `autoPass` sets the
  seat's no-response passing.
- Long passes: `endStep`, `nextMain` and `endStepBeforeMyTurn` are XMage's PASS_PRIORITY_UNTIL_TURN_END_STEP,
  _UNTIL_NEXT_MAIN_PHASE and _UNTIL_END_STEP_BEFORE_MY_NEXT_TURN.
- `pick`: every id must be one the prompt offered and there may be at most `max` of them, else `bad_answer`;
  `min` is left to XMage (too few: the prompt comes back).
- `order`: ids XMage does not offer are skipped; the rest are sent in the order given.
- `choice`: the first key is used and must be one of the options; empty `keys` is a cancel. For a several-mode
  choice all keys are used: different, known, between `min` (at least 1) and `max`, else `bad_answer`.
- `number`: must be within `min` and `max`.
- `mana`: `source` must be in `payable` and `pool` in `pool`, else `bad_answer`. `done: true` on an X payment
  is XMage's own "done". On any other payment the bridge pays the rest itself, one step per XMage question:
  first mana floating in the pool that can go to the cost (colourless first; XMage puts a colour on a symbol of
  that colour before a generic part), then one source at a time, the least flexible first (fewest mana abilities
  and colours), skipping a pool colour or source that changed nothing. XMage's ability and colour pickers still
  go to the player during that. When neither pool mana nor a source is left the browser gets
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

### Manual mode (stage 2, 2026-12-16, built, protocol addition proposed)

Players may do the small hand actions of a paper table on top of the rules engine, as far as the host's rule
level allows. Normal play is unchanged and stays rules-enforced.

How it runs:

- Engine side: `play-engine-ext/` builds `eregion-manual-1.4.63.jar`, a subclass of XMage's human player
  (`io.eregion.xmage.manual.EregionHumanPlayer`) put in the server's `plugins/` folder and named for the "Human"
  player type in `config/config.xml`. The XMage server itself is not changed. The bridge sends each action as
  the data of a player action XMage's own player ignores (`CLIENT_REPLAY_ACTION`), text
  `eregion-manual:1;id=..;kind=..;...`. The player keeps it until its priority: at once when its priority
  question is open (the wait is woken), otherwise when it next gets priority. It is then done on the game
  thread as an ordinary game action (zone changes with their events, counters, effects of custom duration), and
  `priority()` returns "acted", so XMage does what it does after any action: simultaneous events, continuous
  effects, state-based actions, triggers, and priority for everyone again before the stack resolves or the step
  ends. A failed action is rolled back to a bookmark taken just before it. The engine announces each action to
  every player ("Rodrigo moves Sol Ring from graveyard to its owner's hand (manual)") and answers the actor with a
  personal message `eregion-manual-reply:1;id=..;ok=..;message=..` that the bridge never shows as a log line.
  XMage's own lines for what the action does ("Ana loses 3 life", "puts Forest onto the Battlefield") come
  between two game-log marks, `eregion-manual-log:1;begin=<id>` and `end=<id>`; the bridge drops the marks and what
  lies between (if an end never comes it stops dropping after two minutes), so each action is one "(manual)" line.
  An action on no object (life, draw, a new token) has a source with no object, so no card is named as its source.
- Bridge side: `Manual.java` (what each object offers, checks, who is asked), `ManualWire.java` (the text form),
  a section "manual actions" in `Room.java` (hooks marked `manual:`). The bridge checks every action against the
  state the player last received, so an id the player cannot see is refused before anything reaches the engine;
  the engine checks again.
- Switch: `BRIDGE_MANUAL_ENGINE=on` says the XMage server has the extension, `off` that it has not. Left out, the
  bridge works it out: on only when the engine is on this machine and the server folder its XMage jars come from
  has the extension installed (jar in `plugins/`, class in `config/config.xml`); a server elsewhere (the PC's
  containers) needs `on` said outright. Off, every table plays strict whatever its lobby says. The bridge prints
  which it is as it starts. The level comes from the lobby (`ruleLevel`) at the start and is fixed for the
  game; missing means strict.

Levels:

- `strict`: nothing by hand; the state carries only `manual: {level: "strict", ask: false}` (no seat or object
  lists); a `manual` message is refused, except dice and coins, which change nothing in the game.
- `relaxed` (the default for new lobbies): allowed; when the action touches another player's things (their
  card, as owner or controller; their life or counters; giving them control) those players are asked first with
  a `yesNo` prompt (`purpose: "manualApproval"`, buttons Allow / Refuse, `source` the object). Anyone refusing, or
  no answer in 60 s, denies it; a player who is away (no browser, conceded) cannot be asked, so it is denied at
  once. Approvals wait behind a request already shown; XMage's own requests behave as before.
- `free`: allowed, nobody asked.

Never at any level: anything in a library or on the stack, another player's hand, another player's hidden
face-down card beyond tapping it or putting counters on it, looking at any library. Draw, mill, scry, surveil,
shuffle and reveal act on one's own cards only. Hidden-to-hidden moves are logged without the card's name ("moves a
card from hand to the top of its owner's library").

Actions built (engine kind = protocol kind):

| kind | what | notes |
|---|---|---|
| `move` | object to `hand`, `graveyard`, `exile`, `libraryTop`, `libraryBottom`, `battlefield` (`tapped`, `faceDown`) | always to the owner's zone; face down onto the battlefield is a manifest (2/2); from hand, battlefield, graveyard, exile, command zone (own commander) |
| `tap` | tap or untap (`tapped`) | |
| `untapAll` | untap everything the actor controls | |
| `counters` | `counter` (any name, letters/digits/+/-) `delta` +-1..99 on an `object` (battlefield, exile) or a `seat` (poison, energy...) | |
| `life` | `delta` +-1..999 on a `seat` | |
| `pt` | `mode` `set` (base P/T, layer 7b), `add` (+X/+Y, 7c), `reset` (ends the manual ones) | until reset; toughness 0 dies by SBA |
| `control` | give control of a permanent `to` a seat | until it leaves |
| `token` | `name` with optional `power`/`toughness`/`colors`/`types`, `count` 1..20, `tapped`; or `copyOf` an object | a name XMage knows as a token (Treasure, Food, Clue...) makes that token with its abilities |
| `face` | `down` true/false on a battlefield permanent the actor controls | down = manual face-down 2/2; double-faced cards cannot |
| `transform`, `flip` | when the engine says the permanent can | |
| `draw`, `mill`, `scry`, `surveil` | `count` 1..20 | scry and surveil ask through the usual prompts |
| `shuffle` | the actor's library | |
| `reveal` | a card from the actor's hand, shown to all in the log | |
| `roll`, `coin` | `sides` 2..1000, `count` 1..10 | by the bridge, logged to all; at every level |

Deferred: move to the command zone, look at the top X of one's library, draw from the bottom, meld, notes on
cards, arrows, emblems, phasing out, moving a card to another player's library or hand, card copies (non-token).

Proposed addition to `protocol.md` (for the lead; the bridge already sends it when the level is not strict):

```ts
// Adapter to table
  | { t: "manual"; id: string;                        // the id the table gave the action
      status: "asking" | "queued" | "done" | "refused" | "denied";
      message?: string }                              // why, or what it waits for
interface TableState {
  manual?: { level: "relaxed" | "free"; ask: boolean } // absent at strict: no manual actions
}
interface Seat {
  manual?: ("life" | "counters" | "draw" | "mill" | "scry" | "surveil" | "shuffle" | "untapAll" | "token")[]
                                                      // what the viewer may do to or as this player
}
interface GameObject {
  manual?: ManualKey[]                                // what the viewer may do to it by hand now
}
type ManualKey = "toHand" | "toGraveyard" | "toExile" | "toLibraryTop" | "toLibraryBottom" | "toBattlefield"
  | "toBattlefieldFaceDown" | "tap" | "untap" | "counters" | "pt" | "control" | "tokenCopy" | "faceDown"
  | "faceUp" | "transform" | "flip" | "reveal";
// a yesNo prompt may carry purpose: "manualApproval" (another player asks; source = the object)

// Table to adapter
  | { t: "manual"; id?: string; action: ManualAction }
type ManualAction =
  | { kind: "move"; object: ObjectId; to: "hand" | "graveyard" | "exile" | "libraryTop" | "libraryBottom"
      | "battlefield"; tapped?: boolean; faceDown?: boolean }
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

Rules proposed with it: a table offers an action only when its key is in the object's or seat's `manual` list
(`move` to X needs `toX`, `token.copyOf` needs `tokenCopy`, `face` needs `faceDown`/`faceUp`). Every action gets
statuses ending in `done`, `refused` or `denied`; `queued` means the engine does it when the player next gets
priority. A priority prompt shown when the action was sent stays open (the engine asks the same again); the table
answers it as usual. The result shows in the next `state` and in everyone's log.

### Open questions

- A blocker that blocks two attackers cannot be said in one `blockers` answer through this bridge.
- XMage asks "Select blockers" whenever the defender has an untapped creature, even when none can block the
  attackers (Lions against flyers). Telling which can would be deciding legality, so the prompt stays.
- Repeatable modes are recognised by the rules text of the spell on the stack; a modal activated or triggered
  ability with repeatable modes and no such text would not get `repeats`.
- `distribute` over things that are not objects (see the wording asked for `protocol.md`).
- Prompt `source` is a guess from XMage's message text when XMage names several objects.

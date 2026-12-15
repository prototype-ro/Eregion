## Bridge behaviour as built (XMage)

### `hello`

- The bridge only attaches a browser to an existing seat, so it always sends `hello.you` as a seat id; the spec's `you: null` spectator path is never produced by this bridge (Room.java:352-397, 376-380).
- No spectator seat or connection type exists in the room; there is no code path that attaches a client without a seat number and user check (Room.java:352-364).

### `state`

- `stage` is `"pregame"` whenever XMage reports phase or step as null, not only during mulligans/who-starts; otherwise `"playing"` or `"over"` (StateMapper.java:96-97).
- `turn` is forced to 0 in pregame (StateMapper.java:98).
- `phase` and `step` are both nulled together when either XMage phase or step is null; they never appear independently in pregame (StateMapper.java:99-100).
- `phase` is mapped from XMage's `TurnPhase` only for the five named phases (StateMapper.java:134-142).
- `step` is the raw XMage step name from `getStep().toString()` (StateMapper.java:100).
- `activeSeat` is null in pregame, otherwise resolved from XMage's active player id (StateMapper.java:101).
- `prioritySeat` is resolved by XMage priority player name, and is null when the name does not match a seat (StateMapper.java:102).
- `seats` is sent in the order of XMage's `getPlayers()`; the bridge does not reorder it into lobby turn order (StateMapper.java:104-106).
- The `stack` is sent in the order of `gv.getStack().values()` with no reversal; whether that is top-first depends entirely on XMage's map iteration (StateMapper.java:110-114).
- For each combat group, the same full group `blockers` array is copied onto every attacker in that group; blockers are not split per attacker (StateMapper.java:116-128).
- `Seat.id` is `seatOfPlayer` if bound, otherwise `seatOfName(p.getName())` (StateMapper.java:144-147).
- `Seat.name` comes from `SeatMeta.displayName` when available, not from XMage's player name (StateMapper.java:153-154).
- `Seat.userId`, `Seat.sleeve` and `Seat.playmat` are metadata from the lobby/table and are null when absent (StateMapper.java:155, 181-182).
- `Seat.lost` is XMage's `PlayerView.hasLeft()` (StateMapper.java:157).
- `commanderDamage` is keyed by `<ownerSeat>:<card name>` and is aggregated by that key; two same-named commanders from the same owner would be merged (StateMapper.java:161-166).
- Commander damage is learned only by parsing XMage rules lines matching `"did N combat damage to player X"`; any other wording is missed (StateMapper.java:77-90; Texts.java:21-22, 77-79).
- `manaPool` is always the flat W/U/B/R/G/C counts from XMage's `ManaPoolView` (StateMapper.java:169-177).
- A seat's `hand` is JSON null for every seat except the exact viewer; because there is no spectator path, this is never nulled for a spectator (StateMapper.java:184-192).
- `graveyard`, `exile`, and `command` are always included as arrays, with cards in them represented by the generic card path (StateMapper.java:200-212, 216-222).
- Face-down battlefield cards are hidden only when the viewer does not control them; a face-down permanent you control is sent with its name and image (StateMapper.java:273-283).
- Token `image` is always null; copy permanents use `images.peek`; regular permanents use `images.imageFor` (StateMapper.java:275-282).
- Generic non-battlefield/non-stack cards always have `tapped: false`, `summoningSick: false`, `damage: 0`, and `attachedTo: null`; only battlefield permanents fill real values (StateMapper.java:360-364; 286-289).
- `power` and `toughness` are sent only when not hidden and XMage `isCreature()` or `showPT()` is true; otherwise they are null (StateMapper.java:354-356).
- `loyalty` is sent for all card-like objects as XMage's value or null (StateMapper.java:357).
- `canAct` is taken directly from `gv.getCanPlayObjects().containsObject(...)` on each object, including cards in hand, graveyard, command, and stack objects (StateMapper.java:374, 400).
- `rulesText` is always the joined rules text run through `Table.display`, so it is converted from HTML-looking text to plain text with XMage usernames replaced (StateMapper.java:404-406; Texts.java:25-33).
- `shownCard` guesses an unknown owner first by whether the viewer has a card with that name, then by `onlySeatWithCard(c.getName())`; if still unknown it assigns the viewer and gives no image (StateMapper.java:251-260).
- Stack abilities take owner and controller from knowledge learned for the source card, with `fallbackSeat` guesses when unknown (StateMapper.java:295-314).
- Stack spells that are not yet matched to a known card have their owner guessed by the only seat known to have a card with that name; if not found, holder is `fallbackSeat` and image is null (StateMapper.java:316-330).
- `fallbackSeat` guesses the priority player name, then the active player, then the first seat (StateMapper.java:333-342).
- Non-card command objects are always emitted as `kind: "emblem"` with empty type/mana/power/toughness/loyalty, no image, no counters, no damage, and no targets (StateMapper.java:378-401).
- `visibleIds` includes hand, battlefield, graveyard, exile, command, and stack, but not library or other prompt-only revealed cards (StateMapper.java:408-421).
- `state` messages are suppressed when the serialized snapshot is unchanged from the last one sent; `resync` and reconnect force a resend (Room.java:623-631).
- Learning new object ownership/control from one seat's view can cause the bridge to immediately push fresh `state` to the other seats (Room.java:607-621).

### `prompt` general

- Questions are only recognized for the XMage methods `GAME_ASK`, `GAME_SELECT`, `GAME_TARGET`, `GAME_CHOOSE_ABILITY`, `GAME_CHOOSE_CHOICE`, `GAME_CHOOSE_PILE`, `GAME_PLAY_MANA`, `GAME_PLAY_XMANA`, `GAME_GET_AMOUNT`, and `GAME_GET_MULTI_AMOUNT` (Prompts.java:87-93).
- `USER_REQUEST_DIALOG` is never passed to the table as a prompt or error; it is only printed on the bridge stdout (Room.java:601-602).
- Prompt `text` is the HTML message cleaned of tags/entities and with XMage usernames replaced; raw XMage HTML is not forwarded (Prompts.java:196, 46-47; Texts.java:25-33).
- Prompt `source` is parsed first from `options["secondMessage"]`, then from the first `object_id='...'` occurrence in the message; messages with multiple object ids may pick the wrong source (Prompts.java:197-201; Texts.java:35-41).
- Detection of attackers, blockers, mulligans, triggered-ability ordering, mana cost, and selected counts all relies on English XMage message text (Prompts.java:69-83, 208-209; Texts.java:20-22, 44-56, 77-79).

#### `priority`

- `priority` prompts always set `canPass: true` (Prompts.java:228-229).
- `passUntil` is always exactly `["nextStep","stackEmpty","endOfTurn","myTurn"]`, regardless of whether XMage actually permits each long pass in the current situation (Prompts.java:230-235).

#### `yesNo`

- `yesNo` labels come from XMage options `UI.left.btn.text` and `UI.right.btn.text`, with fallback `"Yes"` and `"No"` (Prompts.java:212-214).

#### `mulligan`

- A `GAME_ASK` whose cleaned text starts with `"Mulligan"` becomes `mulligan`; all other `GAME_ASK` prompts become `yesNo` (Prompts.java:207-216).
- `mulligan.handSize` is `gv.getMyHand().size()` if a game view exists, otherwise 0 (Prompts.java:208-210).

#### `pick`

- Pick min/max is parsed from XMage's `"(selected x of y, min z)"` text when present; with no counter, max starts as 1, min is 0 when optional and 1 when required, and max is clamped to at least 1 and at most the number of offered candidates (Prompts.java:266-277).
- Pick object and seat arrays are made by splitting candidates into XMage player ids (as seats) and all other ids (as objects) (Prompts.java:254-265).
- Pick `shown` includes only `ep.cards1`, not `ep.cards2` (Prompts.java:240-248, 281-282).
- Pick `optional` is simply `!ep.required()` (Prompts.java:281).

#### `choice`

- Ability-choice prompts always have `min: 1` and `max: 1` (Prompts.java:287-296).
- Normal choice prompts set `min` to 1 for required choices and 0 otherwise, and always `max: 1` (Prompts.java:298-314).
- For key choices, the option key sent is XMage's choice key; for non-key choices the option key and label are the same string (Prompts.java:300-309).

#### `order`

- Trigger order is only detected for `GAME_TARGET` texts starting exactly with `"Pick triggered ability"`; the `objects` array is XMage's candidates (Prompts.java:81-83, 249-253).
- `order` receives the same `shown` array as pick, but only from `ep.cards1` (Prompts.java:240-248, 249-253).

#### `piles`

- The bridge always emits exactly two piles from XMage's `cards1` and `cards2`; there is no general N-pile path (Prompts.java:316-335).
- `piles.shown` is only cards in the two piles that are not already visible in the current state (Prompts.java:318-334).

#### `number`

- `number.min` and `number.max` are passed through directly from XMage `ep.min()` and `ep.max()` (Prompts.java:372-376).

#### `mana`

- `mana.cost` is whatever follows a leading `"Pay "` in the cleaned prompt text; it is `""` when the text does not match that pattern (Prompts.java:337-339; Texts.java:44-47).
- `mana.payable` is built only from the viewer's battlefield permanents and hand cards whose playable ability names match the heuristic regex for a mana ability; unusual mana sources can be missed or false positives included (Prompts.java:340-356, 494-501; Texts.java:65-70).
- `mana.pool` contains only positive mana colour letters, one entry per available mana (Prompts.java:358-366).

#### `attackers`

- `attackers.canAttack` is XMage's `possibleAttackers` (Prompts.java:219-221).
- `attackers.defenders` is not read from XMage possible defenders; it is built as every other player who has not left plus all planeswalkers and battles they control (Prompts.java:451-475).

#### `blockers`

- `blockers.canBlock` is XMage's `possibleBlockers` (Prompts.java:223-225).
- `blockers.attackers` is limited to creatures currently attacking the blocker's own seat or its permanents (Prompts.java:477-492).

#### `distribute`

- `distribute.text` is overwritten from the XMage `title`, `header`, and per-amount `"message (min to max)"` labels, rather than keeping XMage's original full message (Prompts.java:378-401).
- `distribute.among` keys are object ids parsed from each amount message; duplicates are disambiguated as `"#i"` (Prompts.java:381-391).
- `distribute.total` is XMage `ep.max()`, and `distribute.min` is XMage `ep.min()` (Prompts.java:402-406).

#### `cancellable`

- `cancellable` is true for mana, for pick only when optional or when some target is already selected, for ability-choice only when an option is literally named `"Cancel"`, and for other choices only when the choice is not required; all other kinds are false (Prompts.java:413-420).

### `log`

- The bridge keeps the last 100 log messages and replays them to a reconnecting seat after `state` and before the open prompt (Room.java:62-65, 390, 1065-1072).
- `log.seq` is a single global sequence across the room, not per seat (Room.java:1054-1063).
- `GAME_INFORM_PERSONAL` sends a log to the seat with `seat` set to that seat (Room.java:543-548).
- `CHATMESSAGE` guesses the `seat` field by checking whether the raw text starts with an XMage username; this can misattribute or leave `seat` absent (Room.java:550-560).

### `error`

- Rejecting an answer with a bad answer kind sends `error` code `"bad_answer"` and then the same prompt again (Room.java:722-728, 1012-1022).
- Sequencer refusal sends `error` code `"refused"` and then presents the current engine question again (Room.java:655-658, 1012-1022).
- Engine user messages and asynchronous engine messages are surfaced as `error` code `"engine_message"` to the affected seat (Room.java:249-255, 563-570).
- A named engine disconnect sends `error` code `"engine_disconnected"` to all seats (Room.java:257-261).
- `GAME_ERROR` from XMage is broadcast as `error` code `"engine_error"` (Room.java:572).
- Start failures are sent as `error` objects with codes such as `"lobby_unavailable"`, `"lobby_too_small"`, `"deck_missing"`, `"deck_unknown_cards"`, `"engine_unavailable"`, `"engine_refused"`, and `"deck_refused"` (Room.java:199-201, 203-206, 228-239, 273-275, 290-293, 303-307).
- Failure closes the browser WebSocket with close code 4500; not-seated uses 4403; a replaced window uses 4409; normal room disposal uses 1000 (Room.java:337-343, 360-373, 1169-1172).

### `over`

- On `GAME_OVER`, the bridge sends `prompt: null` to the seat involved, refreshes every seat's state, and schedules `finishOver` after 3 seconds (Room.java:573-593).
- `over` is sent once all seats have delivered `END_GAME_INFO` or the 3-second timer fires; winners are seat ids where `GameEndView.hasWon()` is true (Room.java:594-599, 1085-1107).
- The room remains readable for a late reconnect for 10 minutes after `over` before it is disposed (Room.java:1106).

### `presence`

- Presence is relayed only if the sender has sent no more than 8 messages in the current second (`PRESENCE_PER_SECOND = 8`) and the serialized `act` is at most 2048 characters long (`PRESENCE_MAX_CHARS`) (Room.java:62-65, 473-485).
- Over-rate or oversized presence messages are dropped silently, with no error (Room.java:479-484).
- The bridge does not validate the shape or fields of `act`; it only checks that `act` exists and its JSON text length is within the limit (Room.java:482-490).
- The outgoing presence object adds `seat` as the sender's seat and `at` as `System.currentTimeMillis()` (Room.java:486-490).

### Table-to-adapter answers

- Answers to an id that is no longer the open prompt are dropped silently (Room.java:712-714).
- For every prompt except `priority`, the answer `kind` must equal the prompt kind; `priority` accepts `"pass"` or `"act"` (Room.java:722-728).

#### `pass`

- `pass` defaults `until` to `"nextStep"`; an unknown `until` value also becomes a simple pass and is not rejected (Room.java:731-739).
- Long passes are held until the prompt is at least 300 ms old (`LONG_PASS_SETTLE_MS`) before being sent to XMage (Room.java:63-65, 897-910).

#### `act`

- `act` sends only the `object` id to XMage; the optional `ability` field from the protocol is ignored (Room.java:741-748).

#### `mulligan`

- The `mulligan` answer sends the inverse Boolean to XMage: `keep: false` sends `true` because XMage asks "mulligan?" rather than "keep?" (Room.java:750-752).

#### `pick`

- `pick` does not validate that the number of ids is within the prompt's `min` or `max`; it only checks that each id can be converted to an engine id (Room.java:758-764, 981-991).
- The pick sequencer rejects an empty answer only when the current engine question is required and nothing has yet been selected; a short non-empty answer can result in the remaining question being re-presented instead of an immediate error (Sequencers.java:278-289, 292-305).
- Extra picked ids beyond `max` are also not rejected up front; each is sent as long as it appears in the candidate set (Sequencers.java:308-315).
- Unknown pick ids are rejected with `"bad_answer"` before any id is sent (Room.java:759-763).

#### `order`

- `order` does not validate that every offered object appears exactly once; it scans the submitted ids against the current candidates and skips any missing ids (Sequencers.java:331-352).
- If at least one submitted order id was sent but the rest cannot be found, the bridge can stop sequencing and present the remaining XMage question rather than refusing the answer (Sequencers.java:343-351).

#### `choice`

- `choice` uses only the first key in `keys`; no `min`/`max` enforcement is performed (Room.java:774-789).
- For choice answers, a key not present in the offered options is rejected with `"bad_answer"` (Room.java:788-789, 795-799).
- An empty `keys` array is treated as a cancel rather than as an out-of-range answer (Room.java:775-778).

#### `number`

- `number` is the only answer where the bridge validates min/max; values below `ep.min()` or above `ep.max()` are rejected with `"bad_answer"` (Room.java:805-812).

#### `mana`

- A `source` answer is not checked against the prompt's `payable` array; it is sent to XMage and only if XMage repeats the same mana question is the source marked refused, removed from `payable`, and reported as `"refused"` "That cannot pay for this cost." (Room.java:814-823, 665-681).
- A `pool` answer validates only that the letter is one of W/U/B/R/G/C; it does not check that the colour is offered or available (Room.java:824-831).
- `mana.done: true` is not implemented. For a normal `GAME_PLAY_MANA` prompt, an answer with no `source` and no `pool` is rejected with `"mana_unpaid"` "The cost is not paid yet. Pay it or cancel." (Room.java:814-837).
- For `GAME_PLAY_XMANA`, an answer with no `source` and no `pool` is treated as XMage's "done" and sends Boolean false (Room.java:832-834).
- `cancel` on a mana prompt sends Boolean false to XMage (Room.java:947-951).

#### `attackers`

- `attackers` builds a map of attacker to defender, so duplicate attackers collapse to the last defender given (Room.java:840-849).
- The attack sequencer rejects a submitted attacker only if it is neither a possible attacker nor already declared (Sequencers.java:110-113).
- A defender is checked only when XMage asks for the defender; an impossible defender causes the bridge to abort the attack sequence and refuse with `"That creature cannot attack that player or permanent."` (Sequencers.java:120-129, 217-223).
- An empty attackers answer is accepted and sends `false` to XMage, clearing existing declarations (Sequencers.java:152-173).

#### `blockers`

- `blockers` builds a map of blocker to attacker, so one blocker blocking multiple attackers in one answer collapses to the last attacker (Room.java:853-864).
- The block sequencer rejects a submitted blocker only if it is neither a possible blocker nor already blocking (Sequencers.java:196-199).
- An attacker target is checked only when XMage asks for it; an impossible block aborts with `"That creature cannot block that attacker."` (Sequencers.java:207-215).
- An empty blockers answer is accepted and sends `false` to XMage, clearing existing declarations (Sequencers.java:237-256).

#### `piles`

- `piles` accepts only pile index 0 or 1; any other number is rejected with `"bad_answer"` (Room.java:866-873).

#### `distribute`

- `distribute` does not validate the sum against `total`, nor the individual amounts against min/max; it concatenates missing values as 0 in `open.amongKeys` order separated by spaces (Room.java:875-885).

### `cancel`

- `cancel` to a prompt id no longer open is dropped silently (Room.java:931-935).
- `cancel` on a non-cancellable prompt rejects with `"cannot_cancel"` (Room.java:939-945).
- For a cancellable pick, the bridge sends Boolean false to XMage (Room.java:953-956).
- For a cancellable non-ability choice, the bridge sends a null string to XMage rather than a concrete choice key (Room.java:958-975).
- For a cancellable ability choice, the bridge finds the ability whose cleaned label is exactly `"Cancel"` and sends its UUID; if none exists it rejects with `"cannot_cancel"` (Room.java:958-971).

### `concede`

- `concede` sends XMage `PlayerAction.CONCEDE` only while running and with a game id (Room.java:435-439).

### `undo`

- `undo` sends XMage `PlayerAction.UNDO` directly; the bridge does not promise any refusal or success feedback (Room.java:440-444).

### `resync`

- `resync` force-sends the latest state and the current open prompt, but does not re-send `hello` or replayed logs (Room.java:445-450).

### Open questions

- Whether `mana.done: true` means the adapter must pay from the pool or from any visible source; the current bridge does not implement automatic payment and only X payments have an engine-side "done".
- Whether the adapter must enforce prompt `min`/`max` for `pick` and `choice`; this bridge leaves most of that to XMage and sends/accepts answers that are later refused or re-asked.
- How a blocker blocking multiple attackers should be represented when the protocol allows repeated `{blocker, attacker}` entries but the bridge's map reduces a blocker to one attacker.
- Whether prompt text should be cleaned plain text or preserved as the engine sends it; the bridge cleans tags/entities and rewrites XMage usernames.
- Whether the adapter should provide a spectator path with `you: null`; this bridge has none and therefore never sends the spectator hand null shape.
- Whether the adapter should sanitize presence `act` content or only rate/size-limit it; this bridge only rate/size-limits and trusts receivers.
- Whether prompt `source` can be reliably parsed from message text; the bridge guesses from the first embedded object id, which can be wrong.
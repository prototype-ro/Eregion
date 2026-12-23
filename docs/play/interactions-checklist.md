# In-game interaction inventory: online MTG clients (researched 2026-12-15)

## Legend

Kind:
- **S** = sandbox/manual action (the player does it by hand, nothing checks it)
- **R** = rules-engine prompt or quality-of-life control (only makes sense with an engine)
- **D** = the engine does it; a rules client only has to show it clearly
- **X** = social/table feature

Client abbreviations. Manual tables: CK Cockatrice, TC TableCommander, PG Playgroup Live, EP EDHPlay, UT untap.in, AK Archidekt playtester, MX Moxfield playtester, ST SpellTable (webcam). Rules engines: XM XMage, FG Forge, AR MTG Arena, MO Magic Online. MF Manafold (third-party sources only; details unconfirmed).

How sure each client's evidence is:
- CK, XM, FG: read from the client's own source code on GitHub (strong).
- TC: its documentation (strong).
- PG, AK, MO, AR: their feature pages or a fan guide (medium).
- EP, UT, MX, ST: short help or guide pages, so many "no" answers really mean "not documented" (weak).
- MF: not fetched, because its terms forbid it (very weak; see section 7).

## 1. Card context menu (right-click on a permanent)

- [ ] Tap / untap: CK (menu), TC (T or double-click), PG (T), EP, AK, UT, MX. **S**. Rules clients tap only by paying costs, e.g. clicking a land for mana (XM, FG, AR, MO). **R**
- [ ] Untap all: CK (Ctrl+U), TC (also "untap chosen card types", optional auto untap), AK. **S**
- [ ] Doesn't untap / skip untapping toggle: CK (Alt+U), TC (Status menu). **S**
- [ ] Turn face down / face up, play face down, peek at own face-down card: CK (Turn Over Alt+F, Play Face Down, Peek Alt+L), TC (Turn Face Down, Exile Face Down), PG (named actions for morph, disguise, manifest and foretell; reveal a face-down card to one player). **S**. MO: hold E to see your own face-down cards. **R**
- [ ] Flip or transform to the back face: TC (F), PG (F), AK, UT. **S**. Showing the other face of a double-faced card in XM, FG, AR and MO is unconfirmed (no source read). **D**
- [ ] Rotate 180° (Kamigawa flip cards): TC (R), AK. **S**
- [ ] Meld / un-meld: TC. **S**
- [ ] Clone (exact duplicate of a card): CK (Clone, Ctrl+J), MX ("make a copy of any card"). **S**
- [ ] Create a token copy of a card: TC (X key; Copy menu, Token Copy), AK. **S**
- [ ] Become a copy of / copy something else / stop copying: TC. **S**. In engines this comes from the effect itself. **D**
- [ ] Counters, generic add, remove and set: CK (six colour-coded generic counters with Add, Remove and Set…, plus "Increment all card counters" Ctrl+Shift+A), EP (left-click raises, right-click lowers), MX, UT. **S**
- [ ] Counters by type: TC (+1/+1, −1/−1, loyalty, stun, tower, goaded, harnessed, keyword counters, Custom… with a six-letter badge), PG (keyword counters, Add +1/+1), AK ("all varieties"). **S**. XM, FG, AR and MO add counters through effects. **D**: show type and count.
- [ ] Counter tools: TC (Add several, Multiply, Double, Proliferate this card, Remove all, keep counters on zone change, until-end-of-turn counters, saved and per-deck counter lists), AK (proliferate all from the More menu). **S**
- [ ] Set or modify power and toughness: CK (raise or lower P, T or both; Set P/T Ctrl+P; Reset Ctrl+Alt+0), TC (Change by, Multiply, Swap power and toughness), PG (P/T overrides), AK (custom P/T). **S**
- [ ] Annotation or note on a card: CK (Set annotation, Alt+N), AK (card notes), TC (table sticky notes, six at most, can be private). **S**
- [ ] Attach / unattach: CK (Ctrl+Alt+A, Ctrl+Alt+U), TC (Attach…, Detach), EP, AK (snap groups, six positions). **S**. Engines attach Auras and Equipment themselves. **D**
- [ ] Give to another player (change control): TC (Give to), EP ("hand it to another player"). **S**. CK unconfirmed (moving a card onto another player's table not checked).
- [ ] Move to a zone: hand, graveyard, exile, top or bottom of library, Xth from top, random order, command zone, battlefield:
  - CK: Move to menu (Top or Bottom of library in random order, X cards from the top…, Graveyard Ctrl+Del, Exile, Hand, Table; Bottom of library Ctrl+B).
  - TC: G, E, H, L, Shift+L, K (choose position), S (shuffle in), Move to command zone.
  - PG: G, H, E, S.
  - Also EP and AK.
  - **S**
- [ ] Play, play face down, put onto the battlefield tapped: CK (Play, Play Face Down), TC (B key, battlefield tapped). **S**
- [ ] Reveal a card to one player or everyone: CK (Reveal to…, reveal selected to all), TC (Show to), PG. **S**
- [ ] Phase out / phase in / phase in all: TC. **S**
- [ ] Status toggles ("is a creature", "not a creature", make real card, make token again): TC. **S**
- [ ] Arrange (front, back, pin, snap to grid): TC (PgUp, PgDn, Pin), AK (grouping). **S**
- [ ] Arrow or pointer at a card: CK (Draw arrow Alt+A, right-drag; remove local arrows), TC (I: gold border everyone sees, not logged). **S**. XM draws target arrows itself; FG T toggles the targeting overlay. **R**
- [ ] Zoom or inspect: CK (hover panel), PG (I), TC, FG (Z), MO (hold Q), XM (card info window). **R/S**
- [ ] Oracle text, rulings, legality, rules search: EP (Card Information: oracle, legality, rulings), TC (Ctrl+K rules search, Combos button), XM (card hints helper window). **R/S**
- [ ] View related cards / create the card's related tokens: CK (View related cards; "Token: Create N", "Attach to", "Transform into"; create all related Ctrl+Shift+T), EP ("create its tokens"). **S**
- [ ] Reduce life by power: CK (Ctrl+Shift+L). **S**
- [ ] Manual combat from the card (attack, block, remove from combat): TC, which also has combat banners that total trample, double strike, infect and commander damage, offer lifelink gain, and let the defender Take or Skip. **S**. Engines use declare prompts; FG has Alpha Strike (Ctrl+A). **R**
- [ ] Level up / level down, lock / unlock Rooms, encode (cipher), "Ask to pay N", "Deal damage…", "Choose creature type…", Call a vote, Conjure: TC. **S**
- [ ] Cascade / Discover helper from a card: TC, PG. **S** (engines resolve these. **D**)
- [ ] Tally the selection (count, total power, total toughness): CK (Tally), AK (P/T sum of selection). **S**
- [ ] Multi-select (all, row, column, drag-box) and act on the group: CK (Ctrl+A, Ctrl+Shift+X, Ctrl+Shift+C), TC (counters, status, arrange, move and P/T on the group), AK (drag-select, Ctrl+click, long-press). **S**
- [ ] Ability picker when a card has several abilities: XM (AbilityPicker), AR, MO. **R**
- [ ] Hold priority after casting: XM (Ctrl or Cmd+click, or a menu checkbox), MO (hold Ctrl), AR (Ctrl full control; Ctrl+Shift holds it). **R**
- [ ] Remember trigger order: XM (right-click a trigger: "always first or last on the stack", by ability or by rule text; reset), AR ("Auto Order Triggered Abilities" toggle), MO (key 7 auto-stacks identical triggers). **R**
- [ ] Auto-answer yes/no and auto-yield: XM (yes or no for the same text, or text plus ability; reset all), MO (right-click on the stack: yield until end of turn, always yield, always yes, always no), FG (Y and N for always yes and always no; I to ignore the hovered card for auto-pass). **R**

## 2. Tokens

- [ ] Create a token from a database or search: CK (Ctrl+T dialog: all tokens or "tokens from this deck"), TC (token search, "Pick several", "At this table" list of tokens seen this game), AK ("add a token"), MX (tokens from the deck). **S**
- [ ] Custom token (name, colour, P/T, annotation, face-down, destroy when it leaves): CK (all of these fields), AK (create custom card), UT (upload custom cards). **S**
- [ ] Token art or printing choice:
  - CK: confirmed, the token dialog has a "Printings" list.
  - EP: lets you pick the printing of every deck card; tokens are unconfirmed.
  - TC: draws on the Scryfall token database (from a search snippet); an art picker is unconfirmed.
  - AR, MF: unconfirmed.
  - **S**
- [ ] Repeat the last token: CK (Create another token, Ctrl+G). **S**
- [ ] Predefined token list: CK (Create predefined token). **S**
- [ ] Shortcut buttons for Treasure, Food, Clue: no documented dedicated buttons in any client. CK and EP cover them through the card's related tokens; TC's token bar gives quick placement on desktop. Unconfirmed beyond that.
- [ ] Token stacks (one card with a count; split in half, split some, remove some, remove all): TC (stack setting All, Noncreature or Off; badge click). **S**
- [ ] Emblems: TC (search by planeswalker name), PG (planeswalker emblems), XM (command zone shows emblems; table option "Emblem Cards (Experimental)"). **S/D**
- [ ] Game-state markers:
  - TC: monarch picker (a crown on a seat), initiative plus dungeons, day/night toggle, city's blessing, speed, rad, enduring story, death protection, empty-library wins.
  - PG: monarch, battlefield markers.
  - XM: the engine handles these; the player panel shows energy, experience, rad and tickets; the command zone shows commanders, emblems and planes.
  - **S/D**
- [ ] Conjure (digital-only cards): TC (Conjure…); AR and XM do it through card effects. **S/D**

## 3. Library and other zones

- [ ] Draw 1, draw X, draw from the bottom: CK (Draw, Draw cards…, Draw bottom card(s)), TC (D, +N, draw from bottom), AK (draw X), PG. **S**
- [ ] Undo last draw: CK. **S**
- [ ] Mill X, exile top X (optionally face down), same from the bottom: CK (all variants), TC (mill, exile from top; G or E on the library), PG. **S**
- [ ] Scry / surveil interface: TC (Scry, Surveil), PG (Draw, Scry, Surveil, Look at Top, with counts), AK ("peek at top X", used for scrying). **S**. In XM, FG, AR and MO this is a prompt. **R**
- [ ] Look at top X or bottom X: CK (Ctrl+W, Ctrl+Shift+W). **S**
- [ ] Always look at the top card / always reveal it / play with the top revealed: CK. **S** (engines handle Future Sight and similar. **D**)
- [ ] Reveal the top cards or the whole library to a player: CK (Reveal top cards to…, Reveal library to…), TC (show top to me, reveal top to all). **S**
- [ ] Reveal until found: CK (put top cards on the stack until…, Ctrl+Shift+Y), PG (Reveal Until Type). **S**
- [ ] Cascade / Discover helper: TC, PG. **S**
- [ ] Play the top or bottom card (also face down): CK (Ctrl+Y, Ctrl+Shift+E). **S**
- [ ] Top card to the bottom, bottom card to the top: CK. **S**
- [ ] Shuffle, shuffle top X, shuffle bottom X: CK, TC, PG, AK. **S**
- [ ] Search the library with filters: CK (View library F3), TC (/), PG (Tutor & Fetch Land, Card Browser), AK. **S**. Engines show a search prompt. **R**
- [ ] Split into piles (Fact or Fiction): TC (Split into piles, Cancel piles), XM (pile-picking dialog). **S/R**
- [ ] View any player's graveyard or exile: CK (graveyard F4, exile view), XM (zone panels; the graveyard tooltip counts card types), TC (an opponent's zone needs their approval), AR and MO. **S/D**
- [ ] Sort or filter a zone, type counts: TC, XM. **D**
- [ ] Move a whole zone (hand, graveyard or exile to another zone): CK. **S**
- [ ] Lend your library to another player: CK. **S**
- [ ] Hold cards from exile (give to hold, let go, take back): TC. **S**
- [ ] Hand: sort by name, type or mana value: CK, AK (also by colour). **S/R**
- [ ] Hand: reveal hand, play with hand revealed, search hand, float hand: CK (Reveal hand to…), TC. **S**
- [ ] Random card from hand (reveal N, discard at random): CK (Reveal random card, chosen number of random cards), TC (discard at random), AK (discard randomly). **S**
- [ ] Ask to see another player's hand; grant or revoke permission: XM (request permission, allow requests, revoke all). **R/X**
- [ ] Control another player's turn (Mindslaver): XM (Switch hands button), TC (Control their next turn; Accept or Decline). **R/S**
- [ ] View sideboard or deck in game; custom zones: CK (View sideboard Ctrl+F3, custom zones), XM (View deck, View sideboard). **S/R**

## 4. Player level

- [ ] Life up and down, set life, history: CK (F11, F12, Ctrl+L to set), TC (steppers and numpad; history only in the game log), all manual clients. **S**. **D** in engines.
- [ ] Commander damage per opposing commander: TC (one stepper per commander, also takes life), PG, ST, UT (a tray that counts it). **S**. XM handles it in the engine. **D**
- [ ] Poison, energy, experience, rad, speed, tickets:
  - TC: poison, energy, experience, speed, rad.
  - AK: poison, experience, energy, mana pool.
  - MX: life, energy, poison.
  - ST: infect.
  - XM: energy, experience, rad and tickets in the player panel.
  - **S/D**
- [ ] Mana pool tracker: CK (W, U, B, R, G, C player counters), TC (floating mana column with Make infinite and Back to 0), AK, XM (mana pool panel). **S/D**
- [ ] Mulligan types:
  - CK: choose hand size, hand size − 1, same size.
  - AK: London with a bottom drop zone, plus free.
  - EP: Commander first-free, London, Free.
  - PG: mulligan phase.
  - XM: table option "Mulligan type" plus "Free mulligans".
  - AR and MO: London.
  - **S/R**
- [ ] Dice and coin:
  - CK: Roll die…, Flip coin.
  - TC: up to 20 dice or coins.
  - PG: 3D d4–d20 rolled on the server.
  - AK: d4–d20 and coin.
  - Also MX, UT.
  - XM: planar die in Planechase.
  - **S**
- [ ] Concede: CK (Concede and Unconcede), XM (game or match), FG (Ctrl+Q), TC, AR, MO. **X/R**
- [ ] Propose a draw / vote to kick / restart: TC (Propose a draw, Vote to kick), EP (fresh shuffle, kick by table vote), XM (rollback vote, below). **X**
- [ ] Turn and phase indicator, manual phase stepping:
  - CK: phases toolbar; Next phase Tab, Next phase with action Shift+Tab, Next turn Ctrl+Enter.
  - TC: Next Phase, back, Pass Turn with confirmation; Extra Turn, Skip my next turn; flag a step on another player's turn.
  - **S**
- [ ] Phase stops for each step, on your turn and opponents' turns:
  - XM: preferences, Upkeep through End of turn.
  - AR: orange stops for your turn, blue for the opponent's.
  - MO: unlock the phase bar, or right-click a phase for "Stop on my/opponent's turn".
  - **R**
- [ ] Auto-pass and yield:
  - XM: F2 confirm, F3 cancel skips, F4 skip until next turn, F5 until end step, F6 everything until next turn, F7 until next main phase, F8 skip stack, F9 until your turn, F11 until the end step before your turn.
  - MO: keys 1–8.
  - AR: Enter, Shift+Enter, Space.
  - FG: Ctrl+E end turn, P auto-pass toggle, Ctrl+Y yield options, "yield until stack clears", AFK auto-pass.
  - **R**
- [ ] Yield until a chosen phase / until the next end step: MO ("Yield Until Here", "Yield Until Next End Step"). **R**
- [ ] Undo / rewind:
  - UT: full rewind list, Ctrl+Z.
  - PG: undo last action.
  - CK: undo last draw only.
  - FG: Ctrl+Z, undo last action.
  - XM: Undo button during mana payment; rollback to the start of the current turn, the previous turn, or 2–3 turns back if all players agree and the table allows it.
  - AR: Z, for actions that don't use the stack.
  - MO: Ctrl+Z, for mana abilities.
  - **R/S**
- [ ] Timers / chess clock:
  - XM: per-table time limit plus buffer time, timer in the player panel.
  - TC: pass turn auto-confirms after 10 seconds.
  - FG: AFK timeout auto-pass.
  - ST: turn clock.
  - MO and AR clocks: unconfirmed (no source read).
  - **R**
- [ ] Spectators: CK, XM (table option; Stop watching), EP (public rooms, hidden zones hidden), UT, PG unconfirmed. **X**
- [ ] Chat, emotes, voice:
  - CK: chat plus "Say" macros, Focus chat.
  - XM: chat, with a switch-chat key.
  - TC: chat with @mentions, Poke, pop-out windows.
  - PG: text chat plus voice with per-player mute.
  - EP: Discord voice.
  - AR: emotes only, mute the opponent.
  - MF: party voice chat (third-party).
  - **X**
- [ ] Table signals ("Interrupt" raised hand, go ahead, wait for me): TC. **X**. AR's thinking and priority emotes are the closest thing.
- [ ] Pointer or arrow to communicate: CK, TC. **S/X**
- [ ] Keyboard shortcuts, rebindable, with an in-game cheat sheet:
  - CK: every action rebindable.
  - XM: rebindable F-keys.
  - FG: rebindable; H shows them.
  - TC: ?.
  - PG: ?; Ctrl+Space hotkey mode.
  - EP: every action rebindable.
  - AK: ?.
  - MO: keys 1–8.
  - AR: fixed keys.
  - **R/S**
- [ ] Drag and drop between zones: CK, TC, MX, AK, UT, EP. **S**
- [ ] Pay a cost by tapping lands: TC ("Tap lands for 2UU", "Tap selected lands for…"), UT (Pay button, and Undo untaps). **S**. XM (auto payment, restricted auto payment, use first mana ability), AR (auto tapper, QQ float all mana, hold Q quick tap), MO (W+click). **R**
- [ ] Stack view and responding: XM (stack panel), FG (S shows the stack panel), PG (reorderable stack zone), AR, MO. **R/D**
- [ ] Macro record and replay: XM (Toggle Record Macro), FG (repeat macro, Shift+3). **R**
- [ ] Game log: CK (Game History), XM, TC (500 entries, pop-out), PG (event log with card previews on hover), EP (log, per Draftsim). **X/D**
- [ ] Board stats (devotion, types, zone sizes, played this turn): TC (desktop), XM (graveyard type count), CK (Tally). **R/D**
- [ ] Dev or cheat mode: FG (Dev Mode: add a card, add or remove counters, win game, set up game state…), XM (cheat button, test mode only). **R** (useful for QA).

## 5. Commander-specific

- [ ] Command zone: XM (command zone panel for commanders, emblems and planes), TC (Move to command zone), UT (import puts the commander there), PG ("move your commander" help article). **D/S**
- [ ] Commander tax tracking: PG (stated), XM (engine). TC and ST unconfirmed. **S/D**
- [ ] Commander damage: see section 4.
- [ ] Partner, Background, companion: XM's engine supports them (game types CommanderFreeForAll and CommanderDuel; the UI was not checked); others unconfirmed. **D**
- [ ] Monarch, initiative, dungeons, day/night: TC, PG (monarch), XM (engine). **S/D**
- [ ] Free first mulligan: XM ("Free mulligans"), EP (Commander rule). **R**
- [ ] Planechase: XM (table option: a shared planar deck of all implemented planes, nine-sided die). FG and TC unconfirmed. **R**
- [ ] Archenemy: TC (life-total variant only, 60 versus shared 60). FG unconfirmed. **S**
- [ ] Other formats:
  - XM: Brawl duel and free-for-all, Oathbreaker, Tiny Leaders, Penny Dreadful Commander, Canadian Highlander, Momir, Freeform Commander, Freeform Unlimited Commander.
  - XM table options: "Range of influence" and "Attack option" (left, right, multiple).
  - **R**
- [ ] Bracket or power-level matching: XM ("EDH power level" table setting), MF ("find a table at your bracket", search snippet). **X**

## 6. Social and table

- [ ] Invite link or invite a friend: CK (Copy game link, Invite to game), EP (Discord channel per game, through invitations). Others unconfirmed. **X**
- [ ] Seats, turn order, teams:
  - CK: Set turn order…, Reverse turn order.
  - PG: randomize seat order, automatic host transfer.
  - EP: 2–6 seats.
  - TC: six players on the paid tier.
  - UT: 2v2 team guide.
  - XM: 2–10 players.
  - **X**
- [ ] Deck selection and import in the lobby, legality check:
  - EP: decklist import; checks legality for each format, or not at all in Free mode.
  - UT: import from Moxfield or Archidekt.
  - XM: deck file per table, deck type check.
  - MF: import from Moxfield or Archidekt, 185 precons, Commander Draft (third-party snippets).
  - **X**
- [ ] Choice of printing for your cards: EP ("you choose the printing of every card"), CK (printings for tokens). **X**
- [ ] Sleeves, playmats, finishes, cosmetics:
  - AK: sleeve and playmat colours, foil overlay, light and dark mode.
  - MF: Patreon perks of "living sleeves that grow as you win", "holographic finishes on your commander", "a sigil beside your name"; Patreon says these don't change play.
  - AR: sleeves, card styles, avatars and pets, which are widely known (no source read; unconfirmed here).
  - **X**
- [ ] Avatars: AR, XM, MF (sigil). **X**
- [ ] Replays:
  - CK: server replay storage, share codes, replay timeline, download.
  - UT: replay finished games turn by turn.
  - XM: a client replay action exists in the PlayerAction enum; the user-facing feature is unconfirmed.
  - **X**
- [ ] Rematch / best-of-N match: XM ("Wins:" per match, "Allowed quit %"), EP (start a fresh shuffle). Others unconfirmed. **X**
- [ ] Table settings:
  - XM: password, skill level, minimum rating, rated, spectators allowed, rollbacks allowed, time limit, buffer time, quit %, mulligan type, free mulligans, custom starting life and hand size, Planechase, emblem cards, save or load configs.
  - TC: a toggle for each tracker.
  - PG: host kick, mute, randomize seats.
  - **X**
- [ ] Moderation: EP (right-click a name for Kick or Report; kick by table vote), PG (host kick and mute), TC (Vote to kick), AR (mute opponent). **X**
- [ ] View layout: CK (rotate view, reset layout), AK (pop-out battlefield mirror with hidden zones hidden; card sizes), TC (pop-out chat and log). **X**
- [ ] Bots or AI for empty seats: XM, FG, MF (third-party), UT (draft bots only). **R**
- [ ] Solo test across several seats: EP (control every seat yourself), UT (goldfish), AK and MX (solo). **S**
- [ ] Per-player card language: PG, EP (8 interface languages). **X**
- [ ] Phone and touch play: EP (landscape, touch zone drawers), PG, AK (long-press), MF ("on any browser, desktop or phone"). **X**

## 7. Manafold: what can and cannot be said

- Allowed sources only: YouTube video titles, the Patreon page, and search-engine snippets. playmanafold.com was not fetched, as its terms require.
- From a search-engine snippet of its FAQ: free 3D online Commander "that includes a rules engine, bots and party voice chat"; guest play with nothing to install; four players; bracket matchmaking; Commander Draft (beta); deck import from Moxfield or Archidekt; precons.
- From Patreon: cosmetic perks only.
- From YouTube: "Manafold's First Update: Free 3D Commander in Your Browser" and "Manafold: Free Online Commander ✦ Launch Trailer". Their descriptions did not load.
- Context menu, tokens, counters, transform, undo and stops: **all unconfirmed.** There is no public third-party write-up and no Reddit thread was found.
- Because it claims a rules engine, the nearest comparison is XM, AR and MO, not the sandbox list.

## 8. EDHPlay: confirmed versus unconfirmed

- Confirmed from edhplay.com/help, /play-commander-online and /commander-playtester:
  - It leaves the rules to the players.
  - Right-click menu: move between zones, create the card's tokens, attach, give to another player, tap, add counters, Card Information (oracle, legality, rulings).
  - Right-click a zone for zone-wide actions.
  - Counters: left-click raises, right-click lowers.
  - Every action has a rebindable shortcut.
  - 2–6 seats, solo playtest controlling every seat.
  - Mulligan rules: Commander, London, Free.
  - Printing choice for every card.
  - Spectators of public rooms, without hidden zones.
  - Discord voice.
  - Kick by vote and Report.
  - Touch layout.
- Not documented, so unconfirmed: the exact list of zone actions, commander damage and tax, dice, arrows, undo, token search or art, and keyword counter types.

## 9. XMage server actions: what the bridge can call

Source: `Mage/src/main/java/mage/constants/PlayerAction.java` on magefree/mage master. Action names from the enum, grouped:

- PASS_PRIORITY_UNTIL_:
  - MY_NEXT_TURN
  - TURN_END_STEP
  - NEXT_MAIN_PHASE
  - NEXT_TURN
  - NEXT_TURN_SKIP_STACK
  - STACK_RESOLVED
  - END_STEP_BEFORE_MY_NEXT_TURN
- PASS_PRIORITY_CANCEL_ALL_ACTIONS
- TRIGGER_AUTO_ORDER_:
  - ABILITY_FIRST, NAME_FIRST
  - ABILITY_LAST, NAME_LAST
  - RESET_ALL
- ROLLBACK_TURNS, plus REQUEST_, ADD_ and DENY_PERMISSION_TO_ROLLBACK_TURN
- UNDO
- CONCEDE, CLIENT_CONCEDE_GAME, CLIENT_CONCEDE_MATCH
- MANA_AUTO_PAYMENT_ON / OFF, MANA_AUTO_PAYMENT_RESTRICTED_ON / OFF
- USE_FIRST_MANA_ABILITY_ON / OFF
- RESET_AUTO_SELECT_REPLACEMENT_EFFECTS
- Hand permissions: REQUEST_, ADD_ and REVOKE_PERMISSIONS_TO_SEE_HAND_CARDS; PERMISSION_REQUESTS_ALLOWED_ON / OFF
- REQUEST_AUTO_ANSWER_:
  - ID_YES, ID_NO
  - TEXT_YES, TEXT_NO
  - RESET_ALL
- HOLD_PRIORITY, UNHOLD_PRIORITY
- VIEW_SIDEBOARD, VIEW_LIMITED_DECK
- CLIENT_STOP_WATCHING, CLIENT_REPLAY_ACTION

Quick grep of play-bridge (2026-12-15): the bridge uses only five of these. They are CONCEDE, UNDO, PASS_PRIORITY_UNTIL_MY_NEXT_TURN, PASS_PRIORITY_UNTIL_NEXT_TURN and PASS_PRIORITY_UNTIL_STACK_RESOLVED.

## Sources

- Cockatrice source:
  - https://github.com/Cockatrice/Cockatrice/tree/master/cockatrice/src/game_graphics/player/menu (card_menu, pt_menu, move_menu, library_menu, hand_menu, grave_menu, rfg_menu, utility_menu, tally_menu, say_menu)
  - cockatrice/src/client/settings/shortcuts_settings.h (default keys)
  - cockatrice/src/game_graphics/dialogs/dlg_create_token.cpp
  - cockatrice/src/interface/widgets/tabs/tab_game.cpp and tab_replays.cpp
  - https://cockatrice.github.io/docs/d8/d6d/classCardMenu.html
- XMage source:
  - https://github.com/magefree/mage: Mage.Client/.../game/PlayAreaPanel.java, GamePanel.java, HelperPanel.java, PlayerPanelExt.java
  - dialog/PreferencesDialog.java, NewTableDialog.java, CustomOptionsDialog.java
  - Mage/.../constants/PlayerAction.java
  - Mage.Server.Plugins game types
- Forge source: https://github.com/Card-Forge/forge, files forge-gui-desktop/.../control/KeyboardShortcuts.java, forge-gui/res/languages/en-US.properties and ForgePreferences.java
- TableCommander:
  - https://tablecommander.com/docs/gameplay/controls
  - https://tablecommander.com/docs/gameplay/life-counters
- Playgroup Live:
  - https://playgroup.gg/playgroup-live/features
  - https://playgroup.gg/help
  - https://playgroup.gg/playgroup-live/play-commander-online (comparison table)
- EDHPlay:
  - https://edhplay.com/help
  - https://edhplay.com/play-commander-online
  - https://edhplay.com/commander-playtester
  - https://draftsim.com/how-to-play-commander-online/
- untap.in:
  - https://untap.in/
  - https://untap.in/guides
  - https://untap.in/guides/play-commander-online
  - https://wiki.untap.in/books/game-interface (empty)
- Archidekt: https://archidekt.com/news/3417345 (Playtester 2.0)
- Moxfield: https://github-wiki-see.page/m/moxfield/moxfield-public/wiki/Features
- MTGO: https://www.mtgo.com/getting-started/getting-started-tips-tricks
- MTG Arena:
  - https://mtgazone.com/arena-hot-keys-and-interface-guide-simplify-your-game-with-these-easy-tricks/
  - https://draftsim.com/mtg-arena-emotes/
- SpellTable:
  - https://wpn.wizards.com/en/news/remote-magic-made-easy-spelltable-beta
  - https://mtg.wiki/page/SpellTable
- Manafold (third-party only):
  - https://www.youtube.com/watch?v=VjZxrXGbUPk
  - https://www.youtube.com/watch?v=OFcbOEgcdy0
  - https://www.patreon.com/cw/Manafold
  - search-engine snippet of its FAQ

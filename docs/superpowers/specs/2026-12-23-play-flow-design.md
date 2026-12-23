# Eregion Play: smoother game flow

Date: 2026-12-23. Status: draft for owner review.

## Goal

A game should feel like sitting at a table: you play your cards, attack, end your turn. The rules engine
keeps doing triggers, the stack, card effects and damage. The player no longer walks through untap, upkeep,
draw, main, combat steps and end step one by one.

Owner decision: option A, hidden steps. The engine still runs every step, so triggers still fire. The
table stops showing and stopping on them.

## Out of scope

- Loose timing (casting outside normal timing). Rejected for now as option B.
- A free table with no rules enforcement. Rejected as option C.
- Replay. Dropped for now by the owner (2026-12-23); may come back later in the process. The feasibility
  study found it buildable (recorder in the bridge, playback through the existing table), with a policy
  question on charging for it (`frontend/src/lib/site.ts:12-14`).

## Part 1: broken things (fix first)

These are faults, not design. Causes come from reading the code and are not yet reproduced in a game, so
each fix starts with a failing test or a reproduced game.

1. **Damage assignment.** `Prompts.java:650` sends XMage's total minimum as the per-recipient minimum.
   With two or more blockers Confirm never enables; with trample nothing can go to the player
   (`selection.ts:34`, `:141`). Fix: the prompt carries per-row min, max and default, plus `totalMin` and
   `totalMax`. Protocol change, documented in `docs/play/protocol.md`.
2. **Tapping by itself.** The bridge pays any cost free sources can cover (`Room.java:1933-1943`) and
   spends floating mana (`Room.java:2614`) without asking, and never hears the table's auto-pay switch.
   Fix: a protocol message carries the switch; with it off the bridge always asks. With it on, the table
   briefly marks what was tapped so the player sees why.
3. **Fetch lands and other "up to one" searches.** Before a card is picked the confirm button reads
   "choose none" and failing the search is one click away (`PromptBar.tsx:364`). Fix: picking a card
   confirms a single-pick search; "Find nothing" becomes a separate, smaller button.
4. **Changing a face by hand.** The manual engine is off unless `BRIDGE_MANUAL_ENGINE` is set
   (`Config.java:31`) and the run scripts do not set it. Double-faced modal cards have no action, and
   `Manual.java:168` removes "face down" from any two-faced card. Fix: run scripts turn it on; add the
   face action for modal double-faced cards; first reproduce to learn which gate the owner hit.
5. **Creature type prompt.** The bridge counts subtypes in the chooser's own deck (`Room.java:87`, `421`
   hold the full list; nothing hidden is revealed to them) and sends the options ranked. The table shows
   the top types and a search box; the full list sits behind "Show all" (`LongChoice.tsx:38-41`).

## Part 2: hidden steps

### What the player sees

- Whose turn it is, and "Combat" while combat is on. The step strip goes away.
- On your turn: play cards, then **Attack** or **End turn**. After combat you are back to playing cards
  and **End turn**.
- The game stops for you only when:
  - something is on the stack and you can respond to it,
  - a prompt needs you (target, choice, payment, blockers, damage),
  - it is your turn and the stack is empty in a main phase.
- Everything else passes by itself: untap, upkeep, draw, combat sub-steps, end step, cleanup. A trigger in
  one of those steps goes on the stack and stops the game the normal way.

### Hold

To act where the game would not stop (an instant at the end of an opponent's turn, a response when you
have no obvious one), the player turns **Hold** on. While it is on, the game stops for that player at
every chance to act. It turns itself off when their own next turn starts.

### Controls

One main button, whose label says what it will do:

| Situation | Button |
|---|---|
| Stack has something, you may respond | **OK** (let it resolve) |
| Your turn, before combat | **Attack**, **End turn** |
| Your turn, after combat | **End turn** |
| Declaring attackers or blockers | **Confirm** |

Removed from the main bar: Pass, Resolve, To next main, To end step, Before my turn, To my turn. Their
shortcuts go too, except Space (main button), E (End turn) and Esc (cancel). The help page lists the same
set. Auto pass stops being a setting: it is how the table works.

### Where the rule lives

In the bridge, so every client behaves the same and no pass waits on a browser round trip. The client's
own auto-pass in `lib/play/priority.ts` is removed, which also removes the suspected stale-step race. The
plan step confirms this against `Room.java` and `EregionHumanPlayer.java` before any code is written; if
the engine player class is the cleaner home, the plan says so and why.

### Limits we accept

- Nobody acts without the engine giving them the chance; two players never act at the same instant.
- Attacks happen only in combat. Sorcery timing and one land per turn stay.

## Part 3: table polish

1. **Speed.** One setting, Slow / Normal / Fast, kept per device. It scales every animation: `fx.ts`
   durations, `painted.ts`, `reflow.ts`, `Table.tsx` timers and CSS (through one CSS variable). Today's
   speed becomes Fast; Normal is about 1.6 times slower. The owner tunes the number in a browser.
2. **Damage look.** Combat uses a short attacker lunge instead of crossing bolts. Hit strength follows the
   amount and the number is shown. A spell that only taps a creature no longer plays a hit.
3. **Life.** Life gets a label or icon of its own and the hand count is always labelled, for you and for
   opponents. Three cheap variants go to the owner before the build.
4. **Log.** Reproduce in a browser first. Expected fix: the leftover last-log line can be hidden with the
   log, and nothing covers Close.
5. **Looking at another player.** Their hand is drawn as sleeve backs in every view where a hand is drawn
   for that seat, the overview included; your own hand is not drawn there. Faces are never sent by the
   bridge (`StateMapper.java:220-228`); the revealed-cards path gets a check too.

## Part 4: deck autosave

- The editor gets an **Autosave** switch, on by default, kept per device.
- On: a few seconds after the last edit, the editor saves over the open version using the existing "save
  over this version" action, so history does not fill with versions. "Save new version" stays a manual
  act.
- When that action is not allowed (older version open, no version yet, a check fails), nothing is saved
  to the server; the local draft keeps working as today and the editor says "Not saved" with the reason.
- Off: today's behaviour.

## Testing

- Bridge: unit tests per fix (damage limits, auto-pay switch, type ranking, pass rules for each step).
- Client: unit tests for the new prompt shapes, the button labels per situation and the speed scale.
- End to end by play-qa: a real game against bots covering a two-blocker fight, a trample hit, a fetch
  land, a creature-type choice, a full turn cycle with Hold off and on, and an instant at an opponent's
  end step.

## Order of work

1. Part 1, because broken damage and payment make every test game misleading.
2. Part 2.
3. Part 3.
4. Part 4, independent, can run alongside.

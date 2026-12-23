# Play flow, parts 2 and 3: hidden steps, root faults, pacing — Work Plan

Spec: `docs/superpowers/specs/2026-12-23-play-flow-design.md`. Part 1 plan: `2026-12-23-play-flow-part1-broken-things.md` (built).
This plan folds in two audits run on 2026-12-23 (bridge chain, table fluidity). Findings are from reading code,
none reproduced in a live game, so each fix starts with a failing test or a measurement.

Two streams run side by side. Inside a stream the packages run one after another, because they share files.
Every package: test first, no commits, no stash/reset/checkout, no server start/stop, nothing deleted outside
files the package created.

## Contract between the streams (fixed here so both can build)

Added to `docs/play/protocol.md` by package B2; the table builds against this text.

- The bridge decides when a seat is asked for priority. A seat gets a `priority` prompt only when
  (a) the stack is not empty and the seat can respond, (b) it is the seat's own main phase with an empty
  stack, or (c) the seat has Hold on. Every other priority is passed by the bridge or never asked by the engine.
- `priority` prompts carry `flow: "respond" | "main" | "afterCombat" | "held"`.
  - `respond`: something is on the stack. Main button: **OK** = `{ kind: "pass" }`.
  - `main`: own turn, before combat, empty stack. Buttons: **Attack** = `{ kind: "pass" }`,
    **End turn** = `{ kind: "pass", until: "endOfTurn" }`.
  - `afterCombat`: own turn, after combat, empty stack. Button: **End turn** = `{ kind: "pass", until: "endOfTurn" }`.
  - `held`: asked only because Hold is on. Button: **OK** = `{ kind: "pass" }`.
- New client message `{ t: "flow"; hold: boolean }`. Hold on: the seat is asked at every priority. The bridge
  turns it off when the seat's own next turn starts and tells the table with `{ t: "flow"; hold: false }`.
- An older table (no `flow` message, sends `autoPass`) keeps working: `autoPass` is accepted and ignored.
- The other `PassUntil` values stay in the protocol for older tables; the new table sends only plain pass and `endOfTurn`.

## Bridge stream

### B1: root faults under the symptoms
1. **Stale view guard.** Per seat, drop an update-type engine callback whose message id is below the last one
   applied (`Room.java:1736`, `XmageSession.java:308`). Explains tapping/untapping by itself and wrong step.
2. **A slow browser must not freeze the table.** One outbound queue per client with non-blocking send; a newer
   state frame replaces an unsent older one, prompts and log lines are never dropped
   (`BridgeServer.java:173`, `Room.java:3125`).
3. **Damage split checked in the bridge.** Validate rows and total against the limits sent (part 1), reject with a
   readable message and keep the prompt (`Room.java:2611`).
4. **A bad answer gives the prompt back** (`Room.java:785`).
5. **After Undo, validate a play against the newer view** (`Room.java:2357`).
6. **`autoPay` flag** used only while the seat's switch is on and the seat is activating (`Room.java:1945`).

### B2: hidden steps
1. The contract above, in `docs/play/protocol.md`.
2. Engine side: set XMage's per-seat step skips so the engine does not ask in upkeep, draw, beginning of combat,
   end of combat, end step (`XmageSession.java:82-99`); Hold switches them on for that seat.
3. Bridge rule for the steps the engine always asks (declare attackers/blockers, damage): pass unless the seat
   can respond to something on the stack or has Hold on.
4. Cancel every long pass when the seat's own turn starts (`PASS_PRIORITY_CANCEL_ALL_ACTIONS`); a lost long pass
   is sent again when no callback follows within a second and the seat still has priority.
5. Pure function for the rule (`step, stackEmpty, canRespond, ownTurn, hold` → ask / pass / flow) with a table of
   tests covering every step for the active and a non-active seat.

## Table stream

### T1: pacing (does not depend on the bridge)
1. **Beat queue** between the reducer and the stage: snapshots are never skipped for effects; beats play in
   order with a minimum readable time (opponent cast 700 ms, ability 400, resolve + hits 350, deaths 600,
   board wipe 1400, arrivals 450, attackers 500, blockers 500, combat damage 500 per group staggered 120,
   bare step change 0). On player input or a backlog over three snapshots the rest runs at 3x and ambient
   beats are skipped; damage numbers, deaths and life changes are never skipped.
2. **Speed setting** Slow / Normal / Fast, per device, one multiplier over the queue, `fx.ts` durations,
   `reflow.ts`, `painted.ts`, `Table.tsx` timers and CSS (one custom property).
3. **Card moves** use a fixed-duration ease-in-out instead of the exponential approach (`painted.ts:90,1833`).
4. **Camera follow and banners** wait for the queue; banners queue instead of showing only the last.
5. Own auto-paid cast beat cut from 650 ms to 200 ms (`Table.tsx:83`).
6. Combat: attacker lunge instead of crossing bolts; hit strength follows the amount, the number shows; a spell
   that only taps no longer plays a hit (`fxEvents.ts:121-160`, `painted.ts:1340`).

### T2: the new controls (needs B2's contract)
1. Client auto-pass removed (`priority.ts:205-214`, `Table.tsx:736-778`), with the 6-second take-back coupling.
2. One main button from the prompt's `flow`; Hold switch sending `{ t: "flow" }`; long passes and their keys
   removed; Space = main button, E = End turn, Esc = cancel. Help page matches.
3. Step strip replaced by whose turn + "Combat".
4. Life: labelled, hand count always labelled. Three static variants shown to the owner first on a dev page.
5. Log: last-line leftover hides with the log. Overview: sleeve backs for the looked-at seat, own hand not drawn there.

### T3: smoothness
1. Hover goes straight to the stage, outside React; `Hud`, log and `PromptBar` memoised; socket messages batched
   per animation frame.
2. Card faces preloaded on each state (`createImageBitmap`), reveal held up to 150 ms for art.
3. Loop idles at 30 fps when nothing moves; the 15 ms frame gate removed; quality steps down when frame work is high.
4. Highlights kept until the next prompt arrives.

## End to end
play-qa runs a real game against bots after both streams: every item in part 1's Task 6, plus a full turn cycle
with Hold off and on, an instant at an opponent's end step, a sleeping browser tab at a four-seat table, and the
measurements the table audit listed (frame times, commits per action, snapshot size, frames arriving within 50 ms).

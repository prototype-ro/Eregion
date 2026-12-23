# Play flow, part 1: broken things — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the five faults in part 1 of `docs/superpowers/specs/2026-12-23-play-flow-design.md`: damage assignment, tapping by itself, the fetch search trap, changing a face by hand, the creature type list.

**Architecture:** Each fault is a small change on one or both sides of the bridge protocol. Protocol additions are optional fields or new message kinds, so an older table or bridge keeps working (`docs/play/protocol.md` already asks both sides to ignore what they do not know). Pure helpers carry the logic so it can be unit-tested without an XMage server.

**Tech Stack:** Java 17 + JUnit 5 in `play-bridge/` (XMage 1.4.63 jars from `XMAGE_LIB`), TypeScript + `node --test` in `frontend/`.

**Ground rules**

- Work on branch `play-table`. The tree holds a lot of uncommitted work from the owner: never `git add -A`, never `git stash`, never `git checkout --` a file. Stage only the files a task names.
- Commit messages: plain sentence, the owner's identity only, no co-author or tool attribution lines.
- Do not delete or clean anything outside the repo and your own new temp folder.
- Bridge tests: `cd play-bridge && ./mvnw -q "-Dxmage.lib=${XMAGE_LIB:-$HOME/Developer/xmage-engine/dist/xmage/mage-server/lib}" test -Dtest=<Class>`.
- Frontend tests: `cd frontend && node --test src/lib/play/<file>.test.ts`. Type check: `cd frontend && npx tsc --noEmit`.
- Paths below: `B/` = `play-bridge/src/main/java/io/eregion/play/bridge/`, `BT/` = `play-bridge/src/test/java/io/eregion/play/bridge/`, `F/` = `frontend/src/`.

---

### Task 1: Damage assignment carries per-row limits

XMage's multi-amount question has a total range (`ep.min()` to `ep.max()`) and, per row, `min`, `max` and `defaultValue` (`mage.util.MultiAmountMessage`). Today `B/Prompts.java:650` sends the total minimum as `min`, which the table reads as "the least each one gets" (`F/lib/play/selection.ts:34`, `:141`). With two blockers the minimums add up to twice the damage and Confirm never enables; with trample the table demands the exact total, so nothing reaches the player.

New prompt shape (old fields kept):

```ts
| { kind: "distribute"; total: number; among: (ObjectId | SeatId)[]; min: number;
    /** The least the amounts may add up to. Missing: exactly `total`. */
    totalMin?: number;
    /** Per entry of `among`, in the same order. Missing: `min` to `total` each, starting as before. */
    limits?: { min: number; max: number; start: number }[] }
```

**Files:**
- Modify: `B/Prompts.java:613-653`
- Test: `BT/DistributeLimitsTest.java` (create)
- Modify: `F/lib/play/protocol.ts:187`, `F/lib/play/selection.ts:32-35,139-142`, `F/components/play/table/PromptBar.tsx:457-473`
- Test: `F/lib/play/distribute.test.ts` (create)
- Modify: `docs/play/protocol.md:143-144`

- [ ] **Step 1: Failing bridge test**

```java
package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import mage.util.MultiAmountMessage;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class DistributeLimitsTest {

    @Test
    void twoBlockersGetRowLimitsAndTheTotalRange() {
        // A 5/5 blocked by two creatures: all 5 must be assigned, each blocker may get 0 to 5.
        JsonObject p = new JsonObject();
        Prompts.distributeLimits(p, List.of(new MultiAmountMessage("a", 0, 5, 3), new MultiAmountMessage("b", 0, 5, 2)), 5, 5);
        assertEquals(5, p.get("total").getAsInt());
        assertEquals(5, p.get("totalMin").getAsInt());
        assertEquals(0, p.get("min").getAsInt());
        assertEquals("[{\"min\":0,\"max\":5,\"start\":3},{\"min\":0,\"max\":5,\"start\":2}]", p.get("limits").toString());
    }

    @Test
    void aStartOutsideItsRowIsPulledInside() {
        JsonObject p = new JsonObject();
        Prompts.distributeLimits(p, List.of(new MultiAmountMessage("a", 1, 3, 9)), 0, 3);
        assertEquals("[{\"min\":1,\"max\":3,\"start\":3}]", p.get("limits").toString());
        assertEquals(0, p.get("totalMin").getAsInt());
        assertEquals(1, p.get("min").getAsInt());
    }
}
```

- [ ] **Step 2: Run it, expect a compile failure** (`distributeLimits` does not exist): `-Dtest=DistributeLimitsTest`.

- [ ] **Step 3: Implement.** Add to `B/Prompts.java` (near `optionJson`):

```java
    /**
     * A "distribute" question's numbers. XMage gives a range for the sum and, per row, a least, a most and a
     * starting amount. `min` stays for older tables: the least any single row must get.
     */
    static void distributeLimits(JsonObject p, List<MultiAmountMessage> amounts, int totalMin, int totalMax) {
        JsonArray limits = new JsonArray();
        int least = Integer.MAX_VALUE;
        for (MultiAmountMessage m : amounts) {
            int max = Math.max(m.min, Math.min(m.max, totalMax));
            JsonObject row = new JsonObject();
            row.addProperty("min", m.min);
            row.addProperty("max", max);
            row.addProperty("start", Math.max(m.min, Math.min(m.defaultValue, max)));
            limits.add(row);
            least = Math.min(least, m.min);
        }
        p.addProperty("total", totalMax);
        p.addProperty("totalMin", Math.max(0, Math.min(totalMin, totalMax)));
        p.addProperty("min", amounts.isEmpty() ? 0 : least);
        p.add("limits", limits);
    }
```

In the `GAME_GET_MULTI_AMOUNT` case replace the two lines `p.addProperty("total", ep.max());` and `p.addProperty("min", ep.min());` with one call placed where the first was:

```java
                distributeLimits(p, amounts, ep.min(), ep.max());
```

- [ ] **Step 4: Run the bridge test, expect PASS.** Then run the whole bridge suite (`./mvnw -q "-Dxmage.lib=..." test`) and expect no new failure.

- [ ] **Step 5: Failing table test** `F/lib/play/distribute.test.ts`:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prompt } from "./protocol.ts";
import { answerFor, distributeRow, startSelection } from "./selection.ts";

type Distribute = Extract<Prompt, { kind: "distribute" }>;
const prompt = (over: Partial<Distribute>): Distribute => ({ id: "p", text: "", source: null, cancellable: false, kind: "distribute", total: 5, among: ["a", "b"], min: 0, ...over });

test("two blockers: the engine's starting amounts are used and can be confirmed", () => {
  const p = prompt({ totalMin: 5, limits: [{ min: 0, max: 5, start: 3 }, { min: 0, max: 5, start: 2 }] });
  const selection = startSelection(p);
  assert.deepEqual(selection.amounts, { a: 3, b: 2 });
  assert.deepEqual(answerFor(p, selection), { kind: "distribute", amounts: { a: 3, b: 2 } });
});

test("trample: less than the total may go to the blocker, the rest to the player", () => {
  const p = prompt({ total: 5, totalMin: 5, among: ["blocker", "seat2"], limits: [{ min: 2, max: 5, start: 2 }, { min: 0, max: 3, start: 3 }] });
  const selection = { ...startSelection(p), amounts: { blocker: 2, seat2: 3 } };
  assert.ok(answerFor(p, selection));
  assert.equal(answerFor(p, { ...selection, amounts: { blocker: 1, seat2: 4 } }), null); // under the blocker's least, over the player's most
});

test("a sum under the total is an answer when the engine allows it", () => {
  const p = prompt({ total: 5, totalMin: 0, limits: [{ min: 0, max: 5, start: 0 }, { min: 0, max: 5, start: 0 }] });
  assert.ok(answerFor(p, { ...startSelection(p), amounts: { a: 1, b: 0 } }));
});

test("starts that do not add up are repaired from the least amounts", () => {
  const p = prompt({ total: 5, totalMin: 5, limits: [{ min: 1, max: 5, start: 0 }, { min: 1, max: 2, start: 0 }] });
  assert.deepEqual(startSelection(p).amounts, { a: 4, b: 1 });
});

test("an older bridge without limits behaves as before", () => {
  const p = prompt({ total: 5, among: ["a", "b", "c"], min: 1 });
  assert.deepEqual(startSelection(p).amounts, { a: 3, b: 1, c: 1 });
  assert.deepEqual(distributeRow(p, 1), { min: 1, max: 5, start: 1 });
});
```

- [ ] **Step 6: Run it, expect FAIL** (`distributeRow` is not exported).

- [ ] **Step 7: Implement the table side.**

`F/lib/play/protocol.ts:187` becomes:

```ts
  | { kind: "distribute"; total: number; among: (ObjectId | SeatId)[]; min: number; /** The least the amounts may add up to. Missing: exactly `total`. */ totalMin?: number; /** Per entry of `among`. Missing: `min` to `total` each. */ limits?: { min: number; max: number; start: number }[] }
```

`F/lib/play/selection.ts`: add above `startSelection`

```ts
type Distribute = Extract<Prompt, { kind: "distribute" }>;

/** One row's least, most and starting amount. An older bridge sends no rows: `min` to `total`, as it always was. */
export function distributeRow(prompt: Distribute, index: number): { min: number; max: number; start: number } {
  return prompt.limits?.[index] ?? { min: prompt.min, max: prompt.total, start: prompt.min };
}

/** The least the amounts may add up to. */
export const distributeLeast = (prompt: Distribute): number => prompt.totalMin ?? prompt.total;

function startAmounts(prompt: Distribute): Record<string, number> {
  const rows = prompt.among.map((_, index) => distributeRow(prompt, index));
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  let values = rows.map((row) => row.start);
  if (!prompt.limits || sum(values) < distributeLeast(prompt) || sum(values) > prompt.total) {
    // The least each, then what is still owed goes to the rows in order, as far as each may take.
    values = rows.map((row) => row.min);
    let owed = Math.max(0, (prompt.limits ? distributeLeast(prompt) : prompt.total) - sum(values));
    values = values.map((value, index) => {
      const more = Math.min(owed, rows[index].max - value);
      owed -= more;
      return value + more;
    });
  }
  return Object.fromEntries(prompt.among.map((id, index) => [id, values[index]]));
}
```

Replace the body of the `distribute` branch in `startSelection` (lines 32-35) with `if (prompt.kind === "distribute") selection.amounts = startAmounts(prompt);` and the `distribute` case of `answerFor` with:

```ts
    case "distribute": {
      const total = prompt.among.reduce((sum, id) => sum + (selection.amounts[id] ?? 0), 0);
      const inRows = prompt.among.every((id, index) => {
        const row = distributeRow(prompt, index);
        const amount = selection.amounts[id] ?? 0;
        return amount >= row.min && amount <= row.max;
      });
      return total >= distributeLeast(prompt) && total <= prompt.total && inRows ? { kind: "distribute", amounts: selection.amounts } : null;
    }
```

`F/components/play/table/PromptBar.tsx:462-469`: import `distributeRow` from `@/lib/play/selection` and use the row limits

```tsx
            {prompt.among.map((id, index) => {
              const amount = selection.amounts[id] ?? 0;
              const row = distributeRow(prompt, index);
              return (
                <li key={id} className="play-line justify-between">
                  <span className="min-w-0 truncate">{label(id)}</span>
                  <Stepper value={amount} min={row.min} max={Math.min(row.max, amount + left)} onChange={(value) => change({ amounts: { ...selection.amounts, [id]: value } })} label={label(id)} />
                </li>
              );
            })}
```

- [ ] **Step 8: Run** `node --test src/lib/play/distribute.test.ts src/lib/play/extra.test.ts` and `npx tsc --noEmit`. Expect PASS and no type error. (`extra.test.ts:314-320` covers the old behaviour and must still pass.)

- [ ] **Step 9: Document.** In `docs/play/protocol.md:143-144` replace the `distribute` line and its comment with the new shape and: "`limits[i]` belongs to `among[i]`. The amounts must add up to between `totalMin` and `total`. Combat damage with trample: the defending player is a row, and a blocker's `min` is its lethal damage."

- [ ] **Step 10: Commit**

```bash
git add play-bridge/src/main/java/io/eregion/play/bridge/Prompts.java play-bridge/src/test/java/io/eregion/play/bridge/DistributeLimitsTest.java frontend/src/lib/play/protocol.ts frontend/src/lib/play/selection.ts frontend/src/lib/play/distribute.test.ts frontend/src/components/play/table/PromptBar.tsx docs/play/protocol.md
git commit -m "Play: damage assignment carries each row's limits, so two blockers and trample can be confirmed"
```

---

### Task 2: The bridge obeys the auto-pay switch

`B/Room.java:1933-1940` starts paying by itself whenever free sources cover the cost. The table's switch (`F/components/play/table/Table.tsx:236`) and Shift "pay by hand" (`payRun.byHand`) never reach the bridge.

New client message: `{ t: "autoPay"; on: boolean }`. Default on, so an older table behaves as today.

**Files:**
- Modify: `B/Room.java` (Seat fields near `:162`, dispatch `:769`, condition `:1934`)
- Modify: `B/Prompts.java` (helper), Test: `BT/AutoPaySwitchTest.java` (create)
- Modify: `F/lib/play/protocol.ts` (ClientMessage), `F/components/play/table/Table.tsx:778`
- Modify: `docs/play/protocol.md:186`

- [ ] **Step 1: Failing test**

```java
package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AutoPaySwitchTest {

    @Test
    void aNewPaymentIsPaidWithoutAskingOnlyWithTheSwitchOn() {
        assertTrue(Prompts.paysWithoutAsking(true, true, true));
        assertFalse(Prompts.paysWithoutAsking(false, true, true));   // switch off: always ask
        assertFalse(Prompts.paysWithoutAsking(true, false, true));   // not the player's own cast
        assertFalse(Prompts.paysWithoutAsking(true, true, false));   // free sources do not cover it
    }
}
```

- [ ] **Step 2: Run, expect compile failure.**

- [ ] **Step 3: Implement.** `B/Prompts.java`:

```java
    /** Whether a payment that just opened is paid by the bridge: the seat allows it, it is the seat's own cast, and free sources cover it. */
    static boolean paysWithoutAsking(boolean seatAllows, boolean ownCast, boolean freeSourcesCover) {
        return seatAllows && ownCast && freeSourcesCover;
    }
```

`B/Room.java`, in `Seat` beside `boolean passNoResponse = true;`:

```java
        /** The table's "auto pay mana" switch, as last sent. Off: every payment is asked. */
        boolean payAuto = true;
```

In the dispatch switch after the `autoPass` case:

```java
                    case "autoPay" -> s.payAuto = !m.has("on") || m.get("on").getAsBoolean();
```

Replace the condition at `:1934-1935` with:

```java
            if (!s.autoPay && ep.method() == ClientCallbackMethod.GAME_PLAY_MANA && !"mana".equals(s.refusedFor)
                    && Prompts.paysWithoutAsking(s.payAuto, s.activating, Prompts.freeSourcesCover(pay, Texts.manaCost(ep.text())))) {
```

The player's own "Pay the rest" button (`answer` kind `mana` with `done: true`) still sets `s.autoPay` and is untouched: that is the player asking.

- [ ] **Step 4: Run** `-Dtest=AutoPaySwitchTest`, then the full bridge suite. Expect PASS.

- [ ] **Step 5: Table sends the switch.** `F/lib/play/protocol.ts`, in `ClientMessage` after the `autoPass` line:

```ts
  | { t: "autoPay"; on: boolean } // off: the adapter asks for every payment instead of tapping free sources itself
```

`F/components/play/table/Table.tsx`, directly after the effect that contains line 778:

```tsx
  // The bridge taps for the player too: it has to know when the player wants to pay by hand.
  useEffect(() => {
    if (session.ready) adapter.current?.send({ t: "autoPay", on: autoPay && !payRun.byHand });
  }, [session.ready, autoPay, payRun.byHand]);
```

Check `F/lib/play/mockAdapter.ts` and `F/lib/play/mockGame.ts` handle an unknown `t` without throwing (search for `"autoPass"` there and add `"autoPay"` to the same ignore path if messages are switched on exhaustively).

- [ ] **Step 6: Order check.** Shift-cast sets `payRun.byHand` in the same handler that sends the `act` answer (`Table.tsx:889,939,1170`). The effect runs after render, so the `autoPay` message would arrive after `act`. Read those three call sites and, where `act` is sent with by-hand intent, send `adapter.current?.send({ t: "autoPay", on: false })` on the line before the `act` send. Verify by running the table against the dev bridge: Shift-cast a one-mana spell with one untapped land and confirm the payment prompt appears and the land stays untapped.

- [ ] **Step 7:** `npx tsc --noEmit`, `node --test src/lib/play/*.test.ts`. Expect PASS.

- [ ] **Step 8: Document** the message in `docs/play/protocol.md` under the `autoPass` line (`:186`) and in the "older table / older adapter" list at `:225`.

- [ ] **Step 9: Commit**

```bash
git add play-bridge/src/main/java/io/eregion/play/bridge/Room.java play-bridge/src/main/java/io/eregion/play/bridge/Prompts.java play-bridge/src/test/java/io/eregion/play/bridge/AutoPaySwitchTest.java frontend/src/lib/play/protocol.ts frontend/src/components/play/table/Table.tsx docs/play/protocol.md
git commit -m "Play: the bridge asks for payment when the table's auto pay is off or the cast is by hand"
```

---

### Task 3: Searching for one card cannot fail by one click

A fetch land's search is a `pick` with `min` 0, `max` 1, `optional` true. `isQuickPick` (`F/lib/play/flow.ts:297`) wants `min === 1`, so the first tap only selects, and the main button reads "Choose none" until then (`F/components/play/table/PromptBar.tsx:364`).

**Files:**
- Modify: `F/lib/play/flow.ts:296-299`, `F/components/play/table/PromptBar.tsx:352-366`
- Test: `F/lib/play/flow.test.ts` (append)

- [ ] **Step 1: Failing test**, appended to `F/lib/play/flow.test.ts` (reuse the file's existing imports; add `isQuickPick` to the import from `./flow.ts` if missing):

```ts
test("a search for up to one card is answered by the first tap", () => {
  const search = { id: "p", text: "", source: null, cancellable: false, kind: "pick", min: 0, max: 1, objects: ["a", "b"], seats: [], optional: true, shown: [] } as const;
  assert.equal(isQuickPick(search), true);
  assert.equal(isQuickPick({ ...search, max: 2 }), false);
  assert.equal(isQuickPick({ ...search, min: 1, optional: false }), true);
});
```

- [ ] **Step 2: Run** `node --test src/lib/play/flow.test.ts`, expect the first assertion to FAIL.

- [ ] **Step 3: Implement.** `F/lib/play/flow.ts`:

```ts
/** A pick that is answered by the first tap: one thing at most is wanted, so there is nothing to count. */
export function isQuickPick(prompt: Prompt | null): boolean {
  return !!prompt && prompt.kind === "pick" && prompt.max === 1 && prompt.min <= 1;
}
```

In `PromptBar.tsx` the quick branch already shows "Choose none" as a plain (not `main`) button when `prompt.optional`. Change its label for a search so the consequence is said: add copy key `"table.findNothing": "Find nothing"` to `F/lib/play/copy.ts` (keep the file's alphabetical order) and to `docs/play/copy/en.json` and `docs/play/copy/pt-BR.json` ("Não buscar nada"), then:

```tsx
            {quick ? (
              prompt.optional && <Act onClick={() => answer({ kind: "pick", ids: [] })}>{t(prompt.shown.length > 0 ? "table.findNothing" : "table.chooseNone")}</Act>
            ) : selection.picks.length === 0 && prompt.optional && prompt.cancellable ? (
```

- [ ] **Step 4: Check the callers.** `grep -n "isQuickPick" -r frontend/src` and read each use: the Enter-key path in `flow.ts` (`keyOutcome`) must not answer an empty quick pick with "choose none". Add to the test:

```ts
test("Enter never fails a search with nothing chosen", () => {
  const search = { id: "p", text: "", source: null, cancellable: false, kind: "pick", min: 0, max: 1, objects: ["a"], seats: [], optional: true, shown: [] } as const;
  assert.equal(keyOutcome({ key: "Enter", prompt: search, selection: startSelection(search) } as never), null);
});
```

Match `keyOutcome`'s real parameter shape from the neighbouring tests in the file (drop the `as never` once the shape is right). If it returns an answer, add in `flow.ts` before `const ready = answerFor(...)`: `if (isQuickPick(prompt) && selection.picks.length === 0) return null;`.

- [ ] **Step 5: Run** the flow tests and `npx tsc --noEmit`. Expect PASS.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/lib/play/flow.ts frontend/src/lib/play/flow.test.ts frontend/src/components/play/table/PromptBar.tsx frontend/src/lib/play/copy.ts docs/play/copy/en.json docs/play/copy/pt-BR.json
git commit -m "Play: a search for one card is answered by tapping it, and finding nothing is its own button"
```

---

### Task 4: Creature types ranked by the chooser's own deck

`F/lib/play/longChoice.ts` ranks by visible cards only and `F/components/play/table/LongChoice.tsx:38-41` always renders the whole list. The bridge holds each seat's full deck list (`B/Room.java:87`, `:421`), which that player may know.

New optional field on a `choice` prompt: `suggested?: string[]` — option keys, best first.

**Files:**
- Create: `B/TypeRanking.java`, Test: `BT/TypeRankingTest.java`
- Modify: `B/Room.java` (where a `choice` prompt is presented to a seat), `F/lib/play/protocol.ts:180`, `F/lib/play/longChoice.ts`, `F/components/play/table/LongChoice.tsx`
- Test: `F/lib/play/longChoice.test.ts` (append)
- Modify: `docs/play/protocol.md:132`

- [ ] **Step 1: Failing bridge test**

```java
package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class TypeRankingTest {

    @Test
    void theTypesMostOfTheDeckSharesComeFirst() {
        List<String> typeLines = List.of(
                "Legendary Creature — Human Cleric", "Creature — Angel", "Creature — Angel Warrior",
                "Creature — Demon", "Creature — Angel", "Artifact", "Legendary Creature — Time Lord Doctor");
        List<String> options = List.of("Advisor", "Angel", "Cleric", "Demon", "Human", "Time Lord", "Warrior", "Zombie");
        assertEquals(List.of("Angel", "Cleric", "Demon", "Human", "Time Lord", "Warrior"), TypeRanking.suggest(options, typeLines, 8));
    }

    @Test
    void engineMarksOnTheOptionAreIgnoredAndTheCountIsCapped() {
        List<String> typeLines = List.of("Creature — Cat", "Creature — Cat", "Creature — Dog");
        assertEquals(List.of("Cat (me)"), TypeRanking.suggest(List.of("Cat (me)", "Dog (opponent)"), typeLines, 1));
    }

    @Test
    void aChoiceThatIsNotAboutTypesGetsNothing() {
        assertEquals(List.of(), TypeRanking.suggest(List.of("Red", "Blue"), List.of("Creature — Angel"), 8));
    }
}
```

- [ ] **Step 2: Run, expect compile failure.**

- [ ] **Step 3: Implement** `B/TypeRanking.java`:

```java
package io.eregion.play.bridge;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/** Which of a long choice's options the chooser's own deck carries as a subtype, the most common first. */
final class TypeRanking {

    private TypeRanking() {
    }

    /**
     * @param options   the option labels, in the order offered (a label may end in XMage's "(me)" or "(opponent)")
     * @param typeLines the type line of every card in the chooser's deck, one per copy
     * @return at most {@code limit} labels; ties keep the offered order
     */
    static List<String> suggest(List<String> options, List<String> typeLines, int limit) {
        List<String> subtypes = new ArrayList<>();
        for (String line : typeLines) {
            int dash = line.indexOf('—');
            if (dash >= 0) {
                subtypes.add(" " + line.substring(dash + 1).trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ") + " ");
            }
        }
        record Counted(String label, int count, int at) {
        }
        List<Counted> counted = new ArrayList<>();
        for (int i = 0; i < options.size(); i++) {
            String word = " " + options.get(i).replaceAll("\\s*\\([^()]*\\)\\s*$", "").trim().toLowerCase(Locale.ROOT) + " ";
            int count = 0;
            for (String line : subtypes) {
                if (line.contains(word)) {
                    count++;
                }
            }
            if (count > 0) {
                counted.add(new Counted(options.get(i), count, i));
            }
        }
        counted.sort(Comparator.comparingInt((Counted c) -> -c.count()).thenComparingInt(Counted::at));
        return counted.stream().limit(limit).map(Counted::label).toList();
    }
}
```

The first test expects ties in offered order: Angel 3, then Cleric, Demon, Human, Time Lord, Warrior at 1 each, alphabetical because the options are.

- [ ] **Step 4: Run** `-Dtest=TypeRankingTest`, expect PASS.

- [ ] **Step 5: Wire it in.** Read `B/Room.java:80-95` and `:415-425` to see how a seat's `DeckCardLists` is kept, and `B/CardCatalog.java` for how a deck entry resolves to a card (type line). In `present(Seat, EnginePrompt)` (or where `Prompts.open` is called for a seat), after the prompt JSON is built and when `kind` is `choice` with 16 or more options:

```java
        if (open.kind.equals("choice") && open.json.getAsJsonArray("options").size() >= 16) {
            List<String> labels = new ArrayList<>();
            List<String> keys = new ArrayList<>();
            for (com.google.gson.JsonElement e : open.json.getAsJsonArray("options")) {
                keys.add(e.getAsJsonObject().get("key").getAsString());
                labels.add(e.getAsJsonObject().get("label").getAsString());
            }
            JsonArray suggested = new JsonArray();
            for (String label : TypeRanking.suggest(labels, deckTypeLines(s), 8)) {
                suggested.add(keys.get(labels.indexOf(label)));
            }
            if (!suggested.isEmpty()) {
                open.json.add("suggested", suggested);
            }
        }
```

Write `private List<String> deckTypeLines(Seat s)` from what those two places show: one type line per card copy in the seat's main deck and command zone, empty list when the deck is unknown. Cache the result on the seat (`s.deckTypeLines`), since a deck does not change during a game. Type lines must use the em dash form the test uses; if the catalog gives supertypes, types and subtypes separately, join them as `"<types> — <subtypes>"`.

- [ ] **Step 6: Failing table test**, appended to `F/lib/play/longChoice.test.ts`:

```ts
test("the bridge's suggestions come first, in its order, before what the table can see", () => {
  const options = ["Angel", "Cat", "Demon", "Human"].map((label) => ({ key: label, label }));
  const split = splitChoice(options, null, "Choose a creature type", ["Demon", "Angel"]);
  assert.deepEqual(split.yours.map((one) => one.key), ["Demon", "Angel"]);
});
```

- [ ] **Step 7: Run, expect FAIL** (fourth argument unknown / empty result).

- [ ] **Step 8: Implement the table side.**

`F/lib/play/protocol.ts:180`: add `/** Option keys worth showing first, best first: the types the chooser's own deck carries. */ suggested?: string[]` to the `choice` body.

`F/lib/play/longChoice.ts`: change the signature and start of `splitChoice`:

```ts
export function splitChoice(options: readonly ChoiceOption[], seat: Seat | null | undefined, text = "", suggested: readonly string[] = []): SplitChoice {
  const byType = /type/i.test(text) || !/name/i.test(text);
  const label = byType ? "Your types" : "Your cards";
  if (suggested.length > 0) {
    const byKey = new Map(options.map((option) => [option.key, option]));
    return { yours: suggested.flatMap((key) => byKey.get(key) ?? []), label: "In your deck" };
  }
  if (!seat) return { yours: [], label };
```

Also correct the comment at line 65: the engine's "(me)" mark counts the hand and public zones, not the library.

`F/components/play/table/LongChoice.tsx`: pass `prompt.suggested`, and show the full list only when searching or asked for.

```tsx
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const { yours, label } = useMemo(() => splitChoice(prompt.options, seat, prompt.text, prompt.suggested), [prompt.options, seat, prompt.text, prompt.suggested]);
  const found = useMemo(() => searchOptions(prompt.options, query), [prompt.options, query]);
  const listed = query.trim() !== "" || all || yours.length === 0;
```

and replace the last `<ul>` with:

```tsx
      {listed ? (
        <ul className={`${listClass} pa-long-all`}>
          {found.map((option) => row(option))}
          {found.length === 0 && <li className="pa-long-none">{`Nothing called "${query.trim()}"`}</li>}
        </ul>
      ) : (
        <button type="button" className={optionClass} onClick={() => setAll(true)}>
          {`Show all ${prompt.options.length}`}
        </button>
      )}
```

- [ ] **Step 9: Run** `node --test src/lib/play/longChoice.test.ts`, `npx tsc --noEmit`, the full bridge suite. Expect PASS.

- [ ] **Step 10: Document** `suggested` in `docs/play/protocol.md:132`. Commit:

```bash
git add play-bridge/src/main/java/io/eregion/play/bridge/TypeRanking.java play-bridge/src/test/java/io/eregion/play/bridge/TypeRankingTest.java play-bridge/src/main/java/io/eregion/play/bridge/Room.java frontend/src/lib/play/protocol.ts frontend/src/lib/play/longChoice.ts frontend/src/lib/play/longChoice.test.ts frontend/src/components/play/table/LongChoice.tsx docs/play/protocol.md
git commit -m "Play: a creature type choice shows the types in the chooser's deck first, the full list on request"
```

---

### Task 5: Changing a face by hand — find the gate, then fix it

Three gates could each explain the report and nobody has reproduced it: the manual engine switch defaults to off (`B/Config.java:31`, not set in `play-bridge/run.sh` / `run.ps1`); transform and flip are offered only on the battlefield (`B/Manual.java:172-177`); modal double-faced cards have no action and `B/Manual.java:168` withholds "face down" from any two-faced card.

**Files:** decided by step 1. Likely `play-bridge/run.sh`, `play-bridge/run.ps1`, `play-bridge/README.md`, `B/Manual.java`, `BT/ManualTest.java`, `play-engine-ext/`.

- [ ] **Step 1: Reproduce.** Start the XMage server and the bridge the way the owner does (`play-bridge/run.sh --dev`, see `play-bridge/README.md`), open a manual-rules table with a deck holding one transforming card (for example Delver of Secrets) and one modal double-faced card (for example a Zendikar Rising pathway land). For each, in hand and on the battlefield, open the card menu and record which face actions are offered and what each does. Record whether `BRIDGE_MANUAL_ENGINE` was set. Write the findings as a table in the commit message of step 4.

- [ ] **Step 2: Fix the switch if it was the gate.** If manual actions were missing entirely with the variable unset: the engine extension is part of every install we ship, so make the bridge default match. In `B/Config.java` change the default from `"off"` to `"on"`, keep `off` as the documented way to disable, and update the sentence in `play-bridge/README.md` that describes it. Add to `BT/ManualTest.java` nothing for this (environment read); verify by running step 1 again with the variable unset.

- [ ] **Step 3: Fix missing actions if they were the gate.** For each face action that step 1 shows missing, first add a failing case to `BT/ManualTest.java` in the style of the existing cases there (they build an object JSON and assert the keys `Manual` offers), then change `B/Manual.java`. Expected changes, to be confirmed by step 1:
  - A two-faced card on the battlefield that is neither transformable nor flippable per `facts` (a modal double-faced card) gets `transform`, so the player can turn it to its other face. Check `play-engine-ext/` for what the extension's transform does to a modal card before offering it; if the extension refuses, extend it there and say so in the commit.
  - A two-faced card in hand gets no face action (it has no face on the table yet); the table's F key keeps previewing the other side. If the owner's complaint was that F changes nothing for others, that is this, and the fix is the menu wording, not the engine.

- [ ] **Step 4: Run** the full bridge suite, repeat step 1's table, and commit the files changed with a message naming the gate that was found.

---

### Task 6: End-to-end check of part 1

- [ ] **Step 1:** Hand to the play-qa agent: one real game against bots through the dev bridge and a browser, covering — a 5-power attacker blocked by two creatures (assign damage, confirm); a trampler blocked by one creature (excess to the player); a fetch land (tap the land card in the search, it comes into play); a "choose a creature type" card (deck types listed first, "Show all" works, search works); auto pay off (cast a spell, the payment is asked, nothing taps by itself) and on (tapped lands are the ones expected); a transform by hand.
- [ ] **Step 2:** Every failure becomes a failing test and a fix in the task it belongs to before part 2 starts.

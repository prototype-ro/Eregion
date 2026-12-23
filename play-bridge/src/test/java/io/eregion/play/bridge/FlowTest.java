package io.eregion.play.bridge;

import mage.constants.PhaseStep;
import mage.constants.PlayerAction;
import mage.players.net.SkipPrioritySteps;
import mage.players.net.UserSkipPrioritySteps;
import org.junit.jupiter.api.Test;

import java.util.EnumSet;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/** Hidden steps (play flow part 2): when a seat is asked for priority, with which flow, and what the passes do. */
class FlowTest {

    private static final Set<PhaseStep> MAINS = EnumSet.of(PhaseStep.PRECOMBAT_MAIN, PhaseStep.POSTCOMBAT_MAIN);
    private static final Set<PhaseStep> TRICKS = EnumSet.of(PhaseStep.DECLARE_ATTACKERS, PhaseStep.DECLARE_BLOCKERS,
            PhaseStep.FIRST_COMBAT_DAMAGE);
    private static final boolean[] BOTH = {true, false};

    /** One seat at one priority; the defaults are an empty stack, nothing to play, another player's turn, Hold off. */
    private static final class At {
        PhaseStep step;
        boolean stackEmpty = true, canRespond, ownTurn, hold, canAttack = true, inCombat, combatAsked, okToAll;

        static At step(PhaseStep step) {
            At a = new At();
            a.step = step;
            return a;
        }

        At stack() { stackEmpty = false; return this; }
        At canRespond(boolean v) { canRespond = v; return this; }
        At own(boolean v) { ownTurn = v; return this; }
        At hold(boolean v) { hold = v; return this; }
        At noAttackers() { canAttack = false; return this; }
        At inCombat(boolean v) { inCombat = v; return this; }
        At combatAsked() { combatAsked = true; return this; }
        At okToAll() { okToAll = true; return this; }

        String flow() {
            Flow.Verdict v = Flow.decide(new Flow.Facts(step, stackEmpty, canRespond, ownTurn, hold, canAttack, inCombat,
                    combatAsked, okToAll));
            assertEquals(v.ask(), v.flow() != null, "a flow exactly when asked, at " + step);
            return v.ask() ? v.flow() : "pass";
        }
    }

    // ------------------------------------------------------------------ the rule, every step

    /** The active seat, Hold off, empty stack, no combat: asked in its two main phases only. */
    @Test
    void theActiveSeatIsAskedInItsMainPhasesOnly() {
        for (PhaseStep step : PhaseStep.values()) {
            String want = step == PhaseStep.PRECOMBAT_MAIN ? "main" : step == PhaseStep.POSTCOMBAT_MAIN ? "afterCombat" : "pass";
            assertEquals(want, At.step(step).own(true).flow(), "own turn, empty stack, nothing to play, at " + step);
            // What the seat could play makes no difference outside combat: the step is passed all the same.
            assertEquals(want, At.step(step).own(true).canRespond(true).flow(), "own turn, empty stack, something to play, at " + step);
        }
    }

    /** A seat whose turn it is not, Hold off, empty stack, not attacked: never asked, its opponent's main phases included. */
    @Test
    void aSeatIsNeverAskedOnAnEmptyStackInAnotherPlayersTurn() {
        for (PhaseStep step : PhaseStep.values()) {
            for (boolean canRespond : BOTH) {
                assertEquals("pass", At.step(step).canRespond(canRespond).flow(), "other turn at " + step + " can " + canRespond);
            }
        }
    }

    /** Something on the stack: asked when the seat can respond, in every step and on every turn; else passed. */
    @Test
    void theStackStopsASeatThatCanRespondInEveryStep() {
        for (PhaseStep step : PhaseStep.values()) {
            for (boolean own : BOTH) {
                for (boolean inCombat : BOTH) {
                    assertEquals("respond", At.step(step).stack().canRespond(true).own(own).inCombat(inCombat).flow(),
                            "can respond at " + step + " own " + own);
                    assertEquals("pass", At.step(step).stack().own(own).inCombat(inCombat).flow(),
                            "cannot respond at " + step + " own " + own);
                }
            }
        }
    }

    /** Hold on: asked at every priority. The flow still says why when there is another reason than Hold. */
    @Test
    void holdAsksAtEveryPriority() {
        for (PhaseStep step : PhaseStep.values()) {
            for (boolean own : BOTH) {
                for (boolean canRespond : BOTH) {
                    String empty = own && step == PhaseStep.PRECOMBAT_MAIN ? "main"
                            : own && step == PhaseStep.POSTCOMBAT_MAIN ? "afterCombat" : "held";
                    assertEquals(empty, At.step(step).own(own).canRespond(canRespond).hold(true).flow(),
                            "hold, empty stack, at " + step + " own " + own);
                    assertEquals(canRespond ? "respond" : "held", At.step(step).stack().own(own).canRespond(canRespond).hold(true).flow(),
                            "hold, stack, at " + step + " own " + own);
                }
            }
        }
    }

    // ------------------------------------------------------------------ combat tricks

    /**
     * In combat with an empty stack a seat that attacks or is attacked, and can respond, is asked once after attackers,
     * once after blockers and once after first-strike damage; nowhere else, and nobody else.
     */
    @Test
    void aSeatInTheCombatIsAskedWhereATrickIsPossible() {
        for (PhaseStep step : PhaseStep.values()) {
            if (MAINS.contains(step)) {
                continue;       // own main phases have their own flow, tested above
            }
            for (boolean own : BOTH) {
                String where = " at " + step + " own " + own;
                assertEquals(TRICKS.contains(step) ? "combat" : "pass",
                        At.step(step).own(own).inCombat(true).canRespond(true).flow(), "in the combat, can respond," + where);
                assertEquals("pass", At.step(step).own(own).inCombat(true).flow(), "in the combat, nothing to respond with," + where);
                assertEquals("pass", At.step(step).own(own).canRespond(true).flow(), "not in the combat," + where);
                assertEquals("pass", At.step(step).own(own).inCombat(true).canRespond(true).combatAsked().flow(),
                        "asked once already in this step," + where);
            }
        }
    }

    @Test
    void theTrickPointsAreAfterAttackersAfterBlockersAndAfterFirstStrikeDamage() {
        for (PhaseStep step : PhaseStep.values()) {
            assertEquals(TRICKS.contains(step), Flow.trickPoint(step), String.valueOf(step));
        }
        assertFalse(Flow.trickPoint(null));
    }

    /** With Hold the seat is asked in the trick steps anyway; "combat" only while that is a reason of its own. */
    @Test
    void holdInCombat() {
        for (PhaseStep step : TRICKS) {
            assertEquals("combat", At.step(step).inCombat(true).canRespond(true).hold(true).flow());
            assertEquals("held", At.step(step).inCombat(true).canRespond(true).hold(true).combatAsked().flow());
            assertEquals("held", At.step(step).inCombat(true).hold(true).flow());
        }
    }

    // ------------------------------------------------------------------ nothing to attack with

    /** Own first main phase with no creature that could attack: End turn only. Hold keeps Attack, its plain pass. */
    @Test
    void withoutAttackersTheFirstMainPhaseOffersEndTurnOnly() {
        assertEquals("afterCombat", At.step(PhaseStep.PRECOMBAT_MAIN).own(true).noAttackers().flow());
        assertEquals("afterCombat", At.step(PhaseStep.PRECOMBAT_MAIN).own(true).noAttackers().canRespond(true).flow());
        assertEquals("main", At.step(PhaseStep.PRECOMBAT_MAIN).own(true).noAttackers().hold(true).flow());
        assertEquals("afterCombat", At.step(PhaseStep.POSTCOMBAT_MAIN).own(true).noAttackers().flow());
        for (PhaseStep step : PhaseStep.values()) {
            assertEquals("pass", At.step(step).noAttackers().flow(), "another player's turn at " + step);
        }
    }

    // ------------------------------------------------------------------ OK to all

    /** After "OK to all" the seat's priorities are passed while nothing new is on the stack, on anyone's turn. */
    @Test
    void okToAllPassesUntilSomethingNewIsOnTheStack() {
        for (PhaseStep step : PhaseStep.values()) {
            for (boolean own : BOTH) {
                assertEquals("pass", At.step(step).stack().canRespond(true).own(own).okToAll().flow(), "nothing new at " + step);
                // The room drops okToAll as soon as a new object is on the stack: the seat is asked again.
                assertEquals("respond", At.step(step).stack().canRespond(true).own(own).flow(), "something new at " + step);
                assertEquals("respond", At.step(step).stack().canRespond(true).own(own).okToAll().hold(true).flow(), "Hold asks at " + step);
            }
        }
    }

    // ------------------------------------------------------------------ the whole table

    /** The only flows on the wire are the contract's five. */
    @Test
    void theFlowsAreTheContractsFive() {
        Set<String> seen = new java.util.TreeSet<>();
        for (PhaseStep step : PhaseStep.values()) {
            for (int bits = 0; bits < 256; bits++) {
                Flow.Verdict v = Flow.decide(new Flow.Facts(step, (bits & 1) != 0, (bits & 2) != 0, (bits & 4) != 0,
                        (bits & 8) != 0, (bits & 16) != 0, (bits & 32) != 0, (bits & 64) != 0, (bits & 128) != 0));
                if (v.ask()) {
                    seen.add(v.flow());
                }
                // Hold never loses a question, and nothing but Hold gives "held".
                Flow.Verdict held = Flow.decide(new Flow.Facts(step, (bits & 1) != 0, (bits & 2) != 0, (bits & 4) != 0,
                        true, (bits & 16) != 0, (bits & 32) != 0, (bits & 64) != 0, (bits & 128) != 0));
                assertTrue(held.ask(), "Hold asks at " + step + " " + bits);
                if ((bits & 8) == 0) {
                    assertNotEquals("held", v.flow(), "held without Hold at " + step + " " + bits);
                }
            }
        }
        assertEquals(Set.of("respond", "main", "afterCombat", "combat", "held"), seen);
    }

    /** A step the bridge cannot name is never passed for the seat. */
    @Test
    void anUnknownStepIsAsked() {
        assertEquals("held", At.step(null).own(true).flow());
        assertEquals("held", At.step(null).stack().flow());
        assertEquals("respond", At.step(null).stack().canRespond(true).flow());
    }

    // ------------------------------------------------------------------ the engine's own skips

    /** Without Hold the engine asks on an empty stack only in the seat's own main phases (and the steps it always asks). */
    @Test
    void theEngineSkipsTheHiddenSteps() {
        UserSkipPrioritySteps stops = XmageSession.hiddenStops();
        for (PhaseStep step : PhaseStep.values()) {
            boolean hasSkip = EnumSet.of(PhaseStep.UPKEEP, PhaseStep.DRAW, PhaseStep.PRECOMBAT_MAIN, PhaseStep.BEGIN_COMBAT,
                    PhaseStep.END_COMBAT, PhaseStep.POSTCOMBAT_MAIN, PhaseStep.END_TURN).contains(step);
            // XMage passes for the player, without asking, exactly when this is false and the stack is empty.
            assertEquals(!hasSkip || MAINS.contains(step), stops.getYourTurn().isPhaseStepSet(step), "own turn, " + step);
            assertEquals(!hasSkip, stops.getOpponentTurn().isPhaseStepSet(step), "another player's turn, " + step);
            // The engine never skips a step the rule could ask in without Hold, whatever the seat can do.
            for (boolean own : BOTH) {
                SkipPrioritySteps turn = own ? stops.getYourTurn() : stops.getOpponentTurn();
                for (int bits = 0; bits < 16; bits++) {
                    At at = At.step(step).own(own).canRespond((bits & 1) != 0).inCombat((bits & 2) != 0);
                    if ((bits & 4) != 0) at.noAttackers();
                    if ((bits & 8) != 0) at.combatAsked();
                    assertTrue(turn.isPhaseStepSet(step) || at.flow().equals("pass"), "engine skips a step the rule asks in: " + step);
                }
            }
        }
        // Attackers and blockers are still asked of a seat that has creatures for them, also during a long pass.
        assertTrue(stops.isStopOnDeclareAttackers());
        assertTrue(stops.isStopOnDeclareBlockersWithAnyPermanents());
        assertFalse(stops.isStopOnDeclareBlockersWithZeroPermanents());
        // The older long passes end where they say (an end step, a main phase).
        assertTrue(stops.isStopOnAllMainPhases());
        assertTrue(stops.isStopOnAllEndPhases());
        assertTrue(stops.isStopOnStackNewObjects());
    }

    /** Hold on (or an older long pass on its way to a step): the engine asks everywhere, as it did before. */
    @Test
    void holdTurnsEveryEngineStopOn() {
        assertFalse(Flow.allStops(false, null, true));
        assertTrue(Flow.allStops(true, null, true), "Hold");
        assertTrue(Flow.allStops(false, Flow.Stop.END_STEP, true), "to an end step");
        assertTrue(Flow.allStops(false, Flow.Stop.MAIN, true), "to a main phase");
        assertTrue(Flow.allStops(false, null, false), "the rule switched off (BRIDGE_SMART_PASS=off)");
        UserSkipPrioritySteps all = XmageSession.tableStops();
        for (SkipPrioritySteps turn : new SkipPrioritySteps[]{all.getYourTurn(), all.getOpponentTurn()}) {
            for (PhaseStep step : PhaseStep.values()) {
                assertTrue(turn.isPhaseStepSet(step), "asks at " + step);
            }
        }
    }

    // ------------------------------------------------------------------ the buttons and the older long passes

    private static Flow.LongPass pass(String until, PhaseStep step, boolean stackEmpty, boolean ownTurn, String flow) {
        return Flow.longPass(until, step, stackEmpty, ownTurn, flow);
    }

    private static void assertPlain(Flow.LongPass p, String why) {
        assertNull(p.action(), why);
        assertNull(p.stop(), why);
        assertFalse(p.noAttack(), why);
        assertFalse(p.okToAll(), why);
    }

    @Test
    void attackAndOkArePlainPasses() {
        for (String until : new String[]{null, "nextStep", "somethingNew"}) {
            assertPlain(pass(until, PhaseStep.PRECOMBAT_MAIN, true, true, "main"), "Attack, until " + until);
            assertPlain(pass(until, PhaseStep.UPKEEP, false, false, "respond"), "OK, until " + until);
            assertPlain(pass(until, PhaseStep.DECLARE_BLOCKERS, true, false, "combat"), "OK in combat, until " + until);
        }
    }

    /** End turn where Attack was offered: XMage's pass to the next turn, and the attack it would still ask about is not made. */
    @Test
    void endTurnBeforeCombatDeclaresNoAttack() {
        Flow.LongPass p = pass("endOfTurn", PhaseStep.PRECOMBAT_MAIN, true, true, "main");
        assertEquals(PlayerAction.PASS_PRIORITY_UNTIL_NEXT_TURN, p.action());
        assertNull(p.stop());
        assertTrue(p.noAttack());
        assertFalse(p.okToAll());
    }

    /**
     * End turn in the first main phase of a seat that had nothing to attack with: the same long pass, but an attacker
     * that turns up after all (a token with haste made at the beginning of combat) is still asked about.
     */
    @Test
    void endTurnWithoutAttackersStillAsksAboutASurpriseAttacker() {
        Flow.LongPass p = pass("endOfTurn", PhaseStep.PRECOMBAT_MAIN, true, true, "afterCombat");
        assertEquals(PlayerAction.PASS_PRIORITY_UNTIL_NEXT_TURN, p.action());
        assertFalse(p.noAttack());
    }

    /** End turn after combat is a plain pass: an extra combat phase still asks, and nothing can run into a later turn. */
    @Test
    void endTurnAfterCombatIsAPlainPass() {
        assertPlain(pass("endOfTurn", PhaseStep.POSTCOMBAT_MAIN, true, true, "afterCombat"), "own second main, empty stack");
        // Anywhere else it is XMage's pass to the next turn, as for the older table.
        for (PhaseStep step : PhaseStep.values()) {
            if (step != PhaseStep.POSTCOMBAT_MAIN) {
                assertEquals(PlayerAction.PASS_PRIORITY_UNTIL_NEXT_TURN, pass("endOfTurn", step, true, true, "held").action(), "own " + step);
            }
            assertEquals(PlayerAction.PASS_PRIORITY_UNTIL_NEXT_TURN, pass("endOfTurn", step, true, false, "held").action(), "other " + step);
            assertFalse(pass("endOfTurn", step, true, false, "held").noAttack(), "another player's turn at " + step);
        }
        assertEquals(PlayerAction.PASS_PRIORITY_UNTIL_NEXT_TURN,
                pass("endOfTurn", PhaseStep.POSTCOMBAT_MAIN, false, true, "respond").action(), "with something on the stack");
    }

    /** OK to all is kept by the room (XMage's own stops for new objects only on the active player's side). */
    @Test
    void okToAllIsNotXmagesLongPass() {
        for (boolean own : BOTH) {
            Flow.LongPass p = pass("stackEmpty", PhaseStep.UPKEEP, false, own, "respond");
            assertNull(p.action());
            assertTrue(p.okToAll());
            assertNull(p.stop());
            assertFalse(p.noAttack());
            assertPlain(pass("stackEmpty", PhaseStep.UPKEEP, true, own, "held"), "nothing on the stack: a plain pass");
        }
    }

    @Test
    void theOlderLongPassesStillWork() {
        PhaseStep main = PhaseStep.PRECOMBAT_MAIN;
        assertEquals(PlayerAction.PASS_PRIORITY_UNTIL_MY_NEXT_TURN, pass("myTurn", main, true, false, null).action());
        assertNull(pass("myTurn", main, true, false, null).stop());

        Flow.LongPass endStep = pass("endStep", main, true, false, null);
        assertEquals(PlayerAction.PASS_PRIORITY_UNTIL_TURN_END_STEP, endStep.action());
        assertEquals(Flow.Stop.END_STEP, endStep.stop());

        Flow.LongPass nextMain = pass("nextMain", PhaseStep.UPKEEP, true, false, null);
        assertEquals(PlayerAction.PASS_PRIORITY_UNTIL_NEXT_MAIN_PHASE, nextMain.action());
        assertEquals(Flow.Stop.MAIN, nextMain.stop());

        Flow.LongPass before = pass("endStepBeforeMyTurn", main, true, false, null);
        assertEquals(PlayerAction.PASS_PRIORITY_UNTIL_END_STEP_BEFORE_MY_NEXT_TURN, before.action());
        assertEquals(Flow.Stop.END_STEP, before.stop());

        for (String until : Prompts.PASS_UNTIL) {
            assertFalse(pass(until, main, true, false, null).noAttack(), until + " from a table that sends no flow");
            assertFalse(pass(until, main, true, false, "held").noAttack(), until + " on another player's turn");
        }
    }

    /**
     * "To the end step" sent in an end step: XMage would run through the whole next turn, the sender's own included
     * (audit 2026-12-23). The seat is in that end step already, so it is a plain pass.
     */
    @Test
    void toTheEndStepInAnEndStepIsAPlainPass() {
        for (boolean own : BOTH) {
            assertPlain(pass("endStep", PhaseStep.END_TURN, true, own, "held"), "own " + own);
        }
    }

    /** Where an older long pass ends the seat is asked, though the rule would pass there. */
    @Test
    void anOlderLongPassStopsWhereItSays() {
        for (PhaseStep step : PhaseStep.values()) {
            assertEquals(step == PhaseStep.END_TURN, Flow.stopReached(Flow.Stop.END_STEP, step, true), "end step at " + step);
            assertEquals(MAINS.contains(step), Flow.stopReached(Flow.Stop.MAIN, step, true), "main at " + step);
            assertFalse(Flow.stopReached(Flow.Stop.END_STEP, step, false), "never with something on the stack");
            assertFalse(Flow.stopReached(Flow.Stop.MAIN, step, false));
            assertFalse(Flow.stopReached(null, step, true), "no long pass, no stop");
        }
        assertFalse(Flow.stopReached(Flow.Stop.END_STEP, null, true));
    }

    // ------------------------------------------------------------------ the seat's own turn

    @Test
    void aSeatsOwnTurnStartsOncePerTurn() {
        assertTrue(Flow.ownTurnStarts(3, 4, true), "a new turn, and it is the seat's");
        assertFalse(Flow.ownTurnStarts(4, 4, true), "the same turn seen again");
        assertFalse(Flow.ownTurnStarts(3, 4, false), "another player's turn");
        assertTrue(Flow.ownTurnStarts(0, 1, true), "the first turn of the game");
        assertTrue(Flow.ownTurnStarts(4, 5, true), "an extra turn of the same player");
    }

    /** Hold turns itself off at the seat's own first main phase, not before: its upkeep and draw step still ask. */
    @Test
    void holdEndsAtTheSeatsOwnFirstMainPhase() {
        for (PhaseStep step : PhaseStep.values()) {
            assertEquals(step == PhaseStep.PRECOMBAT_MAIN, Flow.ownMainStarts(2, 4, true, step), "own turn at " + step);
            assertFalse(Flow.ownMainStarts(2, 4, false, step), "another player's turn at " + step);
        }
        assertFalse(Flow.ownMainStarts(4, 4, true, PhaseStep.PRECOMBAT_MAIN),
                "the same main phase seen again: Hold switched on in it stays until the next turn's");
        assertTrue(Flow.ownMainStarts(0, 1, true, PhaseStep.PRECOMBAT_MAIN), "the first turn of the game");
        assertFalse(Flow.ownMainStarts(2, 4, true, null));
    }

    // ------------------------------------------------------------------ a long pass that was lost

    @Test
    void aLostLongPassIsSentAgainOnlyWhileTheSeatStillHasPriorityAndNothingIsAsked() {
        assertTrue(Flow.resend(false, true, true), "nothing asked, the seat still has priority, same turn and step");
        assertFalse(Flow.resend(true, true, true), "the engine asked the seat something: an answer to that is not ours to send");
        assertFalse(Flow.resend(false, false, true), "priority moved on: the pass was taken");
        assertFalse(Flow.resend(false, true, false), "the game moved on: the pass was taken");
    }

    @Test
    void aPassOfAHeldPriorityMakesTheEngineForgetTheCast() {
        // XMage remembers "this player just cast a spell" until its own pass after a cast fires. With priority held
        // that pass never fires, so the memory would pass the player's next priority instead: in their own first
        // main phase, once the spell has resolved, the phase would end without asking them.
        assertTrue(Flow.forgetCast(true, "pass"), "held priority passed: the engine's memory of the cast is cleared first");
        assertFalse(Flow.forgetCast(true, "act"), "another spell on top: the engine records that one itself");
        assertFalse(Flow.forgetCast(false, "pass"), "no hold: the engine's own pass after the cast clears it");
        assertFalse(Flow.forgetCast(false, "act"));
    }
}

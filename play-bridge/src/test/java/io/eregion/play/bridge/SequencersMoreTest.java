package io.eregion.play.bridge;

import io.eregion.play.bridge.Sequencers.Ask;
import io.eregion.play.bridge.Sequencers.Kind;
import io.eregion.play.bridge.Sequencers.Outcome;
import io.eregion.play.bridge.Sequencers.Result;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Additional edge and branch tests for {@link Sequencers}. */
class SequencersMoreTest {

    private static final class Fake implements Sequencers.Engine {
        final List<Object> sent = new ArrayList<>();

        @Override
        public void uuid(UUID id) {
            sent.add(id);
        }

        @Override
        public void bool(boolean value) {
            sent.add(value);
        }
    }

    private static Ask ask(Kind kind, Set<UUID> candidates, Map<UUID, UUID> attacks,
                           Map<UUID, Set<UUID>> blocks) {
        return new Ask(kind, "", candidates, false, attacks, blocks, 0);
    }

    private static Ask target(String text, Set<UUID> candidates, boolean required, int chosen) {
        return new Ask(Kind.TARGET, text, candidates, required, Map.<UUID, UUID>of(),
                Map.<UUID, Set<UUID>>of(), chosen);
    }

    private static Ask trigger(Set<UUID> candidates) {
        return new Ask(Kind.TRIGGER_ORDER, "", candidates, false, Map.<UUID, UUID>of(),
                Map.<UUID, Set<UUID>>of(), 0);
    }

    private final UUID a1 = UUID.randomUUID();
    private final UUID a2 = UUID.randomUUID();
    private final UUID p1 = UUID.randomUUID();
    private final UUID p2 = UUID.randomUUID();

    @Test
    void attackStartOnAnotherKindIsPresent() {
        Sequencers.Attack seq = new Sequencers.Attack(Map.of(a1, p1));
        Fake engine = new Fake();
        assertEquals(Outcome.PRESENT,
                seq.start(ask(Kind.TARGET, Set.of(a1), Map.of(), Map.of()), engine).outcome());
        assertTrue(engine.sent.isEmpty());
    }

    @Test
    void attackTargetNotOfferedIsShownToThePlayerInsteadOfDeclined() {
        // Declining XMage's required "which defender" made it ask again forever (stage-4 F3 livelock).
        Sequencers.Attack seq = new Sequencers.Attack(Map.of(a1, p1));
        Fake engine = new Fake();
        assertEquals(Outcome.WAIT,
                seq.start(ask(Kind.ATTACKERS, Set.of(a1), Map.of(), Map.of()), engine).outcome());
        Result result = seq.next(ask(Kind.ATTACK_TARGET, Set.of(p2), Map.of(), Map.of()), engine);
        assertEquals(Outcome.REFUSED, result.outcome());
        assertTrue(result.error().startsWith("That creature cannot attack that player or permanent."));
        assertEquals(List.of(a1), engine.sent, "no decline is sent");
    }

    @Test
    void attackEngineNotAcceptingAttackerIsRefused() {
        Sequencers.Attack seq = new Sequencers.Attack(Map.of(a1, p1));
        Fake engine = new Fake();
        seq.start(ask(Kind.ATTACKERS, Set.of(a1), Map.of(), Map.of()), engine);
        Result result = seq.next(ask(Kind.ATTACKERS, Set.of(a1), Map.of(), Map.of()), engine);
        assertEquals(Outcome.REFUSED, result.outcome());
        assertEquals("The engine did not accept that attacker.", result.error());
    }

    @Test
    void attackToDifferentDefenderIsRefused() {
        Sequencers.Attack seq = new Sequencers.Attack(Map.of(a1, p1));
        Fake engine = new Fake();
        seq.start(ask(Kind.ATTACKERS, Set.of(a1), Map.of(), Map.of()), engine);
        seq.next(ask(Kind.ATTACK_TARGET, Set.of(p1, p2), Map.of(), Map.of()), engine);
        Result result = seq.next(ask(Kind.ATTACKERS, Set.of(), Map.of(a1, p2), Map.of()), engine);
        assertEquals(Outcome.REFUSED, result.outcome());
        assertEquals("That creature can only attack a different player or permanent.", result.error());
    }

    @Test
    void attackRemovesExistingAttackersNotWanted() {
        Map<UUID, UUID> existing = Map.of(a1, p1);
        Sequencers.Attack seq = new Sequencers.Attack(Map.of());
        Fake engine = new Fake();
        assertEquals(Outcome.WAIT,
                seq.start(ask(Kind.ATTACKERS, Set.of(a1), existing, Map.of()), engine).outcome());
        assertEquals(List.of(a1), engine.sent);
        assertEquals(Outcome.FINISHED,
                seq.next(ask(Kind.ATTACKERS, Set.of(), Map.of(), Map.of()), engine).outcome());
        assertEquals(List.of(a1, true), engine.sent);
    }

    @Test
    void attackAlreadyDeclaredAttackerIsAcceptedWithoutCandidates() {
        Sequencers.Attack seq = new Sequencers.Attack(Map.of(a1, p1));
        Fake engine = new Fake();
        assertEquals(Outcome.FINISHED,
                seq.start(ask(Kind.ATTACKERS, Set.of(), Map.of(a1, p1), Map.of()), engine).outcome());
        assertEquals(List.of(true), engine.sent);
    }

    @Test
    void attackNextOnUnrelatedQuestionKeepsSequence() {
        Sequencers.Attack seq = new Sequencers.Attack(Map.of(a1, p1));
        Fake engine = new Fake();
        seq.start(ask(Kind.ATTACKERS, Set.of(a1), Map.of(), Map.of()), engine);
        assertEquals(Outcome.PRESENT_KEEP,
                seq.next(ask(Kind.TARGET, Set.of(a1), Map.of(), Map.of()), engine).outcome());
        assertEquals(List.of(a1), engine.sent);
    }

    @Test
    void attackConstructorNullMapThrowsNpe() {
        assertThrows(NullPointerException.class, () -> new Sequencers.Attack(null));
    }

    @Test
    void blockStartOnAnotherKindIsPresent() {
        UUID blocker = UUID.randomUUID();
        Sequencers.Block seq = new Sequencers.Block(Map.of(blocker, a1));
        Fake engine = new Fake();
        assertEquals(Outcome.PRESENT,
                seq.start(ask(Kind.TARGET, Set.of(blocker), Map.of(), Map.of()), engine).outcome());
        assertTrue(engine.sent.isEmpty());
    }

    @Test
    void blockTargetNotOfferedIsShownToThePlayerInsteadOfDeclined() {
        UUID blocker = UUID.randomUUID();
        Sequencers.Block seq = new Sequencers.Block(Map.of(blocker, a1));
        Fake engine = new Fake();
        assertEquals(Outcome.WAIT,
                seq.start(ask(Kind.BLOCKERS, Set.of(blocker), Map.of(), Map.of()), engine).outcome());
        Result result = seq.next(ask(Kind.BLOCK_TARGET, Set.of(a2), Map.of(), Map.of()), engine);
        assertEquals(Outcome.REFUSED, result.outcome());
        assertTrue(result.error().startsWith("That creature cannot block that attacker."));
        assertEquals(List.of(blocker), engine.sent, "no decline is sent");
    }

    @Test
    void oneBlockerCanBlockTwoAttackers() {
        // Stage-4 F5: Palace Guard told to block Isamaru and Fencing Ace blocked only one of them.
        UUID guard = UUID.randomUUID();
        Sequencers.Block seq = Sequencers.Block.several(Map.of(guard, new java.util.LinkedHashSet<>(List.of(a1, a2))));
        Fake engine = new Fake();
        assertEquals(Outcome.WAIT, seq.start(ask(Kind.BLOCKERS, Set.of(guard), Map.of(), Map.of()), engine).outcome());
        assertEquals(Outcome.WAIT, seq.next(ask(Kind.BLOCK_TARGET, Set.of(a1, a2), Map.of(), Map.of()), engine).outcome());
        assertEquals(Outcome.WAIT, seq.next(ask(Kind.BLOCKERS, Set.of(guard), Map.of(), Map.of(guard, Set.of(a1))), engine).outcome());
        assertEquals(Outcome.WAIT, seq.next(ask(Kind.BLOCK_TARGET, Set.of(a2), Map.of(), Map.of(guard, Set.of(a1))), engine).outcome());
        assertEquals(Outcome.FINISHED,
                seq.next(ask(Kind.BLOCKERS, Set.of(guard), Map.of(), Map.of(guard, Set.of(a1, a2))), engine).outcome());
        assertEquals(List.of(guard, a1, guard, a2, true), engine.sent);
    }

    @Test
    void aBlockerThatCannotTakeASecondAttackerIsRefusedNotDropped() {
        UUID bear = UUID.randomUUID();
        Sequencers.Block seq = Sequencers.Block.several(Map.of(bear, new java.util.LinkedHashSet<>(List.of(a1, a2))));
        Fake engine = new Fake();
        seq.start(ask(Kind.BLOCKERS, Set.of(bear), Map.of(), Map.of()), engine);
        seq.next(ask(Kind.BLOCK_TARGET, Set.of(a1, a2), Map.of(), Map.of()), engine);
        seq.next(ask(Kind.BLOCKERS, Set.of(bear), Map.of(), Map.of(bear, Set.of(a1))), engine);
        // Clicking it again takes it out of combat (it can block one attacker only).
        Result r = seq.next(ask(Kind.BLOCKERS, Set.of(bear), Map.of(), Map.of()), engine);
        assertEquals(Outcome.REFUSED, r.outcome());
        assertEquals("That creature cannot block all of those attackers.", r.error());
    }

    @Test
    void blockEngineNotAcceptingBlockerIsRefused() {
        UUID blocker = UUID.randomUUID();
        Sequencers.Block seq = new Sequencers.Block(Map.of(blocker, a1));
        Fake engine = new Fake();
        seq.start(ask(Kind.BLOCKERS, Set.of(blocker), Map.of(), Map.of()), engine);
        Result result = seq.next(ask(Kind.BLOCKERS, Set.of(blocker), Map.of(), Map.of()), engine);
        assertEquals(Outcome.REFUSED, result.outcome());
        assertEquals("The engine did not accept that block.", result.error());
    }

    @Test
    void blockRemovesExistingBlockersNotWanted() {
        UUID blocker = UUID.randomUUID();
        Map<UUID, Set<UUID>> existing = Map.of(blocker, Set.of(a1));
        Sequencers.Block seq = new Sequencers.Block(Map.of());
        Fake engine = new Fake();
        assertEquals(Outcome.WAIT,
                seq.start(ask(Kind.BLOCKERS, Set.of(blocker), Map.of(), existing), engine).outcome());
        assertEquals(List.of(blocker), engine.sent);
        assertEquals(Outcome.FINISHED,
                seq.next(ask(Kind.BLOCKERS, Set.of(), Map.of(), Map.of()), engine).outcome());
        assertEquals(List.of(blocker, true), engine.sent);
    }

    @Test
    void blockAlreadyDeclaredBlockerIsAcceptedWithoutCandidates() {
        UUID blocker = UUID.randomUUID();
        Sequencers.Block seq = new Sequencers.Block(Map.of(blocker, a1));
        Fake engine = new Fake();
        assertEquals(Outcome.FINISHED,
                seq.start(ask(Kind.BLOCKERS, Set.of(), Map.of(), Map.of(blocker, Set.of(a1))), engine)
                        .outcome());
        assertEquals(List.of(true), engine.sent);
    }

    @Test
    void blockNextOnUnrelatedQuestionKeepsSequence() {
        UUID blocker = UUID.randomUUID();
        Sequencers.Block seq = new Sequencers.Block(Map.of(blocker, a1));
        Fake engine = new Fake();
        seq.start(ask(Kind.BLOCKERS, Set.of(blocker), Map.of(), Map.of()), engine);
        assertEquals(Outcome.PRESENT_KEEP,
                seq.next(ask(Kind.TARGET, Set.of(blocker), Map.of(), Map.of()), engine).outcome());
        assertEquals(List.of(blocker), engine.sent);
    }

    @Test
    void blockConstructorNullMapThrowsNpe() {
        assertThrows(NullPointerException.class, () -> new Sequencers.Block(null));
    }

    @Test
    void optionalEmptyPickSendsDone() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(), false);
        Fake engine = new Fake();
        assertEquals(Outcome.FINISHED,
                seq.start(target("", Set.of(a1), false, 0), engine).outcome());
        assertEquals(List.of(false), engine.sent);
    }

    @Test
    void requiredEmptyPickWithoutChosenIsRefused() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(), false);
        Fake engine = new Fake();
        Result result = seq.start(target("", Set.of(a1), true, 0), engine);
        assertEquals(Outcome.REFUSED, result.outcome());
        assertEquals("A choice is needed here.", result.error());
        assertTrue(engine.sent.isEmpty());
    }

    @Test
    void requiredEmptyPickAfterChosenSendsDone() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(), false);
        Fake engine = new Fake();
        assertEquals(Outcome.FINISHED,
                seq.start(target("", Set.of(a1), true, 1), engine).outcome());
        assertEquals(List.of(false), engine.sent);
    }

    @Test
    void pickOfAnIdTheEngineDoesNotOfferIsRefusedAndNothingIsSent() {
        // Only what the engine offers goes to it: with no candidates named, nothing may be picked.
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1), false);
        Fake engine = new Fake();
        assertEquals(Outcome.REFUSED,
                seq.start(target("", Set.of(), false, 0), engine).outcome());
        assertTrue(engine.sent.isEmpty());
    }

    @Test
    void pickNotTakenByTheEngineIsRefusedNotSkipped() {
        // Two picks; the engine takes the first (count 1), not the second (count still 1 when it asks again).
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1, a2), true);
        Fake engine = new Fake();
        assertEquals(Outcome.WAIT, seq.start(target("Select cards (selected 0 of 3)", Set.of(a1, a2), false, 0), engine).outcome());
        assertEquals(Outcome.WAIT, seq.next(target("Select cards (selected 1 of 3)", Set.of(a1, a2), false, 1), engine).outcome());
        assertEquals(List.of(a1, a2), engine.sent);
        assertEquals(Outcome.REFUSED, seq.next(target("Select cards (selected 1 of 3)", Set.of(a1, a2), false, 1), engine).outcome());
        assertEquals(List.of(a1, a2), engine.sent);
    }

    @Test
    void wholePickAnsweredThenTheBridgeSaysDone() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1), true);
        Fake engine = new Fake();
        seq.start(target("Select cards (selected 0 of 3)", Set.of(a1, a2), false, 0), engine);
        assertEquals(Outcome.FINISHED, seq.next(target("Select cards (selected 1 of 3)", Set.of(a2), false, 1), engine).outcome());
        assertEquals(List.of(a1, false), engine.sent);
    }

    @Test
    void pickNextOnDifferentKindIsPresent() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1), false);
        Fake engine = new Fake();
        seq.start(target("", Set.of(a1), false, 0), engine);
        assertEquals(Outcome.PRESENT,
                seq.next(new Ask(Kind.OTHER, "", Set.of(a1), false, Map.of(), Map.of(), 1), engine)
                        .outcome());
        assertEquals(List.of(a1), engine.sent);
    }

    @Test
    void pickNextWithChosenZeroIsPresent() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1), false);
        Fake engine = new Fake();
        seq.start(target("", Set.of(a1), false, 0), engine);
        assertEquals(Outcome.PRESENT,
                seq.next(target("", Set.of(a1), false, 0), engine).outcome());
    }

    @Test
    void pickAfterAllSentOptionalAndNoDeclineRestPresents() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1), false);
        Fake engine = new Fake();
        seq.start(target("", Set.of(a1), false, 0), engine);
        assertEquals(Outcome.PRESENT,
                seq.next(target("", Set.of(a2), false, 1), engine).outcome());
    }

    @Test
    void pickAfterAllSentOptionalAndDeclineRestSendsDone() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1), true);
        Fake engine = new Fake();
        seq.start(target("", Set.of(a1), false, 0), engine);
        assertEquals(Outcome.FINISHED,
                seq.next(target("", Set.of(a2), false, 1), engine).outcome());
        assertEquals(List.of(a1, false), engine.sent);
    }

    @Test
    void pickAfterAllSentRequiredPresents() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1), true);
        Fake engine = new Fake();
        seq.start(target("", Set.of(a1), false, 0), engine);
        assertEquals(Outcome.PRESENT,
                seq.next(target("", Set.of(a2), true, 1), engine).outcome());
    }

    @Test
    void pickNextWithDifferentTextIsPresent() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1), false);
        Fake engine = new Fake();
        seq.start(target("choose", Set.of(a1), false, 0), engine);
        assertEquals(Outcome.PRESENT,
                seq.next(target("other", Set.of(a1), false, 1), engine).outcome());
    }

    @Test
    void pickStartOnWrongKindIsPresent() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1), false);
        Fake engine = new Fake();
        assertEquals(Outcome.PRESENT,
                seq.start(new Ask(Kind.BLOCKERS, "", Set.of(a1), false, Map.of(), Map.of(), 0), engine)
                        .outcome());
        assertTrue(engine.sent.isEmpty());
    }

    @Test
    void pickConstructorNullIdsThrowsNpe() {
        assertThrows(NullPointerException.class, () -> new Sequencers.Pick(null, false));
    }

    @Test
    void emptyOrderIsRefused() {
        Sequencers.Order seq = new Sequencers.Order(List.of());
        Fake engine = new Fake();
        Result result = seq.start(trigger(Set.of(a1)), engine);
        assertEquals(Outcome.REFUSED, result.outcome());
        assertEquals("An order is needed here.", result.error());
        assertTrue(engine.sent.isEmpty());
    }

    @Test
    void orderWithNoOfferedCandidateIsRefused() {
        Sequencers.Order seq = new Sequencers.Order(List.of(a1));
        Fake engine = new Fake();
        Result result = seq.start(trigger(Set.of()), engine);
        assertEquals(Outcome.REFUSED, result.outcome());
        assertEquals("That cannot be ordered here.", result.error());
        assertTrue(engine.sent.isEmpty());
    }

    @Test
    void orderNextOnUnrelatedQuestionPresents() {
        Sequencers.Order seq = new Sequencers.Order(List.of(a1));
        Fake engine = new Fake();
        seq.start(trigger(Set.of(a1)), engine);
        assertEquals(Outcome.PRESENT,
                seq.next(new Ask(Kind.TARGET, "", Set.of(a1), false, Map.of(), Map.of(), 0), engine)
                        .outcome());
    }

    @Test
    void orderSkipsAbsentCandidatesAndThenPresentsWhenExhausted() {
        Sequencers.Order seq = new Sequencers.Order(List.of(a1, a2));
        Fake engine = new Fake();
        assertEquals(Outcome.WAIT, seq.start(trigger(Set.of(a2)), engine).outcome());
        assertEquals(List.of(a2), engine.sent);
        assertEquals(Outcome.PRESENT, seq.next(trigger(Set.of(a1)), engine).outcome());
    }

    @Test
    void orderAfterAllSentNoCandidatesPresents() {
        Sequencers.Order seq = new Sequencers.Order(List.of(a1));
        Fake engine = new Fake();
        seq.start(trigger(Set.of(a1)), engine);
        assertEquals(Outcome.PRESENT, seq.next(trigger(Set.of()), engine).outcome());
    }

    @Test
    void orderStartOnWrongKindIsPresent() {
        Sequencers.Order seq = new Sequencers.Order(List.of(a1));
        Fake engine = new Fake();
        assertEquals(Outcome.PRESENT,
                seq.start(new Ask(Kind.TARGET, "", Set.of(a1), false, Map.of(), Map.of(), 0), engine)
                        .outcome());
        assertTrue(engine.sent.isEmpty());
    }

    @Test
    void orderConstructorNullIdsThrowsNpe() {
        assertThrows(NullPointerException.class, () -> new Sequencers.Order(null));
    }
}

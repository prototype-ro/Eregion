package io.eregion.play.bridge;

import io.eregion.play.bridge.Sequencers.Ask;
import io.eregion.play.bridge.Sequencers.Kind;
import io.eregion.play.bridge.Sequencers.Outcome;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Whole answers are fed to the engine one click at a time. */
class SequencersTest {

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

    private static Ask ask(Kind kind, Set<UUID> candidates, Map<UUID, UUID> attacks, Map<UUID, Set<UUID>> blocks) {
        return new Ask(kind, "", candidates, false, attacks, blocks, 0);
    }

    private final UUID a1 = UUID.randomUUID();
    private final UUID a2 = UUID.randomUUID();
    private final UUID p1 = UUID.randomUUID();
    private final UUID p2 = UUID.randomUUID();

    @Test
    void attackersAreDeclaredOneByOneThenDone() {
        Map<UUID, UUID> want = new LinkedHashMap<>();
        want.put(a1, p1);
        want.put(a2, p2);
        Sequencers.Attack seq = new Sequencers.Attack(want);
        Fake engine = new Fake();

        assertEquals(Outcome.WAIT, seq.start(ask(Kind.ATTACKERS, Set.of(a1, a2), Map.of(), Map.of()), engine).outcome());
        assertEquals(List.of(a1), engine.sent);
        assertEquals(Outcome.WAIT, seq.next(ask(Kind.ATTACK_TARGET, Set.of(p1, p2), Map.of(), Map.of()), engine).outcome());
        assertEquals(List.of(a1, p1), engine.sent);
        assertEquals(Outcome.WAIT, seq.next(ask(Kind.ATTACKERS, Set.of(a2), Map.of(a1, p1), Map.of()), engine).outcome());
        assertEquals(Outcome.WAIT, seq.next(ask(Kind.ATTACK_TARGET, Set.of(p1, p2), Map.of(a1, p1), Map.of()), engine).outcome());
        assertEquals(List.of(a1, p1, a2, p2), engine.sent);
        assertEquals(Outcome.FINISHED, seq.next(ask(Kind.ATTACKERS, Set.of(), Map.of(a1, p1, a2, p2), Map.of()), engine).outcome());
        assertEquals(5, engine.sent.size());
        assertInstanceOf(Boolean.class, engine.sent.get(4));
    }

    @Test
    void noAttackersIsJustDone() {
        Fake engine = new Fake();
        assertEquals(Outcome.FINISHED,
                new Sequencers.Attack(Map.of()).start(ask(Kind.ATTACKERS, Set.of(a1), Map.of(), Map.of()), engine).outcome());
        assertEquals(1, engine.sent.size());
        assertInstanceOf(Boolean.class, engine.sent.get(0));
    }

    @Test
    void anAttackerThatCannotAttackIsRefusedBeforeAnythingIsSent() {
        Fake engine = new Fake();
        assertEquals(Outcome.REFUSED,
                new Sequencers.Attack(Map.of(a2, p1)).start(ask(Kind.ATTACKERS, Set.of(a1), Map.of(), Map.of()), engine).outcome());
        assertTrue(engine.sent.isEmpty());
    }

    @Test
    void blockersAreDeclaredThenDone() {
        UUID blocker = UUID.randomUUID();
        Sequencers.Block seq = new Sequencers.Block(Map.of(blocker, a1));
        Fake engine = new Fake();
        assertEquals(Outcome.WAIT, seq.start(ask(Kind.BLOCKERS, Set.of(blocker), Map.of(), Map.of()), engine).outcome());
        assertEquals(Outcome.WAIT, seq.next(ask(Kind.BLOCK_TARGET, Set.of(a1, a2), Map.of(), Map.of()), engine).outcome());
        assertEquals(List.of(blocker, a1), engine.sent);
        assertEquals(Outcome.FINISHED,
                seq.next(ask(Kind.BLOCKERS, Set.of(blocker), Map.of(), Map.of(blocker, Set.of(a1))), engine).outcome());
        assertEquals(3, engine.sent.size());
    }

    @Test
    void picksAreSentInOrder() {
        Sequencers.Pick seq = new Sequencers.Pick(List.of(a1, a2), false);
        Fake engine = new Fake();
        assertEquals(Outcome.WAIT, seq.start(ask(Kind.TARGET, Set.of(a1, a2, p1), Map.of(), Map.of()), engine).outcome());
        seq.next(new Ask(Kind.TARGET, "", Set.of(a2, p1), false, Map.of(), Map.of(), 1), engine);
        assertEquals(List.of(a1, a2), engine.sent);
    }

    @Test
    void aPickOutsideTheCandidatesIsRefused() {
        Fake engine = new Fake();
        assertEquals(Outcome.REFUSED,
                new Sequencers.Pick(List.of(p2), false).start(ask(Kind.TARGET, Set.of(a1), Map.of(), Map.of()), engine).outcome());
        assertTrue(engine.sent.isEmpty());
    }

    @Test
    void triggersAreOrderedOneByOne() {
        Sequencers.Order seq = new Sequencers.Order(List.of(a2, a1, p1));
        Fake engine = new Fake();
        seq.start(ask(Kind.TRIGGER_ORDER, Set.of(a1, a2, p1), Map.of(), Map.of()), engine);
        seq.next(ask(Kind.TRIGGER_ORDER, Set.of(a1, p1), Map.of(), Map.of()), engine);
        assertEquals(List.of(a2, a1), engine.sent);
    }
}

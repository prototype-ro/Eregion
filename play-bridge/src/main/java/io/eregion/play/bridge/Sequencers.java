package io.eregion.play.bridge;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The protocol's answers are whole (all attackers, all blockers, all picks); XMage asks one
 * step at a time. A sequencer holds a whole answer and feeds it to the engine step by step,
 * looking at each new engine question to see whether the last step was taken.
 *
 * Pure logic: it sees engine questions as {@link Ask} and answers through {@link Engine}.
 */
public final class Sequencers {

    private Sequencers() {
    }

    /** The answers XMage takes. */
    public interface Engine {
        void uuid(UUID id);

        void bool(boolean value);
    }

    public enum Kind {
        /** "Select attackers". */
        ATTACKERS,
        /** "Select a player, planeswalker, or battle to attack", asked after an attacker was sent. */
        ATTACK_TARGET,
        /** "Select blockers". */
        BLOCKERS,
        /** "Select attacker to block", asked after a blocker was sent. */
        BLOCK_TARGET,
        /** Any other target or card pick. */
        TARGET,
        /** "Pick triggered ability (goes to the stack first)". */
        TRIGGER_ORDER,
        /** Everything else (yes/no, mana, priority...). */
        OTHER
    }

    /**
     * One engine question as a sequencer needs it.
     *
     * @param candidates ids the engine offers (possible attackers, possible targets...)
     * @param required   the engine does not let the player decline
     * @param attacks    attacker -> defender already declared by this player
     * @param blocks     blocker -> attackers it blocks, already declared by this player
     * @param chosen     how many targets of this same question are already chosen
     */
    public record Ask(Kind kind, String text, Set<UUID> candidates, boolean required,
                      Map<UUID, UUID> attacks, Map<UUID, Set<UUID>> blocks, int chosen) {
    }

    public enum Outcome {
        /** A step was sent; the next engine question belongs to the sequence. */
        WAIT,
        /** The last step was sent; nothing is pending. */
        FINISHED,
        /** The sequence is over; show this question to the player. */
        PRESENT,
        /** Show this question to the player (a cost, a choice) and come back to the sequence afterwards. */
        PRESENT_KEEP,
        /** The engine refused a step: tell the player why, then show this question. */
        REFUSED
    }

    public record Result(Outcome outcome, String error) {
        static final Result WAIT = new Result(Outcome.WAIT, null);
        static final Result FINISHED = new Result(Outcome.FINISHED, null);
        static final Result PRESENT = new Result(Outcome.PRESENT, null);
        static final Result PRESENT_KEEP = new Result(Outcome.PRESENT_KEEP, null);

        static Result refused(String why) {
            return new Result(Outcome.REFUSED, why);
        }
    }

    public interface Sequencer {
        /** Called with the question the answer was given to. */
        Result start(Ask current, Engine engine);

        /** Called with every engine question that arrives while the sequence is pending. */
        Result next(Ask ask, Engine engine);
    }

    // ------------------------------------------------------------------ attackers

    /** Declares a whole set of attacks: attacker, then its defender when the engine asks, then done. */
    public static final class Attack implements Sequencer {
        private final Map<UUID, UUID> wanted;
        private final Set<UUID> attempted = new HashSet<>();
        private final Set<UUID> removed = new HashSet<>();
        private UUID current;
        private String abort;

        public Attack(Map<UUID, UUID> attackerToDefender) {
            this.wanted = new LinkedHashMap<>(attackerToDefender);
        }

        @Override
        public Result start(Ask ask, Engine e) {
            if (ask.kind() != Kind.ATTACKERS) {
                return Result.PRESENT;
            }
            for (UUID a : wanted.keySet()) {
                if (!ask.candidates().contains(a) && !ask.attacks().containsKey(a)) {
                    return Result.refused("That creature cannot attack.");
                }
            }
            return advance(ask, e);
        }

        @Override
        public Result next(Ask ask, Engine e) {
            switch (ask.kind()) {
                case ATTACK_TARGET -> {
                    UUID defender = wanted.get(current);
                    if (defender != null && ask.candidates().contains(defender)) {
                        e.uuid(defender);
                        return Result.WAIT;
                    }
                    // Not a defender the engine allows for this creature. Declining here makes XMage ask again
                    // (forever, for a required choice): the engine's own question goes to the player instead.
                    return Result.refused("That creature cannot attack that player or permanent. Choose what it attacks.");
                }
                case ATTACKERS -> {
                    if (abort != null) {
                        return Result.refused(abort);
                    }
                    if (current != null) {
                        UUID declared = ask.attacks().get(current);
                        if (declared == null) {
                            return Result.refused("The engine did not accept that attacker.");
                        }
                        if (!declared.equals(wanted.get(current))) {
                            return Result.refused("That creature can only attack a different player or permanent.");
                        }
                    }
                    return advance(ask, e);
                }
                default -> {
                    return Result.PRESENT_KEEP;
                }
            }
        }

        private Result advance(Ask ask, Engine e) {
            current = null;
            // Attackers declared earlier that the answer leaves out, or sends elsewhere: clicking them again removes them.
            for (Map.Entry<UUID, UUID> d : ask.attacks().entrySet()) {
                UUID want = wanted.get(d.getKey());
                if ((want == null || !want.equals(d.getValue())) && removed.add(d.getKey())) {
                    e.uuid(d.getKey());
                    return Result.WAIT;
                }
            }
            for (Map.Entry<UUID, UUID> w : wanted.entrySet()) {
                if (!w.getValue().equals(ask.attacks().get(w.getKey()))) {
                    if (!attempted.add(w.getKey())) {
                        return Result.refused("The engine did not accept that attacker.");
                    }
                    current = w.getKey();
                    e.uuid(current);
                    return Result.WAIT;
                }
            }
            e.bool(true);
            return Result.FINISHED;
        }
    }

    // ------------------------------------------------------------------ blockers

    /**
     * Declares a whole set of blocks: blocker, then the attacker when the engine asks, then done. A blocker may be
     * given several attackers (CR 509.1a with an ability such as Palace Guard's): it is clicked once per attacker.
     */
    public static final class Block implements Sequencer {
        private final Map<UUID, Set<UUID>> wanted;
        private final Set<String> attempted = new HashSet<>();
        private final Set<UUID> removed = new HashSet<>();
        private UUID current;
        private UUID currentAttacker;
        private String abort;

        public Block(Map<UUID, UUID> blockerToAttacker) {
            this.wanted = new LinkedHashMap<>();
            blockerToAttacker.forEach((b, a) -> wanted.put(b, new java.util.LinkedHashSet<>(List.of(a))));
        }

        private Block(Map<UUID, Set<UUID>> blockerToAttackers, boolean several) {
            this.wanted = new LinkedHashMap<>();
            blockerToAttackers.forEach((b, a) -> wanted.put(b, new java.util.LinkedHashSet<>(a)));
        }

        /** Blocks where one blocker may stop several attackers. */
        public static Block several(Map<UUID, Set<UUID>> blockerToAttackers) {
            return new Block(blockerToAttackers, true);
        }

        @Override
        public Result start(Ask ask, Engine e) {
            if (ask.kind() != Kind.BLOCKERS) {
                return Result.PRESENT;
            }
            for (UUID b : wanted.keySet()) {
                if (!ask.candidates().contains(b) && !ask.blocks().containsKey(b)) {
                    return Result.refused("That creature cannot block.");
                }
            }
            return advance(ask, e);
        }

        @Override
        public Result next(Ask ask, Engine e) {
            switch (ask.kind()) {
                case BLOCK_TARGET -> {
                    if (currentAttacker != null && ask.candidates().contains(currentAttacker)) {
                        e.uuid(currentAttacker);
                        return Result.WAIT;
                    }
                    // Declining makes XMage ask again: the engine's own question goes to the player instead.
                    return Result.refused("That creature cannot block that attacker. Choose what it blocks.");
                }
                case BLOCKERS -> {
                    if (abort != null) {
                        return Result.refused(abort);
                    }
                    if (current != null) {
                        Set<UUID> blocked = ask.blocks().get(current);
                        if (blocked == null || !blocked.contains(currentAttacker)) {
                            if (blocked != null && !wanted.get(current).containsAll(blocked)) {
                                // XMage did not ask which attacker: this creature could block only one of
                                // them and XMage put it there. That is not what was answered, so the block
                                // is taken back before the answer is refused.
                                abort = "That creature cannot block that attacker.";
                                UUID wrong = current;
                                current = null;
                                e.uuid(wrong);
                                return Result.WAIT;
                            }
                            return Result.refused(wanted.get(current).size() > 1
                                    ? "That creature cannot block all of those attackers."
                                    : "The engine did not accept that block.");
                        }
                    }
                    return advance(ask, e);
                }
                default -> {
                    return Result.PRESENT_KEEP;
                }
            }
        }

        private Result advance(Ask ask, Engine e) {
            current = null;
            currentAttacker = null;
            for (Map.Entry<UUID, Set<UUID>> d : ask.blocks().entrySet()) {
                Set<UUID> want = wanted.get(d.getKey());
                if ((want == null || !want.containsAll(d.getValue())) && removed.add(d.getKey())) {
                    e.uuid(d.getKey());
                    return Result.WAIT;
                }
            }
            for (Map.Entry<UUID, Set<UUID>> w : wanted.entrySet()) {
                Set<UUID> blocked = ask.blocks().getOrDefault(w.getKey(), Set.of());
                for (UUID a : w.getValue()) {
                    if (!blocked.contains(a)) {
                        if (!attempted.add(w.getKey() + ">" + a)) {
                            return Result.refused(w.getValue().size() > 1
                                    ? "That creature cannot block all of those attackers."
                                    : "The engine did not accept that block.");
                        }
                        current = w.getKey();
                        currentAttacker = a;
                        e.uuid(current);
                        return Result.WAIT;
                    }
                }
            }
            e.bool(true);
            return Result.FINISHED;
        }
    }

    // ------------------------------------------------------------------ picks

    /** Sends several picks to a question the engine asks once per pick; declines further picks when it may. */
    public static final class Pick implements Sequencer {
        private final List<UUID> ids;
        private final boolean declineRest;
        private int sent;
        private int chosenWhenSent;
        private String question;

        /**
         * @param declineRest when the engine asks for another optional pick after the whole answer
         *                    was sent, answer "done" (the room always asks for this: an answer is the
         *                    whole pick)
         */
        public Pick(List<UUID> ids, boolean declineRest) {
            this.ids = List.copyOf(ids);
            this.declineRest = declineRest;
        }

        @Override
        public Result start(Ask ask, Engine e) {
            if (!isPick(ask.kind())) {
                return Result.PRESENT;
            }
            question = Texts.withoutCounter(ask.text());
            if (ids.isEmpty()) {
                if (ask.required() && ask.chosen() == 0) {
                    return Result.refused("A choice is needed here.");
                }
                e.bool(false);
                return Result.FINISHED;
            }
            return send(ask, e);
        }

        @Override
        public Result next(Ask ask, Engine e) {
            boolean sameQuestion = isPick(ask.kind()) && ask.chosen() > 0
                    && Texts.withoutCounter(ask.text()).equals(question);
            if (!sameQuestion) {
                return Result.PRESENT;      // another question (or the first pick was not taken: the room notices that)
            }
            if (ask.chosen() <= chosenWhenSent) {
                return Result.refused("That cannot be chosen here.");     // the count did not go up: not taken
            }
            if (sent < ids.size()) {
                return send(ask, e);
            }
            if (ask.required() || !declineRest) {
                return Result.PRESENT;      // the engine wants more, or the player was not offered more yet
            }
            e.bool(false);                  // "done": the answer was the whole pick
            return Result.FINISHED;
        }

        private Result send(Ask ask, Engine e) {
            UUID id = ids.get(sent);
            if (!ask.candidates().contains(id)) {
                return Result.refused("That cannot be chosen here.");    // only what the engine offers is sent to it
            }
            sent++;
            chosenWhenSent = ask.chosen();
            e.uuid(id);
            return Result.WAIT;
        }

        private static boolean isPick(Kind kind) {
            return kind == Kind.TARGET || kind == Kind.ATTACK_TARGET || kind == Kind.BLOCK_TARGET;
        }
    }

    // ------------------------------------------------------------------ order

    /** Puts triggered abilities on the stack in the answer's order; the engine asks for the first one each time. */
    public static final class Order implements Sequencer {
        private final List<UUID> ids;
        private int from;

        public Order(List<UUID> ids) {
            this.ids = List.copyOf(ids);
        }

        @Override
        public Result start(Ask ask, Engine e) {
            if (ask.kind() != Kind.TRIGGER_ORDER) {
                return Result.PRESENT;
            }
            if (ids.isEmpty()) {
                return Result.refused("An order is needed here.");
            }
            return send(ask, e);
        }

        @Override
        public Result next(Ask ask, Engine e) {
            return ask.kind() == Kind.TRIGGER_ORDER ? send(ask, e) : Result.PRESENT;
        }

        private Result send(Ask ask, Engine e) {
            for (int i = from; i < ids.size(); i++) {
                if (ask.candidates().contains(ids.get(i))) {
                    from = i + 1;
                    e.uuid(ids.get(i));
                    return Result.WAIT;
                }
            }
            return from == 0 ? Result.refused("That cannot be ordered here.") : Result.PRESENT;
        }
    }
}

package io.eregion.play.bridge;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Opening hands decided by everyone at once, and the London mulligan done the way the rules say.
 *
 * XMage asks the players one after another whether they mulligan (each waits for the ones before), and its London
 * mulligan has a player put cards on the bottom right after each new hand is dealt, before deciding about that hand.
 * Comprehensive Rules 103.5: a player who mulligans gets a fresh seven, decides on those seven, and only once they
 * keep puts one card on the bottom for each mulligan taken (in a game of three or more players the first mulligan is
 * free, 103.5c). The bridge does not change the engine; it puts the questions in the rules' order in front of the
 * players and answers the engine from what they chose:
 *
 * - As soon as a seat sees a hand to decide on, it is asked "keep or mulligan" (a mulligan prompt of the bridge's own),
 *   whatever the engine is doing with the other seats. The answer is kept and given to the engine when it asks.
 * - The engine's "put a card on the bottom" questions that come right after a new hand are held while the player
 *   decides on that seven. A player who mulligans again has them answered with any cards (that hand is shuffled
 *   away); a player who keeps chooses the cards for the bottom once (a pick of the bridge's own), and the engine's
 *   questions are answered with those.
 *
 * Pure: the room feeds it events and does what it answers. Not thread safe; the room's thread owns it.
 */
public final class Mulligans {

    public enum Phase {
        /** Nothing asked yet this game. */
        IDLE,
        /** The keep-or-mulligan question is out; no answer yet. */
        OFFERED,
        /** The player keeps and is choosing the cards for the bottom. */
        BOTTOM_OFFERED,
        /** The player's decision (and bottom cards) are known; the engine has not asked for them yet. */
        DECIDED,
        /** The engine took a mulligan; the new hand is on its way. */
        WAIT_HAND,
        /** Kept, everything given to the engine. */
        DONE
    }

    public static final class Seat {
        public Phase phase = Phase.IDLE;
        /** Mulligans the engine has taken for this seat. */
        public int taken;
        /** The decision for the hand now in front of the player: true keep, false mulligan, null not yet. */
        public Boolean keep;
        /** Ids of the questions of the bridge's own, as the browser knows them. */
        public String offerId;
        public String bottomId;
        public int offers;
        /** The cards the player put on the bottom, and how many of them the engine has been given. */
        public List<String> bottoms = new ArrayList<>();
        public int fed;
        /** The hand when the engine took the last mulligan: a different hand is the new one. */
        public Set<String> handAtMulligan = Set.of();
        /**
         * What the other players may know (CR 103.5: the decisions are made in turn order): mulligans and a keep are
         * shown once the engine asked this seat and was answered, and "asked" while the engine waits on this seat.
         */
        public int shownTaken;
        public boolean shownKept;
        public boolean asked;
    }

    /** What to do with one of the engine's questions. */
    public enum Do { ANSWER_KEEP, ANSWER_MULLIGAN, FEED, HOLD, OFFER_AND_HOLD, PRESENT }

    public record Step(Do what, String card) {
        static Step of(Do what) {
            return new Step(what, null);
        }
    }

    /** How many mulligans do not count (103.5c: one in a game of three or more players). */
    private final int free;

    public Mulligans(int free) {
        this.free = free;
    }

    public int free() {
        return free;
    }

    /** Cards the seat puts on the bottom when it keeps the hand it now holds. */
    public int bottomCount(Seat s) {
        return Math.max(0, s.taken - free);
    }

    /** Whether the seat has a new hand to decide on: the first one, or the fresh seven after a mulligan. */
    public boolean shouldOffer(Seat s, Set<String> hand) {
        if (hand.isEmpty()) {
            return false;
        }
        return switch (s.phase) {
            case IDLE -> s.taken == 0;
            case WAIT_HAND -> !hand.equals(s.handAtMulligan);
            default -> false;
        };
    }

    /** Opens the question for the hand now held. Returns the id it goes out under. */
    public String offer(Seat s, String seatId) {
        s.phase = Phase.OFFERED;
        s.keep = null;
        s.bottoms = new ArrayList<>();
        s.fed = 0;
        s.offers++;
        s.offerId = seatId + "-m" + s.offers;
        s.bottomId = seatId + "-m" + s.offers + "b";
        return s.offerId;
    }

    /** The player answered keep or mulligan. True when a pick of the bottom cards comes next. */
    public boolean answer(Seat s, boolean keep) {
        s.keep = keep;
        if (keep && bottomCount(s) > 0) {
            s.phase = Phase.BOTTOM_OFFERED;
            return true;
        }
        s.phase = Phase.DECIDED;
        return false;
    }

    /** The player chose the cards for the bottom. */
    public void bottoms(Seat s, List<String> ids) {
        s.bottoms = new ArrayList<>(ids);
        s.fed = 0;
        s.phase = Phase.DECIDED;
    }

    /** The engine asks this seat "Mulligan?". {@code hand} is the hand it asks about. */
    public Step onAsk(Seat s, Set<String> hand) {
        return switch (s.phase) {
            case DECIDED -> {
                s.asked = false;
                if (Boolean.TRUE.equals(s.keep)) {
                    s.phase = Phase.DONE;
                    s.shownKept = true;
                    yield Step.of(Do.ANSWER_KEEP);
                }
                s.taken++;
                s.shownTaken = s.taken;
                s.phase = Phase.WAIT_HAND;
                s.handAtMulligan = new HashSet<>(hand);
                yield Step.of(Do.ANSWER_MULLIGAN);
            }
            case OFFERED, BOTTOM_OFFERED -> {
                s.asked = true;
                yield Step.of(Do.HOLD);
            }
            case IDLE, WAIT_HAND -> {
                s.asked = true;
                yield Step.of(Do.OFFER_AND_HOLD);
            }
            case DONE -> Step.of(Do.PRESENT);
        };
    }

    /**
     * What everyone sees of the seat: "kept" once the engine took its keep, "bottom" while the engine waits on this
     * seat and the player, having kept, chooses the cards for the bottom, else "deciding". A decision made ahead of
     * the engine's turn order stays hidden until the engine asks for it.
     */
    public String shownState(Seat s) {
        if (s.shownKept) {
            return "kept";
        }
        return s.asked && s.phase == Phase.BOTTOM_OFFERED ? "bottom" : "deciding";
    }

    /**
     * The engine asks this seat for a card to put on the bottom (one card per question); {@code candidates} are the
     * cards it offers.
     */
    public Step onBottom(Seat s, List<String> candidates) {
        return switch (s.phase) {
            case DECIDED -> {
                if (Boolean.TRUE.equals(s.keep)) {
                    while (s.fed < s.bottoms.size()) {
                        String id = s.bottoms.get(s.fed++);
                        if (candidates.contains(id)) {
                            yield new Step(Do.FEED, id);
                        }
                    }
                    yield Step.of(Do.PRESENT);         // more asked than chosen: the player is asked directly
                }
                // Mulligan again: this hand goes back into the library, any card will do.
                yield candidates.isEmpty() ? Step.of(Do.PRESENT) : new Step(Do.FEED, candidates.get(0));
            }
            case OFFERED, BOTTOM_OFFERED -> Step.of(Do.HOLD);
            case WAIT_HAND -> Step.of(Do.OFFER_AND_HOLD);
            case IDLE, DONE -> Step.of(Do.PRESENT);
        };
    }

    /** The game has begun: nothing more is asked about hands. */
    public void finish(Seat s) {
        s.phase = Phase.DONE;
        s.asked = false;
        s.shownKept = true;
        s.shownTaken = s.taken;
    }
}

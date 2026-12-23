package io.eregion.play.bridge;

import java.util.HashMap;
import java.util.Map;

/**
 * Nudges ({@code { t: "nudge", seat }}): a seated player tells the bridge the table is waiting on another seat. It
 * is refused for oneself, for a seat that is not asked anything, and more often than once every {@link #EVERY_MS}
 * per sender. What a nudge then does is in {@link Away}.
 */
final class Nudges {

    enum Verdict { OK, SELF, UNKNOWN, NOT_WAITING, SLOW }

    /** One nudge per sender in this time. */
    static final long EVERY_MS = 20_000;

    private final Map<String, Long> lastBy = new HashMap<>();

    /**
     * @param targetKnown  the seat exists and is still in the game
     * @param targetWaited a question is in front of that seat
     */
    Verdict check(String from, String target, boolean targetKnown, boolean targetWaited, long nowMs) {
        if (target == null || !targetKnown) {
            return Verdict.UNKNOWN;
        }
        if (target.equals(from)) {
            return Verdict.SELF;
        }
        if (!targetWaited) {
            return Verdict.NOT_WAITING;
        }
        Long last = lastBy.get(from);
        if (last != null && nowMs - last < EVERY_MS) {
            return Verdict.SLOW;
        }
        lastBy.put(from, nowMs);
        return Verdict.OK;
    }

    /** Why a nudge was refused, in words for the player. */
    static String message(Verdict v) {
        return switch (v) {
            case SELF -> "You cannot nudge yourself.";
            case UNKNOWN -> "That player is not in the game.";
            case NOT_WAITING -> "The table is not waiting on that player.";
            case SLOW -> "You nudged a moment ago. Give it a little time.";
            case OK -> "";
        };
    }
}

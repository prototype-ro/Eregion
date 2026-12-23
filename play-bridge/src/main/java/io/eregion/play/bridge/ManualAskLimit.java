package io.eregion.play.bridge;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * Manual actions that other players are asked to allow (relaxed tables): one such question at a time per actor, and
 * after one was refused (or nobody answered) a pause before the next. Without it one player could keep a yes or no
 * question in front of everyone else for the whole game.
 */
final class ManualAskLimit {

    /** How long after a refusal the actor may not ask again. */
    static final long COOLDOWN_MS = 20_000;

    private final Set<String> pending = new HashSet<>();
    private final Map<String, Long> refusedAt = new HashMap<>();

    /** Null when the actor may ask now; else why not, in words for the player. */
    String refusal(String actor, long nowMs) {
        if (pending.contains(actor)) {
            return "Wait for the answer to your last request first.";
        }
        Long refused = refusedAt.get(actor);
        if (refused != null) {
            long left = refused + COOLDOWN_MS - nowMs;
            if (left > 0) {
                return "Your last request was not allowed. Ask again in " + Math.max(1, (left + 999) / 1000) + " s.";
            }
            refusedAt.remove(actor);
        }
        return null;
    }

    void asked(String actor) {
        pending.add(actor);
    }

    void decided(String actor, boolean allowed, long nowMs) {
        pending.remove(actor);
        if (!allowed) {
            refusedAt.put(actor, nowMs);
        }
    }
}

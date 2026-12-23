package io.eregion.play.bridge;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

/**
 * The rules for a seat nobody answers at: when it counts as away, and what is answered for it. Pure functions; the
 * room (absenceTick) does what they say.
 *
 * A seat is away when no browser is attached to it, and also, with a browser attached, when another player has
 * nudged it and the question in front of it has gone unanswered for the nudge time (BRIDGE_NUDGE_AWAY_SECONDS).
 */
final class Away {

    private Away() {
    }

    /** Before any answer other than a pass is given for an away seat: 60 s, or the pass time if that is longer. */
    static final long DECLINE_SECONDS = 60;
    /** A nudged seat always gets this long from the nudge before anything is answered for it. */
    static final long NUDGE_WARN_MS = 15_000;
    /** A room with browsers attached that nobody has answered in and the engine has said nothing to for this long is closed. */
    static final long ABANDONED_MS = 12 * 60 * 60_000L;

    /**
     * {@code since}: from when the seat counts as away, for the pass and decline times. {@code concedeFrom}: from when
     * the time to its concession runs (for a connected seat, the moment the away rule started, so it never concedes
     * sooner after a nudge than a seat that closed its browser).
     */
    record State(long since, long concedeFrom) {
    }

    /**
     * Whether the seat is away now, or null.
     *
     * @param attached        a browser is attached
     * @param absentSince     since when none is (used when not attached)
     * @param unansweredSince since when the seat has had a question in front of it without a sign of life, 0 = it has none
     * @param nudgedAt        when another player first nudged it about that, 0 = not nudged
     */
    static State state(boolean attached, long absentSince, long unansweredSince, long nudgedAt, long now, long nudgeAwayMs) {
        if (!attached) {
            return new State(absentSince, absentSince);
        }
        if (nudgedAt <= 0 || unansweredSince <= 0) {
            return null;
        }
        long start = awayAt(unansweredSince, nudgedAt, nudgeAwayMs);
        return now >= start ? new State(unansweredSince, start) : null;
    }

    /** When the away rule starts for a nudged, connected seat. */
    static long awayAt(long unansweredSince, long nudgedAt, long nudgeAwayMs) {
        return Math.max(unansweredSince + nudgeAwayMs, nudgedAt + NUDGE_WARN_MS);
    }

    /** How long a seat is away before its combat, optional and opening-hand questions are answered for it (ms). */
    static long declineMs(int absentPassSeconds) {
        return Math.max(DECLINE_SECONDS, absentPassSeconds) * 1000L;
    }

    enum YesNo { YES, NO, WAIT }

    /**
     * The answer given to a yes or no question of an away seat. The commander's way back to the command zone is
     * taken (no would leave it in the graveyard, the hand or exile for good). A question that comes from the seat's
     * own card (its own "you may", its own cost) is not answered: no there throws away what the player built, so it
     * waits for the player or the seat's concession. Anything else is "no", as before.
     */
    static YesNo yesNo(String text, boolean ownSource) {
        if (commanderZoneQuestion(text)) {
            return YesNo.YES;
        }
        return ownSource ? YesNo.WAIT : YesNo.NO;
    }

    /**
     * XMage's two commander questions (1.4.63): the state-based action for a commander in a graveyard or in exile,
     * "Move X to the command zone or leave it in current zone (GRAVEYARD)?" (GameImpl), and the replacement effect
     * for hand and library, "Move X to command zone instead of your hand?" (CommanderReplacementEffect). Yes moves it.
     */
    static boolean commanderZoneQuestion(String text) {
        if (text == null) {
            return false;
        }
        String t = text.trim().toLowerCase(java.util.Locale.ROOT);
        return t.startsWith("move ") && (t.contains(" to the command zone or leave it in current zone")
                || t.contains(" to command zone instead of your "));
    }

    /** The controller (else the owner) of an object of a state by its id, or null when the state does not show it. */
    static String controllerOf(JsonObject state, String objectId) {
        if (state == null || objectId == null) {
            return null;
        }
        JsonElement seats = state.get("seats");
        if (seats != null && seats.isJsonArray()) {
            for (JsonElement seat : seats.getAsJsonArray()) {
                for (String zone : new String[]{"hand", "battlefield", "graveyard", "exile", "command"}) {
                    String found = controllerIn(seat.getAsJsonObject().get(zone), objectId);
                    if (found != null) {
                        return found;
                    }
                }
            }
        }
        return controllerIn(state.get("stack"), objectId);
    }

    private static String controllerIn(JsonElement objects, String objectId) {
        if (objects == null || !objects.isJsonArray()) {
            return null;
        }
        for (JsonElement e : objects.getAsJsonArray()) {
            JsonObject o = e.getAsJsonObject();
            if (o.has("id") && objectId.equals(o.get("id").getAsString())) {
                for (String key : new String[]{"controller", "owner"}) {
                    if (o.has(key) && o.get(key).isJsonPrimitive()) {
                        return o.get(key).getAsString();
                    }
                }
            }
        }
        return null;
    }

    /**
     * Whether a room is closed for being idle. With no browser attached: when none has been and the engine has said
     * nothing for the idle time. With one attached it stays, however quiet (a browser that asks for the state again
     * is no player, but a player may be thinking), until nothing at all has happened for half a day.
     *
     * @param lastBrowserAt  when a browser was last attached (now, while one is)
     * @param lastEngineAt   when the engine last sent anything
     * @param lastAnswerAt   when a player last did anything
     */
    static boolean idleClose(boolean browserAttached, long lastBrowserAt, long lastEngineAt, long lastAnswerAt, long now, long idleMs) {
        if (!browserAttached) {
            return now - Math.max(lastBrowserAt, lastEngineAt) > idleMs;
        }
        return now - Math.max(lastEngineAt, lastAnswerAt) > Math.max(idleMs, ABANDONED_MS);
    }
}

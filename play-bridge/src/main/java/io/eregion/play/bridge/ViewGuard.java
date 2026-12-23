package io.eregion.play.bridge;

import mage.interfaces.callback.ClientCallbackMethod;
import mage.interfaces.callback.ClientCallbackType;

/**
 * Keeps an old engine view from being shown over a newer one. XMage numbers every callback to a connection
 * (ClientCallback.messageId, one counter per connection) but may deliver them out of order; a game view that comes
 * late would put the table back to an earlier moment (a permanent untapped again, the step before).
 *
 * The rule is XMage's own (Mage.Client CallbackClientImpl, read from mage-client-1.4.63.jar): a callback below the
 * last in-order id is ignored when its type says so (ClientCallbackType.mustIgnoreOnOutdated: UPDATE and
 * CLIENT_SIDE_EVENT), and processed anyway otherwise (TABLE_CHANGE, DIALOG, MESSAGE); only types that cannot come in
 * any order (TABLE_CHANGE, DIALOG) move the mark. So a question is never dropped, nor a game start or end, nor a
 * message.
 *
 * Two things go further than XMage's client, both about views only:
 * - a view that was applied moves the mark too, so two updates that swapped between two questions are caught (every
 *   view is a whole snapshot, so the lower id is the older picture);
 * - the view inside a late message (GAME_INFORM_PERSONAL) is not applied; the message itself is still shown.
 *
 * One per seat; not thread safe, the room's single thread owns it.
 */
final class ViewGuard {

    enum Verdict {
        /** Handle the callback as usual. */
        TAKE,
        /** Handle it, but leave the game view it carries alone: the seat already shows a newer one. */
        TAKE_WITHOUT_VIEW,
        /** An update older than what the seat shows: nothing in it is news. */
        DROP
    }

    private int last;
    private long dropped;

    /** The decision for a callback with this id, when {@code last} is the highest id that counted so far. */
    static Verdict judge(ClientCallbackMethod method, int messageId, int last) {
        if (messageId >= last) {
            return Verdict.TAKE;
        }
        ClientCallbackType type = method.getType();
        if (type.mustIgnoreOnOutdated()) {
            return Verdict.DROP;
        }
        return type.canComeInAnyOrder() && carriesView(method) ? Verdict.TAKE_WITHOUT_VIEW : Verdict.TAKE;
    }

    /** The mark after a callback that was judged {@code verdict}. */
    static int after(ClientCallbackMethod method, int messageId, int last, Verdict verdict) {
        if (method == ClientCallbackMethod.GAME_INIT) {
            return messageId;       // the game from its start (a join, or a rejoin on a new connection): counting begins here
        }
        boolean counts = !method.getType().canComeInAnyOrder() || (verdict == Verdict.TAKE && carriesView(method));
        return counts ? Math.max(last, messageId) : last;
    }

    /** Callbacks of the types that may come in any order whose data holds a game view. */
    static boolean carriesView(ClientCallbackMethod method) {
        return method == ClientCallbackMethod.GAME_UPDATE || method == ClientCallbackMethod.GAME_UPDATE_AND_INFORM
                || method == ClientCallbackMethod.GAME_INFORM_PERSONAL;
    }

    /** Judges a callback and remembers it. */
    Verdict take(ClientCallbackMethod method, int messageId) {
        Verdict v = judge(method, messageId, last);
        if (v == Verdict.DROP) {
            dropped++;
        } else {
            last = after(method, messageId, last, v);
        }
        return v;
    }

    /** A new engine connection numbers its callbacks from the start. */
    void reset() {
        last = 0;
    }

    /** How many updates were dropped as outdated (for /debug/rooms). */
    long dropped() {
        return dropped;
    }
}

package io.eregion.play.bridge;

/**
 * What one browser connection may send. Every frame is a task on its room's single thread, so a browser that sends
 * without end would hold the whole table up: frames are counted here, on the socket's own thread, before any of them
 * reaches the room.
 *
 * Three limits. A token bucket: {@code burst} frames at once, refilled at {@code perSecond}. A cap on the frames of
 * this connection the room has not worked through yet. And strikes: every frame dropped by either limit is one, a
 * second without one takes one away, and at {@code strikesToClose} the connection is closed ({@link #CLOSE_CODE}).
 * A real table, clicking fast, stays far below the bucket; one that drips a little over it is slowed, not closed.
 */
final class InboundLimit {

    enum Verdict { TAKE, DROP, CLOSE }

    /** The close code of a connection that kept sending past its limit. */
    static final int CLOSE_CODE = 4428;
    static final String CLOSE_REASON = "flooding";

    record Budget(int burst, double perSecond, int maxQueued, int strikesToClose) {
        /** A seat: bursts of clicks, answers, the pointer (8 a second at most reach anyone), chat, heartbeats. */
        static final Budget SEAT = new Budget(60, 20, 64, 120);
        /** A spectator only chats, resyncs and beats. */
        static final Budget SPECTATOR = new Budget(12, 2, 8, 40);
    }

    private final Budget budget;
    private double tokens;
    private double strikes;
    private long at;
    private int queued;
    private boolean closed;

    InboundLimit(Budget budget, long nowMs) {
        this.budget = budget;
        this.tokens = budget.burst();
        this.at = nowMs;
    }

    /** One frame arrived. TAKE: hand it to the room and call {@link #done()} when the room has dealt with it. */
    synchronized Verdict take(long nowMs) {
        if (closed) {
            return Verdict.DROP;
        }
        double seconds = Math.max(0, nowMs - at) / 1000.0;
        at = nowMs;
        tokens = Math.min(budget.burst(), tokens + seconds * budget.perSecond());
        strikes = Math.max(0, strikes - seconds);
        if (queued >= budget.maxQueued() || tokens < 1) {
            strikes++;
            if (strikes >= budget.strikesToClose()) {
                closed = true;
                return Verdict.CLOSE;
            }
            return Verdict.DROP;
        }
        tokens--;
        queued++;
        return Verdict.TAKE;
    }

    /** The room has worked through one frame of this connection. */
    synchronized void done() {
        if (queued > 0) {
            queued--;
        }
    }

    synchronized int queued() {
        return queued;
    }
}

package io.eregion.play.bridge;

/**
 * The table's heartbeat ({@code { t: "beat" }}), for one connection. A socket can stay open long after the page
 * behind it stopped (a laptop asleep, a lost network: the server's pings are still written, and Javalin 6 does not
 * hand the pongs to the application), and the away rules need to know the seat is gone.
 *
 * A table that sends beats is expected to keep sending: once the first has come, {@link #EXPECT_MS} without any frame
 * at all from that connection means it is dead, and the room closes it ({@link #CLOSE_CODE}). A table that never
 * sends one (an older table) is never judged by this.
 */
final class Beat {

    /** A table beats every 15 to 20 s; a browser may slow a hidden tab's timers to one a minute. */
    static final long EXPECT_MS = 100_000;
    static final int CLOSE_CODE = 4408;
    static final String ERROR = "beat_missed";

    private boolean beats;
    private long heardAt;

    /** A new connection: nothing is expected of it yet. */
    void attached(long nowMs) {
        beats = false;
        heardAt = nowMs;
    }

    /** Any frame from the connection. */
    void heard(long nowMs, boolean isBeat) {
        heardAt = nowMs;
        beats |= isBeat;
    }

    boolean missed(long nowMs) {
        return beats && nowMs - heardAt > EXPECT_MS;
    }

    long heardAt() {
        return heardAt;
    }
}

package io.eregion.play.bridge;

/** Something that may happen once every so often (a resync: a whole state mapped and sent again). */
final class Cooldown {

    /** A table's or a spectator's resync: one every two seconds; the ones between are dropped. */
    static final long RESYNC_MS = 2_000;

    private final long everyMs;
    private boolean used;
    private long last;

    Cooldown(long everyMs) {
        this.everyMs = everyMs;
    }

    /** True when it may happen now; that then counts as the last time. */
    boolean allow(long nowMs) {
        if (used && nowMs - last < everyMs) {
            return false;
        }
        used = true;
        last = nowMs;
        return true;
    }
}

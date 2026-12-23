package io.eregion.play.bridge;

import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * Puts the game log back in the engine's order. XMage numbers every callback to a session (messageId, one counter for
 * all kinds) but may deliver them out of order, so two log lines can swap ("Ana loses 3 life" before the line that
 * came first). The seat that listens to the game log tells this every callback id it gets; log lines are held until
 * every lower id has come (or for a short while, as the engine drops a callback now and then), then run in order.
 * Not thread safe; the room's single thread owns it.
 */
final class ChatOrder {

    /** How long a line waits for a lower id before the held lines go out anyway. */
    static final long WAIT_MS = 300;

    private int next = -1;
    private final TreeSet<Integer> seenAhead = new TreeSet<>();
    private final TreeMap<Integer, Runnable> held = new TreeMap<>();

    /** A callback that is not a log line: its id only fills the sequence. */
    void seen(int id) {
        arrive(id, null);
    }

    /**
     * A callback; {@code line} is the work for a log line, null for anything else. True when log lines are held
     * waiting for a lower id: the caller then runs {@link #flush()} after {@link #WAIT_MS}.
     */
    boolean arrive(int id, Runnable line) {
        if (next < 0) {
            next = id;
        }
        if (id < next) {
            // Later than its turn (after a flush gave up on it): at once.
            if (line != null) {
                line.run();
            }
            return !held.isEmpty();
        }
        seenAhead.add(id);
        if (line != null) {
            held.put(id, line);
        }
        while (seenAhead.remove(next)) {
            Runnable r = held.remove(next);
            next++;
            if (r != null) {
                r.run();
            }
        }
        return !held.isEmpty();
    }

    /** Gives up waiting: every held line in id order, and the sequence goes on after the highest id seen. */
    void flush() {
        if (held.isEmpty()) {
            return;
        }
        int highest = Math.max(seenAhead.isEmpty() ? next : seenAhead.last(), held.lastKey());
        Map<Integer, Runnable> out = new TreeMap<>(held);
        held.clear();
        seenAhead.clear();
        next = highest + 1;
        out.values().forEach(Runnable::run);
    }
}

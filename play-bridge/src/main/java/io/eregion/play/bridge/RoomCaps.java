package io.eregion.play.bridge;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * How many games this bridge takes: in all, and for one user. A game is an XMage table with one engine session per
 * seat, on a home PC, so both are bounded (BRIDGE_MAX_ROOMS, BRIDGE_MAX_ROOMS_PER_USER; 0 = no cap). Only games that
 * are starting or running count; a finished one that waits for late reconnects does not.
 */
final class RoomCaps {

    enum Verdict { OPEN, FULL, USER_LIMIT }

    /** Close codes and error codes of the two refusals. */
    static final int FULL_CODE = 4503;
    static final String FULL_ERROR = "bridge_full";
    static final int USER_LIMIT_CODE = 4430;
    static final String USER_LIMIT_ERROR = "too_many_rooms";

    private final int maxRooms;
    private final int maxPerUser;
    /** user id -> the rooms that user took a seat in on this bridge. */
    private final Map<String, Set<String>> byUser = new HashMap<>();

    RoomCaps(int maxRooms, int maxPerUser) {
        this.maxRooms = maxRooms;
        this.maxPerUser = maxPerUser;
    }

    /**
     * A ticket for a seat of {@code code} arrived. {@code active} are the rooms starting or running now, {@code exists}
     * says whether the bridge has a room for the code at all; {@code user} is null in dev mode (no per-user cap
     * there). OPEN also notes the room as one of the user's.
     */
    synchronized Verdict admit(String user, String code, Set<String> active, boolean exists) {
        if (exists && !active.contains(code)) {
            return Verdict.OPEN;        // a game that is over (or failed), looked at again: it costs nothing more
        }
        if (maxRooms > 0 && !exists && active.size() >= maxRooms) {
            return Verdict.FULL;
        }
        if (user == null) {
            return Verdict.OPEN;
        }
        Set<String> mine = byUser.computeIfAbsent(user, k -> new HashSet<>());
        mine.removeIf(c -> !active.contains(c) && !c.equals(code));
        long others = mine.stream().filter(c -> !c.equals(code)).count();
        if (maxPerUser > 0 && !mine.contains(code) && others >= maxPerUser) {
            if (mine.isEmpty()) {
                byUser.remove(user);
            }
            return Verdict.USER_LIMIT;
        }
        mine.add(code);
        return Verdict.OPEN;
    }

    /** A room is gone: nobody is in it any more. */
    synchronized void closed(String code) {
        byUser.values().forEach(rooms -> rooms.remove(code));
        byUser.values().removeIf(Set::isEmpty);
    }

    synchronized int users() {
        return byUser.size();
    }
}

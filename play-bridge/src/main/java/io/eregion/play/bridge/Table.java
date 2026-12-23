package io.eregion.play.bridge;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * What the mappers need to know about a room: who sits where, under which XMage name and
 * player id, and the room-wide object knowledge and image assignment.
 *
 * Not thread safe; the room's single thread owns it.
 */
public final class Table {

    public static final class SeatMeta {
        public final String id;             // SeatId of the protocol
        public final int number;            // seat number of the lobby
        public final String userId;
        public volatile String displayName;
        public final String xmageName;
        public final String sleeve;
        public final String playmat;
        public UUID playerId;               // known when the game starts
        public boolean connected;

        public SeatMeta(int number, String userId, String displayName, String xmageName, String sleeve, String playmat) {
            this.id = String.valueOf(number);   // the lobby seat number, so table and lobby agree
            this.number = number;
            this.userId = userId;
            this.displayName = displayName;
            this.xmageName = xmageName;
            this.sleeve = sleeve;
            this.playmat = playmat;
        }
    }

    private final Map<String, SeatMeta> byId = new LinkedHashMap<>();
    private final Map<String, SeatMeta> byXmageName = new HashMap<>();
    private final Map<UUID, SeatMeta> byPlayer = new HashMap<>();
    public final Knowledge knowledge = new Knowledge();
    public final ImageRegistry images = new ImageRegistry();
    /** Pictures for tokens, emblems and dungeons; the shared one unless a test hands in its own. */
    public TokenArt tokenArt = TokenArt.shared();
    /** "day", "night" or null before day or night has come up in the game. Read from the game log. */
    public String dayNight;
    /** The seat that takes the first turn (CR 103.1), from the game log; null until it is chosen. */
    public String startingSeat;
    /** Per battle name ({@link Texts#nameKey}), the seat chosen to protect it, from the game log (XMage's views lack it). */
    public final java.util.Map<String, String> battleProtectors = new java.util.concurrent.ConcurrentHashMap<>();
    /** Per seat, during pregame: {state: "deciding"|"bottom"|"kept", mulligans}. Kept by the room. */
    public final java.util.Map<String, com.google.gson.JsonObject> pregame = new java.util.concurrent.ConcurrentHashMap<>();
    /** The same for the seat itself: its own decision as soon as it is made. */
    public final java.util.Map<String, com.google.gson.JsonObject> pregameOwn = new java.util.concurrent.ConcurrentHashMap<>();

    /** How a seat's tokens are drawn. The place where a player's own choice (deck art for tokens) will be read. */
    public TokenArt.Style tokenStyle(String seatId) {
        return TokenArt.Style.OFFICIAL;
    }

    public void add(SeatMeta seat) {
        byId.put(seat.id, seat);
        byXmageName.put(seat.xmageName, seat);
    }

    public void bindPlayer(SeatMeta seat, UUID playerId) {
        seat.playerId = playerId;
        byPlayer.put(playerId, seat);
    }

    public List<SeatMeta> seats() {
        return new ArrayList<>(byId.values());
    }

    public SeatMeta seat(String seatId) {
        return byId.get(seatId);
    }

    /** SeatId of an XMage player id, or null. */
    public String seatOfPlayer(UUID playerId) {
        SeatMeta s = playerId == null ? null : byPlayer.get(playerId);
        return s == null ? null : s.id;
    }

    /** SeatId of an XMage user name, or null. */
    public String seatOfName(String xmageName) {
        SeatMeta s = xmageName == null ? null : byXmageName.get(xmageName.trim());
        return s == null ? null : s.id;
    }

    /** A player id or object id as the protocol id: the SeatId for players, the UUID text otherwise. */
    public String protocolId(UUID id) {
        String seat = seatOfPlayer(id);
        return seat != null ? seat : id.toString();
    }

    /** The XMage id behind a protocol id (seat or object), or null when it is neither. */
    public UUID engineId(String protocolId) {
        SeatMeta s = byId.get(protocolId);
        if (s != null) {
            return s.playerId;
        }
        try {
            return UUID.fromString(protocolId);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** XMage's text as a player reads it: tags and object tags removed, generated user names replaced by display names. */
    public String display(String html) {
        Map<String, String> names = new HashMap<>();
        for (SeatMeta s : byId.values()) {
            names.put(s.xmageName, s.displayName);
        }
        return Texts.clean(Texts.withDisplayNames(Texts.plain(html), names));
    }

    /** The one seat whose deck has a card of this name, or null when none or several do. */
    public String onlySeatWithCard(String name) {
        String found = null;
        for (SeatMeta s : byId.values()) {
            if (images.seatHasName(s.id, name)) {
                if (found != null) {
                    return null;
                }
                found = s.id;
            }
        }
        return found;
    }
}

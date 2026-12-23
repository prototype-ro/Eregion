package io.eregion.play.bridge;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Other names for face-down cards, per viewer. XMage gives a card one id for the whole game, in every zone but the
 * stack, and the protocol's ObjectId is that id. So a card a viewer has seen face up (on the battlefield, in a
 * graveyard, revealed) and that later lies face down where the viewer may not look (a morph cast after it was
 * returned to hand, a manifested card that was once shuffled in) would still carry the id the viewer knows it by.
 *
 * While an object is face down and hidden from a viewer, everything sent to that viewer names it by an alias made
 * for that viewer and that time face down; what the viewer sends back is read the other way. When the object is no
 * longer hidden (turned face up, left the battlefield, the game ended) the alias is dropped and the real id shows
 * again, as a new object to the table. The real id of an object hidden from a viewer is never taken from that
 * viewer: answered with it, a table could ask "is this the card I saw?".
 *
 * Ids are replaced in the text of a message, by pattern: they are UUIDs, which occur in a message only as ids.
 * Not thread safe; the room's single thread owns it.
 */
final class FaceAlias {

    private static final Pattern UUID_TEXT = Pattern.compile(
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    /** What a hidden object's real id becomes when a viewer sends it: an id that names nothing. */
    static final String NOTHING = "00000000-0000-0000-0000-000000000000";

    private final Map<String, String> toAlias = new HashMap<>();
    private final Map<String, String> toReal = new HashMap<>();
    private final Supplier<String> ids;

    FaceAlias() {
        this(() -> UUID.randomUUID().toString());
    }

    FaceAlias(Supplier<String> ids) {
        this.ids = ids;
    }

    /** The objects hidden from the viewer now (real ids): the others lose their alias, new ones get one. */
    void update(Set<String> hidden) {
        toAlias.keySet().removeIf(real -> {
            if (hidden.contains(real)) {
                return false;
            }
            toReal.values().remove(real);
            return true;
        });
        for (String real : hidden) {
            if (!toAlias.containsKey(real)) {
                String alias = ids.get();
                toAlias.put(real, alias);
                toReal.put(alias, real);
            }
        }
    }

    boolean isEmpty() {
        return toAlias.isEmpty();
    }

    /** A message to the viewer: hidden objects by their alias. */
    String out(String json) {
        if (toAlias.isEmpty() || json == null) {
            return json;
        }
        return replace(json, toAlias, null);
    }

    /** A message from the viewer: aliases back to real ids; a hidden object's real id names nothing. */
    String in(String json) {
        if (toAlias.isEmpty() || json == null) {
            return json;
        }
        return replace(json, toReal, toAlias.keySet());
    }

    private static String replace(String json, Map<String, String> map, Set<String> forbidden) {
        Matcher m = UUID_TEXT.matcher(json);
        StringBuilder out = null;
        int from = 0;
        while (m.find()) {
            String id = m.group().toLowerCase(java.util.Locale.ROOT);
            String to = map.get(id);
            if (to == null && forbidden != null && forbidden.contains(id)) {
                to = NOTHING;
            }
            if (to == null) {
                continue;
            }
            if (out == null) {
                out = new StringBuilder(json.length());
            }
            out.append(json, from, m.start()).append(to);
            from = m.end();
        }
        return out == null ? json : out.append(json, from, json.length()).toString();
    }

    /**
     * The ids of the objects of a state (as made for one viewer) that are face down and hidden from that viewer: the
     * protocol sends those with {@code faceDown: true} and an empty name.
     */
    static Set<String> hiddenIds(JsonObject state) {
        Set<String> out = new HashSet<>();
        JsonElement seats = state.get("seats");
        if (seats != null && seats.isJsonArray()) {
            for (JsonElement seat : seats.getAsJsonArray()) {
                if (!seat.isJsonObject()) {
                    continue;
                }
                for (String zone : new String[]{"hand", "battlefield", "graveyard", "exile", "command"}) {
                    collect(seat.getAsJsonObject().get(zone), out);
                }
            }
        }
        collect(state.get("stack"), out);
        return out;
    }

    private static void collect(JsonElement objects, Set<String> out) {
        if (objects == null || !objects.isJsonArray()) {
            return;
        }
        for (JsonElement e : objects.getAsJsonArray()) {
            if (!e.isJsonObject()) {
                continue;
            }
            JsonObject o = e.getAsJsonObject();
            boolean faceDown = o.has("faceDown") && o.get("faceDown").isJsonPrimitive() && o.get("faceDown").getAsBoolean();
            boolean named = o.has("name") && o.get("name").isJsonPrimitive() && !o.get("name").getAsString().isEmpty();
            if (faceDown && !named && o.has("id") && o.get("id").isJsonPrimitive()) {
                out.add(o.get("id").getAsString().toLowerCase(java.util.Locale.ROOT));
            }
        }
    }
}

package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * What the bridge needs to know about a lobby: the Lobby type of docs/play/lobby-api.md plus
 * {@code decks: DeckExport[]}, as served by GET /api/play/bridge/lobbies/{code}.
 */
public final class LobbyData {

    private LobbyData() {
    }

    public record SeatInfo(int seat, String userId, String displayName) {
    }

    public record CardEntry(String name, String setCode, String collectorNumber, int quantity, String board,
                            String imageNormal, String imageArtCrop, String imageBack, boolean custom) {
    }

    public record DeckExport(int seat, String deckId, String deckName, String sleeve, String playmat,
                             List<CardEntry> cards) {
    }

    public record Lobby(String code, String name, String format, List<SeatInfo> seats, Map<Integer, DeckExport> decks) {
    }

    /** Takes the API's {@code { lobby, decks }} and also a lobby object with {@code decks} inside (dev files). */
    public static Lobby parseLobby(JsonObject root) {
        JsonObject o = root.has("lobby") && root.get("lobby").isJsonObject() ? root.getAsJsonObject("lobby") : root;
        List<SeatInfo> seats = new ArrayList<>();
        for (JsonElement e : array(o, "seats")) {
            JsonObject s = e.getAsJsonObject();
            seats.add(new SeatInfo(s.get("seat").getAsInt(), str(s, "userId"),
                    str(s, "displayName") == null ? "Player " + (s.get("seat").getAsInt() + 1) : str(s, "displayName")));
        }
        seats.sort(Comparator.comparingInt(SeatInfo::seat));
        Map<Integer, DeckExport> decks = new LinkedHashMap<>();
        for (JsonElement e : array(root.has("decks") ? root : o, "decks")) {
            DeckExport d = parseDeck(e.getAsJsonObject());
            decks.put(d.seat(), d);
        }
        String format = str(o, "format") == null ? "commander" : str(o, "format");
        return new Lobby(str(o, "code"), str(o, "name"), format, seats, decks);
    }

    public static DeckExport parseDeck(JsonObject d) {
        List<CardEntry> cards = new ArrayList<>();
        for (JsonElement e : array(d, "cards")) {
            JsonObject c = e.getAsJsonObject();
            JsonObject img = c.has("image") && c.get("image").isJsonObject() ? c.getAsJsonObject("image") : new JsonObject();
            cards.add(new CardEntry(
                    str(c, "name"),
                    str(c, "setCode") == null ? "" : str(c, "setCode"),
                    str(c, "collectorNumber") == null ? "" : str(c, "collectorNumber"),
                    c.has("quantity") ? c.get("quantity").getAsInt() : 1,
                    str(c, "board") == null ? "main" : str(c, "board"),
                    str(img, "normal"), str(img, "artCrop"), str(img, "back"),
                    img.has("custom") && !img.get("custom").isJsonNull() && img.get("custom").getAsBoolean()));
        }
        return new DeckExport(d.has("seat") ? d.get("seat").getAsInt() : 0, str(d, "deckId"), str(d, "deckName"),
                str(d, "sleeve"), str(d, "playmat"), cards);
    }

    private static JsonArray array(JsonObject o, String key) {
        return o.has(key) && o.get(key).isJsonArray() ? o.getAsJsonArray(key) : new JsonArray();
    }

    static String str(JsonObject o, String key) {
        return o.has(key) && !o.get(key).isJsonNull() ? o.get(key).getAsString() : null;
    }
}

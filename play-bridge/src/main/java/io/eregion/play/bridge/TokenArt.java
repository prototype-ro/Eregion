package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Function;

/**
 * Pictures for what no deck holds: tokens, emblems, dungeons, the Ring. XMage names the object and the set it comes
 * from; the picture is Scryfall's printing of it, found with Scryfall's search (token printings live in sets named
 * "t" + the set code, such as "tc21"). Looked up once per object description and kept for the life of the bridge,
 * misses included. A look-up runs off the room threads; while it runs the object is drawn as a plain frame, and
 * every room that registered a listener is told when an answer arrives so it can send its state again.
 *
 * Where a later "token art style" goes: {@link Style}. Today every token shows the official art; a style that shows
 * the deck's own art for its tokens would be chosen per seat in {@link Table#tokenStyle} and answered before this
 * look-up.
 *
 * Thread safe.
 */
public final class TokenArt {

    /** How a seat's tokens are drawn. Only the official art exists now. */
    public enum Style { OFFICIAL }

    /** What is being looked for. {@code kind}: "token", "emblem", "dungeon" or "card" (a token that copies a card). */
    public record Want(String kind, String name, String set, String power, String toughness, String colors) {
        String key() {
            return String.join("|", kind, Texts.nameKey(name), set == null ? "" : set.toLowerCase(Locale.ROOT),
                    power == null ? "" : power, toughness == null ? "" : toughness, colors == null ? "" : colors);
        }
    }

    private static final TokenArt SHARED = new TokenArt(TokenArt::httpGet,
            !"off".equalsIgnoreCase(System.getenv().getOrDefault("BRIDGE_TOKEN_ART", "on")));
    private static final long PAUSE_MS = 120;           // Scryfall asks for 50 to 100 ms between requests

    private final Map<String, Optional<JsonObject>> found = new ConcurrentHashMap<>();
    private final Set<String> asked = ConcurrentHashMap.newKeySet();
    private final List<Runnable> listeners = new CopyOnWriteArrayList<>();
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "token-art");
        t.setDaemon(true);
        return t;
    });
    private final Function<String, String> fetch;
    private final boolean enabled;

    TokenArt(Function<String, String> fetch, boolean enabled) {
        this.fetch = fetch;
        this.enabled = enabled;
    }

    public static TokenArt shared() {
        return SHARED;
    }

    public void listen(Runnable listener) {
        listeners.add(listener);
    }

    public void unlisten(Runnable listener) {
        listeners.remove(listener);
    }

    /**
     * The CardImage for the object, or null while it is looked up or when Scryfall has none (the table then draws a
     * plain frame). The first call for an object starts the look-up.
     */
    public JsonObject image(Style style, Want want) {
        if (want == null || want.name() == null || want.name().isBlank()) {
            return null;
        }
        String key = want.key();
        Optional<JsonObject> known = found.get(key);
        if (known != null) {
            return known.map(JsonObject::deepCopy).orElse(null);
        }
        if (enabled && asked.add(key)) {
            worker.execute(() -> {
                JsonObject image = null;
                try {
                    image = resolve(want);
                } catch (RuntimeException e) {
                    System.err.println("[token-art] " + want.name() + ": " + e.getMessage());
                }
                found.put(key, Optional.ofNullable(image));
                if (image != null) {
                    listeners.forEach(Runnable::run);
                }
            });
        }
        return null;
    }

    /** Runs the searches in order until one gives a printing. */
    JsonObject resolve(Want want) {
        for (String query : queries(want)) {
            String body = fetch.apply("https://api.scryfall.com/cards/search?include_extras=true&unique=prints&order=released&q="
                    + URLEncoder.encode(query, StandardCharsets.UTF_8));
            pause();
            JsonObject best = best(body, want);
            if (best != null) {
                return best;
            }
        }
        return null;
    }

    /** The searches, most exact first: the set the object comes from, then the name anywhere. */
    static List<String> queries(Want want) {
        List<String> out = new ArrayList<>();
        String name = baseName(want.name());
        String tokenSet = tokenSet(want.set());
        switch (want.kind()) {
            case "emblem" -> {
                // XMage names an emblem "Emblem Chandra"; Scryfall "Chandra, Torch of Defiance Emblem", typed "Emblem — Chandra".
                String who = name.replaceFirst("(?i)^emblem\\s+", "").trim();
                if (!who.equals(name)) {
                    if (tokenSet != null) {
                        out.add("type:emblem type:\"" + who + "\" set:" + tokenSet);
                    }
                    out.add("type:emblem type:\"" + who + "\"");
                } else {
                    out.add("!\"" + name + "\"");
                }
            }
            case "dungeon" -> out.add("!\"" + name + "\" type:dungeon");
            case "card" -> out.add("!\"" + name + "\" -type:token");
            default -> {
                if (tokenSet != null) {
                    out.add("!\"" + name + "\" type:token set:" + tokenSet);
                }
                out.add("!\"" + name + "\" type:token");
                if (!name.equals(want.name())) {
                    out.add("!\"" + want.name() + "\" type:token");
                }
            }
        }
        return out;
    }

    /** XMage calls a token "Soldier Token"; Scryfall "Soldier". */
    static String baseName(String name) {
        return name.trim().replaceFirst("(?i)\\s+token$", "").trim();
    }

    /** Scryfall's token set for a set code: "C21" to "tc21". Null when there is no code. */
    static String tokenSet(String set) {
        if (set == null || set.isBlank() || set.length() > 6) {
            return null;
        }
        String s = set.toLowerCase(Locale.ROOT);
        return s.startsWith("t") && s.length() >= 4 ? s : "t" + s;
    }

    /**
     * The printing in a Scryfall search answer that fits best: same power and toughness, then same colours, newest
     * first (the search's own order). Null when the answer holds no printing with a picture.
     */
    static JsonObject best(String body, Want want) {
        if (body == null) {
            return null;
        }
        JsonArray data;
        try {
            JsonObject o = JsonParser.parseString(body).getAsJsonObject();
            if (!o.has("data")) {
                return null;
            }
            data = o.getAsJsonArray("data");
        } catch (RuntimeException e) {
            return null;
        }
        JsonObject best = null;
        int bestScore = Integer.MIN_VALUE;
        for (JsonElement e : data) {
            JsonObject c = e.getAsJsonObject();
            if (normal(c, 0) == null) {
                continue;
            }
            int score = 0;
            if (want.power() != null && want.toughness() != null) {
                score += want.power().equals(str(c, "power")) && want.toughness().equals(str(c, "toughness")) ? 4 : 0;
            }
            if (want.colors() != null) {
                score += want.colors().equals(colors(c)) ? 2 : 0;
            }
            if (score > bestScore) {
                best = c;
                bestScore = score;
            }
        }
        if (best == null) {
            return null;
        }
        JsonObject image = image(best);
        if (image.has("face") && best.has("card_faces") && best.getAsJsonArray("card_faces").size() > 1
                && baseName(want.name()).equalsIgnoreCase(str(best.getAsJsonArray("card_faces").get(1).getAsJsonObject(), "name"))) {
            image.addProperty("face", "back");      // the object is the back face (a transformed battle, a flipped card)
        }
        return image;
    }

    /** CardImage of docs/play/protocol.md for one Scryfall card; a double-faced token carries its other face as back. */
    static JsonObject image(JsonObject c) {
        JsonObject o = new JsonObject();
        o.addProperty("setCode", str(c, "set"));
        o.addProperty("collectorNumber", str(c, "collector_number"));
        o.addProperty("normal", normal(c, 0));
        String crop = artCrop(c);
        if (crop == null) {
            o.add("artCrop", JsonNull.INSTANCE);
        } else {
            o.addProperty("artCrop", crop);
        }
        String back = c.has("image_uris") ? null : normal(c, 1);
        if (back == null) {
            o.add("back", JsonNull.INSTANCE);
        } else {
            o.addProperty("back", back);
            o.addProperty("face", "front");
        }
        return o;
    }

    private static String normal(JsonObject c, int face) {
        if (face == 0 && c.has("image_uris")) {
            return str(c.getAsJsonObject("image_uris"), "normal");
        }
        if (c.has("card_faces")) {
            JsonArray faces = c.getAsJsonArray("card_faces");
            if (faces.size() > face && faces.get(face).getAsJsonObject().has("image_uris")) {
                return str(faces.get(face).getAsJsonObject().getAsJsonObject("image_uris"), "normal");
            }
        }
        return null;
    }

    private static String artCrop(JsonObject c) {
        if (c.has("image_uris")) {
            return str(c.getAsJsonObject("image_uris"), "art_crop");
        }
        if (c.has("card_faces") && !c.getAsJsonArray("card_faces").isEmpty()) {
            JsonObject f = c.getAsJsonArray("card_faces").get(0).getAsJsonObject();
            return f.has("image_uris") ? str(f.getAsJsonObject("image_uris"), "art_crop") : null;
        }
        return null;
    }

    private static String colors(JsonObject c) {
        if (!c.has("colors") || !c.get("colors").isJsonArray()) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        for (String letter : new String[]{"W", "U", "B", "R", "G"}) {
            for (JsonElement e : c.getAsJsonArray("colors")) {
                if (e.getAsString().equals(letter)) {
                    sb.append(letter);
                }
            }
        }
        return sb.toString();
    }

    private static String str(JsonObject o, String key) {
        return o != null && o.has(key) && !o.get(key).isJsonNull() ? o.get(key).getAsString() : null;
    }

    private static void pause() {
        try {
            Thread.sleep(PAUSE_MS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();

    /** The body of a GET, or null (a 404 is Scryfall's "nothing found"). */
    private static String httpGet(String url) {
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(12))
                    .header("User-Agent", "EregionPlay/0.1")
                    .header("Accept", "application/json")
                    .GET().build();
            HttpResponse<String> res = HTTP.send(req, HttpResponse.BodyHandlers.ofString());
            return res.statusCode() == 200 ? res.body() : null;
        } catch (Exception e) {
            if (e instanceof InterruptedException) {
                Thread.currentThread().interrupt();
            }
            return null;
        }
    }
}

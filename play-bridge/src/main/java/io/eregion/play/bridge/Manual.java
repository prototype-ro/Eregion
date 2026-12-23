package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import mage.view.GameView;
import mage.view.PermanentView;
import mage.view.PlayerView;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

/**
 * Manual mode: the small hand actions of a paper table (move a card, tap, counters, tokens, life...) on top of the
 * rules engine, as far as the table's rule level allows. Pure functions: what each object offers a viewer (the
 * {@code manual} lists added to a state), and whether a table's request is allowed, who must agree to it and what it
 * becomes for the engine. The room sends it and keeps the approvals (Room, section "manual actions").
 *
 * <p>Never offered at any level: anything in a library or on the stack, another player's hand, and another player's
 * hidden face-down card beyond tapping it or putting counters on it. The engine extension checks the same again.
 */
final class Manual {

    private Manual() {
    }

    /** The host's choice for the table: strict (rules only), relaxed (others are asked first), free (no asking). */
    enum Level {
        STRICT, RELAXED, FREE;

        static Level of(String raw) {
            if (raw == null) {
                return STRICT;
            }
            return switch (raw.trim().toLowerCase(Locale.ROOT)) {
                case "relaxed" -> RELAXED;
                case "free" -> FREE;
                default -> STRICT;
            };
        }

        String wire() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    static final int MAX_COUNT = 20;
    static final int MAX_DELTA = 99;
    static final int MAX_DICE = 10;

    /** What the engine's view says and a state does not: which permanents can transform or flip. */
    record Facts(Set<String> transformable, Set<String> flippable) {
        static final Facts NONE = new Facts(Set.of(), Set.of());

        static Facts of(GameView gv) {
            if (gv == null) {
                return NONE;
            }
            Set<String> transform = new HashSet<>();
            Set<String> flip = new HashSet<>();
            for (PlayerView p : gv.getPlayers()) {
                for (PermanentView perm : p.getBattlefield().values()) {
                    if (perm.isFaceDown()) {
                        continue;
                    }
                    if (perm.canTransform()) {
                        transform.add(perm.getId().toString());
                    }
                    if (perm.isFlipCard() && !perm.isFlipped()) {
                        flip.add(perm.getId().toString());
                    }
                }
            }
            return new Facts(transform, flip);
        }
    }

    // ------------------------------------------------------------------ what is offered

    /**
     * Adds {@code manual} to the state (level and whether others are asked), to each seat (what can be done to that
     * player) and to each object the viewer may act on (the keys of its actions). At strict only the state's.
     */
    static void annotate(JsonObject state, String viewer, Level level, Facts facts) {
        JsonObject table = new JsonObject();
        table.addProperty("level", level.wire());
        table.addProperty("ask", level == Level.RELAXED);
        state.add("manual", table);
        if (level == Level.STRICT || viewer == null) {
            return;     // strict: the level only (dice and coins), nothing by hand; spectators act on nothing
        }
        if (!"playing".equals(str(state, "stage"))) {
            return;     // nothing by hand during the opening hands, nor after the end
        }
        for (JsonElement e : state.getAsJsonArray("seats")) {
            JsonObject seat = e.getAsJsonObject();
            boolean mine = viewer.equals(str(seat, "id"));
            boolean out = seat.has("lost") && seat.get("lost").getAsBoolean();
            JsonArray seatKeys = new JsonArray();
            if (!out) {
                seatKeys.add("life");
                seatKeys.add("counters");
                if (mine) {
                    for (String k : new String[]{"draw", "mill", "scry", "surveil", "shuffle", "untapAll", "token"}) {
                        seatKeys.add(k);
                    }
                }
            }
            seat.add("manual", seatKeys);
            for (String zone : new String[]{"hand", "battlefield", "graveyard", "exile", "command"}) {
                if (!seat.has(zone) || !seat.get(zone).isJsonArray()) {
                    continue;
                }
                for (JsonElement o : seat.getAsJsonArray(zone)) {
                    JsonObject obj = o.getAsJsonObject();
                    List<String> keys = out ? List.of() : keysFor(obj, zone, mine, viewer, facts);
                    if (!keys.isEmpty()) {
                        JsonArray a = new JsonArray();
                        keys.forEach(a::add);
                        obj.add("manual", a);
                    }
                }
            }
        }
    }

    /** The manual action keys of one object in one zone, for this viewer. */
    static List<String> keysFor(JsonObject obj, String zone, boolean zoneIsMine, String viewer, Facts facts) {
        List<String> keys = new ArrayList<>();
        String kind = str(obj, "kind");
        if ("ability".equals(kind) || "spell".equals(kind) || "emblem".equals(kind)) {
            return keys;
        }
        boolean faceDown = obj.has("faceDown") && obj.get("faceDown").getAsBoolean();
        boolean hidden = faceDown && str(obj, "name").isEmpty();
        boolean controls = viewer.equals(str(obj, "controller"));
        boolean owns = viewer.equals(str(obj, "owner"));
        String id = str(obj, "id");
        switch (zone) {
            case "hand" -> {
                if (zoneIsMine) {
                    keys.addAll(List.of("toBattlefield", "toBattlefieldFaceDown", "toGraveyard", "toExile",
                            "toLibraryTop", "toLibraryBottom", "reveal"));
                }
            }
            case "battlefield" -> {
                boolean tapped = obj.has("tapped") && obj.get("tapped").getAsBoolean();
                keys.add(tapped ? "untap" : "tap");
                keys.add("counters");
                if (hidden && !controls) {
                    return keys;        // another player's face-down permanent: no more than that
                }
                keys.addAll(List.of("toHand", "toGraveyard", "toExile", "toLibraryTop", "toLibraryBottom", "pt", "control"));
                if (!faceDown) {
                    keys.add("tokenCopy");
                }
                if (controls) {
                    if (faceDown) {
                        keys.add("faceUp");
                    } else if (!obj.has("otherFace")) {
                        keys.add("faceDown");
                    }
                }
                if (!faceDown && facts.transformable().contains(id)) {
                    keys.add("transform");
                }
                if (!faceDown && facts.flippable().contains(id)) {
                    keys.add("flip");
                }
            }
            case "graveyard" -> keys.addAll(List.of("toHand", "toBattlefield", "toExile", "toLibraryTop", "toLibraryBottom", "tokenCopy"));
            case "exile" -> {
                if (hidden && !owns) {
                    return keys;
                }
                keys.addAll(List.of("toHand", "toGraveyard", "toBattlefield", "toLibraryTop", "toLibraryBottom", "counters"));
                if (!faceDown) {
                    keys.add("tokenCopy");
                }
            }
            case "command" -> {
                if (owns && "card".equals(kind)) {
                    keys.addAll(List.of("toHand", "toBattlefield"));
                }
            }
            default -> { }
        }
        int enter = keys.indexOf("toBattlefield");
        if (enter >= 0 && !faceDown && hasBackToEnter(obj)) {
            keys.add(enter + 1, "toBattlefieldBack");
        }
        return keys;
    }

    /**
     * Whether a card has another face that could be put onto the battlefield: an instant or sorcery half (an Adventure,
     * a modal card's spell back) cannot. The engine extension checks the rest.
     */
    private static boolean hasBackToEnter(JsonObject obj) {
        if (!obj.has("otherFace") || !obj.get("otherFace").isJsonObject()) {
            return false;
        }
        String type = str(obj.getAsJsonObject("otherFace"), "typeLine");
        return !type.contains("Instant") && !type.contains("Sorcery");
    }

    // ------------------------------------------------------------------ what is asked for

    /** A request the table may not make, with the reason the player reads. */
    static final class Refusal extends Exception {
        Refusal(String message) {
            super(message);
        }
    }

    /**
     * A checked request. {@code engineKind} and {@code engineArgs} go to the engine (null kind: the bridge does it
     * itself, dice and coins); {@code ask} are the seats that must agree first (empty unless relaxed); {@code text}
     * says what it does ("move Sol Ring from the battlefield to its owner's graveyard"); {@code source} is the object
     * acted on, for the approval prompt.
     */
    record Plan(String kind, String engineKind, Map<String, String> engineArgs, Set<String> ask, String text, String source) {
    }

    private record Found(JsonObject obj, String zone, JsonObject seat) {
    }

    /**
     * Checks a table's manual action against the state the actor last saw (with its {@code manual} lists) and turns it
     * into a plan. {@code engineId} turns a protocol id (object or seat) into the engine's id.
     */
    static Plan plan(JsonObject action, JsonObject state, String actor, Level level, Function<String, UUID> engineId) throws Refusal {
        String kind = str(action, "kind");
        // Dice and coins change nothing in the game: they are on at every level.
        if (kind.equals("roll") || kind.equals("coin")) {
            int count = integer(action, "count", 1);
            if (count < 1 || count > MAX_DICE) {
                throw new Refusal("Roll 1 to " + MAX_DICE + " at once.");
            }
            int sides = kind.equals("coin") ? 2 : integer(action, "sides", 6);
            if (sides < 2 || sides > 1000) {
                throw new Refusal("A die has 2 to 1000 sides.");
            }
            return new Plan(kind, null, Map.of("count", String.valueOf(count), "sides", String.valueOf(sides)), Set.of(),
                    kind.equals("coin") ? "flip a coin" : "roll a d" + sides, null);
        }
        if (level == Level.STRICT) {
            throw new Refusal("This table plays by the rules only: manual actions are off.");
        }
        if (state == null || !"playing".equals(str(state, "stage"))) {
            throw new Refusal("Manual actions start once the opening hands are kept.");
        }
        JsonObject me = seat(state, actor);
        if (me == null || bool(me, "lost")) {
            throw new Refusal("You are not in the game.");
        }
        Map<String, String> args = new LinkedHashMap<>();
        Set<String> ask = new LinkedHashSet<>();
        String text;
        String source = null;
        switch (kind) {
            case "move" -> {
                Found f = object(state, action, "object");
                String to = str(action, "to");
                boolean faceDown = bool(action, "faceDown");
                boolean back = bool(action, "back");
                if (back && (!to.equals("battlefield") || faceDown)) {
                    throw new Refusal("Only a card put onto the battlefield face up can enter as its back.");
                }
                String key = switch (to) {
                    case "hand" -> "toHand";
                    case "graveyard" -> "toGraveyard";
                    case "exile" -> "toExile";
                    case "libraryTop" -> "toLibraryTop";
                    case "libraryBottom" -> "toLibraryBottom";
                    case "battlefield" -> back ? "toBattlefieldBack" : faceDown ? "toBattlefieldFaceDown" : "toBattlefield";
                    default -> throw new Refusal("Move it to hand, graveyard, exile, libraryTop, libraryBottom or battlefield.");
                };
                need(f, key);
                args.put("object", engine(engineId, str(f.obj, "id")));
                args.put("to", to);
                if (to.equals("battlefield")) {
                    args.put("tapped", String.valueOf(bool(action, "tapped")));
                    args.put("faceDown", String.valueOf(faceDown));
                    if (back) {
                        args.put("back", "true");
                    }
                }
                touches(f, actor, ask);
                source = str(f.obj, "id");
                text = "move " + name(f) + " from " + zoneWords(f.zone, f, actor) + " to " + destination(to, faceDown, bool(action, "tapped"))
                        + (back ? " as " + str(f.obj.getAsJsonObject("otherFace"), "name") : "");
            }
            case "tap" -> {
                Found f = object(state, action, "object");
                boolean tapped = bool(action, "tapped");
                need(f, tapped ? "tap" : "untap");
                args.put("object", engine(engineId, str(f.obj, "id")));
                args.put("tapped", String.valueOf(tapped));
                touches(f, actor, ask);
                source = str(f.obj, "id");
                text = (tapped ? "tap " : "untap ") + name(f);
            }
            case "counters" -> {
                String counter = counterName(str(action, "counter"));
                int delta = integer(action, "delta", 0);
                if (delta == 0 || Math.abs(delta) > MAX_DELTA) {
                    throw new Refusal("Add or remove 1 to " + MAX_DELTA + " counters.");
                }
                args.put("counter", counter);
                args.put("delta", String.valueOf(delta));
                String what = Math.abs(delta) + " " + counter + (Math.abs(delta) == 1 ? " counter" : " counters");
                if (action.has("seat") && !action.get("seat").isJsonNull()) {
                    JsonObject target = seatNeeding(state, str(action, "seat"), "counters");
                    args.put("player", engine(engineId, str(target, "id")));
                    if (!actor.equals(str(target, "id"))) {
                        ask.add(str(target, "id"));
                    }
                    text = (delta > 0 ? "give " : "remove ") + what + (delta > 0 ? " to " : " from ") + seatName(target, actor);
                } else {
                    Found f = object(state, action, "object");
                    need(f, "counters");
                    args.put("object", engine(engineId, str(f.obj, "id")));
                    touches(f, actor, ask);
                    source = str(f.obj, "id");
                    text = (delta > 0 ? "put " : "remove ") + what + (delta > 0 ? " on " : " from ") + name(f);
                }
            }
            case "life" -> {
                JsonObject target = seatNeeding(state, str(action, "seat"), "life");
                int delta = integer(action, "delta", 0);
                if (delta == 0 || Math.abs(delta) > 999) {
                    throw new Refusal("Change life by 1 to 999.");
                }
                args.put("player", engine(engineId, str(target, "id")));
                args.put("delta", String.valueOf(delta));
                if (!actor.equals(str(target, "id"))) {
                    ask.add(str(target, "id"));
                }
                text = (delta > 0 ? "add " + delta + " to " : "take " + (-delta) + " from ") + possessive(target, actor) + " life";
            }
            case "pt" -> {
                Found f = object(state, action, "object");
                need(f, "pt");
                String mode = str(action, "mode").isEmpty() ? "set" : str(action, "mode");
                args.put("object", engine(engineId, str(f.obj, "id")));
                args.put("mode", mode);
                switch (mode) {
                    case "set" -> {
                        int p = integer(action, "power", -1);
                        int t = integer(action, "toughness", -1);
                        if (p < 0 || p > MAX_DELTA || t < 0 || t > MAX_DELTA) {
                            throw new Refusal("Set power and toughness from 0 to " + MAX_DELTA + ".");
                        }
                        args.put("power", String.valueOf(p));
                        args.put("toughness", String.valueOf(t));
                        text = "set the base power and toughness of " + name(f) + " to " + p + "/" + t;
                    }
                    case "add" -> {
                        int p = integer(action, "power", 0);
                        int t = integer(action, "toughness", 0);
                        if ((p == 0 && t == 0) || Math.abs(p) > MAX_DELTA || Math.abs(t) > MAX_DELTA) {
                            throw new Refusal("Change power or toughness by 1 to " + MAX_DELTA + ".");
                        }
                        args.put("power", String.valueOf(p));
                        args.put("toughness", String.valueOf(t));
                        text = "give " + name(f) + " " + signed(p) + "/" + signed(t);
                    }
                    case "reset" -> text = "reset the power and toughness of " + name(f);
                    default -> throw new Refusal("Power and toughness: set, add or reset.");
                }
                touches(f, actor, ask);
                source = str(f.obj, "id");
            }
            case "control" -> {
                Found f = object(state, action, "object");
                need(f, "control");
                JsonObject to = seat(state, str(action, "to"));
                if (to == null || bool(to, "lost")) {
                    throw new Refusal("Give it to a player who is in the game.");
                }
                if (str(to, "id").equals(str(f.obj, "controller"))) {
                    throw new Refusal(str(to, "name") + " controls it already.");
                }
                args.put("object", engine(engineId, str(f.obj, "id")));
                args.put("to", engine(engineId, str(to, "id")));
                touches(f, actor, ask);
                if (!actor.equals(str(to, "id"))) {
                    ask.add(str(to, "id"));
                }
                source = str(f.obj, "id");
                text = "give control of " + name(f) + " to " + seatName(to, actor);
            }
            case "token" -> {
                int count = integer(action, "count", 1);
                if (count < 1 || count > MAX_COUNT) {
                    throw new Refusal("Create 1 to " + MAX_COUNT + " tokens at once.");
                }
                args.put("count", String.valueOf(count));
                args.put("tapped", String.valueOf(bool(action, "tapped")));
                if (action.has("copyOf") && !action.get("copyOf").isJsonNull()) {
                    Found f = object(state, action, "copyOf");
                    need(f, "tokenCopy");
                    args.put("copyOf", engine(engineId, str(f.obj, "id")));
                    source = str(f.obj, "id");
                    text = "create " + (count == 1 ? "a token copy" : count + " token copies") + " of " + name(f);
                } else {
                    needSeat(me, "token");
                    String name = str(action, "name").trim();
                    if (name.isEmpty() || name.length() > 40 || !name.matches("[\\p{L}\\p{N} ,.'\\-/+]+")) {
                        throw new Refusal("Name the token (up to 40 letters).");
                    }
                    args.put("name", name);
                    for (String k : new String[]{"power", "toughness"}) {
                        if (action.has(k) && !action.get(k).isJsonNull()) {
                            int v = integer(action, k, -1);
                            if (v < 0 || v > MAX_DELTA) {
                                throw new Refusal("Power and toughness go from 0 to " + MAX_DELTA + ".");
                            }
                            args.put(k, String.valueOf(v));
                        }
                    }
                    if (args.containsKey("power") != args.containsKey("toughness")) {
                        throw new Refusal("Give both power and toughness, or neither.");
                    }
                    String colors = str(action, "colors").toUpperCase(Locale.ROOT);
                    if (!colors.matches("[WUBRGC]*")) {
                        throw new Refusal("Colours are W, U, B, R and G.");
                    }
                    if (!colors.isEmpty()) {
                        args.put("colors", colors);
                    }
                    String types = str(action, "types").trim();
                    if (types.length() > 60 || !types.matches("[\\p{L} \\-\u2014']*")) {
                        throw new Refusal("Types are words, such as \"Artifact Creature - Golem\".");
                    }
                    if (!types.isEmpty()) {
                        args.put("types", types);
                    }
                    text = "create " + (count == 1 ? "a " : count + " ") + name + (count == 1 ? " token" : " tokens");
                }
            }
            case "face" -> {
                Found f = object(state, action, "object");
                boolean down = bool(action, "down");
                need(f, down ? "faceDown" : "faceUp");
                args.put("object", engine(engineId, str(f.obj, "id")));
                args.put("down", String.valueOf(down));
                source = str(f.obj, "id");
                text = "turn " + name(f) + (down ? " face down" : " face up");
            }
            case "transform", "flip" -> {
                Found f = object(state, action, "object");
                need(f, kind);
                args.put("object", engine(engineId, str(f.obj, "id")));
                touches(f, actor, ask);
                source = str(f.obj, "id");
                text = kind + " " + name(f);
            }
            case "reveal" -> {
                Found f = object(state, action, "object");
                need(f, "reveal");
                args.put("object", engine(engineId, str(f.obj, "id")));
                text = "reveal a card from their hand";
            }
            case "draw", "mill", "scry", "surveil" -> {
                needSeat(me, kind);
                int count = integer(action, "count", 1);
                if (count < 1 || count > MAX_COUNT) {
                    throw new Refusal("Choose a number from 1 to " + MAX_COUNT + ".");
                }
                args.put("count", String.valueOf(count));
                text = kind + " " + count;
            }
            case "shuffle", "untapAll" -> {
                needSeat(me, kind);
                text = kind.equals("shuffle") ? "shuffle their library" : "untap everything they control";
            }
            default -> throw new Refusal("Unknown manual action: " + kind);
        }
        ask.remove(actor);
        if (level != Level.RELAXED) {
            ask.clear();
        }
        return new Plan(kind, kind, args, ask, text, source);
    }

    // ------------------------------------------------------------------ helpers

    private static Found object(JsonObject state, JsonObject action, String field) throws Refusal {
        String id = str(action, field);
        if (id.isEmpty()) {
            throw new Refusal("Choose a card.");
        }
        for (JsonElement e : state.getAsJsonArray("seats")) {
            JsonObject seat = e.getAsJsonObject();
            for (String zone : new String[]{"hand", "battlefield", "graveyard", "exile", "command"}) {
                if (!seat.has(zone) || !seat.get(zone).isJsonArray()) {
                    continue;
                }
                for (JsonElement o : seat.getAsJsonArray(zone)) {
                    if (id.equals(str(o.getAsJsonObject(), "id"))) {
                        return new Found(o.getAsJsonObject(), zone, seat);
                    }
                }
            }
        }
        throw new Refusal("That card cannot be used by hand (it is not in a zone you can see, or it moved).");
    }

    private static void need(Found f, String key) throws Refusal {
        if (!has(f.obj, key)) {
            throw new Refusal("That cannot be done to " + name(f) + " here.");
        }
    }

    private static void needSeat(JsonObject seat, String key) throws Refusal {
        if (!has(seat, key)) {
            throw new Refusal("That cannot be done now.");
        }
    }

    private static boolean has(JsonObject o, String key) {
        if (!o.has("manual") || !o.get("manual").isJsonArray()) {
            return false;
        }
        for (JsonElement e : o.getAsJsonArray("manual")) {
            if (key.equals(e.getAsString())) {
                return true;
            }
        }
        return false;
    }

    private static JsonObject seatNeeding(JsonObject state, String seatId, String key) throws Refusal {
        JsonObject seat = seat(state, seatId);
        if (seat == null) {
            throw new Refusal("Choose a player.");
        }
        needSeat(seat, key);
        return seat;
    }

    static JsonObject seat(JsonObject state, String seatId) {
        if (state == null || seatId == null) {
            return null;
        }
        for (JsonElement e : state.getAsJsonArray("seats")) {
            if (seatId.equals(str(e.getAsJsonObject(), "id"))) {
                return e.getAsJsonObject();
            }
        }
        return null;
    }

    /** The seats whose things an action on this object touches: its owner and its controller. */
    private static void touches(Found f, String actor, Set<String> ask) {
        for (String k : new String[]{"owner", "controller"}) {
            String seat = str(f.obj, k);
            if (!seat.isEmpty() && !seat.equals(actor)) {
                ask.add(seat);
            }
        }
    }

    private static String engine(Function<String, UUID> engineId, String protocolId) throws Refusal {
        UUID id = engineId.apply(protocolId);
        if (id == null) {
            throw new Refusal("The engine does not know that.");
        }
        return id.toString();
    }

    static String counterName(String raw) throws Refusal {
        String name = raw == null ? "" : raw.trim();
        if (name.isEmpty() || name.length() > 24 || !name.matches("[A-Za-z0-9+/\\- ']+")) {
            throw new Refusal("Give the counter a short name (letters, numbers, + and -).");
        }
        return name;
    }

    private static String name(Found f) {
        String n = str(f.obj, "name");
        if (n.isEmpty()) {
            return f.zone.equals("battlefield") ? "a face-down permanent" : "a face-down card";
        }
        return n;
    }

    private static String zoneWords(String zone, Found f, String actor) {
        String whose = str(f.seat, "name") + "'s ";
        return switch (zone) {
            case "battlefield" -> "the battlefield";
            case "command" -> "the command zone";
            case "exile" -> "exile";
            default -> whose + zone;
        };
    }

    private static String destination(String to, boolean faceDown, boolean tapped) {
        return switch (to) {
            case "libraryTop" -> "the top of its owner's library";
            case "libraryBottom" -> "the bottom of its owner's library";
            case "battlefield" -> "the battlefield" + (faceDown ? " face down" : "") + (tapped ? " tapped" : "");
            case "hand" -> "its owner's hand";
            case "graveyard" -> "its owner's graveyard";
            default -> to;
        };
    }

    /** Texts name every player (the same text is shown to the player asked), never "you". */
    private static String seatName(JsonObject seat, String actor) {
        return str(seat, "name");
    }

    private static String possessive(JsonObject seat, String actor) {
        return str(seat, "name") + "'s";
    }

    private static String signed(int n) {
        return n >= 0 ? "+" + n : String.valueOf(n);
    }

    static String str(JsonObject o, String key) {
        return o != null && o.has(key) && o.get(key).isJsonPrimitive() ? o.get(key).getAsString() : "";
    }

    static boolean bool(JsonObject o, String key) {
        return o != null && o.has(key) && o.get(key).isJsonPrimitive() && o.get(key).getAsBoolean();
    }

    static int integer(JsonObject o, String key, int fallback) {
        if (o == null || !o.has(key) || !o.get(key).isJsonPrimitive()) {
            return fallback;
        }
        try {
            return o.get(key).getAsInt();
        } catch (RuntimeException e) {
            return fallback;
        }
    }
}

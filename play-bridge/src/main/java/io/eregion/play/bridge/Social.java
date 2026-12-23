package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;

/**
 * The social side of a room (docs/play/protocol.md, "Social channel"): table chat, spectators and the rematch vote.
 * The engine never sees any of it. Everything here runs on the room's own thread, like the room itself; the one slow
 * call (asking the site for the rematch's lobby) runs elsewhere and posts its answer back through {@link Host#post}.
 *
 * Spectators see public information only: a seat's state with every hand taken out, every face-down card made blank,
 * and nothing marked as playable. They never get prompts. What they say reaches the other spectators, and a player
 * only when that player asked to hear spectators.
 */
final class Social {

    /** What the room lends this class. */
    interface Host {
        /** The room's code, for the bridge's own log. */
        String code();

        /** Sends to the browser at that seat, if one is attached. */
        void toSeat(String seatId, String json);

        /** The seats of the game, in seat order. */
        List<String> seatIds();

        String seatName(String seatId);

        /** The game is over and its winners are known. */
        boolean over();

        /** The "over" message, once the game is over; else null. */
        String overJson();

        /** The log lines kept for browsers that attach late, oldest first, as sent. */
        List<String> logs();

        /** Asks the site for a new lobby with the same seats and decks; returns its code. Called off the room's thread. */
        String rematchLobby() throws Exception;

        /** Runs a task on the room's thread. */
        void post(Runnable task);
    }

    static final int CHAT_MAX_CHARS = 280;
    static final int CHAT_KEEP = 80;
    static final int CHAT_BURST = 5;
    static final long CHAT_BURST_MS = 10_000;
    static final long CHAT_GAP_MS = 300;
    static final int SPECTATORS_MAX = 24;
    static final int NAME_MAX = 40;
    /** A state from another seat is taken for spectators only when the usual seat has been quiet this long. */
    static final long SOURCE_QUIET_MS = 1_500;

    /** Message types a seat may send that this class answers. */
    static boolean handles(String t) {
        return t.equals("chat") || t.equals("listen") || t.equals("rematch");
    }

    private record Line(String json, boolean fromSpectator) {
    }

    /** A browser watching, as the room's Client. */
    private static final class Watcher {
        final Room.Client client;
        final String name;
        final String userId;
        final Cooldown resync = new Cooldown(Cooldown.RESYNC_MS);

        Watcher(Room.Client client, String name, String userId) {
            this.client = client;
            this.name = name;
            this.userId = userId;
        }
    }

    private final Host host;
    private final Clock clock;
    private final Map<Room.Client, Watcher> watchers = new LinkedHashMap<>();
    private final Deque<Line> chat = new ArrayDeque<>();
    private final Map<Object, Deque<Long>> sent = new HashMap<>();
    /** Seats that asked to hear what spectators say. */
    private final Set<String> listening = new HashSet<>();
    private long chatId;

    private String stateSource;
    private long stateSourceAt;
    private String publicState;
    private long publicSeq;
    /** Spectators' names for face-down cards (see FaceAlias): one set for all of them, nobody among them may look. */
    private final FaceAlias alias = new FaceAlias();
    private boolean aliasing = true;

    private final Set<String> votes = new LinkedHashSet<>();
    private String rematchStatus = "idle";
    private String rematchRoom;
    private String rematchMessage;

    interface Clock {
        long now();
    }

    Social(Host host) {
        this(host, System::currentTimeMillis);
    }

    Social(Host host, Clock clock) {
        this.host = host;
        this.clock = clock;
    }

    // ------------------------------------------------------------------ hooks the room calls

    /** A browser took its seat (or took it again): what it missed of the talk, who watches, where the rematch is. */
    void attached(String seatId) {
        for (Line line : chat) {
            if (!line.fromSpectator() || listening.contains(seatId)) {
                host.toSeat(seatId, line.json());
            }
        }
        host.toSeat(seatId, spectatorsJson());
        if (!rematchStatus.equals("idle")) {
            host.toSeat(seatId, rematchJson());
        }
    }

    /** BRIDGE_FACE_ALIAS=off: face-down cards keep the engine's ids for spectators too. */
    void aliasing(boolean on) {
        aliasing = on;
    }

    /** A message everyone at the table gets: spectators get it too. */
    void broadcast(String json) {
        String shown = aliasing ? alias.out(json) : json;
        for (Watcher w : watchers.values()) {
            w.client.send(shown);
        }
    }

    /** A seat was sent a state: spectators get the public part of it. */
    void stateSent(String seatId, String stateJson) {
        long now = clock.now();
        if (stateSource != null && !stateSource.equals(seatId) && now - stateSourceAt < SOURCE_QUIET_MS) {
            return;
        }
        stateSource = seatId;
        stateSourceAt = now;
        String shown;
        try {
            JsonObject made = publicState(JsonParser.parseString(stateJson).getAsJsonObject());
            shown = made.toString();
            if (aliasing) {
                alias.update(FaceAlias.hiddenIds(made));
                shown = alias.out(shown);
            }
        } catch (RuntimeException e) {
            return;
        }
        if (shown.equals(publicState)) {
            return;
        }
        boolean first = publicState == null;
        publicState = shown;
        publicSeq++;
        String message = stateMessage();
        for (Watcher w : watchers.values()) {
            w.client.send(message);
            if (first) {
                w.client.send("{\"t\":\"prompt\",\"prompt\":null}");
            }
        }
    }

    /** A seat sent chat, listen or rematch. */
    void fromSeat(String seatId, JsonObject m) {
        String t = string(m, "t");
        switch (t) {
            case "chat" -> {
                String text = cleanText(string(m, "text"));
                String refused = refusal(seatId, text);
                if (refused != null) {
                    host.toSeat(seatId, refusedJson(refused, seatId));
                    return;
                }
                String json = chatJson(seatId, host.seatName(seatId), text, false);
                keep(json, false);
                for (String id : host.seatIds()) {
                    host.toSeat(id, json);
                }
                broadcast(json);
            }
            case "listen" -> {
                if (m.has("spectators") && m.get("spectators").isJsonPrimitive() && m.get("spectators").getAsBoolean()) {
                    listening.add(seatId);
                } else {
                    listening.remove(seatId);
                }
            }
            case "rematch" -> vote(seatId, !m.has("on") || !m.get("on").isJsonPrimitive() || m.get("on").getAsBoolean());
            default -> {
            }
        }
    }

    /**
     * A browser opened as a spectator. Sent at once: hello (you: null), the public state and an empty prompt when there
     * is a state, the log, the talk spectators may read, who watches, the result and the rematch.
     */
    void watch(Room.Client client, String name, String userId) {
        if (watchers.size() >= SPECTATORS_MAX) {
            client.send(error("too_many_spectators", "This game has as many spectators as it can take."));
            client.close(4429, "too many spectators");
            return;
        }
        Watcher w = new Watcher(client, cleanName(name), userId);
        watchers.put(client, w);
        client.send("{\"t\":\"hello\",\"protocol\":1,\"you\":null}");
        if (publicState != null) {
            client.send(stateMessage());
            client.send("{\"t\":\"prompt\",\"prompt\":null}");
        }
        host.logs().forEach(client::send);
        for (Line line : chat) {
            client.send(line.json());
        }
        String over = host.overJson();
        if (over != null) {
            client.send(over);
        }
        if (!rematchStatus.equals("idle")) {
            client.send(rematchJson());
        }
        spectatorsChanged();
    }

    boolean watching(Room.Client client) {
        return watchers.containsKey(client);
    }

    /** A spectator's browser went away. */
    void unwatch(Room.Client client) {
        if (watchers.remove(client) != null) {
            sent.remove(client);
            spectatorsChanged();
        }
    }

    /** What a spectator sent: chat and resync are heard, anything else is dropped. */
    void fromSpectator(Room.Client client, String raw) {
        Watcher w = watchers.get(client);
        if (w == null) {
            return;
        }
        JsonObject m;
        try {
            m = JsonParser.parseString(raw).getAsJsonObject();
        } catch (RuntimeException e) {
            return;
        }
        String t = string(m, "t");
        if (t.equals("beat")) {
            client.send("{\"t\":\"beat\"}");
            return;
        }
        if (t.equals("resync")) {
            if (publicState != null && w.resync.allow(clock.now())) {
                client.send(stateMessage());
                client.send("{\"t\":\"prompt\",\"prompt\":null}");
            }
            return;
        }
        if (!t.equals("chat")) {
            return;
        }
        String text = cleanText(string(m, "text"));
        String refused = refusal(client, text);
        if (refused != null) {
            client.send(refusedJson(refused, client));
            return;
        }
        String json = chatJson(null, w.name, text, true);
        keep(json, true);
        broadcast(json);
        for (String id : host.seatIds()) {
            if (listening.contains(id)) {
                host.toSeat(id, json);
            }
        }
    }

    /** The room is going away: every spectator is told and closed. */
    void closeAll(int closeCode, String reason) {
        for (Watcher w : new ArrayList<>(watchers.values())) {
            w.client.close(closeCode, reason);
        }
        watchers.clear();
    }

    int spectatorCount() {
        return watchers.size();
    }

    // ------------------------------------------------------------------ rematch

    private void vote(String seatId, boolean on) {
        if (!host.over() || rematchStatus.equals("starting") || rematchStatus.equals("ready")) {
            return;
        }
        boolean changed = on ? votes.add(seatId) : votes.remove(seatId);
        if (!changed) {
            return;
        }
        rematchStatus = votes.isEmpty() ? "idle" : "open";
        rematchMessage = null;
        if (votes.containsAll(host.seatIds())) {
            rematchStatus = "starting";
            sendRematch();
            CompletableFuture.supplyAsync(() -> {
                try {
                    return host.rematchLobby();
                } catch (Exception e) {
                    throw new IllegalStateException(e.getMessage() == null ? e.toString() : e.getMessage(), e);
                }
            }).whenComplete((room, ex) -> host.post(() -> rematchMade(room, ex)));
            return;
        }
        sendRematch();
    }

    void rematchMade(String room, Throwable ex) {
        if (ex != null || room == null || room.isBlank()) {
            Throwable cause = ex instanceof java.util.concurrent.CompletionException && ex.getCause() != null ? ex.getCause() : ex;
            System.err.println("[room " + host.code() + "] rematch failed: " + (cause == null ? "no code" : cause.getMessage()));
            rematchStatus = "failed";
            rematchMessage = "The rematch could not be set up. Try again in a moment.";
            votes.clear();
        } else {
            System.out.println("[room " + host.code() + "] rematch: lobby " + room);
            rematchStatus = "ready";
            rematchRoom = room;
        }
        sendRematch();
    }

    private void sendRematch() {
        String json = rematchJson();
        for (String id : host.seatIds()) {
            host.toSeat(id, json);
        }
        broadcast(json);
    }

    private String rematchJson() {
        JsonObject o = new JsonObject();
        o.addProperty("t", "rematch");
        o.addProperty("status", rematchStatus);
        JsonArray v = new JsonArray();
        votes.forEach(v::add);
        o.add("votes", v);
        JsonArray n = new JsonArray();
        host.seatIds().forEach(n::add);
        o.add("needed", n);
        if (rematchRoom != null) {
            o.addProperty("room", rematchRoom);
        }
        if (rematchMessage != null) {
            o.addProperty("message", rematchMessage);
        }
        return o.toString();
    }

    // ------------------------------------------------------------------ chat

    /** Null when the line may be said; else why not. */
    private String refusal(Object sender, String text) {
        if (text.isEmpty()) {
            return "empty";
        }
        if (text.codePointCount(0, text.length()) > CHAT_MAX_CHARS) {
            return "long";
        }
        long now = clock.now();
        Deque<Long> times = sent.computeIfAbsent(sender, k -> new ArrayDeque<>());
        while (!times.isEmpty() && now - times.peekFirst() >= CHAT_BURST_MS) {
            times.removeFirst();
        }
        if (times.size() >= CHAT_BURST || (!times.isEmpty() && now - times.peekLast() < CHAT_GAP_MS)) {
            return "slow";
        }
        times.addLast(now);
        return null;
    }

    private String refusedJson(String reason, Object sender) {
        JsonObject o = new JsonObject();
        o.addProperty("t", "chatRefused");
        o.addProperty("reason", reason);
        if (reason.equals("slow")) {
            Deque<Long> times = sent.get(sender);
            long now = clock.now();
            long wait = CHAT_GAP_MS;
            if (times != null && times.size() >= CHAT_BURST) {
                wait = Math.max(wait, times.peekFirst() + CHAT_BURST_MS - now);
            }
            o.addProperty("waitMs", Math.max(0, wait));
        }
        return o.toString();
    }

    private String chatJson(String seatId, String name, String text, boolean spectator) {
        JsonObject o = new JsonObject();
        o.addProperty("t", "chat");
        o.addProperty("id", ++chatId);
        if (seatId == null) {
            o.add("from", JsonNull.INSTANCE);
        } else {
            o.addProperty("from", seatId);
        }
        o.addProperty("name", name);
        o.addProperty("text", text);
        o.addProperty("at", clock.now());
        if (spectator) {
            o.addProperty("spectator", true);
        }
        return o.toString();
    }

    private void keep(String json, boolean fromSpectator) {
        chat.addLast(new Line(json, fromSpectator));
        while (chat.size() > CHAT_KEEP) {
            chat.removeFirst();
        }
    }

    private void spectatorsChanged() {
        String json = spectatorsJson();
        for (String id : host.seatIds()) {
            host.toSeat(id, json);
        }
        broadcast(json);
    }

    private String spectatorsJson() {
        JsonObject o = new JsonObject();
        o.addProperty("t", "spectators");
        JsonArray names = new JsonArray();
        watchers.values().forEach(w -> names.add(w.name));
        o.add("names", names);
        return o.toString();
    }

    private String stateMessage() {
        return "{\"t\":\"state\",\"seq\":" + publicSeq + ",\"state\":" + publicState + "}";
    }

    // ------------------------------------------------------------------ pure helpers

    /**
     * One line of plain text: control and format characters (zero-width, direction overrides) removed, every run of
     * white space one space, trimmed. Never HTML: the table shows it as text.
     */
    static String cleanText(String raw) {
        if (raw == null) {
            return "";
        }
        StringBuilder b = new StringBuilder(Math.min(raw.length(), 2048));
        boolean space = false;
        int[] points = raw.codePoints().limit(4096).toArray();
        for (int cp : points) {
            if (Character.isWhitespace(cp) || Character.isSpaceChar(cp)) {
                space = b.length() > 0;
                continue;
            }
            int type = Character.getType(cp);
            if (type == Character.CONTROL || type == Character.FORMAT || type == Character.PRIVATE_USE
                    || type == Character.SURROGATE || type == Character.UNASSIGNED) {
                continue;
            }
            if (space) {
                b.append(' ');
                space = false;
            }
            b.appendCodePoint(cp);
        }
        return b.toString();
    }

    static String cleanName(String raw) {
        String name = cleanText(raw);
        if (name.isEmpty()) {
            return "Spectator";
        }
        return name.codePointCount(0, name.length()) > NAME_MAX ? name.substring(0, name.offsetByCodePoints(0, NAME_MAX)) : name;
    }

    /**
     * A seat's state made public: no hand, face-down cards blank (as they reach any other player), nothing playable.
     * The library was never in a state, only its count.
     */
    static JsonObject publicState(JsonObject state) {
        JsonObject out = state.deepCopy();
        JsonElement seats = out.get("seats");
        if (seats != null && seats.isJsonArray()) {
            for (JsonElement e : seats.getAsJsonArray()) {
                if (!e.isJsonObject()) {
                    continue;
                }
                JsonObject seat = e.getAsJsonObject();
                seat.add("hand", JsonNull.INSTANCE);
                for (String zone : new String[] {"battlefield", "graveyard", "exile", "command"}) {
                    hide(seat.get(zone));
                }
            }
        }
        hide(out.get("stack"));
        hideSources(out);
        return out;
    }

    /**
     * An ability on the stack whose source is a face-down card shows nothing of that card: the state may be the one
     * made for the card's controller, who is shown its picture.
     */
    private static void hideSources(JsonObject state) {
        JsonElement stack = state.get("stack");
        if (stack == null || !stack.isJsonArray()) {
            return;
        }
        Set<String> faceDown = new HashSet<>();
        JsonElement seats = state.get("seats");
        if (seats != null && seats.isJsonArray()) {
            for (JsonElement seat : seats.getAsJsonArray()) {
                if (!seat.isJsonObject()) {
                    continue;
                }
                for (String zone : new String[] {"battlefield", "graveyard", "exile", "command"}) {
                    faceDownIds(seat.getAsJsonObject().get(zone), faceDown);
                }
            }
        }
        faceDownIds(stack, faceDown);
        for (JsonElement e : stack.getAsJsonArray()) {
            if (!e.isJsonObject()) {
                continue;
            }
            JsonObject o = e.getAsJsonObject();
            JsonElement source = o.get("source");
            if (source != null && source.isJsonPrimitive() && faceDown.contains(source.getAsString())) {
                o.add("image", JsonNull.INSTANCE);
                o.addProperty("name", "Ability");
            }
        }
    }

    private static void faceDownIds(JsonElement objects, Set<String> out) {
        if (objects == null || !objects.isJsonArray()) {
            return;
        }
        for (JsonElement e : objects.getAsJsonArray()) {
            if (e.isJsonObject() && e.getAsJsonObject().has("id") && e.getAsJsonObject().has("faceDown")
                    && e.getAsJsonObject().get("faceDown").isJsonPrimitive() && e.getAsJsonObject().get("faceDown").getAsBoolean()) {
                out.add(e.getAsJsonObject().get("id").getAsString());
            }
        }
    }

    private static void hide(JsonElement objects) {
        if (objects == null || !objects.isJsonArray()) {
            return;
        }
        for (JsonElement e : objects.getAsJsonArray()) {
            if (!e.isJsonObject()) {
                continue;
            }
            JsonObject o = e.getAsJsonObject();
            o.addProperty("canAct", false);
            o.remove("actions");
            if (o.has("faceDown") && o.get("faceDown").isJsonPrimitive() && o.get("faceDown").getAsBoolean()) {
                o.addProperty("name", "");
                o.addProperty("typeLine", "");
                o.addProperty("manaCost", "");
                o.addProperty("rulesText", "");
                for (String key : new String[] {"power", "toughness", "basePower", "baseToughness", "loyalty", "image"}) {
                    if (o.has(key)) {
                        o.add(key, JsonNull.INSTANCE);
                    }
                }
                o.remove("otherFace");
            }
        }
    }

    private static String string(JsonObject m, String key) {
        JsonElement e = m.get(key);
        return e != null && e.isJsonPrimitive() ? e.getAsString() : "";
    }

    private static String error(String errorCode, String message) {
        JsonObject e = new JsonObject();
        e.addProperty("t", "error");
        e.addProperty("code", errorCode);
        e.addProperty("message", message);
        return e.toString();
    }
}

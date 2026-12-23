package io.eregion.play.bridge.check;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.eregion.play.bridge.Tickets;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * End-to-end check against a running bridge in dev mode: scripted browsers connect over
 * WebSocket, play several turns (lands, casting, mana payment, attacks, blocks), and the
 * stream is checked against the protocol: per-copy images stay with their object in every
 * view and zone, sleeves and playmats are there, reconnect gives hello/state/prompt, presence
 * is relayed and rate limited, concede ends the game with winners.
 *
 * Usage: IntegrationCheck [ws://localhost:8787] [seats=3] [rounds=4] [ticketSecret]
 */
public final class IntegrationCheck {

    static final long T0 = System.currentTimeMillis();
    static final Map<String, AtomicInteger> PROMPT_KINDS = new ConcurrentHashMap<>();
    static final Map<String, AtomicInteger> ANSWER_KINDS = new ConcurrentHashMap<>();
    static final Map<String, String> SAMPLE_PROMPT = new ConcurrentHashMap<>();
    /** object id -> image url, as first seen by anyone. */
    static final Map<String, String> IMAGE_OF = new ConcurrentHashMap<>();
    /** object id -> "zone@viewer" sightings. */
    static final Map<String, Set<String>> ZONES_OF = new ConcurrentHashMap<>();
    static final Map<String, Set<String>> VIEWERS_OF = new ConcurrentHashMap<>();
    static final Map<String, String> NAME_OF = new ConcurrentHashMap<>();
    static final Map<String, String> OWNER_OF = new ConcurrentHashMap<>();
    static final List<String> FAILURES = java.util.Collections.synchronizedList(new ArrayList<>());
    static final Set<String> NOTES = ConcurrentHashMap.newKeySet();
    static final AtomicInteger STATES = new AtomicInteger();
    static final AtomicInteger LOGS = new AtomicInteger();
    static final AtomicInteger ERRORS = new AtomicInteger();
    static final AtomicInteger PRESENCE = new AtomicInteger();
    static final Map<String, Integer> COMMANDER_DAMAGE = new ConcurrentHashMap<>();
    static volatile int maxTurn;
    static volatile JsonArray winners;
    static volatile String firstLog;

    static synchronized void say(String who, String text) {
        System.out.printf("%7.2fs [%s] %s%n", (System.currentTimeMillis() - T0) / 1000.0, who, text);
    }

    static void fail(String what) {
        if (FAILURES.size() < 40) {
            FAILURES.add(what);
        }
    }

    static String cut(String s, int n) {
        return s.length() <= n ? s : s.substring(0, n) + "...(" + s.length() + " chars)";
    }

    /** One scripted browser. */
    static final class Player implements WebSocket.Listener {
        final String base;
        final String room;
        final int seat;
        final int seats;
        final String name;
        final StringBuilder partial = new StringBuilder();
        final List<String> firstTypes = java.util.Collections.synchronizedList(new ArrayList<>());
        volatile WebSocket ws;
        volatile String you;
        volatile JsonObject state;
        volatile boolean over;
        volatile boolean closed;
        volatile boolean quiet;
        int actTurn = -1;
        final Set<String> tried = new HashSet<>();
        boolean landDone;
        int passes;
        String lastMana;
        int manaRepeats;

        Player(String base, String room, int seat, int seats) {
            this.base = base;
            this.room = room;
            this.seat = seat;
            this.seats = seats;
            this.name = "Tester" + (seat + 1);
        }

        void connect() throws Exception {
            firstTypes.clear();
            closed = false;
            ws = HttpClient.newHttpClient().newWebSocketBuilder()
                    .buildAsync(URI.create(base + "/ws?dev=" + room + ":" + seat + ":" + name + "&seats=" + seats), this)
                    .get(20, TimeUnit.SECONDS);
        }

        /** One send at a time: java.net.http drops a text sent while another is still going out. */
        synchronized void send(JsonObject m) {
            WebSocket w = ws;
            if (w != null && !closed) {
                try {
                    w.sendText(m.toString(), true).get(5, java.util.concurrent.TimeUnit.SECONDS);
                } catch (Exception e) {
                    say(name, "send failed: " + e);
                }
            }
        }

        @Override
        public void onOpen(WebSocket webSocket) {
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            partial.append(data);
            if (last) {
                String text = partial.toString();
                partial.setLength(0);
                try {
                    handle(JsonParser.parseString(text).getAsJsonObject(), text);
                } catch (Throwable t) {
                    fail(name + ": exception on a message: " + t);
                    t.printStackTrace();
                }
            }
            webSocket.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            closed = true;
            return null;
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            closed = true;
        }

        void handle(JsonObject m, String raw) {
            String t = m.get("t").getAsString();
            if (firstTypes.size() < 3 && !t.equals("log")) {
                firstTypes.add(t.equals("prompt") && m.get("prompt").isJsonNull() ? "prompt(null)" : t);
            }
            switch (t) {
                case "hello" -> {
                    you = m.get("you").isJsonNull() ? null : m.get("you").getAsString();
                    if (m.get("protocol").getAsInt() != 1) {
                        fail("hello.protocol is not 1");
                    }
                    say(name, "hello " + raw);
                }
                case "state" -> {
                    STATES.incrementAndGet();
                    state = m.getAsJsonObject("state");
                    checkState(state);
                }
                case "prompt" -> {
                    if (!m.get("prompt").isJsonNull() && !quiet) {
                        prompt(m.getAsJsonObject("prompt"));
                    }
                }
                case "log" -> {
                    if (LOGS.incrementAndGet() == 1) {
                        firstLog = raw;
                    }
                }
                case "error" -> {
                    ERRORS.incrementAndGet();
                    say(name, "error " + raw);
                }
                case "over" -> {
                    over = true;
                    winners = m.getAsJsonArray("winners");
                    say(name, "over " + raw);
                }
                case "presence" -> PRESENCE.incrementAndGet();
                // Protocol messages this check does not look into (qa/protocol-check.mjs checks their shape).
                case "spectators", "flow", "beat", "nudged", "manual", "chat", "chatRefused", "rematch" -> { }
                default -> fail("unknown message type " + t);
            }
        }

        // ---------------------------------------------------------------- checks on every state

        void checkState(JsonObject s) {
            for (String key : new String[]{"stage", "turn", "phase", "step", "activeSeat", "prioritySeat", "seats", "stack", "combat"}) {
                if (!s.has(key)) {
                    fail("state has no " + key);
                }
            }
            String stage = s.get("stage").getAsString();
            if (stage.equals("pregame") && (!s.get("phase").isJsonNull() || s.get("turn").getAsInt() != 0)) {
                fail("pregame state with a phase or turn");
            }
            if (stage.equals("playing")) {
                maxTurn = Math.max(maxTurn, s.get("turn").getAsInt());
            }
            JsonArray seatList = s.getAsJsonArray("seats");
            if (seatList.size() != seats) {
                fail("state has " + seatList.size() + " seats, expected " + seats);
            }
            for (JsonElement e : seatList) {
                JsonObject seatJson = e.getAsJsonObject();
                String id = seatJson.get("id").getAsString();
                for (String key : new String[]{"name", "userId", "connected", "lost", "life", "counters", "commanderDamage",
                        "manaPool", "handCount", "libraryCount", "hand", "battlefield", "graveyard", "exile", "command", "sleeve", "playmat"}) {
                    if (!seatJson.has(key)) {
                        fail("seat has no " + key);
                    }
                }
                if (seatJson.get("sleeve").isJsonNull() || !seatJson.get("sleeve").getAsString().contains("/seat" + id + "/sleeve")) {
                    fail("seat " + id + " sleeve is not its deck's sleeve: " + seatJson.get("sleeve"));
                }
                if (seatJson.get("playmat").isJsonNull() || !seatJson.get("playmat").getAsString().contains("/seat" + id + "/playmat")) {
                    fail("seat " + id + " playmat is not its deck's playmat");
                }
                boolean mine = id.equals(you);
                if (mine == seatJson.get("hand").isJsonNull()) {
                    fail("hand visibility wrong for seat " + id + " seen by " + you);
                }
                if (mine) {
                    objects(seatJson.getAsJsonArray("hand"), "hand");
                }
                objects(seatJson.getAsJsonArray("battlefield"), "battlefield");
                objects(seatJson.getAsJsonArray("graveyard"), "graveyard");
                objects(seatJson.getAsJsonArray("exile"), "exile");
                objects(seatJson.getAsJsonArray("command"), "command");
                for (Map.Entry<String, JsonElement> cd : seatJson.getAsJsonObject("commanderDamage").entrySet()) {
                    COMMANDER_DAMAGE.put(cd.getKey() + " -> " + id, cd.getValue().getAsInt());
                }
            }
            for (JsonElement e : s.getAsJsonArray("stack")) {
                JsonObject o = e.getAsJsonObject();
                if (o.get("kind").getAsString().equals("spell") && o.get("image").isJsonNull()) {
                    NOTES.add("a spell on the stack was sent without image at least once (unmatched at that moment)");
                }
                if (o.get("kind").getAsString().equals("spell") && !o.get("image").isJsonNull()) {
                    NOTES.add("spells on the stack carried images");
                }
            }
        }

        void objects(JsonArray list, String zone) {
            for (JsonElement e : list) {
                JsonObject o = e.getAsJsonObject();
                String id = o.get("id").getAsString();
                String cardName = o.get("name").getAsString();
                String kind = o.get("kind").getAsString();
                if (!kind.equals("card") || cardName.isEmpty()) {
                    continue;
                }
                if (o.get("image").isJsonNull()) {
                    fail("card without image: " + cardName + " in " + zone);
                    continue;
                }
                String url = o.getAsJsonObject("image").get("normal").getAsString();
                String first = IMAGE_OF.putIfAbsent(id, url);
                if (first != null && !first.equals(url)) {
                    fail("image of " + cardName + " " + id + " changed: " + first + " then " + url + " (" + zone + ", seen by " + you + ")");
                }
                String owner = o.get("owner").getAsString();
                if (url.startsWith("/dev-art/") && !url.contains("/seat" + owner + "/")) {
                    fail("custom art of another seat's deck on " + cardName + " owned by " + owner + ": " + url);
                }
                NAME_OF.put(id, cardName);
                OWNER_OF.put(id, owner);
                ZONES_OF.computeIfAbsent(id, k -> ConcurrentHashMap.newKeySet()).add(zone);
                VIEWERS_OF.computeIfAbsent(id, k -> ConcurrentHashMap.newKeySet()).add(String.valueOf(you));
            }
        }

        // ---------------------------------------------------------------- the scripted player

        void prompt(JsonObject p) {
            String kind = p.get("kind").getAsString();
            PROMPT_KINDS.computeIfAbsent(kind, k -> new AtomicInteger()).incrementAndGet();
            SAMPLE_PROMPT.putIfAbsent(kind, p.toString());
            JsonObject answer = new JsonObject();
            JsonObject s = state;
            switch (kind) {
                case "mulligan" -> {
                    answer.addProperty("kind", "mulligan");
                    answer.addProperty("keep", true);
                }
                case "yesNo" -> {
                    answer.addProperty("kind", "yesNo");
                    answer.addProperty("value", false);
                }
                case "pick" -> {
                    answer.addProperty("kind", "pick");
                    JsonArray ids = new JsonArray();
                    int want = Math.max(1, p.get("min").getAsInt());
                    for (JsonElement e : p.getAsJsonArray("objects")) {
                        if (ids.size() < want) {
                            ids.add(e);
                        }
                    }
                    for (JsonElement e : p.getAsJsonArray("seats")) {
                        if (ids.size() < want && !(e.getAsString().equals(you) && p.getAsJsonArray("seats").size() > 1
                                && !p.get("text").getAsString().contains("starting player"))) {
                            ids.add(e);
                        }
                    }
                    answer.add("ids", ids);
                }
                case "order" -> {
                    answer.addProperty("kind", "order");
                    answer.add("ids", p.getAsJsonArray("objects"));
                }
                case "choice" -> {
                    answer.addProperty("kind", "choice");
                    JsonArray keys = new JsonArray();
                    for (JsonElement e : p.getAsJsonArray("options")) {
                        String label = e.getAsJsonObject().get("label").getAsString();
                        if (!label.equalsIgnoreCase("Cancel") && !label.equalsIgnoreCase("Done")) {
                            keys.add(e.getAsJsonObject().get("key").getAsString());
                            break;
                        }
                    }
                    answer.add("keys", keys);
                }
                case "number" -> {
                    answer.addProperty("kind", "number");
                    answer.addProperty("value", p.get("min").getAsInt());
                }
                case "piles" -> {
                    answer.addProperty("kind", "piles");
                    answer.addProperty("pile", 0);
                }
                case "distribute" -> {
                    answer.addProperty("kind", "distribute");
                    JsonObject amounts = new JsonObject();
                    JsonArray among = p.getAsJsonArray("among");
                    for (int i = 0; i < among.size(); i++) {
                        amounts.addProperty(among.get(i).getAsString(), i == 0 ? p.get("total").getAsInt() : 0);
                    }
                    answer.add("amounts", amounts);
                }
                case "mana" -> {
                    JsonArray payable = p.getAsJsonArray("payable");
                    JsonArray pool = p.getAsJsonArray("pool");
                    if (!p.has("cancellable")) {
                        fail("prompt without cancellable");
                    }
                    if (!p.get("cost").getAsString().startsWith("{")) {
                        fail("mana prompt cost not in {..} form: " + p.get("cost") + " from text " + p.get("text"));
                    }
                    String manaKey = p.get("text").getAsString() + pool + payable;
                    manaRepeats = manaKey.equals(lastMana) ? manaRepeats + 1 : 0;
                    lastMana = manaKey;
                    if (manaRepeats >= 3) {
                        NOTES.add("a mana prompt came back unchanged 3 times and was cancelled: " + cut(p.toString(), 300));
                        payable = new JsonArray();
                        pool = new JsonArray();
                    }
                    if (pool.size() > 0) {
                        answer.addProperty("kind", "mana");
                        answer.addProperty("pool", pool.get(0).getAsString());
                    } else if (payable.size() > 0) {
                        answer.addProperty("kind", "mana");
                        answer.addProperty("source", payable.get(0).getAsString());
                    } else {
                        JsonObject cancel = new JsonObject();
                        cancel.addProperty("t", "cancel");
                        cancel.addProperty("id", p.get("id").getAsString());
                        ANSWER_KINDS.computeIfAbsent("cancel (mana)", k -> new AtomicInteger()).incrementAndGet();
                        send(cancel);
                        return;
                    }
                }
                case "attackers" -> {
                    answer.addProperty("kind", "attackers");
                    JsonArray attacks = new JsonArray();
                    JsonArray defenders = p.getAsJsonArray("defenders");
                    String defender = null;
                    for (JsonElement d : defenders) {
                        if (d.getAsString().matches("\\d+")) {
                            defender = d.getAsString();
                            if (!defender.equals(String.valueOf((seat + 1) % seats))) {
                                continue;
                            }
                            break;
                        }
                    }
                    if (defender != null) {
                        for (JsonElement a : p.getAsJsonArray("canAttack")) {
                            JsonObject one = new JsonObject();
                            one.addProperty("attacker", a.getAsString());
                            one.addProperty("defender", defender);
                            attacks.add(one);
                        }
                    }
                    answer.add("attacks", attacks);
                    if (attacks.size() > 1) {
                        NOTES.add("an attackers answer with " + attacks.size() + " attackers at once was taken");
                    }
                }
                case "blockers" -> {
                    answer.addProperty("kind", "blockers");
                    JsonArray blocks = new JsonArray();
                    JsonArray canBlock = p.getAsJsonArray("canBlock");
                    JsonArray attackers = p.getAsJsonArray("attackers");
                    if (canBlock.size() > 0 && attackers.size() > 0) {
                        JsonObject one = new JsonObject();
                        one.addProperty("blocker", canBlock.get(0).getAsString());
                        one.addProperty("attacker", attackers.get(0).getAsString());
                        blocks.add(one);
                    }
                    answer.add("blocks", blocks);
                }
                case "priority" -> priority(p, s, answer);
                default -> {
                    fail("prompt kind not in the protocol: " + kind);
                    return;
                }
            }
            String a = answer.get("kind").getAsString() + (answer.has("until") ? " until " + answer.get("until").getAsString() : "");
            ANSWER_KINDS.computeIfAbsent(a, k -> new AtomicInteger()).incrementAndGet();
            JsonObject m = new JsonObject();
            m.addProperty("t", "answer");
            m.addProperty("id", p.get("id").getAsString());
            m.add("answer", answer);
            send(m);
        }

        void priority(JsonObject p, JsonObject s, JsonObject answer) {
            boolean myTurn = s != null && !s.get("activeSeat").isJsonNull() && s.get("activeSeat").getAsString().equals(you);
            String phase = s == null || s.get("phase").isJsonNull() ? "" : s.get("phase").getAsString();
            int turn = s == null ? 0 : s.get("turn").getAsInt();
            if (turn != actTurn) {
                actTurn = turn;
                tried.clear();
                landDone = false;
            }
            if (myTurn && phase.startsWith("main") && s.getAsJsonArray("stack").size() == 0) {
                JsonObject me = null;
                for (JsonElement e : s.getAsJsonArray("seats")) {
                    if (e.getAsJsonObject().get("id").getAsString().equals(you)) {
                        me = e.getAsJsonObject();
                    }
                }
                List<JsonObject> candidates = new ArrayList<>();
                if (me != null) {
                    me.getAsJsonArray("hand").forEach(e -> candidates.add(e.getAsJsonObject()));
                    me.getAsJsonArray("command").forEach(e -> candidates.add(e.getAsJsonObject()));
                }
                JsonObject pick = null;
                for (JsonObject o : candidates) {
                    boolean land = o.get("typeLine").getAsString().contains("Land");
                    if (o.get("canAct").getAsBoolean() && !tried.contains(o.get("id").getAsString())) {
                        if (land && !landDone) {
                            pick = o;
                            break;
                        }
                        if (!land && pick == null) {
                            pick = o;
                        }
                    }
                }
                if (pick != null && tried.size() < 4) {
                    tried.add(pick.get("id").getAsString());
                    if (pick.get("typeLine").getAsString().contains("Land")) {
                        landDone = true;
                    }
                    if (pick.get("isCommander").getAsBoolean()) {
                        NOTES.add("a commander was cast from the command zone");
                    }
                    answer.addProperty("kind", "act");
                    answer.addProperty("object", pick.get("id").getAsString());
                    return;
                }
            }
            answer.addProperty("kind", "pass");
            passes++;
            // Exercise the long passes now and then, on other players' turns.
            if (!myTurn && s != null) {
                if (s.getAsJsonArray("stack").size() > 0 && passes % 2 == 0) {
                    answer.addProperty("until", "stackEmpty");
                } else if (seat == 1 && passes % 5 == 0) {
                    answer.addProperty("until", "endOfTurn");
                } else if (seat == 0 && passes % 7 == 0) {
                    answer.addProperty("until", "myTurn");
                } else if (passes % 3 == 0) {
                    answer.addProperty("until", "nextStep");
                }
            }
        }
    }

    public static void main(String[] args) throws Exception {
        String base = args.length > 0 ? args[0] : "ws://localhost:8787";
        int seats = args.length > 1 ? Integer.parseInt(args[1]) : 3;
        int rounds = args.length > 2 ? Integer.parseInt(args[2]) : 4;
        String ticketSecret = args.length > 3 ? args[3] : null;
        String room = "check" + Long.toString(System.currentTimeMillis() % 1000000, 36);
        String httpBase = base.replaceFirst("^ws", "http");

        HttpResponse<String> health = HttpClient.newHttpClient().send(
                HttpRequest.newBuilder(URI.create(httpBase + "/health")).build(), HttpResponse.BodyHandlers.ofString());
        say("check", "GET /health -> " + health.statusCode() + " " + health.body());
        if (health.statusCode() != 200) {
            fail("/health is not 200");
        }

        // Tickets: garbage is refused; a properly signed one is accepted (then the lobby fetch fails, no API here).
        if (ticketSecret != null) {
            say("check", "bad ticket -> " + firstMessage(base + "/ws?ticket=not.a.ticket"));
            JsonObject claims = new JsonObject();
            claims.addProperty("sub", "user-1");
            claims.addProperty("lobby", "NOAPI123");
            claims.addProperty("seat", 0);
            claims.addProperty("name", "Ana");
            claims.addProperty("aud", Tickets.AUDIENCE);
            claims.addProperty("iss", "eregion");
            claims.addProperty("jti", java.util.UUID.randomUUID().toString());
            claims.addProperty("exp", System.currentTimeMillis() / 1000 + 60);
            say("check", "ticket signed with another secret -> " + firstMessage(base + "/ws?ticket=" + Tickets.sign(claims, "wrong-secret")));
            claims.addProperty("exp", System.currentTimeMillis() / 1000 - 5);
            say("check", "expired ticket -> " + firstMessage(base + "/ws?ticket=" + Tickets.sign(claims, ticketSecret)));
            claims.addProperty("exp", System.currentTimeMillis() / 1000 + 60);
            String good = Tickets.sign(claims, ticketSecret);
            say("check", "valid ticket, no API running -> " + firstMessage(base + "/ws?ticket=" + good));
            say("check", "the same ticket again -> " + firstMessage(base + "/ws?ticket=" + good));
        }

        List<Player> players = new ArrayList<>();
        for (int i = 0; i < seats; i++) {
            Player p = new Player(base, room, i, seats);
            players.add(p);
        }
        // Seat 0 connects first and alone: the bridge must start the game without the others.
        players.get(0).connect();
        Thread.sleep(1500);
        for (int i = 1; i < seats; i++) {
            players.get(i).connect();
        }

        long deadline = System.currentTimeMillis() + Long.getLong("check.seconds", 240) * 1000;
        boolean reconnected = seats < 3;
        boolean presenceDone = false;
        int target = seats * rounds;
        while (System.currentTimeMillis() < deadline && maxTurn <= target && winners == null) {
            Thread.sleep(200);
            if (!presenceDone && maxTurn >= 1) {
                presenceDone = true;
                int before = PRESENCE.get();
                for (int i = 0; i < 20; i++) {
                    JsonObject m = new JsonObject();
                    m.addProperty("t", "presence");
                    JsonObject act = new JsonObject();
                    act.addProperty("emote", "wave");
                    act.addProperty("n", i);
                    m.add("act", act);
                    players.get(0).send(m);
                }
                Thread.sleep(1500);
                int got = PRESENCE.get() - before;
                say("check", "presence: 20 sent in a burst by one seat, " + got + " deliveries to " + seats + " browsers (limit 8 a second per seat)");
                if (got == 0 || got > 16 * seats) {
                    fail("presence relay count wrong: " + got);
                }
            }
            if (!reconnected && maxTurn >= 3) {
                reconnected = true;
                Player p = players.get(seats - 1);
                p.quiet = true;
                p.ws.sendClose(WebSocket.NORMAL_CLOSURE, "bye").get(5, TimeUnit.SECONDS);
                Thread.sleep(1500);
                JsonObject s0 = players.get(0).state;
                boolean seenAway = false;
                for (JsonElement e : s0.getAsJsonArray("seats")) {
                    if (e.getAsJsonObject().get("id").getAsString().equals(p.you)) {
                        seenAway = !e.getAsJsonObject().get("connected").getAsBoolean();
                    }
                }
                say("check", "reconnect: " + p.name + " closed its socket; others see connected=false: " + seenAway);
                if (!seenAway) {
                    fail("a closed browser is still shown as connected");
                }
                p.quiet = false;
                p.connect();
                Thread.sleep(1500);
                say("check", "reconnect: first messages after reconnect: " + p.firstTypes);
                if (p.firstTypes.size() < 3 || !p.firstTypes.get(0).equals("hello") || !p.firstTypes.get(1).equals("state")
                        || !p.firstTypes.get(2).startsWith("prompt")) {
                    fail("reconnect did not give hello, state, prompt: " + p.firstTypes);
                }
            }
        }
        say("check", "played to turn " + maxTurn + " (target " + target + ")");
        if (maxTurn <= target) {
            say("check", "stalled; bridge says: " + HttpClient.newHttpClient().send(
                    HttpRequest.newBuilder(URI.create(httpBase + "/debug/rooms")).build(), HttpResponse.BodyHandlers.ofString()).body());
            fail("the game did not reach turn " + (target + 1) + " in time (stuck at " + maxTurn + ")");
        }

        // Concede: every seat but the first leaves; the game ends and seat 0 wins.
        for (int i = seats - 1; i >= 1 && winners == null; i--) {
            JsonObject c = new JsonObject();
            c.addProperty("t", "concede");
            players.get(i).send(c);
            say("check", players.get(i).name + " concedes");
            Thread.sleep(2500);
            if (i > 1 && winners != null) {
                fail("the game ended before the last opponent conceded");
            }
            if (i > 1) {
                JsonObject s0 = players.get(0).state;
                for (JsonElement e : s0.getAsJsonArray("seats")) {
                    if (e.getAsJsonObject().get("id").getAsString().equals(String.valueOf(i)) && !e.getAsJsonObject().get("lost").getAsBoolean()) {
                        fail("a conceded seat is not shown as lost");
                    }
                }
            }
        }
        long wait = System.currentTimeMillis() + 15_000;
        while (winners == null && System.currentTimeMillis() < wait) {
            Thread.sleep(200);
        }
        if (winners == null) {
            fail("no over message after the concessions");
        } else if (winners.size() != 1 || !winners.get(0).getAsString().equals("0")) {
            fail("winners should be [\"0\"], got " + winners);
        }
        JsonObject last = players.get(0).state;
        if (last != null && !last.get("stage").getAsString().equals("over") && winners != null) {
            Thread.sleep(1000);
            last = players.get(0).state;
            if (!last.get("stage").getAsString().equals("over")) {
                fail("final state stage is " + last.get("stage") + ", not over");
            }
        }

        // ---------------------------------------------------------------- report
        report(seats);
        for (Player p : players) {
            if (p.ws != null) {
                p.ws.abort();
            }
        }
        System.exit(FAILURES.isEmpty() ? 0 : 1);
    }

    static void report(int seats) {
        say("check", "messages: " + STATES.get() + " states, " + LOGS.get() + " log lines, " + ERRORS.get() + " errors, " + PRESENCE.get() + " presence");
        say("check", "first log line: " + firstLog);
        say("check", "prompt kinds seen: " + new TreeMap<>(counts(PROMPT_KINDS)));
        say("check", "answers sent: " + new TreeMap<>(counts(ANSWER_KINDS)));
        for (Map.Entry<String, String> e : new TreeMap<>(SAMPLE_PROMPT).entrySet()) {
            say("check", "sample " + e.getKey() + ": " + cut(e.getValue(), 420));
        }

        // Per-copy art: every Forest object keeps one image; the two custom ones are on one object each per deck.
        Map<String, Set<String>> objectsByImage = new TreeMap<>();
        int multiZone = 0;
        int multiViewer = 0;
        String example = null;
        for (Map.Entry<String, String> e : IMAGE_OF.entrySet()) {
            if ("Forest".equals(NAME_OF.get(e.getKey()))) {
                objectsByImage.computeIfAbsent(e.getValue(), k -> new HashSet<>()).add(e.getKey());
            }
            Set<String> zones = ZONES_OF.getOrDefault(e.getKey(), Set.of());
            Set<String> viewers = VIEWERS_OF.getOrDefault(e.getKey(), Set.of());
            if (zones.size() > 1) {
                multiZone++;
                if (example == null && e.getValue().startsWith("/dev-art/") && viewers.size() > 1) {
                    example = NAME_OF.get(e.getKey()) + " " + e.getKey().substring(0, 8) + " owner " + OWNER_OF.get(e.getKey())
                            + " zones " + zones + " seen by " + viewers + " image " + e.getValue();
                }
            }
            if (viewers.size() > 1) {
                multiViewer++;
            }
        }
        int customSeen = 0;
        for (Map.Entry<String, Set<String>> e : objectsByImage.entrySet()) {
            boolean custom = e.getKey().startsWith("/dev-art/");
            say("check", "Forest image " + e.getKey() + " -> " + e.getValue().size() + " card object(s)");
            if (custom) {
                customSeen++;
                if (e.getValue().size() != 1) {
                    fail("a one-copy custom Forest image is on " + e.getValue().size() + " objects");
                }
            }
        }
        if (customSeen < 2) {
            fail("fewer than two different custom Forest images were seen (" + customSeen + ")");
        }
        say("check", "image check: " + IMAGE_OF.size() + " card objects, " + multiZone + " seen in more than one zone, "
                + multiViewer + " seen by more than one player, image never changed: "
                + FAILURES.stream().noneMatch(f -> f.startsWith("image of")));
        say("check", "example: " + example);
        say("check", "commander damage seen (commander -> seat = total): " + COMMANDER_DAMAGE);
        for (String n : new java.util.TreeSet<>(NOTES)) {
            say("check", "note: " + n);
        }
        if (FAILURES.isEmpty()) {
            say("check", "RESULT " + seats + " seats: PASS");
        } else {
            say("check", "RESULT " + seats + " seats: FAIL (" + FAILURES.size() + ")");
            FAILURES.forEach(f -> say("check", "  FAILED: " + f));
        }
    }

    static Map<String, Integer> counts(Map<String, AtomicInteger> m) {
        Map<String, Integer> out = new TreeMap<>();
        m.forEach((k, v) -> out.put(k, v.get()));
        return out;
    }

    /** Connects and returns the first message and the close code. */
    static String firstMessage(String url) {
        StringBuilder out = new StringBuilder();
        java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        try {
            HttpClient.newHttpClient().newWebSocketBuilder().buildAsync(URI.create(url), new WebSocket.Listener() {
                @Override
                public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean lastPart) {
                    synchronized (out) {
                        if (out.length() < 600) {
                            out.append(data).append(' ');
                        }
                    }
                    webSocket.request(1);
                    return null;
                }

                @Override
                public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
                    synchronized (out) {
                        out.append("[closed ").append(statusCode).append(' ').append(reason).append(']');
                    }
                    done.countDown();
                    return null;
                }

                @Override
                public void onError(WebSocket webSocket, Throwable error) {
                    done.countDown();
                }
            }).get(10, TimeUnit.SECONDS);
            done.await(15, TimeUnit.SECONDS);
        } catch (Exception e) {
            return "connection failed: " + e;
        }
        synchronized (out) {
            return out.toString();
        }
    }
}

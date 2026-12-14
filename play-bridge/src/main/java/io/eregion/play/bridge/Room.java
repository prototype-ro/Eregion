package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.eregion.play.bridge.LobbyData.DeckExport;
import io.eregion.play.bridge.LobbyData.Lobby;
import io.eregion.play.bridge.LobbyData.SeatInfo;
import io.eregion.play.bridge.Prompts.EnginePrompt;
import io.eregion.play.bridge.Sequencers.Result;
import io.eregion.play.bridge.Sequencers.Sequencer;
import io.eregion.play.bridge.Table.SeatMeta;
import mage.cards.decks.DeckCardLists;
import mage.constants.ManaType;
import mage.constants.PlayerAction;
import mage.interfaces.callback.ClientCallback;
import mage.interfaces.callback.ClientCallbackMethod;
import mage.players.PlayerType;
import mage.view.ChatMessage;
import mage.view.GameClientMessage;
import mage.view.GameEndView;
import mage.view.GameView;
import mage.view.TableClientMessage;
import mage.view.TableView;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/**
 * One game: the lobby's seats, one XMage session per seat (all held here), the browsers
 * attached to the seats, and the translation both ways.
 *
 * Everything runs on the room's own single thread; XMage callbacks and browser messages are
 * posted to it, so no state here is shared between threads.
 */
public final class Room {

    /** A browser connection, as the room sees it. */
    public interface Client {
        void send(String json);

        void close(int code, String reason);
    }

    public enum Stage { STARTING, RUNNING, OVER, FAILED, CLOSED }

    private static final int LOG_KEEP = 100;
    private static final int PRESENCE_PER_SECOND = 8;
    private static final long LONG_PASS_SETTLE_MS = 300;
    private static final int PRESENCE_MAX_CHARS = 2048;

    private static final class Seat {
        final SeatMeta meta;
        final ConcurrentLinkedQueue<String> engineMessages = new ConcurrentLinkedQueue<>();
        XmageSession session;
        DeckCardLists deck;
        Client client;
        GameView view;
        String lastState;
        long stateSeq;
        EnginePrompt engine;
        Prompts.Open open;
        Sequencer pending;
        int pendingTurn;
        int prompts;
        boolean endInfo;
        boolean won;
        long askedAt;
        String lastEngine = "";
        String lastAnswer = "";
        /** Mana payment in progress: the last question, the source last sent, sources the engine did not take. */
        String manaText;
        UUID manaSource;
        final Set<UUID> manaRefused = new HashSet<>();
        long presenceSecond;
        int presenceCount;

        Seat(SeatMeta meta) {
            this.meta = meta;
        }
    }

    private final String code;
    private final Config config;
    private final LobbySource source;
    private final Consumer<Room> onClosed;
    private final ScheduledExecutorService exec;
    private final Table table = new Table();
    private final Map<String, Seat> seats = new LinkedHashMap<>();
    private final List<JsonObject> startErrors = new ArrayList<>();
    private final Deque<String> logs = new ArrayDeque<>();
    private final Map<String, Integer> promptKinds = new LinkedHashMap<>();

    private volatile Stage stage = Stage.STARTING;
    private Lobby lobby;
    private UUID tableId;
    private UUID gameId;
    private long logSeq;
    private long lastActivity = System.currentTimeMillis();
    private List<String> winners;
    private boolean lobbyLoaded;

    public Room(String code, Config config, LobbySource source, Consumer<Room> onClosed) {
        this.code = code;
        this.config = config;
        this.source = source;
        this.onClosed = onClosed;
        this.exec = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "room-" + code);
            t.setDaemon(true);
            return t;
        });
    }

    public String code() {
        return code;
    }

    public Stage stage() {
        return stage;
    }

    /** What each seat is waiting on, for /debug/rooms in dev mode. */
    public JsonObject describe() {
        CompletableFuture<JsonObject> f = new CompletableFuture<>();
        run(() -> {
            JsonObject o = new JsonObject();
            o.addProperty("code", code);
            o.addProperty("stage", stage.toString());
            JsonArray list = new JsonArray();
            for (Seat s : seats.values()) {
                JsonObject j = new JsonObject();
                j.addProperty("seat", s.meta.id);
                j.addProperty("connected", s.client != null);
                j.addProperty("open", s.open == null ? null : s.open.id + " " + s.open.kind);
                j.addProperty("pending", s.pending == null ? null : s.pending.getClass().getSimpleName());
                j.addProperty("lastEngine", s.lastEngine);
                j.addProperty("lastAnswer", s.lastAnswer);
                if (s.view != null) {
                    j.addProperty("view", "turn " + s.view.getTurn() + " " + s.view.getStep() + " active " + s.view.getActivePlayerName()
                            + " priority " + s.view.getPriorityPlayerName());
                }
                list.add(j);
            }
            o.add("seats", list);
            f.complete(o);
        });
        try {
            return f.get(2, TimeUnit.SECONDS);
        } catch (Exception e) {
            JsonObject o = new JsonObject();
            o.addProperty("code", code);
            o.addProperty("busy", true);
            return o;
        }
    }

    public Map<String, Integer> promptKindsSeen() {
        return new LinkedHashMap<>(promptKinds);
    }

    private void run(Runnable task) {
        try {
            exec.execute(() -> {
                try {
                    task.run();
                } catch (Throwable t) {
                    System.err.println("[room " + code + "] " + t);
                    t.printStackTrace();
                }
            });
        } catch (java.util.concurrent.RejectedExecutionException e) {
            // room already closed
        }
    }

    // ------------------------------------------------------------------ start

    /** Loads the lobby, then (as a second task, so browsers get their hello first) sets up the game. */
    public void start(int seatsHint) {
        run(() -> {
            try {
                lobby = source.fetch(code, seatsHint);
            } catch (Exception e) {
                fail("lobby_unavailable", "Could not load the lobby: " + (e.getMessage() == null ? e.toString() : e.getMessage()));
                return;
            }
            if (lobby.seats().size() < 2) {
                fail("lobby_too_small", "A game needs two or more seated players.");
                return;
            }
            Set<String> names = new HashSet<>();
            for (SeatInfo info : lobby.seats()) {
                DeckExport deck = lobby.decks().get(info.seat());
                SeatMeta meta = new SeatMeta(info.seat(), info.userId(), info.displayName(),
                        Texts.legalUserName(info.displayName(), names),
                        deck == null ? null : deck.sleeve(), deck == null ? null : deck.playmat());
                table.add(meta);
                seats.put(meta.id, new Seat(meta));
            }
            lobbyLoaded = true;
            run(this::setUpGame);
        });
        exec.scheduleAtFixedRate(() -> run(this::housekeeping), 20, 20, TimeUnit.SECONDS);
    }

    private void setUpGame() {
        if (stage != Stage.STARTING) {
            return;
        }
        // Decks first: nothing is asked of XMage when a deck is missing.
        for (Seat s : seats.values()) {
            DeckExport export = lobby.decks().get(s.meta.number);
            if (export == null) {
                fail("deck_missing", s.meta.displayName + " has no deck.");
                return;
            }
            DeckResolver.Resolved r = DeckResolver.resolve(export);
            s.deck = r.deck();
            table.images.addDeck(s.meta.id, r.entries());
            if (!r.unknown().isEmpty()) {
                startError("deck_unknown_cards", s.meta.displayName + "'s deck has cards the engine does not know: "
                        + String.join("; ", r.unknown()));
            }
            if (!r.dropped().isEmpty()) {
                log(s.meta.displayName + "'s deck: left out (not deck cards): " + String.join("; ", r.dropped()), null);
            }
        }

        List<CompletableFuture<Boolean>> logins = new ArrayList<>();
        for (Seat s : seats.values()) {
            s.session = new XmageSession(s.meta.xmageName);
            s.session.onCallback(cb -> onRawCallback(s, cb));
            s.session.onMessage(m -> {
                s.engineMessages.add(m);
                run(() -> {
                    if (stage == Stage.RUNNING) {
                        error(s, "engine_message", table.display(m));
                    }
                });
            });
            s.session.onDisconnect(() -> run(() -> {
                if (stage == Stage.RUNNING) {
                    errorAll("engine_disconnected", "The engine connection of " + s.meta.displayName + " was lost.");
                }
            }));
            logins.add(CompletableFuture.supplyAsync(() ->
                    s.session.connect(config.xmageHost(), config.xmagePort(), XmageSession.tableStops(config.stopAtOpponentEndStep()))));
        }
        for (int i = 0; i < logins.size(); i++) {
            boolean ok;
            try {
                ok = logins.get(i).get(60, TimeUnit.SECONDS);
            } catch (Exception e) {
                ok = false;
            }
            if (!ok) {
                fail("engine_unavailable", "Could not reach the rules engine.");
                return;
            }
        }

        boolean freeform = "freeform".equalsIgnoreCase(lobby.format());
        String gameType = freeform ? "Freeform Unlimited Commander" : "Commander Free For All";
        String deckType = freeform ? "Variant Magic - Freeform Unlimited Commander" : "Variant Magic - Commander";
        List<Seat> order = new ArrayList<>(seats.values());
        Seat owner = order.get(0);
        TableView view;
        try {
            view = owner.session.createTable("Eregion " + code, gameType, deckType,
                    Collections.nCopies(order.size(), PlayerType.HUMAN));
        } catch (RuntimeException e) {
            view = null;
        }
        if (view == null) {
            fail("engine_refused", "The engine did not open a table: " + owner.session.lastError());
            return;
        }
        tableId = view.getTableId();
        for (Seat s : order) {
            boolean ok;
            try {
                ok = s.session.joinTable(tableId, s.deck);
            } catch (RuntimeException e) {
                ok = false;
            }
            if (!ok) {
                pause(400);
                String why = String.join(" ", s.engineMessages).replace('\n', ' ').trim();
                fail("deck_refused", s.meta.displayName + "'s deck was refused by the engine"
                        + (why.isEmpty() ? "." : ": " + table.display(why)));
                return;
            }
        }
        if (!owner.session.startMatch(tableId)) {
            fail("engine_refused", "The engine did not start the match: " + owner.session.lastError());
            return;
        }
        stage = Stage.RUNNING;
        System.out.println("[room " + code + "] started: " + order.size() + " seats, " + gameType);
    }

    private static void pause(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private void startError(String errorCode, String message) {
        JsonObject e = errorJson(errorCode, message);
        startErrors.add(e);
        broadcast(e.toString());
    }

    private void fail(String errorCode, String message) {
        System.out.println("[room " + code + "] failed: " + errorCode + " " + message);
        stage = Stage.FAILED;
        startError(errorCode, message);
        releaseEngine();
        for (Seat s : seats.values()) {
            if (s.client != null) {
                s.client.close(4500, errorCode);
                s.client = null;
            }
        }
        exec.schedule(() -> run(this::dispose), 10, TimeUnit.SECONDS);
    }

    // ------------------------------------------------------------------ browsers

    /**
     * Seats a browser. {@code userId} is the ticket's user (null in dev mode, where the name of
     * the made-up seat is taken from the connection instead).
     */
    public void attach(int seatNumber, String userId, String name, boolean dev, Client client) {
        run(() -> {
            lastActivity = System.currentTimeMillis();
            if (stage == Stage.CLOSED || (stage == Stage.FAILED && !lobbyLoaded)) {
                startErrors.forEach(e -> client.send(e.toString()));
                client.close(4500, "room failed");
                return;
            }
            Seat s = seats.get(String.valueOf(seatNumber));
            if (s == null || (!dev && (s.meta.userId == null || !s.meta.userId.equals(userId)))) {
                client.send(errorJson("not_seated", "This ticket is not for a seat of this game.").toString());
                client.close(4403, "not seated");
                return;
            }
            if (dev && name != null && !name.isBlank() && s.meta.userId == null) {
                s.meta.displayName = name;
            }
            if (s.client != null && s.client != client) {
                s.client.send(errorJson("replaced", "This seat was opened in another window.").toString());
                s.client.close(4409, "replaced");
            }
            s.client = client;
            s.meta.connected = true;

            JsonObject hello = new JsonObject();
            hello.addProperty("t", "hello");
            hello.addProperty("protocol", 1);
            hello.addProperty("you", s.meta.id);
            client.send(hello.toString());
            startErrors.forEach(e -> client.send(e.toString()));
            if (stage == Stage.FAILED) {
                client.close(4500, "room failed");
                s.client = null;
                s.meta.connected = false;
                return;
            }
            if (s.view != null) {
                sendState(s, true);
                logs.forEach(client::send);
                client.send(s.open == null ? Prompts.nullPrompt().toString() : promptMessage(s.open));
                if (stage == Stage.OVER && winners != null) {
                    client.send(overMessage());
                }
            }
            refreshOthers(s);
        });
    }

    public void detach(Client client) {
        run(() -> {
            for (Seat s : seats.values()) {
                if (s.client == client) {
                    s.client = null;
                    s.meta.connected = false;
                    refreshOthers(s);
                }
            }
        });
    }

    public void message(Client client, String json) {
        run(() -> {
            Seat s = seatOf(client);
            if (s == null) {
                return;
            }
            JsonObject m;
            try {
                m = JsonParser.parseString(json).getAsJsonObject();
            } catch (RuntimeException e) {
                error(s, "bad_message", "Not a JSON object.");
                return;
            }
            String t = m.has("t") && m.get("t").isJsonPrimitive() ? m.get("t").getAsString() : "";
            if (t.equals("presence")) {
                presence(s, m);
                return;
            }
            lastActivity = System.currentTimeMillis();
            try {
                switch (t) {
                    case "answer" -> answer(s, m);
                    case "cancel" -> cancel(s, m);
                    case "concede" -> {
                        if (playing()) {
                            s.session.sendAction(gameId, PlayerAction.CONCEDE, null);
                        }
                    }
                    case "undo" -> {
                        if (playing()) {
                            s.session.sendAction(gameId, PlayerAction.UNDO, null);
                        }
                    }
                    case "resync" -> {
                        if (s.view != null) {
                            sendState(s, true);
                            s.client.send(s.open == null ? Prompts.nullPrompt().toString() : promptMessage(s.open));
                        }
                    }
                    default -> { /* unknown t values are ignored, as the protocol asks */ }
                }
            } catch (RuntimeException e) {
                error(s, "bad_message", "That message could not be used: " + e.getMessage());
            }
        });
    }

    private Seat seatOf(Client client) {
        for (Seat s : seats.values()) {
            if (s.client == client) {
                return s;
            }
        }
        return null;
    }

    private boolean playing() {
        return stage == Stage.RUNNING && gameId != null;
    }

    /** Social signals: checked for size and rate, stamped with seat and time, sent to every browser; the engine never sees them. */
    private void presence(Seat s, JsonObject m) {
        long second = System.currentTimeMillis() / 1000;
        if (second != s.presenceSecond) {
            s.presenceSecond = second;
            s.presenceCount = 0;
        }
        if (++s.presenceCount > PRESENCE_PER_SECOND) {
            return;
        }
        JsonElement act = m.get("act");
        if (act == null || act.toString().length() > PRESENCE_MAX_CHARS) {
            return;
        }
        JsonObject out = new JsonObject();
        out.addProperty("t", "presence");
        out.addProperty("seat", s.meta.id);
        out.add("act", act);
        out.addProperty("at", System.currentTimeMillis());
        broadcast(out.toString());
    }

    private void refreshOthers(Seat changed) {
        for (Seat o : seats.values()) {
            if (o.view != null) {
                sendState(o, false);
            }
        }
    }

    // ------------------------------------------------------------------ engine to browsers

    /** On XMage's callback thread: only hand over to the room thread. */
    private void onRawCallback(Seat s, ClientCallback cb) {
        if (cb.getMethod() == ClientCallbackMethod.SHOW_USERMESSAGE && cb.getData() instanceof List<?> lines) {
            StringBuilder sb = new StringBuilder();
            for (Object line : lines) {
                sb.append(line).append(' ');
            }
            s.engineMessages.add(sb.toString().trim());
        }
        run(() -> onCallback(s, cb));
    }

    private void onCallback(Seat s, ClientCallback cb) {
        if (stage == Stage.CLOSED || stage == Stage.FAILED) {
            return;
        }
        ClientCallbackMethod method = cb.getMethod();
        Object data = cb.getData();
        s.lastEngine = method + " #" + cb.getMessageId();
        if (Prompts.isQuestion(method)) {
            EnginePrompt ep = Prompts.read(cb);
            if (ep.view() != null) {
                view(s, ep.view());
            }
            question(s, ep);
            return;
        }
        switch (method) {
            case START_GAME -> {
                TableClientMessage m = (TableClientMessage) data;
                gameId = m.getGameId();
                table.bindPlayer(s.meta, m.getPlayerId());
                s.session.joinGame(gameId);
                if (s == seats.values().iterator().next()) {
                    s.session.joinGameChat(gameId);     // one seat listens to the game log for the room
                }
            }
            case GAME_INIT, GAME_UPDATE -> view(s, (GameView) data);
            case GAME_UPDATE_AND_INFORM -> view(s, ((GameClientMessage) data).getGameView());
            case GAME_INFORM_PERSONAL -> {
                GameClientMessage m = (GameClientMessage) data;
                view(s, m.getGameView());
                if (m.getMessage() != null && !m.getMessage().isBlank() && s.client != null) {
                    s.client.send(logJson(table.display(m.getMessage()), s.meta.id));
                }
            }
            case CHATMESSAGE -> {
                ChatMessage m = (ChatMessage) data;
                if (m.getMessageType() == ChatMessage.MessageType.GAME && m.getMessage() != null) {
                    String raw = Texts.plain(m.getMessage());
                    String seat = null;
                    for (SeatMeta meta : table.seats()) {
                        if (raw.startsWith(meta.xmageName)) {
                            seat = meta.id;
                        }
                    }
                    log(table.display(m.getMessage()), seat);
                }
            }
            case SHOW_USERMESSAGE -> {
                StringBuilder sb = new StringBuilder();
                if (data instanceof List<?> lines) {
                    for (Object line : lines) {
                        sb.append(line).append(' ');
                    }
                }
                error(s, "engine_message", table.display(sb.toString()));
            }
            case GAME_ERROR -> errorAll("engine_error", table.display(String.valueOf(data)));
            case GAME_OVER -> {
                GameClientMessage m = (GameClientMessage) data;
                if (stage == Stage.RUNNING) {
                    stage = Stage.OVER;
                    exec.schedule(() -> run(this::finishOver), 3, TimeUnit.SECONDS);
                }
                s.pending = null;
                s.engine = null;
                if (s.open != null) {
                    s.open = null;
                    send(s, Prompts.nullPrompt().toString());
                }
                if (m.getGameView() != null) {
                    view(s, m.getGameView());
                }
                for (Seat o : seats.values()) {
                    if (o.view != null) {
                        sendState(o, false);
                    }
                }
            }
            case END_GAME_INFO -> {
                s.endInfo = true;
                s.won = ((GameEndView) data).hasWon();
                if (stage == Stage.OVER && seats.values().stream().allMatch(x -> x.endInfo)) {
                    finishOver();
                }
            }
            case USER_REQUEST_DIALOG ->
                    System.out.println("[room " + code + "] engine dialog for " + s.meta.id + " not passed on (no prompt kind for it)");
            default -> { /* table and lobby callbacks: nothing to pass on */ }
        }
    }

    private void view(Seat s, GameView gv) {
        if (gv == null) {
            return;
        }
        s.view = gv;
        boolean learned = StateMapper.learn(table, s.meta.id, gv);
        sendState(s, false);
        if (learned) {
            for (Seat o : seats.values()) {
                if (o != s && o.view != null) {
                    sendState(o, false);
                }
            }
        }
    }

    private void sendState(Seat s, boolean force) {
        String state = StateMapper.state(table, s.meta.id, s.view, stage == Stage.OVER).toString();
        if (!force && state.equals(s.lastState)) {
            return;
        }
        s.lastState = state;
        s.stateSeq++;
        send(s, "{\"t\":\"state\",\"seq\":" + s.stateSeq + ",\"state\":" + state + "}");
    }

    private void question(Seat s, EnginePrompt ep) {
        s.engine = ep;
        s.askedAt = System.currentTimeMillis();
        GameView gv = ep.view() != null ? ep.view() : s.view;
        if (s.pending != null) {
            boolean stale = ep.isPriority() || (gv != null && gv.getTurn() != s.pendingTurn);
            if (stale) {
                s.pending = null;
            } else {
                Result r = s.pending.next(Prompts.ask(ep, s.meta.playerId, gv), engine(s));
                switch (r.outcome()) {
                    case WAIT -> {
                        s.engine = null;
                        return;
                    }
                    case FINISHED -> {
                        s.engine = null;
                        s.pending = null;
                        return;
                    }
                    case PRESENT -> s.pending = null;
                    case PRESENT_KEEP -> { /* show it; the sequence goes on afterwards */ }
                    case REFUSED -> {
                        s.pending = null;
                        error(s, "refused", r.error());
                    }
                }
            }
        }
        present(s, ep);
    }

    private void present(Seat s, EnginePrompt ep) {
        s.open = Prompts.open(table, s.meta.id, ep, s.meta.id + "-" + (++s.prompts));
        if (s.open.kind.equals("mana")) {
            // The same question again after a source was sent means the engine did not take that source.
            if (s.manaSource != null && ep.text().equals(s.manaText)) {
                s.manaRefused.add(s.manaSource);
                error(s, "refused", "That cannot pay for this cost.");
            }
            s.manaText = ep.text();
            s.manaSource = null;
            JsonArray payable = s.open.json.getAsJsonArray("payable");
            for (int i = payable.size() - 1; i >= 0; i--) {
                UUID id = table.engineId(payable.get(i).getAsString());
                if (id != null && s.manaRefused.contains(id)) {
                    payable.remove(i);
                }
            }
        } else {
            s.manaText = null;
            s.manaSource = null;
            s.manaRefused.clear();
        }
        promptKinds.merge(s.open.kind, 1, Integer::sum);
        send(s, promptMessage(s.open));
    }

    private static String promptMessage(Prompts.Open open) {
        return "{\"t\":\"prompt\",\"prompt\":" + open.json + "}";
    }

    private Sequencers.Engine engine(Seat s) {
        return new Sequencers.Engine() {
            @Override
            public void uuid(UUID id) {
                s.session.sendUuid(gameId, id);
            }

            @Override
            public void bool(boolean value) {
                s.session.sendBoolean(gameId, value);
            }
        };
    }

    // ------------------------------------------------------------------ browsers to engine

    private void answer(Seat s, JsonObject m) {
        String id = m.has("id") ? m.get("id").getAsString() : "";
        if (s.open == null || !s.open.id.equals(id) || !playing()) {
            return;     // an answer to a prompt that is no longer open is dropped
        }
        JsonObject a = m.getAsJsonObject("answer");
        String kind = a.get("kind").getAsString();
        s.lastAnswer = id + " " + a;
        Prompts.Open open = s.open;
        EnginePrompt ep = open.engine;
        XmageSession x = s.session;
        boolean expected = switch (open.kind) {
            case "priority" -> kind.equals("pass") || kind.equals("act");
            default -> kind.equals(open.kind);
        };
        if (!expected) {
            reject(s, "bad_answer", "This prompt takes a " + open.kind + " answer.");
            return;
        }
        switch (kind) {
            case "pass" -> {
                String until = a.has("until") && !a.get("until").isJsonNull() ? a.get("until").getAsString() : "nextStep";
                closePrompt(s);
                switch (until) {
                    case "stackEmpty" -> longPass(s, PlayerAction.PASS_PRIORITY_UNTIL_STACK_RESOLVED);
                    case "endOfTurn" -> longPass(s, PlayerAction.PASS_PRIORITY_UNTIL_NEXT_TURN);
                    case "myTurn" -> longPass(s, PlayerAction.PASS_PRIORITY_UNTIL_MY_NEXT_TURN);
                    default -> x.sendBoolean(gameId, false);
                }
            }
            case "act" -> {
                UUID object = table.engineId(a.get("object").getAsString());
                if (object == null) {
                    reject(s, "bad_answer", "Unknown object.");
                    return;
                }
                closePrompt(s);
                x.sendUuid(gameId, object);
            }
            case "mulligan" -> {
                closePrompt(s);
                x.sendBoolean(gameId, !a.get("keep").getAsBoolean());   // XMage asks "mulligan?", so yes means no keep
            }
            case "yesNo" -> {
                closePrompt(s);
                x.sendBoolean(gameId, a.get("value").getAsBoolean());
            }
            case "pick" -> {
                List<UUID> ids = engineIds(a.getAsJsonArray("ids"));
                if (ids == null) {
                    reject(s, "bad_answer", "Unknown id in the pick.");
                    return;
                }
                sequence(s, new Sequencers.Pick(ids, open.maxPicks > ids.size()));
            }
            case "order" -> {
                List<UUID> ids = engineIds(a.getAsJsonArray("ids"));
                if (ids == null) {
                    reject(s, "bad_answer", "Unknown id in the order.");
                    return;
                }
                sequence(s, new Sequencers.Order(ids));
            }
            case "choice" -> {
                JsonArray keys = a.getAsJsonArray("keys");
                if (keys.size() == 0) {
                    cancelOpen(s);
                    return;
                }
                String key = keys.get(0).getAsString();
                if (ep.method() == ClientCallbackMethod.GAME_CHOOSE_ABILITY) {
                    UUID ability = null;
                    for (UUID u : ep.abilities().keySet()) {
                        if (u.toString().equals(key)) {
                            ability = u;
                        }
                    }
                    if (ability == null) {
                        reject(s, "bad_answer", "That is not one of the options.");
                        return;
                    }
                    closePrompt(s);
                    x.sendUuid(gameId, ability);
                } else {
                    boolean known = ep.choice().isKeyChoice() ? ep.choice().getKeyChoices().containsKey(key)
                            : ep.choice().getChoices().contains(key);
                    if (!known) {
                        reject(s, "bad_answer", "That is not one of the options.");
                        return;
                    }
                    closePrompt(s);
                    x.sendString(gameId, key);
                }
            }
            case "number" -> {
                int value = a.get("value").getAsInt();
                if (value < ep.min() || value > ep.max()) {
                    reject(s, "bad_answer", "The number must be from " + ep.min() + " to " + ep.max() + ".");
                    return;
                }
                closePrompt(s);
                x.sendInteger(gameId, value);
            }
            case "mana" -> {
                if (a.has("source") && !a.get("source").isJsonNull()) {
                    UUID source = table.engineId(a.get("source").getAsString());
                    if (source == null) {
                        reject(s, "bad_answer", "Unknown mana source.");
                        return;
                    }
                    closePrompt(s);
                    s.manaSource = source;
                    x.sendUuid(gameId, source);
                } else if (a.has("pool") && !a.get("pool").isJsonNull()) {
                    ManaType type = manaType(a.get("pool").getAsString());
                    if (type == null) {
                        reject(s, "bad_answer", "Unknown mana colour.");
                        return;
                    }
                    closePrompt(s);
                    x.sendManaType(gameId, s.meta.playerId, type);
                } else if (ep.method() == ClientCallbackMethod.GAME_PLAY_XMANA) {
                    closePrompt(s);
                    x.sendBoolean(gameId, false);       // XMage's "done" for an X payment
                } else {
                    // XMage has no "done" while a cost is unpaid; stopping means cancelling the spell (t: "cancel").
                    reject(s, "mana_unpaid", "The cost is not paid yet. Pay it or cancel.");
                }
            }
            case "attackers" -> {
                Map<UUID, UUID> attacks = new LinkedHashMap<>();
                for (JsonElement e : a.getAsJsonArray("attacks")) {
                    UUID attacker = table.engineId(e.getAsJsonObject().get("attacker").getAsString());
                    UUID defender = table.engineId(e.getAsJsonObject().get("defender").getAsString());
                    if (attacker == null || defender == null) {
                        reject(s, "bad_answer", "Unknown attacker or defender.");
                        return;
                    }
                    attacks.put(attacker, defender);
                }
                sequence(s, new Sequencers.Attack(attacks));
            }
            case "blockers" -> {
                Map<UUID, UUID> blocks = new LinkedHashMap<>();
                for (JsonElement e : a.getAsJsonArray("blocks")) {
                    UUID blocker = table.engineId(e.getAsJsonObject().get("blocker").getAsString());
                    UUID attacker = table.engineId(e.getAsJsonObject().get("attacker").getAsString());
                    if (blocker == null || attacker == null) {
                        reject(s, "bad_answer", "Unknown blocker or attacker.");
                        return;
                    }
                    blocks.put(blocker, attacker);
                }
                sequence(s, new Sequencers.Block(blocks));
            }
            case "piles" -> {
                int pile = a.get("pile").getAsInt();
                if (pile != 0 && pile != 1) {
                    reject(s, "bad_answer", "Choose pile 0 or 1.");
                    return;
                }
                closePrompt(s);
                x.sendBoolean(gameId, pile == 0);
            }
            case "distribute" -> {
                JsonObject amounts = a.getAsJsonObject("amounts");
                StringBuilder sb = new StringBuilder();
                for (String key : open.amongKeys) {
                    if (sb.length() > 0) {
                        sb.append(' ');
                    }
                    sb.append(amounts.has(key) ? amounts.get(key).getAsInt() : 0);
                }
                closePrompt(s);
                x.sendString(gameId, sb.toString());
            }
            default -> reject(s, "bad_answer", "Unknown answer kind.");
        }
    }

    /**
     * XMage takes a long pass as a "skip" that is lost when it lands before the engine has
     * started waiting for this player (its own code calls this a known race). A person never
     * answers that fast; a relayed answer can, so the action is held until the question is
     * LONG_PASS_SETTLE_MS old.
     */
    private void longPass(Seat s, PlayerAction action) {
        XmageSession x = s.session;
        long wait = LONG_PASS_SETTLE_MS - (System.currentTimeMillis() - s.askedAt);
        Runnable send = () -> {
            if (playing() && s.session == x && s.open == null) {
                x.sendAction(gameId, action, null);
            }
        };
        if (wait <= 0) {
            send.run();
        } else {
            exec.schedule(() -> run(send), wait, TimeUnit.MILLISECONDS);
        }
    }

    /** Starts a whole answer that the engine takes in steps. */
    private void sequence(Seat s, Sequencer seq) {
        GameView gv = s.open.engine.view() != null ? s.open.engine.view() : s.view;
        Result r = seq.start(Prompts.ask(s.open.engine, s.meta.playerId, gv), engine(s));
        switch (r.outcome()) {
            case WAIT -> {
                s.pending = seq;
                s.pendingTurn = gv == null ? 0 : gv.getTurn();
                closePrompt(s);
            }
            case FINISHED -> {
                s.pending = null;
                closePrompt(s);
            }
            case REFUSED -> reject(s, "refused", r.error());
            default -> reject(s, "bad_answer", "This prompt does not take that answer.");
        }
    }

    private void cancel(Seat s, JsonObject m) {
        String id = m.has("id") ? m.get("id").getAsString() : "";
        if (s.open == null || !s.open.id.equals(id) || !playing()) {
            return;
        }
        cancelOpen(s);
    }

    /** Backs out of the open prompt where XMage has a way to. */
    private void cancelOpen(Seat s) {
        Prompts.Open open = s.open;
        EnginePrompt ep = open.engine;
        if (!open.cancellable) {
            reject(s, "cannot_cancel", "This cannot be cancelled.");
            return;
        }
        switch (open.kind) {
            case "mana" -> {
                s.pending = null;
                closePrompt(s);
                s.session.sendBoolean(gameId, false);
            }
            case "pick" -> {
                s.pending = null;
                closePrompt(s);
                s.session.sendBoolean(gameId, false);
            }
            case "choice" -> {
                if (ep.method() == ClientCallbackMethod.GAME_CHOOSE_ABILITY) {
                    UUID cancelKey = null;
                    for (Map.Entry<UUID, String> e : ep.abilities().entrySet()) {
                        if (Texts.plain(e.getValue()).equalsIgnoreCase("Cancel")) {
                            cancelKey = e.getKey();
                        }
                    }
                    if (cancelKey == null) {
                        reject(s, "cannot_cancel", "One of the options must be chosen.");
                        return;
                    }
                    closePrompt(s);
                    s.session.sendUuid(gameId, cancelKey);
                } else {
                    closePrompt(s);
                    s.session.sendString(gameId, null);
                }
            }
            default -> reject(s, "cannot_cancel", "This cannot be cancelled.");
        }
    }

    private List<UUID> engineIds(JsonArray ids) {
        List<UUID> out = new ArrayList<>();
        for (JsonElement e : ids) {
            UUID id = table.engineId(e.getAsString());
            if (id == null) {
                return null;
            }
            out.add(id);
        }
        return out;
    }

    private static ManaType manaType(String letter) {
        return switch (letter) {
            case "W" -> ManaType.WHITE;
            case "U" -> ManaType.BLUE;
            case "B" -> ManaType.BLACK;
            case "R" -> ManaType.RED;
            case "G" -> ManaType.GREEN;
            case "C" -> ManaType.COLORLESS;
            default -> null;
        };
    }

    /** The answer was taken: nothing is asked of the seat until the engine asks again. */
    private void closePrompt(Seat s) {
        s.open = null;
        s.engine = null;
        send(s, Prompts.nullPrompt().toString());
    }

    /** The answer was not taken: say why, then the same prompt again. */
    private void reject(Seat s, String errorCode, String message) {
        JsonObject e = errorJson(errorCode, message);
        if (s.open != null) {
            e.addProperty("prompt", s.open.id);
        }
        send(s, e.toString());
        if (s.open != null) {
            send(s, promptMessage(s.open));
        }
    }

    // ------------------------------------------------------------------ messages out

    private void send(Seat s, String json) {
        if (s.client != null) {
            s.client.send(json);
        }
    }

    private void broadcast(String json) {
        for (Seat s : seats.values()) {
            send(s, json);
        }
    }

    private static JsonObject errorJson(String errorCode, String message) {
        JsonObject e = new JsonObject();
        e.addProperty("t", "error");
        e.addProperty("code", errorCode);
        e.addProperty("message", message);
        return e;
    }

    private void error(Seat s, String errorCode, String message) {
        send(s, errorJson(errorCode, message).toString());
    }

    private void errorAll(String errorCode, String message) {
        broadcast(errorJson(errorCode, message).toString());
    }

    private String logJson(String text, String seat) {
        JsonObject l = new JsonObject();
        l.addProperty("t", "log");
        l.addProperty("seq", ++logSeq);
        l.addProperty("text", text);
        if (seat != null) {
            l.addProperty("seat", seat);
        }
        return l.toString();
    }

    private void log(String text, String seat) {
        String json = logJson(text, seat);
        logs.addLast(json);
        while (logs.size() > LOG_KEEP) {
            logs.removeFirst();
        }
        broadcast(json);
    }

    private String overMessage() {
        JsonObject o = new JsonObject();
        o.addProperty("t", "over");
        JsonArray w = new JsonArray();
        winners.forEach(w::add);
        o.add("winners", w);
        return o.toString();
    }

    // ------------------------------------------------------------------ end

    private void finishOver() {
        if (stage != Stage.OVER || winners != null) {
            return;
        }
        winners = new ArrayList<>();
        List<Integer> numbers = new ArrayList<>();
        for (Seat s : seats.values()) {
            if (s.won) {
                winners.add(s.meta.id);
                numbers.add(s.meta.number);
            }
        }
        broadcast(overMessage());
        System.out.println("[room " + code + "] over, winners " + winners + ", prompt kinds seen " + promptKinds);
        try {
            source.finished(code, numbers);
        } catch (Exception e) {
            System.err.println("[room " + code + "] could not report the result: " + e.getMessage());
        }
        releaseEngine();
        // The final state stays readable for late reconnects, then the room goes.
        exec.schedule(() -> run(this::dispose), 10, TimeUnit.MINUTES);
    }

    private void housekeeping() {
        if (stage == Stage.RUNNING) {
            for (Seat s : seats.values()) {
                if (s.session != null) {
                    s.session.ping();
                }
            }
        }
        long idleMs = config.idleMinutes() * 60_000L;
        if ((stage == Stage.RUNNING || stage == Stage.STARTING) && System.currentTimeMillis() - lastActivity > idleMs) {
            System.out.println("[room " + code + "] closed after " + config.idleMinutes() + " idle minutes");
            errorAll("room_closed", "The game was closed because nobody played for a while.");
            close();
        }
    }

    /** Ends the room now: sessions logged out, table removed, browsers closed. */
    public void close() {
        run(() -> {
            releaseEngine();
            dispose();
        });
    }

    /** Logs every session out and removes the table. */
    private void releaseEngine() {
        Seat owner = seats.isEmpty() ? null : seats.values().iterator().next();
        for (Seat s : seats.values()) {
            if (s.session != null && gameId != null && stage != Stage.OVER) {
                try {
                    s.session.quitMatch(gameId);
                } catch (RuntimeException e) {
                    // already gone
                }
            }
        }
        if (owner != null && owner.session != null && tableId != null) {
            try {
                owner.session.removeTable(tableId);
            } catch (RuntimeException e) {
                // already gone
            }
        }
        for (Seat s : seats.values()) {
            if (s.session != null) {
                try {
                    s.session.disconnect();
                } catch (RuntimeException e) {
                    // already gone
                }
                s.session = null;
            }
        }
    }

    private void dispose() {
        if (stage == Stage.CLOSED) {
            return;
        }
        stage = Stage.CLOSED;
        for (Seat s : seats.values()) {
            if (s.client != null) {
                s.client.close(1000, "room closed");
                s.client = null;
            }
        }
        onClosed.accept(this);
        exec.shutdown();
    }
}

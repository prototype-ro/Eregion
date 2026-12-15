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
import mage.view.PlayerView;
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
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/**
 * One game: the lobby's seats, one XMage session per seat (all held here), the browsers
 * attached to the seats, and the translation both ways.
 *
 * Everything runs on the room's own single thread; XMage callbacks and browser messages are
 * posted to it, so no state here is shared between threads. Calls that can take long (the
 * Eregion API, an engine login) run elsewhere and post their result back.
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
    /** After GAME_OVER: how long to wait for every seat's end info before the winners are read from what arrived. */
    private static final long END_INFO_WAIT_MS = 15_000;
    /** A lobby read newer than this is not repeated for an attach. */
    private static final long ROSTER_FRESH_MS = 3_000;
    private static final long UNDO_REPLY_MS = 1_500;
    private static final int AUTO_PAY_MAX_STEPS = 60;
    private static final int ENGINE_RECONNECTS_PER_SEAT = 3;
    /** Seconds between tries to report a result; the last value repeats until the retry time is used up. */
    private static final int[] RESULT_RETRY_SECONDS = {2, 5, 10, 20, 40, 60};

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
        long callbacks;
        String lastEngine = "";
        String lastAnswer = "";

        /** The question last answered, as a signature, the prompt id it had and the one thing last sent for it. */
        String answeredSig;
        String answeredPromptId;
        String lastSent;
        boolean lastWasAct;
        int repeats;
        /** Ids and pool letters the engine did not take for the question now asked (see {@code refusedFor}). */
        final Set<String> refused = new HashSet<>();
        String refusedFor;

        /** The payment question a source was last tapped for, and that source: the same question back means it did not help. */
        final Map<String, String[]> manaTried = new java.util.HashMap<>();
        /** The question the seat last backed out of, and the question for which backing out did not work. */
        String cancelledSig;
        String cancelledPromptId;
        String noCancelFor;
        /** How often in a row the engine has asked the same question, whatever was answered. */
        String sameAsked;
        int sameAskedCount;

        boolean autoPay;
        int autoPaySteps;
        boolean sendFailed;

        /** The bridge asked the engine to concede for this seat. */
        boolean conceded;
        /** Gone from the lobby (left over HTTP). */
        boolean left;
        /** Since when no browser is attached (ms), while the game runs. */
        long absentSince;
        int engineReconnects;
        boolean reconnecting;

        long presenceSecond;
        int presenceCount;

        Seat(SeatMeta meta) {
            this.meta = meta;
        }
    }

    /** A message kept for browsers that attach later; {@code only} or {@code except} narrows who gets it. */
    private record Notice(String only, String except, String json) {
        boolean isFor(String seatId) {
            return (only == null || only.equals(seatId)) && (except == null || !except.equals(seatId));
        }
    }

    private final String code;
    private final Config config;
    private final LobbySource source;
    private final boolean rosterChecks;
    private final Consumer<Room> onClosed;
    private final ScheduledExecutorService exec;
    private final Table table = new Table();
    private final Map<String, Seat> seats = new LinkedHashMap<>();
    private final List<Notice> notices = new ArrayList<>();
    private final Deque<String> logs = new ArrayDeque<>();
    private final Map<String, Integer> promptKinds = new LinkedHashMap<>();

    private volatile Stage stage = Stage.STARTING;
    private volatile long rosterAt;
    private Lobby lobby;
    private UUID tableId;
    private UUID gameId;
    private long logSeq;
    private long lastActivity = System.currentTimeMillis();
    private List<String> winners;
    private boolean lobbyLoaded;
    private boolean rosterBusy;

    public Room(String code, Config config, LobbySource source, Consumer<Room> onClosed) {
        this.code = code;
        this.config = config;
        this.source = source;
        this.rosterChecks = !(source instanceof LobbySource.Dev);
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
                j.addProperty("conceded", s.conceded);
                j.addProperty("engineReconnects", s.engineReconnects);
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

    /** Dev mode only: cuts one seat's engine connection as a network failure would. */
    public void debugDropEngine(int seatNumber) {
        run(() -> {
            Seat s = seats.get(String.valueOf(seatNumber));
            if (s != null && s.session != null) {
                System.out.println("[room " + code + "] debug: dropping the engine connection of seat " + s.meta.id);
                s.session.dropConnection();
            }
        });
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

    private void later(long ms, Runnable task) {
        try {
            exec.schedule(() -> run(task), ms, TimeUnit.MILLISECONDS);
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
                rosterAt = System.currentTimeMillis();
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
        exec.scheduleAtFixedRate(() -> run(this::absenceTick), 1, 1, TimeUnit.SECONDS);
    }

    private XmageSession newSession(Seat s) {
        XmageSession x = new XmageSession(s.meta.xmageName);
        x.onCallback(cb -> onRawCallback(s, x, cb));
        x.onMessage(m -> {
            s.engineMessages.add(m);
            run(() -> {
                if (stage == Stage.RUNNING && s.session == x) {
                    error(s, "engine_message", table.display(m));
                }
            });
        });
        x.onDisconnect(() -> run(() -> engineLost(s, x)));
        return x;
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
            // What is in a deck is its owner's business: card names go to that seat only.
            if (!r.unknown().isEmpty()) {
                notice(s.meta.id, null, errorJson("deck_unknown_cards",
                        "Your deck has cards the engine does not know: " + String.join("; ", r.unknown())).toString());
                notice(null, s.meta.id, errorJson("deck_unknown_cards", s.meta.displayName + "'s deck has "
                        + r.unknown().size() + (r.unknown().size() == 1 ? " card" : " cards") + " the engine does not know.").toString());
            }
            if (!r.dropped().isEmpty()) {
                notice(s.meta.id, null, logJson("Your deck: left out (not deck cards): " + String.join("; ", r.dropped()), s.meta.id));
            }
        }

        List<Seat> order = new ArrayList<>(seats.values());
        List<XmageSession> sessions = new ArrayList<>();
        List<CompletableFuture<Boolean>> logins = new ArrayList<>();
        for (Seat s : order) {
            XmageSession x = newSession(s);
            s.session = x;
            sessions.add(x);
            logins.add(CompletableFuture.supplyAsync(() ->
                    x.connect(config.xmageHost(), config.xmagePort(), XmageSession.tableStops(config.stopAtOpponentEndStep()))));
        }
        boolean allIn = true;
        long deadline = System.currentTimeMillis() + 60_000;
        for (CompletableFuture<Boolean> login : logins) {
            try {
                allIn &= login.get(Math.max(1, deadline - System.currentTimeMillis()), TimeUnit.MILLISECONDS);
            } catch (Exception e) {
                allIn = false;
            }
        }
        if (!allIn) {
            // A login that is still on its way must not leave a user behind on the engine.
            for (int i = 0; i < logins.size(); i++) {
                XmageSession x = sessions.get(i);
                logins.get(i).whenComplete((ok, ex) -> {
                    if (Boolean.TRUE.equals(ok)) {
                        try {
                            x.disconnect();
                        } catch (RuntimeException e) {
                            // already gone
                        }
                    }
                });
            }
            fail("engine_unavailable", "Could not reach the rules engine.");
            return;
        }

        boolean freeform = "freeform".equalsIgnoreCase(lobby.format());
        String gameType = freeform ? "Freeform Unlimited Commander" : "Commander Free For All";
        String deckType = freeform ? "Variant Magic - Freeform Unlimited Commander" : "Variant Magic - Commander";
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
                // The engine's reason names cards of the deck: only its owner reads it.
                String generic = errorJson("deck_refused", s.meta.displayName + "'s deck was refused by the engine.").toString();
                Notice told;
                if (why.isEmpty()) {
                    told = notice(null, null, generic);
                } else {
                    notice(s.meta.id, null, errorJson("deck_refused", "Your deck was refused by the engine: " + table.display(why)).toString());
                    told = notice(null, s.meta.id, generic);
                }
                failWith(told, "deck_refused");
                return;
            }
        }
        if (!owner.session.startMatch(tableId)) {
            fail("engine_refused", "The engine did not start the match: " + owner.session.lastError());
            return;
        }
        stage = Stage.RUNNING;
        long now = System.currentTimeMillis();
        for (Seat s : order) {
            s.absentSince = now;
        }
        System.out.println("[room " + code + "] started: " + order.size() + " seats, " + gameType);
    }

    private static void pause(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** Keeps a message for late browsers and sends it to the ones here now. */
    private Notice notice(String only, String except, String json) {
        Notice n = new Notice(only, except, json);
        notices.add(n);
        for (Seat s : seats.values()) {
            if (n.isFor(s.meta.id)) {
                send(s, json);
            }
        }
        return n;
    }

    private void fail(String errorCode, String message) {
        System.out.println("[room " + code + "] failed: " + errorCode + " " + message);
        failWith(notice(null, null, errorJson(errorCode, message).toString()), errorCode);
    }

    /** The room cannot go on: browsers have been told why (the notice), now everything is closed. */
    private void failWith(Notice told, String errorCode) {
        if (told.only() != null || told.except() != null) {
            System.out.println("[room " + code + "] failed: " + errorCode);
        }
        stage = Stage.FAILED;
        releaseEngine();
        for (Seat s : seats.values()) {
            if (s.client != null) {
                s.client.close(4500, errorCode);
                s.client = null;
                s.meta.connected = false;
            }
        }
        later(10_000, this::dispose);
    }

    // ------------------------------------------------------------------ the lobby's roster

    /**
     * Reads the lobby again (off the room thread) and applies who still sits in it, then runs
     * {@code then} on the room thread. A read that fails changes nothing: the ticket was checked,
     * and a finished lobby answers 409.
     */
    private void refreshRoster(Runnable then) {
        if (!rosterChecks || !lobbyLoaded || rosterBusy || System.currentTimeMillis() - rosterAt < ROSTER_FRESH_MS
                || stage == Stage.OVER || stage == Stage.FAILED || stage == Stage.CLOSED) {
            then.run();
            return;
        }
        rosterBusy = true;
        CompletableFuture.supplyAsync(() -> {
            try {
                return source.fetch(code, 0);
            } catch (Exception e) {
                return null;
            }
        }).whenComplete((fresh, ex) -> run(() -> {
            rosterBusy = false;
            if (fresh != null) {
                rosterAt = System.currentTimeMillis();
                applyRoster(fresh);
            }
            then.run();
        }));
    }

    /** A seat whose player is no longer in the lobby is out of the game: it concedes and takes no browser. */
    private void applyRoster(Lobby fresh) {
        for (Seat s : seats.values()) {
            boolean seated = false;
            for (SeatInfo info : fresh.seats()) {
                if (info.seat() == s.meta.number && java.util.Objects.equals(info.userId(), s.meta.userId)) {
                    seated = true;
                }
            }
            if (!seated && !s.left) {
                s.left = true;
                System.out.println("[room " + code + "] seat " + s.meta.id + " is gone from the lobby");
                if (s.client != null) {
                    s.client.send(errorJson("not_seated", "You left this game.").toString());
                    s.client.close(4403, "not seated");
                    s.client = null;
                    s.meta.connected = false;
                }
            }
            if (s.left && playing() && !s.conceded) {
                log(s.meta.displayName + " left the game.", s.meta.id);
                concede(s);
            }
        }
    }

    // ------------------------------------------------------------------ browsers

    /**
     * Seats a browser. {@code userId} is the ticket's user (null in dev mode, where the name of
     * the made-up seat is taken from the connection instead). The lobby is read again first: a
     * ticket is a snapshot, and its player may have left since.
     */
    public void attach(int seatNumber, String userId, String name, boolean dev, Client client) {
        run(() -> refreshRoster(() -> doAttach(seatNumber, userId, name, dev, client)));
    }

    private void doAttach(int seatNumber, String userId, String name, boolean dev, Client client) {
        lastActivity = System.currentTimeMillis();
        if (stage == Stage.CLOSED || (stage == Stage.FAILED && !lobbyLoaded)) {
            notices.forEach(n -> client.send(n.json()));
            client.close(4500, "room failed");
            return;
        }
        Seat s = seats.get(String.valueOf(seatNumber));
        if (s == null || s.left || (!dev && (s.meta.userId == null || !s.meta.userId.equals(userId)))) {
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

        // The order the protocol asks for: hello, state, the open prompt; everything else after.
        JsonObject hello = new JsonObject();
        hello.addProperty("t", "hello");
        hello.addProperty("protocol", 1);
        hello.addProperty("you", s.meta.id);
        client.send(hello.toString());
        if (stage == Stage.FAILED) {
            notices.stream().filter(n -> n.isFor(s.meta.id)).forEach(n -> client.send(n.json()));
            client.close(4500, "room failed");
            s.client = null;
            s.meta.connected = false;
            return;
        }
        if (s.view != null) {
            sendState(s, true);
            client.send(s.open == null ? Prompts.nullPrompt().toString() : promptMessage(s.open));
        }
        notices.stream().filter(n -> n.isFor(s.meta.id)).forEach(n -> client.send(n.json()));
        if (s.view != null) {
            logs.forEach(client::send);
            if (stage == Stage.OVER && winners != null) {
                client.send(overMessage());
            }
        }
        refreshOthers();
    }

    public void detach(Client client) {
        run(() -> {
            for (Seat s : seats.values()) {
                if (s.client == client) {
                    s.client = null;
                    s.meta.connected = false;
                    s.absentSince = System.currentTimeMillis();
                    refreshOthers();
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
                    case "concede" -> concede(s);
                    case "undo" -> undo(s);
                    case "resync" -> {
                        if (s.view != null) {
                            sendState(s, true);
                            s.client.send(s.open == null ? Prompts.nullPrompt().toString() : promptMessage(s.open));
                        }
                    }
                    default -> { /* unknown t values are ignored, as the protocol asks */ }
                }
            } catch (RuntimeException e) {
                JsonObject err = errorJson("bad_message", "That message could not be used: " + e.getMessage());
                if (s.open != null) {
                    err.addProperty("prompt", s.open.id);
                }
                send(s, err.toString());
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

    private void refreshOthers() {
        for (Seat o : seats.values()) {
            if (o.view != null) {
                sendState(o, false);
            }
        }
    }

    // ------------------------------------------------------------------ concede, absence, undo

    /**
     * Concedes for a seat. XMage acts on a concession only when the player it is waiting for
     * answers, so that player's wait is woken with an answer that changes nothing (an id that
     * names no object); the engine then asks its question again and the open prompt stays.
     */
    private void concede(Seat s) {
        if (!playing() || s.conceded || s.session == null) {
            return;
        }
        s.conceded = true;
        s.pending = null;
        s.autoPay = false;
        if (s.open != null) {
            s.open = null;
            s.engine = null;
            send(s, Prompts.nullPrompt().toString());
        }
        s.session.sendAction(gameId, PlayerAction.CONCEDE, null);
        later(250, () -> {
            if (!playing()) {
                return;
            }
            for (Seat p : seats.values()) {
                if (p != s && p.open != null && p.session != null && wakeIsHarmless(p.open.engine.method())) {
                    p.session.sendUuid(gameId, UUID.randomUUID());
                }
            }
        });
    }

    /**
     * Questions that only loop when they get an id they do not know. The ability and mode
     * pickers are not among them (an unknown id there counts as "none"), so a concession waits
     * behind those until they are answered or their seat times out.
     */
    private static boolean wakeIsHarmless(ClientCallbackMethod m) {
        return switch (m) {
            case GAME_ASK, GAME_SELECT, GAME_TARGET, GAME_PLAY_MANA, GAME_PLAY_XMANA, GAME_GET_AMOUNT, GAME_CHOOSE_PILE -> true;
            default -> false;
        };
    }

    /**
     * Once a second: a seat with no browser passes priority (and keeps its hand) after
     * {@code BRIDGE_ABSENT_PASS_SECONDS}, and concedes after {@code BRIDGE_ABSENT_CONCEDE_SECONDS}.
     */
    private void absenceTick() {
        if (!playing()) {
            return;
        }
        long now = System.currentTimeMillis();
        for (Seat s : seats.values()) {
            if (s.left && !s.conceded) {
                concede(s);
            }
            if (s.client != null || s.conceded) {
                continue;
            }
            long absent = now - s.absentSince;
            if (absent >= config.absentConcedeSeconds() * 1000L) {
                System.out.println("[room " + code + "] seat " + s.meta.id + " away for " + absent / 1000 + " s: conceded");
                log(s.meta.displayName + " was away too long and left the game.", s.meta.id);
                concede(s);
            } else if (absent >= config.absentPassSeconds() * 1000L && s.open != null && s.session != null
                    && now - s.askedAt >= LONG_PASS_SETTLE_MS) {
                if (s.open.kind.equals("priority") || s.open.kind.equals("mulligan")) {
                    closePrompt(s);
                    s.lastWasAct = false;
                    s.session.sendBoolean(gameId, false);       // pass; for a mulligan question "no" keeps the hand
                }
            }
        }
    }

    /** XMage answers an undo that did nothing with silence; the player gets a word instead. */
    private void undo(Seat s) {
        if (!playing() || s.session == null) {
            error(s, "undo_refused", "There is nothing to undo.");
            return;
        }
        // The engine answers with an update either way, so "nothing happened" is read from what
        // the player sees: the same state and the same prompt as before.
        long before = s.stateSeq;
        String promptBefore = s.open == null ? null : s.open.id;
        s.session.sendAction(gameId, PlayerAction.UNDO, null);
        later(UNDO_REPLY_MS, () -> {
            String promptNow = s.open == null ? null : s.open.id;
            if (s.stateSeq == before && java.util.Objects.equals(promptBefore, promptNow)) {
                error(s, "undo_refused", "Nothing was undone.");
            }
        });
    }

    // ------------------------------------------------------------------ engine connection

    /**
     * A seat's engine connection dropped. XMage keeps the user for a while and takes the same
     * name back, re-sending the game and the open question, so one reconnect is tried; if that
     * fails the game cannot go on and the room says so.
     */
    private void engineLost(Seat s, XmageSession x) {
        if (stage != Stage.RUNNING || s.session != x || x.closing() || s.reconnecting) {
            return;
        }
        if (s.engineReconnects >= ENGINE_RECONNECTS_PER_SEAT) {
            engineGone("The engine connection of " + s.meta.displayName + " keeps failing.");
            return;
        }
        s.engineReconnects++;
        s.reconnecting = true;
        System.out.println("[room " + code + "] engine connection of seat " + s.meta.id + " lost: reconnecting (" + s.engineReconnects + ")");
        CompletableFuture.supplyAsync(() ->
                        x.connect(config.xmageHost(), config.xmagePort(), XmageSession.tableStops(config.stopAtOpponentEndStep())))
                .completeOnTimeout(false, 30, TimeUnit.SECONDS)
                .whenComplete((ok, ex) -> run(() -> {
                    s.reconnecting = false;
                    if (stage != Stage.RUNNING || s.session != x) {
                        return;
                    }
                    if (Boolean.TRUE.equals(ok)) {
                        System.out.println("[room " + code + "] engine connection of seat " + s.meta.id + " restored");
                        if (gameId != null) {
                            x.joinGame(gameId);         // the engine sends the game and the open question again
                            if (s == seats.values().iterator().next()) {
                                x.joinGameChat(gameId);
                            }
                        }
                    } else {
                        engineGone("The connection to the rules engine was lost and could not be restored.");
                    }
                }));
    }

    /**
     * The game cannot continue. Every browser gets an error and is closed; no "over" is sent and
     * no result is reported, because nobody won. The lobby stays started on the site, so players
     * who come back begin a new game from the start.
     */
    private void engineGone(String message) {
        System.out.println("[room " + code + "] ENGINE LOST: " + message + " The game is abandoned; no result is reported.");
        failWith(notice(null, null, errorJson("engine_lost", message + " The game cannot continue.").toString()), "engine_lost");
    }

    // ------------------------------------------------------------------ engine to browsers

    /** On XMage's callback thread: only hand over to the room thread. */
    private void onRawCallback(Seat s, XmageSession from, ClientCallback cb) {
        if (cb.getMethod() == ClientCallbackMethod.SHOW_USERMESSAGE && cb.getData() instanceof List<?> lines) {
            StringBuilder sb = new StringBuilder();
            for (Object line : lines) {
                sb.append(line).append(' ');
            }
            s.engineMessages.add(sb.toString().trim());
        }
        run(() -> {
            if (s.session == from) {
                onCallback(s, cb);
            }
        });
    }

    private void onCallback(Seat s, ClientCallback cb) {
        if (stage == Stage.CLOSED || stage == Stage.FAILED) {
            return;
        }
        ClientCallbackMethod method = cb.getMethod();
        Object data = cb.getData();
        s.lastEngine = method + " #" + cb.getMessageId();
        s.callbacks++;
        if (Prompts.isQuestion(method)) {
            if (stage != Stage.RUNNING) {
                return;
            }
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
                    // The winners come with each seat's end info; they are waited for, up to a bound.
                    later(END_INFO_WAIT_MS, this::finishOver);
                }
                s.pending = null;
                s.engine = null;
                s.autoPay = false;
                if (s.open != null) {
                    s.open = null;
                    send(s, Prompts.nullPrompt().toString());
                }
                if (m.getGameView() != null) {
                    view(s, m.getGameView());
                }
                refreshOthers();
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

    private static boolean isMana(EnginePrompt ep) {
        return ep.method() == ClientCallbackMethod.GAME_PLAY_MANA || ep.method() == ClientCallbackMethod.GAME_PLAY_XMANA;
    }

    private void question(Seat s, EnginePrompt ep) {
        s.engine = ep;
        s.askedAt = System.currentTimeMillis();
        GameView gv = ep.view() != null ? ep.view() : s.view;
        if (s.conceded) {
            return;         // the engine is on its way to dropping this seat
        }
        if (s.pending != null) {
            boolean stale = ep.isPriority() || (gv != null && gv.getTurn() != s.pendingTurn);
            if (stale) {
                s.pending = null;
            } else {
                s.sendFailed = false;
                Result r = s.pending.next(Prompts.ask(ep, s.meta.playerId, gv), engine(s));
                if (s.sendFailed) {
                    s.pending = null;
                    present(s, ep);
                    error(s, "engine_unreachable", "The answer did not reach the rules engine. Try again.");
                    return;
                }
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
                        s.answeredSig = null;       // said here; not said again by present()
                        JsonObject e = errorJson("refused", r.error());
                        if (s.answeredPromptId != null) {
                            e.addProperty("prompt", s.answeredPromptId);
                        }
                        send(s, e.toString());
                    }
                }
            }
        }
        if (isMana(ep)) {
            if (s.autoPay) {
                if (autoPayStep(s, ep)) {
                    return;
                }
                // Nothing left to tap that helps: the player pays the rest by hand, or cancels.
                s.autoPay = false;
                s.answeredSig = null;
                JsonObject e = errorJson("mana_unpaid", "The rest could not be paid automatically. Pay it or cancel.");
                if (s.answeredPromptId != null) {
                    e.addProperty("prompt", s.answeredPromptId);
                }
                send(s, e.toString());
            }
        } else if (ep.method() != ClientCallbackMethod.GAME_CHOOSE_ABILITY && ep.method() != ClientCallbackMethod.GAME_CHOOSE_CHOICE) {
            s.autoPay = false;      // a colour or ability choice during payment is asked and the payment goes on
        }
        present(s, ep);
    }

    /**
     * Shows an engine question as a prompt. Three things are settled here:
     * the same question arriving while its prompt is still unanswered keeps that prompt; the
     * same question arriving again after an answer means the engine did not take the answer,
     * which is said once (an {@code error} naming the answered prompt) before the prompt goes
     * out again; and what the engine did not take is no longer offered.
     */
    private void present(Seat s, EnginePrompt ep) {
        if (s.open != null) {
            Prompts.Open same = Prompts.open(table, s.meta.id, ep, s.open.id);
            withoutRefused(s, same);
            if (same.json.equals(s.open.json)) {
                s.open = same;          // asked again, nothing answered in between: the prompt on the table stands
                return;
            }
        }

        String sig = Prompts.signature(ep);
        String refusedFor = isMana(ep) ? "mana" : ep.method() + "|" + Texts.withoutCounter(ep.text());
        // A colour or ability picker in the middle of a payment does not end the payment's memory.
        boolean pickerWhilePaying = "mana".equals(s.refusedFor)
                && (ep.method() == ClientCallbackMethod.GAME_CHOOSE_ABILITY || ep.method() == ClientCallbackMethod.GAME_CHOOSE_CHOICE);
        if (pickerWhilePaying) {
            refusedFor = "mana";
        }
        if (!refusedFor.equals(s.refusedFor)) {
            s.refused.clear();
            s.manaTried.clear();
            s.refusedFor = refusedFor;
            s.repeats = 0;
            s.noCancelFor = null;
        }
        // The same question back after a cancel: the engine has no way out of it. Said once, and
        // the prompt stops offering cancel.
        if (sig.equals(s.cancelledSig)) {
            s.noCancelFor = refusedFor;
            JsonObject e = errorJson("cannot_cancel", "This cannot be cancelled.");
            if (s.cancelledPromptId != null) {
                e.addProperty("prompt", s.cancelledPromptId);
            }
            send(s, e.toString());
        }
        s.cancelledSig = null;
        // A watch for loops of any kind: the log names a question that keeps coming back.
        String asked = ep.method() + "|" + ep.text();
        s.sameAskedCount = asked.equals(s.sameAsked) ? s.sameAskedCount + 1 : 0;
        s.sameAsked = asked;
        if (s.sameAskedCount == 25 || s.sameAskedCount == 250) {
            System.err.println("[room " + code + "] seat " + s.meta.id + " was asked the same question " + s.sameAskedCount
                    + " times in a row: " + ep.method() + " \"" + Texts.plain(ep.text()) + "\"; last answer " + s.lastAnswer);
        }
        boolean watched = ep.method() == ClientCallbackMethod.GAME_TARGET || isMana(ep) || (ep.isPriority() && s.lastWasAct);
        boolean again = watched && sig.equals(s.answeredSig);
        // A source whose own cost could not be paid (a Signet with nothing left to pay its {1}) leads
        // back to the payment it was tapped for, by way of another payment and a cancel.
        String[] tried = isMana(ep) ? s.manaTried.remove(sig) : null;
        if (!again && tried != null) {
            again = true;
            s.lastSent = tried[0];
            s.answeredPromptId = tried[1];
        }
        if (again) {
            s.repeats++;
            // A mana source or pool colour that changed nothing is dropped at once; a pick only
            // the second time, because two different questions can look alike once.
            if (s.lastSent != null && (isMana(ep) || s.repeats >= 2)) {
                s.refused.add(s.lastSent);
            }
            JsonObject e = errorJson("refused", ep.isPriority() ? "That did nothing."
                    : isMana(ep) ? "That cannot pay for this cost." : "The engine did not take that choice.");
            if (s.answeredPromptId != null) {
                e.addProperty("prompt", s.answeredPromptId);
            }
            send(s, e.toString());
        } else {
            s.repeats = 0;
        }
        s.answeredSig = null;
        s.lastSent = null;

        s.open = Prompts.open(table, s.meta.id, ep, s.meta.id + "-" + (++s.prompts));
        withoutRefused(s, s.open);
        if (refusedFor.equals(s.noCancelFor) && s.open.cancellable) {
            s.open.cancellable = false;
            s.open.json.addProperty("cancellable", false);
        }
        promptKinds.merge(s.open.kind, 1, Integer::sum);
        send(s, promptMessage(s.open));
    }

    /** Takes what the engine refused for this question out of the prompt's offers. */
    private static void withoutRefused(Seat s, Prompts.Open open) {
        if (s.refused.isEmpty()) {
            return;
        }
        for (String key : new String[]{"objects", "seats", "payable", "pool"}) {
            if (open.json.has(key) && open.json.get(key).isJsonArray()
                    && (open.kind.equals("pick") || open.kind.equals("mana"))) {
                JsonArray a = open.json.getAsJsonArray(key);
                for (int i = a.size() - 1; i >= 0; i--) {
                    if (s.refused.contains(a.get(i).getAsString())) {
                        a.remove(i);
                    }
                }
            }
        }
        open.offered.removeAll(s.refused);
    }

    private static String promptMessage(Prompts.Open open) {
        return "{\"t\":\"prompt\",\"prompt\":" + open.json + "}";
    }

    private Sequencers.Engine engine(Seat s) {
        return new Sequencers.Engine() {
            @Override
            public void uuid(UUID id) {
                s.lastSent = table.protocolId(id);
                if (!s.session.sendUuid(gameId, id)) {
                    s.sendFailed = true;
                }
            }

            @Override
            public void bool(boolean value) {
                if (!s.session.sendBoolean(gameId, value)) {
                    s.sendFailed = true;
                }
            }
        };
    }

    // ------------------------------------------------------------------ browsers to engine

    private void answer(Seat s, JsonObject m) {
        String id = m.has("id") ? m.get("id").getAsString() : "";
        if (s.open == null || !s.open.id.equals(id) || !playing() || s.session == null) {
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
        s.lastWasAct = false;
        switch (kind) {
            case "pass" -> {
                String until = a.has("until") && !a.get("until").isJsonNull() ? a.get("until").getAsString() : "nextStep";
                GameView gv = ep.view() != null ? ep.view() : s.view;
                boolean stackEmpty = gv == null || gv.getStack().isEmpty();
                switch (until) {
                    // XMage ignores "until the stack is empty" when it already is: that is a plain pass.
                    case "stackEmpty" -> {
                        if (stackEmpty) {
                            deliver(s, () -> x.sendBoolean(gameId, false));
                        } else {
                            closePrompt(s);
                            longPass(s, PlayerAction.PASS_PRIORITY_UNTIL_STACK_RESOLVED);
                        }
                    }
                    case "endOfTurn" -> {
                        closePrompt(s);
                        longPass(s, PlayerAction.PASS_PRIORITY_UNTIL_NEXT_TURN);
                    }
                    case "myTurn" -> {
                        closePrompt(s);
                        longPass(s, PlayerAction.PASS_PRIORITY_UNTIL_MY_NEXT_TURN);
                    }
                    default -> deliver(s, () -> x.sendBoolean(gameId, false));
                }
            }
            case "act" -> {
                UUID object = table.engineId(a.get("object").getAsString());
                GameView gv = ep.view() != null ? ep.view() : s.view;
                // Only what the engine marked as playable for this seat goes to it.
                if (object == null || gv == null || gv.getCanPlayObjects() == null || !gv.getCanPlayObjects().containsObject(object)) {
                    reject(s, "bad_answer", "That cannot be played or used now.");
                    return;
                }
                s.lastWasAct = true;
                deliver(s, () -> x.sendUuid(gameId, object));
            }
            case "mulligan" -> {
                boolean keep = a.get("keep").getAsBoolean();
                deliver(s, () -> x.sendBoolean(gameId, !keep));   // XMage asks "mulligan?", so yes means no keep
            }
            case "yesNo" -> {
                boolean value = a.get("value").getAsBoolean();
                deliver(s, () -> x.sendBoolean(gameId, value));
            }
            case "pick" -> {
                JsonArray raw = a.getAsJsonArray("ids");
                List<UUID> ids = engineIds(raw);
                if (ids == null) {
                    reject(s, "bad_answer", "Unknown id in the pick.");
                    return;
                }
                for (JsonElement e : raw) {
                    if (!open.offered.contains(e.getAsString())) {
                        reject(s, "bad_answer", "That cannot be chosen here.");
                        return;
                    }
                }
                if (ids.size() > open.maxPicks) {
                    reject(s, "bad_answer", "At most " + open.maxPicks + " can be chosen here.");
                    return;
                }
                sequence(s, new Sequencers.Pick(ids, true));     // an answer is the whole pick: the bridge says "done" for the rest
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
                    UUID chosen = ability;
                    deliver(s, () -> x.sendUuid(gameId, chosen));
                } else {
                    boolean known = ep.choice().isKeyChoice() ? ep.choice().getKeyChoices().containsKey(key)
                            : ep.choice().getChoices().contains(key);
                    if (!known) {
                        reject(s, "bad_answer", "That is not one of the options.");
                        return;
                    }
                    deliver(s, () -> x.sendString(gameId, key));
                }
            }
            case "number" -> {
                int value = a.get("value").getAsInt();
                if (value < ep.min() || value > ep.max()) {
                    reject(s, "bad_answer", "The number must be from " + ep.min() + " to " + ep.max() + ".");
                    return;
                }
                deliver(s, () -> x.sendInteger(gameId, value));
            }
            case "mana" -> {
                if (a.has("source") && !a.get("source").isJsonNull()) {
                    String named = a.get("source").getAsString();
                    UUID source = table.engineId(named);
                    if (source == null || !open.offered.contains(named)) {
                        reject(s, "bad_answer", "That cannot pay for this cost.");
                        return;
                    }
                    s.manaTried.put(Prompts.signature(ep), new String[]{named, open.id});
                    deliver(s, () -> x.sendUuid(gameId, source));
                    s.lastSent = named;
                } else if (a.has("pool") && !a.get("pool").isJsonNull()) {
                    String letter = a.get("pool").getAsString();
                    ManaType type = manaType(letter);
                    boolean inPool = false;
                    for (JsonElement e : open.json.getAsJsonArray("pool")) {
                        inPool |= e.getAsString().equals(letter);
                    }
                    if (type == null || !inPool) {
                        reject(s, "bad_answer", "That mana cannot pay for this cost.");
                        return;
                    }
                    deliver(s, () -> x.sendManaType(gameId, s.meta.playerId, type));
                    s.lastSent = letter;
                } else if (ep.method() == ClientCallbackMethod.GAME_PLAY_XMANA) {
                    deliver(s, () -> x.sendBoolean(gameId, false));       // XMage's "done" for an X payment
                } else {
                    // "done": XMage has no such answer while a cost is unpaid, so the bridge taps for the rest.
                    if (open.offered.isEmpty()) {
                        reject(s, "mana_unpaid", "Nothing here can pay the rest. Cancel to take the spell back.");
                        return;
                    }
                    closePrompt(s);
                    s.autoPay = true;
                    s.autoPaySteps = 0;
                    s.answeredSig = null;
                    if (!autoPayStep(s, ep)) {
                        s.autoPay = false;
                        reopen(s, open, "mana_unpaid", "The rest could not be paid automatically. Pay it or cancel.");
                    }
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
                deliver(s, () -> x.sendBoolean(gameId, pile == 0));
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
                deliver(s, () -> x.sendString(gameId, sb.toString()));
            }
            default -> reject(s, "bad_answer", "Unknown answer kind.");
        }
    }

    /**
     * "Pay the rest": taps one source per engine question, the least flexible first (a basic land
     * before a land of two colours before one of any colour), until the engine stops asking. A
     * source that changes nothing is skipped. Returns false when nothing is left to tap; the
     * player then pays by hand or cancels, and a cancel takes the whole spell back, taps included.
     */
    private boolean autoPayStep(Seat s, EnginePrompt ep) {
        if (++s.autoPaySteps > AUTO_PAY_MAX_STEPS || s.session == null) {
            return false;
        }
        String sig = Prompts.signature(ep);
        if (!"mana".equals(s.refusedFor)) {
            s.refused.clear();
            s.manaTried.clear();
            s.refusedFor = "mana";
        }
        if (sig.equals(s.answeredSig) && s.lastSent != null) {
            s.refused.add(s.lastSent);          // the last source changed nothing
        }
        String[] tried = s.manaTried.remove(sig);
        if (tried != null) {
            s.refused.add(tried[0]);            // back at the same payment by way of another one: it did not help
        }
        Prompts.Open probe = Prompts.open(table, s.meta.id, ep, "auto");
        withoutRefused(s, probe);
        GameView gv = ep.view() != null ? ep.view() : s.view;
        String best = null;
        int bestScore = Integer.MAX_VALUE;
        for (String id : probe.offered) {
            UUID object = table.engineId(id);
            int score = object == null || gv == null ? Integer.MAX_VALUE - 1 : Prompts.manaFlexibility(gv, object);
            if (score < bestScore) {
                best = id;
                bestScore = score;
            }
        }
        if (best == null) {
            return false;
        }
        s.engine = null;
        s.answeredSig = sig;
        s.lastSent = best;
        s.manaTried.put(sig, new String[]{best, s.answeredPromptId});
        if (!s.session.sendUuid(gameId, table.engineId(best))) {
            return false;
        }
        return true;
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
            later(wait, send);
        }
    }

    /** Starts a whole answer that the engine takes in steps. */
    private void sequence(Seat s, Sequencer seq) {
        Prompts.Open open = s.open;
        GameView gv = open.engine.view() != null ? open.engine.view() : s.view;
        s.sendFailed = false;
        Result r = seq.start(Prompts.ask(open.engine, s.meta.playerId, gv), engine(s));
        if (s.sendFailed) {
            reject(s, "engine_unreachable", "The answer did not reach the rules engine. Try again.");
            return;
        }
        switch (r.outcome()) {
            case WAIT -> {
                s.pending = seq;
                s.pendingTurn = gv == null ? 0 : gv.getTurn();
                String sent = s.lastSent;
                closePrompt(s);
                s.lastSent = sent;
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
        if (s.open == null || !s.open.id.equals(id) || !playing() || s.session == null) {
            return;
        }
        cancelOpen(s);
    }

    /** Backs out of the open prompt where XMage has a way to. */
    private void cancelOpen(Seat s) {
        Prompts.Open open = s.open;
        EnginePrompt ep = open.engine;
        XmageSession x = s.session;
        if (!open.cancellable) {
            reject(s, "cannot_cancel", "This cannot be cancelled.");
            return;
        }
        switch (open.kind) {
            case "mana", "pick" -> {
                s.pending = null;
                s.autoPay = false;
                String sig = Prompts.signature(ep);
                s.lastAnswer = open.id + " cancel";
                deliver(s, () -> x.sendBoolean(gameId, false));
                s.answeredSig = null;
                s.cancelledSig = sig;       // the same question back means the engine has no way out of it
                s.cancelledPromptId = open.id;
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
                    UUID key = cancelKey;
                    deliver(s, () -> x.sendUuid(gameId, key));
                } else {
                    deliver(s, () -> x.sendString(gameId, null));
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
        if (s.open != null) {
            s.answeredSig = Prompts.signature(s.open.engine);
            s.answeredPromptId = s.open.id;
            s.lastSent = null;
        }
        s.open = null;
        s.engine = null;
        send(s, Prompts.nullPrompt().toString());
    }

    /** Closes the prompt and sends the answer; when the engine cannot be reached the prompt comes back with an error. */
    private void deliver(Seat s, BooleanSupplier send) {
        Prompts.Open open = s.open;
        closePrompt(s);
        boolean ok;
        try {
            ok = send.getAsBoolean();
        } catch (RuntimeException e) {
            ok = false;
        }
        if (!ok) {
            reopen(s, open, "engine_unreachable", "The answer did not reach the rules engine. Try again.");
        }
    }

    private void reopen(Seat s, Prompts.Open open, String errorCode, String message) {
        s.open = open;
        s.engine = open.engine;
        s.answeredSig = null;
        reject(s, errorCode, message);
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

    /**
     * The game is over and the winners are known (every seat's end info arrived, or the wait for
     * it ran out): browsers get "over", the engine is released, the result goes to the site.
     */
    private void finishOver() {
        if (stage != Stage.OVER || winners != null) {
            return;
        }
        winners = new ArrayList<>();
        List<Integer> numbers = new ArrayList<>();
        long reported = seats.values().stream().filter(x -> x.endInfo).count();
        boolean complete = reported == seats.size();
        if (!complete && seats.values().stream().noneMatch(x -> x.won)) {
            // No end info named a winner: read it from the last state, where everyone else has left.
            Set<String> stillIn = new HashSet<>();
            for (Seat s : seats.values()) {
                if (s.view != null) {
                    for (PlayerView p : s.view.getPlayers()) {
                        String seat = table.seatOfPlayer(p.getPlayerId());
                        if (seat != null && !p.hasLeft()) {
                            stillIn.add(seat);
                        }
                    }
                    break;
                }
            }
            if (stillIn.size() == 1) {
                seats.get(stillIn.iterator().next()).won = true;
            }
        }
        for (Seat s : seats.values()) {
            if (s.won) {
                winners.add(s.meta.id);
                numbers.add(s.meta.number);
            }
        }
        broadcast(overMessage());
        System.out.println("[room " + code + "] over, winners " + winners + (complete ? "" : " (end info from " + reported + " of "
                + seats.size() + " seats after " + END_INFO_WAIT_MS / 1000 + " s)") + ", prompt kinds seen " + promptKinds);
        releaseEngine();
        report(numbers, 0, System.currentTimeMillis());
        // The final state stays readable for late reconnects (and the result is retried), then the room goes.
        later(Math.max(10, config.resultRetryMinutes() + 1) * 60_000L, this::dispose);
    }

    /** Tells the site who won; tried again with growing pauses for BRIDGE_RESULT_RETRY_MINUTES. */
    private void report(List<Integer> numbers, int attempt, long since) {
        CompletableFuture.runAsync(() -> {
            try {
                source.finished(code, numbers);
                System.out.println("[room " + code + "] result reported: winners (seat numbers) " + numbers
                        + (attempt == 0 ? "" : " after " + (attempt + 1) + " tries"));
            } catch (LobbySource.Refused e) {
                System.err.println("[room " + code + "] RESULT NOT RECORDED, the site refused it: " + e.getMessage()
                        + "; winners (seat numbers) " + numbers);
            } catch (Exception e) {
                int pause = RESULT_RETRY_SECONDS[Math.min(attempt, RESULT_RETRY_SECONDS.length - 1)];
                long used = System.currentTimeMillis() - since;
                if (used + pause * 1000L > config.resultRetryMinutes() * 60_000L) {
                    System.err.println("[room " + code + "] RESULT NOT RECORDED after " + (attempt + 1) + " tries in " + used / 1000
                            + " s: " + e.getMessage() + "; winners (seat numbers) " + numbers);
                    return;
                }
                System.err.println("[room " + code + "] could not report the result (try " + (attempt + 1) + "): " + e.getMessage()
                        + "; again in " + pause + " s");
                later(pause * 1000L, () -> report(numbers, attempt + 1, since));
            }
        });
    }

    private void housekeeping() {
        if (stage == Stage.RUNNING) {
            for (Seat s : seats.values()) {
                if (s.session != null && !s.reconnecting) {
                    s.session.ping();
                }
            }
            refreshRoster(() -> { });       // someone may have left the lobby without the bridge hearing of it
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

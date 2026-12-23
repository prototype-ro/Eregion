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
    /** A long pass with no sign of having been taken is sent again after this long, at most this often. */
    private static final long LONG_PASS_RESEND_MS = 1_000;
    private static final int LONG_PASS_RESENDS = 2;
    private static final int PRESENCE_MAX_CHARS = 2048;
    /** After GAME_OVER: how long to wait for every seat's end info before the winners are read from what arrived. */
    private static final long END_INFO_WAIT_MS = 15_000;
    /** After a log line says a player lost or quit: how long the engine's GAME_OVER is waited for. */
    private static final long OVER_BY_LOG_WAIT_MS = 10_000;
    /** After an engine reconnect: how long to wait for the engine to send the game again. */
    private static final long REJOIN_WAIT_MS = 20_000;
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
        /** The type line of each card in {@code deck}, worked out at the first long choice (null until then). */
        List<String> deckTypeLines;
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
        /** Keeps an engine view that comes late from replacing a newer one (see ViewGuard). */
        final ViewGuard guard = new ViewGuard();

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
        /** The trigger order the player gave, still to go on the stack: XMage asks again after each trigger's targets. */
        List<UUID> triggerOrder;
        /** The seat's own spells and abilities seen on the stack, to tell when one has left it. */
        final Set<UUID> ownOnStack = new HashSet<>();
        /** The last question a pending sequence answered, and how many times in a row it came back unchanged. */
        String pendingSig;
        int pendingSame;

        boolean autoPay;
        /** The payment in progress was asked for by the player (a mana answer with done), not started by the bridge. */
        boolean autoPayAsked;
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
        /** The game log said this player lost or quit the match. */
        boolean outByLog;

        long presenceSecond;
        int presenceCount;

        /** This viewer's names for face-down cards it may not look at (see FaceAlias). */
        final FaceAlias alias = new FaceAlias();
        final Cooldown resync = new Cooldown(Cooldown.RESYNC_MS);
        /** The heartbeat of the browser attached now (see Beat). */
        final Beat beat = new Beat();
        /** Since when a question has been in front of the seat with no sign of life from its player (ms), 0 = none is. */
        long unansweredSince;
        /** When another player first nudged the seat about that (ms), 0 = not nudged. See Away. */
        long nudgedAt;

        /** The opening hand (see Mulligans): where this seat is, and an engine question held until the player has decided. */
        final Mulligans.Seat mull = new Mulligans.Seat();
        EnginePrompt mullHeld;
        /** A request from another player (a rollback vote) shown as a yes or no question, above any other prompt. */
        Request request;
        int requests;
        /** The ability chosen with an act: XMage's picker for the object is answered with it. */
        UUID wantAbility;
        /** The object last acted on or tapped for mana (protocol id): the source of the mana colour choice that follows. */
        String manaSource;
        /** The card picked for an opening-hand action (protocol id): the source of the question about it that follows. */
        String openingPick;
        /** Hold (the table's switch, see Flow): asked at every priority, until the seat's own next first main phase. */
        boolean hold;
        /** The engine has every stop on for this seat (XmageSession.tableStops) rather than the hidden steps' skips. */
        boolean allStops = !SMART_PASS;
        /** The turn of the seat's last view, and of its own first main phase seen last (0 before the first). */
        int turnSeen;
        int mainSeenTurn;
        /** Where an older table's long pass ends: the seat is asked there, though the rule would pass. */
        Flow.Stop stopAt;
        /** End turn was pressed where Attack was offered, in this turn: its attackers question is answered with none, once. */
        int noAttackTurn = -1;
        /** "OK to all": the stack when the seat said it. Its priorities are passed until something not in here is on the stack. */
        Set<UUID> okToAll;
        /** The turn and step in which the seat passed a combat prompt: it is asked once at each such point. */
        String combatAsked;
        /** The table's "auto pay mana" switch, as last sent. Off: every payment is asked. */
        boolean payAuto = true;
        /** The modes still to give XMage for a "choose one or more" the player answered at once. */
        java.util.Deque<UUID> modeQueue;
        /**
         * Between an act and the end of that cast or activation: the questions are part of casting or activating (and
         * can be backed out of). Ends at the next priority, or as soon as anything else is put on the stack above the
         * spell or ability being cast (a triggered ability: its questions are not part of the cast).
         */
        boolean activating;
        /** The stack when the seat acted, and the spell or ability that act put on it (null until it is seen). */
        Set<UUID> stackAtAct = Set.of();
        UUID castId;
        /** The player cancelled a cast at a pick XMage counts as done: the payment that follows is refused for them. */
        boolean backingOut;
        /** The question the back-out last answered: the same one back means XMage has no way out of it. */
        String backOutSig;
        /** The player holds priority after their next spell or ability (XMage's HOLD_PRIORITY); kept until the player
         * answers a priority prompt shown while held. */
        boolean holdNext;

        Seat(SeatMeta meta) {
            this.meta = meta;
        }
    }

    /** XMage's request dialog as a yesNo prompt: yes gives its first button's action, no its second. */
    private record Request(String id, JsonObject json, mage.view.UserRequestMessage message, ManualAsk manual) {
        Request(String id, JsonObject json, mage.view.UserRequestMessage message) {
            this(id, json, message, null);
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
    /** When a player last did anything, when the engine last said anything, when a browser was last attached (ms). */
    private long lastActivity = System.currentTimeMillis();
    private long lastEngineAt = System.currentTimeMillis();
    private long lastBrowserAt = System.currentTimeMillis();
    private List<String> winners;
    /** The lobbies whose game began on this bridge (null: not kept, as in tests). */
    private final LostGames lostGames;
    private final Nudges nudges = new Nudges();
    private final ManualAskLimit manualAsks = new ManualAskLimit();
    /**
     * Passing as on MTGO and Arena (after your own spell, ability or trigger; with nothing to respond with). On unless
     * BRIDGE_SMART_PASS=off, which brings back XMage asking every time (for QA comparisons, or if it ever misjudges).
     */
    static final boolean SMART_PASS = !"off".equalsIgnoreCase(System.getenv().getOrDefault("BRIDGE_SMART_PASS", "on"));
    /** Opening hands: one free mulligan in a game of three or more (set when the game is set up). */
    private Mulligans mulligans = new Mulligans(0);
    /** Priorities passed because the seat had nothing to respond with (for the log at the end). */
    private int noResponsePasses;
    /** Priorities passed on an empty stack in a step the seat is not asked in (hidden steps). */
    private int stepPasses;
    private boolean pregameChanged;
    /** A token picture arrived from Scryfall: the states are sent again. */
    private final Runnable artArrived = () -> run(this::refreshOthers);
    private boolean lobbyLoaded;
    private boolean rosterBusy;

    // ---- social (chat, spectators, rematch): see Social.java; the hooks below are marked "social:" ----
    private final Social social = new Social(new Social.Host() {
        @Override public String code() { return code; }
        @Override public void toSeat(String seatId, String json) {
            Seat s = seats.get(seatId);
            if (s != null) send(s, json);
        }
        @Override public List<String> seatIds() { return new ArrayList<>(seats.keySet()); }
        @Override public String seatName(String seatId) { Seat s = seats.get(seatId); return s == null ? "" : s.meta.displayName; }
        @Override public boolean over() { return stage == Stage.OVER && winners != null; }
        @Override public String overJson() { return over() ? overMessage() : null; }
        @Override public List<String> logs() { return new ArrayList<>(logs); }
        @Override public String rematchLobby() throws Exception { return source.rematch(code); }
        @Override public void post(Runnable task) { run(task); }
    });

    /** social: a browser that watches the game; it never takes a seat. */
    public void watch(String userId, String name, Client client) {
        run(() -> {
            if (stage == Stage.CLOSED || stage == Stage.FAILED) {
                client.close(4500, "room closed");
                return;
            }
            social.watch(client, name, userId);
        });
    }

    public Room(String code, Config config, LobbySource source, Consumer<Room> onClosed) {
        this(code, config, source, onClosed, null);
    }

    public Room(String code, Config config, LobbySource source, Consumer<Room> onClosed, LostGames lostGames) {
        this.lostGames = lostGames;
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
                j.addProperty("staleViewsDropped", s.guard.dropped());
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
            // A lobby whose game already began has lost its room (the engine failed, an idle close, a restart): no new
            // game is dealt in its place. Never in dev mode, where the same made-up lobby is played again and again.
            if (rosterChecks && LostGames.lost(lostGames != null && lostGames.begunHere(code, System.currentTimeMillis()),
                    lobby.gameBegunAt())) {
                fail(LostGames.ERROR, LostGames.MESSAGE);
                return;
            }
            social.aliasing(config.faceAlias());
            Set<String> names = new HashSet<>();
            for (SeatInfo info : lobby.seats()) {
                DeckExport deck = lobby.decks().get(info.seat());
                SeatMeta meta = new SeatMeta(info.seat(), info.userId(), info.displayName(),
                        Texts.legalUserName(info.displayName(), names),
                        deck == null ? null : deck.sleeve(), deck == null ? null : deck.playmat());
                table.add(meta);
                seats.put(meta.id, new Seat(meta));
            }
            // manual: the host's rule level, fixed for the game; strict unless the engine has the manual extension.
            manualLevel = config.manualEngine() ? Manual.Level.of(lobby.ruleLevel()) : Manual.Level.STRICT;
            lobbyLoaded = true;
            run(this::setUpGame);
        });
        table.tokenArt.listen(artArrived);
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
                    x.connect(config.xmageHost(), config.xmagePort(), stops(!SMART_PASS))));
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
        String gameType = gameType(freeform, order.size());
        String deckType = freeform ? "Variant Magic - Freeform Unlimited Commander" : "Variant Magic - Commander";
        int free = freeMulligans(order.size());
        mulligans = new Mulligans(free);
        Seat owner = order.get(0);
        TableView view;
        try {
            view = owner.session.createTable("Eregion " + code, gameType, deckType,
                    Collections.nCopies(order.size(), PlayerType.HUMAN), free);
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
        if (lostGames != null && rosterChecks) {
            lostGames.begun(code, now);
        }
        if (rosterChecks) {
            // The site is told too, so that it can say so after this bridge restarts (see LostGames).
            // Tried again for a minute when the site does not answer; off this thread.
            LostGames.tellSite(source, code);
        }
        System.out.println("[room " + code + "] started: " + order.size() + " seats, " + gameType);
    }

    /**
     * XMage's game type for the table. Two players play "Commander Two Player Duel": the same Commander rules (40
     * life, the command zone, commander tax, 21 commander damage with the "Variant Magic - Commander" deck type) and
     * the starting player skips the first draw (CR 103.8a), which "Commander Free For All" never does. Three or more
     * play the free-for-all, where nobody skips it (103.8c). The freeform game type already tells the two apart itself.
     */
    static String gameType(boolean freeform, int seats) {
        if (freeform) {
            return "Freeform Unlimited Commander";
        }
        return seats == 2 ? "Commander Two Player Duel" : "Commander Free For All";
    }

    /** CR 103.5c: in a game of three or more players the first mulligan does not count. */
    static int freeMulligans(int seats) {
        return seats > 2 ? 1 : 0;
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
        if (told.only() == null && told.except() == null) {
            social.broadcast(told.json());               // social: spectators are told why, then closed
        }
        social.closeAll(4500, errorCode);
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
        lastBrowserAt = System.currentTimeMillis();
        s.beat.attached(lastBrowserAt);
        alive(s);       // a browser that opens is a player who is here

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
            send(s, promptNow(s));
            client.send(flowMessage(s.hold));       // the table's Hold switch, as the bridge has it
        }
        notices.stream().filter(n -> n.isFor(s.meta.id)).forEach(n -> client.send(n.json()));
        if (s.view != null) {
            logs.forEach(client::send);
            if (stage == Stage.OVER && winners != null) {
                client.send(overMessage());
            }
        }
        social.attached(s.meta.id);                      // social: the talk so far, who watches, the rematch
        refreshOthers();
    }

    public void detach(Client client) {
        run(() -> {
            social.unwatch(client);                      // social: a spectator left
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
        message(client, json, () -> { });
    }

    /** {@code after} runs once the message has been dealt with (the connection's count of waiting messages, see InboundLimit). */
    public void message(Client client, String raw, Runnable after) {
        run(() -> {
            try {
                handle(client, raw);
            } finally {
                after.run();
            }
        });
    }

    /**
     * Messages that show a player is at the table: an answer, a cancel, a switch, an action by hand, a line of chat.
     * Not the ones a page sends by itself (resync, beat, the pointer, its settings on connecting).
     */
    static boolean signOfLife(String t) {
        return switch (t) {
            case "answer", "cancel", "concede", "undo", "stopPassing", "flow", "hold", "rollback", "manual", "chat" -> true;
            default -> false;
        };
    }

    /** The seat's player is here: what the bridge counted against the seat's silence starts again. */
    private void alive(Seat s) {
        s.unansweredSince = 0;
        s.nudgedAt = 0;
        lastActivity = System.currentTimeMillis();
    }

    private void handle(Client client, String raw) {
        {
            Seat s = seatOf(client);
            if (s == null) {
                social.fromSpectator(client, raw);     // social: a spectator may chat and resync, nothing else
                return;
            }
            // What the table calls a face-down card it may not look at is the bridge's alias for it (FaceAlias).
            String json = config.faceAlias() ? s.alias.in(raw) : raw;
            JsonObject m;
            try {
                m = JsonParser.parseString(json).getAsJsonObject();
            } catch (RuntimeException e) {
                error(s, "bad_message", "Not a JSON object.");
                return;
            }
            String t = m.has("t") && m.get("t").isJsonPrimitive() ? m.get("t").getAsString() : "";
            s.beat.heard(System.currentTimeMillis(), t.equals("beat"));
            // A beat with here: true is the player saying "I am here" (the table's answer to a nudge).
            if (signOfLife(t) || (t.equals("beat") && m.has("here") && m.get("here").isJsonPrimitive() && m.get("here").getAsBoolean())) {
                alive(s);
            }
            if (t.equals("beat")) {
                send(s, "{\"t\":\"beat\"}");          // the table hears the bridge is there too
                return;
            }
            if (Social.handles(t)) {                    // social: chat, listen, rematch
                social.fromSeat(s.meta.id, m);
                return;
            }
            if (t.equals("presence")) {
                presence(s, m);
                return;
            }
            Prompts.Open openBefore = s.open;
            try {
                switch (t) {
                    case "answer" -> answer(s, m);
                    case "cancel" -> cancel(s, m);
                    case "concede" -> concede(s);
                    case "undo" -> undo(s);
                    case "resync" -> {
                        // A whole state mapped and sent: not more often than a table can need it.
                        if (s.view != null && s.resync.allow(System.currentTimeMillis())) {
                            sendState(s, true);
                            send(s, promptNow(s));
                        }
                    }
                    case "nudge" -> nudge(s, m);
                    case "stopPassing" -> cancelLongPasses(s);
                    case "flow" -> setHold(s, m.has("hold") && m.get("hold").isJsonPrimitive() && m.get("hold").getAsBoolean());
                    case "hold" -> {
                        s.holdNext = m.has("on") && m.get("on").getAsBoolean();
                        playerAction(s, s.holdNext ? PlayerAction.HOLD_PRIORITY : PlayerAction.UNHOLD_PRIORITY, null);
                        // The open priority prompt says it: a table does not pass a held priority for the player.
                        if (s.open != null && s.open.kind.equals("priority")) {
                            s.open.json.addProperty("held", s.holdNext);
                            if (s.request == null) {
                                send(s, promptMessage(s.open));
                            }
                        }
                    }
                    case "autoPass" -> { /* an older table's setting: passing is the bridge's rule now (see Flow), always on */ }
                    case "autoPay" -> s.payAuto = !m.has("on") || m.get("on").getAsBoolean();
                    case "rollback" -> rollback(s, m);
                    case "manual" -> manual(s, m);                      // manual: see "manual actions" below
                    default -> { /* unknown t values are ignored, as the protocol asks */ }
                }
            } catch (RuntimeException e) {
                badMessage(s, t, openBefore, e);
            }
        }
    }

    /**
     * A message from the seat made the bridge fail (an answer with a field missing or of the wrong kind). The seat is
     * told, and an answer or cancel gets its prompt back: the one still open, or the one the failed handler had
     * already closed, since the engine still waits for it. Without that the table would show no question while the
     * engine waits for one.
     */
    private void badMessage(Seat s, String t, Prompts.Open openBefore, RuntimeException e) {
        boolean aboutPrompt = t.equals("answer") || t.equals("cancel");
        if (aboutPrompt) {
            Prompts.Open back = Prompts.openAfterFailure(openBefore, s.open, s.engine != null);
            if (back != s.open) {
                s.open = back;
                s.engine = back.engine;
                s.pending = null;
                s.autoPay = false;
                s.answeredSig = null;
            }
        }
        System.err.println("[room " + code + "] seat " + s.meta.id + " sent a " + t + " the bridge could not use: " + e);
        JsonObject err = errorJson("bad_message", "That message could not be used"
                + (e.getMessage() == null ? "." : ": " + e.getMessage()));
        if (s.open != null) {
            err.addProperty("prompt", s.open.id);
        }
        send(s, err.toString());
        if (aboutPrompt) {
            send(s, promptNow(s));      // the question the seat has now, so the table is never left without it
        }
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
        boolean shown = s.open != null || s.request != null || mulliganPrompt(s) != null;
        mulligans.finish(s.mull);
        s.mullHeld = null;
        s.request = null;
        if (shown) {
            s.open = null;
            s.engine = null;
            send(s, Prompts.nullPrompt().toString());
        }
        if (lastStanding(s)) {
            // Everyone else has already conceded or lost: the game is this seat's and the engine is ending it.
            // Conceding too would turn that win into a draw, and a drawn one-game match waits in XMage for a next
            // game, holding one of its game threads (stage-1 release QA: two concessions at once at the mulligan).
            System.out.println("[room " + code + "] seat " + s.meta.id + " conceded after everyone else: not sent to the engine");
            return;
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

    /** True when every other seat has conceded or lost (by the game log): this seat is the one left in the game. */
    private boolean lastStanding(Seat s) {
        return seats.values().stream().filter(x -> x != s).allMatch(x -> x.conceded || x.outByLog);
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
     * Once a second, for every seat that is away (no browser, or nudged and silent: see Away): it passes priority
     * after {@code BRIDGE_ABSENT_PASS_SECONDS}; after 60 s (or that time, if longer) it keeps its opening hand, its
     * questions that have a harmless answer get it and a vote asked of it is refused; and it concedes after
     * {@code BRIDGE_ABSENT_CONCEDE_SECONDS}. Also here: the heartbeat watch and the clock of unanswered questions.
     */
    private void absenceTick() {
        long now = System.currentTimeMillis();
        boolean anyBrowser = social.spectatorCount() > 0;
        for (Seat s : seats.values()) {
            if (s.client != null && s.beat.missed(now)) {
                beatMissed(s, now);
            }
            anyBrowser |= s.client != null;
        }
        if (anyBrowser) {
            lastBrowserAt = now;
        }
        if (!playing()) {
            return;
        }
        long passMs = config.absentPassSeconds() * 1000L;
        long declineMs = Away.declineMs(config.absentPassSeconds());
        for (Seat s : seats.values()) {
            if (s.left && !s.conceded) {
                concede(s);
            }
            if (s.conceded) {
                continue;
            }
            trackWait(s, now);
            Away.State away = away(s, now);
            if (away == null) {
                continue;
            }
            long absent = now - away.since();
            if (now - away.concedeFrom() >= config.absentConcedeSeconds() * 1000L) {
                System.out.println("[room " + code + "] seat " + s.meta.id + " away for " + absent / 1000 + " s: conceded");
                log(s.meta.displayName + " was away too long and left the game.", s.meta.id);
                concede(s);
                continue;
            }
            if (s.request != null && s.request.manual() == null && absent >= declineMs) {
                refuseForAway(s);       // a vote asked of an away seat never ends otherwise
            }
            if (absent >= declineMs && s.open == null && s.session != null
                    && (s.mull.phase == Mulligans.Phase.OFFERED || s.mull.phase == Mulligans.Phase.BOTTOM_OFFERED)) {
                // Away as long as an answer is given for them: the hand is kept, the first cards go to the bottom.
                JsonObject a = new JsonObject();
                if (s.mull.phase == Mulligans.Phase.OFFERED) {
                    a.addProperty("kind", "mulligan");
                    a.addProperty("keep", true);
                    answerMulligan(s, s.mull.offerId, a);
                } else {
                    a.addProperty("kind", "pick");
                    JsonArray ids = new JsonArray();
                    handIds(s).stream().limit(mulligans.bottomCount(s.mull)).forEach(ids::add);
                    a.add("ids", ids);
                    answerMulligan(s, s.mull.bottomId, a);
                }
            } else if (absent >= passMs && s.open != null && s.session != null && now - s.askedAt >= LONG_PASS_SETTLE_MS) {
                if (s.open.kind.equals("priority") || (s.open.kind.equals("mulligan") && absent >= declineMs)) {
                    closePrompt(s);
                    s.lastWasAct = false;
                    s.session.sendBoolean(gameId, false);       // pass; for a mulligan question "no" keeps the hand
                } else if (absent >= declineMs && !s.open.kind.equals("mulligan")) {
                    declineForAbsent(s);
                }
            }
        }
    }

    /** Whether the seat is away now (see Away.state), or null. */
    private Away.State away(Seat s, long now) {
        return Away.state(s.client != null, s.absentSince, s.unansweredSince, s.nudgedAt, now, config.nudgeAwaySeconds() * 1000L);
    }

    /** Whether something is asked of the seat's player now: an engine question, another player's request, the opening hand. */
    private boolean waitedOn(Seat s) {
        return s.open != null || s.request != null || mulliganPrompt(s) != null;
    }

    /**
     * Keeps since when the seat has had a question in front of it. It starts with a question and ends with a sign of
     * life from the player (alive), or, for a seat nobody nudged, when nothing is asked of it any more. A nudged seat
     * keeps it while the bridge answers for it, as a seat without a browser keeps its absence.
     */
    private void trackWait(Seat s, long now) {
        boolean waited = waitedOn(s);
        if (waited && s.unansweredSince == 0) {
            s.unansweredSince = now;
        } else if (!waited && s.nudgedAt == 0) {
            s.unansweredSince = 0;
        }
    }

    /** The table's heartbeat stopped (see Beat): the connection is dead, and the seat is away since it was last heard. */
    private void beatMissed(Seat s, long now) {
        Client dead = s.client;
        System.out.println("[room " + code + "] seat " + s.meta.id + ": no heartbeat for " + (now - s.beat.heardAt()) / 1000 + " s, connection closed");
        dead.send(errorJson(Beat.ERROR, "The connection to your table went quiet. Reconnecting.").toString());
        dead.close(Beat.CLOSE_CODE, Beat.ERROR);
        s.client = null;
        s.meta.connected = false;
        s.absentSince = s.beat.heardAt();
        refreshOthers();
    }

    /**
     * A player says the table is waiting on another seat ({@code { t: "nudge", seat }}). The seat's table is told
     * ({@code nudged}); if its question then stays unanswered for the nudge time in all, the away rule answers for
     * it although its browser is connected.
     */
    private void nudge(Seat from, JsonObject m) {
        String target = m.has("seat") && m.get("seat").isJsonPrimitive() ? m.get("seat").getAsString() : null;
        Seat to = target == null ? null : seats.get(target);
        long now = System.currentTimeMillis();
        boolean known = to != null && !to.conceded && !to.left && playing();
        Nudges.Verdict v = nudges.check(from.meta.id, target, known, known && waitedOn(to), now);
        if (v != Nudges.Verdict.OK) {
            error(from, "nudge_refused", Nudges.message(v));
            return;
        }
        trackWait(to, now);
        if (to.nudgedAt == 0) {
            to.nudgedAt = now;
        }
        JsonObject n = new JsonObject();
        n.addProperty("t", "nudged");
        n.addProperty("by", from.meta.id);
        // How long the player has before the bridge starts answering for the seat.
        n.addProperty("awayInMs", Math.max(0, Away.awayAt(to.unansweredSince, to.nudgedAt, config.nudgeAwaySeconds() * 1000L) - now));
        send(to, n.toString());
        log(from.meta.displayName + " nudges " + to.meta.displayName + ".", from.meta.id);
    }

    /**
     * A request shown to an away seat (a rollback vote) is answered with its "no", and the asker is told: XMage
     * waits for every player's vote, so one away seat would keep the request open for good.
     */
    private void refuseForAway(Seat s) {
        Request r = s.request;
        s.request = nextRequest(s);
        send(s, promptNow(s));
        PlayerAction action = r.message().getButton2Action();
        if (action != null && s.session != null && gameId != null) {
            s.session.sendAction(gameId, action, r.message().getRelatedUserId());
        }
        boolean rollback = r.message().getButton1Action() == PlayerAction.ADD_PERMISSION_TO_ROLLBACK_TURN;
        String told = s.meta.displayName + " is away: " + (rollback ? "the rollback was refused." : "the request was refused.");
        System.out.println("[room " + code + "] seat " + s.meta.id + " away: request " + r.id() + " refused for it");
        log(told, s.meta.id);
        String asker = table.seatOfName(r.message().getRelatedUserName());
        if (asker != null && seats.get(asker) != null) {
            error(seats.get(asker), rollback ? "rollback_refused" : "request_refused", told);
        }
    }

    /**
     * An away seat's question that has a "none" answer gets it, so the table is not held up until the seat is
     * conceded for: no attackers, no blockers, nothing picked or chosen where nothing is allowed. A yes or no
     * question gets what Away.yesNo says: yes to the commander's way back to the command zone, no to another
     * player's "may", and no answer at all when the question comes from the seat's own card. Said in the game log
     * for everyone. A required choice still waits (for the seat or its concession).
     */
    private void declineForAbsent(Seat s) {
        Prompts.Open open = s.open;
        JsonObject a = absentAnswer(open.kind, open.json);
        if (a == null || open.kind.equals("choice") && !open.modes) {
            return;
        }
        String what = switch (open.kind) {
            case "attackers" -> "no attacks";
            case "blockers" -> "no blocks";
            case "yesNo" -> "answered no";
            default -> "chose nothing";
        };
        if (open.kind.equals("yesNo")) {
            String text = open.json.has("text") && open.json.get("text").isJsonPrimitive() ? open.json.get("text").getAsString() : "";
            switch (Away.yesNo(text, ownSource(s, open))) {
                case WAIT -> {
                    return;
                }
                case YES -> {
                    a.addProperty("value", true);
                    what = "its commander goes to the command zone";
                }
                case NO -> { }
            }
        }
        log(s.meta.displayName + " is away: " + what + ".", s.meta.id);
        System.out.println("[room " + code + "] seat " + s.meta.id + " away: " + what + " (" + open.kind + " " + open.id + ")");
        JsonObject m = new JsonObject();
        m.addProperty("t", "answer");
        m.addProperty("id", open.id);
        m.add("answer", a);
        answer(s, m);
    }

    /** Whether the question comes from something the seat itself controls or owns (its prompt's {@code source}). */
    private boolean ownSource(Seat s, Prompts.Open open) {
        if (!open.json.has("source") || !open.json.get("source").isJsonPrimitive()) {
            return false;
        }
        String source = open.json.get("source").getAsString();
        String controller = null;
        try {
            controller = s.lastState == null ? null : Away.controllerOf(JsonParser.parseString(s.lastState).getAsJsonObject(), source);
        } catch (RuntimeException e) {
            // an odd state: the room's own knowledge is asked below
        }
        if (controller == null) {
            UUID id = table.engineId(source);
            controller = id == null ? null : table.knowledge.controllerOf(id);
        }
        return s.meta.id.equals(controller);
    }

    static boolean nothingToPick(JsonObject pick) {
        int min = pick.has("min") ? pick.get("min").getAsInt() : 1;
        boolean none = (!pick.has("objects") || pick.getAsJsonArray("objects").isEmpty())
                && (!pick.has("seats") || pick.getAsJsonArray("seats").isEmpty());
        return none && min == 0;
    }

    /** The "none" answer of a prompt, or null when it has none (a required choice). */
    static JsonObject absentAnswer(String kind, JsonObject prompt) {
        JsonObject a = new JsonObject();
        a.addProperty("kind", kind);
        int min = prompt.has("min") && prompt.get("min").isJsonPrimitive() ? prompt.get("min").getAsInt() : 1;
        switch (kind) {
            case "attackers" -> a.add("attacks", new JsonArray());
            case "blockers" -> a.add("blocks", new JsonArray());
            case "yesNo" -> {
                if (prompt.has("purpose") && "manualApproval".equals(prompt.get("purpose").getAsString())) {
                    return null;        // another player's request: not decided for an away seat here
                }
                a.addProperty("value", false);
            }
            case "pick" -> {
                if (min > 0) {
                    return null;
                }
                a.add("ids", new JsonArray());
            }
            case "choice" -> {
                if (min > 0) {
                    return null;        // only modes that may all be left out ("none" of them)
                }
                a.add("keys", new JsonArray());
            }
            default -> {
                return null;
            }
        }
        return a;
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

    // ------------------------------------------------------------------ hidden steps (the rule is in Flow)

    private static mage.players.net.UserSkipPrioritySteps stops(boolean all) {
        return all ? XmageSession.tableStops() : XmageSession.hiddenStops();
    }

    private static String flowMessage(boolean hold) {
        return "{\"t\":\"flow\",\"hold\":" + hold + "}";
    }

    /** Gives the engine the stops the seat should have now (every step with Hold, the hidden steps' skips without). */
    private void syncStops(Seat s) {
        boolean all = Flow.allStops(s.hold, s.stopAt, SMART_PASS);
        if (all == s.allStops || s.session == null || s.reconnecting || !playing()) {
            return;
        }
        if (s.session.stops(stops(all))) {
            s.allStops = all;
        } else {
            System.err.println("[room " + code + "] seat " + s.meta.id + ": the engine did not take the new stops (every step " + all + ")");
        }
    }

    /** Ends every long pass of the seat, XMage's and the room's own. */
    private void cancelLongPasses(Seat s) {
        s.stopAt = null;
        s.okToAll = null;
        s.noAttackTurn = -1;
        playerAction(s, PlayerAction.PASS_PRIORITY_CANCEL_ALL_ACTIONS, null);
        syncStops(s);
    }

    /**
     * The table's Hold switch. On: the seat is asked at every priority, so a long pass on its way is ended and the
     * engine gets every stop. Off: a prompt that was open only because of Hold is passed. The table is told either
     * way, so its switch shows what the bridge has.
     */
    private void setHold(Seat s, boolean on) {
        boolean was = s.hold;
        s.hold = on;
        if (on && !was) {
            cancelLongPasses(s);
        }
        syncStops(s);
        send(s, flowMessage(on));
        if (!on && was && s.open != null && s.engine != null && s.pending == null && s.request == null) {
            passByRule(s, s.engine);
        }
    }

    /**
     * After every view of a seat: at the start of its own turn every long pass it has is cancelled (none may run
     * through its own turn), and at its own first main phase Hold turns itself off and the table is told.
     */
    private void turnCheck(Seat s, GameView gv) {
        if (gv.getPhase() == null || gv.getStep() == null || s.meta.playerId == null) {
            return;
        }
        if (gv.getStack() != null && gv.getStack().isEmpty()) {
            s.okToAll = null;       // everything it was said to has left the stack
        }
        if (s.combatAsked != null && !s.combatAsked.equals(combatKey(gv))) {
            s.combatAsked = null;   // another step: a later combat of the same turn asks again
        }
        boolean active = s.meta.playerId.equals(gv.getActivePlayerId());
        int turn = gv.getTurn();
        if (Flow.ownTurnStarts(s.turnSeen, turn, active)) {
            cancelLongPasses(s);
        }
        s.turnSeen = turn;
        if (Flow.ownMainStarts(s.mainSeenTurn, turn, active, gv.getStep())) {
            s.mainSeenTurn = turn;
            if (s.hold) {
                s.hold = false;
                syncStops(s);
                send(s, flowMessage(false));
            }
        }
        syncStops(s);       // also the first chance to give the engine a Hold set before the game began
    }

    /** The rule's verdict for the seat at this priority (see Flow.decide). */
    private Flow.Verdict verdict(Seat s, GameView gv) {
        mage.constants.PhaseStep step = gv.getStep();
        boolean stackEmpty = gv.getStack() == null || gv.getStack().isEmpty();
        boolean own = s.meta.playerId != null && s.meta.playerId.equals(gv.getActivePlayerId());
        boolean hold = s.hold || s.holdNext || !SMART_PASS || Flow.stopReached(s.stopAt, step, stackEmpty);
        boolean inCombat = gv.getCombat() != null && !gv.getCombat().isEmpty()
                && (own || !Prompts.attackersOf(table, gv, s.meta).isEmpty());
        boolean okToAll = s.okToAll != null && !stackEmpty && s.okToAll.containsAll(gv.getStack().keySet());
        return Flow.decide(new Flow.Facts(step, stackEmpty, Prompts.canRespond(gv), own, hold, couldAttack(s, gv), inCombat,
                combatKey(gv).equals(s.combatAsked), okToAll));
    }

    private static String combatKey(GameView gv) {
        return gv.getTurn() + "/" + gv.getStep();
    }

    /**
     * Whether the seat has a creature that could attack this turn, as far as its view tells: untapped, not summoning
     * sick, without defender. The view does not carry the engine's own answer, so this errs both ways and both are
     * safe: a creature that cannot attack after all (Pacifism) leaves Attack on offer, and the pass lands in the
     * second main phase; one that can although this says no (defenders that may attack, a token made at the beginning
     * of combat) is asked about by the engine when the turn is ended (see noAttackTurn).
     */
    private static boolean couldAttack(Seat s, GameView gv) {
        for (mage.view.PlayerView p : gv.getPlayers()) {
            if (!p.getPlayerId().equals(s.meta.playerId)) {
                continue;
            }
            for (mage.view.PermanentView perm : p.getBattlefield().values()) {
                if (perm.isCreature() && !perm.isTapped() && !perm.hasSummoningSickness() && perm.isPhasedIn() && !hasDefender(perm)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean hasDefender(mage.view.PermanentView perm) {
        if (perm.getRules() == null) {
            return false;
        }
        for (String rule : perm.getRules()) {
            String plain = Texts.plain(rule).trim().toLowerCase(java.util.Locale.ROOT);
            if (plain.equals("defender") || plain.startsWith("defender,") || plain.contains(", defender")) {
                return true;
            }
        }
        return false;
    }

    /**
     * Hidden steps: a priority the rule does not ask the seat about is passed for it at once (Flow.decide: asked with
     * something on the stack it can respond to, in its own main phases, at a combat trick, with Hold). With the stack
     * not empty the seat is told in its log; a step passed on an empty stack says nothing. Never with the rule
     * switched off (BRIDGE_SMART_PASS=off). True when passed; the seat's open prompt, if any, is then closed on the
     * table too.
     */
    private boolean passByRule(Seat s, EnginePrompt ep) {
        if (!ep.isPriority() || !SMART_PASS || s.session == null || !playing()) {
            return false;
        }
        GameView gv = ep.view() != null ? ep.view() : s.view;
        if (gv == null || gv.getStack() == null) {
            return false;
        }
        ownLeftStack(s, gv);        // keeps the seat's own stack objects up to date; no longer a reason to ask
        if (s.okToAll != null && !s.okToAll.containsAll(gv.getStack().keySet()) && Prompts.canRespond(gv)) {
            s.okToAll = null;       // something new the seat can respond to: "OK to all" is over
        }
        if (verdict(s, gv).ask()) {
            return false;
        }
        boolean stack = !gv.getStack().isEmpty();
        s.engine = null;
        s.lastWasAct = false;
        if (!s.session.sendBoolean(gameId, false)) {
            s.engine = ep;
            return false;
        }
        if (s.open != null) {
            // An earlier prompt still on the table is over: the table is told there is none now.
            s.open = null;
            send(s, promptNow(s));
        }
        if (!stack) {
            stepPasses++;
            return true;
        }
        noResponsePasses++;
        if (s.okToAll == null) {
            send(s, logJson("Passed: nothing to respond with.", s.meta.id));
        }
        // An audit trail: what XMage listed as playable for the seat when it was passed for (free mana abilities only, or nothing).
        List<String> listed = new ArrayList<>();
        if (gv.getCanPlayObjects() != null) {
            gv.getCanPlayObjects().getObjects().values().forEach(st -> listed.addAll(st.getPlayableAbilityNames()));
        }
        System.out.println("[room " + code + "] seat " + s.meta.id + " passed for (" + (s.okToAll == null ? "no response" : "OK to all")
                + ", stack " + gv.getStack().size() + ", engine lists " + listed + ")");
        return true;
    }

    /**
     * End turn was pressed where Attack was offered: the engine still asks for attackers (it does during every long
     * pass, by the seat's stops), and that question is answered with none, once. Asked again in the same turn (a
     * creature that must attack, an extra combat phase) it goes to the player.
     */
    private boolean declineAttack(Seat s, EnginePrompt ep, GameView gv) {
        if (!ep.isAttackers() || gv == null || s.noAttackTurn != gv.getTurn() || s.session == null || s.pending != null) {
            return false;
        }
        s.noAttackTurn = -1;
        s.engine = null;
        if (!s.session.sendBoolean(gameId, true)) {
            s.engine = ep;
            return false;
        }
        return true;
    }

    /** True once when one of the seat's own spells or abilities is no longer on the stack (not when it was backed out). */
    private static boolean ownLeftStack(Seat s, GameView gv) {
        return leftStack(s.ownOnStack, gv.getStack().keySet(), s.backingOut);
    }

    /** Takes out of {@code own} what is no longer on the stack; true when something was, unless it was backed out. */
    static boolean leftStack(Set<UUID> own, Set<UUID> stack, boolean backingOut) {
        boolean left = !own.isEmpty() && own.removeIf(id -> !stack.contains(id));
        return left && !backingOut;
    }

    /**
     * Follows the seat's cast or activation by the stack (top first). The first new spell or ability on top after the
     * act is the one being cast; anything else new on top above it (a triggered ability being put on the stack, whose
     * targets are chosen there) means the cast is over: its questions are no longer part of it and cannot back it out.
     */
    private void followCast(Seat s, EnginePrompt ep) {
        if (!s.activating && !s.backingOut) {
            return;
        }
        GameView gv = ep.view() != null ? ep.view() : s.view;
        if (gv == null || gv.getStack() == null || gv.getStack().isEmpty()) {
            return;
        }
        Map.Entry<UUID, mage.view.CardView> top = gv.getStack().entrySet().iterator().next();
        boolean trigger = top.getValue() instanceof mage.view.StackAbilityView sa
                && sa.getAbilityType() == mage.constants.AbilityType.TRIGGERED_NONMANA;
        switch (castProgress(s.stackAtAct, s.castId, top.getKey(), trigger)) {
            case CAST_SEEN -> {
                s.castId = top.getKey();
                s.ownOnStack.add(top.getKey());
            }
            case CAST_OVER -> {
                s.activating = false;
                stopBackingOut(s);
            }
            case SAME -> { }
        }
    }

    enum CastProgress { SAME, CAST_SEEN, CAST_OVER }

    /**
     * What the top of the stack says about a cast in progress: {@code before} the stack when the player acted,
     * {@code castId} the spell or ability seen being cast (null until seen), {@code top} the object on top now.
     */
    static CastProgress castProgress(Set<UUID> before, UUID castId, UUID top, boolean topIsTrigger) {
        if (before.contains(top) || top.equals(castId)) {
            return CastProgress.SAME;
        }
        return castId == null && !topIsTrigger ? CastProgress.CAST_SEEN : CastProgress.CAST_OVER;
    }

    /**
     * Whether a cancel at the spell's own optional target can still take the cast back: only by refusing its mana
     * payment, so there must be mana left to pay (not cast for free) and an empty mana pool (XMage pays from the pool
     * without asking).
     */
    private boolean canBackOut(Seat s, EnginePrompt ep) {
        GameView gv = ep.view() != null ? ep.view() : s.view;
        if (gv == null || s.castId == null || gv.getStack() == null) {
            return false;
        }
        mage.view.CardView cast = gv.getStack().get(s.castId);
        if (cast == null || cast.isPaid()) {
            return false;
        }
        for (mage.view.PlayerView p : gv.getPlayers()) {
            if (p.getPlayerId().equals(s.meta.playerId) && p.getManaPool() != null) {
                mage.view.ManaPoolView pool = p.getManaPool();
                return pool.getWhite() + pool.getBlue() + pool.getBlack() + pool.getRed() + pool.getGreen() + pool.getColorless() == 0;
            }
        }
        return true;
    }

    /**
     * XMage's next question of a mode picker the player already answered with several modes: the next chosen mode, or
     * "Done" once they are all given. True when answered here.
     */
    private boolean nextMode(Seat s, EnginePrompt ep) {
        java.util.Deque<UUID> queue = s.modeQueue;
        if (queue == null) {
            return false;
        }
        if (!Prompts.isModeFollowUp(ep) || s.session == null) {
            s.modeQueue = null;
            return false;
        }
        UUID next = queue.poll();
        if (next != null && !ep.abilities().containsKey(next)) {
            // XMage no longer offers a mode the player chose (chosen again where it may not be, or its targets are
            // gone): the player is asked, rather than the spell going on with fewer modes than they meant.
            s.modeQueue = null;
            error(s, "refused", "That mode cannot be chosen again here. Choose the next mode.");
            return false;
        }
        if (next == null) {
            s.modeQueue = null;
            if (!ep.abilities().containsKey(mage.abilities.Modes.CHOOSE_OPTION_DONE_ID)) {
                return false;       // XMage wants more modes than were given: the player is asked
            }
            next = mage.abilities.Modes.CHOOSE_OPTION_DONE_ID;
        }
        s.engine = null;
        if (!s.session.sendUuid(gameId, next)) {
            s.engine = ep;
            s.modeQueue = null;
            return false;
        }
        return true;
    }

    /**
     * Taking back a cast the player cancelled at a target question XMage counted as done (a target of "any number"
     * or "up to N" may be left empty, so XMage's "done" goes on with the cast). The next questions of that cast are
     * answered with XMage's own way out: the payment is refused, which makes XMage put the card back and undo the
     * mana and life spent (PlayerImpl.cast restores its bookmark). If the spell needs no payment and comes back as
     * priority, it was cast with no targets: the player is told. True when the question was dealt with here.
     */
    private boolean backOut(Seat s, EnginePrompt ep) {
        if (!s.backingOut || s.session == null) {
            return false;
        }
        String sig = Prompts.signature(ep);
        if (sig.equals(s.backOutSig)) {
            // The same question back after the back-out's answer: XMage has no way out of it. The player decides.
            stopBackingOut(s);
            error(s, "cannot_cancel", "This cannot be cancelled here.");
            return false;
        }
        switch (ep.method()) {
            case GAME_PLAY_MANA, GAME_PLAY_XMANA -> {
                stopBackingOut(s);
                s.activating = false;
                s.engine = null;
                s.session.sendBoolean(gameId, false);
                return true;
            }
            case GAME_TARGET -> {
                if (ep.required() || !Boolean.TRUE.equals(Prompts.emptyOk(ep))) {
                    // A target that must be chosen is never answered for the player: XMage would ask it again forever.
                    stopBackingOut(s);
                    error(s, "cannot_cancel", "This cannot be cancelled here.");
                    return false;
                }
                s.backOutSig = sig;
                s.engine = null;
                s.session.sendBoolean(gameId, false);
                return true;
            }
            case GAME_CHOOSE_ABILITY -> {
                UUID cancel = ep.abilities() == null ? null : ep.abilities().entrySet().stream()
                        .filter(e -> Texts.plain(e.getValue()).equalsIgnoreCase("Cancel")).map(Map.Entry::getKey).findFirst().orElse(null);
                if (cancel != null) {
                    s.backOutSig = sig;
                    s.engine = null;
                    s.session.sendUuid(gameId, cancel);
                    return true;
                }
            }
            default -> {
            }
        }
        stopBackingOut(s);
        if (ep.isPriority()) {
            error(s, "cannot_cancel", "It was cast with no targets and could not be taken back.");
        }
        return false;
    }

    private static void stopBackingOut(Seat s) {
        s.backingOut = false;
        s.backOutSig = null;
    }

    /** One of XMage's player actions that need no answer to a question: stop the long passes, hold priority. */
    private void playerAction(Seat s, PlayerAction action, Object data) {
        if (!playing() || s.session == null || s.conceded) {
            return;
        }
        s.session.sendAction(gameId, action, data);
    }

    /**
     * Asks to take the game back to the start of a turn: 0 this turn, 1 the turn before. XMage only takes this from
     * the player with priority and asks every other player to agree (their USER_REQUEST_DIALOG, shown as a yesNo);
     * what it refuses it says in a message, which arrives as {@code engine_message}.
     */
    private void rollback(Seat s, JsonObject m) {
        int turns = m.has("turns") && m.get("turns").isJsonPrimitive() ? m.get("turns").getAsInt() : 0;
        if (turns < 0 || turns > 3) {
            error(s, "bad_message", "A rollback goes back 0 to 3 turns.");
            return;
        }
        playerAction(s, PlayerAction.ROLLBACK_TURNS, turns);
    }

    // ------------------------------------------------------------------ what the browser is asked

    /**
     * The prompt a seat sees now: a request from another player first, then the engine's open question, then the
     * bridge's own opening-hand questions; else none.
     */
    private String promptNow(Seat s) {
        if (s.request != null) {
            return "{\"t\":\"prompt\",\"prompt\":" + s.request.json() + "}";
        }
        if (s.open != null) {
            return promptMessage(s.open);
        }
        JsonObject own = mulliganPrompt(s);
        return own == null ? Prompts.nullPrompt().toString() : "{\"t\":\"prompt\",\"prompt\":" + own + "}";
    }

    /** The bridge's own opening-hand question for the seat, or null when none is open. */
    private JsonObject mulliganPrompt(Seat s) {
        Mulligans.Seat ms = s.mull;
        List<String> hand = handIds(s);
        if (ms.phase == Mulligans.Phase.OFFERED) {
            int bottom = mulligans.bottomCount(ms);
            JsonObject p = new JsonObject();
            p.addProperty("id", ms.offerId);
            p.addProperty("text", "Keep this hand or take a mulligan?\n"
                    + (ms.taken == 0 ? "No mulligans taken yet." : "Mulligans taken: " + ms.taken + ".")
                    + (bottom > 0 ? " If you keep, you put " + bottom + (bottom == 1 ? " card" : " cards")
                    + " from it on the bottom of your library." : "")
                    + (ms.taken < mulligans.free() ? " Your first mulligan is free." : ""));
            p.add("source", com.google.gson.JsonNull.INSTANCE);
            p.addProperty("cancellable", false);
            p.addProperty("kind", "mulligan");
            p.addProperty("handSize", hand.size());
            p.addProperty("mulligans", ms.taken);
            p.addProperty("bottomIfKept", bottom);
            p.addProperty("nextFree", ms.taken < mulligans.free());
            JsonArray held = new JsonArray();
            hand.forEach(held::add);
            p.add("hand", held);
            return p;
        }
        if (ms.phase == Mulligans.Phase.BOTTOM_OFFERED) {
            int bottom = mulligans.bottomCount(ms);
            JsonObject p = new JsonObject();
            p.addProperty("id", ms.bottomId);
            p.addProperty("text", "Choose " + bottom + (bottom == 1 ? " card" : " cards")
                    + " to put on the bottom of your library.");
            p.add("source", com.google.gson.JsonNull.INSTANCE);
            p.addProperty("cancellable", false);
            p.addProperty("kind", "pick");
            p.addProperty("min", bottom);
            p.addProperty("max", bottom);
            JsonArray objects = new JsonArray();
            hand.forEach(objects::add);
            p.add("objects", objects);
            p.add("seats", new JsonArray());
            p.addProperty("optional", false);
            p.add("shown", new JsonArray());
            // The cards go to the bottom in the order given: the last id ends up the bottom card of the library.
            p.addProperty("purpose", "mulliganBottom");
            return p;
        }
        return null;
    }

    /** What everyone sees of a seat's opening hand: deciding, choosing the bottom cards, or kept; and its mulligans. */
    private void pregameMarks() {
        for (Seat s : seats.values()) {
            Mulligans.Seat ms = s.mull;
            JsonObject o = new JsonObject();
            o.addProperty("state", mulligans.shownState(ms));
            o.addProperty("mulligans", ms.shownTaken);
            JsonObject was = table.pregame.put(s.meta.id, o);
            if (!o.equals(was)) {
                pregameChanged = true;
            }
            JsonObject own = new JsonObject();
            own.addProperty("state", switch (ms.phase) {
                case BOTTOM_OFFERED -> "bottom";
                case DONE -> "kept";
                case DECIDED -> Boolean.TRUE.equals(ms.keep) ? "kept" : "deciding";
                default -> "deciding";
            });
            own.addProperty("mulligans", ms.taken + (ms.phase == Mulligans.Phase.DECIDED && Boolean.FALSE.equals(ms.keep) ? 1 : 0));
            if (!own.equals(table.pregameOwn.put(s.meta.id, own))) {
                pregameChanged = true;
            }
        }
    }

    /** After any change to the opening hands: everyone's state again when what they see of it changed. */
    private void marks() {
        pregameMarks();
        if (pregameChanged) {
            pregameChanged = false;
            refreshOthers();
        }
    }

    private static List<String> handIds(Seat s) {
        List<String> out = new ArrayList<>();
        if (s.view != null) {
            s.view.getMyHand().keySet().forEach(id -> out.add(id.toString()));
        }
        return out;
    }

    private boolean pregame(Seat s) {
        return s.view != null && (s.view.getPhase() == null || s.view.getStep() == null);
    }

    /** After every view of a seat: a new hand to decide on is asked about at once; the game's start ends the questions. */
    private void mulliganCheck(Seat s) {
        if (stage != Stage.RUNNING || s.view == null) {
            return;
        }
        if (!pregame(s)) {
            if (s.mull.phase != Mulligans.Phase.DONE) {
                mulligans.finish(s.mull);
                s.mullHeld = null;
            }
            return;
        }
        if (s.conceded || !mulligans.shouldOffer(s.mull, new HashSet<>(handIds(s)))) {
            return;
        }
        mulligans.offer(s.mull, s.meta.id);
        showOwnPrompt(s);
        marks();
    }

    /** Sends the bridge's own question when nothing else is in front of the seat. */
    private void showOwnPrompt(Seat s) {
        if (s.request == null && s.open == null) {
            send(s, promptNow(s));
        }
    }

    /**
     * An engine question about the opening hand: answered from what the player already chose, held until they choose,
     * or shown as it is. True when it was dealt with here.
     */
    private boolean mulliganQuestion(Seat s, EnginePrompt ep) {
        if (!pregame(s) && ep.view() != null && ep.view().getPhase() != null) {
            return false;
        }
        boolean ask = ep.method() == ClientCallbackMethod.GAME_ASK && ep.text().startsWith("Mulligan");
        boolean bottom = ep.method() == ClientCallbackMethod.GAME_TARGET && ep.text().contains("on the bottom of your library");
        if (!ask && !bottom) {
            return false;
        }
        Mulligans.Step step;
        if (ask) {
            step = mulligans.onAsk(s.mull, new HashSet<>(handIds(s)));
        } else {
            List<String> candidates = new ArrayList<>();
            ep.candidates().forEach(id -> candidates.add(id.toString()));
            step = mulligans.onBottom(s.mull, candidates);
        }
        switch (step.what()) {
            case PRESENT -> {
                return false;
            }
            case HOLD -> s.mullHeld = ep;
            case OFFER_AND_HOLD -> {
                s.mullHeld = ep;
                mulligans.offer(s.mull, s.meta.id);
                showOwnPrompt(s);
            }
            case ANSWER_KEEP, ANSWER_MULLIGAN, FEED -> {
                s.mullHeld = null;
                s.engine = null;
                boolean sent = step.what() == Mulligans.Do.FEED
                        ? s.session.sendUuid(gameId, UUID.fromString(step.card()))
                        : s.session.sendBoolean(gameId, step.what() == Mulligans.Do.ANSWER_MULLIGAN);   // XMage asks "Mulligan?"
                if (!sent) {
                    error(s, "engine_unreachable", "The answer did not reach the rules engine.");
                }
            }
        }
        marks();
        return true;
    }

    /** The player answered one of the bridge's opening-hand questions. */
    private void answerMulligan(Seat s, String id, JsonObject a) {
        Mulligans.Seat ms = s.mull;
        String kind = a.has("kind") ? a.get("kind").getAsString() : "";
        if (id.equals(ms.offerId) && ms.phase == Mulligans.Phase.OFFERED) {
            if (!kind.equals("mulligan") || !a.has("keep")) {
                error(s, "bad_answer", "This prompt takes a mulligan answer.");
                send(s, promptNow(s));
                return;
            }
            mulligans.answer(ms, a.get("keep").getAsBoolean());
        } else if (id.equals(ms.bottomId) && ms.phase == Mulligans.Phase.BOTTOM_OFFERED) {
            Set<String> hand = new HashSet<>(handIds(s));
            List<String> ids = new ArrayList<>();
            if (kind.equals("pick") && a.has("ids")) {
                a.getAsJsonArray("ids").forEach(e -> ids.add(e.getAsString()));
            }
            if (ids.size() != mulligans.bottomCount(ms) || !hand.containsAll(ids) || new HashSet<>(ids).size() != ids.size()) {
                JsonObject e = errorJson("bad_answer", "Choose " + mulligans.bottomCount(ms) + " different cards of your hand.");
                e.addProperty("prompt", id);
                send(s, e.toString());
                send(s, promptNow(s));
                return;
            }
            mulligans.bottoms(ms, ids);
        } else {
            return;     // no longer open
        }
        s.lastAnswer = id + " " + a;
        send(s, promptNow(s));
        marks();
        // The engine may already be waiting for this.
        EnginePrompt held = s.mullHeld;
        if (held != null) {
            s.mullHeld = null;
            question(s, held);
        }
    }

    /** XMage's request dialog (another player asks to roll the game back): a yesNo above whatever else is asked. */
    private void request(Seat s, mage.view.UserRequestMessage m) {
        if (m.getButton1Action() == null && m.getButton2Action() == null) {
            return;
        }
        JsonObject p = new JsonObject();
        String id = s.meta.id + "-r" + (++s.requests);
        p.addProperty("id", id);
        String title = m.getTitle() == null ? "" : table.display(m.getTitle());
        String message = m.getMessage() == null ? "" : table.display(m.getMessage());
        if (m.getButton1Action() == PlayerAction.ADD_PERMISSION_TO_ROLLBACK_TURN) {
            // XMage titles it "Request by <the player asked>": the text names the player who asks instead.
            String asker = table.seatOfName(m.getRelatedUserName());
            p.addProperty("text", Texts.rollbackRequest(asker == null ? m.getRelatedUserName() : table.seat(asker).displayName,
                    Texts.plain(m.getMessage())));
        } else {
            p.addProperty("text", title.isEmpty() ? message : message.isEmpty() ? title : title + "\n" + message);
        }
        p.add("source", com.google.gson.JsonNull.INSTANCE);
        p.addProperty("cancellable", false);
        p.addProperty("kind", "yesNo");
        p.addProperty("yes", m.getButton1Text() == null ? "Yes" : table.display(m.getButton1Text()));
        p.addProperty("no", m.getButton2Text() == null ? "No" : table.display(m.getButton2Text()));
        showRequest(s, new Request(id, p, m));      // manual: queued behind a request already shown
    }

    private void answerRequest(Seat s, JsonObject a) {
        Request r = s.request;
        if (!"yesNo".equals(a.has("kind") ? a.get("kind").getAsString() : "") || !a.has("value")) {
            reject(s, "bad_answer", "This prompt takes a yesNo answer.");
            send(s, promptNow(s));
            return;
        }
        boolean yes = a.get("value").getAsBoolean();
        s.request = nextRequest(s);                 // manual: the next queued request, if any
        s.lastAnswer = r.id() + " " + a;
        if (r.manual() != null) {
            manualAnswered(s, r.manual(), yes);     // manual: an approval asked by another player
            send(s, promptNow(s));
            return;
        }
        PlayerAction action = yes ? r.message().getButton1Action() : r.message().getButton2Action();
        if (action != null && s.session != null && gameId != null) {
            // XMage's own client sends the asking user's id with the answer.
            s.session.sendAction(gameId, action, r.message().getRelatedUserId());
        }
        send(s, promptNow(s));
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
        s.guard.reset();        // the engine numbers a new connection's callbacks from the start
        System.out.println("[room " + code + "] engine connection of seat " + s.meta.id + " lost: reconnecting (" + s.engineReconnects + ")");
        boolean all = Flow.allStops(s.hold, s.stopAt, SMART_PASS);
        CompletableFuture.supplyAsync(() ->
                        x.connect(config.xmageHost(), config.xmagePort(), stops(all)))
                .completeOnTimeout(false, 30, TimeUnit.SECONDS)
                .whenComplete((ok, ex) -> run(() -> {
                    s.reconnecting = false;
                    if (stage != Stage.RUNNING || s.session != x) {
                        return;
                    }
                    if (Boolean.TRUE.equals(ok)) {
                        System.out.println("[room " + code + "] engine connection of seat " + s.meta.id + " restored");
                        s.allStops = all;
                        syncStops(s);       // Hold may have changed while the connection was down
                        if (gameId != null) {
                            long heard = s.callbacks;
                            x.joinGame(gameId);         // the engine sends the game and the open question again
                            if (s == seats.values().iterator().next()) {
                                x.joinGameChat(gameId);
                            }
                            // A game the engine no longer has for this seat (it made the player quit while the
                            // connection was down) sends nothing back: the table is told instead of waiting forever.
                            later(REJOIN_WAIT_MS, () -> {
                                if (stage == Stage.RUNNING && s.session == x && !s.reconnecting && s.callbacks == heard) {
                                    if (!overByLog()) {
                                        engineGone("The rules engine did not take " + s.meta.displayName + " back into the game.");
                                    }
                                }
                            });
                        }
                    } else {
                        engineGone("The connection to the rules engine was lost and could not be restored.");
                    }
                }));
    }

    /**
     * The game log says every player but one (or all) lost or quit, yet the engine's GAME_OVER has not come: the
     * engine ended the game while a seat's connection to it was down, so its end messages were lost. The game ends
     * here as the engine decided it: prompts are closed, everyone gets the final state and {@code over}, and the
     * result goes to the site. True when it ended the game.
     */
    private boolean overByLog() {
        if (stage != Stage.RUNNING) {
            return false;
        }
        List<Seat> in = seats.values().stream().filter(x -> !x.outByLog && !x.conceded).toList();
        if (in.size() > 1) {
            return false;
        }
        System.out.println("[room " + code + "] the game log says the game is over but the engine sent no GAME_OVER: ended here, winner "
                + (in.isEmpty() ? "none" : in.get(0).meta.id));
        stage = Stage.OVER;
        for (Seat x : seats.values()) {
            x.pending = null;
            x.engine = null;
            x.autoPay = false;
            x.request = null;
            x.mullHeld = null;
            x.open = null;
            send(x, Prompts.nullPrompt().toString());
            x.won = in.contains(x);
        }
        refreshOthers();
        finishOver();
        return true;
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

    /** One line of the game log, in order: shown to everyone, and read for what the views do not say. */
    private void chatLine(Seat s, ChatMessage m) {
        if (m.getMessageType() == ChatMessage.MessageType.GAME && m.getMessage() != null) {
            String raw = Texts.plain(m.getMessage());
            if (manualLogHidden(raw)) {
                return;     // manual: the engine's own lines inside a manual action, see manualLogHidden
            }
            String seat = null;
            for (SeatMeta meta : table.seats()) {
                if (raw.startsWith(meta.xmageName)) {
                    seat = meta.id;
                }
            }
            log(table.display(m.getMessage()), seat);
            String[] first = Texts.firstTurn(raw);
            if (first != null) {
                String starter = first[1].equalsIgnoreCase("they") || first[1].equalsIgnoreCase("he") || first[1].equalsIgnoreCase("she")
                        ? table.seatOfName(first[0]) : table.seatOfName(first[1]);
                if (starter != null && !starter.equals(table.startingSeat)) {
                    table.startingSeat = starter;
                    refreshOthers();
                }
            }
            String now = Texts.dayNight(raw);
            if (now != null && !now.equals(table.dayNight)) {
                table.dayNight = now;
                refreshOthers();
            }
            String[] protector = Texts.battleProtector(raw);
            if (protector != null && table.seatOfName(protector[0]) != null) {
                table.battleProtectors.put(Texts.nameKey(protector[1]), table.seatOfName(protector[0]));
            }
            String out = Texts.outOfGame(raw);
            if (out != null && table.seatOfName(out) != null && seats.get(table.seatOfName(out)) != null) {
                // The engine's GAME_OVER may never come (lost with an engine connection): checked a while later.
                seats.get(table.seatOfName(out)).outByLog = true;
                later(OVER_BY_LOG_WAIT_MS, this::overByLog);
            }
        }
    }

    private void onCallback(Seat s, ClientCallback cb) {
        if (stage == Stage.CLOSED || stage == Stage.FAILED) {
            return;
        }
        ClientCallbackMethod method = cb.getMethod();
        Object data = cb.getData();
        if (method != ClientCallbackMethod.CHATMESSAGE || !(data instanceof ChatMessage cm) || cm.getMessageType() == ChatMessage.MessageType.GAME) {
            lastEngineAt = System.currentTimeMillis();
        }
        s.lastEngine = method + " #" + cb.getMessageId();
        ChatOrder chatOrder = chatOrders.get(s.meta.id);
        if (chatOrder != null && method != ClientCallbackMethod.CHATMESSAGE) {
            chatOrder.seen(cb.getMessageId());      // fills the sequence the log lines are put in order by
        }
        s.callbacks++;
        // A view older than the one the seat shows is not applied (callbacks may arrive out of order). Never a
        // question, a game start or end, or a message: see ViewGuard.
        ViewGuard.Verdict verdict = s.guard.take(method, cb.getMessageId());
        if (verdict == ViewGuard.Verdict.DROP) {
            return;
        }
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
                if (verdict == ViewGuard.Verdict.TAKE) {
                    view(s, m.getGameView());       // a late message is still shown; its old view is not
                }
                if (manualReply(s, m.getMessage())) {
                    return;     // manual: the engine's answer to a manual action, never shown as a log line
                }
                if (m.getMessage() != null && !m.getMessage().isBlank() && s.client != null) {
                    s.client.send(logJson(table.display(m.getMessage()), s.meta.id));
                }
            }
            case CHATMESSAGE -> {
                // The game log, in the engine's order (XMage may deliver callbacks out of order), see ChatOrder.
                ChatMessage m = (ChatMessage) data;
                ChatOrder order = chatOrders.computeIfAbsent(s.meta.id, k -> new ChatOrder());
                if (order.arrive(cb.getMessageId(), () -> chatLine(s, m))) {
                    later(ChatOrder.WAIT_MS, order::flush);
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
                boolean shown = s.open != null || s.request != null || mulliganPrompt(s) != null;
                mulligans.finish(s.mull);
                s.mullHeld = null;
                s.request = null;
                if (shown) {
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
            case USER_REQUEST_DIALOG -> {
                if (data instanceof mage.view.UserRequestMessage m && stage == Stage.RUNNING) {
                    request(s, m);
                }
            }
            default -> { /* table and lobby callbacks: nothing to pass on */ }
        }
    }

    private void view(Seat s, GameView gv) {
        if (gv == null) {
            return;
        }
        s.view = gv;
        turnCheck(s, gv);
        boolean learned = StateMapper.learn(table, s.meta.id, gv);
        sendState(s, false);
        mulliganCheck(s);
        if (learned) {
            for (Seat o : seats.values()) {
                if (o != s && o.view != null) {
                    sendState(o, false);
                }
            }
        }
    }

    private void sendState(Seat s, boolean force) {
        JsonObject mapped = StateMapper.state(table, s.meta.id, s.view, stage == Stage.OVER);
        Manual.annotate(mapped, s.meta.id, manualLevel, Manual.Facts.of(s.view));     // manual: what can be done by hand
        String state = mapped.toString();
        if (config.faceAlias()) {
            s.alias.update(FaceAlias.hiddenIds(mapped));    // before anything else is sent that may name them
        }
        if (!force && state.equals(s.lastState)) {
            return;
        }
        s.lastState = state;
        s.stateSeq++;
        send(s, "{\"t\":\"state\",\"seq\":" + s.stateSeq + ",\"state\":" + state + "}");
        social.stateSent(s.meta.id, state);              // social: the public part, for spectators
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
            } else if (stuck(s, ep, gv)) {
                // The sequence's answers make no progress (the engine asks the very same thing again): the player
                // gets the question itself, with a word on why.
                s.pending = null;
                JsonObject e = errorJson("refused", "The engine did not take that. Answer this question yourself.");
                if (s.answeredPromptId != null) {
                    e.addProperty("prompt", s.answeredPromptId);
                }
                send(s, e.toString());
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
        if (mulliganQuestion(s, ep)) {
            return;
        }
        if (ep.isPriority()) {
            s.triggerOrder = null;
        } else if (ep.isTriggerOrder() && orderAsGiven(s, ep)) {
            return;
        }
        followCast(s, ep);
        if (backOut(s, ep)) {
            return;
        }
        if (ep.isPriority()) {
            // Someone has priority: any cast or activation in progress is over (the caster's own priority may be
            // passed by XMage right after the cast, so the next player's is the first sign).
            for (Seat other : seats.values()) {
                other.activating = false;
                other.autoPay = false;      // and so is any payment: nobody has priority while a cost is being paid
                stopBackingOut(other);
            }
        }
        if (passByRule(s, ep) || declineAttack(s, ep, gv)) {
            return;
        }
        if (nextMode(s, ep)) {
            return;
        }
        UUID wanted = s.wantAbility;
        s.wantAbility = null;
        if (wanted != null && ep.method() == ClientCallbackMethod.GAME_CHOOSE_ABILITY && ep.abilities() != null
                && ep.abilities().containsKey(wanted) && s.session != null) {
            // The player chose this ability in the card's menu: XMage's picker for it is answered with it.
            if (s.session.sendUuid(gameId, wanted)) {
                s.engine = null;
                return;
            }
        }
        if (Prompts.onlyAbilityToPlay(ep) != null && s.session != null) {
            // "Choose spell or ability to play" with one entry: XMage offers no way to decline it
            // (the picker has no cancel), so there is nothing to decide and the bridge answers.
            if (s.session.sendUuid(gameId, Prompts.onlyAbilityToPlay(ep))) {
                s.engine = null;
                return;
            }
        }
        if (isMana(ep)) {
            GameView pay = ep.view() != null ? ep.view() : s.view;
            if (!s.autoPay && s.activating && ep.method() == ClientCallbackMethod.GAME_PLAY_MANA && !"mana".equals(s.refusedFor)
                    && Prompts.paysWithoutAsking(s.payAuto, s.activating, Prompts.freeSourcesCover(pay, Texts.manaCost(ep.text())))) {
                // A new payment that tapping free sources (lands, rocks whose cost is only {T}) pays in full: paid
                // without asking. Anything else (a Treasure, a Signet, pool juggling) is the player's to choose.
                s.autoPay = true;
                s.autoPayAsked = false;
                s.autoPaySteps = 0;
            }
            if (s.autoPay && !Prompts.goesOnPaying(true, s.autoPayAsked, s.payAuto, s.activating)) {
                // A payment the bridge started, and the switch is off now or this cost is not from the seat's own
                // cast (a flag left from an earlier one): asked, with nothing said.
                s.autoPay = false;
                s.answeredSig = null;
            }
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

    /** Whether a pending sequence got the same question, in the same game, for the third time in a row. */
    private static boolean stuck(Seat s, EnginePrompt ep, GameView gv) {
        StringBuilder sig = new StringBuilder(Prompts.signature(ep));
        if (gv != null) {
            for (mage.view.CombatGroupView g : gv.getCombat()) {
                sig.append('|').append(g.getDefenderId()).append(new java.util.TreeSet<>(g.getAttackers().keySet()))
                        .append(new java.util.TreeSet<>(g.getBlockers().keySet()));
            }
        }
        String now = sig.toString();
        s.pendingSame = now.equals(s.pendingSig) ? s.pendingSame + 1 : 0;
        s.pendingSig = now;
        if (s.pendingSame >= 2) {
            System.err.println("[seat " + s.meta.id + "] a pending answer made no progress: " + ep.method() + " \"" + Texts.plain(ep.text()) + "\"");
            s.pendingSig = null;
            s.pendingSame = 0;
            return true;
        }
        return false;
    }

    /**
     * XMage asks for the trigger order again after each trigger is put on the stack (and its targets chosen): the
     * order the player already gave answers it, as long as it covers every trigger still waiting. A new trigger
     * among them, or none of the order left, and the player is asked.
     */
    private boolean orderAsGiven(Seat s, EnginePrompt ep) {
        if (s.triggerOrder == null || s.session == null) {
            return false;
        }
        Set<UUID> waiting = ep.candidates();
        if (waiting.isEmpty() || !s.triggerOrder.containsAll(waiting)) {
            s.triggerOrder = null;
            return false;
        }
        for (UUID id : s.triggerOrder) {
            if (waiting.contains(id) && s.session.sendUuid(gameId, id)) {
                s.triggerOrder.remove(id);
                s.engine = null;
                return true;
            }
        }
        s.triggerOrder = null;
        return false;
    }

    /** What the room adds to a prompt made from an engine question: whether it can be cancelled, whether priority is held. */
    private void settle(Seat s, Prompts.Open open, EnginePrompt ep) {
        if (open.kind.equals("pick") && open.cancellable
                && (!s.activating || (Boolean.TRUE.equals(Prompts.emptyOk(ep)) && !canBackOut(s, ep)))) {
            // Outside casting or activating (a triggered ability's targets included) there is nothing to back out of:
            // XMage's "no" is a choice (no target, none), shown as such by a pick with min 0, never as a cancel. Nor
            // at a spell's own optional target when nothing is left to refuse afterwards (cast for free, or paid from
            // the pool): XMage would cast it with no targets.
            open.cancellable = false;
            open.json.addProperty("cancellable", false);
        }
        if (open.kind.equals("priority")) {
            open.held = s.holdNext;
            open.json.addProperty("held", s.holdNext);
            s.manaSource = null;
            // Why the seat is asked, and so which buttons its table shows (see Flow). A priority that the rule would
            // pass but that is shown all the same (the pass did not reach the engine) has the plain-pass flow.
            GameView gv = ep.view() != null ? ep.view() : s.view;
            Flow.Verdict v = gv == null ? null : verdict(s, gv);
            open.json.addProperty("flow", v != null && v.ask() ? v.flow() : Flow.HELD);
        }
        boolean noSource = !open.json.has("source") || open.json.get("source").isJsonNull();
        // XMage's mana colour choice names no object: it belongs to the one just acted on or tapped (a sacrificed
        // Treasure's id included, though it is gone: the table anchors on the act it sent).
        if (open.kind.equals("choice") && noSource && s.manaSource != null && Texts.isManaColorChoice(ep.text())) {
            open.json.addProperty("source", s.manaSource);
        }
        // Opening-hand actions: the pick says what it is for, and the question after it is about the card picked.
        if (open.kind.equals("pick") && Texts.isOpeningHandPick(ep.text())) {
            open.json.addProperty("purpose", "openingHand");
        }
        if (open.kind.equals("yesNo") && noSource && pregame(s)) {
            String card = s.openingPick != null ? s.openingPick : openingCard(s, ep);
            if (card != null) {
                open.json.addProperty("source", card);
            }
        }
    }

    /** With one opening-hand card XMage asks "Put X on the battlefield?" without a pick first: X in the seat's hand. */
    private String openingCard(Seat s, EnginePrompt ep) {
        String name = Texts.openingHandCard(ep.text());
        GameView gv = ep.view() != null ? ep.view() : s.view;
        if (name == null || gv == null || gv.getMyHand() == null) {
            return null;
        }
        for (Map.Entry<UUID, mage.view.CardView> c : gv.getMyHand().entrySet()) {
            if (name.equals(c.getValue().getName())) {
                return table.protocolId(c.getKey());
            }
        }
        return null;
    }

    /** A long choice (a creature type) says which options the seat's own deck carries, best first. */
    private void suggestTypes(Seat s, Prompts.Open open) {
        if (!open.kind.equals("choice") || open.json.getAsJsonArray("options").size() < 16) {
            return;
        }
        List<String> labels = new ArrayList<>();
        List<String> keys = new ArrayList<>();
        for (com.google.gson.JsonElement e : open.json.getAsJsonArray("options")) {
            keys.add(e.getAsJsonObject().get("key").getAsString());
            labels.add(e.getAsJsonObject().get("label").getAsString());
        }
        JsonArray suggested = new JsonArray();
        for (String label : TypeRanking.suggest(labels, deckTypeLines(s), 8)) {
            suggested.add(keys.get(labels.indexOf(label)));
        }
        if (!suggested.isEmpty()) {
            open.json.add("suggested", suggested);
        }
    }

    /** One type line per card of the seat's own deck and command zone; empty when it cannot be told. */
    private List<String> deckTypeLines(Seat s) {
        if (s.deckTypeLines == null) {
            try {
                s.deckTypeLines = TypeRanking.typeLines(s.deck);
            } catch (Throwable t) {
                // a suggestion is never worth losing the prompt for
                s.deckTypeLines = List.of();
            }
        }
        return s.deckTypeLines;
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
            settle(s, same, ep);
            withoutRefused(s, same);
            suggestTypes(s, same);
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
        settle(s, s.open, ep);
        withoutRefused(s, s.open);
        suggestTypes(s, s.open);
        if (refusedFor.equals(s.noCancelFor) && s.open.cancellable) {
            s.open.cancellable = false;
            s.open.json.addProperty("cancellable", false);
        }
        promptKinds.merge(s.open.kind, 1, Integer::sum);
        boolean skipPick = s.open.kind.equals("pick") && nothingToPick(s.open.json);
        if (s.open.kind.equals("pick") && s.open.json.has("min")) {
            int candidates = s.open.json.getAsJsonArray("objects").size() + s.open.json.getAsJsonArray("seats").size();
            if (s.open.json.get("min").getAsInt() > candidates) {
                // Never a pick that cannot be answered: the engine asks for more than it offers (all of them must go).
                System.err.println("[room " + code + "] seat " + s.meta.id + " pick asks " + s.open.json.get("min") + " of " + candidates + ": min lowered");
                s.open.json.addProperty("min", candidates);
            }
        }
        if (skipPick) {
            // A pick with nothing to pick and nothing required (X = 0 damage to divide among no targets): "none".
            JsonObject m = new JsonObject();
            m.addProperty("t", "answer");
            m.addProperty("id", s.open.id);
            m.add("answer", absentAnswer("pick", s.open.json));
            answer(s, m);
            return;
        }
        if (s.request == null) {
            send(s, promptMessage(s.open));     // a request from another player stays in front until answered
        }
        // With every step asking, a seat nobody is at would hold each step up until the next
        // absence tick (up to a second, about ten times a turn): once it is away long enough to
        // be passed for, its priority is passed as soon as it is asked.
        Away.State away = s.open.kind.equals("priority") && playing() ? away(s, System.currentTimeMillis()) : null;
        if (away != null && System.currentTimeMillis() - away.since() >= config.absentPassSeconds() * 1000L) {
            String id = s.open.id;
            run(() -> {
                if (playing() && away(s, System.currentTimeMillis()) != null && !s.conceded && s.session != null
                        && s.open != null && s.open.id.equals(id)) {
                    closePrompt(s);
                    s.lastWasAct = false;
                    s.session.sendBoolean(gameId, false);
                }
            });
        }
    }

    /**
     * Takes what the engine refused for this question out of the prompt's offers. Never below what a pick needs: with
     * fewer left than its minimum every candidate the engine offers stays, so no pick goes out that cannot be answered.
     */
    private static void withoutRefused(Seat s, Prompts.Open open) {
        if (s.refused.isEmpty()) {
            return;
        }
        if (open.kind.equals("pick") && open.json.has("min")) {
            int left = 0;
            for (String key : new String[]{"objects", "seats"}) {
                if (open.json.has(key) && open.json.get(key).isJsonArray()) {
                    for (JsonElement e : open.json.getAsJsonArray(key)) {
                        if (!s.refused.contains(e.getAsString())) {
                            left++;
                        }
                    }
                }
            }
            if (left < open.json.get("min").getAsInt()) {
                s.refused.clear();
                return;
            }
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
        if (playing() && s.session != null && m.has("answer") && m.get("answer").isJsonObject()) {
            if (s.request != null && s.request.id().equals(id)) {
                answerRequest(s, m.getAsJsonObject("answer"));
                return;
            }
            if (id.equals(s.mull.offerId) || id.equals(s.mull.bottomId)) {
                answerMulligan(s, id, m.getAsJsonObject("answer"));
                return;
            }
        }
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
        if (open.kind.equals("priority") && open.held) {
            // The player answered the priority they held: the hold is used up (a new act may hold again, below).
            s.holdNext = false;
        }
        if (Flow.forgetCast(open.kind.equals("priority") && open.held, kind)) {
            // Before the pass: or the engine passes the seat's next priority for it (see Flow.forgetCast).
            x.sendAction(gameId, PlayerAction.PASS_PRIORITY_CANCEL_ALL_ACTIONS, null);
        }
        switch (kind) {
            case "pass" -> {
                String until = a.has("until") && a.get("until").isJsonPrimitive() ? a.get("until").getAsString() : null;
                GameView gv = ep.view() != null ? ep.view() : s.view;
                boolean stackEmpty = gv == null || gv.getStack() == null || gv.getStack().isEmpty();
                boolean own = gv != null && s.meta.playerId != null && s.meta.playerId.equals(gv.getActivePlayerId());
                String flow = open.json.has("flow") ? open.json.get("flow").getAsString() : null;
                if (gv != null && Flow.stopReached(s.stopAt, gv.getStep(), stackEmpty)) {
                    s.stopAt = null;        // the older long pass got where it was going, and this answers it
                }
                if (gv != null && Flow.COMBAT.equals(flow)) {
                    s.combatAsked = combatKey(gv);      // asked once at each point of a combat
                }
                Flow.LongPass pass = Flow.longPass(until, gv == null ? null : gv.getStep(), stackEmpty, own, flow);
                if (pass.action() == null) {
                    s.okToAll = pass.okToAll() ? new HashSet<>(gv.getStack().keySet()) : null;
                    syncStops(s);
                    deliver(s, () -> x.sendBoolean(gameId, false));
                } else {
                    s.okToAll = null;
                    s.stopAt = pass.stop();
                    s.noAttackTurn = pass.noAttack() && gv != null ? gv.getTurn() : -1;
                    syncStops(s);           // a pass to a step the engine would skip needs the engine's stop there
                    closePrompt(s);
                    longPass(s, pass.action());
                }
            }
            case "act" -> {
                UUID object = table.engineId(a.get("object").getAsString());
                // Checked against the seat's newest view, not the one the prompt came with: after an undo the engine
                // sends an update and asks nothing again, so the prompt's own view is from before the undo.
                GameView gv = Prompts.playView(ep.view(), s.view);
                // Only what the engine marked as playable for this seat goes to it.
                if (object == null || gv == null || gv.getCanPlayObjects() == null || !gv.getCanPlayObjects().containsObject(object)) {
                    reject(s, "bad_answer", "That cannot be played or used now.");
                    return;
                }
                s.lastWasAct = true;
                s.activating = true;
                s.manaSource = a.get("object").getAsString();
                stopBackingOut(s);
                s.stackAtAct = gv.getStack() == null ? Set.of() : new HashSet<>(gv.getStack().keySet());
                s.castId = null;
                if (a.has("hold") && a.get("hold").getAsBoolean()) {
                    // Ctrl or Cmd with the act: the player keeps priority after this spell (CR 117.3c).
                    s.holdNext = true;
                    x.sendAction(gameId, PlayerAction.HOLD_PRIORITY, null);
                }
                // An ability named with the act (from the card's actions) answers XMage's picker for this object.
                s.wantAbility = null;
                if (a.has("ability") && !a.get("ability").isJsonNull()) {
                    mage.players.PlayableObjectStats stats = gv.getCanPlayObjects().getStats(object);
                    String wanted = a.get("ability").getAsString();
                    if (stats != null) {
                        for (UUID ability : stats.getPlayableAbilityIds()) {
                            if (ability.toString().equals(wanted)) {
                                s.wantAbility = ability;
                            }
                        }
                    }
                    if (s.wantAbility == null) {
                        reject(s, "bad_answer", "That ability cannot be used now.");
                        return;
                    }
                }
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
                int minPicks = open.json.has("min") ? open.json.get("min").getAsInt() : 0;
                if (ids.size() < minPicks) {
                    reject(s, "bad_answer", "Choose at least " + minPicks + " here.");
                    return;
                }
                if (new HashSet<>(ids).size() != ids.size()) {
                    reject(s, "bad_answer", "Each can be chosen only once here.");
                    return;
                }
                if (open.json.has("purpose") && "openingHand".equals(open.json.get("purpose").getAsString())) {
                    s.openingPick = raw.size() > 0 ? raw.get(0).getAsString() : null;
                }
                sequence(s, new Sequencers.Pick(ids, true));     // an answer is the whole pick: the bridge says "done" for the rest
            }
            case "order" -> {
                List<UUID> ids = engineIds(a.getAsJsonArray("ids"));
                if (ids == null) {
                    reject(s, "bad_answer", "Unknown id in the order.");
                    return;
                }
                s.triggerOrder = new ArrayList<>(ids);       // kept for XMage's next asks of the same triggers
                sequence(s, new Sequencers.Order(ids));
            }
            case "choice" -> {
                JsonArray keys = a.getAsJsonArray("keys");
                boolean noModes = s.open.modes && s.open.json.get("min").getAsInt() == 0;
                if (keys.size() == 0 && !noModes) {
                    cancelOpen(s);
                    return;
                }
                if (s.open.modes) {
                    // Several modes at once: the first goes now, the others when XMage asks for the next. A mode the
                    // prompt lets repeat may be named more than once; no keys at all, where min is 0, is "none".
                    int min = s.open.json.get("min").getAsInt();
                    int max = s.open.json.get("max").getAsInt();
                    boolean repeats = s.open.json.has("repeats") && s.open.json.get("repeats").getAsBoolean();
                    java.util.ArrayDeque<UUID> chosen = new java.util.ArrayDeque<>();
                    for (JsonElement k : keys) {
                        UUID found = null;
                        for (UUID u : ep.abilities().keySet()) {
                            if (u.toString().equals(k.getAsString()) && !Prompts.isModeControl(u)) {
                                found = u;
                            }
                        }
                        if (found == null) {
                            reject(s, "bad_answer", "That is not one of the options.");
                            return;
                        }
                        if (!repeats && chosen.contains(found)) {
                            reject(s, "bad_answer", "Each mode can be chosen only once here.");
                            return;
                        }
                        chosen.add(found);
                    }
                    if (chosen.size() < min || chosen.size() > max) {
                        reject(s, "bad_answer", "Choose " + (min == max ? String.valueOf(max) : min + " to " + max) + " modes.");
                        return;
                    }
                    if (chosen.isEmpty()) {
                        if (!ep.abilities().containsKey(mage.abilities.Modes.CHOOSE_OPTION_DONE_ID)) {
                            reject(s, "bad_answer", "Choose at least one mode.");
                            return;
                        }
                        deliver(s, () -> x.sendUuid(gameId, mage.abilities.Modes.CHOOSE_OPTION_DONE_ID));
                        return;
                    }
                    UUID first = chosen.poll();
                    s.modeQueue = chosen;
                    deliver(s, () -> x.sendUuid(gameId, first));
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
                if (a.has("special") && a.get("special").isJsonPrimitive() && a.get("special").getAsBoolean()) {
                    // Delve, convoke, improvise: XMage's "special" payment, which then asks what to use.
                    if (!open.json.has("special")) {
                        reject(s, "bad_answer", "There is no special way to pay this cost.");
                        return;
                    }
                    deliver(s, () -> x.sendString(gameId, "special"));
                } else if (a.has("source") && !a.get("source").isJsonNull()) {
                    String named = a.get("source").getAsString();
                    UUID source = table.engineId(named);
                    if (source == null || !open.offered.contains(named)) {
                        reject(s, "bad_answer", "That cannot pay for this cost.");
                        return;
                    }
                    s.manaTried.put(Prompts.signature(ep), new String[]{named, open.id});
                    s.manaSource = named;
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
                    if (open.offered.isEmpty() && open.json.getAsJsonArray("pool").isEmpty()) {
                        reject(s, "mana_unpaid", "Nothing here can pay the rest. Cancel to take the spell back.");
                        return;
                    }
                    closePrompt(s);
                    s.autoPay = true;
                    s.autoPayAsked = true;      // the player's own "pay the rest": goes on with the switch off too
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
                    if (open.json.has("defenders") && !open.json.getAsJsonArray("defenders").contains(e.getAsJsonObject().get("defender"))) {
                        // A player who has left the game, a battle it protects: not offered, so not sent to the engine.
                        reject(s, "bad_answer", "That player or permanent cannot be attacked.");
                        return;
                    }
                    attacks.put(attacker, defender);
                }
                sequence(s, new Sequencers.Attack(attacks));
            }
            case "blockers" -> {
                // One blocker may be named with several attackers (Palace Guard): all of them are kept.
                Map<UUID, Set<UUID>> blocks = new LinkedHashMap<>();
                for (JsonElement e : a.getAsJsonArray("blocks")) {
                    UUID blocker = table.engineId(e.getAsJsonObject().get("blocker").getAsString());
                    UUID attacker = table.engineId(e.getAsJsonObject().get("attacker").getAsString());
                    if (blocker == null || attacker == null) {
                        reject(s, "bad_answer", "Unknown blocker or attacker.");
                        return;
                    }
                    blocks.computeIfAbsent(blocker, k -> new java.util.LinkedHashSet<>()).add(attacker);
                }
                sequence(s, Sequencers.Block.several(blocks));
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
                JsonObject amounts = a.has("amounts") && a.get("amounts").isJsonObject() ? a.getAsJsonObject("amounts") : null;
                // XMage takes a split that breaks its limits and uses its own default instead: checked here.
                String problem = Prompts.distributeProblem(open.json, open.amongKeys, amounts);
                if (problem != null) {
                    reject(s, "bad_answer", problem);
                    return;
                }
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
     * "Pay the rest": one payment per engine question until the engine stops asking. Mana
     * floating in the pool that can go to the cost is spent first (it is lost at the end of the
     * step anyway; XMage itself leaves mana that was in the pool before the spell untouched until
     * it is clicked), colourless before colours. Then one source is tapped at a time, the least
     * flexible first (a basic land before a land of two colours before one of any colour). A
     * pool colour or source that changes nothing is skipped. Returns false when nothing is left
     * to spend or tap; the player then pays by hand or cancels, and a cancel takes the whole
     * spell back, taps included.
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
        String letter = Prompts.poolFirst(probe.json.getAsJsonArray("pool"));
        if (letter != null) {
            s.engine = null;
            s.answeredSig = sig;
            s.lastSent = letter;                // the same question back: this colour is not offered again
            return s.session.sendManaType(gameId, s.meta.playerId, manaType(letter));
        }
        GameView gv = ep.view() != null ? ep.view() : s.view;
        String best = null;
        int bestScore = Integer.MAX_VALUE;
        for (String id : probe.offered) {
            UUID object = table.engineId(id);
            if (object == null || gv == null || !Prompts.isFreeManaSource(gv, object)) {
                continue;       // never a Treasure, a Signet or anything else with a cost beyond tapping
            }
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
        s.manaSource = best;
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
                GameView at = s.view;
                later(LONG_PASS_RESEND_MS, () -> resendLongPass(s, x, action, at, 1));
            }
        };
        if (wait <= 0) {
            send.run();
        } else {
            later(wait, send);
        }
    }

    /**
     * A long pass that XMage dropped (it landed before the engine was waiting, the settle time notwithstanding) leaves
     * the engine waiting on a seat whose prompt is closed. A pass that was taken shows at once: the engine asks the
     * seat something, or asks someone else, and then the seat's view names that player as the one with priority (the
     * engine tells every other seat whom it waits for). With neither after a second, in the same turn and step, the
     * pass is sent again. Never when anything was asked: XMage would take the wake-up as that question's answer.
     */
    private void resendLongPass(Seat s, XmageSession x, PlayerAction action, GameView at, int attempt) {
        if (!playing() || s.session != x || s.conceded || s.reconnecting || s.view == null || at == null) {
            return;
        }
        boolean asked = s.open != null || s.engine != null || s.pending != null;
        boolean hasPriority = s.meta.id.equals(table.seatOfName(s.view.getPriorityPlayerName()));
        boolean samePlace = s.view.getTurn() == at.getTurn() && s.view.getStep() == at.getStep();
        if (!Flow.resend(asked, hasPriority, samePlace)) {
            return;
        }
        System.out.println("[room " + code + "] seat " + s.meta.id + ": " + action + " showed no effect after "
                + LONG_PASS_RESEND_MS + " ms, sent again (" + attempt + ")");
        x.sendAction(gameId, action, null);
        if (attempt < LONG_PASS_RESENDS) {
            later(LONG_PASS_RESEND_MS, () -> resendLongPass(s, x, action, at, attempt + 1));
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
                if (open.kind.equals("pick") && s.activating && Boolean.TRUE.equals(Prompts.emptyOk(ep))) {
                    // XMage reads this "no" as "done": the cast goes on, and is taken back at its payment.
                    s.backingOut = true;
                }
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
        send(s, promptNow(s));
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

    // ------------------------------------------------------------------ manual actions
    // Manual mode (Manual.java): a hand action from the table is checked against the state its player last saw, asked
    // of the players whose things it touches (relaxed tables), then carried out by the engine extension
    // (play-engine-ext) at the player's priority, as a game action; the engine announces it to everyone. The player
    // follows it by {t:"manual", id, status}.

    /** The table's rule level: strict until the lobby says otherwise and the engine has the extension. */
    private Manual.Level manualLevel = Manual.Level.STRICT;
    /** The game log's order, for the seat that listens to it. */
    private final Map<String, ChatOrder> chatOrders = new java.util.HashMap<>();
    private int manualSeq;
    /** Since when the engine's log lines are hidden (inside a manual action), 0 when they are not. */
    private long manualLogMutedAt;
    private static final long MANUAL_LOG_MUTE_MAX_MS = 120_000;
    /** Actions sent to the engine and not answered yet, by the id the engine got. */
    private final Map<String, ManualSent> manualSent = new LinkedHashMap<>();
    /** Requests waiting behind the one a seat is shown, by seat. */
    private final Map<String, Deque<Request>> waitingRequests = new java.util.HashMap<>();
    private static final long MANUAL_ASK_MS = 60_000;
    private static final long MANUAL_WAKE_REPLY_MS = 15_000;
    private static final java.security.SecureRandom DICE = new java.security.SecureRandom();

    /** A manual action waiting for the players it touches to allow it. */
    private static final class ManualAsk {
        final String engineId;
        final Seat actor;
        final String clientId;
        final Manual.Plan plan;
        final Set<String> waiting;
        boolean over;

        ManualAsk(String engineId, Seat actor, String clientId, Manual.Plan plan) {
            this.engineId = engineId;
            this.actor = actor;
            this.clientId = clientId;
            this.plan = plan;
            this.waiting = new java.util.LinkedHashSet<>(plan.ask());
        }
    }

    private record ManualSent(Seat seat, String clientId, long at) {
    }

    private void manual(Seat s, JsonObject m) {
        String clientId = m.has("id") && m.get("id").isJsonPrimitive() ? m.get("id").getAsString() : "";
        if (clientId.isEmpty()) {
            clientId = "m" + (manualSeq + 1);
        } else if (clientId.length() > 40) {
            clientId = clientId.substring(0, 40);
        }
        JsonObject action = m.has("action") && m.get("action").isJsonObject() ? m.getAsJsonObject("action") : null;
        if (action == null) {
            manualStatus(s, clientId, "refused", "No action was given.");
            return;
        }
        if (!playing() || s.session == null || s.conceded || s.left) {
            manualStatus(s, clientId, "refused", "The game is not running for you.");
            return;
        }
        JsonObject seen = s.lastState == null ? null : JsonParser.parseString(s.lastState).getAsJsonObject();
        Manual.Plan plan;
        try {
            plan = Manual.plan(action, seen, s.meta.id, manualLevel, table::engineId);
        } catch (Manual.Refusal r) {
            manualStatus(s, clientId, "refused", r.getMessage());
            return;
        }
        String engineId = "m" + (++manualSeq);
        if (plan.engineKind() == null || plan.kind().equals("roll") || plan.kind().equals("coin")) {
            roll(s, clientId, plan);
            return;
        }
        if (plan.ask().isEmpty()) {
            manualSend(s, engineId, clientId, plan);
            return;
        }
        // Relaxed: the players whose things it touches are asked first; somebody away cannot be asked.
        List<String> names = new ArrayList<>();
        for (String seatId : plan.ask()) {
            Seat o = seats.get(seatId);
            if (o == null || o.client == null || o.conceded || o.left) {
                manualStatus(s, clientId, "denied", (o == null ? "That player" : o.meta.displayName) + " is away and cannot be asked.");
                return;
            }
            names.add(o.meta.displayName);
        }
        // One question to the others at a time per player, and a pause after a refusal (ManualAskLimit).
        String notNow = manualAsks.refusal(s.meta.id, System.currentTimeMillis());
        if (notNow != null) {
            manualStatus(s, clientId, "refused", notNow);
            return;
        }
        manualAsks.asked(s.meta.id);
        ManualAsk ask = new ManualAsk(engineId, s, clientId, plan);
        manualStatus(s, clientId, "asking", "Waiting for " + String.join(" and ", names) + " to allow it.");
        for (String seatId : plan.ask()) {
            Seat o = seats.get(seatId);
            JsonObject p = new JsonObject();
            String id = o.meta.id + "-r" + (++o.requests);
            p.addProperty("id", id);
            p.addProperty("text", s.meta.displayName + " asks to " + plan.text() + " (manual). Allow it?");
            if (plan.source() != null) {
                p.addProperty("source", plan.source());
            } else {
                p.add("source", com.google.gson.JsonNull.INSTANCE);
            }
            p.addProperty("cancellable", false);
            p.addProperty("kind", "yesNo");
            p.addProperty("yes", "Allow");
            p.addProperty("no", "Refuse");
            p.addProperty("purpose", "manualApproval");
            showRequest(o, new Request(id, p, null, ask));
        }
        later(MANUAL_ASK_MS, () -> {
            if (!ask.over) {
                manualDecided(ask, false, "Nobody answered in time.");
            }
        });
    }

    /**
     * Shows a request. XMage's own requests behave as before manual mode (a new one replaces the one shown); a manual
     * approval shown at the time steps back and comes again after. A manual approval waits behind whatever is shown.
     */
    private void showRequest(Seat s, Request r) {
        Deque<Request> queue = waitingRequests.computeIfAbsent(s.meta.id, k -> new ArrayDeque<>());
        if (s.request != null && r.manual() != null) {
            queue.addLast(r);
            return;
        }
        if (s.request != null && s.request.manual() != null) {
            queue.addFirst(s.request);
        }
        s.request = r;
        send(s, promptNow(s));
    }

    /** The next queued request of the seat that is still wanted, or null. */
    private Request nextRequest(Seat s) {
        Deque<Request> queue = waitingRequests.get(s.meta.id);
        Request r;
        while (queue != null && (r = queue.poll()) != null) {
            if (r.manual() == null || !r.manual().over) {
                return r;
            }
        }
        return null;
    }

    private void manualAnswered(Seat s, ManualAsk ask, boolean yes) {
        if (ask.over) {
            return;
        }
        if (!yes) {
            manualDecided(ask, false, s.meta.displayName + " did not allow it.");
            return;
        }
        ask.waiting.remove(s.meta.id);
        if (ask.waiting.isEmpty()) {
            manualDecided(ask, true, null);
        }
    }

    private void manualDecided(ManualAsk ask, boolean allowed, String why) {
        ask.over = true;
        manualAsks.decided(ask.actor.meta.id, allowed, System.currentTimeMillis());
        for (Seat o : seats.values()) {
            if (o.request != null && o.request.manual() == ask) {
                o.request = nextRequest(o);
                send(o, promptNow(o));
            }
        }
        Seat s = ask.actor;
        if (!allowed) {
            manualStatus(s, ask.clientId, "denied", why);
            return;
        }
        if (!playing() || s.session == null || s.conceded) {
            manualStatus(s, ask.clientId, "refused", "The game is not running for you.");
            return;
        }
        manualSend(s, ask.engineId, ask.clientId, ask.plan);
    }

    /**
     * Sends the action to the engine (as the data of a player action XMage's own player ignores). The engine keeps it
     * for the player's priority: at once when the player's priority question is open (the engine then asks priority
     * again, which replaces the prompt shown), otherwise when the player next gets priority.
     */
    private void manualSend(Seat s, String engineId, String clientId, Manual.Plan plan) {
        String wire = ManualWire.command(engineId, plan.engineKind(), plan.engineArgs());
        manualSent.put(engineId, new ManualSent(s, clientId, System.currentTimeMillis()));
        boolean atPriority = s.open != null && "priority".equals(s.open.kind) && s.pending == null;
        if (!s.session.sendAction(gameId, PlayerAction.CLIENT_REPLAY_ACTION, wire)) {
            manualSent.remove(engineId);
            manualStatus(s, clientId, "refused", "The rules engine could not be reached.");
            return;
        }
        if (!atPriority) {
            manualStatus(s, clientId, "queued", "It is done when you next get priority.");
            return;
        }
        later(MANUAL_WAKE_REPLY_MS, () -> {
            // Still no answer: the priority question was already over when it came. It waits for the next one.
            if (manualSent.containsKey(engineId)) {
                manualStatus(s, clientId, "queued", "It is done when you next get priority.");
            }
        });
    }

    /**
     * The engine marks where a manual action begins and ends in the game log; its own lines between the marks
     * ("Ana loses 3 life", "puts Forest onto the Battlefield") are left out, so the action shows as the one
     * "(manual)" line the engine writes after the end mark. True when the line is a mark or hidden. A begin mark with
     * no end (an engine gone wrong) stops hiding after two minutes.
     */
    private boolean manualLogHidden(String line) {
        ManualWire.Mark mark = ManualWire.mark(line);
        if (mark != null) {
            manualLogMutedAt = mark.begin() ? System.currentTimeMillis() : 0;
            return true;
        }
        if (manualLogMutedAt != 0 && System.currentTimeMillis() - manualLogMutedAt > MANUAL_LOG_MUTE_MAX_MS) {
            manualLogMutedAt = 0;
        }
        return manualLogMutedAt != 0;
    }

    /** The engine's answer to a manual action (a personal message); true when the message was one. */
    private boolean manualReply(Seat s, String message) {
        ManualWire.Reply r = ManualWire.reply(message);
        if (r == null) {
            return false;
        }
        ManualSent sent = manualSent.remove(r.id());
        if (sent != null) {
            manualStatus(sent.seat(), sent.clientId(), r.ok() ? "done" : "refused",
                    r.ok() ? null : r.message() == null ? "The engine refused it." : r.message());
        }
        return true;
    }

    /** Dice and coins: rolled here, shown to everyone in the log. */
    private void roll(Seat s, String clientId, Manual.Plan plan) {
        int count = Integer.parseInt(plan.engineArgs().get("count"));
        int sides = Integer.parseInt(plan.engineArgs().get("sides"));
        boolean coin = plan.kind().equals("coin");
        List<String> results = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            int n = DICE.nextInt(sides) + 1;
            results.add(coin ? (n == 1 ? "heads" : "tails") : String.valueOf(n));
        }
        String what = coin ? (count == 1 ? "flips a coin" : "flips " + count + " coins")
                : (count == 1 ? "rolls a d" + sides : "rolls " + count + "d" + sides);
        log(s.meta.displayName + " " + what + ": " + String.join(", ", results) + " (manual)", s.meta.id);
        manualStatus(s, clientId, "done", null);
    }

    private void manualStatus(Seat s, String id, String status, String message) {
        JsonObject o = new JsonObject();
        o.addProperty("t", "manual");
        o.addProperty("id", id);
        o.addProperty("status", status);
        if (message != null) {
            o.addProperty("message", message);
        }
        send(s, o.toString());
    }

    // ------------------------------------------------------------------ messages out

    /** To the seat's browser, with the face-down cards it may not look at under their aliases (FaceAlias). */
    private void send(Seat s, String json) {
        if (s.client != null) {
            s.client.send(config.faceAlias() ? s.alias.out(json) : json);
        }
    }

    private void broadcast(String json) {
        for (Seat s : seats.values()) {
            send(s, json);
        }
        social.broadcast(json);                          // social: spectators get the log, presence, over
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
                + seats.size() + " seats after " + END_INFO_WAIT_MS / 1000 + " s)") + ", prompt kinds seen " + promptKinds + ", passed with no response " + noResponsePasses
                + ", hidden steps passed " + stepPasses);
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
        boolean browser = social.spectatorCount() > 0 || seats.values().stream().anyMatch(x -> x.client != null);
        // Closed only with no browser attached and an engine that has gone quiet; a table that is watched stays.
        if ((stage == Stage.RUNNING || stage == Stage.STARTING)
                && Away.idleClose(browser, lastBrowserAt, lastEngineAt, lastActivity, System.currentTimeMillis(), idleMs)) {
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
        XmageSession ownerSession = owner == null ? null : owner.session;
        List<XmageSession> sessions = new ArrayList<>();
        for (Seat s : seats.values()) {
            if (s.session != null) {
                sessions.add(s.session);
                s.session = null;
            }
        }
        UUID game = gameId;
        UUID table = tableId;
        String room = code;
        // A game still on (the room closed or failed): each seat quits the match.
        for (XmageSession x : sessions) {
            if (game != null && stage != Stage.OVER) {
                try {
                    x.quitMatch(game);
                } catch (RuntimeException e) {
                    // already gone
                }
            }
        }
        // A drawn game leaves XMage's one-game match waiting in sideboarding for a next game, holding one of its
        // game threads until every player has quit there. Only removing the table while it is in that state lets
        // the thread go (every player then leaves it, and leaving a sideboarding table quits the match); removed
        // earlier, or never, the thread waits forever. So after the game, the table is watched until the engine has
        // moved on from the game, then removed, and only then do the sessions log out.
        if (stage != Stage.OVER) {
            removeTable(room, ownerSession, table);
            logOut(sessions);
        } else {
            releaseAfterGame(room, ownerSession, table, sessions, 0);
        }
    }

    private static void releaseAfterGame(String room, XmageSession owner, UUID table, List<XmageSession> sessions, int tick) {
        ENGINE_RELEASE.schedule(() -> {
            mage.constants.TableState state = tableState(owner, table);
            boolean moved = state == null || state == mage.constants.TableState.SIDEBOARDING || state == mage.constants.TableState.FINISHED;
            if (!moved && tick < ENGINE_RELEASE_TICKS) {
                releaseAfterGame(room, owner, table, sessions, tick + 1);
                return;
            }
            if (state != null) {
                removeTable(room, owner, table);
                System.out.println("[room " + room + "] engine table removed (" + state + ")");
            }
            logOut(sessions);
        }, 1, TimeUnit.SECONDS);
    }

    /** The engine table's state, or null when the engine no longer has it (or cannot say). */
    private static mage.constants.TableState tableState(XmageSession owner, UUID table) {
        if (owner == null || table == null) {
            return null;
        }
        try {
            for (mage.view.TableView v : owner.raw().getTables(owner.roomId())) {
                if (table.equals(v.getTableId())) {
                    return v.getTableState();
                }
            }
        } catch (Exception e) {
            // the engine cannot say
        }
        return null;
    }

    private static void logOut(List<XmageSession> sessions) {
        for (XmageSession x : sessions) {
            try {
                x.disconnect();
            } catch (RuntimeException e) {
                // already gone
            }
        }
    }

    private static void removeTable(String room, XmageSession owner, UUID table) {
        if (owner == null || table == null) {
            return;
        }
        try {
            owner.removeTable(table);
        } catch (RuntimeException e) {
            System.err.println("[room " + room + "] removing the engine table: " + e.getMessage());
        }
    }

    /** How many seconds after a game the engine table is watched for the engine to move on from it. */
    private static final int ENGINE_RELEASE_TICKS = 60;
    private static final ScheduledExecutorService ENGINE_RELEASE = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "bridge-engine-release");
        t.setDaemon(true);
        return t;
    });

    private void dispose() {
        if (stage == Stage.CLOSED) {
            return;
        }
        stage = Stage.CLOSED;
        social.closeAll(1000, "room closed");            // social: spectators go with the room
        table.tokenArt.unlisten(artArrived);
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

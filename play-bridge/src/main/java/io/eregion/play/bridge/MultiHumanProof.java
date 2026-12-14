package io.eregion.play.bridge;

import mage.cards.decks.DeckCardLists;
import mage.choices.Choice;
import mage.constants.PhaseStep;
import mage.interfaces.callback.ClientCallback;
import mage.interfaces.callback.ClientCallbackMethod;
import mage.players.PlayerType;
import mage.view.AbilityPickerView;
import mage.view.CardView;
import mage.view.GameClientMessage;
import mage.view.GameTypeView;
import mage.view.GameView;
import mage.view.PermanentView;
import mage.view.PlayerView;
import mage.view.TableClientMessage;
import mage.view.TableView;
import org.apache.log4j.BasicConfigurator;
import org.apache.log4j.Level;
import org.apache.log4j.Logger;

import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;

/**
 * Proof: N human XMage sessions held by this one process sit at one Commander
 * table, each gets its own callbacks, view and prompts, and each plays a full
 * turn (keep hand, play a land, try to cast a creature, pass).
 *
 * Usage: MultiHumanProof [humans=3] [gameType="Commander Free For All"] [rounds=1] [host=localhost] [port=17171]
 * rounds = how many turns each human takes before the proof stops.
 */
public final class MultiHumanProof {

    static final long START = System.currentTimeMillis();

    static synchronized void log(String who, String text) {
        System.out.printf("%6.2fs [%s] %s%n", (System.currentTimeMillis() - START) / 1000.0, who, text);
    }

    /** One seated human: session plus a tiny auto-player that answers every prompt. */
    static final class Seat {
        final XmageSession session;
        final Map<ClientCallbackMethod, AtomicInteger> counts =
                Collections.synchronizedMap(new EnumMap<>(ClientCallbackMethod.class));
        final Map<String, AtomicInteger> promptTexts = new ConcurrentHashMap<>();
        volatile UUID gameId;
        volatile UUID playerId;
        volatile GameView view;
        volatile boolean over;
        volatile String lastSummaryKey = "";
        int landTurn = -1;
        int castTurn = -1;
        int attackTurn = -1;
        int myTurnsSeen = 0;
        int lastTurn = -1;

        Seat(String name) {
            session = new XmageSession(name);
            session.onCallback(this::handle);
            session.onMessage(m -> log(name, "MESSAGE " + m.replace('\n', ' ')));
            session.onDisconnect(() -> log(name, "DISCONNECTED"));
        }

        String name() {
            return session.userName();
        }

        void handle(ClientCallback cb) {
            ClientCallbackMethod m = cb.getMethod();
            counts.computeIfAbsent(m, k -> new AtomicInteger()).incrementAndGet();
            Object data = cb.getData();
            switch (m) {
                case JOINED_TABLE -> log(name(), "JOINED_TABLE");
                case START_GAME -> {
                    TableClientMessage t = (TableClientMessage) data;
                    gameId = t.getGameId();
                    playerId = t.getPlayerId();
                    log(name(), "START_GAME game=" + gameId + " player=" + playerId);
                    session.joinGame(gameId);
                }
                case GAME_INIT -> {
                    view = (GameView) data;
                    log(name(), "GAME_INIT " + summary(view));
                }
                case GAME_UPDATE -> {
                    view = (GameView) data;
                    summarize("GAME_UPDATE");
                }
                case GAME_UPDATE_AND_INFORM, GAME_INFORM_PERSONAL -> {
                    GameClientMessage g = (GameClientMessage) data;
                    if (g.getGameView() != null) {
                        view = g.getGameView();
                    }
                    summarize(m.name());
                }
                case GAME_ASK -> {
                    GameClientMessage g = (GameClientMessage) data;
                    view = g.getGameView();
                    String text = plain(g.getMessage());
                    notePrompt(m, text);
                    // Keep every hand; say no to anything else.
                    log(name(), "GAME_ASK \"" + text + "\" options=" + g.getOptions() + " -> false");
                    session.sendBoolean(gameId, false);
                }
                case GAME_SELECT -> {
                    GameClientMessage g = (GameClientMessage) data;
                    view = g.getGameView();
                    notePrompt(m, plain(g.getMessage()));
                    summarize("GAME_SELECT");
                    String text = plain(g.getMessage());
                    if (text.startsWith("Select attackers") || text.startsWith("Select blockers")) {
                        onDeclare(g, text);
                    } else {
                        onPriority(g);
                    }
                }
                case GAME_TARGET -> {
                    GameClientMessage g = (GameClientMessage) data;
                    view = g.getGameView();
                    String text = plain(g.getMessage());
                    notePrompt(m, text);
                    UUID pick = null;
                    if (g.getTargets() != null && !g.getTargets().isEmpty()) {
                        pick = g.getTargets().iterator().next();
                    } else if (g.getCardsView1() != null && !g.getCardsView1().isEmpty()) {
                        pick = g.getCardsView1().keySet().iterator().next();
                    }
                    log(name(), "GAME_TARGET \"" + text + "\" required=" + g.isFlag()
                            + " targets=" + (g.getTargets() == null ? 0 : g.getTargets().size())
                            + " cards=" + (g.getCardsView1() == null ? 0 : g.getCardsView1().size())
                            + " options=" + g.getOptions() + " -> " + pick);
                    if (pick != null) {
                        session.sendUuid(gameId, pick);
                    } else {
                        session.sendBoolean(gameId, false);
                    }
                }
                case GAME_CHOOSE_ABILITY -> {
                    AbilityPickerView a = (AbilityPickerView) data;
                    view = a.getGameView();
                    notePrompt(m, plain(a.getMessage()));
                    log(name(), "GAME_CHOOSE_ABILITY \"" + plain(a.getMessage()) + "\" choices=" + a.getChoices().values());
                    session.sendUuid(gameId, a.getChoices().keySet().iterator().next());
                }
                case GAME_CHOOSE_CHOICE -> {
                    GameClientMessage g = (GameClientMessage) data;
                    Choice c = g.getChoice();
                    notePrompt(m, plain(c.getMessage()));
                    String answer = c.isKeyChoice()
                            ? c.getKeyChoices().keySet().iterator().next()
                            : c.getChoices().iterator().next();
                    log(name(), "GAME_CHOOSE_CHOICE \"" + plain(c.getMessage()) + "\" keyChoice=" + c.isKeyChoice()
                            + " choices=" + (c.isKeyChoice() ? c.getKeyChoices() : c.getChoices()) + " -> " + answer);
                    session.sendString(gameId, answer);
                }
                case GAME_CHOOSE_PILE -> {
                    notePrompt(m, plain(((GameClientMessage) data).getMessage()));
                    session.sendBoolean(gameId, true);
                }
                case GAME_PLAY_MANA -> {
                    GameClientMessage g = (GameClientMessage) data;
                    view = g.getGameView();
                    String text = plain(g.getMessage());
                    notePrompt(m, text.replaceAll("\\{[^}]*}", "{..}"));
                    UUID source = untappedPlayableLand();
                    log(name(), "GAME_PLAY_MANA \"" + text + "\" options=" + g.getOptions() + " -> "
                            + (source == null ? "cancel" : "tap " + source));
                    if (source != null) {
                        session.sendUuid(gameId, source);
                    } else {
                        session.sendBoolean(gameId, false);
                    }
                }
                case GAME_PLAY_XMANA -> {
                    notePrompt(m, plain(((GameClientMessage) data).getMessage()));
                    session.sendBoolean(gameId, false);
                }
                case GAME_GET_AMOUNT -> {
                    GameClientMessage g = (GameClientMessage) data;
                    notePrompt(m, plain(g.getMessage()));
                    session.sendInteger(gameId, g.getMin());
                }
                case GAME_GET_MULTI_AMOUNT -> {
                    GameClientMessage g = (GameClientMessage) data;
                    notePrompt(m, "multi amount");
                    session.sendString(gameId, g.getMessages().stream()
                            .map(x -> String.valueOf(x.defaultValue)).collect(Collectors.joining(" ")));
                }
                case GAME_OVER -> {
                    over = true;
                    log(name(), "GAME_OVER " + plain(((GameClientMessage) data).getMessage()));
                }
                case END_GAME_INFO -> log(name(), "END_GAME_INFO");
                case GAME_ERROR -> log(name(), "GAME_ERROR " + data);
                case SHOW_USERMESSAGE -> log(name(), "SHOW_USERMESSAGE " + String.valueOf(data).replace('\n', ' '));
                case CHATMESSAGE -> { /* game log lines, counted only */ }
                default -> log(name(), m + " (not handled) data=" + (data == null ? null : data.getClass().getSimpleName()));
            }
        }

        void notePrompt(ClientCallbackMethod m, String text) {
            promptTexts.computeIfAbsent(m + " \"" + text + "\"", k -> new AtomicInteger()).incrementAndGet();
        }

        /** Declare attackers: send one creature (the server then asks for the defender), then done. Never block. */
        @SuppressWarnings("unchecked")
        void onDeclare(GameClientMessage g, String text) {
            Object possible = g.getOptions() == null ? null : g.getOptions().get("possibleAttackers");
            log(name(), "GAME_SELECT \"" + text + "\" options=" + g.getOptions());
            if (text.startsWith("Select attackers") && attackTurn != view.getTurn()
                    && possible instanceof java.util.Collection<?> c && !c.isEmpty()) {
                attackTurn = view.getTurn();
                UUID attacker = (UUID) c.iterator().next();
                log(name(), "ACT attack with " + attacker);
                session.sendUuid(gameId, attacker);
                return;
            }
            session.sendBoolean(gameId, true);
        }

        /** Priority: act once or twice on my own main phase, otherwise pass. */
        void onPriority(GameClientMessage g) {
            GameView v = view;
            boolean myTurn = playerId != null && playerId.equals(v.getActivePlayerId());
            boolean main = v.getStep() == PhaseStep.PRECOMBAT_MAIN;
            if (myTurn && main && v.getStack().isEmpty() && v.getCanPlayObjects() != null) {
                if (landTurn != v.getTurn()) {
                    for (CardView c : v.getMyHand().values()) {
                        if (c.isLand() && v.getCanPlayObjects().containsObject(c.getId())) {
                            landTurn = v.getTurn();
                            log(name(), "ACT play land " + c.getName() + " (" + c.getExpansionSetCode() + " " + c.getCardNumber() + ")");
                            session.sendUuid(gameId, c.getId());
                            return;
                        }
                    }
                    landTurn = v.getTurn();
                }
                if (castTurn != v.getTurn()) {
                    castTurn = v.getTurn();
                    for (CardView c : v.getMyHand().values()) {
                        if (!c.isLand() && v.getCanPlayObjects().containsObject(c.getId())) {
                            log(name(), "ACT cast " + c.getName() + " " + c.getManaCostStr());
                            session.sendUuid(gameId, c.getId());
                            return;
                        }
                    }
                }
            }
            session.sendBoolean(gameId, false);
        }

        UUID untappedPlayableLand() {
            GameView v = view;
            PlayerView me = v.getMyPlayer();
            if (me == null) {
                return null;
            }
            for (PermanentView p : me.getBattlefield().values()) {
                if (p.isLand() && !p.isTapped()
                        && v.getCanPlayObjects() != null && v.getCanPlayObjects().containsObject(p.getId())) {
                    return p.getId();
                }
            }
            return null;
        }

        /** One line per turn/step change as this seat sees the game. */
        void summarize(String via) {
            GameView v = view;
            if (v == null) {
                return;
            }
            if (v.getTurn() != lastTurn) {
                lastTurn = v.getTurn();
                if (playerId != null && playerId.equals(v.getActivePlayerId())) {
                    myTurnsSeen++;
                }
            }
            String key = v.getTurn() + "/" + v.getStep();
            if (!key.equals(lastSummaryKey)) {
                lastSummaryKey = key;
                log(name(), via + " " + summary(v));
            }
        }

        String summary(GameView v) {
            StringBuilder sb = new StringBuilder();
            sb.append("T").append(v.getTurn()).append(' ').append(v.getPhase()).append('/').append(v.getStep())
                    .append(" active=").append(v.getActivePlayerName())
                    .append(" priority=").append(v.getPriorityPlayerName())
                    .append(" stack=").append(v.getStack().size())
                    .append(" myHand=").append(v.getMyHand().size()).append(" |");
            for (PlayerView p : v.getPlayers()) {
                sb.append(' ').append(p.getName())
                        .append("{life=").append(p.getLife())
                        .append(" hand=").append(p.getHandCount())
                        .append(" lib=").append(p.getLibraryCount())
                        .append(" bf=").append(p.getBattlefield().size())
                        .append(" gy=").append(p.getGraveyard().size())
                        .append(" cmd=").append(p.getCommandObjectList().size())
                        .append('}');
            }
            return sb.toString();
        }
    }

    static String plain(String html) {
        return html == null ? "" : html.replaceAll("<[^>]*>", "").replace("&nbsp;", " ").trim();
    }

    public static void main(String[] args) throws Exception {
        BasicConfigurator.configure();
        Logger.getRootLogger().setLevel(Level.WARN);

        int humans = args.length > 0 ? Integer.parseInt(args[0]) : 3;
        String gameTypeName = args.length > 1 ? args[1] : "Commander Free For All";
        int rounds = args.length > 2 ? Integer.parseInt(args[2]) : 1;
        String host = args.length > 3 ? args[3] : "localhost";
        int port = args.length > 4 ? Integer.parseInt(args[4]) : 17171;
        String run = Integer.toString((int) (System.currentTimeMillis() % 100000), 36);

        log("main", "java " + System.getProperty("java.version") + ", " + humans + " humans, game type \"" + gameTypeName + "\"");

        List<Seat> seats = new ArrayList<>();
        for (int i = 1; i <= humans; i++) {
            Seat s = new Seat("h" + i + "_" + run);
            boolean ok = s.session.connect(host, port);
            log(s.name(), "connect -> " + ok + (ok ? "" : " lastError=" + s.session.raw().getLastError()));
            if (!ok) {
                System.exit(2);
            }
            seats.add(s);
        }
        Seat owner = seats.get(0);

        for (GameTypeView g : owner.session.gameTypes()) {
            if (g.getName().contains("Commander")) {
                log("main", "game type \"" + g.getName() + "\" players " + g.getMinPlayers() + ".." + g.getMaxPlayers());
            }
        }
        log("main", "player types " + java.util.Arrays.toString(owner.session.raw().getPlayerTypes()));

        long t0 = System.currentTimeMillis();
        // -Ddeck=<file> plays a real Eregion deck (TSV from eregion_deck.sh) instead of the sample one.
        String deckFile = System.getProperty("deck");
        DeckCardLists deck;
        if (deckFile != null) {
            List<String> missing = new ArrayList<>();
            deck = CardCatalog.fromEregionTsv(java.nio.file.Path.of(deckFile), "Eregion deck", missing);
            log("main", "deck from " + java.nio.file.Path.of(deckFile).getFileName() + ", unknown to XMage: " + missing);
        } else {
            deck = CardCatalog.sampleMonoGreenCommander("Proof mono green");
        }
        if (deck.getSideboard().isEmpty()) {
            log("main", "deck has no commander board");
            System.exit(6);
        }
        log("main", "deck built in " + (System.currentTimeMillis() - t0) + " ms: commander "
                + deck.getSideboard().get(0).getCardName() + " (" + deck.getSideboard().get(0).getSetCode() + " "
                + deck.getSideboard().get(0).getCardNumber() + "), main " + deck.getCards().size() + " cards, "
                + deck.getCards().stream().map(c -> c.getCardName()).distinct().count() + " different names");

        List<PlayerType> seatTypes = Collections.nCopies(humans, PlayerType.HUMAN);
        TableView table = owner.session.createTable("Eregion proof " + run, gameTypeName, "Variant Magic - Commander", seatTypes);
        if (table == null) {
            log("main", "createTable -> null, lastError=" + owner.session.raw().getLastError());
            System.exit(3);
        }
        UUID tableId = table.getTableId();
        log("main", "createTable -> " + tableId + " seats=" + table.getSeats().size() + " state=" + table.getTableState());

        for (Seat s : seats) {
            boolean ok = s.session.joinTable(tableId, deck);
            log(s.name(), "joinTable -> " + ok);
            if (!ok) {
                Thread.sleep(500);
                System.exit(4);
            }
        }
        boolean started = owner.session.startMatch(tableId);
        log("main", "startMatch -> " + started);
        if (!started) {
            Thread.sleep(500);
            System.exit(5);
        }

        // Run until every human has finished a turn of their own (the turn after the last one has begun).
        // -Dreconnect=true: on turn 2 the second human loses its XMage session (as after a bridge
        // crash) and logs in again under the same name a few seconds later.
        boolean reconnectTest = Boolean.getBoolean("reconnect");
        long deadline = System.currentTimeMillis() + 240_000;
        while (System.currentTimeMillis() < deadline) {
            Thread.sleep(250);
            GameView v = owner.view;
            if (reconnectTest && v != null && v.getTurn() >= 2 && seats.size() > 1) {
                reconnectTest = false;
                Seat old = seats.get(1);
                log(old.name(), "RECONNECT TEST dropping session on turn " + v.getTurn() + ", callbacks so far " + old.counts);
                old.session.raw().connectStop(false, true);
                Thread.sleep(4000);
                log("main", "while " + old.name() + " is away the others see: " + owner.summary(owner.view));
                Seat again = new Seat(old.name());
                boolean ok = again.session.connect(host, port);
                log(again.name(), "RECONNECT TEST connect again -> " + ok
                        + (ok ? "" : " lastError=" + again.session.raw().getLastError()));
                again.myTurnsSeen = old.myTurnsSeen;
                seats.set(1, again);
            }
            if (v != null && v.getTurn() > humans * rounds) {
                break;
            }
            if (seats.stream().anyMatch(s -> s.over)) {
                break;
            }
        }

        boolean done = owner.view != null && owner.view.getTurn() > humans * rounds;
        log("main", done ? "RESULT every human finished " + rounds + " own turn(s); game is on turn " + owner.view.getTurn()
                : "RESULT timeout or early end, turn=" + (owner.view == null ? "none" : owner.view.getTurn()));

        for (Seat s : seats) {
            GameView v = s.view;
            String hand = v == null ? "" : v.getMyHand().values().stream().map(CardView::getName).collect(Collectors.joining(", "));
            String bf = v == null || v.getMyPlayer() == null ? "" : v.getMyPlayer().getBattlefield().values().stream()
                    .map(p -> p.getName() + (p.isTapped() ? "(T)" : "")).collect(Collectors.joining(", "));
            String cmd = v == null || v.getMyPlayer() == null ? "" : v.getMyPlayer().getCommandObjectList().stream()
                    .map(c -> c.getName()).collect(Collectors.joining(", "));
            log(s.name(), "FINAL myTurns=" + s.myTurnsSeen + " callbacks=" + s.counts);
            log(s.name(), "FINAL hand=[" + hand + "] battlefield=[" + bf + "] command=[" + cmd + "]"
                    + " sees opponents' hands=" + (v == null ? "" : v.getOpponentHands().keySet()));
            s.promptTexts.forEach((k, n) -> log(s.name(), "PROMPT x" + n + " " + k));
        }

        for (Seat s : seats) {
            if (s.gameId != null) {
                s.session.raw().quitMatch(s.gameId);
            }
        }
        Thread.sleep(1500);
        owner.session.raw().removeTable(owner.session.roomId(), tableId);
        for (Seat s : seats) {
            s.session.disconnect();
        }
        log("main", "done");
        System.exit(done ? 0 : 1);
    }
}

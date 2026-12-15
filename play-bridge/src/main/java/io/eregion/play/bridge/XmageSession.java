package io.eregion.play.bridge;

import mage.cards.decks.DeckCardLists;
import mage.constants.ManaType;
import mage.constants.MatchBufferTime;
import mage.constants.MatchTimeLimit;
import mage.constants.MultiplayerAttackOption;
import mage.constants.PlayerAction;
import mage.constants.RangeOfInfluence;
import mage.constants.SkillLevel;
import mage.game.match.MatchOptions;
import mage.game.mulligan.MulliganType;
import mage.interfaces.MageClient;
import mage.interfaces.callback.ClientCallback;
import mage.players.PlayerType;
import mage.players.net.UserData;
import mage.players.net.UserGroup;
import mage.players.net.UserSkipPrioritySteps;
import mage.remote.Connection;
import mage.remote.SessionImpl;
import mage.utils.MageVersion;
import mage.view.GameTypeView;
import mage.view.TableView;

import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;

/**
 * One XMage client session, for one seated human. Thin wrapper over
 * {@link SessionImpl}: connect, table set-up, answers. Callbacks are handed to
 * the listener on XMage's callback thread, already decompressed.
 */
public final class XmageSession implements MageClient {

    private static final MageVersion VERSION = new MageVersion(MageClient.class);

    private final String userName;
    private final SessionImpl session;
    private volatile Consumer<ClientCallback> listener = cb -> { };
    private volatile Consumer<String> messageListener = m -> { };
    private volatile Runnable disconnectListener = () -> { };
    private UUID roomId;
    private volatile boolean closing;

    public XmageSession(String userName) {
        this.userName = userName;
        this.session = new SessionImpl(this);
    }

    public void onCallback(Consumer<ClientCallback> listener) {
        this.listener = listener;
    }

    /** Server pop-up texts and errors (for example a rejected deck). */
    public void onMessage(Consumer<String> listener) {
        this.messageListener = listener;
    }

    public void onDisconnect(Runnable listener) {
        this.disconnectListener = listener;
    }

    public boolean connect(String host, int port) {
        return connect(host, port, new UserSkipPrioritySteps());
    }

    /**
     * Stops for the table: on your own turn at both main phases; on other players' turns only
     * when something is on the stack, when you are attacked and can block, and (optionally) at
     * their end step. XMage always asks when the stack is not empty.
     */
    public static UserSkipPrioritySteps tableStops(boolean stopAtOpponentEndStep) {
        UserSkipPrioritySteps s = new UserSkipPrioritySteps();
        s.getYourTurn().setUpkeep(false);
        s.getYourTurn().setDraw(false);
        s.getYourTurn().setMain1(true);
        s.getYourTurn().setBeforeCombat(false);
        s.getYourTurn().setEndOfCombat(false);
        s.getYourTurn().setMain2(true);
        s.getYourTurn().setEndOfTurn(false);
        s.getOpponentTurn().setUpkeep(false);
        s.getOpponentTurn().setDraw(false);
        s.getOpponentTurn().setMain1(false);
        s.getOpponentTurn().setBeforeCombat(false);
        s.getOpponentTurn().setEndOfCombat(false);
        s.getOpponentTurn().setMain2(false);
        s.getOpponentTurn().setEndOfTurn(stopAtOpponentEndStep);
        s.setStopOnDeclareAttackersDuringSkipActions(true);
        s.setStopOnDeclareBlockersWithAnyPermanents(true);
        s.setStopOnDeclareBlockersWithZeroPermanents(false);
        s.setStopOnAllMainPhases(true);
        s.setStopOnAllEndPhases(true);
        s.setStopOnStackNewObjects(true);
        return s;
    }

    public boolean connect(String host, int port, UserSkipPrioritySteps stops) {
        Connection c = new Connection();
        c.setUsername(userName);
        c.setHost(host);
        c.setPort(port);
        c.setProxyType(Connection.ProxyType.NONE);
        c.setUserData(new UserData(
                UserGroup.PLAYER,
                0,      // avatar
                false,  // allow others to ask to see the hand
                false,  // confirm empty mana pool
                stops,
                "world",
                false,  // ask order of cards going to the graveyard
                true,   // mana pool automatic
                true,   // mana pool automatic, restricted mana too
                false,  // pass priority after cast
                false,  // pass priority after activation
                true,   // auto order triggers
                1,      // auto target level
                true,   // same settings for replacement effects
                false,  // use first mana ability
                ""));
        boolean ok = session.connectStart(c);
        if (ok) {
            roomId = session.getMainRoomId();
        }
        return ok;
    }

    public void disconnect() {
        closing = true;
        session.connectStop(false, false);
    }

    /**
     * Drops the connection but leaves the user alive on the server, as a network failure would
     * (for trying the reconnect path; the disconnect listener is told).
     */
    public void dropConnection() {
        session.connectStop(false, true);
    }

    /** True once {@link #disconnect()} was called: a disconnect after that is ours. */
    public boolean closing() {
        return closing;
    }

    public String userName() {
        return userName;
    }

    public UUID roomId() {
        return roomId;
    }

    public SessionImpl raw() {
        return session;
    }

    public List<GameTypeView> gameTypes() {
        return session.getGameTypes();
    }

    public GameTypeView gameType(String name) {
        return session.getGameTypes().stream()
                .filter(g -> g.getName().equals(name))
                .findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Server has no game type " + name));
    }

    /** Creates a table with the given seat types, in seat order. */
    public TableView createTable(String tableName, String gameType, String deckType, List<PlayerType> seats) {
        MatchOptions o = new MatchOptions(tableName, gameType, seats.size() > 2);
        o.getPlayerTypes().addAll(seats);
        o.setDeckType(deckType);
        o.setLimited(false);
        o.setAttackOption(MultiplayerAttackOption.MULTIPLE);
        o.setRange(RangeOfInfluence.ALL);
        o.setWinsNeeded(1);
        o.setFreeMulligans(0);
        o.setMatchTimeLimit(MatchTimeLimit.NONE);
        o.setMatchBufferTime(MatchBufferTime.NONE);
        o.setMullgianType(MulliganType.GAME_DEFAULT);
        o.setSkillLevel(SkillLevel.CASUAL);
        o.setPassword("");
        o.setRollbackTurnsAllowed(true);
        o.setSpectatorsAllowed(true);
        o.setRated(false);
        o.setQuitRatio(100);
        o.setMinimumRating(0);
        o.setEdhPowerLevel(0);
        return session.createTable(roomId, o);
    }

    public boolean joinTable(UUID tableId, DeckCardLists deck) {
        return session.joinTable(roomId, tableId, userName, PlayerType.HUMAN, 1, deck, "");
    }

    /** Only the table owner can seat a bot. */
    public boolean addBot(UUID tableId, String botName, int skill, DeckCardLists deck) {
        return session.joinTable(roomId, tableId, botName, PlayerType.COMPUTER_MAD, skill, deck, "");
    }

    public boolean startMatch(UUID tableId) {
        return session.startMatch(roomId, tableId);
    }

    public boolean joinGame(UUID gameId) {
        return session.joinGame(gameId);
    }

    /** Joins the game's chat, which carries the game log. */
    public boolean joinGameChat(UUID gameId) {
        return session.getGameChatId(gameId).map(session::joinChat).orElse(false);
    }

    /** Keeps the user alive on the server (it drops users it has not heard from for its idle time). */
    public void ping() {
        try {
            session.ping();
        } catch (RuntimeException e) {
            // the next call on the session reports a lost connection
        }
    }

    public boolean isConnected() {
        return session.isConnected();
    }

    public String lastError() {
        return session.getLastError();
    }

    public boolean quitMatch(UUID gameId) {
        return session.quitMatch(gameId);
    }

    public boolean removeTable(UUID tableId) {
        return session.removeTable(roomId, tableId);
    }

    // ---- answers ----

    public boolean sendBoolean(UUID gameId, boolean v) {
        return session.sendPlayerBoolean(gameId, v);
    }

    public boolean sendUuid(UUID gameId, UUID v) {
        return session.sendPlayerUUID(gameId, v);
    }

    public boolean sendString(UUID gameId, String v) {
        return session.sendPlayerString(gameId, v);
    }

    public boolean sendInteger(UUID gameId, int v) {
        return session.sendPlayerInteger(gameId, v);
    }

    public boolean sendManaType(UUID gameId, UUID playerId, ManaType type) {
        return session.sendPlayerManaType(gameId, playerId, type);
    }

    public boolean sendAction(UUID gameId, PlayerAction action, Object data) {
        return session.sendPlayerAction(action, gameId, data);
    }

    // ---- MageClient ----

    @Override
    public MageVersion getVersion() {
        return VERSION;
    }

    @Override
    public void connected(String message) {
    }

    @Override
    public void disconnected(boolean askToReconnect, boolean keepMySessionActive) {
        disconnectListener.run();
    }

    @Override
    public void showMessage(String message) {
        messageListener.accept(message);
    }

    @Override
    public void showError(String message) {
        messageListener.accept("ERROR: " + message);
    }

    @Override
    public void onNewConnection() {
    }

    @Override
    public void onCallback(ClientCallback callback) {
        try {
            callback.decompressData();
            listener.accept(callback);
        } catch (Throwable t) {
            System.err.println("[" + userName + "] callback " + callback.getMethod() + " failed: " + t);
            t.printStackTrace();
        }
    }
}

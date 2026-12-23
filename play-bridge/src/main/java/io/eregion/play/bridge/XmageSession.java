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
import mage.players.net.SkipPrioritySteps;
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
     * Every stop on: every step in which the rules give priority, on every player's turn
     * (upkeep, draw, both main phases, beginning of combat, declare attackers, declare blockers,
     * combat damage, end of combat, end step). The engine then asks the seat every time it
     * holds priority. Used while the seat has Hold on (see {@link Flow}); without it the seat
     * has {@link #hiddenStops()}. Untap and cleanup have no priority and stay that way.
     *
     * XMage's HumanPlayer.priority passes for the player, without asking, when the stack is
     * empty and the step's flag here is false (checkPassStep); steps without a flag (declare
     * attackers, declare blockers, combat damage) always ask. The long passes (until the stack
     * is empty, end of turn, my next turn) are decided before these flags are read, so they
     * work the same with every stop on.
     */
    public static UserSkipPrioritySteps tableStops() {
        UserSkipPrioritySteps s = new UserSkipPrioritySteps();
        for (SkipPrioritySteps turn : List.of(s.getYourTurn(), s.getOpponentTurn())) {
            turn.setUpkeep(true);
            turn.setDraw(true);
            turn.setMain1(true);
            turn.setBeforeCombat(true);
            turn.setEndOfCombat(true);
            turn.setMain2(true);
            turn.setEndOfTurn(true);
        }
        s.setStopOnDeclareAttackersDuringSkipActions(true);
        s.setStopOnDeclareBlockersWithAnyPermanents(true);
        s.setStopOnDeclareBlockersWithZeroPermanents(false);
        s.setStopOnAllMainPhases(true);
        s.setStopOnAllEndPhases(true);
        s.setStopOnStackNewObjects(true);
        return s;
    }

    /**
     * Hidden steps, the stops of a seat without Hold: with an empty stack the engine asks only in the seat's own two
     * main phases, and passes for it without asking in upkeep, draw, beginning of combat, end of combat and the end
     * step of its own turn, and in all of those and both main phases of another player's turn. The steps still
     * happen, so their triggers go on the stack, and with anything on the stack the engine always asks (the room then
     * passes for a seat that cannot respond, see {@link Flow}).
     *
     * The other switches stay as in {@link #tableStops()}: the engine asks for attackers and for blockers of a seat
     * that has creatures also during a long pass, and the older long passes end at the main phase or end step they
     * name.
     */
    public static UserSkipPrioritySteps hiddenStops() {
        UserSkipPrioritySteps s = tableStops();
        for (SkipPrioritySteps turn : List.of(s.getYourTurn(), s.getOpponentTurn())) {
            turn.setUpkeep(false);
            turn.setDraw(false);
            turn.setBeforeCombat(false);
            turn.setEndOfCombat(false);
            turn.setEndOfTurn(false);
        }
        s.getOpponentTurn().setMain1(false);
        s.getOpponentTurn().setMain2(false);
        return s;
    }

    public boolean connect(String host, int port, UserSkipPrioritySteps stops) {
        Connection c = new Connection();
        c.setUsername(userName);
        c.setHost(host);
        c.setPort(port);
        c.setProxyType(Connection.ProxyType.NONE);
        c.setUserData(userData(stops));
        boolean ok = session.connectStart(c);
        if (ok) {
            roomId = session.getMainRoomId();
        }
        return ok;
    }

    /**
     * Changes the seat's stops while it is connected, a game in progress included: the server updates the user's data
     * in place (Session.setUserData: UserData.update) and the game's player holds that same object
     * (TableController: player.setUserData(user.getUserData())), so HumanPlayer.priority reads the new stops at the
     * seat's next priority. False when the server could not be reached.
     */
    public boolean stops(UserSkipPrioritySteps stops) {
        try {
            return session.updatePreferencesForServer(userData(stops));
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static UserData userData(UserSkipPrioritySteps stops) {
        return new UserData(
                UserGroup.PLAYER,
                0,      // avatar
                false,  // allow others to ask to see the hand
                false,  // confirm empty mana pool
                stops,
                "world",
                false,  // ask order of cards going to the graveyard
                true,   // mana pool automatic
                true,   // mana pool automatic, restricted mana too
                Room.SMART_PASS,    // pass priority after cast: CR 117.3c gives it to the caster; as on MTGO and Arena they pass it
                Room.SMART_PASS,    // pass priority after activation (not mana abilities), unless the player holds priority
                true,   // auto order triggers
                1,      // auto target level
                true,   // same settings for replacement effects
                false,  // use first mana ability
                "");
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
        return createTable(tableName, gameType, deckType, seats, 0);
    }

    /**
     * @param freeMulligans mulligans that do not count toward the cards put on the bottom (XMage's London mulligan
     *                      keeps the hand size for that many mulligans per player)
     */
    public TableView createTable(String tableName, String gameType, String deckType, List<PlayerType> seats, int freeMulligans) {
        MatchOptions o = new MatchOptions(tableName, gameType, seats.size() > 2);
        o.getPlayerTypes().addAll(seats);
        o.setDeckType(deckType);
        o.setLimited(false);
        o.setAttackOption(MultiplayerAttackOption.MULTIPLE);
        o.setRange(RangeOfInfluence.ALL);
        o.setWinsNeeded(1);
        o.setFreeMulligans(freeMulligans);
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

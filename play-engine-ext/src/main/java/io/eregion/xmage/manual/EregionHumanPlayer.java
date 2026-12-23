package io.eregion.xmage.manual;

import mage.constants.PlayerAction;
import mage.constants.RangeOfInfluence;
import mage.game.Game;
import mage.player.human.HumanPlayer;
import org.apache.log4j.Logger;

import java.io.Serializable;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * XMage's human player with one addition: manual actions (move a card, tap, counters, tokens...) sent by the Eregion
 * bridge are carried out on the game thread at this player's priority, as ordinary game actions.
 *
 * <p>How a command gets here (both are XMage's existing client calls, nothing in the server changes):
 * <ul>
 *   <li>as data of a player action ({@code sendPlayerAction(CLIENT_REPLAY_ACTION, command)}), which XMage's own human
 *   player ignores (the bridge's way);</li>
 *   <li>as the answer to this player's open priority question ({@code sendPlayerString}).</li>
 * </ul>
 * Either way the command is queued. If this player's priority question is open (or opens later), the wait is woken
 * once and the command runs at once; under any other question it waits, and runs at the start of the next priority.
 *
 * <p>Running at priority keeps the engine consistent: priority() returns "acted", so XMage's priority loop does what it
 * does after any action (simultaneous events, continuous effects, state-based actions and triggers, then priority
 * again), and every player must pass again before the stack resolves or the step ends.
 *
 * <p>Install: put the jar in the server's {@code plugins} folder and point the "Human" player type at this class in
 * {@code config/config.xml}. The jar's manifest names XMage's human player jar, which must sit next to it.
 */
public class EregionHumanPlayer extends HumanPlayer {

    private static final Logger logger = Logger.getLogger(EregionHumanPlayer.class);

    /** Where the player's priority question stands; shared by every copy of the player, like XMage's response object. */
    static final class Wait implements Serializable {
        /** The open question is this player's priority (opened by HumanPlayer.priority itself). */
        volatile boolean priorityOpen;
        /** The game thread is inside waitForResponse for that priority question. */
        volatile boolean priorityWaiting;
        /** That wait was already woken for queued commands (it is woken at most once). */
        final java.util.concurrent.atomic.AtomicBoolean woken = new java.util.concurrent.atomic.AtomicBoolean();
    }

    /**
     * Commands waiting for this player's priority. Shared by every copy of the player: XMage restores copies of its
     * players on undo and rollback, and the answer path reaches whichever copy is current.
     */
    private final ConcurrentLinkedQueue<ManualCommand> manualQueue;
    private final Wait manualWait;

    public EregionHumanPlayer(String name, RangeOfInfluence range, int skill) {
        super(name, range, skill);
        this.manualQueue = new ConcurrentLinkedQueue<>();
        this.manualWait = new Wait();
    }

    public EregionHumanPlayer(final EregionHumanPlayer player) {
        super(player);
        this.manualQueue = player.manualQueue;
        this.manualWait = player.manualWait;
    }

    @Override
    public EregionHumanPlayer copy() {
        return new EregionHumanPlayer(this);
    }

    // ------------------------------------------------------------------ commands in (network threads)

    @Override
    public void setResponseString(String responseString) {
        if (ManualCommand.isCommand(responseString)) {
            accept(responseString);
            return;
        }
        super.setResponseString(responseString);
    }

    @Override
    public void sendPlayerAction(PlayerAction playerAction, Game game, Object data) {
        if (data instanceof String s && ManualCommand.isCommand(s)) {
            accept(s);
            return;
        }
        super.sendPlayerAction(playerAction, game, data);
    }

    private void accept(String raw) {
        ManualCommand command;
        try {
            command = ManualCommand.parse(raw);
        } catch (IllegalArgumentException e) {
            logger.warn("Eregion manual: ignored a malformed command from " + getName() + ": " + e.getMessage());
            return;
        }
        manualQueue.add(command);
        // Only the priority question itself is woken; any other question (a target, a payment) would read the wake
        // as an answer. The command then waits for the next priority.
        if (manualWait.priorityWaiting) {
            wake();
        }
    }

    /** Wakes the open priority wait with an empty answer, once per wait; priority() then runs the queue. */
    private void wake() {
        if (manualWait.woken.compareAndSet(false, true)) {
            super.setResponseString(ManualCommand.WAKE);
        }
    }

    // ------------------------------------------------------------------ the game thread

    @Override
    protected void prepareForResponse(Game game) {
        super.prepareForResponse(game);
        // HumanPlayer.priority opens its own question with this call; every other question has another caller.
        String caller = StackWalker.getInstance()
                .walk(frames -> frames.skip(1).findFirst().map(StackWalker.StackFrame::getMethodName).orElse(""));
        manualWait.priorityOpen = "priority".equals(caller);
    }

    @Override
    protected void waitForResponse(Game game) {
        manualWait.woken.set(false);
        manualWait.priorityWaiting = manualWait.priorityOpen;
        if (manualWait.priorityWaiting && !manualQueue.isEmpty()) {
            // A command came between the question opening and this wait: wake it from another thread (the answer
            // is taken once XMage opens the wait, as for any answer that comes early).
            Thread.ofVirtual().name("eregion-manual-wake").start(this::wake);
        }
        try {
            super.waitForResponse(game);
        } finally {
            manualWait.priorityWaiting = false;
        }
    }

    @Override
    public boolean priority(Game game) {
        if (game.isSimulation()) {
            return super.priority(game);
        }
        if (runManual(game)) {
            return true;
        }
        boolean acted;
        try {
            acted = super.priority(game);
        } finally {
            manualWait.priorityOpen = false;
            manualWait.priorityWaiting = false;
        }
        if (runManual(game)) {
            return true;
        }
        return acted;
    }

    /** Carries out every queued command; true when any ran (then this priority counts as an action). */
    private boolean runManual(Game game) {
        if (manualQueue.isEmpty() || game.hasEnded() || game.executingRollback() || !canRespond()) {
            return false;
        }
        boolean any = false;
        ManualCommand command;
        while ((command = manualQueue.poll()) != null) {
            any = true;
            ManualActions.run(game, game.getPlayer(getId()) != null ? game.getPlayer(getId()) : this, command);
            if (game.hasEnded() || game.executingRollback()) {
                break;
            }
        }
        if (any && !game.hasEnded()) {
            // As after any action: everyone gets priority again before the stack resolves or the step ends.
            game.getState().getPlayers().resetPassed();
        }
        return any;
    }
}

package io.eregion.play.bridge;

import mage.constants.PhaseStep;
import mage.constants.PlayerAction;

/**
 * Hidden steps: the rule for when a seat is asked for priority, kept apart from the room so it can be tested as a table.
 *
 * <p>A player sees: my turn, play cards, Attack or End turn. The engine still runs every step, so triggers fire and go
 * on the stack; a seat is asked for priority only when
 * <ul>
 *   <li>something is on the stack and the seat can respond to it ({@code respond}),</li>
 *   <li>it is the seat's own main phase with an empty stack ({@code main} before combat when it has a creature that
 *   could attack, else {@code afterCombat}),</li>
 *   <li>it is attacking or being attacked, can respond, and a combat trick is possible: once after attackers are
 *   declared, once after blockers are declared, once after first-strike damage ({@code combat}),</li>
 *   <li>or the seat has Hold on ({@code held} when that is the only reason).</li>
 * </ul>
 * Every other priority is passed: by the engine without asking in the steps its per-seat skips cover (upkeep, draw,
 * beginning of combat, end of combat, end step: {@link XmageSession#hiddenStops()}), by the room for the questions
 * the engine asks all the same (the declare attackers, declare blockers and combat damage steps, which have no skip,
 * and anything with the stack not empty).
 *
 * <p>Nothing here knows the room or the engine session: values in, a verdict out.
 */
public final class Flow {

    private Flow() {
    }

    public static final String RESPOND = "respond";
    public static final String MAIN = "main";
    public static final String AFTER_COMBAT = "afterCombat";
    public static final String COMBAT = "combat";
    public static final String HELD = "held";

    /** Asked with this flow, or passed ({@code flow} null). */
    public record Verdict(boolean ask, String flow) {
        static final Verdict PASS = new Verdict(false, null);

        static Verdict of(String flow) {
            return new Verdict(true, flow);
        }
    }

    /**
     * What the rule looks at, for one seat at one priority.
     *
     * @param step        the step the game is in; null when it cannot be told (then the seat is asked)
     * @param stackEmpty  nothing is on the stack
     * @param canRespond  the engine lists something the seat can do now other than free mana abilities
     * @param ownTurn     the seat is the active player
     * @param hold        the seat is to be asked at every priority (Hold, or a reason that counts as one)
     * @param canAttack   the seat has a creature that could attack this turn, as far as its view tells
     * @param inCombat    the seat is attacking, or it, a planeswalker of its or a battle it protects is attacked
     * @param combatAsked the seat already passed a {@code combat} prompt in this step
     * @param okToAll     the seat said OK to everything on the stack and nothing new has been put on it since
     */
    public record Facts(PhaseStep step, boolean stackEmpty, boolean canRespond, boolean ownTurn, boolean hold,
                        boolean canAttack, boolean inCombat, boolean combatAsked, boolean okToAll) {
    }

    public static Verdict decide(Facts f) {
        if (!f.stackEmpty()) {
            if (f.canRespond() && (!f.okToAll() || f.hold())) {
                return Verdict.of(RESPOND);
            }
        } else if (f.ownTurn() && f.step() == PhaseStep.PRECOMBAT_MAIN) {
            // With nothing to attack with only End turn is offered. With Hold on Attack stays: it is the plain pass
            // that takes a holding seat to its beginning of combat.
            return Verdict.of(f.canAttack() || f.hold() ? MAIN : AFTER_COMBAT);
        } else if (f.ownTurn() && f.step() == PhaseStep.POSTCOMBAT_MAIN) {
            return Verdict.of(AFTER_COMBAT);
        } else if (trickPoint(f.step()) && f.inCombat() && f.canRespond() && !f.combatAsked()) {
            return Verdict.of(COMBAT);
        }
        // Passing in a step the bridge cannot name would be a guess: the seat is asked, and its button is a plain pass.
        return f.hold() || f.step() == null ? Verdict.of(HELD) : Verdict.PASS;
    }

    /**
     * The steps whose priority is a chance for a combat trick: attackers are declared, blockers are declared, and
     * first-strike damage has been dealt with regular damage still to come (a step that exists only when a creature
     * in the combat has first strike or double strike).
     */
    public static boolean trickPoint(PhaseStep step) {
        return step == PhaseStep.DECLARE_ATTACKERS || step == PhaseStep.DECLARE_BLOCKERS || step == PhaseStep.FIRST_COMBAT_DAMAGE;
    }

    // ------------------------------------------------------------------ the engine's stops

    /**
     * Whether the engine should ask the seat in every step ({@link XmageSession#tableStops()}) rather than skip the
     * hidden ones: with Hold on, while an older long pass is on its way to a step the engine would otherwise skip,
     * and with the rule switched off.
     */
    public static boolean allStops(boolean hold, Stop stop, boolean ruleOn) {
        return hold || stop != null || !ruleOn;
    }

    // ------------------------------------------------------------------ passes

    /** Where an older table's long pass ends: the seat is asked there, though the rule would pass. */
    public enum Stop { END_STEP, MAIN }

    /**
     * A pass as the engine takes it.
     *
     * @param action   XMage's long pass, or null for a plain pass
     * @param stop     where it ends, when that is a step the rule would not ask in
     * @param noAttack the seat ends its turn where Attack was offered: the attackers question of this turn is answered
     *                 with none for it, once
     * @param okToAll  a plain pass now, and the seat's later priorities are passed until the stack is empty or
     *                 something new is put on it that the seat can respond to (kept by the room, not by XMage)
     */
    public record LongPass(PlayerAction action, Stop stop, boolean noAttack, boolean okToAll) {
        static final LongPass PLAIN = new LongPass(null, null, false, false);
    }

    /**
     * What a {@code pass} answer's {@code until} means, sent in {@code step} to a priority prompt with {@code flow}.
     * The table's buttons are a plain pass (Attack, OK), {@code endOfTurn} (End turn) and {@code stackEmpty} (OK to
     * all); the other values are the older table's.
     *
     * <p>What XMage's long passes do (HumanPlayer.priority, selectAttackers, selectBlockers; PlayerImpl):
     * <ul>
     *   <li>{@code endOfTurn} before combat, PASS_PRIORITY_UNTIL_NEXT_TURN: passes every priority with an empty stack
     *   until the turn ends, where the engine resets it (PlayerImpl.endOfTurn), so it never reaches a later turn. With
     *   something on the stack the engine asks, and the pass goes on afterwards. The engine still asks for attackers
     *   (the seat's "stop on declare attackers" is on) and for blockers when the seat has creatures.</li>
     *   <li>{@code endOfTurn} in the seat's own second main phase with an empty stack is a plain pass: all that is
     *   left of the turn is the end step, which the engine passes for a seat without Hold. Unlike the long pass it
     *   lets an extra combat phase ask for attackers, gives a seat with Hold its own end step, cannot be lost and
     *   cannot outlive the turn.</li>
     *   <li>{@code stackEmpty}: XMage's own (PASS_PRIORITY_UNTIL_STACK_RESOLVED) stops for a new object on the stack
     *   only when the seat is the active player, so it is not used: the room passes for the seat itself and stops
     *   for a new object whoever's turn it is.</li>
     *   <li>{@code endStep}, PASS_PRIORITY_UNTIL_TURN_END_STEP: to the next end step. Sent in an end step XMage takes
     *   it as "the next one" and passes through the whole turn after this, the sender's own included; here it is a
     *   plain pass.</li>
     *   <li>{@code myTurn}, PASS_PRIORITY_UNTIL_MY_NEXT_TURN: passes everything, the stack and attackers included,
     *   until the seat becomes the active player.</li>
     * </ul>
     */
    public static LongPass longPass(String until, PhaseStep step, boolean stackEmpty, boolean ownTurn, String flow) {
        if (until == null) {
            return LongPass.PLAIN;
        }
        return switch (until) {
            case "stackEmpty" -> stackEmpty ? LongPass.PLAIN : new LongPass(null, null, false, true);
            case "endOfTurn" -> ownTurn && stackEmpty && step == PhaseStep.POSTCOMBAT_MAIN ? LongPass.PLAIN
                    : new LongPass(PlayerAction.PASS_PRIORITY_UNTIL_NEXT_TURN, null, MAIN.equals(flow), false);
            case "myTurn" -> new LongPass(PlayerAction.PASS_PRIORITY_UNTIL_MY_NEXT_TURN, null, false, false);
            case "endStep" -> step == PhaseStep.END_TURN ? LongPass.PLAIN
                    : new LongPass(PlayerAction.PASS_PRIORITY_UNTIL_TURN_END_STEP, Stop.END_STEP, false, false);
            case "nextMain" -> new LongPass(PlayerAction.PASS_PRIORITY_UNTIL_NEXT_MAIN_PHASE, Stop.MAIN, false, false);
            case "endStepBeforeMyTurn" ->
                    new LongPass(PlayerAction.PASS_PRIORITY_UNTIL_END_STEP_BEFORE_MY_NEXT_TURN, Stop.END_STEP, false, false);
            default -> LongPass.PLAIN;      // "nextStep" and anything unknown
        };
    }

    /**
     * True when the engine must be told to forget that the seat just cast a spell or used an ability, before the
     * answer goes to it: a pass of a priority the seat held. XMage (HumanPlayer.priority) keeps "just activated"
     * until its own pass after a cast fires; held priority skips that pass and leaves the memory set, so the engine
     * would pass the seat's NEXT priority instead, which in the seat's own main phase, after the spell resolved, ends
     * the phase without asking. PASS_PRIORITY_CANCEL_ALL_ACTIONS clears it (PlayerImpl.resetPlayerPassedActions).
     * An act needs nothing: the engine records the new spell itself.
     */
    public static boolean forgetCast(boolean heldPrompt, String answerKind) {
        return heldPrompt && "pass".equals(answerKind);
    }

    /** True at the priority an older long pass was sent to reach: an empty stack in the step it names. */
    public static boolean stopReached(Stop stop, PhaseStep step, boolean stackEmpty) {
        if (stop == null || step == null || !stackEmpty) {
            return false;
        }
        return switch (stop) {
            case END_STEP -> step == PhaseStep.END_TURN;
            case MAIN -> step == PhaseStep.PRECOMBAT_MAIN || step == PhaseStep.POSTCOMBAT_MAIN;
        };
    }

    // ------------------------------------------------------------------ turns

    /**
     * True for the first view of a turn in which the seat is the active player: every long pass of the seat is
     * cancelled, so none runs through its own turn.
     *
     * @param turnSeen the turn number of the seat's last view (0 before the first turn)
     */
    public static boolean ownTurnStarts(int turnSeen, int turn, boolean active) {
        return active && turn != turnSeen;
    }

    /**
     * True for the first view of the seat's own first main phase in a turn: Hold turns itself off there, so a holding
     * seat is still asked in its own upkeep and draw step. Hold switched on later in that turn stays until the next.
     *
     * @param mainSeenTurn the turn of the seat's own first main phase seen last (0 before the first)
     */
    public static boolean ownMainStarts(int mainSeenTurn, int turn, boolean active, PhaseStep step) {
        return active && step == PhaseStep.PRECOMBAT_MAIN && turn != mainSeenTurn;
    }

    // ------------------------------------------------------------------ a long pass that was lost

    /**
     * XMage drops a long pass that lands before its question is open (the flag is set, the wake-up is lost), and the
     * engine then waits on a seat whose prompt is closed. About a second after sending one it is sent again when the
     * engine asked the seat nothing since ({@code asked} false), the seat's view still gives it priority, and the
     * game is in the same turn and step. With anything asked it is never sent: XMage would take the wake-up as the
     * answer to that question.
     */
    public static boolean resend(boolean asked, boolean hasPriority, boolean samePlace) {
        return !asked && hasPriority && samePlace;
    }
}

package io.eregion.play.bridge;

import mage.interfaces.callback.ClientCallbackMethod;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** B1.1: an engine view older than what the seat already shows is not applied; a question is never dropped. */
class ViewGuardTest {

    @Test
    void anUpdateOlderThanTheLastQuestionIsDropped() {
        // XMage's own client rule (CallbackClientImpl): UPDATE callbacks below the last in-order id are ignored.
        assertEquals(ViewGuard.Verdict.DROP, ViewGuard.judge(ClientCallbackMethod.GAME_UPDATE, 7, 9));
        assertEquals(ViewGuard.Verdict.DROP, ViewGuard.judge(ClientCallbackMethod.GAME_UPDATE_AND_INFORM, 7, 9));
        assertEquals(ViewGuard.Verdict.TAKE, ViewGuard.judge(ClientCallbackMethod.GAME_UPDATE, 10, 9));
        assertEquals(ViewGuard.Verdict.TAKE, ViewGuard.judge(ClientCallbackMethod.GAME_UPDATE, 9, 9));
    }

    @Test
    void aQuestionIsNeverDroppedHoweverLateItComes() {
        for (ClientCallbackMethod m : ClientCallbackMethod.values()) {
            if (Prompts.isQuestion(m)) {
                assertEquals(ViewGuard.Verdict.TAKE, ViewGuard.judge(m, 1, 500), m.toString());
            }
        }
    }

    @Test
    void tableChangesAreAlwaysTaken() {
        for (ClientCallbackMethod m : new ClientCallbackMethod[]{ClientCallbackMethod.START_GAME, ClientCallbackMethod.GAME_INIT,
                ClientCallbackMethod.GAME_OVER, ClientCallbackMethod.END_GAME_INFO, ClientCallbackMethod.USER_REQUEST_DIALOG}) {
            assertEquals(ViewGuard.Verdict.TAKE, ViewGuard.judge(m, 1, 500), m.toString());
        }
    }

    @Test
    void aLateMessageIsShownButItsOldViewIsNot() {
        // Messages may come in any order and are never ignored; the game view one carries is a view like any other.
        assertEquals(ViewGuard.Verdict.TAKE_WITHOUT_VIEW, ViewGuard.judge(ClientCallbackMethod.GAME_INFORM_PERSONAL, 3, 9));
        assertEquals(ViewGuard.Verdict.TAKE, ViewGuard.judge(ClientCallbackMethod.GAME_INFORM_PERSONAL, 12, 9));
        assertEquals(ViewGuard.Verdict.TAKE, ViewGuard.judge(ClientCallbackMethod.CHATMESSAGE, 3, 9));
        assertEquals(ViewGuard.Verdict.TAKE, ViewGuard.judge(ClientCallbackMethod.SHOW_USERMESSAGE, 3, 9));
        assertEquals(ViewGuard.Verdict.TAKE, ViewGuard.judge(ClientCallbackMethod.GAME_ERROR, 3, 9));
    }

    @Test
    void twoUpdatesThatSwappedOnTheWayLeaveTheNewerOne() {
        ViewGuard g = new ViewGuard();
        assertEquals(ViewGuard.Verdict.TAKE, g.take(ClientCallbackMethod.GAME_INIT, 4));
        assertEquals(ViewGuard.Verdict.TAKE, g.take(ClientCallbackMethod.GAME_UPDATE, 6));
        assertEquals(ViewGuard.Verdict.DROP, g.take(ClientCallbackMethod.GAME_UPDATE, 5));     // the untap that came late
        assertEquals(ViewGuard.Verdict.TAKE, g.take(ClientCallbackMethod.GAME_UPDATE, 7));
        assertEquals(1, g.dropped());
    }

    @Test
    void aChatLineDoesNotMoveTheMark() {
        ViewGuard g = new ViewGuard();
        g.take(ClientCallbackMethod.GAME_UPDATE, 5);
        g.take(ClientCallbackMethod.CHATMESSAGE, 30);
        assertEquals(ViewGuard.Verdict.TAKE, g.take(ClientCallbackMethod.GAME_UPDATE, 6));
    }

    @Test
    void aLateQuestionIsAskedAndTheUpdatesAfterItStillCount() {
        ViewGuard g = new ViewGuard();
        g.take(ClientCallbackMethod.GAME_UPDATE, 12);
        assertEquals(ViewGuard.Verdict.TAKE, g.take(ClientCallbackMethod.GAME_SELECT, 10));
        assertEquals(ViewGuard.Verdict.DROP, g.take(ClientCallbackMethod.GAME_UPDATE, 11));
        assertEquals(ViewGuard.Verdict.TAKE, g.take(ClientCallbackMethod.GAME_UPDATE, 13));
    }

    @Test
    void aNewEngineConnectionStartsCountingAgain() {
        // The engine numbers callbacks per connection: after a reconnect the ids start from 1 again.
        ViewGuard g = new ViewGuard();
        g.take(ClientCallbackMethod.GAME_UPDATE, 900);
        g.reset();
        assertEquals(ViewGuard.Verdict.TAKE, g.take(ClientCallbackMethod.GAME_UPDATE, 3));
        // And without the reset: the game sent again from the start is taken as the new beginning.
        ViewGuard h = new ViewGuard();
        h.take(ClientCallbackMethod.GAME_UPDATE, 900);
        assertEquals(ViewGuard.Verdict.TAKE, h.take(ClientCallbackMethod.GAME_INIT, 2));
        assertEquals(ViewGuard.Verdict.TAKE, h.take(ClientCallbackMethod.GAME_UPDATE, 3));
    }
}

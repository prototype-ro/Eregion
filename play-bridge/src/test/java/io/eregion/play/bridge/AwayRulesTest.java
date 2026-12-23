package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Seats nobody answers at, heartbeats, nudges, lost rooms, the idle close and /health. */
class AwayRulesTest {

    private static final long NUDGE_AWAY = 90_000;

    // ------------------------------------------------------------------ who is away

    @Test
    void aSeatWithoutABrowserIsAwaySinceItLeft() {
        Away.State s = Away.state(false, 1_000, 0, 0, 50_000, NUDGE_AWAY);
        assertNotNull(s);
        assertEquals(1_000, s.since());
        assertEquals(1_000, s.concedeFrom());
    }

    @Test
    void aConnectedSilentSeatIsNotAwayUntilItIsNudged() {
        // An hour with a question open and nobody nudged: the player may be thinking, the table has not complained.
        assertNull(Away.state(true, 0, 1_000, 0, 3_600_000, NUDGE_AWAY));
        assertNull(Away.state(true, 0, 0, 5_000, 3_600_000, NUDGE_AWAY), "nudged, but nothing is asked of it");
    }

    @Test
    void aNudgedSeatIsAwayOnceItsQuestionIsNinetySecondsOld() {
        long asked = 100_000;
        long nudged = 130_000;
        assertNull(Away.state(true, 0, asked, nudged, asked + NUDGE_AWAY - 1, NUDGE_AWAY));
        Away.State s = Away.state(true, 0, asked, nudged, asked + NUDGE_AWAY, NUDGE_AWAY);
        assertNotNull(s, "connected, and still the away rule starts");
        assertEquals(asked, s.since(), "it counts as away since the question it did not answer");
        assertEquals(asked + NUDGE_AWAY, s.concedeFrom(), "but the time to its concession starts only now");
    }

    @Test
    void aNudgeAlwaysLeavesAShortWarning() {
        long asked = 100_000;
        long nudged = asked + 10 * 60_000;      // nudged after ten silent minutes
        assertNull(Away.state(true, 0, asked, nudged, nudged + Away.NUDGE_WARN_MS - 1, NUDGE_AWAY),
                "the nudged table gets its warning before anything is answered for it");
        Away.State s = Away.state(true, 0, asked, nudged, nudged + Away.NUDGE_WARN_MS, NUDGE_AWAY);
        assertNotNull(s);
        assertEquals(nudged + Away.NUDGE_WARN_MS, s.concedeFrom());
        assertEquals(Away.NUDGE_WARN_MS, Away.awayAt(asked, nudged, NUDGE_AWAY) - nudged);
    }

    @Test
    void onlyAPlayersOwnDoingIsASignOfLife() {
        for (String t : List.of("answer", "cancel", "concede", "undo", "stopPassing", "flow", "hold", "rollback", "manual", "chat")) {
            assertTrue(Room.signOfLife(t), t);
        }
        for (String t : List.of("resync", "beat", "presence", "autoPay", "autoPass", "listen", "nudge", "rematch", "", "nonsense")) {
            assertFalse(Room.signOfLife(t), t + " is sent by a page with nobody at it");
        }
    }

    // ------------------------------------------------------------------ what is answered for an away seat

    @Test
    void theCommanderGoesBackToTheCommandZone() {
        // XMage 1.4.63: GameImpl (graveyard and exile) and CommanderReplacementEffect (hand and library).
        String sba = "Move Kaalia of the Vast [a1b] to the command zone or leave it in current zone (GRAVEYARD)?";
        String replace = "Move Kaalia of the Vast [a1b] to command zone instead of your hand?";
        assertTrue(Away.commanderZoneQuestion(sba));
        assertTrue(Away.commanderZoneQuestion(replace));
        assertTrue(Away.commanderZoneQuestion("Move Atraxa to command zone instead of your library?"));
        assertEquals(Away.YesNo.YES, Away.yesNo(sba, true), "no would leave the commander in the graveyard for good");
        assertEquals(Away.YesNo.YES, Away.yesNo(replace, false));
        assertFalse(Away.commanderZoneQuestion("Pay {1}?"));
        assertFalse(Away.commanderZoneQuestion("Put Leyline of the Void onto the battlefield?"));
        assertFalse(Away.commanderZoneQuestion(null));
    }

    @Test
    void aQuestionFromTheSeatsOwnCardWaits() {
        assertEquals(Away.YesNo.WAIT, Away.yesNo("Sacrifice Mox Diamond unless you discard a land card?", true),
                "no would throw away what the player built: it waits for the player or the concession");
        assertEquals(Away.YesNo.NO, Away.yesNo("Pay {1}?", false), "another player's Rhystic Study: no, as before");
        assertEquals(Away.YesNo.NO, Away.yesNo("Draw a card?", false));
    }

    @Test
    void theControllerOfAQuestionsSourceIsReadFromTheState() {
        JsonObject state = JsonParser.parseString("{\"seats\":[{\"id\":\"0\",\"hand\":null,"
                + "\"battlefield\":[{\"id\":\"p1\",\"owner\":\"1\",\"controller\":\"0\"}],\"graveyard\":[{\"id\":\"g1\",\"owner\":\"0\"}],"
                + "\"exile\":[],\"command\":[]}],\"stack\":[{\"id\":\"s1\",\"owner\":\"1\",\"controller\":\"1\"}]}").getAsJsonObject();
        assertEquals("0", Away.controllerOf(state, "p1"), "a stolen permanent is its controller's");
        assertEquals("0", Away.controllerOf(state, "g1"), "a card with no controller is its owner's");
        assertEquals("1", Away.controllerOf(state, "s1"));
        assertNull(Away.controllerOf(state, "nope"));
        assertNull(Away.controllerOf(null, "p1"));
    }

    @Test
    void anOpeningHandIsKeptNoSoonerThanTheOtherAwayAnswers() {
        assertEquals(60_000, Away.declineMs(30), "with the default pass time of 30 s the hand is kept at 60 s, not 30");
        assertEquals(60_000, Away.declineMs(Config.fromEnv(Map.of(), false).absentPassSeconds()));
        assertEquals(120_000, Away.declineMs(120), "a longer pass time is used when set");
    }

    // ------------------------------------------------------------------ heartbeat

    @Test
    void aTableThatNeverBeatsIsNeverJudged() {
        Beat beat = new Beat();
        beat.attached(0);
        beat.heard(1_000, false);
        assertFalse(beat.missed(24 * 60 * 60_000L), "an older table is treated as before");
    }

    @Test
    void aTableThatBeatAndWentSilentIsDead() {
        Beat beat = new Beat();
        beat.attached(0);
        beat.heard(15_000, true);
        assertFalse(beat.missed(15_000 + Beat.EXPECT_MS));
        assertTrue(beat.missed(15_001 + Beat.EXPECT_MS));
        assertEquals(15_000, beat.heardAt());
    }

    @Test
    void anyFrameShowsTheConnectionIsAlive() {
        Beat beat = new Beat();
        beat.attached(0);
        beat.heard(1_000, true);
        beat.heard(90_000, false);      // an answer, no beat (a hidden tab's timers are slowed)
        assertFalse(beat.missed(150_000));
        beat.attached(200_000);         // a new connection starts clean
        assertFalse(beat.missed(10_000_000));
    }

    // ------------------------------------------------------------------ nudges

    @Test
    void aNudgeIsForASeatTheTableWaitsOn() {
        Nudges n = new Nudges();
        assertEquals(Nudges.Verdict.SELF, n.check("0", "0", true, true, 0));
        assertEquals(Nudges.Verdict.UNKNOWN, n.check("0", "7", false, false, 0));
        assertEquals(Nudges.Verdict.UNKNOWN, n.check("0", null, false, false, 0));
        assertEquals(Nudges.Verdict.NOT_WAITING, n.check("0", "1", true, false, 0));
        assertEquals(Nudges.Verdict.OK, n.check("0", "1", true, true, 0));
        for (Nudges.Verdict v : Nudges.Verdict.values()) {
            assertEquals(v == Nudges.Verdict.OK, Nudges.message(v).isEmpty());
        }
    }

    @Test
    void nudgesAreRateLimitedPerSender() {
        Nudges n = new Nudges();
        assertEquals(Nudges.Verdict.OK, n.check("0", "1", true, true, 1_000));
        assertEquals(Nudges.Verdict.SLOW, n.check("0", "1", true, true, 5_000));
        assertEquals(Nudges.Verdict.SLOW, n.check("0", "2", true, true, 5_000), "nor another seat in that time");
        assertEquals(Nudges.Verdict.OK, n.check("2", "1", true, true, 5_000), "another player may");
        assertEquals(Nudges.Verdict.OK, n.check("0", "1", true, true, 1_000 + Nudges.EVERY_MS));
        // A refused nudge does not use the sender's turn up.
        Nudges m = new Nudges();
        assertEquals(Nudges.Verdict.NOT_WAITING, m.check("0", "1", true, false, 0));
        assertEquals(Nudges.Verdict.OK, m.check("0", "1", true, true, 1));
    }

    // ------------------------------------------------------------------ a room that is gone

    @Test
    void aGameThatBeganHereIsNotDealtAgain() {
        LostGames lost = new LostGames();
        assertFalse(lost.begunHere("ABC123", 0));
        assertFalse(LostGames.lost(lost.begunHere("ABC123", 0), null), "a first attach after the start: the game is dealt");
        lost.begun("ABC123", 1_000);
        assertTrue(LostGames.lost(lost.begunHere("ABC123", 2_000), null), "the room is gone and its game had begun");
        assertFalse(lost.begunHere("OTHER", 2_000));
        assertFalse(lost.begunHere("ABC123", 1_000 + 25 * 60 * 60_000L), "kept for a day");
    }

    @Test
    void theSiteCanSayAGameBeganAcrossABridgeRestart() {
        assertTrue(LostGames.lost(false, "2026-12-23T18:00:00Z"));
        assertFalse(LostGames.lost(false, null));
        assertFalse(LostGames.lost(false, " "));
        JsonObject withField = JsonParser.parseString("{\"lobby\":{\"code\":\"X\",\"seats\":[],\"gameBegunAt\":\"2026-12-23T18:00:00Z\"},\"decks\":[]}").getAsJsonObject();
        assertEquals("2026-12-23T18:00:00Z", LobbyData.parseLobby(withField).gameBegunAt());
        JsonObject beside = JsonParser.parseString("{\"lobby\":{\"code\":\"X\",\"seats\":[]},\"decks\":[],\"gameBegunAt\":\"2026-12-23T18:00:00Z\"}").getAsJsonObject();
        assertEquals("2026-12-23T18:00:00Z", LobbyData.parseLobby(beside).gameBegunAt());
        JsonObject older = JsonParser.parseString("{\"lobby\":{\"code\":\"X\",\"seats\":[],\"startedAt\":\"2026-12-23T18:00:00Z\"},\"decks\":[]}").getAsJsonObject();
        assertNull(LobbyData.parseLobby(older).gameBegunAt(), "startedAt alone does not say a game was dealt");
    }

    // ------------------------------------------------------------------ idle close

    @Test
    void aRoomIsClosedForIdlenessOnlyWithNoBrowserAndAQuietEngine() {
        long idle = 30 * 60_000L;
        long now = 10 * 60 * 60_000L;
        assertFalse(Away.idleClose(true, now, now - 2 * idle, now - 2 * idle, now, idle),
                "a browser is attached: resyncs or not, the table stays");
        assertFalse(Away.idleClose(false, now - 2 * idle, now - 1_000, 0, now, idle), "the engine is still at work");
        assertFalse(Away.idleClose(false, now - 1_000, now - 2 * idle, 0, now, idle), "the last browser left a second ago");
        assertTrue(Away.idleClose(false, now - idle - 1, now - idle - 1, now, now, idle));
        assertTrue(Away.idleClose(true, now, now - Away.ABANDONED_MS - 1, now - Away.ABANDONED_MS - 1, now, idle),
                "tabs left open over half a day with nothing happening");
    }

    // ------------------------------------------------------------------ /health

    @Test
    void healthSaysOnlyWhatItsReadersNeed() {
        JsonObject up = Health.body(true, false, 3, "xmage.internal:17171");
        assertEquals("{\"status\":\"ok\",\"protocol\":1}", up.toString());
        JsonObject down = Health.body(false, false, 3, "xmage.internal:17171");
        assertEquals("{\"status\":\"engine_unreachable\",\"protocol\":1}", down.toString());
        assertFalse(down.toString().contains("17171"), "where the engine runs is nobody's business");
    }

    @Test
    void aDevelopmentBridgeStillSaysMore() {
        JsonObject dev = Health.body(true, true, 2, "localhost:17171");
        assertEquals(2, dev.get("rooms").getAsInt());
        assertEquals("localhost:17171", dev.get("engine").getAsString());
        assertTrue(dev.get("dev").getAsBoolean());
    }
}

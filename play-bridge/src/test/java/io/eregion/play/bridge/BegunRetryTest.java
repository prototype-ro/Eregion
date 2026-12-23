package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.io.IOException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** "The game began" is told to the site more than once when the site does not answer: a bounded schedule. */
class BegunRetryTest {

    @Test
    void fiveTriesOverAboutAMinuteThenItGivesUp() {
        long total = 0;
        int tries = 1;                                  // the first try is made at once
        long last = 0;
        while (true) {
            long pause = LostGames.begunRetryInMs(tries);
            if (pause < 0) {
                break;
            }
            assertTrue(pause > last, "each pause is longer than the one before");
            last = pause;
            total += pause;
            tries++;
            assertTrue(tries <= 50, "the schedule ends");
        }
        assertEquals(LostGames.BEGUN_TRIES, tries);
        assertEquals(5, tries);
        assertTrue(total >= 45_000 && total <= 75_000, "about a minute in all, was " + total + " ms");
    }

    @Test
    void theFirstPauseIsShortAndNothingFollowsTheLastTry() {
        assertTrue(LostGames.begunRetryInMs(1) > 0 && LostGames.begunRetryInMs(1) <= 5_000);
        assertEquals(-1, LostGames.begunRetryInMs(LostGames.BEGUN_TRIES));
        assertEquals(-1, LostGames.begunRetryInMs(LostGames.BEGUN_TRIES + 3));
        assertEquals(-1, LostGames.begunRetryInMs(0), "no try made yet is not a retry");
        assertEquals(-1, LostGames.begunRetryInMs(-2));
    }

    @Test
    void aRefusalIsNotTriedAgain() {
        assertFalse(LostGames.begunTryAgain(new LobbySource.Refused("404")));
        assertTrue(LostGames.begunTryAgain(new IOException("connection refused")));
        assertTrue(LostGames.begunTryAgain(new RuntimeException("anything else")));
    }
}

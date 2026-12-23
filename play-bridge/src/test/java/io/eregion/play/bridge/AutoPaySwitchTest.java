package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AutoPaySwitchTest {

    @Test
    void aNewPaymentIsPaidWithoutAskingOnlyWithTheSwitchOn() {
        assertTrue(Prompts.paysWithoutAsking(true, true, true));
        assertFalse(Prompts.paysWithoutAsking(false, true, true));   // switch off: always ask
        assertFalse(Prompts.paysWithoutAsking(true, false, true));   // not the player's own cast
        assertFalse(Prompts.paysWithoutAsking(true, true, false));   // free sources do not cover it
    }
}

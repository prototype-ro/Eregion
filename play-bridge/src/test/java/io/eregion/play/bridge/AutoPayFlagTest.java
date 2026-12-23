package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * B1.6: a payment the bridge started by itself goes on only while the seat's switch is on and the seat is casting or
 * activating. The player's own "pay the rest" (a mana answer with done) goes on whatever the switch says, as the
 * protocol asks.
 */
class AutoPayFlagTest {

    @Test
    void notPayingStaysNotPaying() {
        assertFalse(Prompts.goesOnPaying(false, false, true, true));
        assertFalse(Prompts.goesOnPaying(false, true, true, true));
    }

    @Test
    void aPaymentTheBridgeStartedNeedsTheSwitchAndTheSeatsOwnCast() {
        assertTrue(Prompts.goesOnPaying(true, false, true, true));
        assertFalse(Prompts.goesOnPaying(true, false, false, true));    // the switch was turned off meanwhile
        assertFalse(Prompts.goesOnPaying(true, false, true, false));    // a flag left over: this cost is not from the seat's cast
        assertFalse(Prompts.goesOnPaying(true, false, false, false));
    }

    @Test
    void thePlayersOwnPayTheRestGoesOnWithTheSwitchOff() {
        assertTrue(Prompts.goesOnPaying(true, true, false, true));
        assertTrue(Prompts.goesOnPaying(true, true, false, false));     // a cost that is not a cast (a tax, a ward)
        assertTrue(Prompts.goesOnPaying(true, true, true, true));
    }
}

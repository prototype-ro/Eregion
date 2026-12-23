package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/** The game log in the engine's order, as seen live: #138, #140, #139, #144, #143, #145 with #141/#142 not log lines. */
class ChatOrderTest {

    @Test
    void linesComeOutInIdOrder() {
        ChatOrder order = new ChatOrder();
        List<Integer> out = new ArrayList<>();
        assertFalse(order.arrive(138, () -> out.add(138)));
        assertTrue(order.arrive(140, () -> out.add(140)), "held: 139 has not come");
        assertFalse(order.arrive(139, () -> out.add(139)));
        order.seen(141);
        assertTrue(order.arrive(144, () -> out.add(144)), "held: 142 and 143 have not come");
        order.seen(142);
        assertTrue(order.arrive(143 + 2, () -> out.add(145)));
        assertFalse(order.arrive(143, () -> out.add(143)));
        assertEquals(List.of(138, 139, 140, 143, 144, 145), out);
    }

    @Test
    void aMissingIdStopsHoldingOnFlush() {
        ChatOrder order = new ChatOrder();
        List<Integer> out = new ArrayList<>();
        order.arrive(1, () -> out.add(1));
        assertTrue(order.arrive(4, () -> out.add(4)));
        assertTrue(order.arrive(3, () -> out.add(3)));
        order.flush();                                    // 2 never came
        assertEquals(List.of(1, 3, 4), out);
        order.arrive(2, () -> out.add(2));                // came after all: shown at once
        assertFalse(order.arrive(5, () -> out.add(5)));
        assertEquals(List.of(1, 3, 4, 2, 5), out);
    }
}

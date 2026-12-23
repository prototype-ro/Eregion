package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** B1.2: one browser that reads slowly holds up nobody; only an unsent state frame is ever replaced. */
class OutboxTest {

    private static String state(int seq) {
        return "{\"t\":\"state\",\"seq\":" + seq + ",\"state\":{}}";
    }

    private static String prompt(String id) {
        return "{\"t\":\"prompt\",\"prompt\":{\"id\":\"" + id + "\"}}";
    }

    private static String log(int seq) {
        return "{\"t\":\"log\",\"seq\":" + seq + ",\"text\":\"x\"}";
    }

    /** What reached the browser, and the close. */
    private static final class Wire implements Outbox.Sink {
        final List<String> got = new ArrayList<>();

        @Override
        public void send(String json) {
            got.add(json);
        }

        @Override
        public void close(int code, String reason) {
            got.add("CLOSE " + code + " " + reason);
        }
    }

    /** Runs the writer only when the test says so: until then nothing has left the queue. */
    private static final class Hand implements java.util.concurrent.Executor {
        final Deque<Runnable> tasks = new ArrayDeque<>();

        @Override
        public void execute(Runnable r) {
            tasks.add(r);
        }

        void runAll() {
            while (!tasks.isEmpty()) {
                tasks.poll().run();
            }
        }
    }

    @Test
    void framesGoOutInTheOrderTheyWereGiven() {
        Wire wire = new Wire();
        Hand hand = new Hand();
        Outbox out = new Outbox(wire, hand);
        out.send("{\"t\":\"hello\"}");
        out.send(state(1));
        out.send(prompt("a"));
        out.send(log(1));
        assertTrue(wire.got.isEmpty(), "sending never writes on the caller's thread");
        hand.runAll();
        assertEquals(List.of("{\"t\":\"hello\"}", state(1), prompt("a"), log(1)), wire.got);
    }

    @Test
    void aNewerStateReplacesTheUnsentOneAndNothingElseIsLost() {
        Wire wire = new Wire();
        Hand hand = new Hand();
        Outbox out = new Outbox(wire, hand);
        out.send(state(1));
        out.send(prompt("a"));
        out.send(log(1));
        out.send(state(2));
        out.send(log(2));
        out.send("{\"t\":\"error\",\"code\":\"refused\",\"message\":\"no\"}");
        out.send(prompt("b"));
        out.send(state(3));
        assertEquals(6, out.queued());
        hand.runAll();
        // One state, the newest, where the first unsent one stood (a prompt never comes before the first state);
        // every prompt, log line and error, in their order.
        assertEquals(List.of(state(3), prompt("a"), log(1), log(2),
                "{\"t\":\"error\",\"code\":\"refused\",\"message\":\"no\"}", prompt("b")), wire.got);
    }

    @Test
    void aStateAlreadyWrittenIsNotTouched() {
        Wire wire = new Wire();
        Hand hand = new Hand();
        Outbox out = new Outbox(wire, hand);
        out.send(state(1));
        hand.runAll();
        out.send(state(2));
        hand.runAll();
        assertEquals(List.of(state(1), state(2)), wire.got);
    }

    @Test
    void onlyStateFramesCountAsState() {
        assertTrue(Outbox.isState(state(4)));
        assertFalse(Outbox.isState(prompt("a")));
        assertFalse(Outbox.isState(log(1)));
        assertFalse(Outbox.isState("{\"t\":\"log\",\"seq\":1,\"text\":\"{\\\"t\\\":\\\"state\\\"\"}"));
    }

    @Test
    void theCloseComesAfterWhatWasSentBeforeItAndNothingAfter() {
        Wire wire = new Wire();
        Hand hand = new Hand();
        Outbox out = new Outbox(wire, hand);
        out.send("{\"t\":\"error\",\"code\":\"replaced\",\"message\":\"m\"}");
        out.close(4409, "replaced");
        out.send(log(9));
        hand.runAll();
        assertEquals(List.of("{\"t\":\"error\",\"code\":\"replaced\",\"message\":\"m\"}", "CLOSE 4409 replaced"), wire.got);
    }

    @Test
    void aSinkThatThrowsDoesNotStopTheRest() {
        List<String> got = new ArrayList<>();
        Outbox.Sink flaky = new Outbox.Sink() {
            @Override
            public void send(String json) {
                if (json.contains("\"seq\":1,")) {
                    throw new IllegalStateException("socket closed");
                }
                got.add(json);
            }

            @Override
            public void close(int code, String reason) {
            }
        };
        Hand hand = new Hand();
        Outbox out = new Outbox(flaky, hand);
        out.send(log(1));
        out.send(log(2));
        hand.runAll();
        assertEquals(List.of(log(2)), got);
    }

    @Test
    void aBrowserThatDoesNotReadBlocksNoSender() throws Exception {
        // The sink blocks as a full socket does. The sender (the room's thread) must come back at once, the frames
        // wait, states collapse to the newest, and all of it goes out in order when the socket moves again.
        CountDownLatch stuck = new CountDownLatch(1);
        CountDownLatch entered = new CountDownLatch(1);
        List<String> got = java.util.Collections.synchronizedList(new ArrayList<>());
        Outbox.Sink slow = new Outbox.Sink() {
            @Override
            public void send(String json) {
                entered.countDown();
                try {
                    stuck.await();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
                got.add(json);
            }

            @Override
            public void close(int code, String reason) {
            }
        };
        var pool = Executors.newCachedThreadPool();
        try {
            Outbox out = new Outbox(slow, pool);
            long start = System.nanoTime();
            out.send(state(1));
            assertTrue(entered.await(5, TimeUnit.SECONDS));     // state 1 is being written, and is stuck
            for (int i = 2; i <= 200; i++) {
                out.send(state(i));
                out.send(log(i));
            }
            out.send(prompt("p"));
            long tookMs = (System.nanoTime() - start) / 1_000_000;
            assertTrue(tookMs < 2_000, "the sender waited " + tookMs + " ms on a stuck browser");
            assertEquals(201, out.queued());        // one state, 199 log lines, one prompt
            stuck.countDown();
            long deadline = System.currentTimeMillis() + 5_000;
            while (got.size() < 202 && System.currentTimeMillis() < deadline) {
                Thread.sleep(10);
            }
            assertEquals(202, got.size());
            assertEquals(state(1), got.get(0));
            assertEquals(state(200), got.get(1));
            assertEquals(log(2), got.get(2));
            assertEquals(log(200), got.get(200));
            assertEquals(prompt("p"), got.get(201));
        } finally {
            stuck.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void aQueueThatOnlyGrowsEndsTheConnectionInsteadOfTheBridgesMemory() {
        Wire wire = new Wire();
        Hand hand = new Hand();
        Outbox out = new Outbox(wire, hand);
        for (int i = 0; i <= Outbox.MAX_QUEUED; i++) {
            out.send(log(i));
        }
        assertEquals(0, out.queued());
        out.send(log(-1));
        hand.runAll();
        assertEquals(List.of("CLOSE " + Outbox.TOO_SLOW + " too slow"), wire.got);
    }
}

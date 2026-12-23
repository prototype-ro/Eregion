package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** What a connection may send, how many games and unproven sockets the bridge takes, and manual questions. */
class InboundLimitsTest {

    private static final InboundLimit.Budget SMALL = new InboundLimit.Budget(5, 1, 3, 4);

    @Test
    void aBurstIsTakenAndTheRestDropped() {
        InboundLimit limit = new InboundLimit(new InboundLimit.Budget(5, 1, 100, 100), 0);
        for (int i = 0; i < 5; i++) {
            assertEquals(InboundLimit.Verdict.TAKE, limit.take(0), "frame " + i + " of the burst");
        }
        assertEquals(InboundLimit.Verdict.DROP, limit.take(0), "the sixth at once is over the bucket");
        assertEquals(InboundLimit.Verdict.TAKE, limit.take(1_000), "a second later one more fits");
        assertEquals(InboundLimit.Verdict.DROP, limit.take(1_000));
    }

    @Test
    void realPlayStaysUnderTheSeatBudget() {
        InboundLimit limit = new InboundLimit(InboundLimit.Budget.SEAT, 0);
        long now = 0;
        // Ten minutes of a busy table: 8 pointer messages a second, a click every 200 ms, a beat every 15 s.
        for (int ms = 0; ms < 600_000; ms += 25) {
            now = ms;
            boolean pointer = ms % 125 == 0;
            boolean click = ms % 200 == 0;
            boolean beat = ms % 15_000 == 0;
            for (int n = (pointer ? 1 : 0) + (click ? 1 : 0) + (beat ? 1 : 0); n > 0; n--) {
                assertEquals(InboundLimit.Verdict.TAKE, limit.take(now), "at " + ms + " ms");
                limit.done();
            }
        }
        // And a burst of forty clicks at once on top.
        for (int i = 0; i < 40; i++) {
            assertEquals(InboundLimit.Verdict.TAKE, limit.take(now));
            limit.done();
        }
    }

    @Test
    void aFloodIsClosedWithItsOwnCode() {
        InboundLimit limit = new InboundLimit(SMALL, 0);
        InboundLimit.Verdict last = null;
        int taken = 0;
        for (int i = 0; i < 50 && last != InboundLimit.Verdict.CLOSE; i++) {
            last = limit.take(0);
            if (last == InboundLimit.Verdict.TAKE) {
                taken++;
                limit.done();
            }
        }
        assertEquals(5, taken, "only the burst reached the room");
        assertEquals(InboundLimit.Verdict.CLOSE, last, "the fourth frame over the limit closes the connection");
        assertEquals(InboundLimit.Verdict.DROP, limit.take(60_000), "and nothing is taken from it after");
        assertEquals(4428, InboundLimit.CLOSE_CODE);
    }

    @Test
    void strikesAreForgivenWithTime() {
        InboundLimit limit = new InboundLimit(new InboundLimit.Budget(1, 1, 100, 3), 0);
        assertEquals(InboundLimit.Verdict.TAKE, limit.take(0));
        assertEquals(InboundLimit.Verdict.DROP, limit.take(0));
        assertEquals(InboundLimit.Verdict.DROP, limit.take(0));
        // Two strikes; ten quiet seconds later they are gone, so two more drops do not close it.
        assertEquals(InboundLimit.Verdict.TAKE, limit.take(10_000));
        assertEquals(InboundLimit.Verdict.DROP, limit.take(10_000));
        assertEquals(InboundLimit.Verdict.DROP, limit.take(10_000));
    }

    @Test
    void framesTheRoomHasNotWorkedThroughAreCapped() {
        InboundLimit limit = new InboundLimit(new InboundLimit.Budget(100, 100, 3, 100), 0);
        assertEquals(InboundLimit.Verdict.TAKE, limit.take(0));
        assertEquals(InboundLimit.Verdict.TAKE, limit.take(0));
        assertEquals(InboundLimit.Verdict.TAKE, limit.take(0));
        assertEquals(InboundLimit.Verdict.DROP, limit.take(0), "three wait in the room: the fourth is not queued");
        limit.done();
        assertEquals(InboundLimit.Verdict.TAKE, limit.take(0), "the room caught up by one");
        assertEquals(3, limit.queued());
    }

    @Test
    void spectatorsGetLessThanSeats() {
        assertTrue(InboundLimit.Budget.SPECTATOR.burst() < InboundLimit.Budget.SEAT.burst());
        assertTrue(InboundLimit.Budget.SPECTATOR.perSecond() < InboundLimit.Budget.SEAT.perSecond());
        assertTrue(InboundLimit.Budget.SPECTATOR.maxQueued() < InboundLimit.Budget.SEAT.maxQueued());
        assertTrue(InboundLimit.Budget.SPECTATOR.strikesToClose() < InboundLimit.Budget.SEAT.strikesToClose());
    }

    @Test
    void resyncHasACooldown() {
        Cooldown resync = new Cooldown(Cooldown.RESYNC_MS);
        assertTrue(resync.allow(1_000_000), "the first is always allowed");
        assertFalse(resync.allow(1_000_500));
        assertFalse(resync.allow(1_001_999));
        assertTrue(resync.allow(1_002_000));
        assertFalse(resync.allow(1_002_001), "the cooldown runs from the one that was allowed");
    }

    // ------------------------------------------------------------------ rooms

    @Test
    void theBridgeTakesOnlySoManyGames() {
        RoomCaps caps = new RoomCaps(2, 3);
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("u1", "a", Set.of(), false));
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("u2", "b", Set.of("a"), false));
        assertEquals(RoomCaps.Verdict.FULL, caps.admit("u3", "c", Set.of("a", "b"), false), "a third game is refused");
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("u3", "a", Set.of("a", "b"), true), "a seat of a running game is not");
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("u3", "c", Set.of("a"), false), "nor a new one once a game has ended");
    }

    @Test
    void oneUserIsInOnlySoManyGames() {
        RoomCaps caps = new RoomCaps(0, 2);
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("u", "a", Set.of(), false));
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("u", "b", Set.of("a"), false));
        assertEquals(RoomCaps.Verdict.USER_LIMIT, caps.admit("u", "c", Set.of("a", "b"), false));
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("u", "a", Set.of("a", "b"), true), "a reconnect to one's own game");
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("other", "c", Set.of("a", "b"), false), "the cap is per user");
        // Game a ended (it is no longer active): the user may open another.
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("u", "d", Set.of("b", "c"), false));
        caps.closed("b");
        caps.closed("d");
        caps.closed("c");
        assertEquals(0, caps.users(), "nothing is kept of rooms that are gone");
    }

    @Test
    void aFinishedGameCanAlwaysBeLookedAtAgain() {
        RoomCaps caps = new RoomCaps(1, 1);
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("u", "new", Set.of(), false));
        // "old" is over: its room is still there for late reconnects, but it is not active.
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit("u", "old", Set.of("new"), true));
        assertEquals(RoomCaps.Verdict.FULL, caps.admit("v", "third", Set.of("new"), false));
    }

    @Test
    void devModeHasNoUserAndNoUserCap() {
        RoomCaps caps = new RoomCaps(0, 1);
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit(null, "dev-a", Set.of(), false));
        assertEquals(RoomCaps.Verdict.OPEN, caps.admit(null, "dev-b", Set.of("dev-a"), false));
    }

    // ------------------------------------------------------------------ unproven sockets

    @Test
    void anAddressHoldsOnlySoManyUnprovenSockets() {
        ConnectGate gate = new ConnectGate(2, 100, 60_000);
        assertEquals(ConnectGate.Verdict.ALLOW, gate.opened("1.2.3.4", 0));
        assertEquals(ConnectGate.Verdict.ALLOW, gate.opened("1.2.3.4", 0));
        assertEquals(ConnectGate.Verdict.REFUSE, gate.opened("1.2.3.4", 0), "the third is told why");
        assertEquals(ConnectGate.Verdict.ALLOW, gate.opened("5.6.7.8", 0), "another address is not touched");
        for (int i = 0; i < 3; i++) {
            assertEquals(ConnectGate.Verdict.REFUSE, gate.opened("1.2.3.4", 0));
        }
        assertEquals(ConnectGate.Verdict.CUT, gate.opened("1.2.3.4", 0), "past three times the cap it is cut without a word");
        assertEquals(6, gate.open("1.2.3.4"), "a cut socket is not counted");
        for (int i = 0; i < 6; i++) {
            gate.closed("1.2.3.4");
        }
        assertEquals(ConnectGate.Verdict.ALLOW, gate.opened("1.2.3.4", 0));
    }

    @Test
    void aSocketWithAGoodTicketIsNoLongerCounted() {
        ConnectGate gate = new ConnectGate(2, 100, 60_000);
        // A household of five behind one address, all with good tickets.
        for (int i = 0; i < 5; i++) {
            assertEquals(ConnectGate.Verdict.ALLOW, gate.opened("9.9.9.9", i));
            gate.passed("9.9.9.9");
        }
        assertEquals(0, gate.open("9.9.9.9"));
    }

    @Test
    void manyRefusedTicketsInAMinuteAreNotLookedAtAnyMore() {
        ConnectGate gate = new ConnectGate(8, 3, 60_000);
        for (int i = 0; i < 3; i++) {
            assertEquals(ConnectGate.Verdict.ALLOW, gate.opened("1.1.1.1", i * 1_000));
            gate.refused("1.1.1.1", i * 1_000);
            gate.closed("1.1.1.1");
        }
        assertEquals(ConnectGate.Verdict.REFUSE, gate.opened("1.1.1.1", 4_000));
        gate.closed("1.1.1.1");
        assertEquals(ConnectGate.Verdict.ALLOW, gate.opened("1.1.1.1", 70_000), "a minute later the address starts again");
        assertEquals(4431, ConnectGate.CLOSE_CODE);
    }

    @Test
    void theAddressIsTheTunnelsWordOnlyBehindTheTunnel() {
        assertEquals("203.0.113.9", ConnectGate.clientIp("127.0.0.1", "203.0.113.9", null));
        assertEquals("203.0.113.9", ConnectGate.clientIp("172.18.0.5", null, "203.0.113.9, 10.0.0.1"));
        assertEquals("198.51.100.7", ConnectGate.clientIp("198.51.100.7", "203.0.113.9", "203.0.113.9"),
                "a peer from outside cannot name its own address");
        assertEquals("127.0.0.1", ConnectGate.clientIp("127.0.0.1", null, null));
        assertEquals("unknown", ConnectGate.clientIp(null, "203.0.113.9", null), "no peer address: no header is believed");
        assertFalse(ConnectGate.isLocal("172.32.0.1"));
        assertTrue(ConnectGate.isLocal("192.168.1.20"));
        assertTrue(ConnectGate.isLocal("fd00::1"));
    }

    // ------------------------------------------------------------------ manual approvals

    @Test
    void oneManualQuestionAtATimePerPlayer() {
        ManualAskLimit asks = new ManualAskLimit();
        assertNull(asks.refusal("0", 0));
        asks.asked("0");
        assertNotNull(asks.refusal("0", 1_000), "a second question while the first is open");
        assertNull(asks.refusal("1", 1_000), "another player may ask");
        asks.decided("0", true, 2_000);
        assertNull(asks.refusal("0", 2_001), "allowed: the next may follow at once");
    }

    @Test
    void aRefusalIsFollowedByAPause() {
        ManualAskLimit asks = new ManualAskLimit();
        asks.asked("0");
        asks.decided("0", false, 10_000);
        String why = asks.refusal("0", 10_500);
        assertNotNull(why);
        assertTrue(why.contains("20 s"), why);
        assertNotNull(asks.refusal("0", 10_000 + ManualAskLimit.COOLDOWN_MS - 1));
        assertNull(asks.refusal("0", 10_000 + ManualAskLimit.COOLDOWN_MS));
    }
}
